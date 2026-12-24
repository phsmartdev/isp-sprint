/**
 * Motor das jornadas de qualquer objeto (leads, contratos, atividades, contas do Sucesso do Cliente, chamados do GLPI).
 *
 * - Os eventos entram na fila (object_journey_events) por triggers do banco (migração 0205), na MESMA transação da
 *   mudança, seja qual for o caminho (tela, importação, integração, GLPI). Um rollback descarta o evento.
 * - A fila é processada logo depois de cada requisição que grava (agendado no próprio processo) e também a cada
 *   5 minutos pela rotina de coleta, que ainda confere os gatilhos por tempo (parado, sem contato, vencendo, atrasada).
 * - Gatilhos de evento valem para todo objeto do tipo; "entrou na etapa" e "parado" valem para quem está na jornada.
 *   A ação "mover para etapa" coloca o objeto na jornada se ele ainda não estiver nela.
 * - Uma automação que falha nunca desfaz a ação do usuário; o resultado fica em object_journey_runs.
 */
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { renderTemplate, type JourneyObject, type ObjectAction, type ObjectTrigger } from '@isp/shared';
import type { Config } from '../config';
import type { DB, DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { publicLink } from './alerts';
import { sendEmail, tenantName } from './email';

const MAX_DEPTH = 3;
export type ObjectEvent = { object: JourneyObject; objectId: string; type: string; data?: Record<string, unknown>; actorId?: string | null };

// ------------------------------------------------------------------ fila
let drainer: ((tenantId: string) => Promise<unknown>) | null = null;
const scheduled = new Set<string>();
/** O app registra quem processa a fila (com o banco e a configuração dele). */
export function registerObjectJourneyDrainer(fn: ((tenantId: string) => Promise<unknown>) | null) { drainer = fn; }

/** Agenda o processamento da fila da empresa (chamado depois de cada requisição que grava). */
export function scheduleObjectDrain(tenantId: string) {
  if (drainer && !scheduled.has(tenantId)) {
    scheduled.add(tenantId);
    setTimeout(() => { scheduled.delete(tenantId); drainer?.(tenantId).catch((e) => console.error('jornadas: fila', e)); }, 300).unref?.();
  }
}

/** Processa os eventos pendentes (de uma empresa ou de todas). Idempotente: cada evento é marcado ao terminar. */
export async function drainObjectEvents(db: DB, config: Config, tenantId?: string, limit = 500) {
  const rows = await db.execute<{ id: string; tenant_id: string; object: JourneyObject; object_id: string; type: string; data: Record<string, unknown>; actor_id: string | null }>(sql`
    update object_journey_events set processed_at = now()
    where id in (select id from object_journey_events where processed_at is null ${tenantId ? sql`and tenant_id = ${tenantId}` : sql``} order by created_at limit ${limit} for update skip locked)
    returning id, tenant_id, object, object_id, type, data, actor_id`);
  let ran = 0;
  for (const r of rows.rows) {
    try {
      ran += (await handleEvent(db, config, r.tenant_id, { object: r.object, objectId: r.object_id, type: r.type, data: r.data, actorId: r.actor_id }, 0)).length;
    } catch (e) {
      await db.update(s.objectJourneyEvents).set({ error: (e as Error).message.slice(0, 500) }).where(eq(s.objectJourneyEvents.id, r.id));
    }
  }
  return { eventos: rows.rows.length, automacoes: ran };
}

// ------------------------------------------------------------------ objetos
type ObjInfo = { title: string; ownerId: string | null; contactId: string | null; contactName: string | null; contactEmail: string | null; path: string; links: { leadId?: string | null; contractId?: string | null; contactId?: string | null; opportunityId?: string | null } };

export async function objectInfo(db: DbOrTx, tenantId: string, object: JourneyObject, id: string): Promise<ObjInfo | null> {
  if (object === 'lead') {
    const r = await db.execute<{ name: string; owner_id: string | null; contact_id: string; email: string | null }>(sql`select c.name, l.owner_id, l.contact_id, c.email from leads l join contacts c on c.id = l.contact_id where l.id = ${id} and l.tenant_id = ${tenantId} and l.deleted_at is null`);
    const x = r.rows[0];
    return x ? { title: x.name, ownerId: x.owner_id, contactId: x.contact_id, contactName: x.name, contactEmail: x.email, path: '/leads', links: { leadId: id, contactId: x.contact_id } } : null;
  }
  if (object === 'contrato') {
    const r = await db.execute<{ code: number; name: string; email: string | null; contact_id: string; owner: string | null; opportunity_id: string | null }>(sql`
      select k.code, c.name, c.email, k.contact_id, coalesce(k.commercial_owner_id, k.operational_owner_id, k.admin_owner_id, k.created_by) as owner, k.opportunity_id
      from contracts k join contacts c on c.id = k.contact_id where k.id = ${id} and k.tenant_id = ${tenantId}`);
    const x = r.rows[0];
    return x ? { title: `Contrato ${x.code} · ${x.name}`, ownerId: x.owner, contactId: x.contact_id, contactName: x.name, contactEmail: x.email, path: `/contracts/${id}`, links: { contractId: id, contactId: x.contact_id } } : null;
  }
  if (object === 'atividade') {
    const r = await db.execute<{ title: string; owner_id: string | null; contact_id: string | null; name: string | null; email: string | null; lead_id: string | null; contract_id: string | null; opportunity_id: string | null }>(sql`
      select a.title, a.owner_id, a.contact_id, c.name, c.email, a.lead_id, a.contract_id, a.opportunity_id
      from activities a left join contacts c on c.id = a.contact_id where a.id = ${id} and a.tenant_id = ${tenantId} and a.deleted_at is null`);
    const x = r.rows[0];
    return x ? { title: x.title, ownerId: x.owner_id, contactId: x.contact_id, contactName: x.name, contactEmail: x.email, path: '/activities', links: { leadId: x.lead_id, contractId: x.contract_id, contactId: x.contact_id, opportunityId: x.opportunity_id } } : null;
  }
  if (object === 'conta') {
    const r = await db.execute<{ name: string; email: string | null; owner: string | null }>(sql`
      select c.name, c.email, coalesce((select a.csm_id from cs_accounts a where a.contact_id = c.id and a.tenant_id = c.tenant_id limit 1), c.owner_id) as owner
      from contacts c where c.id = ${id} and c.tenant_id = ${tenantId} and c.deleted_at is null`);
    const x = r.rows[0];
    return x ? { title: x.name, ownerId: x.owner, contactId: id, contactName: x.name, contactEmail: x.email, path: `/customers/${id}`, links: { contactId: id } } : null;
  }
  const r = await db.execute<{ glpi_id: number; title: string; owner: string | null; entity_name: string | null }>(sql`
    select t.glpi_id, t.title, t.user_ids[1] as owner, t.entity_name from glpi_queue_tickets t where t.id = ${id} and t.tenant_id = ${tenantId}`);
  const x = r.rows[0];
  return x ? { title: `#${x.glpi_id} ${x.title}`, ownerId: x.owner, contactId: null, contactName: x.entity_name, contactEmail: null, path: '/dados-planejados', links: {} } : null;
}

// ------------------------------------------------------------------ jornada e etapas
type Journey = typeof s.objectJourneys.$inferSelect;
type Auto = typeof s.objectJourneyAutomations.$inferSelect;

async function stagesOf(db: DbOrTx, journeyId: string) {
  return db.select().from(s.objectJourneyStages).where(and(eq(s.objectJourneyStages.journeyId, journeyId), eq(s.objectJourneyStages.active, true))).orderBy(asc(s.objectJourneyStages.position));
}

/**
 * Coloca o objeto na etapa (entra na jornada se ainda não estiver). Devolve a etapa nova, ou null se nada mudou.
 * Não roda automações: quem chama decide (handleEvent / moveItem).
 */
export async function placeInStage(db: DbOrTx, j: Journey, objectId: string, stageKey: string | null, actorId: string | null, reason: string) {
  const stages = await stagesOf(db, j.id);
  const st = stageKey ? stages.find((x) => x.key === stageKey) : stages.find((x) => x.kind === 'open') ?? stages[0];
  if (!st) throw new Error(stageKey ? `Etapa ${stageKey} não existe nesta jornada` : 'Jornada sem etapas');
  const [cur] = await db.select().from(s.objectJourneyItems).where(and(eq(s.objectJourneyItems.journeyId, j.id), eq(s.objectJourneyItems.objectId, objectId))).limit(1);
  if (cur && !cur.removedAt && cur.stageKey === st.key) return null;
  const now = new Date();
  let itemId: string;
  if (cur) {
    await db.update(s.objectJourneyItems).set({ stageKey: st.key, stageChangedAt: now, updatedAt: now, removedAt: null }).where(eq(s.objectJourneyItems.id, cur.id));
    itemId = cur.id;
  } else {
    const [it] = await db.insert(s.objectJourneyItems).values({ tenantId: j.tenantId, journeyId: j.id, object: j.object, objectId, stageKey: st.key, addedBy: actorId }).returning({ id: s.objectJourneyItems.id });
    itemId = it!.id;
  }
  await db.insert(s.objectJourneyItemEvents).values({ tenantId: j.tenantId, itemId, fromStage: cur && !cur.removedAt ? cur.stageKey : null, toStage: st.key, actorId, reason });
  return st.key;
}

/** Move pela tela (ou entra na jornada) e roda as automações de "entrou na etapa". */
export async function moveItem(db: DB, config: Config, j: Journey, objectId: string, stageKey: string | null, actorId: string | null, reason: string) {
  const to = await placeInStage(db, j, objectId, stageKey, actorId, reason);
  if (to) await runFor(db, config, j, { object: j.object as JourneyObject, objectId, type: 'entrou_na_etapa', data: { stage: to }, actorId }, 0);
  return to;
}

// ------------------------------------------------------------------ gatilhos
function matches(t: ObjectTrigger, ev: ObjectEvent) {
  if (t.tipo !== ev.type) return false;
  if (t.tipo === 'entrou_na_etapa') return t.etapa === ev.data?.stage;
  if (t.tipo === 'status_mudou' || t.tipo === 'fase_mudou') return t.valor === ev.data?.to;
  if (t.tipo === 'pesquisa_respondida') return t.nota == null || (typeof ev.data?.nps === 'number' && (ev.data.nps as number) <= t.nota);
  return true;
}

async function handleEvent(db: DB, config: Config, tenantId: string, ev: ObjectEvent, depth: number) {
  const journeys = await db.select().from(s.objectJourneys).where(and(eq(s.objectJourneys.tenantId, tenantId), eq(s.objectJourneys.object, ev.object), eq(s.objectJourneys.active, true))).orderBy(asc(s.objectJourneys.position));
  const out: { automation: string; status: string }[] = [];
  for (const j of journeys) {
    // entrada automática: qualquer evento do objeto o coloca na primeira etapa (uma vez)
    if (j.autoEnter) {
      const [has] = await db.select({ id: s.objectJourneyItems.id }).from(s.objectJourneyItems).where(and(eq(s.objectJourneyItems.journeyId, j.id), eq(s.objectJourneyItems.objectId, ev.objectId))).limit(1);
      if (!has) {
        const to = await placeInStage(db, j, ev.objectId, null, ev.actorId ?? null, 'Entrada automática');
        if (to) out.push(...(await runFor(db, config, j, { ...ev, type: 'entrou_na_etapa', data: { stage: to } }, depth)));
      }
    }
    out.push(...(await runFor(db, config, j, ev, depth)));
  }
  return out;
}

/** Roda as automações da jornada que casam com o evento. Gatilhos de etapa só valem para quem está na jornada. */
async function runFor(db: DB, config: Config, j: Journey, ev: ObjectEvent, depth: number, only?: { automationId: string; dedupeKey: string }) {
  if (depth >= MAX_DEPTH) return [];
  const autos = await db.select().from(s.objectJourneyAutomations).where(and(eq(s.objectJourneyAutomations.journeyId, j.id), eq(s.objectJourneyAutomations.active, true))).orderBy(asc(s.objectJourneyAutomations.position));
  const list = only ? autos.filter((a) => a.id === only.automationId) : autos.filter((a) => matches(a.trigger as ObjectTrigger, ev));
  const out: { automation: string; status: string }[] = [];
  for (const a of list) out.push(await runOne(db, config, j, a, ev, depth, only?.dedupeKey ?? null));
  return out;
}

async function runOne(db: DB, config: Config, j: Journey, a: Auto, ev: ObjectEvent, depth: number, dedupeKey: string | null) {
  const tenantId = j.tenantId;
  if (dedupeKey) {
    // reserva a execução: a mesma condição agendada não dispara duas vezes, nem em rotinas simultâneas
    const r = await db.insert(s.objectJourneyRuns).values({ tenantId, automationId: a.id, object: ev.object, objectId: ev.objectId, status: 'ok', dedupeKey, detail: { event: ev.type, actions: [] } }).onConflictDoNothing().returning({ id: s.objectJourneyRuns.id });
    if (!r.length) return { automation: a.name, status: 'repetido' };
    const res = await execAll(db, config, j, a, ev, depth);
    await db.update(s.objectJourneyRuns).set({ status: res.status, detail: res.detail }).where(eq(s.objectJourneyRuns.id, r[0]!.id));
    return { automation: a.name, status: res.status };
  }
  const res = await execAll(db, config, j, a, ev, depth);
  await db.insert(s.objectJourneyRuns).values({ tenantId, automationId: a.id, object: ev.object, objectId: ev.objectId, status: res.status, detail: res.detail });
  return { automation: a.name, status: res.status };
}

async function execAll(db: DB, config: Config, j: Journey, a: Auto, ev: ObjectEvent, depth: number) {
  const info = await objectInfo(db, j.tenantId, ev.object, ev.objectId);
  if (!info) return { status: 'ignorado' as const, detail: { event: ev.type, reason: 'objeto não encontrado ou excluído' } };
  const actions: Record<string, unknown>[] = [];
  let status: 'ok' | 'erro' = 'ok';
  for (const action of a.actions as ObjectAction[]) {
    try {
      actions.push({ action: action.tipo, ...(await execute(db, config, j, a.name, ev, info, action, depth)) });
    } catch (e) {
      status = 'erro';
      actions.push({ action: action.tipo, error: (e as Error).message.slice(0, 300) });
    }
  }
  return { status, detail: { event: ev.type, data: ev.data ?? null, title: info.title, actions } };
}

// ------------------------------------------------------------------ ações
async function execute(db: DB, config: Config, j: Journey, automationName: string, ev: ObjectEvent, info: ObjInfo, action: ObjectAction, depth: number): Promise<Record<string, unknown>> {
  const tenantId = j.tenantId;
  const actorId = ev.actorId ?? null;
  const person = (v: string) => (v === 'dono' ? info.ownerId : v);
  const link = publicLink(config, info.path);
  const stageName = async () => {
    const [it] = await db.select({ stage: s.objectJourneyItems.stageKey }).from(s.objectJourneyItems).where(and(eq(s.objectJourneyItems.journeyId, j.id), eq(s.objectJourneyItems.objectId, ev.objectId), isNull(s.objectJourneyItems.removedAt))).limit(1);
    if (!it) return '';
    return (await stagesOf(db, j.id)).find((x) => x.key === it.stage)?.name ?? it.stage;
  };
  const ownerOf = async (id: string | null) => {
    if (!id) return null;
    const [u] = await db.select({ id: s.users.id, name: s.users.name, email: s.users.email, active: s.users.active }).from(s.users).where(and(eq(s.users.id, id), eq(s.users.tenantId, tenantId))).limit(1);
    return u?.active ? u : null;
  };
  const vars = async () => ({ 'objeto.nome': info.title, 'cliente.nome': info.contactName ?? '', 'responsavel.nome': (await ownerOf(info.ownerId))?.name ?? '', 'etapa.nome': await stageName(), 'jornada.nome': j.name, link, 'empresa.nome': await tenantName(db, tenantId) });

  if (action.tipo === 'criar_tarefa') {
    const ownerId = person(action.responsavel);
    const owner = await ownerOf(ownerId);
    if (!owner) throw new Error(ownerId ? 'Responsável inativo ou inexistente' : 'O objeto não tem responsável: escolha uma pessoa na ação');
    const due = new Date(Date.now() + (action.prazoDias === 0 ? 2 * 3_600_000 : action.prazoDias * 86_400_000));
    // isp.oj_skip: a tarefa criada aqui não dispara de novo as jornadas de atividade (evita repetição sem fim)
    return db.transaction(async (db) => {
    await db.execute(sql`select set_config('isp.oj_skip', '1', true)`);
    const [t] = await db.insert(s.activities).values({ tenantId, type: action.tipoAtividade, title: action.titulo, notes: `Criada pela automação “${automationName}” (jornada ${j.name}) · ${info.title}`, dueAt: due, priority: 'media', ownerId: owner.id, leadId: info.links.leadId ?? null, contractId: info.links.contractId ?? null, contactId: info.links.contactId ?? null, opportunityId: info.links.opportunityId ?? null, createdBy: actorId }).returning({ id: s.activities.id });
    await db.insert(s.activityEvents).values({ tenantId, activityId: t!.id, type: 'created', actorId, payload: { automation: automationName, journey: j.name, object: ev.object, objectId: ev.objectId } });
    return { activityId: t!.id };
    });
  }

  if (action.tipo === 'notificar') {
    const owner = await ownerOf(info.ownerId);
    if (!owner) return { skipped: 'objeto sem responsável ativo' };
    const v = await vars();
    const text = renderTemplate(action.mensagem, v).slice(0, 500);
    if (action.canais.includes('sistema')) {
      await db.insert(s.userNotifications).values({ tenantId, userId: owner.id, module: 'jornadas', event: 'automacao', title: `${automationName}: ${info.title}`.slice(0, 200), body: text, link: info.path, dedupeKey: `oj:${ev.objectId}:${automationName}:${Date.now()}` });
    }
    if (action.canais.includes('email')) {
      const r = await sendEmail(db, { tenantId, kind: 'automacao', brand: { audience: 'interno', module: 'Jornadas' }, to: owner.email, subject: `${automationName}: ${info.title}`.slice(0, 200), text: `${text}\n\n${link}`, contractId: info.links.contractId ?? null, createdBy: actorId });
      if (!r.ok) throw new Error(r.error);
    }
    return { notified: owner.name, channels: action.canais };
  }

  if (action.tipo === 'enviar_email') {
    let to: string[] = [];
    if (action.para === 'responsavel') { const o = await ownerOf(info.ownerId); to = o ? [o.email] : []; }
    if (action.para === 'cliente') to = info.contactEmail ? [info.contactEmail] : [];
    if (action.para === 'gerencia') {
      const r = await db.execute<{ email: string }>(sql`select u.email from users u where u.tenant_id = ${tenantId} and u.active and exists (select 1 from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = u.id and r.key in ('gerencia', 'administrador'))`);
      to = r.rows.map((x) => x.email);
    }
    if (!to.length) return { skipped: 'sem destinatário com e-mail' };
    const v = await vars();
    for (const addr of to) {
      const r = await sendEmail(db, { tenantId, kind: 'automacao', channel: action.para === 'cliente' ? (ev.object === 'lead' ? 'comercial' : 'sucesso') : 'sistema', brand: { audience: action.para === 'cliente' ? 'externo' : 'interno', module: 'Relacionamento' }, to: addr, subject: renderTemplate(action.assunto, v), text: renderTemplate(action.corpo, v), contractId: info.links.contractId ?? null, createdBy: actorId });
      if (!r.ok) throw new Error(r.error);
    }
    return { sent: to };
  }

  if (action.tipo === 'mover_etapa') {
    const to = await placeInStage(db, j, ev.objectId, action.etapa, actorId, `Automação “${automationName}”`);
    if (!to) return { skipped: 'já está na etapa' };
    await runFor(db, config, j, { ...ev, type: 'entrou_na_etapa', data: { stage: to } }, depth + 1);
    return { to };
  }

  // atribuir
  const ownerId = person(action.responsavel);
  const owner = await ownerOf(ownerId);
  if (!owner) throw new Error('Responsável inativo ou inexistente');
  if (ev.object === 'lead') await db.update(s.leads).set({ ownerId: owner.id, updatedAt: new Date(), rowVersion: sql`${s.leads.rowVersion} + 1` }).where(and(eq(s.leads.id, ev.objectId), eq(s.leads.tenantId, tenantId)));
  else if (ev.object === 'atividade') await db.update(s.activities).set({ ownerId: owner.id, updatedAt: new Date(), rowVersion: sql`${s.activities.rowVersion} + 1` }).where(and(eq(s.activities.id, ev.objectId), eq(s.activities.tenantId, tenantId)));
  else if (ev.object === 'conta') {
    const r = await db.update(s.csAccounts).set({ csmId: owner.id, updatedAt: new Date() }).where(and(eq(s.csAccounts.contactId, ev.objectId), eq(s.csAccounts.tenantId, tenantId))).returning({ id: s.csAccounts.id });
    if (!r.length) await db.update(s.contacts).set({ ownerId: owner.id, updatedAt: new Date() }).where(and(eq(s.contacts.id, ev.objectId), eq(s.contacts.tenantId, tenantId)));
  } else throw new Error('Este objeto não tem responsável que a automação possa trocar');
  return { ownerId: owner.id };
}

// ------------------------------------------------------------------ gatilhos por tempo
/**
 * Confere os gatilhos por tempo de todas as empresas: parado na etapa, lead sem contato, contrato vencendo,
 * atividade atrasada e chamado com SLA estourado. Cada condição dispara uma vez (chave de repetição em object_journey_runs).
 */
export async function runTimedObjectTriggers(db: DB, config: Config) {
  const autos = await db.select({ a: s.objectJourneyAutomations, j: s.objectJourneys }).from(s.objectJourneyAutomations)
    .innerJoin(s.objectJourneys, eq(s.objectJourneys.id, s.objectJourneyAutomations.journeyId))
    .where(and(eq(s.objectJourneyAutomations.active, true), eq(s.objectJourneys.active, true), sql`${s.objectJourneyAutomations.trigger}->>'tipo' in ('parado','sem_contato','vencendo','atrasada','atrasado')`));
  let ran = 0;
  for (const { a, j } of autos) {
    const t = a.trigger as ObjectTrigger;
    const days = t.dias ?? 0;
    let rows: { id: string; k: string }[] = [];
    if (t.tipo === 'parado' && days) {
      rows = (await db.execute<{ id: string; k: string }>(sql`
        select i.object_id as id, 'parado:' || i.stage_key || ':' || to_char(i.stage_changed_at, 'YYYYMMDDHH24MISS') as k
        from object_journey_items i join object_journey_stages st on st.journey_id = i.journey_id and st.key = i.stage_key
        where i.journey_id = ${j.id} and i.removed_at is null and st.kind = 'open'
          ${t.etapa ? sql`and i.stage_key = ${t.etapa}` : sql``}
          and i.stage_changed_at < now() - make_interval(days => ${days}) limit 500`)).rows;
    } else if (j.object === 'lead' && t.tipo === 'sem_contato' && days) {
      rows = (await db.execute<{ id: string; k: string }>(sql`
        select l.id, 'sem_contato:' || to_char(coalesce(l.last_contact_at, l.created_at), 'YYYYMMDDHH24MISS') as k from leads l
        where l.tenant_id = ${j.tenantId} and l.deleted_at is null and l.status not in ('convertido','descartado')
          and coalesce(l.last_contact_at, l.created_at) < now() - make_interval(days => ${days}) limit 500`)).rows;
    } else if (j.object === 'contrato' && t.tipo === 'vencendo' && days) {
      rows = (await db.execute<{ id: string; k: string }>(sql`
        select k.id, 'vencendo:' || v.end_at::text as k from contracts k
        join contract_versions v on v.contract_id = k.id and v.version = k.current_version
        where k.tenant_id = ${j.tenantId} and k.archived_at is null and k.stage not in ('encerramento','arquivado')
          and v.end_at is not null and v.end_at >= current_date and v.end_at <= current_date + ${days}::int limit 500`)).rows;
    } else if (j.object === 'atividade' && t.tipo === 'atrasada' && days) {
      rows = (await db.execute<{ id: string; k: string }>(sql`
        select a.id, 'atrasada:' || to_char(a.due_at, 'YYYYMMDDHH24MISS') as k from activities a
        where a.tenant_id = ${j.tenantId} and a.deleted_at is null and a.completed_at is null and a.due_at is not null
          and a.due_at < now() - make_interval(days => ${days}) limit 500`)).rows;
    } else if (j.object === 'chamado' && t.tipo === 'atrasado') {
      rows = (await db.execute<{ id: string; k: string }>(sql`
        select t.id, 'atrasado:' || to_char(t.due_solve_at, 'YYYYMMDDHH24MISS') as k from glpi_queue_tickets t
        where t.tenant_id = ${j.tenantId} and t.removed_at is null and t.solved_at is null and t.closed_at is null and t.due_solve_at is not null and t.due_solve_at < now() limit 500`)).rows;
    }
    for (const r of rows) {
      const res = await runFor(db, config, j, { object: j.object as JourneyObject, objectId: r.id, type: t.tipo, actorId: null }, 0, { automationId: a.id, dedupeKey: r.k });
      ran += res.filter((x) => x.status !== 'repetido').length;
    }
  }
  return { agendadas: ran };
}

/** Rotina de 5 minutos: processa a fila e confere os gatilhos por tempo. */
export async function runObjectJourneyRoutine(db: DB, config: Config) {
  const fila = await drainObjectEvents(db, config);
  const tempo = await runTimedObjectTriggers(db, config);
  // eventos já processados ficam 30 dias (para conferência) e depois saem
  await db.execute(sql`delete from object_journey_events where processed_at < now() - interval '30 days'`);
  return { ...fila, ...tempo };
}
