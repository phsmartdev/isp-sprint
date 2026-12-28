/**
 * Marketing → ABM, fase 4: avaliação da play do trimestre e resultados do trimestre.
 * Resultado por conta com evidência (informado × validado); consolidação sem duplicar conta; o dono envia a avaliação,
 * o validador ou a gestão valida ou devolve; reabrir cria nova versão sem apagar evidência. Ausência de dado não é zero.
 */
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  ENGAGEMENT_KINDS, EVIDENCE_SOURCES, RECOMMENDATIONS, atLeast, consolidateResults, evaluateResult, executionProgress, quarterResults, safeUrl,
  type QPlayResult, type QPlayStatus,
} from '@isp/domain';
import { defineRoute, IdParams, type RouteDef } from '../http/route';
import { conflict, forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { level, ownerScope } from '../services/scope';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const canEdit = (auth: AuthContext) => atLeast(level(auth, 'clientes'), 'equipe');
const isManager = (auth: AuthContext) => atLeast(level(auth, 'clientes'), 'total');
const todayOf = (auth: AuthContext) => new Intl.DateTimeFormat('en-CA', { timeZone: auth.timezone }).format(new Date());
const contactVisible = (auth: AuthContext) => ownerScope(auth, 'clientes', { tenantId: s.contacts.tenantId, ownerId: s.contacts.ownerId, deletedAt: s.contacts.deletedAt });
const RESULT_PHASES: QPlayStatus[] = ['em_execucao', 'pausado', 'concluido', 'cancelado'];
const P = z.object({ id: z.string().uuid(), contactId: z.string().uuid() });

async function qpOr404(db: DbOrTx, auth: AuthContext, id: string) {
  const [q] = await db.select().from(s.abmQuarterPlays).where(and(eq(s.abmQuarterPlays.id, id), eq(s.abmQuarterPlays.tenantId, auth.tenantId)));
  if (!q) throw notFound('Play do trimestre não encontrada.');
  return q;
}
const canValidate = (auth: AuthContext, q: { validatorId: string | null }) => isManager(auth) || q.validatorId === auth.userId;
const log = (db: DbOrTx, auth: AuthContext, q: { id: string; planId: string }, type: string, payload: Record<string, unknown> = {}, contactId: string | null = null) =>
  db.insert(s.abmQuarterEvents).values({ tenantId: auth.tenantId, planId: q.planId, contactId, type: `eval:${type}`, payload: { quarterPlayId: q.id, ...payload }, actorId: auth.userId });
const hasEvidence = (r: { evidenceSource: string | null; evidenceRef: string | null; evidenceUrl: string | null }) => !!r.evidenceSource && !!(r.evidenceRef?.trim() || r.evidenceUrl?.trim());

/** Tudo da avaliação de uma play: contas, resultados, consolidação, sugestão de resultado e a avaliação atual. */
async function evaluationView(db: DbOrTx, auth: AuthContext, q: typeof s.abmQuarterPlays.$inferSelect) {
  const accts = await db.select({ contactId: s.contacts.id, name: s.contacts.name }).from(s.abmQuarterPlayAccounts).innerJoin(s.contacts, eq(s.contacts.id, s.abmQuarterPlayAccounts.contactId))
    .where(and(eq(s.abmQuarterPlayAccounts.quarterPlayId, q.id), contactVisible(auth))).orderBy(s.contacts.name);
  const all = await db.select().from(s.abmQplayResults).where(eq(s.abmQplayResults.quarterPlayId, q.id));
  const steps = await db.select({ status: s.activities.status, deletedAt: s.activities.deletedAt }).from(s.abmQuarterPlayAccounts)
    .innerJoin(s.abmPlayRunSteps, eq(s.abmPlayRunSteps.runId, s.abmQuarterPlayAccounts.runId)).innerJoin(s.activities, eq(s.activities.id, s.abmPlayRunSteps.activityId))
    .where(eq(s.abmQuarterPlayAccounts.quarterPlayId, q.id));
  const execution = executionProgress(steps.map((x) => ({ status: (x.deletedAt || x.status === 'cancelada' ? 'cancelada' : x.status === 'concluida' ? 'concluida' : 'pendente') as 'pendente' | 'concluida' | 'cancelada' })));
  const [{ n: totalAccounts } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.abmQuarterPlayAccounts).where(eq(s.abmQuarterPlayAccounts.quarterPlayId, q.id));
  const m = q.measurement;
  const cons = consolidateResults(all.map((r) => ({ contactId: r.contactId, value: r.value == null ? null : Number(r.value), event: r.event, engaged: r.engaged, status: r.status as 'informado', hasEvidence: hasEvidence(r) })), m.unit);
  const suggestion = evaluateResult({ unit: m.unit, comparator: m.comparator, baseline: m.baseline, target: m.target, windowEnd: m.windowEnd, today: todayOf(auth), realized: cons.realized, cancelled: q.status === 'cancelado' });
  const [ev] = await db.select().from(s.abmQplayEvaluations).where(eq(s.abmQplayEvaluations.quarterPlayId, q.id)).orderBy(desc(s.abmQplayEvaluations.version)).limit(1);
  const byContact = new Map(all.map((r) => [r.contactId, r]));
  return {
    accounts: accts.map((a) => { const r = byContact.get(a.contactId); return { ...a, result: r ? { ...r, value: r.value == null ? null : Number(r.value), hasEvidence: hasEvidence(r) } : null }; }),
    hiddenAccounts: totalAccounts - accts.length,
    summary: { execution, engaged: cons.engaged, totalAccounts, realized: cons.realized, baseline: m.baseline, target: m.target, unit: m.unit, comparator: m.comparator, windowEnd: m.windowEnd, validated: cons.validated, informed: cons.informed },
    suggestion, evaluation: ev ?? null,
    you: { inform: canEdit(auth) && RESULT_PHASES.includes(q.status as QPlayStatus), validate: canValidate(auth, q), manage: isManager(auth) },
  };
}

const ResultBody = z.object({
  value: z.number().min(0).max(1e12).nullable().default(null), event: z.boolean().nullable().default(null), engaged: z.boolean().default(false), engagementKind: z.enum(ENGAGEMENT_KINDS).nullable().default(null),
  evidenceSource: z.enum(EVIDENCE_SOURCES).nullable().default(null), evidenceRef: z.string().trim().max(300).nullable().default(null), evidenceUrl: z.string().trim().max(1000).nullable().default(null),
  observedOn: isoDate.nullable().default(null), note: z.string().trim().max(1000).nullable().default(null),
});

export const abmEvaluationRoutes: RouteDef<any, any, any>[] = [
  defineRoute({
    method: 'GET', url: '/abm/quarter-plays/:id/evaluation', summary: 'Avaliação da play: resultados por conta (informado × validado), execução, engajamento, meta e resultado sugerido pela regra', tag: 'Marketing', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => evaluationView(app.db, auth, await qpOr404(app.db, auth, params.id)),
  }),
  defineRoute({
    method: 'PUT', url: '/abm/quarter-plays/:id/results/:contactId', summary: 'Registra o resultado da conta (valor ou evento, engajamento e evidência). Mudança depois de validado volta para "informado".', tag: 'Marketing', module: 'clientes', params: P, body: ResultBody,
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      if (!canEdit(auth)) throw forbidden('Sem permissão para registrar resultado.');
      const q = await qpOr404(tx, auth, params.id);
      if (!RESULT_PHASES.includes(q.status as QPlayStatus)) throw unprocessable('Resultados entram depois que a play começa a ser executada.');
      const [a] = await tx.select({ id: s.abmQuarterPlayAccounts.id }).from(s.abmQuarterPlayAccounts).innerJoin(s.contacts, eq(s.contacts.id, s.abmQuarterPlayAccounts.contactId))
        .where(and(eq(s.abmQuarterPlayAccounts.quarterPlayId, q.id), eq(s.abmQuarterPlayAccounts.contactId, params.contactId), contactVisible(auth)));
      if (!a) throw notFound('Esta conta não está na play (ou não está na sua carteira).');
      const unit = q.measurement.unit;
      if (unit === 'binario' && body.value != null) throw unprocessable('Este KPI é de confirmação (sim/não): informe o evento, não um valor.');
      if (unit !== 'binario' && body.event != null) throw unprocessable('Este KPI é numérico: informe o valor.');
      if ((unit === 'contas' || unit === 'oportunidades') && body.value != null && !Number.isInteger(body.value)) throw unprocessable('Contas e oportunidades são números inteiros.');
      if (body.engaged && !body.engagementKind) throw unprocessable('Diga como a conta se engajou (resposta, reunião ou participação). Visualização avulsa não conta.');
      const url = body.evidenceUrl ? safeUrl(body.evidenceUrl) : null;
      if (body.evidenceUrl && !url) throw unprocessable('Use um link que comece com http:// ou https://.');
      const [cur] = await tx.select().from(s.abmQplayResults).where(and(eq(s.abmQplayResults.quarterPlayId, q.id), eq(s.abmQplayResults.contactId, params.contactId))).for('update');
      const v = { ...body, value: body.value == null ? null : String(body.value), evidenceUrl: url, status: 'informado', informedBy: auth.userId, informedAt: new Date(), validatedBy: null, validatedAt: null, returnReason: null };
      if (cur) await tx.update(s.abmQplayResults).set({ ...v, rowVersion: sql`${s.abmQplayResults.rowVersion} + 1` }).where(eq(s.abmQplayResults.id, cur.id));
      else await tx.insert(s.abmQplayResults).values({ tenantId: auth.tenantId, quarterPlayId: q.id, contactId: params.contactId, ...v });
      await log(tx, auth, q, 'resultado_informado', { value: body.value, event: body.event, engaged: body.engaged, wasValidated: cur?.status === 'validado' }, params.contactId);
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/quarter-plays/:id/results/:contactId/review', summary: 'Valida ou devolve o resultado da conta (validador da play ou gestão). Validar exige evidência.', tag: 'Marketing', module: 'clientes', params: P,
    body: z.object({ action: z.enum(['validar', 'devolver']), reason: z.string().trim().max(500).optional() }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const q = await qpOr404(tx, auth, params.id);
      if (!canValidate(auth, q)) throw forbidden('Só quem valida a evidência da play (ou a gestão) pode fazer isso.');
      const [r] = await tx.select().from(s.abmQplayResults).where(and(eq(s.abmQplayResults.quarterPlayId, q.id), eq(s.abmQplayResults.contactId, params.contactId))).for('update');
      if (!r) throw notFound('Resultado não registrado para esta conta.');
      if (body.action === 'validar' && !hasEvidence(r)) throw unprocessable('Sem evidência (fonte e referência ou link) o resultado não pode ser validado.');
      if (body.action === 'devolver' && !body.reason?.trim()) throw unprocessable('Diga por que o resultado volta.');
      await tx.update(s.abmQplayResults).set(body.action === 'validar' ? { status: 'validado', validatedBy: auth.userId, validatedAt: new Date(), returnReason: null } : { status: 'devolvido', returnReason: body.reason!, validatedBy: null, validatedAt: null }).where(eq(s.abmQplayResults.id, r.id));
      await log(tx, auth, q, body.action === 'validar' ? 'resultado_validado' : 'resultado_devolvido', { reason: body.reason ?? null }, params.contactId);
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/quarter-plays/:id/evaluation/submit', summary: 'O dono envia a avaliação para validação: o resultado sai da regra (meta, comparador, janela e evidência validada), com aprendizados e recomendação', tag: 'Marketing', module: 'clientes', params: IdParams,
    body: z.object({ learnings: z.string().trim().min(5).max(3000), reason: z.string().trim().min(5).max(2000), recommendation: z.enum(RECOMMENDATIONS), nextAction: z.string().trim().max(1000).default('') }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const q = await qpOr404(tx, auth, params.id);
      if (!(q.ownerId === auth.userId || isManager(auth))) throw forbidden('Quem envia a avaliação é o dono do resultado (ou a gestão).');
      const v = await evaluationView(tx, auth, q);
      if (!['concluido', 'cancelado'].includes(q.status) && !v.suggestion.early) throw unprocessable('A avaliação é enviada depois da execução concluída, ou antes só se a meta já estiver comprovada.');
      if (v.evaluation && ['enviada', 'validada'].includes(v.evaluation.status)) throw unprocessable(v.evaluation.status === 'validada' ? 'A avaliação já foi validada. Para corrigir, reabra (nova versão).' : 'A avaliação já está aguardando validação.');
      const snapshot = { ...v.summary, why: v.suggestion.why, at: todayOf(auth) };
      const row = { status: 'enviada', result: v.suggestion.result, early: v.suggestion.early, snapshot, ...body, submittedBy: auth.userId, submittedAt: new Date(), returnReason: null };
      if (v.evaluation && ['rascunho', 'devolvida'].includes(v.evaluation.status)) await tx.update(s.abmQplayEvaluations).set({ ...row, rowVersion: sql`${s.abmQplayEvaluations.rowVersion} + 1` }).where(eq(s.abmQplayEvaluations.id, v.evaluation.id));
      else await tx.insert(s.abmQplayEvaluations).values({ tenantId: auth.tenantId, quarterPlayId: q.id, version: 1, ...row, createdBy: auth.userId });
      await log(tx, auth, q, 'avaliacao_enviada', { result: v.suggestion.result, early: v.suggestion.early });
      return { ok: true, result: v.suggestion.result };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/quarter-plays/:id/evaluation/decide', summary: 'Valida ou devolve a avaliação (validador ou gestão; resultado antecipado só a gestão valida)', tag: 'Marketing', module: 'clientes', params: IdParams,
    body: z.object({ action: z.enum(['validar', 'devolver']), reason: z.string().trim().max(1000).optional() }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const q = await qpOr404(tx, auth, params.id);
      if (!canValidate(auth, q)) throw forbidden('Só o validador da play ou a gestão valida a avaliação.');
      const [ev] = await tx.select().from(s.abmQplayEvaluations).where(eq(s.abmQplayEvaluations.quarterPlayId, q.id)).orderBy(desc(s.abmQplayEvaluations.version)).limit(1).for('update');
      if (!ev || ev.status !== 'enviada') throw unprocessable('Não há avaliação aguardando validação.');
      if (body.action === 'validar' && ev.early && !isManager(auth)) throw forbidden('Resultado antecipado (antes do fim da janela) só a gestão valida.');
      if (body.action === 'devolver' && !body.reason?.trim()) throw unprocessable('Diga por que a avaliação volta.');
      await tx.update(s.abmQplayEvaluations).set(body.action === 'validar' ? { status: 'validada', validatedBy: auth.userId, validatedAt: new Date() } : { status: 'devolvida', returnReason: body.reason! }).where(eq(s.abmQplayEvaluations.id, ev.id));
      await log(tx, auth, q, body.action === 'validar' ? 'avaliacao_validada' : 'avaliacao_devolvida', { version: ev.version, result: ev.result, reason: body.reason ?? null });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/quarter-plays/:id/evaluation/reopen', summary: 'Reabre a avaliação validada para correção: cria nova versão (a anterior e as evidências ficam)', tag: 'Marketing', module: 'clientes', params: IdParams, min: 'total',
    body: z.object({ reason: z.string().trim().min(5).max(1000) }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const q = await qpOr404(tx, auth, params.id);
      const [ev] = await tx.select().from(s.abmQplayEvaluations).where(eq(s.abmQplayEvaluations.quarterPlayId, q.id)).orderBy(desc(s.abmQplayEvaluations.version)).limit(1).for('update');
      if (!ev || ev.status !== 'validada') throw unprocessable('Só se reabre uma avaliação validada.');
      await tx.insert(s.abmQplayEvaluations).values({ tenantId: auth.tenantId, quarterPlayId: q.id, version: ev.version + 1, status: 'rascunho', learnings: ev.learnings, reason: ev.reason, recommendation: ev.recommendation, nextAction: ev.nextAction, reopenReason: body.reason, createdBy: auth.userId });
      await log(tx, auth, q, 'avaliacao_reaberta', { fromVersion: ev.version, reason: body.reason });
      return { ok: true, version: ev.version + 1 };
    }),
  }),
  defineRoute({
    method: 'GET', url: '/abm/plans/:id/results', summary: 'Resultados do trimestre: plays avaliadas, taxa de sucesso, em avaliação e canceladas à parte, contas com evolução comprovada (sem duplicar), por mercado', tag: 'Marketing', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => planResults(app.db, auth, params.id),
  }),
];

/** Resultados do trimestre (também usado pelo Painel ABM). */
export async function planResults(db: DbOrTx, auth: AuthContext, planId: string) {
      const [plan] = await db.select().from(s.abmQuarterPlans).where(and(eq(s.abmQuarterPlans.id, planId), eq(s.abmQuarterPlans.tenantId, auth.tenantId)));
      if (!plan) throw notFound('Plano trimestral não encontrado.');
      const plays = await db.select({ id: s.abmQuarterPlays.id, status: s.abmQuarterPlays.status, market: s.abmQuarterPlays.market, unit: sql<string>`${s.abmQuarterPlays.measurement}->>'unit'` }).from(s.abmQuarterPlays).where(and(eq(s.abmQuarterPlays.planId, plan.id), sql`${s.abmQuarterPlays.status} not in ('rascunho','revisao')`));
      const evs = plays.length ? await db.execute<{ quarter_play_id: string; result: QPlayResult }>(sql`select distinct on (quarter_play_id) quarter_play_id, result from abm_qplay_evaluations where quarter_play_id in (${sql.join(plays.map((p) => sql`${p.id}::uuid`), sql`, `)}) and status = 'validada' order by quarter_play_id, version desc`) : { rows: [] };
      const validated = new Map(evs.rows.map((r) => [r.quarter_play_id, r.result]));
      const resultOf = (p: (typeof plays)[number]): QPlayResult | null => validated.get(p.id) ?? (p.status === 'cancelado' ? 'cancelada' : null);
      // contas-alvo do período que a pessoa vê; evolução = conta distinta com resultado validado e evidência de avanço
      const target = await db.select({ id: s.contacts.id }).from(s.abmQuarterAccounts).innerJoin(s.contacts, eq(s.contacts.id, s.abmQuarterAccounts.contactId)).where(and(eq(s.abmQuarterAccounts.planId, plan.id), isNull(s.abmQuarterAccounts.removedAt), contactVisible(auth)));
      const targetIds = new Set(target.map((t) => t.id));
      const rs = plays.length ? await db.select().from(s.abmQplayResults).where(and(inArray(s.abmQplayResults.quarterPlayId, plays.map((p) => p.id)), eq(s.abmQplayResults.status, 'validado'))) : [];
      const unitOf = new Map(plays.map((p) => [p.id, p.unit]));
      const evolved = rs.filter((r) => hasEvidence(r) && targetIds.has(r.contactId) && (unitOf.get(r.quarterPlayId) === 'binario' ? r.event === true : Number(r.value ?? 0) > 0)).map((r) => r.contactId);
      const byMarket = Object.fromEntries((['B2G', 'B2B', 'ambos'] as const).map((mk) => [mk, quarterResults(plays.filter((p) => p.market === mk).map((p) => ({ result: resultOf(p) })), [], 0)]));
      return {
        period: { year: plan.year, quarter: plan.quarter, startsOn: plan.startsOn, endsOn: plan.endsOn, status: plan.status },
        totals: quarterResults(plays.map((p) => ({ result: resultOf(p) })), evolved, targetIds.size), byMarket,
        notAvailable: ['Pipeline, receita e custo por play ficam no card Investimento e retorno (só Diretoria e Gestão do orçamento)'],
        source: 'Avaliações validadas e resultados por conta validados com evidência; plays em rascunho ou revisão ficam de fora.',
      };
}
