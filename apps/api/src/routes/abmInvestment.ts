/**
 * Marketing → ABM, fase 5: investimento e retorno da play do trimestre.
 * A play é uma dimensão analítica do orçamento de Marketing, não um orçamento novo: estima, aloca dentro de lançamentos
 * aprovados que já existem (limite analítico, não reserva), vincula reservas, despesas e pagamentos por parcela e
 * atribui retorno de oportunidades com evidência e validação. Nada aqui aprova, reserva, lança ou paga na Gestão Orçamentária.
 * Só Diretoria e Gestão do orçamento veem valores, e só dos centros de custo que já enxergam.
 */
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  ABM_ATTRIBUTION_KINDS, COST_FACT_TYPES, allocationError, atLeast, attributionError, isApproved, playInvestment, shareError,
  type AbmAttributionKind, type ApprovalState, type CostFactType, type InvestmentInput,
} from '@isp/domain';
import { defineRoute, IdParams, type RouteDef } from '../http/route';
import { forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { level, ownerScope } from '../services/scope';
import { effectiveCostCenter, effectiveCostCenters, isBudgetDirector, isBudgetManager } from '../services/budget';
import { ccAccess } from './budgetCentral';

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cents = z.number().int().min(0).max(1e13);
/** Quem pode ver valores do investimento: Diretoria e Gestão do orçamento. Liderança e demais perfis, não. */
export const seesFinance = (auth: AuthContext) => isBudgetDirector(auth) || isBudgetManager(auth);
const isManager = (auth: AuthContext) => atLeast(level(auth, 'clientes'), 'total');
const P2 = z.object({ id: z.string().uuid(), itemId: z.string().uuid() });

function requireFinance(auth: AuthContext) {
  if (!seesFinance(auth)) throw forbidden('Investimento e retorno são visíveis só para a Diretoria e a Gestão do orçamento.');
}
async function qpOr404(db: DbOrTx, auth: AuthContext, id: string, lock = false) {
  const q = db.select().from(s.abmQuarterPlays).where(and(eq(s.abmQuarterPlays.id, id), eq(s.abmQuarterPlays.tenantId, auth.tenantId)));
  const [r] = lock ? await q.for('update') : await q;
  if (!r) throw notFound('Play do trimestre não encontrada.');
  return r;
}
const log = (db: DbOrTx, auth: AuthContext, q: { id: string; planId: string }, type: string, payload: Record<string, unknown> = {}) =>
  db.insert(s.abmQuarterEvents).values({ tenantId: auth.tenantId, planId: q.planId, type: `inv:${type}`, payload: { quarterPlayId: q.id, ...payload }, actorId: auth.userId });

/** Centros de custo que a pessoa enxerga no orçamento (o mesmo filtro da Gestão Orçamentária). */
async function visibleCenters(db: DbOrTx, auth: AuthContext) {
  const all = await effectiveCostCenters(db, auth.tenantId);
  return new Map(all.filter((c) => ccAccess(auth, c).see).map((c) => [c.id, c]));
}
async function lineOr404(db: DbOrTx, auth: AuthContext, lineId: string, lock = false) {
  const q = db.select().from(s.budgetLines).where(and(eq(s.budgetLines.id, lineId), eq(s.budgetLines.tenantId, auth.tenantId), isNull(s.budgetLines.deletedAt)));
  const [l] = lock ? await q.for('update') : await q;
  const c = l ? await effectiveCostCenter(db, auth.tenantId, l.costCenterId) : null;
  if (!l || !c || !ccAccess(auth, c).see) throw notFound('Lançamento do orçamento não encontrado.');
  return { l, c };
}
const vigente = (l: typeof s.budgetLines.$inferSelect) => (isApproved(l.approvalState as ApprovalState) ? Number(l.approvedCents ?? 0) : 0);

type Fact = { type: CostFactType; id: string; costCenterId: string; amountCents: number; active: boolean; label: string; when: string; lineId: string | null };
/** Lê o fato financeiro canônico (reserva, despesa ou pagamento) e se ele ainda está ativo. Com lock, serializa rateios concorrentes. */
async function factOf(db: DbOrTx, auth: AuthContext, type: CostFactType, factId: string, lock = false): Promise<Fact | null> {
  const t = auth.tenantId;
  if (type === 'reserva') {
    const q = db.select().from(s.budgetReservations).where(and(eq(s.budgetReservations.id, factId), eq(s.budgetReservations.tenantId, t)));
    const [r] = lock ? await q.for('update') : await q;
    return r ? { type, id: r.id, costCenterId: r.costCenterId, amountCents: Number(r.amountCents), active: r.status === 'ativa', label: `Reserva ${r.month}`, when: r.month, lineId: null } : null;
  }
  if (type === 'despesa') {
    const q = db.select().from(s.budgetExpenses).where(and(eq(s.budgetExpenses.id, factId), eq(s.budgetExpenses.tenantId, t)));
    const [e] = lock ? await q.for('update') : await q;
    return e ? { type, id: e.id, costCenterId: e.costCenterId, amountCents: Number(e.amountCents), active: e.status === 'valido', label: e.description, when: e.occurredOn, lineId: e.lineId } : null;
  }
  const q = db.select({ p: s.budgetPayments, cc: s.budgetLines.costCenterId, what: s.budgetLines.what }).from(s.budgetPayments).innerJoin(s.budgetLines, eq(s.budgetLines.id, s.budgetPayments.lineId))
    .where(and(eq(s.budgetPayments.id, factId), eq(s.budgetPayments.tenantId, t), eq(s.budgetPayments.kind, 'pagamento')));
  const [r] = lock ? await q.for('update', { of: s.budgetPayments }) : await q;
  if (!r) return null;
  const [rev] = await db.select({ id: s.budgetPayments.id }).from(s.budgetPayments).where(and(eq(s.budgetPayments.tenantId, t), eq(s.budgetPayments.reversesId, r.p.id))).limit(1);
  return { type, id: r.p.id, costCenterId: r.cc, amountCents: Number(r.p.amountCents), active: !rev, label: `Pagamento — ${r.what}`, when: r.p.paidOn, lineId: r.p.lineId };
}

/** Investimento e retorno de uma play (ou de várias, na visão do plano), já filtrado pelos centros que a pessoa vê. */
export async function investmentOf(db: DbOrTx, auth: AuthContext, plays: (typeof s.abmQuarterPlays.$inferSelect)[]) {
  const ids = plays.map((p) => p.id);
  const centers = await visibleCenters(db, auth);
  const [estimates, allocations, links, attributions, results] = ids.length ? await Promise.all([
    db.select().from(s.abmQplayEstimates).where(and(eq(s.abmQplayEstimates.tenantId, auth.tenantId), inArray(s.abmQplayEstimates.quarterPlayId, ids), isNull(s.abmQplayEstimates.deletedAt))).orderBy(s.abmQplayEstimates.competence),
    db.select({ a: s.abmQplayAllocations, code: s.budgetLines.code, what: s.budgetLines.what, month: s.budgetLines.month, costCenterId: s.budgetLines.costCenterId, accountId: s.budgetLines.accountId })
      .from(s.abmQplayAllocations).innerJoin(s.budgetLines, eq(s.budgetLines.id, s.abmQplayAllocations.lineId))
      .where(and(eq(s.abmQplayAllocations.tenantId, auth.tenantId), inArray(s.abmQplayAllocations.quarterPlayId, ids))).orderBy(desc(s.abmQplayAllocations.requestedAt)),
    db.select().from(s.abmQplayCostLinks).where(and(eq(s.abmQplayCostLinks.tenantId, auth.tenantId), inArray(s.abmQplayCostLinks.quarterPlayId, ids))).orderBy(desc(s.abmQplayCostLinks.createdAt)),
    db.select({ a: s.abmQplayAttributions, title: s.opportunities.title, code: s.opportunities.code, valueCents: s.opportunities.valueCents })
      .from(s.abmQplayAttributions).innerJoin(s.opportunities, eq(s.opportunities.id, s.abmQplayAttributions.opportunityId))
      .where(and(eq(s.abmQplayAttributions.tenantId, auth.tenantId), inArray(s.abmQplayAttributions.quarterPlayId, ids), ne(s.abmQplayAttributions.status, 'cancelado'),
        ownerScope(auth, 'oportunidades', { tenantId: s.opportunities.tenantId, ownerId: s.opportunities.ownerId, deletedAt: s.opportunities.deletedAt }))),
    db.select({ engaged: s.abmQplayResults.engaged, event: s.abmQplayResults.event, value: s.abmQplayResults.value, contactId: s.abmQplayResults.contactId }).from(s.abmQplayResults)
      .where(and(eq(s.abmQplayResults.tenantId, auth.tenantId), inArray(s.abmQplayResults.quarterPlayId, ids), eq(s.abmQplayResults.status, 'validado'))),
  ]) : [[], [], [], [], []];
  const purchases = ids.length ? await db.select().from(s.purchaseRequests).where(and(eq(s.purchaseRequests.tenantId, auth.tenantId), inArray(s.purchaseRequests.quarterPlayId, ids))).orderBy(desc(s.purchaseRequests.createdAt)) : [];
  // só o que está em centro de custo visível entra nos valores (estimativa, alocação, fato)
  const est = estimates.filter((e) => centers.has(e.costCenterId));
  const alloc = allocations.filter((r) => centers.has(r.costCenterId));
  const facts = await Promise.all(links.map((l) => factOf(db, auth, l.factType as CostFactType, l.factId)));
  const linkRows = links.map((l, i) => ({ l, f: facts[i] })).filter((x) => x.f && centers.has(x.f.costCenterId));
  const engaged = new Set(results.filter((r) => r.engaged).map((r) => r.contactId)).size;
  const evolved = new Set(results.filter((r) => r.event === true || Number(r.value ?? 0) > 0).map((r) => r.contactId)).size;
  // na visão consolidada, cada oportunidade entra uma vez, com a soma das parcelas limitada a 100%
  const byOpp = new Map<string, (typeof attributions)[number] & { pct: number }>();
  for (const r of attributions) {
    if (r.a.status !== 'validado') continue;
    const cur = byOpp.get(r.a.opportunityId);
    if (cur) cur.pct = Math.min(100, cur.pct + r.a.sharePct); else byOpp.set(r.a.opportunityId, { ...r, pct: r.a.sharePct });
  }
  const input: InvestmentInput = {
    estimates: est.map((e) => e.qty * Number(e.unitCents)),
    approvedAllocations: alloc.filter((r) => r.a.status === 'aprovada').map((r) => Number(r.a.capCents)),
    links: linkRows.map(({ l, f }) => ({ type: l.factType as CostFactType, shareCents: Number(l.shareCents), active: l.status === 'ativo' && !!f!.active })),
    attributions: [...byOpp.values()].map((r) => ({ opportunityId: r.a.opportunityId, kind: r.a.kind as AbmAttributionKind, sharePct: r.pct, pipelineCents: Number(r.valueCents ?? 0),
      revenueCents: r.a.revenueCents == null ? null : Number(r.a.revenueCents), variableCostCents: r.a.variableCostCents == null ? null : Number(r.a.variableCostCents), validated: true })),
    engaged, evolved, zeroCostValidated: plays.length > 0 && plays.every((p) => !!p.zeroCostValidatedAt),
  };
  return {
    figures: playInvestment(input),
    estimates: est.map((e) => ({ ...e, unitCents: Number(e.unitCents), totalCents: e.qty * Number(e.unitCents), costCenter: centers.get(e.costCenterId)?.name ?? null })),
    allocations: alloc.map((r) => ({ ...r.a, capCents: Number(r.a.capCents), line: { id: r.a.lineId, code: r.code, what: r.what, month: r.month, costCenterId: r.costCenterId, accountId: r.accountId, costCenter: centers.get(r.costCenterId)?.name ?? null } })),
    purchases: purchases.filter((p) => centers.has(p.costCenterId)).map((p) => ({ id: p.id, title: p.title, status: p.status, estimatedCents: Number(p.estimatedCents), createdAt: p.createdAt })),
    links: linkRows.map(({ l, f }) => ({ ...l, shareCents: Number(l.shareCents), fact: { label: f!.label, when: f!.when, amountCents: f!.amountCents, active: f!.active, lineId: f!.lineId } })),
    attributions: attributions.map((r) => ({ ...r.a, revenueCents: r.a.revenueCents == null ? null : Number(r.a.revenueCents), variableCostCents: r.a.variableCostCents == null ? null : Number(r.a.variableCostCents),
      opportunity: { id: r.a.opportunityId, code: r.code, title: r.title, valueCents: r.valueCents == null ? null : Number(r.valueCents) } })),
  };
}

const EstimateBody = z.object({
  description: z.string().trim().min(3).max(200), competence: month, qty: z.number().int().min(1).max(100000).default(1), unitCents: cents,
  costCenterId: z.string().uuid(), accountId: z.string().uuid(), lineId: z.string().uuid().nullable().default(null),
});
const AllocationBody = z.object({ lineId: z.string().uuid(), capCents: cents, note: z.string().trim().max(500).nullable().default(null) });
const DecideBody = z.object({ decision: z.enum(['aprovar', 'cancelar']), note: z.string().trim().max(500).nullable().default(null) });
const LinkBody = z.object({ factType: z.enum(COST_FACT_TYPES), factId: z.string().uuid(), shareCents: z.number().int().min(1).max(1e13), criterion: z.string().trim().min(3).max(300) });
const RevertBody = z.object({ reason: z.string().trim().min(3).max(500) });
const AttributionBody = z.object({
  opportunityId: z.string().uuid(), kind: z.enum(ABM_ATTRIBUTION_KINDS), sharePct: z.number().int().min(1).max(100), eventOn: isoDate, evidence: z.string().trim().max(1000).default(''),
  revenueCents: cents.nullable().default(null), variableCostCents: cents.nullable().default(null), revenuePeriod: month.nullable().default(null),
});
const ReviewBody = z.object({ decision: z.enum(['validar', 'devolver', 'cancelar']), note: z.string().trim().max(500).nullable().default(null) });

export const abmInvestmentRoutes: RouteDef<any, any, any>[] = [
  defineRoute({
    method: 'GET', url: '/abm/quarter-plays/:id/investment', summary: 'Investimento e retorno da play: previsto, vigente, comprometido, realizado, pago, disponível, pipeline, receita, margem, ROI e eficiência. Sem permissão financeira, não traz valores.', tag: 'Marketing', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const q = await qpOr404(app.db, auth, params.id);
      if (!seesFinance(auth)) return { restricted: true };
      const v = await investmentOf(app.db, auth, [q]);
      return { restricted: false, ...v, zeroCost: { validatedAt: q.zeroCostValidatedAt, validatedBy: q.zeroCostValidatedBy }, canDecide: true, userId: auth.userId };
    },
  }),
  defineRoute({
    method: 'GET', url: '/abm/investment/lines', summary: 'Lançamentos aprovados do orçamento (centros visíveis) que podem receber alocação de uma play, com o quanto ainda cabe', tag: 'Marketing', module: 'clientes',
    query: z.object({ q: z.string().trim().max(100).optional() }),
    handler: async ({ app, auth, query }) => {
      requireFinance(auth);
      const centers = await visibleCenters(app.db, auth);
      if (!centers.size) return { items: [] };
      const lines = await app.db.select().from(s.budgetLines).where(and(eq(s.budgetLines.tenantId, auth.tenantId), isNull(s.budgetLines.deletedAt), inArray(s.budgetLines.costCenterId, [...centers.keys()]),
        inArray(s.budgetLines.approvalState, ['aprovado', 'aprovado_ressalvas']), query.q ? sql`(${s.budgetLines.what} ilike ${'%' + query.q + '%'} or ${s.budgetLines.code} ilike ${'%' + query.q + '%'})` : sql`true`))
        .orderBy(desc(s.budgetLines.month)).limit(50);
      const used = lines.length ? await app.db.select({ lineId: s.abmQplayAllocations.lineId, total: sql<string>`sum(${s.abmQplayAllocations.capCents})` }).from(s.abmQplayAllocations)
        .where(and(inArray(s.abmQplayAllocations.lineId, lines.map((l) => l.id)), eq(s.abmQplayAllocations.status, 'aprovada'))).groupBy(s.abmQplayAllocations.lineId) : [];
      const u = new Map(used.map((x) => [x.lineId, Number(x.total)]));
      return { items: lines.map((l) => ({ id: l.id, code: l.code, what: l.what, month: l.month, costCenter: centers.get(l.costCenterId)?.name ?? null, vigenteCents: vigente(l), allocatedCents: u.get(l.id) ?? 0, freeCents: vigente(l) - (u.get(l.id) ?? 0) })) };
    },
  }),
  defineRoute({
    method: 'GET', url: '/abm/investment/facts', summary: 'Reservas, despesas e pagamentos dos centros visíveis para vincular a uma play, com o quanto ainda não foi rateado', tag: 'Marketing', module: 'clientes',
    query: z.object({ type: z.enum(COST_FACT_TYPES), q: z.string().trim().max(100).optional() }),
    handler: async ({ app, auth, query }) => {
      requireFinance(auth);
      const centers = [...(await visibleCenters(app.db, auth)).keys()];
      if (!centers.length) return { items: [] };
      const t = auth.tenantId, like = query.q ? '%' + query.q + '%' : null;
      let rows: { id: string; label: string; when: string; amountCents: number }[] = [];
      if (query.type === 'despesa') rows = (await app.db.select().from(s.budgetExpenses).where(and(eq(s.budgetExpenses.tenantId, t), eq(s.budgetExpenses.status, 'valido'), inArray(s.budgetExpenses.costCenterId, centers), like ? sql`${s.budgetExpenses.description} ilike ${like}` : sql`true`)).orderBy(desc(s.budgetExpenses.occurredOn)).limit(50))
        .map((e) => ({ id: e.id, label: e.description, when: e.occurredOn, amountCents: Number(e.amountCents) }));
      else if (query.type === 'reserva') rows = (await app.db.select().from(s.budgetReservations).where(and(eq(s.budgetReservations.tenantId, t), eq(s.budgetReservations.status, 'ativa'), inArray(s.budgetReservations.costCenterId, centers))).orderBy(desc(s.budgetReservations.createdAt)).limit(50))
        .map((r) => ({ id: r.id, label: `Reserva ${r.month}`, when: r.month, amountCents: Number(r.amountCents) }));
      else rows = (await app.db.select({ p: s.budgetPayments, what: s.budgetLines.what }).from(s.budgetPayments).innerJoin(s.budgetLines, eq(s.budgetLines.id, s.budgetPayments.lineId))
        .where(and(eq(s.budgetPayments.tenantId, t), eq(s.budgetPayments.kind, 'pagamento'), inArray(s.budgetLines.costCenterId, centers), like ? sql`${s.budgetLines.what} ilike ${like}` : sql`true`,
          sql`not exists (select 1 from budget_payments r where r.reverses_id = ${s.budgetPayments.id})`)).orderBy(desc(s.budgetPayments.paidOn)).limit(50))
        .map((r) => ({ id: r.p.id, label: `Pagamento — ${r.what}`, when: r.p.paidOn, amountCents: Number(r.p.amountCents) }));
      const used = rows.length ? await app.db.select({ factId: s.abmQplayCostLinks.factId, total: sql<string>`sum(${s.abmQplayCostLinks.shareCents})` }).from(s.abmQplayCostLinks)
        .where(and(eq(s.abmQplayCostLinks.tenantId, t), eq(s.abmQplayCostLinks.factType, query.type), inArray(s.abmQplayCostLinks.factId, rows.map((r) => r.id)), eq(s.abmQplayCostLinks.status, 'ativo'))).groupBy(s.abmQplayCostLinks.factId) : [];
      const u = new Map(used.map((x) => [x.factId, Number(x.total)]));
      return { items: rows.map((r) => ({ ...r, linkedCents: u.get(r.id) ?? 0, freeCents: r.amountCents - (u.get(r.id) ?? 0) })) };
    },
  }),
  defineRoute({
    method: 'POST', url: '/abm/quarter-plays/:id/estimates', summary: 'Registra uma estimativa de custo da play (previsto). Não presume verba disponível nem cria lançamento.', tag: 'Marketing', module: 'clientes', params: IdParams, body: EstimateBody,
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      requireFinance(auth);
      const q = await qpOr404(tx, auth, params.id);
      if (['concluido', 'cancelado'].includes(q.status)) throw unprocessable('A play já foi encerrada.');
      const c = await effectiveCostCenter(tx, auth.tenantId, body.costCenterId);
      if (!c || !ccAccess(auth, c).see) throw notFound('Centro de custo não encontrado.');
      const [acc] = await tx.select({ id: s.budgetAccounts.id }).from(s.budgetAccounts).where(and(eq(s.budgetAccounts.id, body.accountId), eq(s.budgetAccounts.tenantId, auth.tenantId)));
      if (!acc) throw notFound('Conta orçamentária não encontrada.');
      if (body.lineId) await lineOr404(tx, auth, body.lineId);
      const [e] = await tx.insert(s.abmQplayEstimates).values({ tenantId: auth.tenantId, quarterPlayId: q.id, ...body, createdBy: auth.userId }).returning();
      await log(tx, auth, q, 'estimativa', { estimateId: e!.id, totalCents: body.qty * body.unitCents, competence: body.competence });
      return e;
    }),
  }),
  defineRoute({
    method: 'DELETE', url: '/abm/quarter-plays/:id/estimates/:itemId', summary: 'Remove uma estimativa (fica no histórico)', tag: 'Marketing', module: 'clientes', params: P2,
    handler: async ({ app, auth, params }) => app.db.transaction(async (tx) => {
      requireFinance(auth);
      const q = await qpOr404(tx, auth, params.id);
      const [e] = await tx.update(s.abmQplayEstimates).set({ deletedAt: new Date() }).where(and(eq(s.abmQplayEstimates.id, params.itemId), eq(s.abmQplayEstimates.quarterPlayId, q.id), isNull(s.abmQplayEstimates.deletedAt))).returning();
      if (!e) throw notFound('Estimativa não encontrada.');
      await log(tx, auth, q, 'estimativa_removida', { estimateId: e.id });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/quarter-plays/:id/allocations', summary: 'Propõe a alocação de um lançamento aprovado à play (limite analítico dentro do vigente, não reserva nem aumento de verba)', tag: 'Marketing', module: 'clientes', params: IdParams, body: AllocationBody,
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      requireFinance(auth);
      const q = await qpOr404(tx, auth, params.id);
      const { l } = await lineOr404(tx, auth, body.lineId);
      if (vigente(l) <= 0) throw unprocessable('O lançamento ainda não tem valor aprovado na Gestão Orçamentária.');
      const prev = await tx.select({ v: s.abmQplayAllocations.version }).from(s.abmQplayAllocations).where(and(eq(s.abmQplayAllocations.quarterPlayId, q.id), eq(s.abmQplayAllocations.lineId, l.id))).orderBy(desc(s.abmQplayAllocations.version)).limit(1);
      const [a] = await tx.insert(s.abmQplayAllocations).values({ tenantId: auth.tenantId, quarterPlayId: q.id, lineId: l.id, capCents: body.capCents, note: body.note, version: (prev[0]?.v ?? 0) + 1, requestedBy: auth.userId }).returning();
      await log(tx, auth, q, 'alocacao_proposta', { allocationId: a!.id, lineId: l.id, capCents: body.capCents });
      return a;
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/quarter-plays/:id/allocations/:itemId/decide', summary: 'Diretoria ou Gestão do centro aprova ou cancela a alocação. A soma das alocações aprovadas não passa do vigente do lançamento.', tag: 'Marketing', module: 'clientes', params: P2, body: DecideBody,
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      requireFinance(auth);
      const q = await qpOr404(tx, auth, params.id);
      const [a] = await tx.select().from(s.abmQplayAllocations).where(and(eq(s.abmQplayAllocations.id, params.itemId), eq(s.abmQplayAllocations.quarterPlayId, q.id))).for('update');
      if (!a) throw notFound('Alocação não encontrada.');
      const { l } = await lineOr404(tx, auth, a.lineId, true); // trava o lançamento: duas aprovações concorrentes não passam do vigente
      if (body.decision === 'cancelar') {
        if (a.status === 'cancelada') throw unprocessable('A alocação já está cancelada.');
      } else {
        if (a.status !== 'proposta') throw unprocessable('Só uma alocação proposta pode ser aprovada.');
        if (a.requestedBy === auth.userId) throw forbidden('Quem propôs a alocação não a aprova.');
        const [o] = await tx.select({ t: sql<string>`coalesce(sum(${s.abmQplayAllocations.capCents}), 0)` }).from(s.abmQplayAllocations).where(and(eq(s.abmQplayAllocations.lineId, l.id), eq(s.abmQplayAllocations.status, 'aprovada')));
        const err = allocationError({ lineApprovedCents: vigente(l), otherApprovedCents: Number(o!.t), capCents: Number(a.capCents) });
        if (err) throw unprocessable(err);
      }
      await tx.update(s.abmQplayAllocations).set({ status: body.decision === 'aprovar' ? 'aprovada' : 'cancelada', decidedBy: auth.userId, decidedAt: new Date(), decisionNote: body.note }).where(eq(s.abmQplayAllocations.id, a.id));
      await log(tx, auth, q, body.decision === 'aprovar' ? 'alocacao_aprovada' : 'alocacao_cancelada', { allocationId: a.id, lineId: l.id, capCents: Number(a.capCents), note: body.note });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/quarter-plays/:id/cost-links', summary: 'Vincula uma reserva, despesa ou pagamento à play por parcela (rateio com critério). A soma das parcelas ativas nunca passa do valor do fato.', tag: 'Marketing', module: 'clientes', params: IdParams, body: LinkBody,
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      requireFinance(auth);
      const q = await qpOr404(tx, auth, params.id);
      const f = await factOf(tx, auth, body.factType, body.factId, true);
      const c = f ? await effectiveCostCenter(tx, auth.tenantId, f.costCenterId) : null;
      if (!f || !c || !ccAccess(auth, c).see) throw notFound('Lançamento financeiro não encontrado.');
      if (!f.active) throw unprocessable('Este lançamento não está ativo (cancelado, convertido ou estornado).');
      const [dup] = await tx.select({ id: s.abmQplayCostLinks.id }).from(s.abmQplayCostLinks).where(and(eq(s.abmQplayCostLinks.quarterPlayId, q.id), eq(s.abmQplayCostLinks.factType, body.factType), eq(s.abmQplayCostLinks.factId, f.id), eq(s.abmQplayCostLinks.status, 'ativo')));
      if (dup) throw unprocessable('Este lançamento já está vinculado à play. Reverta o vínculo para mudar a parcela.');
      const [o] = await tx.select({ t: sql<string>`coalesce(sum(${s.abmQplayCostLinks.shareCents}), 0)` }).from(s.abmQplayCostLinks)
        .where(and(eq(s.abmQplayCostLinks.tenantId, auth.tenantId), eq(s.abmQplayCostLinks.factType, body.factType), eq(s.abmQplayCostLinks.factId, f.id), eq(s.abmQplayCostLinks.status, 'ativo')));
      const err = shareError({ factCents: f.amountCents, otherSharesCents: Number(o!.t), shareCents: body.shareCents });
      if (err) throw unprocessable(err);
      const [l] = await tx.insert(s.abmQplayCostLinks).values({ tenantId: auth.tenantId, quarterPlayId: q.id, ...body, createdBy: auth.userId }).returning();
      await log(tx, auth, q, 'custo_vinculado', { linkId: l!.id, factType: body.factType, factId: f.id, shareCents: body.shareCents, criterion: body.criterion });
      return l;
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/quarter-plays/:id/cost-links/:itemId/revert', summary: 'Reverte o vínculo de custo (fica no histórico, com motivo)', tag: 'Marketing', module: 'clientes', params: P2, body: RevertBody,
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      requireFinance(auth);
      const q = await qpOr404(tx, auth, params.id);
      const [l] = await tx.update(s.abmQplayCostLinks).set({ status: 'revertido', revertedBy: auth.userId, revertedAt: new Date(), revertReason: body.reason })
        .where(and(eq(s.abmQplayCostLinks.id, params.itemId), eq(s.abmQplayCostLinks.quarterPlayId, q.id), eq(s.abmQplayCostLinks.status, 'ativo'))).returning();
      if (!l) throw notFound('Vínculo ativo não encontrado.');
      await log(tx, auth, q, 'custo_revertido', { linkId: l.id, reason: body.reason });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/quarter-plays/:id/zero-cost', summary: 'Valida (ou desfaz) que a play não tem desembolso direto: ROI passa a "Não aplicável"', tag: 'Marketing', module: 'clientes', params: IdParams, body: z.object({ validated: z.boolean() }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      requireFinance(auth);
      const q = await qpOr404(tx, auth, params.id, true);
      if (body.validated) {
        const [l] = await tx.select({ id: s.abmQplayCostLinks.id }).from(s.abmQplayCostLinks).where(and(eq(s.abmQplayCostLinks.quarterPlayId, q.id), eq(s.abmQplayCostLinks.status, 'ativo'))).limit(1);
        if (l) throw unprocessable('A play tem custos vinculados: reverta-os antes de validar custo zero.');
      }
      await tx.update(s.abmQuarterPlays).set({ zeroCostValidatedAt: body.validated ? new Date() : null, zeroCostValidatedBy: body.validated ? auth.userId : null }).where(eq(s.abmQuarterPlays.id, q.id));
      await log(tx, auth, q, body.validated ? 'custo_zero_validado' : 'custo_zero_desfeito');
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/quarter-plays/:id/attributions', summary: 'Atribui uma oportunidade à play (originada ou influenciada), com data, evidência e parcela; receita e custo variável só quando reconhecidos', tag: 'Marketing', module: 'clientes', params: IdParams, body: AttributionBody,
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      requireFinance(auth);
      const q = await qpOr404(tx, auth, params.id);
      if (!['em_execucao', 'pausado', 'concluido'].includes(q.status)) throw unprocessable('Retorno é atribuído depois que a play começa a ser executada.');
      const [o] = await tx.select({ id: s.opportunities.id, createdAt: s.opportunities.createdAt }).from(s.opportunities)
        .where(and(eq(s.opportunities.id, body.opportunityId), ownerScope(auth, 'oportunidades', { tenantId: s.opportunities.tenantId, ownerId: s.opportunities.ownerId, deletedAt: s.opportunities.deletedAt }))).for('update');
      if (!o) throw notFound('Oportunidade não encontrada.');
      if ((body.revenueCents == null) !== (body.revenuePeriod == null)) throw unprocessable('Receita atribuída precisa da competência (e vice-versa).');
      if (body.variableCostCents != null && body.revenueCents == null) throw unprocessable('Custo variável só entra junto com a receita reconhecida.');
      const [other] = await tx.select({ t: sql<string>`coalesce(sum(${s.abmQplayAttributions.sharePct}), 0)` }).from(s.abmQplayAttributions)
        .where(and(eq(s.abmQplayAttributions.opportunityId, o.id), ne(s.abmQplayAttributions.status, 'cancelado'), ne(s.abmQplayAttributions.status, 'devolvido'), ne(s.abmQplayAttributions.quarterPlayId, q.id)));
      const start = q.startedAt ?? q.createdAt;
      const err = attributionError({ kind: body.kind, sharePct: body.sharePct, otherPct: Number(other!.t), preexisting: o.createdAt < start, evidence: body.evidence });
      if (err) throw unprocessable(err);
      const [cur] = await tx.select({ id: s.abmQplayAttributions.id }).from(s.abmQplayAttributions).where(and(eq(s.abmQplayAttributions.quarterPlayId, q.id), eq(s.abmQplayAttributions.opportunityId, o.id), ne(s.abmQplayAttributions.status, 'cancelado')));
      const v = { ...body, status: 'informado', createdBy: auth.userId, reviewedBy: null, reviewedAt: null, reviewNote: null };
      const [a] = cur ? await tx.update(s.abmQplayAttributions).set(v).where(eq(s.abmQplayAttributions.id, cur.id)).returning()
        : await tx.insert(s.abmQplayAttributions).values({ tenantId: auth.tenantId, quarterPlayId: q.id, ...v }).returning();
      await log(tx, auth, q, 'retorno_informado', { attributionId: a!.id, opportunityId: o.id, kind: body.kind, sharePct: body.sharePct, revenueCents: body.revenueCents, late: q.status === 'concluido' });
      return a;
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/quarter-plays/:id/attributions/:itemId/review', summary: 'Validador da play ou gestão valida, devolve ou cancela a atribuição de retorno (quem informou não valida)', tag: 'Marketing', module: 'clientes', params: P2, body: ReviewBody,
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      requireFinance(auth);
      const q = await qpOr404(tx, auth, params.id);
      const [a] = await tx.select().from(s.abmQplayAttributions).where(and(eq(s.abmQplayAttributions.id, params.itemId), eq(s.abmQplayAttributions.quarterPlayId, q.id))).for('update');
      if (!a || a.status === 'cancelado') throw notFound('Atribuição não encontrada.');
      if (body.decision !== 'cancelar') {
        if (!(isManager(auth) || isBudgetDirector(auth) || q.validatorId === auth.userId)) throw forbidden('Só o validador da play ou a gestão validam o retorno.');
        if (a.createdBy === auth.userId) throw forbidden('Quem informou a atribuição não a valida.');
        if (body.decision === 'devolver' && !body.note) throw unprocessable('Diga o motivo da devolução.');
      }
      await tx.update(s.abmQplayAttributions).set({ status: body.decision === 'validar' ? 'validado' : body.decision === 'devolver' ? 'devolvido' : 'cancelado', reviewedBy: auth.userId, reviewedAt: new Date(), reviewNote: body.note })
        .where(eq(s.abmQplayAttributions.id, a.id));
      await log(tx, auth, q, `retorno_${body.decision === 'validar' ? 'validado' : body.decision === 'devolver' ? 'devolvido' : 'cancelado'}`, { attributionId: a.id, note: body.note });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'GET', url: '/abm/plans/:id/investment', summary: 'Investimento e retorno do trimestre: consolida as plays sem somar duas vezes a mesma oportunidade. Sem permissão financeira, não traz valores.', tag: 'Marketing', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const [p] = await app.db.select({ id: s.abmQuarterPlans.id }).from(s.abmQuarterPlans).where(and(eq(s.abmQuarterPlans.id, params.id), eq(s.abmQuarterPlans.tenantId, auth.tenantId)));
      if (!p) throw notFound('Plano trimestral não encontrado.');
      if (!seesFinance(auth)) return { restricted: true };
      const plays = await app.db.select().from(s.abmQuarterPlays).where(and(eq(s.abmQuarterPlays.planId, p.id), ne(s.abmQuarterPlays.status, 'rascunho')));
      const total = await investmentOf(app.db, auth, plays);
      const rows = await Promise.all(plays.map(async (q) => ({ id: q.id, title: q.title, status: q.status, figures: (await investmentOf(app.db, auth, [q])).figures })));
      return { restricted: false, figures: total.figures, plays: rows };
    },
  }),
];
