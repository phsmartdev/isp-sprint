/**
 * Automações das jornadas. Rodam depois que a ação do usuário foi gravada: uma automação que falha
 * nunca desfaz a ação principal; o resultado de cada uma fica em automation_runs.
 * Proteção contra laço: no máximo 3 níveis (ex.: perdida → duplica → criada → move …).
 */
import { CS_KEY } from './customerSuccess';
import { ensureJourneyTasks } from './scoreJourneys';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { renderTemplate, type Automation, type AutomationAction } from '@isp/shared';
import { exceptionHit, type ExceptionRule } from '@isp/domain';
import type { Config } from '../config';
import type { DB } from '../db/client';
import * as s from '../db/schema';
import { brl, sendEmail, tenantName } from './email';
import { publicLink } from './alerts';
import { zapiCfg } from './contractNotify';
import { sendZapiText, waPhone } from './whatsapp';
import { createHash, randomBytes } from 'node:crypto';
import { notificationAllowed, SUPPRESSED_TEXT } from './notificationGate';

export type AutomationEvent = { type: 'criada' | 'entrou_na_etapa' | 'ganha' | 'perdida' | 'parada' | 'chamado_retorno' | 'email_lido'; stage?: string; automationId?: string; origem?: 'glpi' | 'ixc' | 'email'; detail?: string };
type Ctx = { db: DB; config: Config; tenantId: string; actorId: string | null; depth: number };

const MAX_DEPTH = 3;

async function loadOpp(db: DB, tenantId: string, id: string) {
  const [o] = await db
    .select({ opp: s.opportunities, contactName: s.contacts.name, contactPhone: s.contacts.phone, contactEmail: s.contacts.email, pipelineKey: s.pipelines.key, pipelineName: s.pipelines.name, planName: s.plans.name, ownerName: s.users.name, ownerEmail: s.users.email, contactSegment: s.contacts.segment, contactNature: s.contacts.nature })
    .from(s.opportunities)
    .innerJoin(s.contacts, eq(s.contacts.id, s.opportunities.contactId))
    .innerJoin(s.pipelines, eq(s.pipelines.id, s.opportunities.pipelineId))
    .innerJoin(s.users, eq(s.users.id, s.opportunities.ownerId))
    .leftJoin(s.plans, eq(s.plans.id, s.opportunities.planId))
    .where(and(eq(s.opportunities.id, id), eq(s.opportunities.tenantId, tenantId)))
    .limit(1);
  return o ?? null;
}

export async function runAutomations(db: DB, config: Config, tenantId: string, actorId: string | null, opportunityId: string, event: AutomationEvent, depth = 0) {
  if (depth >= MAX_DEPTH) return [];
  const o = await loadOpp(db, tenantId, opportunityId);
  if (!o) return [];
  // jornada de pontuação: tarefas da etapa nascem com o peso (falha aqui não impede as automações)
  if (event.type === 'criada' || event.type === 'entrou_na_etapa') {
    await ensureJourneyTasks(db, tenantId, actorId, opportunityId, { stage: event.type === 'criada' ? o.opp.stage : event.stage ?? o.opp.stage, creation: event.type === 'criada' }).catch((e) => console.error('tarefas da jornada', e));
  }
  const autos = await db
    .select()
    .from(s.pipelineAutomations)
    .where(and(eq(s.pipelineAutomations.pipelineId, o.opp.pipelineId), eq(s.pipelineAutomations.active, true)))
    .orderBy(asc(s.pipelineAutomations.position));
  const matching = autos.filter((a) => {
    const t = a.trigger as Automation['gatilho'];
    if (event.automationId) return a.id === event.automationId;
    if (t.tipo !== event.type) return false;
    if (t.tipo === 'entrou_na_etapa') return t.etapa === event.stage;
    if (t.tipo === 'chamado_retorno') return !t.origem || t.origem === 'qualquer' || t.origem === event.origem;
    return true;
  });
  const results: { automation: string; status: string }[] = [];
  for (const a of matching) {
    // exceções: não roda (fica registrado o porquê)
    const skip = exceptionHit((a.trigger as Automation['gatilho']).excecoes as ExceptionRule[] | undefined, { saleKind: o.opp.saleKind ?? null, segment: o.contactSegment ?? null, nature: o.contactNature ?? null, branchId: o.opp.branchId ?? null, valueCents: o.opp.valueCents ?? null });
    if (skip) {
      await db.insert(s.automationRuns).values({ tenantId, automationId: a.id, opportunityId, status: 'ignorado', detail: { event: event.type, stage: event.stage ?? null, reason: skip } });
      results.push({ automation: a.name, status: 'ignorado' });
      continue;
    }
    const detail: Record<string, unknown>[] = [];
    let status: 'ok' | 'erro' = 'ok';
    for (const action of a.actions as AutomationAction[]) {
      try {
        detail.push({ action: action.tipo, ...(await execute({ db, config, tenantId, actorId, depth }, a.name, opportunityId, action)) });
      } catch (e) {
        status = 'erro';
        detail.push({ action: action.tipo, error: (e as Error).message.slice(0, 300) });
      }
    }
    await db.insert(s.automationRuns).values({ tenantId, automationId: a.id, opportunityId, status, detail: { event: event.type, stage: event.stage ?? null, origem: event.origem ?? null, about: event.detail ?? null, actions: detail } });
    await db.insert(s.opportunityEvents).values({ tenantId, opportunityId, type: 'automation_ran', actorId, payload: { automation: a.name, status, actions: detail.map((d) => d.action) } });
    results.push({ automation: a.name, status });
  }
  return results;
}

async function execute(ctx: Ctx, automationName: string, opportunityId: string, action: AutomationAction): Promise<Record<string, unknown>> {
  const { db, tenantId } = ctx;
  const o = await loadOpp(db, tenantId, opportunityId);
  if (!o) throw new Error('Oportunidade não encontrada');
  const person = (v: string) => (v === 'dono' || v === 'mesmo' ? o.opp.ownerId : v);

  if (action.tipo === 'criar_tarefa') {
    const due = new Date(Date.now() + (action.prazoDias === 0 ? 2 * 3_600_000 : action.prazoDias * 86_400_000));
    const [a] = await db
      .insert(s.activities)
      .values({ tenantId, type: action.tipoAtividade, title: action.titulo, notes: `Criada pela automação “${automationName}”`, dueAt: due, priority: 'media', ownerId: person(action.responsavel), opportunityId, contactId: o.opp.contactId, createdBy: ctx.actorId })
      .returning({ id: s.activities.id });
    await db.insert(s.activityEvents).values({ tenantId, activityId: a!.id, type: 'created', actorId: ctx.actorId, payload: { automation: automationName } });
    return { activityId: a!.id };
  }

  if (action.tipo === 'enviar_email') {
    const vars = {
      'cliente.nome': o.contactName, 'cliente.telefone': o.contactPhone ?? '', 'responsavel.nome': o.ownerName, 'oportunidade.titulo': o.opp.title,
      'etapa.nome': o.opp.stage, 'jornada.nome': o.pipelineName, 'plano.nome': o.planName ?? '', 'plano.valor': brl(o.opp.valueCents),
      link: publicLink(ctx.config, `/opportunities/${opportunityId}`), 'empresa.nome': await tenantName(db, tenantId),
    };
    let to: string[] = [];
    if (action.para === 'cliente') to = o.contactEmail ? [o.contactEmail] : [];
    if (action.para === 'responsavel') to = [o.ownerEmail];
    if (action.para === 'gerencia') {
      const r = await db.execute<{ email: string }>(sql`select u.email from users u where u.tenant_id = ${tenantId} and u.active and exists (select 1 from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = u.id and r.key in ('gerencia', 'administrador'))`);
      to = r.rows.map((x) => x.email);
    }
    if (!to.length) return { skipped: 'sem destinatário com e-mail' };
    const sent = [];
    for (const addr of to) {
      const r = await sendEmail(db, { tenantId, kind: 'automacao', channel: action.para === 'cliente' ? (o.pipelineKey === CS_KEY ? 'sucesso' : 'comercial') : 'sistema', brand: { audience: action.para === 'cliente' ? 'externo' : 'interno', module: 'Comercial' }, to: addr, subject: renderTemplate(action.assunto, vars), text: renderTemplate(action.corpo, vars), opportunityId, createdBy: ctx.actorId });
      if (!r.ok) throw new Error(r.error);
      sent.push(addr);
    }
    return { sent };
  }

  if (action.tipo === 'enviar_whatsapp' || action.tipo === 'enviar_pesquisa' || action.tipo === 'notificar') {
    const vars = {
      'cliente.nome': o.contactName, 'cliente.telefone': o.contactPhone ?? '', 'responsavel.nome': o.ownerName, 'oportunidade.titulo': o.opp.title,
      'etapa.nome': o.opp.stage, 'jornada.nome': o.pipelineName, 'plano.nome': o.planName ?? '', 'plano.valor': brl(o.opp.valueCents),
      link: publicLink(ctx.config, `/opportunities/${opportunityId}`), 'empresa.nome': await tenantName(db, tenantId),
    };
    const people = await recipientsOf(db, tenantId, o, action.para);
    if (action.tipo === 'enviar_whatsapp') {
      const zapi = await zapiCfg(db, tenantId);
      if (!zapi) throw new Error('WhatsApp (Z-API) não configurado');
      if (!(await notificationAllowed(db, tenantId, 'whatsapp.automacoes'))) throw new Error(SUPPRESSED_TEXT);
      const text = renderTemplate(action.mensagem, vars), sent: string[] = [], missing: string[] = [];
      for (const p of people) {
        const to = waPhone(p.phone);
        if (!to) { missing.push(p.name); continue; }
        await sendZapiText(zapi, to, text);
        sent.push(p.name);
      }
      if (!sent.length) return { skipped: `sem WhatsApp${missing.length ? `: ${missing.join(', ')}` : ''}` };
      return { sent, missing };
    }
    if (action.tipo === 'notificar') {
      const text = renderTemplate(action.mensagem, vars).slice(0, 500), done: string[] = [];
      const users = people.filter((p) => p.userId);
      if (!users.length) return { skipped: 'sem responsável ou participantes' };
      if (action.canais.includes('sistema')) {
        await db.insert(s.userNotifications).values(users.map((p) => ({ tenantId, userId: p.userId!, module: 'oportunidades', event: 'automacao', title: `${automationName}: ${o.contactName}`.slice(0, 200), body: text, link: `/opportunities/${opportunityId}`, dedupeKey: `auto:${opportunityId}:${automationName}:${p.userId}:${Date.now()}` })));
        done.push('sistema');
      }
      if (action.canais.includes('email')) {
        for (const p of users) if (p.email) await sendEmail(db, { tenantId, kind: 'automacao', to: p.email, subject: `${automationName}: ${o.contactName}`, text: `${text}\n\n${vars.link}`, opportunityId, createdBy: ctx.actorId });
        done.push('email');
      }
      if (action.canais.includes('whatsapp')) {
        const zapi = (await notificationAllowed(db, tenantId, 'whatsapp.automacoes')) ? await zapiCfg(db, tenantId) : null;
        if (zapi) { for (const p of users) { const to = waPhone(p.phone); if (to) await sendZapiText(zapi, to, `*${automationName}*\n${text}\n${vars.link}`); } done.push('whatsapp'); }
      }
      return { notified: users.map((p) => p.name), channels: done };
    }
    // pesquisa de satisfação: convite pessoal por pessoa (mesmo link público das pesquisas do Sucesso do Cliente)
    const [sv] = await db.select({ id: s.surveys.id, active: s.surveys.active, version: s.surveys.currentVersion, definition: s.surveyVersions.definition })
      .from(s.surveys).innerJoin(s.surveyVersions, and(eq(s.surveyVersions.surveyId, s.surveys.id), eq(s.surveyVersions.version, s.surveys.currentVersion)))
      .where(and(eq(s.surveys.id, action.pesquisa), eq(s.surveys.tenantId, tenantId))).limit(1);
    if (!sv) throw new Error('Pesquisa não encontrada');
    if (!sv.active) return { skipped: 'pesquisa desativada' };
    const def = sv.definition as { title?: string; intro?: string };
    const zapi = action.canal === 'whatsapp' ? await zapiCfg(db, tenantId) : null;
    if (action.canal === 'whatsapp' && !zapi) throw new Error('WhatsApp (Z-API) não configurado');
    if (action.canal === 'whatsapp' && !(await notificationAllowed(db, tenantId, 'whatsapp.automacoes'))) throw new Error(SUPPRESSED_TEXT);
    const invited: string[] = [];
    for (const p of people) {
      if (action.canal === 'email' ? !p.email : !waPhone(p.phone)) continue;
      const token = randomBytes(24).toString('base64url');
      const expiresAt = new Date(Date.now() + action.validadeDias * 86_400_000);
      await db.insert(s.surveyInvites).values({ tenantId, surveyId: sv.id, version: sv.version, contactId: o.opp.contactId, stakeholderId: p.stakeholderId ?? null, respondentName: p.name, respondentEmail: p.email ?? null, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt, createdBy: ctx.actorId ?? o.opp.ownerId });
      const url = `${ctx.config.externalPublicUrl ?? ctx.config.publicUrl}/p/${token}`;
      const msg = `Olá, ${p.name.split(' ')[0]}!\n\n${def.intro || 'Gostaríamos de ouvir sua opinião.'}\n\nResponda aqui: ${url}\n\nO link é pessoal e vale até ${expiresAt.toLocaleDateString('pt-BR')}.`;
      if (action.canal === 'email') await sendEmail(db, { tenantId, kind: 'pesquisa', brand: { audience: 'externo', module: 'Sucesso do Cliente', title: 'Sua experiência importa para nós.', cta: { label: 'Responder à pesquisa', href: url } }, to: p.email!, subject: def.title || 'Pesquisa de satisfação', text: msg, opportunityId, createdBy: ctx.actorId });
      else await sendZapiText(zapi!, waPhone(p.phone)!, msg);
      invited.push(p.name);
    }
    if (!invited.length) return { skipped: `ninguém com ${action.canal === 'email' ? 'e-mail' : 'WhatsApp'} para receber a pesquisa` };
    return { invited };
  }

  if (action.tipo === 'mover_etapa') {
    if (['ganha', 'perdida'].includes(o.opp.stage)) return { skipped: 'oportunidade encerrada' };
    if (o.opp.stage === action.etapa) return { skipped: 'já está na etapa' };
    const [st] = await db.select().from(s.pipelineStages).where(and(eq(s.pipelineStages.pipelineId, o.opp.pipelineId), eq(s.pipelineStages.key, action.etapa), eq(s.pipelineStages.active, true), eq(s.pipelineStages.kind, 'open'))).limit(1);
    if (!st) throw new Error(`Etapa ${action.etapa} não existe nesta jornada`);
    const [u] = await db
      .update(s.opportunities)
      .set({ stage: st.key, stageChangedAt: new Date(), updatedAt: new Date(), rowVersion: sql`${s.opportunities.rowVersion} + 1` })
      .where(eq(s.opportunities.id, opportunityId))
      .returning({ rowVersion: s.opportunities.rowVersion });
    await db.insert(s.opportunityEvents).values({ tenantId, opportunityId, type: 'stage_changed', actorId: ctx.actorId, fromValue: o.opp.stage, toValue: st.key, reason: `Automação “${automationName}”`, rowVersion: u!.rowVersion });
    await runAutomations(db, ctx.config, tenantId, ctx.actorId, opportunityId, { type: 'entrou_na_etapa', stage: st.key }, ctx.depth + 1);
    return { to: st.key };
  }

  if (action.tipo === 'atribuir') {
    const ownerId = person(action.responsavel);
    const [u0] = await db.select({ id: s.users.id, active: s.users.active }).from(s.users).where(and(eq(s.users.id, ownerId), eq(s.users.tenantId, tenantId))).limit(1);
    if (!u0?.active) throw new Error('Responsável inativo ou inexistente');
    const [u] = await db.update(s.opportunities).set({ ownerId, updatedAt: new Date(), rowVersion: sql`${s.opportunities.rowVersion} + 1` }).where(eq(s.opportunities.id, opportunityId)).returning({ rowVersion: s.opportunities.rowVersion });
    await db.update(s.contacts).set({ ownerId }).where(eq(s.contacts.id, o.opp.contactId));
    await db.insert(s.opportunityEvents).values({ tenantId, opportunityId, type: 'assigned', actorId: ctx.actorId, payload: { changed: { ownerId: { from: o.opp.ownerId, to: ownerId } }, automation: automationName }, rowVersion: u!.rowVersion });
    return { ownerId };
  }

  if (action.tipo === 'duplicar') {
    // oportunidade de ata de registro de preços não vira negócio no Sucesso do Cliente
    if (action.jornada === CS_KEY) {
      const [src] = await db.select({ arpId: s.opportunities.arpId }).from(s.opportunities).where(eq(s.opportunities.id, opportunityId)).limit(1);
      if (src?.arpId) return { skipped: 'oportunidade de ata: não gera negócio no Sucesso do Cliente' };
    }
    const newId = await duplicateOpportunity(db, tenantId, ctx.actorId, opportunityId, action, automationName);
    await runAutomations(db, ctx.config, tenantId, ctx.actorId, newId, { type: 'criada' }, ctx.depth + 1);
    return { opportunityId: newId };
  }
  return {};
}

type Recipient = { name: string; email: string | null; phone: string | null; userId?: string; stakeholderId?: string };
/**
 * Quem recebe a mensagem da automação. Participantes da negociação: usuários com tarefa/atividade na oportunidade
 * (responsáveis e participantes das tarefas), fora o responsável. Contatos: pessoas da conta ligadas à oportunidade.
 */
async function recipientsOf(db: DB, tenantId: string, o: NonNullable<Awaited<ReturnType<typeof loadOpp>>>, para: string): Promise<Recipient[]> {
  const out: Recipient[] = [];
  const owner = async () => {
    const [u] = await db.select({ id: s.users.id, name: s.users.name, email: s.users.email, phone: s.users.phone }).from(s.users).where(eq(s.users.id, o.opp.ownerId)).limit(1);
    if (u) out.push({ name: u.name, email: u.email, phone: u.phone, userId: u.id });
  };
  const participants = async () => {
    const r = await db.execute<{ id: string; name: string; email: string; phone: string | null }>(sql`
      select u.id, u.name, u.email, u.phone from users u
      where u.tenant_id = ${tenantId} and u.active and u.id <> ${o.opp.ownerId}
        and exists (select 1 from activities a where a.opportunity_id = ${o.opp.id} and a.deleted_at is null and (a.owner_id = u.id or u.id = any(a.participants)))`);
    out.push(...r.rows.map((u) => ({ name: u.name, email: u.email, phone: u.phone, userId: u.id })));
  };
  if (para === 'cliente') out.push({ name: o.contactName, email: o.contactEmail, phone: o.contactPhone });
  if (para === 'contatos') {
    const r = await db.execute<{ stakeholder_id: string; name: string; email: string | null; phone: string | null }>(sql`
      select st.id as stakeholder_id, p.name, p.email, p.phone from stakeholder_links l
      join account_stakeholders st on st.id = l.stakeholder_id join people p on p.id = st.person_id
      where l.entity_type = 'oportunidade' and l.entity_id = ${o.opp.id} and l.removed_at is null and st.active`);
    out.push(...r.rows.map((x) => ({ name: x.name, email: x.email, phone: x.phone, stakeholderId: x.stakeholder_id })));
  }
  if (para === 'responsavel' || para === 'responsavel_e_participantes') await owner();
  if (para === 'participantes' || para === 'responsavel_e_participantes') await participants();
  return out;
}

/** Cria uma cópia em outra jornada com todo o histórico: eventos, atividades, respostas e anexos. */
export async function duplicateOpportunity(db: DB, tenantId: string, actorId: string | null, sourceId: string, action: Extract<AutomationAction, { tipo: 'duplicar' }>, automationName: string) {
  return db.transaction(async (tx) => {
    const [src] = await tx.select().from(s.opportunities).where(and(eq(s.opportunities.id, sourceId), eq(s.opportunities.tenantId, tenantId))).limit(1);
    if (!src) throw new Error('Oportunidade de origem não encontrada');
    const [target] = await tx.select().from(s.pipelines).where(and(eq(s.pipelines.tenantId, tenantId), eq(s.pipelines.key, action.jornada), eq(s.pipelines.active, true))).limit(1);
    if (!target) throw new Error(`Jornada ${action.jornada} não existe ou está inativa`);
    const stages = await tx.select().from(s.pipelineStages).where(and(eq(s.pipelineStages.pipelineId, target.id), eq(s.pipelineStages.active, true), eq(s.pipelineStages.kind, 'open'))).orderBy(asc(s.pipelineStages.position));
    const stage = (action.etapa ? stages.find((x) => x.key === action.etapa) : stages[0]) ?? stages[0];
    if (!stage) throw new Error('Jornada de destino sem etapa aberta');
    const ownerId = action.responsavel === 'mesmo' || action.responsavel === 'dono' ? src.ownerId : action.responsavel;
    const { id: _id, code: _code, createdAt: _c, updatedAt: _u, rowVersion: _r, wonAt: _w, lostAt: _l, lossReason: _lr, ...rest } = src;
    const now = new Date();
    const [copy] = await tx
      .insert(s.opportunities)
      .values({ ...rest, pipelineId: target.id, stage: stage.key, ownerId, duplicatedFromId: src.id, stageChangedAt: now, sprintStartedAt: now, sprintElapsedSeconds: 0, contractRequestStatus: 'nao_solicitada', measurementContractId: null, measurementCents: null, createdBy: actorId, title: src.title })
      .returning({ id: s.opportunities.id });
    const newId = copy!.id;
    // histórico: eventos com a data original
    const events = await tx.select().from(s.opportunityEvents).where(eq(s.opportunityEvents.opportunityId, src.id)).orderBy(asc(s.opportunityEvents.occurredAt));
    for (const e of events) {
      const { id: _e, opportunityId: _o, ...ev } = e;
      await tx.insert(s.opportunityEvents).values({ ...ev, opportunityId: newId, payload: { ...(ev.payload ?? {}), copiedFrom: src.id } });
    }
    await tx.insert(s.opportunityEvents).values({ tenantId, opportunityId: newId, type: 'duplicated_from', actorId, toValue: stage.key, payload: { from: src.id, automation: automationName }, rowVersion: 1 });
    await tx.insert(s.opportunityEvents).values({ tenantId, opportunityId: src.id, type: 'duplicated_to', actorId, payload: { to: newId, pipeline: target.name, automation: automationName } });
    // atividades (com seus eventos de criação)
    const acts = await tx.select().from(s.activities).where(and(eq(s.activities.opportunityId, src.id), isNull(s.activities.deletedAt)));
    for (const a of acts) {
      const { id: _a, rowVersion: _rv, ...act } = a;
      await tx.insert(s.activities).values({ ...act, opportunityId: newId });
    }
    const answers = await tx.select().from(s.opportunityAnswers).where(eq(s.opportunityAnswers.opportunityId, src.id));
    if (answers.length) await tx.insert(s.opportunityAnswers).values(answers.map((x) => ({ ...x, opportunityId: newId })));
    const files = await tx.select().from(s.opportunityAttachments).where(and(eq(s.opportunityAttachments.opportunityId, src.id), isNull(s.opportunityAttachments.deletedAt)));
    for (const f of files) {
      const { id: _f, ...file } = f;
      await tx.insert(s.opportunityAttachments).values({ ...file, opportunityId: newId });
    }
    return newId;
  });
}

/** Gatilho "parada": roda uma vez por entrada na etapa, quando passa do número de dias. Chamado pelo agendamento. */
export async function runIdleAutomations(db: DB, config: Config) {
  const autos = await db.select().from(s.pipelineAutomations).where(and(eq(s.pipelineAutomations.active, true), sql`${s.pipelineAutomations.trigger}->>'tipo' = 'parada'`));
  let ran = 0;
  for (const a of autos) {
    const t = a.trigger as Automation['gatilho'];
    const days = t.dias ?? 0;
    if (!days) continue;
    const rows = await db.execute<{ id: string }>(sql`
      select o.id from opportunities o
      where o.pipeline_id = ${a.pipelineId} and o.deleted_at is null and o.stage not in ('ganha','perdida')
        ${t.etapa ? sql`and o.stage = ${t.etapa}` : sql``}
        and o.stage_changed_at < now() - (${days} || ' days')::interval
        and not exists (select 1 from automation_runs r where r.automation_id = ${a.id} and r.opportunity_id = o.id and r.created_at > o.stage_changed_at)
      limit 500`);
    for (const r of rows.rows) {
      await runAutomations(db, config, a.tenantId, null, r.id, { type: 'parada', automationId: a.id });
      ran++;
    }
  }
  return { idle: ran };
}
