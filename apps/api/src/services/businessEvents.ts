/**
 * Projetor de eventos de negócio (Etapa 5). Lê as tabelas de origem e grava os fatos de forma idempotente
 * (chave por tipo + registro + instante). Quando a origem é desfeita (oportunidade reaberta, tarefa reaberta…),
 * o evento antigo é invalidado com registro no histórico; se o fato acontecer de novo, nasce outro evento.
 * O mesmo código faz a carga histórica (backfill) e a atualização incremental.
 */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { DEFAULT_PERFORMANCE_CONFIG, computeCredits, eventTypeDef, glpiScoreEvents, type BusinessEventType, type PerformanceConfig } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { settingsOf as slaSettingsOf } from './glpiSla';

type Candidate = {
  key: string; type: BusinessEventType; sourceType: string; sourceId: string; ownerId: string | null; participants: string[];
  occurredAt: Date; valueCents: number | null; quantity: number | null; outcome: string | null; context: Record<string, unknown>;
};

export async function performanceConfig(db: DbOrTx, tenantId: string): Promise<{ version: number; config: PerformanceConfig }> {
  const [r] = await db.select().from(s.performanceSettings).where(eq(s.performanceSettings.tenantId, tenantId)).orderBy(desc(s.performanceSettings.version)).limit(1);
  if (!r) return { version: 0, config: DEFAULT_PERFORMANCE_CONFIG };
  return { version: r.version, config: { ...DEFAULT_PERFORMANCE_CONFIG, ...r.config, attribution: { ...DEFAULT_PERFORMANCE_CONFIG.attribution, ...r.config.attribution } } };
}

const rows = async <T>(db: DbOrTx, q: ReturnType<typeof sql>) => (await db.execute(q)).rows as T[];
type Raw = { key: string; source_id: string; owner_id: string | null; participants: string[] | null; occurred_at: Date | string; value_cents: string | number | null; quantity: number | null; outcome: string | null; context: Record<string, unknown> | null };
const toCand = (type: BusinessEventType, sourceType: string) => (r: Raw): Candidate => ({
  key: r.key, type, sourceType, sourceId: r.source_id, ownerId: r.owner_id, participants: (r.participants ?? []).filter(Boolean), occurredAt: new Date(r.occurred_at),
  valueCents: r.value_cents === null || r.value_cents === undefined ? null : Number(r.value_cents), quantity: r.quantity ?? null, outcome: r.outcome ?? null, context: r.context ?? {},
});

/** Fatos atuais de cada tipo (o que deveria existir como evento válido agora). Só lê; não inventa dado ausente. */
async function candidates(db: DbOrTx, t: string): Promise<Candidate[]> {
  const notExists = (key: ReturnType<typeof sql>) => sql`not exists (select 1 from business_events be where be.tenant_id = ${t} and be.idem_key = ${key})`;
  const out: Candidate[] = [];
  const add = async (type: BusinessEventType, sourceType: string, q: ReturnType<typeof sql>) => out.push(...(await rows<Raw>(db, q)).map(toCand(type, sourceType)));

  // comercial
  await add('oportunidade_criada', 'opportunity', sql`
    select 'oportunidade_criada:' || o.id as key, o.id as source_id, o.owner_id, null::uuid[] as participants, o.created_at as occurred_at, o.value_cents, null::int as quantity, o.stage as outcome,
           jsonb_build_object('pipelineId', o.pipeline_id, 'leadId', o.lead_id, 'saleType', o.sale_type, 'teamId', o.team_id) as context
      from opportunities o where o.tenant_id = ${t} and o.deleted_at is null and o.duplicated_from_id is null and ${notExists(sql`'oportunidade_criada:' || o.id`)}`);
  await add('lead_qualificado', 'lead', sql`
    select 'lead_qualificado:' || l.id as key, l.id as source_id, l.owner_id, null::uuid[] as participants, o.created_at as occurred_at, null::bigint as value_cents, null::int as quantity, null as outcome,
           jsonb_build_object('opportunityId', o.id, 'channel', l.channel) as context
      from leads l join opportunities o on o.id = l.converted_opportunity_id
     where l.tenant_id = ${t} and l.deleted_at is null and ${notExists(sql`'lead_qualificado:' || l.id`)}`);
  await add('proposta_enviada', 'opportunity', sql`
    select distinct on (e.opportunity_id) 'proposta_enviada:' || e.opportunity_id as key, e.opportunity_id as source_id, o.owner_id, case when e.actor_id is not null and e.actor_id <> o.owner_id then array[e.actor_id] else null end as participants,
           e.occurred_at, o.value_cents, null::int as quantity, e.type as outcome, jsonb_build_object('channel', e.type) as context
      from opportunity_events e join opportunities o on o.id = e.opportunity_id
     where e.tenant_id = ${t} and o.deleted_at is null and (e.type = 'whatsapp_sent' or (e.type = 'email_sent' and e.payload->>'kind' = 'proposta'))
       and ${notExists(sql`'proposta_enviada:' || e.opportunity_id`)}
     order by e.opportunity_id, e.occurred_at`);
  for (const [type, stage, col] of [['negociacao_ganha', 'ganha', 'won_at'], ['negociacao_perdida', 'perdida', 'lost_at']] as const) {
    const key = sql`${sql.raw(`'${type}:'`)} || o.id || ':' || (extract(epoch from o.${sql.raw(col)}) * 1000)::bigint`;
    await add(type, 'opportunity', sql`
      select ${key} as key, o.id as source_id, o.owner_id, null::uuid[] as participants, o.${sql.raw(col)} as occurred_at, o.value_cents, null::int as quantity, o.loss_reason as outcome,
             jsonb_build_object('pipelineId', o.pipeline_id, 'saleType', o.sale_type, 'marginCents', o.margin_cents, 'createdAt', o.created_at, 'teamId', o.team_id) as context
        from opportunities o where o.tenant_id = ${t} and o.deleted_at is null and o.stage = ${stage} and o.${sql.raw(col)} is not null and ${notExists(key)}`);
  }
  // aprovações: o trabalho de decidir é de quem decidiu; quem pediu participa
  await add('aprovacao_concluida', 'approval_request', sql`
    select 'aprovacao_concluida:' || d.id as key, d.request_id as source_id, d.decided_by as owner_id, array[r.requested_by] as participants, d.created_at as occurred_at, r.proposed_monthly_cents as value_cents, null::int as quantity, d.decision as outcome,
           jsonb_build_object('opportunityId', d.opportunity_id, 'level', d.level, 'hoursToDecide', round(extract(epoch from (d.created_at - r.created_at)) / 3600.0, 1)) as context
      from approval_decisions d join approval_requests r on r.id = d.request_id
     where d.tenant_id = ${t} and d.decided_by is not null and d.decision <> 'substituida' and ${notExists(sql`'aprovacao_concluida:' || d.id`)}`);
  // contratos
  await add('venda_validada', 'contract', sql`
    select 'venda_validada:' || c.id as key, c.id as source_id, coalesce(c.commercial_owner_id, c.validated_by) as owner_id, case when c.validated_by is not null and c.validated_by <> coalesce(c.commercial_owner_id, c.validated_by) then array[c.validated_by] else null end as participants,
           c.validated_at as occurred_at, v.monthly_cents as value_cents, null::int as quantity, c.billing_type as outcome, jsonb_build_object('opportunityId', c.opportunity_id, 'arpId', c.arp_id) as context
      from contracts c left join contract_versions v on v.contract_id = c.id and v.version = c.current_version
     where c.tenant_id = ${t} and c.validated_at is not null and ${notExists(sql`'venda_validada:' || c.id`)}`);
  await add('contrato_assinado', 'contract', sql`
    select 'contrato_assinado:' || g.id as key, c.id as source_id, coalesce(c.commercial_owner_id, g.created_by) as owner_id, null::uuid[] as participants, g.updated_at as occurred_at, null::bigint as value_cents, null::int as quantity, g.provider as outcome,
           jsonb_build_object('signatureId', g.id) as context
      from contract_signatures g join contracts c on c.id = g.contract_id
     where g.tenant_id = ${t} and g.status = 'assinado' and ${notExists(sql`'contrato_assinado:' || g.id`)}`);
  await add('contrato_renovado', 'contract_process', sql`
    select 'contrato_renovado:' || p.id as key, p.id as source_id, coalesce(p.owner_id, p.closed_by) as owner_id, case when p.closed_by is not null and p.closed_by <> p.owner_id then array[p.closed_by] else null end as participants,
           p.closed_at as occurred_at, null::bigint as value_cents, null::int as quantity, p.outcome, jsonb_build_object('contractId', p.contract_id, 'dueAt', p.due_at, 'onTime', p.due_at is null or p.closed_at::date <= p.due_at) as context
      from contract_processes p where p.tenant_id = ${t} and p.kind = 'renovacao' and p.status = 'concluido' and p.closed_at is not null and ${notExists(sql`'contrato_renovado:' || p.id`)}`);
  await add('processo_contrato_concluido', 'contract_process', sql`
    select 'processo_contrato_concluido:' || p.id as key, p.id as source_id, coalesce(p.owner_id, p.closed_by) as owner_id, case when p.closed_by is not null and p.closed_by <> p.owner_id then array[p.closed_by] else null end as participants,
           p.closed_at as occurred_at, null::bigint as value_cents, null::int as quantity, p.kind as outcome, jsonb_build_object('contractId', p.contract_id, 'kind', p.kind, 'dueAt', p.due_at, 'onTime', p.due_at is null or p.closed_at::date <= p.due_at) as context
      from contract_processes p where p.tenant_id = ${t} and p.kind <> 'renovacao' and p.status = 'concluido' and p.closed_at is not null and ${notExists(sql`'processo_contrato_concluido:' || p.id`)}`);
  // atas (o valor movimentado não vira mérito: quantidade fica no contexto, não no valor)
  await add('movimentacao_ata_autorizada', 'arp_operation', sql`
    select 'movimentacao_ata_autorizada:' || op.id as key, op.id as source_id, op.requested_by as owner_id, array_remove(array[op.decided_by, op.effected_by], op.requested_by) as participants,
           op.effected_at as occurred_at, null::bigint as value_cents, null::int as quantity, op.kind as outcome, jsonb_build_object('arpId', op.arp_id, 'kind', op.kind) as context
      from arp_operations op where op.tenant_id = ${t} and op.status = 'efetivada' and op.effected_at is not null and ${notExists(sql`'movimentacao_ata_autorizada:' || op.id`)}`);
  await add('adesao_ata_autorizada', 'arp_adhesion', sql`
    select 'adesao_ata_autorizada:' || a.id as key, a.id as source_id, coalesce(a.authorized_by, a.created_by) as owner_id, case when a.created_by is not null and a.created_by <> a.authorized_by then array[a.created_by] else null end as participants,
           coalesce(a.manager_authorized_at, a.authorized_on::timestamptz) as occurred_at, null::bigint as value_cents, null::int as quantity, null as outcome, jsonb_build_object('arpId', a.arp_id, 'opportunityId', a.opportunity_id) as context
      from arp_adhesions a where a.tenant_id = ${t} and a.status in ('autorizada', 'contratada') and (a.manager_authorized_at is not null or a.authorized_on is not null) and ${notExists(sql`'adesao_ata_autorizada:' || a.id`)}`);
  // tarefas: no prazo, criada pela própria pessoa e tempo entre criar e concluir ficam no contexto (anti-tarefa artificial)
  const taskKey = sql`'tarefa_concluida:' || a.id || ':' || (extract(epoch from a.completed_at) * 1000)::bigint`;
  await add('tarefa_concluida', 'activity', sql`
    select ${taskKey} as key, a.id as source_id, a.owner_id, a.participants, a.completed_at as occurred_at, null::bigint as value_cents, null::int as quantity, null as outcome,
           jsonb_build_object('projectId', a.project_id, 'parentId', a.parent_id, 'priority', a.priority, 'hadDue', a.due_at is not null,
             'onTime', a.due_at is null or a.completed_at <= a.due_at + interval '6 hours',
             'selfCreated', a.created_by = a.owner_id, 'minutesToComplete', round(extract(epoch from (a.completed_at - a.created_at)) / 60.0),
             'approved', a.approved_at is not null, 'checklist', jsonb_array_length(a.checklist)) as context
      from activities a where a.tenant_id = ${t} and a.type = 'tarefa' and a.deleted_at is null and a.completed_at is not null and a.cs_kind is null and ${notExists(taskKey)}`);
  // tarefa de qualquer quadro concluída até o dia do prazo (fuso da empresa); as da Sprint já pontuam pelo evento da Sprint
  const onTimeKey = sql`'tarefa_no_prazo:' || a.id || ':' || (extract(epoch from a.completed_at) * 1000)::bigint`;
  await add('tarefa_no_prazo', 'activity', sql`
    select ${onTimeKey} as key, a.id as source_id, a.owner_id, a.participants, a.completed_at as occurred_at, null::bigint as value_cents, null::int as quantity, null as outcome,
           jsonb_build_object('board', a.board_key, 'due', a.due_at, 'selfCreated', a.created_by = a.owner_id, 'minutesToComplete', round(extract(epoch from (a.completed_at - a.created_at)) / 60.0),
             'checklist', jsonb_array_length(a.checklist), 'onTime', true) as context
      from activities a join tenants tn on tn.id = a.tenant_id
     where a.tenant_id = ${t} and a.type = 'tarefa' and a.deleted_at is null and a.completed_at is not null and a.cs_kind is null and a.status = 'concluida' and a.due_at is not null
       and (a.completed_at at time zone tn.timezone)::date <= (a.due_at at time zone tn.timezone)::date
       and not exists (select 1 from work_sprint_items i where i.activity_id = a.id and i.removed_at is null)
       and ${notExists(onTimeKey)}`);
  const mktKey = sql`'tarefa_no_prazo:mkt:' || c.id || ':' || (extract(epoch from c.completed_at) * 1000)::bigint`;
  await add('tarefa_no_prazo', 'mkt_card', sql`
    select ${mktKey} as key, c.id as source_id, c.owner_id, null::uuid[] as participants, c.completed_at as occurred_at, null::bigint as value_cents, null::int as quantity, null as outcome,
           jsonb_build_object('board', 'marketing', 'code', c.code, 'due', c.due_on, 'selfCreated', c.created_by = c.owner_id, 'checklist', jsonb_array_length(c.checklist), 'onTime', true) as context
      from mkt_cards c join tenants tn on tn.id = c.tenant_id
     where c.tenant_id = ${t} and c.archived_at is null and c.column = 'concluido' and c.completed_at is not null and c.due_on is not null
       and (c.completed_at at time zone tn.timezone)::date <= c.due_on
       and ${notExists(mktKey)}`);
  const appKey = sql`'entrega_validada:' || a.id || ':' || (extract(epoch from a.approved_at) * 1000)::bigint`;
  await add('entrega_validada', 'activity', sql`
    select ${appKey} as key, a.id as source_id, a.owner_id, a.participants, a.approved_at as occurred_at, null::bigint as value_cents, null::int as quantity, null as outcome,
           jsonb_build_object('approverId', a.approved_by, 'projectId', a.project_id) as context
      from activities a where a.tenant_id = ${t} and a.deleted_at is null and a.approved_at is not null and a.completed_at is not null and ${notExists(appKey)}`);
  const csKey = sql`'acompanhamento_registrado:' || a.id || ':' || (extract(epoch from a.completed_at) * 1000)::bigint`;
  await add('acompanhamento_registrado', 'activity', sql`
    select ${csKey} as key, a.id as source_id, a.owner_id, null::uuid[] as participants, a.completed_at as occurred_at, null::bigint as value_cents, null::int as quantity, a.cs_kind as outcome,
           jsonb_build_object('contactId', a.contact_id, 'plannedAt', a.cs_planned_at, 'weight', a.cs_weight, 'onTime', a.cs_planned_at is null or a.completed_at::date <= a.cs_planned_at + 3) as context
      from activities a where a.tenant_id = ${t} and a.deleted_at is null and a.cs_kind is not null and a.completed_at is not null and coalesce(a.cs_result, '') <> '' and ${notExists(csKey)}`);
  await add('pesquisa_respondida', 'survey_response', sql`
    select 'pesquisa_respondida:' || r.id as key, r.id as source_id, i.created_by as owner_id, null::uuid[] as participants, r.created_at as occurred_at, null::bigint as value_cents, r.nps_score as quantity,
           case when r.nps_score is null then null when r.nps_score >= 9 then 'promotor' when r.nps_score >= 7 then 'neutro' else 'detrator' end as outcome,
           jsonb_build_object('contactId', r.contact_id, 'surveyId', r.survey_id, 'stakeholderId', r.stakeholder_id) as context
      from survey_responses r join survey_invites i on i.id = r.invite_id where r.tenant_id = ${t} and ${notExists(sql`'pesquisa_respondida:' || r.id`)}`);
  // ABM (Fase 9): fatos do programa de contas estratégicas para indicadores, metas e intervenções
  await add('abm_conta_ativada', 'abm_event', sql`
    select 'abm_conta_ativada:' || e.id as key, a.id as source_id, a.owner_id, null::uuid[] as participants, e.created_at as occurred_at, null::bigint as value_cents, null::int as quantity, null as outcome,
           jsonb_build_object('contactId', a.contact_id, 'priority', a.priority) as context
      from abm_events e join abm_accounts a on a.id = e.abm_id where e.tenant_id = ${t} and e.type = 'situacao' and e.payload->'to'->>'status' = 'ativa' and ${notExists(sql`'abm_conta_ativada:' || e.id`)}`);
  await add('abm_stakeholder_mapeado', 'account_stakeholder', sql`
    select 'abm_stakeholder_mapeado:' || st.id as key, st.id as source_id, coalesce(st.created_by, a.owner_id) as owner_id, null::uuid[] as participants, st.created_at as occurred_at, null::bigint as value_cents, null::int as quantity, null as outcome,
           jsonb_build_object('contactId', st.contact_id, 'kind', case when 'decisor' = any(st.roles) then 'decisor' else 'outro' end, 'priority', a.priority) as context
      from account_stakeholders st join abm_accounts a on a.contact_id = st.contact_id where st.tenant_id = ${t} and ${notExists(sql`'abm_stakeholder_mapeado:' || st.id`)}`);
  await add('abm_influencia_avaliada', 'influence_history', sql`
    select 'abm_influencia_avaliada:' || h.id as key, h.id as source_id, h.actor_id as owner_id, null::uuid[] as participants, h.created_at as occurred_at, null::bigint as value_cents, null::int as quantity, null as outcome,
           jsonb_build_object('stakeholderId', h.stakeholder_id, 'kind', h.context_type) as context
      from stakeholder_influence_history h where h.tenant_id = ${t} and ${notExists(sql`'abm_influencia_avaliada:' || h.id`)}`);
  const abmActKey = sql`'abm_interacao:' || ac.id || ':' || (extract(epoch from ac.completed_at) * 1000)::bigint`;
  await add('abm_interacao', 'activity', sql`
    select ${abmActKey} as key, ac.id as source_id, ac.owner_id, ac.participants, ac.completed_at as occurred_at, null::bigint as value_cents, cardinality(ac.stakeholder_ids) as quantity, ac.type as outcome,
           jsonb_build_object('contactId', ac.contact_id, 'kind', ac.type, 'priority', a.priority, 'withPeople', cardinality(ac.stakeholder_ids) > 0) as context
      from activities ac join abm_accounts a on a.contact_id = ac.contact_id
     where ac.tenant_id = ${t} and ac.deleted_at is null and ac.status = 'concluida' and ac.completed_at is not null and ac.completed_at >= a.created_at and ${notExists(abmActKey)}`);
  await add('abm_play_concluido', 'abm_play_run', sql`
    select 'abm_play_concluido:' || r.id as key, r.id as source_id, r.owner_id, null::uuid[] as participants, r.closed_at as occurred_at, null::bigint as value_cents, null::int as quantity,
           case when r.success_achieved then 'sucesso' else 'sem_sucesso' end as outcome, jsonb_build_object('contactId', r.contact_id, 'playId', r.play_id) as context
      from abm_play_runs r where r.tenant_id = ${t} and r.status = 'concluido' and r.closed_at is not null and ${notExists(sql`'abm_play_concluido:' || r.id`)}`);
  await add('abm_sinal_tratado', 'abm_signal', sql`
    select 'abm_sinal_tratado:' || x.id as key, x.id as source_id, coalesce(x.closed_by, x.owner_id) as owner_id, null::uuid[] as participants, x.closed_at as occurred_at, null::bigint as value_cents, null::int as quantity, x.kind as outcome,
           jsonb_build_object('contactId', x.contact_id, 'kind', x.kind, 'severity', x.severity, 'hoursToResolve', round(extract(epoch from (x.closed_at - x.detected_at)) / 3600.0, 1)) as context
      from abm_signals x where x.tenant_id = ${t} and x.status = 'tratado' and x.closed_at is not null and coalesce(x.closed_by, x.owner_id) is not null and ${notExists(sql`'abm_sinal_tratado:' || x.id`)}`);
  await add('abm_oportunidade_gerada', 'opportunity', sql`
    select 'abm_oportunidade_gerada:' || o.id as key, o.id as source_id, o.owner_id, null::uuid[] as participants, o.created_at as occurred_at, o.value_cents, null::int as quantity, o.stage as outcome,
           jsonb_build_object('contactId', o.contact_id, 'priority', a.priority) as context
      from opportunities o join abm_accounts a on a.contact_id = o.contact_id
     where o.tenant_id = ${t} and o.deleted_at is null and o.duplicated_from_id is null and o.created_at >= a.created_at and ${notExists(sql`'abm_oportunidade_gerada:' || o.id`)}`);
  // E-mail: primeira resposta em caixa compartilhada (com prazo da fila) e conversa resolvida (cada resolução é um fato)
  await add('email_respondido', 'mail_thread', sql`
    select 'email_respondido:' || mt.id as key, mt.id as source_id, mt.first_reply_by as owner_id, null::uuid[] as participants, mt.first_reply_at as occurred_at, null::bigint as value_cents, null::int as quantity,
           case when q.id is null then null when mt.first_reply_at <= mt.first_inbound_at + make_interval(hours => q.sla_hours) then 'no_prazo' else 'fora_prazo' end as outcome,
           jsonb_build_object('minutesToReply', round(extract(epoch from (mt.first_reply_at - mt.first_inbound_at)) / 60.0), 'priority', mt.priority, 'contactId', mt.contact_id, 'queueId', mt.queue_id) as context
      from mail_threads mt join mailboxes mb on mb.id = mt.mailbox_id and mb.kind = 'compartilhada' left join mail_queues q on q.id = mt.queue_id
     where mt.tenant_id = ${t} and mt.first_reply_at is not null and mt.first_inbound_at is not null and mt.first_reply_by is not null and ${notExists(sql`'email_respondido:' || mt.id`)}`);
  await add('email_resolvido', 'mail_thread', sql`
    select 'email_resolvido:' || e.id as key, e.thread_id as source_id, e.actor_id as owner_id, null::uuid[] as participants, e.created_at as occurred_at, null::bigint as value_cents, null::int as quantity, mt.priority as outcome,
           jsonb_build_object('priority', mt.priority, 'contactId', mt.contact_id, 'queueId', mt.queue_id) as context
      from mail_thread_events e join mail_threads mt on mt.id = e.thread_id join mailboxes mb on mb.id = mt.mailbox_id and mb.kind = 'compartilhada'
     where e.tenant_id = ${t} and e.type = 'situacao' and e.payload->>'to' = 'resolvida' and e.actor_id is not null and ${notExists(sql`'email_resolvido:' || e.id`)}`);
  // projetos
  const msKey = sql`'marco_concluido:' || m.id || ':' || (extract(epoch from m.completed_at) * 1000)::bigint`;
  await add('marco_concluido', 'project_milestone', sql`
    select ${msKey} as key, m.id as source_id, p.owner_id, (select array_agg(distinct a.owner_id) from activities a where a.milestone_id = m.id and a.deleted_at is null) as participants,
           m.completed_at as occurred_at, null::bigint as value_cents, null::int as quantity, null as outcome,
           jsonb_build_object('projectId', p.id, 'dueOn', m.due_on, 'onTime', m.due_on is null or m.completed_at::date <= m.due_on) as context
      from project_milestones m join projects p on p.id = m.project_id
     where m.tenant_id = ${t} and m.deleted_at is null and p.deleted_at is null and m.completed_at is not null and ${notExists(msKey)}`);
  const pjKey = sql`'projeto_concluido:' || p.id || ':' || (extract(epoch from p.completed_at) * 1000)::bigint`;
  await add('projeto_concluido', 'project', sql`
    select ${pjKey} as key, p.id as source_id, p.owner_id, (select array_agg(pm.user_id) from project_members pm where pm.project_id = p.id and pm.role <> 'observador') as participants,
           p.completed_at as occurred_at, null::bigint as value_cents, null::int as quantity, p.kind as outcome,
           jsonb_build_object('dueOn', p.due_on, 'onTime', p.due_on is null or p.completed_at::date <= p.due_on) as context
      from projects p where p.tenant_id = ${t} and p.deleted_at is null and p.status = 'concluido' and p.completed_at is not null and ${notExists(pjKey)}`);
  out.push(...(await glpiCandidates(db, t)));
  out.push(...(await sprintCandidates(db, t)));
  return out;
}

/** GLPI (Dados Planejados): assumir, solucionar, responder menção e aprovação — só o que foi feito dentro do prazo. */
async function glpiCandidates(db: DbOrTx, t: string): Promise<Candidate[]> {
  const [st] = await db.select().from(s.glpiSlaSettings).where(eq(s.glpiSlaSettings.tenantId, t)).limit(1);
  if (!st) return [];
  const settings = slaSettingsOf(st);
  const [tn] = await db.select({ tz: s.tenants.timezone }).from(s.tenants).where(eq(s.tenants.id, t)).limit(1);
  // últimos 120 dias com alguma ação; as chaves já gravadas são puladas (a sincronização pode rodar quantas vezes for)
  const tickets = await db.select().from(s.glpiQueueTickets).where(and(eq(s.glpiQueueTickets.tenantId, t), isNull(s.glpiQueueTickets.removedAt), sql`${s.glpiQueueTickets.openedAt} > now() - interval '120 days'`,
    sql`(${s.glpiQueueTickets.takenAt} is not null or ${s.glpiQueueTickets.solvedAt} is not null or ${s.glpiQueueTickets.closedAt} is not null or jsonb_array_length(${s.glpiQueueTickets.mentions}) > 0 or jsonb_array_length(${s.glpiQueueTickets.approvals}) > 0)`));
  if (!tickets.length) return [];
  const done = new Set((await rows<{ k: string }>(db, sql`select idem_key as k from business_events where tenant_id = ${t} and idem_key like 'glpi_%'`)).map((r) => r.k));
  const out: Candidate[] = [];
  for (const k of tickets) {
    for (const e of glpiScoreEvents(k.glpiId, { openedAt: k.openedAt, dueOwnAt: k.dueOwnAt, dueSolveAt: k.dueSolveAt, takenAt: k.takenAt, solvedAt: k.solvedAt, closedAt: k.closedAt, userIds: k.userIds, mentions: k.mentions, approvals: k.approvals }, settings, tn?.tz ?? 'America/Sao_Paulo')) {
      if (done.has(e.key)) continue;
      out.push({ key: e.key, type: e.type, sourceType: 'glpi_ticket', sourceId: k.id, ownerId: e.userId, participants: [], occurredAt: e.at, valueCents: null, quantity: null, outcome: null,
        context: { glpiId: k.glpiId, title: k.title, due: e.due.toISOString(), onTime: true } });
    }
  }
  return out;
}

/**
 * Quadro de Tarefas: tarefa comprometida na Sprint (plano original ou fura-fila, sem ter sido retirada) concluída até o
 * dia do prazo comprometido, no fuso da empresa. Fora do prazo não gera evento, logo não pontua.
 */
async function sprintCandidates(db: DbOrTx, t: string): Promise<Candidate[]> {
  const found = await rows<{ sprint_id: string; activity_id: string; owner_id: string; completed_at: Date; due_at: Date; title: string; board_key: string; week_start: string; entry: string }>(db, sql`
    select i.sprint_id, i.activity_id, i.owner_id, a.completed_at, coalesce(i.due_at, a.due_at) as due_at, a.title, sp.board_key, sp.week_start::text as week_start, i.entry
      from work_sprint_items i
      join work_sprints sp on sp.id = i.sprint_id
      join activities a on a.id = i.activity_id
      join tenants tn on tn.id = i.tenant_id
     where i.tenant_id = ${t} and i.removed_at is null and sp.status in ('andamento','encerrada')
       and a.deleted_at is null and a.status = 'concluida' and a.completed_at is not null and coalesce(i.due_at, a.due_at) is not null
       and a.completed_at > now() - interval '120 days'
       and (a.completed_at at time zone tn.timezone)::date <= (coalesce(i.due_at, a.due_at) at time zone tn.timezone)::date
       and not exists (select 1 from business_events be where be.tenant_id = ${t} and be.idem_key = 'sprint_tarefa_no_prazo:' || i.sprint_id || ':' || i.activity_id)`);
  return found.map((r) => ({
    key: `sprint_tarefa_no_prazo:${r.sprint_id}:${r.activity_id}`, type: 'sprint_tarefa_no_prazo' as BusinessEventType, sourceType: 'activity', sourceId: r.activity_id, ownerId: r.owner_id, participants: [],
    occurredAt: new Date(r.completed_at), valueCents: null, quantity: null, outcome: null,
    context: { title: r.title, board: r.board_key, sprintWeek: r.week_start, entry: r.entry, due: new Date(r.due_at).toISOString(), onTime: true },
  }));
}

/** Eventos válidos cuja origem foi desfeita: invalida com motivo (o histórico fica). */
async function staleEvents(db: DbOrTx, t: string) {
  return rows<{ id: string; reason: string }>(db, sql`
    select be.id, case be.type
        when 'negociacao_ganha' then 'Oportunidade saiu de Ganha'
        when 'negociacao_perdida' then 'Oportunidade saiu de Perdida'
        when 'tarefa_concluida' then 'Tarefa reaberta, cancelada ou removida'
        when 'entrega_validada' then 'Entrega reaberta ou tarefa removida'
        when 'acompanhamento_registrado' then 'Acompanhamento reaberto ou removido'
        when 'abm_interacao' then 'Atividade reaberta ou removida'
        when 'abm_oportunidade_gerada' then 'Oportunidade removida'
        when 'marco_concluido' then 'Marco reaberto ou removido'
        when 'projeto_concluido' then 'Projeto reaberto ou removido'
        when 'sprint_tarefa_no_prazo' then 'Tarefa reaberta, removida ou retirada da Sprint'
        when 'tarefa_no_prazo' then 'Tarefa reaberta, removida, arquivada ou com prazo alterado'
        else 'Origem desfeita' end as reason
      from business_events be
     where be.tenant_id = ${t} and be.validation <> 'invalidado' and (
       (be.type = 'negociacao_ganha' and not exists (select 1 from opportunities o where o.id = be.source_id and o.deleted_at is null and o.stage = 'ganha' and be.idem_key = 'negociacao_ganha:' || o.id || ':' || (extract(epoch from o.won_at) * 1000)::bigint))
    or (be.type = 'negociacao_perdida' and not exists (select 1 from opportunities o where o.id = be.source_id and o.deleted_at is null and o.stage = 'perdida' and be.idem_key = 'negociacao_perdida:' || o.id || ':' || (extract(epoch from o.lost_at) * 1000)::bigint))
    or (be.type = 'abm_interacao' and not exists (select 1 from activities a where a.id = be.source_id and a.deleted_at is null and a.completed_at is not null and be.idem_key like '%:' || (extract(epoch from a.completed_at) * 1000)::bigint))
    or (be.type = 'abm_oportunidade_gerada' and not exists (select 1 from opportunities o where o.id = be.source_id and o.deleted_at is null))
    or (be.type in ('tarefa_concluida', 'acompanhamento_registrado') and not exists (select 1 from activities a where a.id = be.source_id and a.deleted_at is null and a.completed_at is not null and be.idem_key like '%:' || (extract(epoch from a.completed_at) * 1000)::bigint))
    or (be.type = 'tarefa_no_prazo' and be.source_type = 'activity' and not exists (select 1 from activities a join tenants tn on tn.id = a.tenant_id where a.id = be.source_id and a.deleted_at is null and a.status = 'concluida' and a.completed_at is not null and a.due_at is not null and (a.completed_at at time zone tn.timezone)::date <= (a.due_at at time zone tn.timezone)::date and be.idem_key like '%:' || (extract(epoch from a.completed_at) * 1000)::bigint))
    or (be.type = 'tarefa_no_prazo' and be.source_type = 'mkt_card' and not exists (select 1 from mkt_cards c join tenants tn on tn.id = c.tenant_id where c.id = be.source_id and c.archived_at is null and c.column = 'concluido' and c.completed_at is not null and c.due_on is not null and (c.completed_at at time zone tn.timezone)::date <= c.due_on and be.idem_key like '%:' || (extract(epoch from c.completed_at) * 1000)::bigint))
    or (be.type = 'entrega_validada' and not exists (select 1 from activities a where a.id = be.source_id and a.deleted_at is null and a.completed_at is not null and a.approved_at is not null and be.idem_key like '%:' || (extract(epoch from a.approved_at) * 1000)::bigint))
    or (be.type = 'marco_concluido' and not exists (select 1 from project_milestones m where m.id = be.source_id and m.deleted_at is null and m.completed_at is not null and be.idem_key like '%:' || (extract(epoch from m.completed_at) * 1000)::bigint))
    or (be.type = 'sprint_tarefa_no_prazo' and not exists (select 1 from work_sprint_items i join activities a on a.id = i.activity_id where i.activity_id = be.source_id and i.removed_at is null and be.idem_key = 'sprint_tarefa_no_prazo:' || i.sprint_id || ':' || i.activity_id and a.deleted_at is null and a.status = 'concluida'))
    or (be.type = 'projeto_concluido' and not exists (select 1 from projects p where p.id = be.source_id and p.deleted_at is null and p.status = 'concluido' and be.idem_key like '%:' || (extract(epoch from p.completed_at) * 1000)::bigint))
     )`);
}

async function teamInfo(db: DbOrTx, t: string) {
  const ms = await db.select({ userId: s.teamMemberships.userId, teamId: s.teamMemberships.teamId, isLead: s.teamMemberships.isLead }).from(s.teamMemberships).innerJoin(s.teams, eq(s.teams.id, s.teamMemberships.teamId)).where(eq(s.teams.tenantId, t));
  const primaryTeam = (u: string) => ms.find((m) => m.userId === u && !m.isLead)?.teamId ?? ms.find((m) => m.userId === u)?.teamId ?? null;
  const leadsOf = (u: string) => {
    const teams = ms.filter((m) => m.userId === u).map((m) => m.teamId);
    return ms.filter((m) => m.isLead && teams.includes(m.teamId) && m.userId !== u).map((m) => m.userId);
  };
  return { primaryTeam, leadsOf };
}

export type SyncStats = { created: number; invalidated: number; byType: Record<string, number>; ms: number };

/** Roda o projetor para uma empresa. Idempotente: rodar de novo não duplica nada. */
export async function syncBusinessEvents(db: DbOrTx, tenantId: string): Promise<SyncStats> {
  const started = Date.now();
  const { version, config } = await performanceConfig(db, tenantId);
  const cands = await candidates(db, tenantId);
  const team = await teamInfo(db, tenantId);
  const byType: Record<string, number> = {};
  let created = 0;
  for (const c of cands) {
    const def = eventTypeDef(c.type)!;
    const pending = config.validationRequired.includes(c.type);
    const [ev] = await db.insert(s.businessEvents).values({
      tenantId, type: c.type, module: def.module, sourceType: c.sourceType, sourceId: c.sourceId, ownerId: c.ownerId, participants: [...new Set(c.participants)].filter((p) => p !== c.ownerId),
      teamId: c.ownerId ? team.primaryTeam(c.ownerId) : null, occurredAt: c.occurredAt, outcome: c.outcome, valueCents: c.valueCents, quantity: c.quantity,
      validation: pending ? 'pendente' : 'valido', context: c.context, idemKey: c.key, ruleVersion: version,
    }).onConflictDoNothing().returning({ id: s.businessEvents.id });
    if (!ev) continue;
    created++;
    byType[c.type] = (byType[c.type] ?? 0) + 1;
    if (c.ownerId) {
      const credits = computeCredits(config.attribution[c.type] ?? { ownerShareBp: 10_000, participants: true, managers: true }, c.ownerId, c.participants, team.leadsOf(c.ownerId));
      if (credits.length) await db.insert(s.businessEventCredits).values(credits.map((cr) => ({ eventId: ev.id, userId: cr.userId, tenantId, kind: cr.kind, shareBp: cr.shareBp }))).onConflictDoNothing();
    }
  }
  const stale = await staleEvents(db, tenantId);
  for (const st of stale) {
    const r = await db.update(s.businessEvents).set({ validation: 'invalidado', validatedAt: new Date(), validatedBy: null }).where(and(eq(s.businessEvents.id, st.id), sql`${s.businessEvents.validation} <> 'invalidado'`)).returning({ from: sql<string>`'valido'` });
    if (r.length) await db.insert(s.businessEventReviews).values({ tenantId, eventId: st.id, fromValidation: 'valido', toValidation: 'invalidado', reason: st.reason, automatic: true });
  }
  const stats = { created, invalidated: stale.length, byType, ms: Date.now() - started };
  await db.insert(s.businessEventSync).values({ tenantId, lastRunAt: new Date(), stats }).onConflictDoUpdate({ target: s.businessEventSync.tenantId, set: { lastRunAt: new Date(), stats } });
  return stats;
}

/** Atualiza só se a última execução tiver mais de `maxAgeMs` (usado antes de telas de desempenho). */
export async function ensureFreshEvents(db: DbOrTx, tenantId: string, maxAgeMs = 60_000) {
  const [r] = await db.select({ at: s.businessEventSync.lastRunAt }).from(s.businessEventSync).where(eq(s.businessEventSync.tenantId, tenantId)).limit(1);
  if (r && Date.now() - r.at.getTime() < maxAgeMs) return null;
  return syncBusinessEvents(db, tenantId);
}

export async function eventCountsByType(db: DbOrTx, tenantId: string) {
  return db.select({ type: s.businessEvents.type, validation: s.businessEvents.validation, n: sql<number>`count(*)::int` }).from(s.businessEvents).where(eq(s.businessEvents.tenantId, tenantId)).groupBy(s.businessEvents.type, s.businessEvents.validation);
}

