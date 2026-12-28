/**
 * Central do orçamento (prompt master do Orçamento): uma tela, um registro por lançamento do planejamento ao pagamento.
 * - Indicadores consolidados, filtros, tabela em DRE e painel do lançamento (planejamento, aprovação, execução,
 *   financeiro, auditoria e resultado).
 * - Aprovação contextual da Diretoria: integral, parcial, com condições (valor-alvo e valor-limite), rejeição,
 *   revisão e questionamentos; lote com decisão individual por item.
 * - Execução até o teto autorizado; acima, só com o Budget Guardião (consumo da reserva com trava).
 * - Financeiro: títulos e parcelas, pagamentos parciais, juros, multa, desconto, estorno e conciliação (idempotentes).
 * Cálculos: @isp/domain/budgetLedger (um lugar só).
 */
import { and, asc, desc, eq, inArray, isNull, sql, ne, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import {
  APPROVAL_STATE_LABELS, BUDGET_DECISIONS, BUDGET_DECISION_LABELS, EDITABLE_STATES, DECIDABLE_STATES, EXECUTION_STATES, EXPENSE_TYPES, PAYMENT_METHODS, BUDGET_PRIORITIES, QUESTION_KINDS, QUESTION_KIND_LABELS, BUDGET_UNITS,
  ceilingOf, coarseStatus, consolidateBudget, costCenterAlert, decisionOutcome, executionCheck, isApproved, lineFigures, lineFinancial, milliToQty, payableSituation, planStatusOf, qtyToMilli, quarterOfMonth,
  splitInstallments, totalCents, type ApprovalState, type ExecutionState, type LineStatus, type PaymentInput, type PlanStatus,
} from '@isp/domain';
import { atomicWrites, defineRoute, IdParams } from '../http/route';
import { conflict, forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { brl } from '../services/email';
import { accountsOf, isBudgetRestricted, roleInCenter, isBudgetDirector, isBudgetManager, canConfigureBudget, canManageBudgetStructure, decidesStages, effectiveCostCenter, effectiveCostCenters, isBudgetAdmin, isFinance, loadCostCenter, seesCostCenter, eventBy, logBudget, nextLineCode } from '../services/budget';
import { groupBy } from '../services/group';
import { todayIn } from '../services/vacations';
import { assertOpenPeriod, checkCostCenterLimit, deciders, notifyBudget } from '../services/budgetClosing';
import { DocInput, grantException, readEvidence, saveEvidence, type Target } from '../services/budgetEvidence';

const M = { module: 'orcamento' as const, tag: 'Orçamento' };
const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data no formato AAAA-MM-DD');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mês no formato AAAA-MM');
const cents = z.number().int().positive().max(100_000_000_000);
const cents0 = z.number().int().min(0).max(100_000_000_000);
const qty = z.union([z.string(), z.number()]).transform((v, ctx) => { try { return qtyToMilli(v); } catch { ctx.addIssue({ code: 'custom', message: 'Quantidade com até 3 casas decimais' }); return z.NEVER; } });
const Doc = DocInput;

type Line = typeof s.budgetLines.$inferSelect;
type CC = typeof s.costCenters.$inferSelect;

// ------------------------------------------------------------------ acesso
/** O que a pessoa faz num centro de custo (o backend decide; a tela só reflete). */
export function ccAccess(auth: AuthContext, c: CC) {
  const role = roleInCenter(auth, c);
  const oversees = c.managerId === auth.userId || c.directorId === auth.userId;
  const admin = isBudgetAdmin(auth);
  // só quem está no centro e tem perfil de liderança vê; o resto decide o que faz dentro dele
  const see = seesCostCenter(auth, c);
  // a área só consolida: planejar e lançar é no setor
  const leaf = c.kind !== 'area';
  return { see, plan: see && leaf && (admin || role === 'dono'), execute: see && leaf && (admin || role !== null), oversees: see && oversees };
}
export async function visibleCostCenters(db: DbOrTx, auth: AuthContext) {
  const all = (await effectiveCostCenters(db, auth.tenantId)).filter((c) => c.active);
  return all.filter((c) => ccAccess(auth, c).see);
}
export async function loadLine(db: DbOrTx, auth: AuthContext, id: string, lock = false) {
  const q = db.select().from(s.budgetLines).where(and(eq(s.budgetLines.id, id), eq(s.budgetLines.tenantId, auth.tenantId), isNull(s.budgetLines.deletedAt))).limit(1);
  const [l] = lock ? await q.for('update') : await q;
  if (!l) throw notFound('Lançamento não encontrado.');
  const c = await effectiveCostCenter(db, auth.tenantId, l.costCenterId);
  if (!c || !ccAccess(auth, c).see) throw notFound('Lançamento não encontrado.');
  return { l, c, access: ccAccess(auth, c) };
}
const stageOf = (auth: AuthContext) => (isBudgetDirector(auth) || isBudgetManager(auth) ? 'diretoria' : 'gerencia');
/** Pode decidir agora: aguardando decisão; ou, para a Diretoria, a proposta ainda não enviada (planejado). */
export const decidableNow = (auth: AuthContext, l: Line) => DECIDABLE_STATES.includes(l.approvalState as ApprovalState) || (l.approvalState === 'planejado' && isBudgetDirector(auth) && decidesStages(auth).includes('diretoria'));
export const canDecide = (auth: AuthContext, l: Line) => {
  const st = decidesStages(auth);
  return st.includes((l.approvalStage ?? 'diretoria') as 'gerencia' | 'diretoria') && l.createdBy !== auth.userId && l.ownerId !== auth.userId;
};

export async function logLine(db: DbOrTx, auth: AuthContext, l: Pick<Line, 'id' | 'costCenterId' | 'code'>, action: string, summary: string, data?: Record<string, unknown>) {
  await db.insert(s.budgetEvents).values({ tenantId: auth.tenantId, costCenterId: l.costCenterId, entity: 'item', entityId: l.id, action, summary: `${l.code ?? 'Lançamento'}: ${summary}`, data: data ?? null, ...eventBy(auth) });
}
/** Diferenças campo a campo (valor anterior e novo) para a auditoria. */
function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  return Object.keys(after).filter((k) => after[k] !== undefined && JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)).map((k) => ({ field: k, before: before[k] ?? null, after: after[k] ?? null }));
}
const CANCEL_WHO = 'Só a Diretoria ou a Gestão deste centro cancelam lançamento aprovado.';
/** O que o cancelamento do lançamento aprovado vai desfazer, e o que impede. */
async function cancelPlan(db: DbOrTx, auth: AuthContext, l: Line) {
  const blockers: string[] = [];
  if (!isApproved(l.approvalState as ApprovalState)) blockers.push('só lançamento aprovado é cancelado aqui (rascunho sai pelo planejamento; em aprovação, peça ajustes ou rejeite).');
  const expenseRows = await db.select().from(s.budgetExpenses).where(and(eq(s.budgetExpenses.lineId, l.id), eq(s.budgetExpenses.status, 'valido')));
  const pays = await db.select().from(s.budgetPayments).where(eq(s.budgetPayments.lineId, l.id));
  const paymentRows = pays.filter((p) => p.kind === 'pagamento' && !pays.some((x) => x.reversesId === p.id));
  const [payables] = await db.select({ n: sql<number>`count(*)::int` }).from(s.budgetPayables).where(and(eq(s.budgetPayables.lineId, l.id), eq(s.budgetPayables.status, 'aberto')));
  const purchases = await db.select({ title: s.purchaseRequests.title }).from(s.purchaseRequests).where(and(eq(s.purchaseRequests.lineId, l.id), notInArray(s.purchaseRequests.status, ['cancelado', 'recebido'])));
  if (purchases.length) blockers.push(`há compra em andamento ligada a ele (${purchases.map((p) => `“${p.title}”`).join(', ')}); cancele ou conclua a compra antes.`);
  const [adj] = await db.select({ n: sql<number>`count(*)::int` }).from(s.budgetAdjustments).where(and(eq(s.budgetAdjustments.lineId, l.id), eq(s.budgetAdjustments.status, 'pendente')));
  if (adj!.n) blockers.push('há pedido ao Budget Guardião esperando decisão; decida antes.');
  const [rev] = await db.select({ n: sql<number>`count(*)::int` }).from(s.budgetRevisions).where(and(eq(s.budgetRevisions.tenantId, auth.tenantId), eq(s.budgetRevisions.status, 'pendente'), sql`${s.budgetRevisions.items} @> ${JSON.stringify([{ lineId: l.id }])}::jsonb`));
  if (rev!.n) blockers.push('há revisão ou remanejamento pendente com este lançamento; decida antes.');
  // nada é desfeito em mês fechado: reabra o mês antes
  const months = [...new Set([l.month, ...expenseRows.map((e) => e.occurredOn.slice(0, 7)), ...(paymentRows.length ? [todayIn(auth.timezone ?? 'America/Sao_Paulo').slice(0, 7)] : [])])].sort();
  const closed = months.length ? (await db.select({ m: s.budgetClosings.month }).from(s.budgetClosings).where(and(eq(s.budgetClosings.tenantId, auth.tenantId), inArray(s.budgetClosings.month, months), eq(s.budgetClosings.status, 'fechado')))).map((x) => x.m) : [];
  if (closed.length) blockers.push(`o mês ${closed.map((m) => m.split('-').reverse().join('/')).join(', ')} está fechado; reabra antes.`);
  const sum = <T extends { amountCents: number }>(xs: T[]) => xs.reduce((t, x) => t + Number(x.amountCents), 0);
  return { expenses: { count: expenseRows.length, cents: sum(expenseRows) }, payments: { count: paymentRows.length, cents: sum(paymentRows) }, payables: { count: payables!.n }, purchases: purchases.length, blockers, expenseRows, paymentRows };
}
async function syncPlan(db: DbOrTx, planId: string) {
  const lines = await db.select({ status: s.budgetLines.status }).from(s.budgetLines).where(and(eq(s.budgetLines.planId, planId), isNull(s.budgetLines.deletedAt)));
  const [p] = await db.select({ status: s.budgetPlans.status }).from(s.budgetPlans).where(eq(s.budgetPlans.id, planId)).limit(1);
  const st = planStatusOf(lines as { status: LineStatus }[], (p?.status ?? 'rascunho') as PlanStatus);
  await db.update(s.budgetPlans).set({ status: st, updatedAt: new Date() }).where(eq(s.budgetPlans.id, planId));
}
async function planFor(db: DbOrTx, auth: AuthContext, ccId: string, m: string) {
  const year = Number(m.slice(0, 4)), quarter = quarterOfMonth(m);
  await db.insert(s.budgetPlans).values({ tenantId: auth.tenantId, costCenterId: ccId, year, quarter }).onConflictDoNothing();
  const [p] = await db.select().from(s.budgetPlans).where(and(eq(s.budgetPlans.costCenterId, ccId), eq(s.budgetPlans.year, year), eq(s.budgetPlans.quarter, quarter))).limit(1);
  return p!;
}
async function policyOf(db: DbOrTx, tenantId: string) {
  const [p] = await db.select().from(s.budgetPolicies).where(eq(s.budgetPolicies.tenantId, tenantId)).limit(1);
  return p ?? { tenantId, alertPct: null, blockPct: null, reserveMode: 'nenhuma', globalReserveCents: null, version: 0, updatedBy: null, updatedAt: null };
}

// ------------------------------------------------------------------ números (compartilhados pela central e pelo painel)
export async function figuresFor(db: DbOrTx, tenantId: string, lines: Line[], today: string) {
  const ids = lines.map((l) => l.id);
  const [exps, pays, pbls, qs] = ids.length ? await Promise.all([
    db.select({ lineId: s.budgetExpenses.lineId, amountCents: s.budgetExpenses.amountCents, status: s.budgetExpenses.status, occurredOn: s.budgetExpenses.occurredOn }).from(s.budgetExpenses).where(and(eq(s.budgetExpenses.tenantId, tenantId), inArray(s.budgetExpenses.lineId, ids))),
    db.select().from(s.budgetPayments).where(and(eq(s.budgetPayments.tenantId, tenantId), inArray(s.budgetPayments.lineId, ids))),
    db.select().from(s.budgetPayables).where(and(eq(s.budgetPayables.tenantId, tenantId), inArray(s.budgetPayables.lineId, ids))),
    db.select({ lineId: s.budgetQuestions.lineId, status: s.budgetQuestions.status, blocking: s.budgetQuestions.blocking }).from(s.budgetQuestions).where(and(eq(s.budgetQuestions.tenantId, tenantId), inArray(s.budgetQuestions.lineId, ids))),
  ]) : [[], [], [], []];
  const E = groupBy(exps, (e) => e.lineId!), P = groupBy(pays, (p) => p.lineId), T = groupBy(pbls, (p) => p.lineId), Q = groupBy(qs, (q) => q.lineId!);
  return lines.map((l) => {
    const payments: PaymentInput[] = (P.get(l.id) ?? []).map((p) => ({ id: p.id, reversesId: p.reversesId, payableId: p.payableId, amountCents: p.amountCents, interestCents: p.interestCents, fineCents: p.fineCents, discountCents: p.discountCents, paidOn: p.paidOn, kind: p.kind as 'pagamento', reconciled: !!p.reconciledAt }));
    const f = lineFigures({ plannedCents: l.amountCents, approvedCents: l.approvedCents, firstApprovedCents: l.firstApprovedCents, limitCents: l.limitCents, approvalState: l.approvalState as ApprovalState, executionState: l.executionState as ExecutionState, contractedCents: l.contractedCents }, (E.get(l.id) ?? []).map((e) => ({ amountCents: e.amountCents, status: e.status as 'valido' })), payments);
    const payables = (T.get(l.id) ?? []).map((p) => ({ id: p.id, amountCents: p.amountCents, dueOn: p.dueOn, status: p.status as 'aberto' }));
    const openQuestions = (Q.get(l.id) ?? []).filter((q) => q.status !== 'resolvido' && q.blocking && q.status === 'aberto').length;
    return { l, f, financial: lineFinancial(payables, payments, today), openQuestions, payables, payments };
  });
}

const Filters = z.object({
  year: z.coerce.number().int().min(2020).max(2100),
  from: month.optional(), to: month.optional(),
  costCenterId: uuid.optional(), accountId: uuid.optional(), ownerId: uuid.optional(), projectId: uuid.optional(), campaignId: uuid.optional(), supplierId: uuid.optional(), quarterPlayId: uuid.optional(),
  approval: z.string().max(40).optional(), execution: z.string().max(40).optional(), financial: z.string().max(40).optional(), q: z.string().trim().max(100).optional(),
});

const PlanningBody = z.object({
  what: z.string().trim().min(3).max(200), how: z.string().trim().max(2000).nullable().optional(), justification: z.string().trim().max(2000).nullable().optional(), objective: z.string().trim().max(1000).nullable().optional(),
  accountId: uuid, ownerId: uuid.nullable().optional(), projectId: uuid.nullable().optional(), campaignId: uuid.nullable().optional(), supplierId: uuid.nullable().optional(),
  qty: qty.default('1'), unit: z.enum(BUDGET_UNITS).default('un'), unitCents: cents, month, plannedOn: day.nullable().optional(),
  priority: z.enum(BUDGET_PRIORITIES).default('media'), expenseType: z.enum(EXPENSE_TYPES).default('pontual'),
});


export type NewLineInput = z.infer<typeof PlanningBody> & { costCenterId: string; recurrenceMonths: number; months?: string[]; giftItemId?: string | null; giftDestination?: string | null };
/** Cria um ou mais lançamentos (recorrente = um por mês) no centro de custo, com código único e histórico. */
export async function createLines(db: DbOrTx, auth: AuthContext, body: NewLineInput) {
      const cc = await loadCostCenter(db, auth, body.costCenterId, 'planejar');
      const accounts = await accountsOf(db, auth.tenantId);
      const acc = accounts.find((a) => a.id === body.accountId);
      if (!acc?.leaf || !acc.active) throw unprocessable('Escolha uma subconta ativa (conta analítica).', [{ path: 'accountId', message: 'Conta inválida' }]);
      const amount = totalCents(body.qty as unknown as number, body.unitCents);
      if (amount <= 0) throw unprocessable('O total do lançamento precisa ser maior que zero.');
      // meses escolhidos no planejamento do ano (podem pular meses); sem a lista, N meses seguidos a partir de month
      const list = body.months?.length ? [...new Set(body.months)].sort() : Array.from({ length: body.recurrenceMonths }, (_, i) => { const mm = Number(body.month.slice(5)) - 1 + i; return `${Number(body.month.slice(0, 4)) + Math.floor(mm / 12)}-${String((mm % 12) + 1).padStart(2, '0')}`; });
      const group = list.length > 1 ? crypto.randomUUID() : null;
      const created = await (db as typeof db & { transaction: <T>(f: (tx: DbOrTx) => Promise<T>) => Promise<T> }).transaction(async (tx) => {
        const out: Line[] = [];
        for (const [i, m] of list.entries()) {
          await assertOpenPeriod(tx, auth.tenantId, m);
          const plan = await planFor(tx, auth, cc.id, m);
          const [l] = await tx.insert(s.budgetLines).values({
            tenantId: auth.tenantId, planId: plan.id, costCenterId: cc.id, accountId: body.accountId, what: body.what, how: body.how ?? null, justification: body.justification ?? null, objective: body.objective ?? null,
            ownerId: body.ownerId ?? auth.userId, projectId: body.projectId ?? null, campaignId: body.campaignId ?? null, supplierId: body.supplierId ?? null,
            qtyMilli: body.qty as unknown as number, unit: body.unit, unitCents: body.unitCents, amountCents: amount, month: m, plannedOn: i === 0 ? body.plannedOn ?? null : null,
            priority: body.priority, expenseType: body.expenseType === 'investimento' ? 'investimento' : list.length > 1 ? 'recorrente' : body.expenseType, giftItemId: body.giftItemId ?? null, giftDestination: body.giftDestination ?? null, recurrenceGroupId: group, approvalState: 'planejado', status: 'rascunho',
            createdBy: auth.userId, code: await nextLineCode(tx, auth.tenantId, Number(m.slice(0, 4))),
          }).returning();
          await logLine(tx, auth, l!, 'criado', `planejado “${l!.what}” (${milliToQty(l!.qtyMilli)} × ${brl(body.unitCents)} = ${brl(amount)}) em ${m}.`, { planned: amount });
          await syncPlan(tx, plan.id);
          out.push(l!);
        }
        return out;
      });
  return created;
}

const EVIDENCE_KINDS = ['cotacao', 'pedido', 'nota_fiscal', 'entrega', 'comprovante'] as const;
const EvidenceRule = z.array(z.enum(EVIDENCE_KINDS)).max(EVIDENCE_KINDS.length).transform((kinds) => [...new Set(kinds)]);
const EvidencePolicy = z.object({ recorrente: EvidenceRule, pontual: EvidenceRule, investimento: EvidenceRule, /** despesa só com documento (nota, recibo) */ despesa: z.boolean().optional(), /** compra aprovada reserva o saldo (fase 3) */ reserva: z.boolean().optional() });
type EvidenceRules = z.infer<typeof EvidencePolicy>;
const emptyEvidence = (): EvidenceRules => ({ recorrente: [], pontual: [], investimento: [], despesa: false, reserva: false });
/** Política versionada no histórico append-only do orçamento. */
export async function evidencePolicy(db: DbOrTx, tenantId: string) {
  const [row] = await db.select({ data: s.budgetEvents.data }).from(s.budgetEvents).where(and(eq(s.budgetEvents.tenantId, tenantId), eq(s.budgetEvents.entity, 'politica_comprovacao'), eq(s.budgetEvents.action, 'alterada'))).orderBy(desc(s.budgetEvents.createdAt), desc(s.budgetEvents.id)).limit(1);
  const parsed = EvidencePolicy.safeParse(row?.data);
  return parsed.success ? parsed.data : emptyEvidence();
}
const requiredKinds = (rules: EvidenceRules, expenseType: string) => rules[expenseType as 'recorrente' | 'pontual' | 'investimento'] ?? [];
/** Motivo para lançar sem documento (só a Diretoria, quando a política exige). */
export const NoDoc = z.string().trim().min(10, 'Explique o motivo (pelo menos 10 caracteres).').max(1000).nullable().optional();
/** Política ligada: despesa sem documento não entra, salvo exceção da Diretoria com motivo. */
export async function requireExpenseDoc(db: DbOrTx, auth: AuthContext, hasDoc: boolean, reason?: string | null) {
  if (hasDoc || !(await evidencePolicy(db, auth.tenantId)).despesa) return;
  if (!reason) throw unprocessable('Anexe a nota, o recibo ou a fatura: a política exige documento em toda despesa.', [{ path: 'doc', message: 'Obrigatório' }]);
  if (!decidesStages(auth).includes('diretoria')) throw forbidden('Só a Diretoria autoriza despesa sem documento.');
}
/** Registra o documento recém-gravado na despesa, ou a exceção autorizada. */
export async function expenseEvidence(db: DbOrTx, auth: AuthContext, t: Target, doc: ReturnType<typeof readEvidence> | null, reason?: string | null) {
  if (doc) return (await saveEvidence(db, auth, t, 'nota_fiscal', doc, true)).repeatedIn;
  if (reason && (await evidencePolicy(db, auth.tenantId)).despesa) await grantException(db, auth, t, reason);
  return null;
}
export const budgetCentralRoutes = atomicWrites([
  defineRoute({
    method: 'POST', url: '/budget/central/update-drafts', summary: 'Atualiza os valores unitários de rascunhos em lote com controle de versão', ...M,
    body: z.object({ costCenterId: uuid, items: z.array(z.object({ id: uuid, rowVersion: z.number().int().positive(), unitCents: cents })).min(1).max(120) }).refine((x) => new Set(x.items.map((i) => i.id)).size === x.items.length, 'Lançamento repetido no lote.'),
    handler: async ({ app, auth, body }) => app.db.transaction(async (tx) => {
      await loadCostCenter(tx, auth, body.costCenterId, 'planejar');
      const plans = new Set<string>();
      let updated = 0;
      for (const item of [...body.items].sort((a,b) => a.id.localeCompare(b.id))) {
        const { l, access } = await loadLine(tx, auth, item.id, true);
        if (!access.plan || l.costCenterId !== body.costCenterId) throw forbidden('Lançamento fora do centro de custo selecionado.');
        if (!EDITABLE_STATES.includes(l.approvalState as ApprovalState)) throw unprocessable('O lote só pode alterar lançamentos editáveis. Use revisão para valores aprovados.');
        if (l.rowVersion !== item.rowVersion) throw conflict(l.rowVersion);
        await assertOpenPeriod(tx, auth.tenantId, l.month);
        const amountCents = totalCents(l.qtyMilli, item.unitCents);
        if (!Number.isSafeInteger(amountCents) || amountCents <= 0) throw unprocessable('Valor total inválido.');
        if (l.unitCents === item.unitCents && l.amountCents === amountCents) continue;
        await tx.update(s.budgetLines).set({ unitCents: item.unitCents, amountCents, status: 'rascunho', approvalState: l.approvalState === 'rejeitado' ? 'planejado' : l.approvalState, rowVersion: l.rowVersion + 1, updatedAt: new Date() }).where(eq(s.budgetLines.id, l.id));
        await logLine(tx, auth, l, 'alterado', 'Valor planejado alterado pela grade.', { changes: diff(l as unknown as Record<string, unknown>, { unitCents: item.unitCents, amountCents }) });
        plans.add(l.planId); updated++;
      }
      for (const id of plans) await syncPlan(tx, id);
      return { updated };
    }),
  }),
  defineRoute({
    method: 'GET', url: '/budget/evidence-policy', summary: 'Documentos obrigatórios por natureza de despesa', ...M,
    handler: async ({ app, auth }) => ({ rules: await evidencePolicy(app.db, auth.tenantId), canEdit: canManageBudgetStructure(auth) && (canConfigureBudget(auth)) }),
  }),
  defineRoute({
    method: 'PUT', url: '/budget/evidence-policy', summary: 'Publica a política de comprovação com histórico', ...M, min: 'total', body: EvidencePolicy,
    handler: async ({ app, auth, body }) => {
      if (!canManageBudgetStructure(auth) || !canConfigureBudget(auth)) throw forbidden('Somente Diretoria ou Administração configura documentos obrigatórios.');
      const before = await evidencePolicy(app.db, auth.tenantId), rules = { ...body, despesa: body.despesa ?? before.despesa ?? false, reserva: body.reserva ?? before.reserva ?? false };
      await app.db.insert(s.budgetEvents).values({ tenantId: auth.tenantId, entity: 'politica_comprovacao', action: 'alterada', summary: `Política de comprovação publicada${rules.despesa !== !!before.despesa ? `: despesa ${rules.despesa ? 'passa a exigir' : 'deixa de exigir'} documento` : ''}${rules.reserva !== !!before.reserva ? `: compra aprovada ${rules.reserva ? 'passa a reservar' : 'deixa de reservar'} o saldo` : ''}`, data: rules, ...eventBy(auth) });
      return { rules };
    },
  }),
  defineRoute({
    method: 'POST', url: '/budget/central/plan-batch', summary: 'Cria grade de planejamento em lote, com valores mensais diferentes e operação atômica', ...M,
    body: z.object({ costCenterId: uuid, year: z.number().int().min(2020).max(2100), requestId: uuid, rows: z.array(z.object({ accountId: uuid, what: z.string().trim().min(3).max(200), justification: z.string().trim().min(3).max(2000), objective: z.string().trim().max(1000).optional(), expenseType: z.enum(EXPENSE_TYPES), amounts: z.array(cents0).length(12) }).refine((r) => r.amounts.some((a) => a > 0), 'Informe pelo menos um mês')).min(1).max(25) }),
    handler: async ({ app, auth, body, reply }) => {
      const result = await app.db.transaction(async (tx) => {
        await loadCostCenter(tx, auth, body.costCenterId, 'planejar');
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'budget-batch:' + auth.tenantId + ':' + body.requestId}))`);
        const [previous] = await tx.select({ data: s.budgetEvents.data }).from(s.budgetEvents).where(and(eq(s.budgetEvents.tenantId, auth.tenantId), eq(s.budgetEvents.costCenterId, body.costCenterId), eq(s.budgetEvents.actorId, auth.userId), eq(s.budgetEvents.entity, 'planejamento_lote'), eq(s.budgetEvents.entityId, body.requestId))).limit(1);
        if (previous) return previous.data as { created: number; totalCents: number };
        const cells = body.rows.reduce((n, r) => n + r.amounts.filter((a) => a > 0).length, 0);
        if (cells > 120) throw unprocessable('Limite de 120 lançamentos por lote. Divida a grade.');
        let totalCents = 0, created = 0;
        for (const row of body.rows) {
          const amounts = new Map<number, string[]>();
          row.amounts.forEach((value, index) => { if (value > 0) { const ms = amounts.get(value) ?? []; ms.push(`${body.year}-${String(index + 1).padStart(2, '0')}`); amounts.set(value, ms); } });
          for (const [unitCents, months] of amounts) {
            const items = await createLines(tx, auth, { costCenterId: body.costCenterId, accountId: row.accountId, what: row.what, justification: row.justification, objective: row.objective, expenseType: row.expenseType, priority: 'media', unit: 'un', qty: 1000 as unknown as NewLineInput['qty'], unitCents, month: months[0]!, months, recurrenceMonths: 1 });
            created += items.length;
            totalCents += items.length * unitCents;
          }
        }
        const data = { created, totalCents };
        await tx.insert(s.budgetEvents).values({ tenantId: auth.tenantId, costCenterId: body.costCenterId, entity: 'planejamento_lote', entityId: body.requestId, action: 'criado', summary: `Planejamento em lote: ${created} lançamentos, ${brl(totalCents)}`, data, ...eventBy(auth) });
        return data;
      });
      reply.code(201); return result;
    },
  }),
  defineRoute({
    method: 'GET', url: '/budget/linked', summary: 'Orçamento ligado a um projeto ou campanha: lançamentos dos centros que a pessoa vê, com planejado, aprovado, comprometido, realizado e pago', ...M,
    query: z.object({ projectId: uuid.optional(), campaignId: uuid.optional() }).refine((q) => !!q.projectId !== !!q.campaignId, 'Informe o projeto ou a campanha'),
    handler: async ({ app, auth, query }) => {
      const ccs = await visibleCostCenters(app.db, auth);
      const ids = ccs.map((c) => c.id);
      const lines = ids.length ? await app.db.select().from(s.budgetLines).where(and(eq(s.budgetLines.tenantId, auth.tenantId), inArray(s.budgetLines.costCenterId, ids), isNull(s.budgetLines.deletedAt), query.projectId ? eq(s.budgetLines.projectId, query.projectId) : eq(s.budgetLines.campaignId, query.campaignId!))).orderBy(asc(s.budgetLines.month)) : [];
      const rows = await figuresFor(app.db, auth.tenantId, lines, todayIn(auth.timezone ?? 'America/Sao_Paulo'));
      const sum = (k: 'planned' | 'approved' | 'committed' | 'realized' | 'paid' | 'balance') => rows.reduce((t, r) => t + r.f[k], 0);
      const ccOf = new Map(ccs.map((c) => [c.id, c.code]));
      return {
        totals: { planned: sum('planned'), approved: sum('approved'), committed: sum('committed'), realized: sum('realized'), paid: sum('paid'), balance: sum('balance') },
        rows: rows.map((r) => ({ id: r.l.id, code: r.l.code, what: r.l.what, origin: r.l.origin, month: r.l.month, costCenter: ccOf.get(r.l.costCenterId), approvalState: r.l.approvalState, financial: r.financial, ...r.f })),
      };
    },
  }),
  // ------------------------------------------------------------------ tela principal
  defineRoute({
    method: 'GET', url: '/budget/central', summary: 'Central do orçamento: indicadores do período e dos filtros, lançamentos com planejado, aprovado, comprometido, realizado, pago, saldo e desvio, centros com alerta e evolução mensal', ...M, query: Filters,
    handler: async ({ app, auth, query }) => {
      const today = todayIn(auth.timezone ?? 'America/Sao_Paulo');
      const ccs = await visibleCostCenters(app.db, auth);
      const ccIds = (query.costCenterId ? ccs.filter((c) => c.id === query.costCenterId) : ccs).map((c) => c.id);
      const from = query.from ?? `${query.year}-01`, to = query.to ?? `${query.year}-12`;
      if (from > to || !from.startsWith(`${query.year}-`) || !to.startsWith(`${query.year}-`)) throw unprocessable('Selecione um período dentro do exercício.');
      if (query.costCenterId && !ccIds.length) throw forbidden('Centro de custo fora do seu escopo.');
      const accounts = await accountsOf(app.db, auth.tenantId);
      const accIds = query.accountId ? accounts.filter((a) => a.id === query.accountId || a.code.startsWith(`${accounts.find((x) => x.id === query.accountId)?.code}.`)).map((a) => a.id) : null;
      const lines = ccIds.length ? await app.db.select().from(s.budgetLines).where(and(
        eq(s.budgetLines.tenantId, auth.tenantId), inArray(s.budgetLines.costCenterId, ccIds), isNull(s.budgetLines.deletedAt),
        sql`${s.budgetLines.month} >= ${from} and ${s.budgetLines.month} <= ${to}`,
        accIds ? inArray(s.budgetLines.accountId, accIds) : sql`true`,
        query.ownerId ? eq(s.budgetLines.ownerId, query.ownerId) : sql`true`, query.projectId ? eq(s.budgetLines.projectId, query.projectId) : sql`true`,
        query.campaignId ? eq(s.budgetLines.campaignId, query.campaignId) : sql`true`, query.supplierId ? eq(s.budgetLines.supplierId, query.supplierId) : sql`true`,
        // Play ABM: só os lançamentos com alocação aprovada para a play (recorte do orçamento, nunca soma adicional)
        query.quarterPlayId ? sql`${s.budgetLines.id} in (select a.line_id from abm_qplay_allocations a where a.tenant_id = ${auth.tenantId} and a.quarter_play_id = ${query.quarterPlayId} and a.status = 'aprovada')` : sql`true`,
        query.approval ? eq(s.budgetLines.approvalState, query.approval) : sql`true`, query.execution ? eq(s.budgetLines.executionState, query.execution) : sql`true`,
        query.q ? sql`(${s.budgetLines.what} ilike ${`%${query.q}%`} or ${s.budgetLines.code} ilike ${`%${query.q}%`})` : sql`true`,
      )).orderBy(asc(s.budgetLines.month), asc(s.budgetLines.code)) : [];
      let rows = await figuresFor(app.db, auth.tenantId, lines, today);
      if (query.financial) rows = rows.filter((r) => r.financial === query.financial);
      // gastos sem lançamento e Budget Guardião do período
      const unlinked = ccIds.length && !query.ownerId && !query.projectId && !query.campaignId && !query.quarterPlayId && !query.supplierId && !query.approval && !query.execution && !query.financial && !query.q
        ? await app.db.select({ cc: s.budgetExpenses.costCenterId, month: sql<string>`to_char(${s.budgetExpenses.occurredOn}, 'YYYY-MM')`, amount: s.budgetExpenses.amountCents }).from(s.budgetExpenses)
          .where(and(eq(s.budgetExpenses.tenantId, auth.tenantId), inArray(s.budgetExpenses.costCenterId, ccIds), isNull(s.budgetExpenses.lineId), eq(s.budgetExpenses.status, 'valido'), accIds ? inArray(s.budgetExpenses.accountId, accIds) : sql`true`, sql`to_char(${s.budgetExpenses.occurredOn}, 'YYYY-MM') between ${from} and ${to}`))
        : [];
      const adj = ccIds.length ? await app.db.select().from(s.budgetAdjustments).where(and(eq(s.budgetAdjustments.tenantId, auth.tenantId), inArray(s.budgetAdjustments.costCenterId, ccIds), sql`${s.budgetAdjustments.month} between ${from} and ${to}`)) : [];
      const policy = await policyOf(app.db, auth.tenantId);
      const guardianApproved = adj.filter((a) => a.kind === 'guardiao' && (a.status === 'aprovado' || a.status === 'registrado')).reduce((t, a) => t + a.deltaCents, 0);
      const excessApproved = adj.filter((a) => a.kind === 'excedente' && a.status === 'aprovado').reduce((t, a) => t + a.deltaCents, 0);
      const guardianPending = adj.filter((a) => (a.kind === 'guardiao' || a.kind === 'excedente') && a.status === 'pendente').reduce((t, a) => t + a.deltaCents, 0);
      const globalVisible = isBudgetDirector(auth) && !query.costCenterId;
      const globalIncluded = globalVisible && ['global', 'hibrida'].includes(policy.reserveMode);
      const localIncluded = ['centro', 'hibrida'].includes(policy.reserveMode);
      const reserve = !globalIncluded && !localIncluded ? null : (globalIncluded ? policy.globalReserveCents ?? 0 : 0) + (localIncluded ? ccs.filter((c) => ccIds.includes(c.id)).reduce((t, c) => t + (c.guardianReserveCents ?? 0), 0) : 0);
      const used = adj.filter((a) => a.kind === 'excedente' && a.status === 'aprovado' && ((globalIncluded && a.fromReserve === 'global') || (localIncluded && a.fromReserve === 'centro'))).reduce((t, a) => t + a.deltaCents, 0);
      const unlinkedCents = unlinked.reduce((t, e) => t + e.amount, 0);
      const kpis = consolidateBudget(rows.map((r) => ({ f: r.f, executionState: r.l.executionState as ExecutionState, sent: !['rascunho', 'planejado'].includes(r.l.approvalState) })), { unlinkedRealizedCents: unlinkedCents, guardianApprovedCents: guardianApproved, guardianPendingCents: guardianPending, guardianReserveCents: reserve, guardianUsedCents: used });
      // evolução mensal (custos pela competência; pago pela data do pagamento)
      const months: string[] = [];
      for (let y = Number(from.slice(0, 4)), m = Number(from.slice(5)); `${y}-${String(m).padStart(2, '0')}` <= to; m === 12 ? (y++, m = 1) : m++) months.push(`${y}-${String(m).padStart(2, '0')}`);
      const series = months.map((m) => {
        const rs = rows.filter((r) => r.l.month === m);
        const sum = (k: 'original' | 'approved' | 'committed' | 'realized') => rs.reduce((t, r) => t + r.f[k], 0);
        const paid = rows.reduce((t, r) => t + r.payments.filter((p) => p.paidOn.slice(0, 7) === m).reduce((a, p) => a + (p.kind === 'estorno' ? -p.amountCents : p.amountCents), 0), 0);
        const adjM = adj.filter((a) => a.month === m && a.kind === 'guardiao' && (a.status === 'aprovado' || a.status === 'registrado')).reduce((t, a) => t + a.deltaCents, 0);
        const unl = unlinked.filter((e) => e.month === m).reduce((t, e) => t + e.amount, 0);
        return { month: m, original: sum('original'), revised: sum('approved') + adjM, approved: sum('approved'), committed: sum('committed'), realized: sum('realized') + unl, paid, projection: rs.reduce((t, r) => t + (r.l.executionState === 'encerrado' ? r.f.consumption : Math.max(r.f.approved, r.f.consumption)), 0) + unl };
      });
      // centros: autorizado, consumo e alerta pela política (limites próprios do centro valem sobre os da empresa)
      const byCc = groupBy(rows, (r) => r.l.costCenterId);
      const shown = ccs.filter((cc) => ccIds.includes(cc.id));
      const teams = [...new Set(shown.map((cc) => cc.teamId).filter((id): id is string => !!id))];
      const until = Number(to.slice(5)) === 12 ? `${query.year + 1}-01-01` : `${query.year}-${String(Number(to.slice(5))+1).padStart(2,'0')}-01`;
      const sales = teams.length ? await app.db.select({ teamId: s.opportunities.teamId, count: sql<number>`count(*)::int`, value: sql<number>`coalesce(sum(${s.opportunities.valueCents}),0)::bigint` }).from(s.opportunities).where(and(eq(s.opportunities.tenantId, auth.tenantId), isNull(s.opportunities.deletedAt), eq(s.opportunities.stage, 'ganha'), inArray(s.opportunities.teamId, teams), sql`${s.opportunities.wonAt} >= ${new Date(from+'-01T03:00:00Z')} and ${s.opportunities.wonAt} < ${new Date(until+'T03:00:00Z')}`)).groupBy(s.opportunities.teamId) : [];
      const peopleOf = (cc: typeof shown[number]) => cc.directBudgetMembers;
      const marketing = shown.filter((cc) => cc.code === 'MKT').flatMap(peopleOf), cs = shown.filter((cc) => cc.code === 'CS').flatMap(peopleOf);
      const abm = marketing.length ? await app.db.select({ ownerId: s.abmAccounts.ownerId, n: sql<number>`count(*)::int` }).from(s.abmAccounts).where(and(eq(s.abmAccounts.tenantId, auth.tenantId), inArray(s.abmAccounts.ownerId, marketing), inArray(s.abmAccounts.status, ['ativa','em_acompanhamento']))).groupBy(s.abmAccounts.ownerId) : [];
      const carteira = cs.length ? await app.db.select({ csmId: s.csAccounts.csmId, n: sql<number>`count(*)::int` }).from(s.csAccounts).where(and(eq(s.csAccounts.tenantId, auth.tenantId), inArray(s.csAccounts.csmId, cs))).groupBy(s.csAccounts.csmId) : [];

      const centers = ccs.filter((c) => ccIds.includes(c.id)).map((c) => {
        const rs = byCc.get(c.id) ?? [];
        const authorized = rs.reduce((t, r) => t + r.f.approved, 0) + adj.filter((a) => a.costCenterId === c.id && a.kind === 'guardiao' && (a.status === 'aprovado' || a.status === 'registrado')).reduce((t, a) => t + a.deltaCents, 0);
        const consumed = rs.reduce((t, r) => t + r.f.consumption, 0) + unlinked.filter((e) => e.cc === c.id).reduce((t, e) => t + e.amount, 0);
        const a = ccAccess(auth, c);
        const reserved = rs.reduce((t, r) => t + r.f.reserved, 0);
        const sale = sales.find((v) => v.teamId === c.teamId);
        const result = c.teamId ? { label: 'Contratos ganhos do time no período', count: Number(sale?.count ?? 0), valueCents: Number(sale?.value ?? 0) } : c.code === 'MKT' ? { label: 'Contas ABM ativas sob os responsáveis (posição atual)', count: abm.filter((x) => peopleOf(c).includes(x.ownerId)).reduce((n,x)=>n+x.n,0), valueCents: null } : c.code === 'CS' ? { label: 'Contas sob os CSMs do centro (posição atual)', count: carteira.filter((x) => x.csmId && peopleOf(c).includes(x.csmId)).reduce((n,x)=>n+x.n,0), valueCents: null } : null;
        const projection = rs.reduce((t, r) => t + (r.l.executionState === 'encerrado' ? r.f.consumption : Math.max(r.f.approved, r.f.consumption)), 0) + unlinked.filter((e) => e.cc === c.id).reduce((t, e) => t + e.amount, 0);
        return { id: c.id, code: c.code, name: c.name, kind: c.kind, parentId: c.parentId, authorized, consumed, reserved, result, available: authorized - consumed - reserved, projection, alert: costCenterAlert(authorized, consumed, { alertPct: c.alertPct ?? policy.alertPct, blockPct: c.blockPct ?? policy.blockPct }), canPlan: a.plan, canExecute: a.execute };
      });
      const users = await app.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(eq(s.users.tenantId, auth.tenantId)).orderBy(s.users.name);
      const suppliers = await app.db.select({ id: s.suppliers.id, name: s.suppliers.name }).from(s.suppliers).where(eq(s.suppliers.tenantId, auth.tenantId)).orderBy(s.suppliers.name);
      const projects = await app.db.select({ id: s.projects.id, name: s.projects.name }).from(s.projects).where(eq(s.projects.tenantId, auth.tenantId)).orderBy(s.projects.name);
      const campaigns = await app.db.select({ id: s.campaigns.id, name: s.campaigns.name }).from(s.campaigns).where(eq(s.campaigns.tenantId, auth.tenantId)).orderBy(s.campaigns.name);
      // plays ABM com alocação aprovada no orçamento (para o filtro "Play ABM")
      const plays = await app.db.selectDistinct({ id: s.abmQuarterPlays.id, name: s.abmQuarterPlays.title }).from(s.abmQuarterPlays).innerJoin(s.abmQplayAllocations, eq(s.abmQplayAllocations.quarterPlayId, s.abmQuarterPlays.id))
        .where(and(eq(s.abmQuarterPlays.tenantId, auth.tenantId), eq(s.abmQplayAllocations.status, 'aprovada'))).orderBy(s.abmQuarterPlays.title);
      const nameOf = new Map(users.map((u) => [u.id, u.name]));
      // Metadados somente dos lançamentos já autorizados pelo escopo. Não carregar os arquivos.
      const rowIds = rows.map((r) => r.l.id);
      const docs = rowIds.length ? await app.db.select({ lineId: s.budgetDocuments.lineId, kind: s.budgetDocuments.kind }).from(s.budgetDocuments).where(and(eq(s.budgetDocuments.tenantId, auth.tenantId), inArray(s.budgetDocuments.lineId, rowIds), isNull(s.budgetDocuments.deletedAt))) : [];
      const docsByLine = groupBy(docs, (doc) => doc.lineId);
      const evidence = await evidencePolicy(app.db, auth.tenantId);
      return {
        period: { from, to }, kpis, series, centers, policy: { alertPct: policy.alertPct, blockPct: policy.blockPct, reserveMode: policy.reserveMode },
        rows: rows.map((r) => ({
          id: r.l.id, code: r.l.code, what: r.l.what, costCenterId: r.l.costCenterId, accountId: r.l.accountId, month: r.l.month, ownerId: r.l.ownerId, owner: r.l.ownerId ? nameOf.get(r.l.ownerId) ?? null : null,
          qty: milliToQty(r.l.qtyMilli), unit: r.l.unit, unitCents: r.l.unitCents, rowVersion: r.l.rowVersion, approvalState: r.l.approvalState, approvalStage: r.l.approvalStage, executionState: r.l.executionState, financial: r.financial,
          priority: r.l.priority, expenseType: r.l.expenseType, hasJustification: !!r.l.justification?.trim(), recurrenceGroupId: r.l.recurrenceGroupId, projectId: r.l.projectId, campaignId: r.l.campaignId, supplierId: r.l.supplierId, openQuestions: r.openQuestions, limitCents: r.l.limitCents, targetUnitCents: r.l.targetUnitCents,
          ...r.f, documentKinds: (docsByLine.get(r.l.id) ?? []).map((doc) => doc.kind), requiredDocuments: requiredKinds(evidence, r.l.expenseType), canDecide: decidableNow(auth, r.l) && canDecide(auth, r.l), proposal: r.l.approvalState === 'planejado',
        })),
        accounts: accounts.map((a) => ({ id: a.id, parentId: a.parentId, code: a.code, name: a.name, leaf: a.leaf, level: a.level, nature: a.nature, active: a.active })),
        options: { costCenters: ccs.map((c) => ({ id: c.id, code: c.code, name: c.name })), users, suppliers, projects, campaigns, plays },
        can: { decide: decidesStages(auth).length > 0, finance: isFinance(auth), admin: isBudgetAdmin(auth), director: isBudgetDirector(auth) },
      };
    },
  }),

  // ------------------------------------------------------------------ painel do lançamento
  defineRoute({
    method: 'GET', url: '/budget/lines/:id', summary: 'Lançamento completo: planejamento, aprovação (perguntas e decisões), execução, financeiro (títulos, parcelas e pagamentos), auditoria e resultado', ...M, params: IdParams,
    handler: async ({ app, auth, params }) => {
      const { l, c, access } = await loadLine(app.db, auth, params.id);
      const today = todayIn(auth.timezone ?? 'America/Sao_Paulo');
      const [r] = await figuresFor(app.db, auth.tenantId, [l], today);
      const [questions, events, docs, expenses, adjustments] = await Promise.all([
        app.db.select().from(s.budgetQuestions).where(eq(s.budgetQuestions.lineId, l.id)).orderBy(asc(s.budgetQuestions.createdAt)),
        app.db.select({ id: s.budgetEvents.id, action: s.budgetEvents.action, summary: s.budgetEvents.summary, data: s.budgetEvents.data, at: s.budgetEvents.createdAt, actor: s.users.name }).from(s.budgetEvents).leftJoin(s.users, eq(s.users.id, s.budgetEvents.actorId)).where(and(eq(s.budgetEvents.entity, 'item'), eq(s.budgetEvents.entityId, l.id))).orderBy(desc(s.budgetEvents.createdAt)),
        app.db.select({ id: s.budgetDocuments.id, kind: s.budgetDocuments.kind, name: s.budgetDocuments.name, size: s.budgetDocuments.size, at: s.budgetDocuments.createdAt, status: s.budgetDocuments.status, version: s.budgetDocuments.version, note: s.budgetDocuments.decisionNote }).from(s.budgetDocuments).where(and(eq(s.budgetDocuments.lineId, l.id), isNull(s.budgetDocuments.deletedAt), ne(s.budgetDocuments.status, 'substituida'))),
        app.db.select({ id: s.budgetExpenses.id, occurredOn: s.budgetExpenses.occurredOn, description: s.budgetExpenses.description, amountCents: s.budgetExpenses.amountCents, status: s.budgetExpenses.status, docName: s.budgetExpenses.docName }).from(s.budgetExpenses).where(eq(s.budgetExpenses.lineId, l.id)).orderBy(desc(s.budgetExpenses.occurredOn)),
        app.db.select().from(s.budgetAdjustments).where(and(eq(s.budgetAdjustments.lineId, l.id))).orderBy(desc(s.budgetAdjustments.createdAt)),
      ]);
      const users = await app.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(eq(s.users.tenantId, auth.tenantId));
      const nm = (id: string | null) => (id ? users.find((u) => u.id === id)?.name ?? null : null);
      const pays = r!.payments;
      const payables = (await app.db.select().from(s.budgetPayables).where(eq(s.budgetPayables.lineId, l.id)).orderBy(asc(s.budgetPayables.dueOn), asc(s.budgetPayables.installment))).map((p) => {
        const sit = payableSituation({ id: p.id, amountCents: p.amountCents, dueOn: p.dueOn, status: p.status as 'aberto' }, pays, today);
        return { ...p, ...sit };
      });
      const paymentRows = await app.db.select().from(s.budgetPayments).where(eq(s.budgetPayments.lineId, l.id)).orderBy(asc(s.budgetPayments.createdAt));
      const editable = access.plan && EDITABLE_STATES.includes(l.approvalState as ApprovalState);
      return {
        line: { ...l, qty: milliToQty(l.qtyMilli), approvedQty: l.approvedQtyMilli ? milliToQty(l.approvedQtyMilli) : null, contractedQty: l.contractedQtyMilli ? milliToQty(l.contractedQtyMilli) : null, deliveredQty: l.deliveredQtyMilli ? milliToQty(l.deliveredQtyMilli) : null, owner: nm(l.ownerId), createdByName: nm(l.createdBy), decidedByName: nm(l.decidedBy) },
        costCenter: { id: c.id, code: c.code, name: c.name },
        figures: r!.f, financial: r!.financial, ceilingCents: isApproved(l.approvalState as ApprovalState) ? ceilingOf(l) : null,
        questions: questions.map((q) => ({ ...q, askedByName: nm(q.askedBy), toUserName: nm(q.toUserId), answeredByName: nm(q.answeredBy) })),
        events, documents: docs, expenses, adjustments: adjustments.map((a) => ({ ...a, requestedByName: nm(a.requestedBy), decidedByName: nm(a.decidedBy) })),
        payables: payables.map((p) => ({ ...p, payments: paymentRows.filter((x) => x.payableId === p.id).map((x) => ({ ...x, createdByName: nm(x.createdBy), reversed: paymentRows.some((y) => y.reversesId === x.id) })) })),
        can: {
          edit: editable, submit: editable, decide: decidableNow(auth, l) && canDecide(auth, l), ask: decidesStages(auth).length > 0 && l.approvalState !== 'rascunho',
          answer: access.plan || l.ownerId === auth.userId || l.createdBy === auth.userId, execute: access.execute && isApproved(l.approvalState as ApprovalState) && l.executionState !== 'encerrado',
          finance: isFinance(auth), guardian: access.plan && isApproved(l.approvalState as ApprovalState), decideGuardian: isBudgetDirector(auth) && decidesStages(auth).includes('diretoria'),
          cancel: access.plan && !isBudgetRestricted(auth) && isApproved(l.approvalState as ApprovalState),
        },
      };
    },
  }),

  // ------------------------------------------------------------------ planejamento
  defineRoute({
    method: 'POST', url: '/budget/central/lines', summary: 'Cria lançamento (unitário, por quantidade ou recorrente por N meses) no centro de custo, com código único', ...M,
    body: PlanningBody.extend({ costCenterId: uuid, recurrenceMonths: z.number().int().min(1).max(24).default(1), months: z.array(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)).max(24).optional() }),
    handler: async ({ app, auth, body, req, reply }) => {
      const created = await createLines(app.db, auth, body);
      await audit(app.db, req, { action: 'budget.line.create', entityType: 'budget_line', entityId: created[0]!.id, metadata: { count: created.length } });
      reply.code(201);
      return { items: created.map((l) => ({ id: l.id, code: l.code, month: l.month, amountCents: l.amountCents })) };
    },
  }),
  defineRoute({
    method: 'PATCH', url: '/budget/lines/:id', summary: 'Altera o planejamento do lançamento (rascunho, planejado, em revisão ou rejeitado), com controle de versão e auditoria campo a campo', ...M, params: IdParams,
    body: PlanningBody.partial().extend({ rowVersion: z.number().int(), reason: z.string().trim().max(1000).nullable().optional() }),
    handler: async ({ app, auth, params, body }) => {
      return app.db.transaction(async (tx) => {
        const { l, access } = await loadLine(tx, auth, params.id, true);
        if (!access.plan) throw forbidden('Só o Dono do orçamento deste centro de custo muda o planejamento.');
        await assertOpenPeriod(tx, auth.tenantId, l.month);
        if (body.month) await assertOpenPeriod(tx, auth.tenantId, body.month);
        if (!EDITABLE_STATES.includes(l.approvalState as ApprovalState)) throw unprocessable(`Lançamento ${APPROVAL_STATE_LABELS[l.approvalState as ApprovalState].toLowerCase()} não muda o planejamento. Depois de aprovado, valor adicional vai pelo Budget Guardião.`);
        if (body.rowVersion !== l.rowVersion) throw conflict(l.rowVersion);
        if (body.month && quarterOfMonth(body.month) !== quarterOfMonth(l.month) || body.month && body.month.slice(0, 4) !== l.month.slice(0, 4)) throw unprocessable('A competência precisa ser do mesmo trimestre.');
        const qtyM = (body.qty as unknown as number | undefined) ?? l.qtyMilli, unit = body.unitCents ?? l.unitCents ?? l.amountCents;
        const amount = totalCents(qtyM, unit);
        const next = { what: body.what, how: body.how, justification: body.justification, objective: body.objective, accountId: body.accountId, ownerId: body.ownerId, projectId: body.projectId, campaignId: body.campaignId, supplierId: body.supplierId, qtyMilli: qtyM, unit: body.unit, unitCents: unit, amountCents: amount, month: body.month, plannedOn: body.plannedOn, priority: body.priority, expenseType: body.expenseType };
        const changes = diff(l as unknown as Record<string, unknown>, next);
        if (!changes.length) return l;
        const [n] = await tx.update(s.budgetLines).set({ ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined)), approvalState: l.approvalState === 'rejeitado' ? 'planejado' : l.approvalState, status: 'rascunho', updatedAt: new Date(), rowVersion: l.rowVersion + 1 }).where(eq(s.budgetLines.id, l.id)).returning();
        await logLine(tx, auth, l, 'alterado', `planejamento alterado (${changes.map((c) => c.field).join(', ')}).`, { changes, reason: body.reason ?? null });
        return n;
      });
    },
  }),
  defineRoute({
    method: 'POST', url: '/budget/lines/:id/submit', summary: 'Envia o lançamento para aprovação (da liderança à Gerência; da Gerência à Diretoria)', ...M, params: IdParams,
    body: z.object({ note: z.string().trim().max(1000).nullable().optional() }).default({}),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const { l, access } = await loadLine(tx, auth, params.id, true);
      if (!access.plan) throw forbidden('Só o Dono do orçamento envia para aprovação.');
      if (!EDITABLE_STATES.includes(l.approvalState as ApprovalState)) throw unprocessable('Este lançamento já foi enviado.');
      if (!l.justification?.trim()) throw unprocessable('Escreva a justificativa antes de enviar.', [{ path: 'justification', message: 'Obrigatória' }]);
      const stage = stageOf(auth);
      await tx.update(s.budgetLines).set({ approvalState: 'enviado', status: 'em_aprovacao', approvalStage: stage, updatedAt: new Date(), rowVersion: l.rowVersion + 1 }).where(eq(s.budgetLines.id, l.id));
      await syncPlan(tx, l.planId);
      await logLine(tx, auth, l, 'enviado', `enviado à ${stage === 'gerencia' ? 'Gerência' : 'Diretoria'} (${brl(l.amountCents)})${body.note ? `: ${body.note}` : ''}.`, { requested: l.amountCents });
      await notifyBudget(tx, auth.tenantId, await deciders(tx, auth.tenantId, stage, [l.costCenterId]), { event: 'aprovacao_pedida', title: `Nova solicitação de orçamento: ${l.code} ${l.what} (${brl(l.amountCents)})`, link: '/orcamento?t=central', key: `pedido:${l.id}:${l.rowVersion}`, actorId: auth.userId });
      return { ok: true, stage };
    }),
  }),

  defineRoute({
    method: 'POST', url: '/budget/central/submit-year', summary: 'Envia para aprovação, de uma vez, todo o planejado do ano do setor que ainda não foi enviado (os sem justificativa ficam e voltam na resposta)', ...M,
    body: z.object({ costCenterId: uuid, year: z.number().int().min(2020).max(2100), note: z.string().trim().max(1000).nullable().optional() }),
    handler: async ({ app, auth, body }) => app.db.transaction(async (tx) => {
      const cc = await loadCostCenter(tx, auth, body.costCenterId, 'planejar');
      const lines = await tx.select().from(s.budgetLines).where(and(eq(s.budgetLines.costCenterId, cc.id), isNull(s.budgetLines.deletedAt), inArray(s.budgetLines.approvalState, EDITABLE_STATES as unknown as string[]), sql`${s.budgetLines.month} like ${`${body.year}-%`}`)).for('update');
      const ready = lines.filter((l) => l.justification?.trim());
      const missing = lines.filter((l) => !l.justification?.trim());
      if (!ready.length) throw unprocessable(missing.length ? `Escreva a justificativa dos ${missing.length} lançamento(s) antes de enviar.` : 'Não há nada novo para enviar neste ano.');
      const stage = stageOf(auth);
      for (const l of ready) {
        await tx.update(s.budgetLines).set({ approvalState: 'enviado', status: 'em_aprovacao', approvalStage: stage, updatedAt: new Date(), rowVersion: l.rowVersion + 1 }).where(eq(s.budgetLines.id, l.id));
        await logLine(tx, auth, l, 'enviado', `enviado à ${stage === 'gerencia' ? 'Gerência' : 'Diretoria'} no planejamento do ano (${brl(l.amountCents)})${body.note ? `: ${body.note}` : ''}.`, { requested: l.amountCents });
      }
      for (const planId of new Set(ready.map((l) => l.planId))) await syncPlan(tx, planId);
      const total = ready.reduce((a, l) => a + l.amountCents, 0);
      await notifyBudget(tx, auth.tenantId, await deciders(tx, auth.tenantId, stage, [cc.id]), { event: 'aprovacao_pedida', title: `Planejamento ${body.year} de ${cc.name} para aprovar: ${ready.length} lançamento(s), ${brl(total)}`, link: '/orcamento?t=central', key: `ano:${cc.id}:${body.year}:${Date.now()}`, actorId: auth.userId });
      return { sent: ready.length, totalCents: total, stage, missing: missing.map((l) => ({ id: l.id, code: l.code, what: l.what, month: l.month })) };
    }),
  }),

  // ------------------------------------------------------------------ questionamentos
  defineRoute({
    method: 'POST', url: '/budget/questions', summary: 'Questiona um lançamento (valor unitário, quantidade, necessidade, documentos) ou o centro de custo inteiro; obrigatório trava a aprovação até ser respondido', ...M,
    body: z.object({ lineId: uuid.nullable().optional(), costCenterId: uuid.nullable().optional(), kind: z.enum(QUESTION_KINDS), message: z.string().trim().min(5).max(2000), blocking: z.boolean().default(true), toUserId: uuid.nullable().optional() }),
    handler: async ({ app, auth, body, reply }) => {
      if (!decidesStages(auth).length) throw forbidden('Quem questiona é quem aprova (Gerência ou Diretoria).');
      const r = await app.db.transaction(async (tx) => {
        if (body.lineId) {
          const { l } = await loadLine(tx, auth, body.lineId, true);
          if (l.approvalState === 'rascunho' || l.approvalState === 'planejado') throw unprocessable('O lançamento ainda não foi enviado para aprovação.');
          const [q] = await tx.insert(s.budgetQuestions).values({ tenantId: auth.tenantId, costCenterId: l.costCenterId, lineId: l.id, kind: body.kind, message: body.message, blocking: body.blocking, askedBy: auth.userId, toUserId: body.toUserId ?? l.ownerId ?? l.createdBy }).returning();
          if (DECIDABLE_STATES.includes(l.approvalState as ApprovalState) && body.blocking) await tx.update(s.budgetLines).set({ approvalState: 'questionado', updatedAt: new Date(), rowVersion: l.rowVersion + 1 }).where(eq(s.budgetLines.id, l.id));
          await logLine(tx, auth, l, 'questionado', `questionamento (${QUESTION_KIND_LABELS[body.kind]}): ${body.message}`, { questionId: q!.id, kind: body.kind });
          await notifyBudget(tx, auth.tenantId, [q!.toUserId], { event: 'questionado', title: `Questionamento no orçamento: ${l.code} ${l.what}`, body: body.message, link: '/orcamento?t=central', key: `pergunta:${q!.id}`, actorId: auth.userId });
          return q!;
        }
        if (!body.costCenterId) throw unprocessable('Informe o lançamento ou o centro de custo.');
        const cc = await loadCostCenter(tx, auth, body.costCenterId);
        const [q] = await tx.insert(s.budgetQuestions).values({ tenantId: auth.tenantId, costCenterId: cc.id, lineId: null, kind: body.kind, message: body.message, blocking: false, askedBy: auth.userId, toUserId: body.toUserId ?? cc.ownerIds[0] ?? cc.leaderId }).returning();
        await logBudget(tx, auth, cc.id, 'centro', cc.id, 'questionado', `${cc.code}: questionamento consolidado (${QUESTION_KIND_LABELS[body.kind]}): ${body.message}`);
        return q!;
      });
      reply.code(201);
      return r;
    },
  }),
  defineRoute({
    method: 'POST', url: '/budget/questions/:id/answer', summary: 'O responsável responde o questionamento; sem outro obrigatório aberto, o lançamento volta para análise', ...M, params: IdParams,
    body: z.object({ answer: z.string().trim().min(3).max(4000) }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const [q] = await tx.select().from(s.budgetQuestions).where(and(eq(s.budgetQuestions.id, params.id), eq(s.budgetQuestions.tenantId, auth.tenantId))).for('update').limit(1);
      if (!q) throw notFound();
      if (q.status !== 'aberto') throw unprocessable('Este questionamento já foi respondido.');
      if (q.lineId) {
        const { l, access } = await loadLine(tx, auth, q.lineId, true);
        if (!(access.plan || l.ownerId === auth.userId || l.createdBy === auth.userId || q.toUserId === auth.userId)) throw forbidden('Quem responde é o responsável pelo lançamento.');
        await tx.update(s.budgetQuestions).set({ status: 'respondido', answer: body.answer, answeredBy: auth.userId, answeredAt: new Date() }).where(eq(s.budgetQuestions.id, q.id));
        const [{ open }] = await tx.select({ open: sql<number>`count(*)::int` }).from(s.budgetQuestions).where(and(eq(s.budgetQuestions.lineId, l.id), eq(s.budgetQuestions.status, 'aberto'), eq(s.budgetQuestions.blocking, true))) as [{ open: number }];
        if (!open && l.approvalState === 'questionado') await tx.update(s.budgetLines).set({ approvalState: 'em_analise', updatedAt: new Date(), rowVersion: l.rowVersion + 1 }).where(eq(s.budgetLines.id, l.id));
        await logLine(tx, auth, l, 'respondido', `resposta ao questionamento: ${body.answer}`, { questionId: q.id });
        await notifyBudget(tx, auth.tenantId, [q.askedBy], { event: 'respondido', title: `Resposta recebida: ${l.code} ${l.what}`, body: body.answer, link: '/orcamento?t=central', key: `resposta:${q.id}`, actorId: auth.userId });
      } else {
        const cc = await loadCostCenter(tx, auth, q.costCenterId);
        if (!(roleInCenter(auth, cc) === 'dono' || q.toUserId === auth.userId || isBudgetAdmin(auth))) throw forbidden('Quem responde é o Dono do orçamento do centro.');
        await tx.update(s.budgetQuestions).set({ status: 'respondido', answer: body.answer, answeredBy: auth.userId, answeredAt: new Date() }).where(eq(s.budgetQuestions.id, q.id));
        await logBudget(tx, auth, cc.id, 'centro', cc.id, 'respondido', `${cc.code}: resposta ao questionamento consolidado: ${body.answer}`);
      }
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/budget/questions/:id/resolve', summary: 'Quem questionou dá o questionamento por resolvido', ...M, params: IdParams,
    handler: async ({ app, auth, params }) => {
      const [q] = await app.db.select().from(s.budgetQuestions).where(and(eq(s.budgetQuestions.id, params.id), eq(s.budgetQuestions.tenantId, auth.tenantId))).limit(1);
      if (!q) throw notFound();
      if (!decidesStages(auth).length) throw forbidden('Quem resolve é quem aprova.');
      await loadCostCenter(app.db, auth, q.costCenterId);
      if (q.status === 'aberto' && q.blocking) throw unprocessable('Aguarde a resposta do responsável antes de resolver.');
      await app.db.update(s.budgetQuestions).set({ status: 'resolvido', resolvedBy: auth.userId, resolvedAt: new Date() }).where(eq(s.budgetQuestions.id, q.id));
      return { ok: true };
    },
  }),

  // ------------------------------------------------------------------ decisões (um item ou em lote; cada item com a sua decisão)
  defineRoute({
    method: 'POST', url: '/budget/decisions', summary: 'Decide lançamentos: aprovar integral, parcial ou com condições (valor-alvo e valor-limite), rejeitar ou pedir revisão. Em lote, cada item tem decisão própria e os com questionamento aberto ficam de fora', ...M,
    body: z.object({
      items: z.array(z.object({
        lineId: uuid, decision: z.enum(BUDGET_DECISIONS), approvedQty: qty.nullable().optional(), approvedCents: cents.nullable().optional(), targetUnitCents: cents.nullable().optional(), limitCents: cents.nullable().optional(),
        conditions: z.string().trim().max(2000).nullable().optional(), note: z.string().trim().max(2000).nullable().optional(),
      })).min(1).max(200),
    }),
    handler: async ({ app, auth, body, req }) => {
      if (!decidesStages(auth).length) throw forbidden('Quem aprova o orçamento é a Diretoria e a Gerência (cargo Liderança).');
      const decided: { lineId: string; code: string | null; state: string }[] = [], blocked: { lineId: string; code: string | null; reason: string }[] = [];
      for (const it of body.items) {
        const r = await app.db.transaction(async (tx) => {
          const { l } = await loadLine(tx, auth, it.lineId, true);
          if (!decidableNow(auth, l)) return { blocked: 'Não está aguardando decisão.' };
          if (!canDecide(auth, l)) return { blocked: l.createdBy === auth.userId || l.ownerId === auth.userId ? 'Quem pediu não decide o próprio lançamento.' : 'Está na alçada de outra pessoa.' };
          const [{ open }] = await tx.select({ open: sql<number>`count(*)::int` }).from(s.budgetQuestions).where(and(eq(s.budgetQuestions.lineId, l.id), eq(s.budgetQuestions.status, 'aberto'), eq(s.budgetQuestions.blocking, true))) as [{ open: number }];
          if (open && it.decision !== 'rejeitar' && it.decision !== 'revisao') return { blocked: 'Há questionamento obrigatório sem resposta.' };
          const forward = l.approvalStage === 'gerencia' && !isBudgetDirector(auth) && (it.decision === 'aprovar' || it.decision === 'aprovar_parcial' || it.decision === 'aprovar_condicoes');
          if (forward) {
            await tx.update(s.budgetLines).set({ approvalState: 'em_analise', approvalStage: 'diretoria', decisionNote: it.note ?? null, updatedAt: new Date(), rowVersion: l.rowVersion + 1 }).where(eq(s.budgetLines.id, l.id));
            await notifyBudget(tx, auth.tenantId, await deciders(tx, auth.tenantId, 'diretoria'), { event: 'aprovacao_pedida', title: `Orçamento recomendado pela Gerência: ${l.code} ${l.what}`, link: '/orcamento?t=central', key: `pedido:${l.id}:${l.rowVersion}`, actorId: auth.userId });
            await logLine(tx, auth, l, 'aprovado_gerencia', `Gerência recomendou aprovar e enviou à Diretoria${it.note ? `: ${it.note}` : ''}.`, { decision: it.decision, recommendation: { approvedCents: it.approvedCents ?? null, limitCents: it.limitCents ?? null, targetUnitCents: it.targetUnitCents ?? null, conditions: it.conditions ?? null } });
            return { state: 'em_analise' };
          }
          const out = decisionOutcome({ decision: it.decision, requestedCents: l.amountCents, requestedQtyMilli: l.qtyMilli, approvedQtyMilli: (it.approvedQty as unknown as number | null) ?? null, approvedCents: it.approvedCents ?? null, targetUnitCents: it.targetUnitCents ?? null, limitCents: it.limitCents ?? null, conditions: it.conditions ?? null, note: it.note ?? null });
          if (!out.ok) return { blocked: out.errors.map((e) => e.message).join('; ') };
          await tx.update(s.budgetLines).set({
            approvalState: out.state, status: coarseStatus(out.state), approvalStage: null, approvedCents: out.approvedCents, approvedQtyMilli: out.approvedQtyMilli, limitCents: out.limitCents, targetUnitCents: out.targetUnitCents,
            firstApprovedCents: out.approvedCents !== null ? sql`coalesce(${s.budgetLines.firstApprovedCents}, ${out.approvedCents})` : s.budgetLines.firstApprovedCents,
            conditions: it.conditions ?? null, decisionNote: it.note ?? null, decidedBy: auth.userId, decidedAt: new Date(), updatedAt: new Date(), rowVersion: l.rowVersion + 1,
          }).where(eq(s.budgetLines.id, l.id));
          await syncPlan(tx, l.planId);
          const what = out.approvedCents !== null ? `${BUDGET_DECISION_LABELS[it.decision]}: ${brl(out.approvedCents)} de ${brl(l.amountCents)}${out.limitCents ? `, limite ${brl(out.limitCents)}` : ''}${out.targetUnitCents ? `, alvo ${brl(out.targetUnitCents)}/un.` : ''}` : BUDGET_DECISION_LABELS[it.decision];
          await notifyBudget(tx, auth.tenantId, [l.ownerId, l.createdBy], { event: out.state === 'rejeitado' ? 'reprovado' : out.state === 'em_revisao' ? 'revisao' : 'aprovado', title: `${out.state === 'rejeitado' ? 'Orçamento rejeitado' : out.state === 'em_revisao' ? 'Revisão pedida' : 'Orçamento aprovado'}: ${l.code} ${l.what}`, link: '/orcamento?t=central', key: `decisao:${l.id}:${l.rowVersion}`, actorId: auth.userId });
          await logLine(tx, auth, l, it.decision, `${what}${it.conditions ? `. Condições: ${it.conditions}` : ''}${it.note ? `. ${it.note}` : ''}.`, { decision: it.decision, before: { state: l.approvalState, approvedCents: l.approvedCents }, after: { state: out.state, approvedCents: out.approvedCents, limitCents: out.limitCents, targetUnitCents: out.targetUnitCents } });
          return { state: out.state };
        });
        const code = (await app.db.select({ code: s.budgetLines.code }).from(s.budgetLines).where(eq(s.budgetLines.id, it.lineId)).limit(1))[0]?.code ?? null;
        if ('blocked' in r) blocked.push({ lineId: it.lineId, code, reason: r.blocked! }); else decided.push({ lineId: it.lineId, code, state: r.state });
      }
      await audit(app.db, req, { action: 'budget.decisions', entityType: 'budget_line', entityId: body.items[0]!.lineId, metadata: { decided: decided.length, blocked: blocked.length } });
      return { decided, blocked };
    },
  }),

  // ------------------------------------------------------------------ execução
  defineRoute({
    method: 'POST', url: '/budget/lines/:id/execution', summary: 'Registra a execução: fornecedor, cotação, valor negociado, pedido de compra, contrato, quantidades e entrega. Comprometer acima do autorizado é bloqueado (peça o Budget Guardião)', ...M, params: IdParams,
    body: z.object({
      rowVersion: z.number().int(), supplierId: uuid.nullable().optional(), quoteCents: cents.nullable().optional(), negotiatedCents: cents.nullable().optional(), contractedCents: cents.nullable().optional(),
      contractedQty: qty.nullable().optional(), contractedOn: day.nullable().optional(), poNumber: z.string().trim().max(60).nullable().optional(), resourceId: uuid.nullable().optional(),
      deliveredQty: qty.nullable().optional(), deliveredOn: day.nullable().optional(), executionState: z.enum(EXECUTION_STATES).optional(), reason: z.string().trim().max(1000).nullable().optional(),
    }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const { l, access } = await loadLine(tx, auth, params.id, true);
      if (!access.execute) throw forbidden('Só o Dono do orçamento ou o Responsável pela execução registram a execução.');
      if (!isApproved(l.approvalState as ApprovalState)) throw unprocessable('Execução só depois da aprovação.');
      if (body.rowVersion !== l.rowVersion) throw conflict(l.rowVersion);
      if (l.executionState === 'encerrado' && body.executionState !== undefined && body.executionState !== 'encerrado') throw unprocessable('Lançamento encerrado; reabrir é com a Gerência.');
      const contracted = body.contractedCents === undefined ? l.contractedCents : body.contractedCents;
      if (contracted) {
        const [{ realized }] = await tx.select({ realized: sql<number>`coalesce(sum(${s.budgetExpenses.amountCents}), 0)::bigint` }).from(s.budgetExpenses).where(and(eq(s.budgetExpenses.lineId, l.id), eq(s.budgetExpenses.status, 'valido'))) as [{ realized: number }];
        const chk = executionCheck(l as { approvedCents: number | null; limitCents: number | null; approvalState: ApprovalState }, Math.max(Number(contracted), Number(realized)));
        if (!chk.ok) throw unprocessable(`${chk.message} Autorizado: ${brl(ceilingOf(l))}; excedente: ${brl(chk.overCents)}.`, [{ path: 'contractedCents', message: 'guardiao' }]);
      }
      const state = body.executionState ?? (contracted && l.executionState === 'nao_iniciada' ? 'comprometido' : l.executionState);
      if (state === 'encerrado' && l.executionState !== 'encerrado') {
        const required = requiredKinds(await evidencePolicy(tx, auth.tenantId), l.expenseType).filter((k) => k !== 'comprovante');
        if (required.length) {
          const uploaded = await tx.select({ kind: s.budgetDocuments.kind }).from(s.budgetDocuments).where(and(eq(s.budgetDocuments.tenantId, auth.tenantId), eq(s.budgetDocuments.lineId, l.id), isNull(s.budgetDocuments.deletedAt), notInArray(s.budgetDocuments.status, ['recusada', 'substituida'])));
          const missing = required.filter((kind) => !uploaded.some((d) => d.kind === kind));
          if (missing.length) throw unprocessable(`Documentação obrigatória para encerramento: ${missing.join(', ')}.`);
        }
      }
      const next = { supplierId: body.supplierId, quoteCents: body.quoteCents, negotiatedCents: body.negotiatedCents, contractedCents: body.contractedCents, contractedQtyMilli: body.contractedQty as unknown as number | null | undefined, contractedOn: body.contractedOn, poNumber: body.poNumber, resourceId: body.resourceId, deliveredQtyMilli: body.deliveredQty as unknown as number | null | undefined, deliveredOn: body.deliveredOn, executionState: state };
      const changes = diff(l as unknown as Record<string, unknown>, next);
      if (!changes.length) return { ok: true };
      await tx.update(s.budgetLines).set({ ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined)), updatedAt: new Date(), rowVersion: l.rowVersion + 1 }).where(eq(s.budgetLines.id, l.id));
      if (body.contractedCents !== undefined) await checkCostCenterLimit(tx, auth.tenantId, l.costCenterId, Number(l.month.slice(0, 4)), auth.userId);
      await logLine(tx, auth, l, state === 'encerrado' && l.executionState !== 'encerrado' ? 'encerrado' : 'execucao', `execução atualizada (${changes.map((c) => c.field).join(', ')}).`, { changes, reason: body.reason ?? null });
      return { ok: true, executionState: state };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/budget/lines/:id/realized', summary: 'Reconhece despesa realizada no lançamento (nota/execução), sem passar do teto autorizado', ...M, params: IdParams, bodyLimit: 8_000_000,
    body: z.object({ occurredOn: day, description: z.string().trim().min(3).max(300), amountCents: cents, invoiceNumber: z.string().trim().max(60).nullable().optional(), doc: Doc.nullable().optional(), noDocReason: NoDoc, idempotencyKey: z.string().trim().min(8).max(80) }),
    handler: async ({ app, auth, params, body, reply }) => {
      const r = await app.db.transaction(async (tx) => {
        const { l, access } = await loadLine(tx, auth, params.id, true);
        if (!access.execute) throw forbidden('Só o Dono do orçamento ou o Responsável pela execução reconhecem a despesa.');
        await assertOpenPeriod(tx, auth.tenantId, body.occurredOn.slice(0, 7));
        const dup = await tx.select({ id: s.budgetEvents.id }).from(s.budgetEvents).where(and(eq(s.budgetEvents.entity, 'item'), eq(s.budgetEvents.entityId, l.id), sql`${s.budgetEvents.data}->>'idempotencyKey' = ${body.idempotencyKey}`)).limit(1);
        if (dup.length) return { duplicate: true };
        const [{ realized }] = await tx.select({ realized: sql<number>`coalesce(sum(${s.budgetExpenses.amountCents}), 0)::bigint` }).from(s.budgetExpenses).where(and(eq(s.budgetExpenses.lineId, l.id), eq(s.budgetExpenses.status, 'valido'))) as [{ realized: number }];
        const chk = executionCheck(l as { approvedCents: number | null; limitCents: number | null; approvalState: ApprovalState }, Math.max(Number(l.contractedCents ?? 0), Number(realized) + body.amountCents));
        if (!chk.ok) throw unprocessable(`${chk.message} Autorizado: ${brl(ceilingOf(l))}; excedente: ${brl(chk.overCents)}.`, [{ path: 'amountCents', message: 'guardiao' }]);
        const doc = body.doc ? readEvidence(body.doc) : null;
        await requireExpenseDoc(tx, auth, !!doc, body.noDocReason);
        const [e] = await tx.insert(s.budgetExpenses).values({ tenantId: auth.tenantId, costCenterId: l.costCenterId, accountId: l.accountId, lineId: l.id, occurredOn: body.occurredOn, description: body.invoiceNumber ? `${body.description} (NF ${body.invoiceNumber})` : body.description, amountCents: body.amountCents, supplierId: l.supplierId, financeCheck: true, docName: doc?.name ?? null, docMime: doc?.mime ?? null, docSize: doc?.size ?? null, docData: doc?.data ?? null, createdBy: auth.userId }).returning({ id: s.budgetExpenses.id });
        await expenseEvidence(tx, auth, { entity: 'gasto', entityId: e!.id, costCenterId: l.costCenterId, lineId: l.id, createdBy: auth.userId, label: body.description }, doc, body.noDocReason);
        const state = l.executionState === 'nao_iniciada' || l.executionState === 'comprometido' ? 'em_execucao' : l.executionState;
        await tx.update(s.budgetLines).set({ executionState: state, updatedAt: new Date(), rowVersion: l.rowVersion + 1 }).where(eq(s.budgetLines.id, l.id));
        await checkCostCenterLimit(tx, auth.tenantId, l.costCenterId, Number(l.month.slice(0, 4)), auth.userId);
        await logLine(tx, auth, l, 'realizado', `despesa reconhecida de ${brl(body.amountCents)} em ${body.occurredOn}${body.invoiceNumber ? ` (NF ${body.invoiceNumber})` : ''}.`, { expenseId: e!.id, amountCents: body.amountCents, idempotencyKey: body.idempotencyKey });
        return { id: e!.id };
      });
      reply.code('duplicate' in r ? 200 : 201);
      return r;
    },
  }),

  // ------------------------------------------------------------------ Budget Guardião no lançamento
  // ------------------------------------------------------------------ cancelar lançamento aprovado
  defineRoute({
    method: 'GET', url: '/budget/lines/:id/cancel', summary: 'Prévia do cancelamento: despesas que serão canceladas, pagamentos que serão estornados, títulos que serão encerrados e o que impede', ...M, params: IdParams,
    handler: async ({ app, auth, params }) => {
      const { l, access } = await loadLine(app.db, auth, params.id);
      if (!access.plan || isBudgetRestricted(auth)) throw forbidden(CANCEL_WHO);
      return cancelPlan(app.db, auth, l);
    },
  }),
  defineRoute({
    method: 'POST', url: '/budget/lines/:id/cancel', summary: 'Cancela o lançamento aprovado: cancela as despesas, estorna os pagamentos e encerra os títulos dele, numa ação só (motivo obrigatório; histórico guardado)', ...M, params: IdParams,
    body: z.object({ reason: z.string().trim().min(10).max(1000) }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const { l, c, access } = await loadLine(tx, auth, params.id, true);
      if (!access.plan || isBudgetRestricted(auth)) throw forbidden(CANCEL_WHO);
      const plan = await cancelPlan(tx, auth, l);
      if (plan.blockers.length) throw unprocessable(`Não dá para cancelar: ${plan.blockers.join(' ')}`);
      const today = todayIn(auth.timezone ?? 'America/Sao_Paulo'), now = new Date(), why = `Lançamento ${l.code ?? ''} cancelado: ${body.reason}`.replace(/\s+/g, ' ');
      for (const e of plan.expenseRows) {
        await tx.update(s.budgetExpenses).set({ status: 'cancelado', cancelReason: why.slice(0, 500), cancelledAt: now, cancelledBy: auth.userId }).where(eq(s.budgetExpenses.id, e.id));
        await logBudget(tx, auth, c.id, 'gasto', e.id, 'cancelado', `${c.code}: gasto “${e.description}” (−${brl(e.amountCents)}) cancelado junto com o lançamento ${l.code ?? ''}: ${body.reason}`, { lineId: l.id });
      }
      for (const p of plan.paymentRows) {
        const [r] = await tx.insert(s.budgetPayments).values({ tenantId: auth.tenantId, payableId: p.payableId, lineId: p.lineId, kind: 'estorno', reversesId: p.id, paidOn: today, amountCents: p.amountCents, interestCents: p.interestCents, fineCents: p.fineCents, discountCents: p.discountCents, method: p.method, reason: why.slice(0, 1000), idempotencyKey: `estorno:${p.id}`, createdBy: auth.userId }).returning();
        await logLine(tx, auth, l, 'estorno', `estorno de ${brl(p.amountCents)} no cancelamento do lançamento: ${body.reason}`, { paymentId: p.id, reversalId: r!.id });
      }
      if (plan.payables.count) await tx.update(s.budgetPayables).set({ status: 'cancelado' }).where(and(eq(s.budgetPayables.lineId, l.id), eq(s.budgetPayables.status, 'aberto')));
      await tx.update(s.budgetLines).set({ deletedAt: now, cancelledAt: now, cancelledBy: auth.userId, cancelReason: body.reason, updatedAt: now }).where(eq(s.budgetLines.id, l.id));
      await logLine(tx, auth, l, 'cancelado', `lançamento aprovado cancelado (${brl(l.approvedCents ?? l.amountCents)}): ${plan.expenses.count} despesa(s) cancelada(s) (${brl(plan.expenses.cents)}), ${plan.payments.count} pagamento(s) estornado(s) (${brl(plan.payments.cents)}), ${plan.payables.count} título(s) encerrado(s). Motivo: ${body.reason}`,
        { reason: body.reason, expenses: plan.expenseRows.map((e) => e.id), payments: plan.paymentRows.map((p) => p.id) });
      await syncPlan(tx, l.planId);
      return { ok: true, expenses: plan.expenses, payments: plan.payments, payables: plan.payables };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/budget/lines/:id/guardian', summary: 'Pede valor adicional (excedente) para o lançamento aprovado: justificativa obrigatória; a Diretoria decide', ...M, params: IdParams,
    body: z.object({ deltaCents: cents, justification: z.string().trim().min(10).max(2000) }),
    handler: async ({ app, auth, params, body, reply }) => {
      const r = await app.db.transaction(async (tx) => {
        const { l, access } = await loadLine(tx, auth, params.id, true);
        if (!access.plan) throw forbidden('Quem pede o Budget Guardião é o Dono do orçamento do centro.');
        if (!isApproved(l.approvalState as ApprovalState)) throw unprocessable('O Budget Guardião vale para lançamentos aprovados.');
        const [a] = await tx.insert(s.budgetAdjustments).values({ tenantId: auth.tenantId, costCenterId: l.costCenterId, year: Number(l.month.slice(0, 4)), quarter: quarterOfMonth(l.month), accountId: l.accountId, month: l.month, deltaCents: body.deltaCents, justification: body.justification, status: 'pendente', kind: 'excedente', lineId: l.id, requestedBy: auth.userId }).returning();
        await notifyBudget(tx, auth.tenantId, await deciders(tx, auth.tenantId, 'diretoria'), { event: 'guardiao_pedido', title: `Budget Guardião pedido: ${l.code} +${brl(body.deltaCents)}`, body: body.justification, link: '/orcamento?t=central', key: `guardiao:${l.id}:${l.rowVersion}:${body.deltaCents}`, actorId: auth.userId });
        await logLine(tx, auth, l, 'guardiao_pedido', `Budget Guardião pedido: +${brl(body.deltaCents)}. ${body.justification}`, { adjustmentId: a!.id, deltaCents: body.deltaCents });
        return a!;
      });
      reply.code(201);
      return r;
    },
  }),
  defineRoute({
    method: 'POST', url: '/budget/guardian/:id/decide', summary: 'Diretoria decide o excedente do lançamento: aprova (todo ou parte) consumindo a reserva com trava, ou recusa', ...M, params: IdParams,
    body: z.object({ decision: z.enum(['aprovar', 'recusar']), approvedCents: cents.nullable().optional(), note: z.string().trim().max(1000).nullable().optional() }),
    handler: async ({ app, auth, params, body, req }) => {
      if (!(isBudgetDirector(auth) && decidesStages(auth).includes('diretoria'))) throw forbidden('O Budget Guardião é decidido pela Diretoria.');
      if (body.decision === 'recusar' && !body.note) throw unprocessable('Explique a recusa.', [{ path: 'note', message: 'Obrigatório' }]);
      const r = await app.db.transaction(async (tx) => {
        // trava a política e o centro: duas decisões simultâneas não consomem a mesma reserva
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`budget-guardian:${auth.tenantId}`}))`);
        const [a] = await tx.select().from(s.budgetAdjustments).where(and(eq(s.budgetAdjustments.id, params.id), eq(s.budgetAdjustments.tenantId, auth.tenantId), eq(s.budgetAdjustments.kind, 'excedente'))).for('update').limit(1);
        if (!a) throw notFound();
        if (a.status !== 'pendente') throw unprocessable('Este pedido já foi decidido.');
        if (a.requestedBy === auth.userId) throw forbidden('Quem pediu não decide o próprio Budget Guardião.');
        const { l } = await loadLine(tx, auth, a.lineId!, true);
        if (body.decision === 'recusar') {
          await tx.update(s.budgetAdjustments).set({ status: 'recusado', decidedBy: auth.userId, decidedAt: new Date(), decisionNote: body.note ?? null }).where(eq(s.budgetAdjustments.id, a.id));
          await notifyBudget(tx, auth.tenantId, [a.requestedBy], { event: 'guardiao_recusado', title: `Budget Guardião recusado: ${l.code}`, body: body.note ?? null, link: '/orcamento?t=central', key: `guardiao-dec:${a.id}`, actorId: auth.userId });
          await logLine(tx, auth, l, 'guardiao_recusado', `Budget Guardião recusado: ${body.note}`, { adjustmentId: a.id });
          return { status: 'recusado' };
        }
        const value = body.approvedCents ?? a.deltaCents;
        if (value > a.deltaCents) throw unprocessable('Não aprove mais que o pedido.');
        const policy = await policyOf(tx, auth.tenantId);
        let from: string | null = null;
        if (policy.reserveMode !== 'nenhuma') {
          const [cc] = await tx.select().from(s.costCenters).where(eq(s.costCenters.id, a.costCenterId)).for('update').limit(1);
          const usedBy = async (where: ReturnType<typeof sql>) => Number((await tx.execute<{ v: string }>(sql`select coalesce(sum(delta_cents), 0) as v from budget_adjustments where tenant_id = ${auth.tenantId} and kind = 'excedente' and status = 'aprovado' and ${where}`)).rows[0]!.v);
          const ccLeft = (cc!.guardianReserveCents ?? 0) - await usedBy(sql`cost_center_id = ${cc!.id} and from_reserve = 'centro'`);
          const glLeft = (policy.globalReserveCents ?? 0) - await usedBy(sql`from_reserve = 'global'`);
          if ((policy.reserveMode === 'centro' || policy.reserveMode === 'hibrida') && ccLeft >= value) from = 'centro';
          else if ((policy.reserveMode === 'global' || policy.reserveMode === 'hibrida') && glLeft >= value) from = 'global';
          else throw unprocessable(`Reserva do Budget Guardião insuficiente (centro: ${brl(Math.max(0, ccLeft))}; global: ${brl(Math.max(0, glLeft))}).`);
        }
        await tx.update(s.budgetAdjustments).set({ status: 'aprovado', deltaCents: value, fromReserve: from, decidedBy: auth.userId, decidedAt: new Date(), decisionNote: body.note ?? null }).where(eq(s.budgetAdjustments.id, a.id));
        await tx.update(s.budgetLines).set({ approvedCents: (l.approvedCents ?? 0) + value, limitCents: l.limitCents !== null ? l.limitCents + value : null, updatedAt: new Date(), rowVersion: l.rowVersion + 1 }).where(eq(s.budgetLines.id, l.id));
        await notifyBudget(tx, auth.tenantId, [a.requestedBy, l.ownerId], { event: 'guardiao_aprovado', title: `Budget Guardião aprovado: ${l.code} +${brl(value)}`, link: '/orcamento?t=central', key: `guardiao-dec:${a.id}`, actorId: auth.userId });
        await logLine(tx, auth, l, 'guardiao_aprovado', `Budget Guardião aprovado: +${brl(value)}${from ? ` (reserva ${from === 'centro' ? 'do centro' : 'global'})` : ''}${body.note ? `. ${body.note}` : ''}.`, { adjustmentId: a.id, before: { approvedCents: l.approvedCents, limitCents: l.limitCents }, after: { approvedCents: (l.approvedCents ?? 0) + value } });
        return { status: 'aprovado', approvedCents: value, fromReserve: from };
      });
      await audit(app.db, req, { action: 'budget.guardian.decide', entityType: 'budget_adjustment', entityId: params.id, metadata: r });
      return r;
    },
  }),

  // ------------------------------------------------------------------ financeiro
  defineRoute({
    method: 'POST', url: '/budget/lines/:id/payables', summary: 'Financeiro lança o título (nota fiscal) do lançamento, à vista ou parcelado; o identificador externo evita título duplicado', ...M, params: IdParams,
    body: z.object({ invoiceNumber: z.string().trim().max(60).nullable().optional(), supplierId: uuid.nullable().optional(), amountCents: cents, competence: month, firstDueOn: day, plannedPayOn: day.nullable().optional(), installments: z.number().int().min(1).max(60).default(1), externalId: z.string().trim().min(3).max(120) }),
    handler: async ({ app, auth, params, body, reply }) => {
      if (!isFinance(auth)) throw forbidden('Títulos e pagamentos são do setor Financeiro.');
      const r = await app.db.transaction(async (tx) => {
        const { l } = await loadLine(tx, auth, params.id, true);
        if (!isApproved(l.approvalState as ApprovalState)) throw unprocessable('O lançamento ainda não foi aprovado.');
        const existing = await tx.select().from(s.budgetPayables).where(and(eq(s.budgetPayables.tenantId, auth.tenantId), sql`${s.budgetPayables.externalId} like ${`${body.externalId}#%`}`));
        if (existing.length) return { duplicate: true, items: existing };
        const [{ total }] = await tx.select({ total: sql<number>`coalesce(sum(${s.budgetPayables.amountCents}), 0)::bigint` }).from(s.budgetPayables).where(and(eq(s.budgetPayables.lineId, l.id), eq(s.budgetPayables.status, 'aberto'))) as [{ total: number }];
        if (Number(total) + body.amountCents > ceilingOf(l)) throw unprocessable(`Os títulos passariam do valor autorizado (${brl(ceilingOf(l))}). Peça o Budget Guardião antes.`, [{ path: 'amountCents', message: 'guardiao' }]);
        const parts = splitInstallments(body.amountCents, body.installments, body.firstDueOn);
        const items = await tx.insert(s.budgetPayables).values(parts.map((p) => ({ tenantId: auth.tenantId, lineId: l.id, costCenterId: l.costCenterId, supplierId: body.supplierId ?? l.supplierId, invoiceNumber: body.invoiceNumber ?? null, installment: p.n, installments: body.installments, amountCents: p.amountCents, competence: body.competence, dueOn: p.dueOn, plannedPayOn: p.n === 1 ? body.plannedPayOn ?? null : null, externalId: `${body.externalId}#${p.n}`, createdBy: auth.userId }))).returning();
        await logLine(tx, auth, l, 'titulo', `título ${body.invoiceNumber ? `NF ${body.invoiceNumber} ` : ''}de ${brl(body.amountCents)} em ${body.installments}x (1º vencimento ${body.firstDueOn}).`, { externalId: body.externalId, amountCents: body.amountCents, installments: body.installments });
        return { items };
      });
      reply.code('duplicate' in r ? 200 : 201);
      return r;
    },
  }),
  defineRoute({
    method: 'POST', url: '/budget/payables/:id/payments', summary: 'Financeiro registra pagamento (parcial ou total) com juros, multa, desconto, forma e comprovante; a chave de idempotência impede pagamento duplicado', ...M, params: IdParams, bodyLimit: 8_000_000,
    body: z.object({ paidOn: day, amountCents: cents0, interestCents: cents0.default(0), fineCents: cents0.default(0), discountCents: cents0.default(0), method: z.enum(PAYMENT_METHODS).nullable().optional(), proof: Doc.nullable().optional(), idempotencyKey: z.string().trim().min(8).max(80) }),
    handler: async ({ app, auth, params, body, reply }) => {
      if (!isFinance(auth)) throw forbidden('Pagamentos são registrados pelo setor Financeiro.');
      if (body.amountCents + body.discountCents <= 0) throw unprocessable('Informe o valor pago.');
      const r = await app.db.transaction(async (tx) => {
        await assertOpenPeriod(tx, auth.tenantId, body.paidOn.slice(0, 7));
        // trava o título primeiro: dois envios iguais ao mesmo tempo esperam um pelo outro e o segundo vira "já registrado"
        const [p] = await tx.select().from(s.budgetPayables).where(and(eq(s.budgetPayables.id, params.id), eq(s.budgetPayables.tenantId, auth.tenantId))).for('update').limit(1);
        if (!p) throw notFound();
        const { l } = await loadLine(tx, auth, p.lineId);
        const [dup] = await tx.select().from(s.budgetPayments).where(and(eq(s.budgetPayments.tenantId, auth.tenantId), eq(s.budgetPayments.idempotencyKey, body.idempotencyKey))).limit(1);
        if (dup) {
          if (dup.payableId !== p.id) throw unprocessable('Chave de pagamento já utilizada.');
          return { duplicate: true, payment: dup };
        }
        if (requiredKinds(await evidencePolicy(tx, auth.tenantId), l.expenseType).includes('comprovante') && !body.proof) throw unprocessable('Anexe o comprovante exigido pela política de orçamento.');
        if (p.status === 'cancelado') throw unprocessable('Título cancelado.');
        const pays = await tx.select().from(s.budgetPayments).where(eq(s.budgetPayments.payableId, p.id));
        const sit = payableSituation({ id: p.id, amountCents: p.amountCents, dueOn: p.dueOn, status: 'aberto' }, pays.map((x) => ({ id: x.id, reversesId: x.reversesId, payableId: x.payableId, amountCents: x.amountCents, interestCents: x.interestCents, fineCents: x.fineCents, discountCents: x.discountCents, paidOn: x.paidOn, kind: x.kind as 'pagamento', reconciled: !!x.reconciledAt })), body.paidOn);
        if (body.amountCents + body.discountCents > sit.openCents) throw unprocessable(`O pagamento passa do saldo do título (em aberto: ${brl(sit.openCents)}).`, [{ path: 'amountCents', message: 'Acima do saldo' }]);
        const proof = body.proof ? readEvidence(body.proof) : null;
        const [pay] = await tx.insert(s.budgetPayments).values({ tenantId: auth.tenantId, payableId: p.id, lineId: l.id, paidOn: body.paidOn, amountCents: body.amountCents, interestCents: body.interestCents, fineCents: body.fineCents, discountCents: body.discountCents, method: body.method ?? null, idempotencyKey: body.idempotencyKey, createdBy: auth.userId }).returning();
        if (proof) await saveEvidence(tx, auth, { entity: 'pagamento', entityId: pay!.id, costCenterId: l.costCenterId, lineId: l.id, createdBy: auth.userId, label: l.what }, 'comprovante', proof);
        await notifyBudget(tx, auth.tenantId, [l.ownerId], { event: 'pagamento_realizado', title: `Pagamento registrado: ${l.code} ${l.what} (${brl(body.amountCents)})`, link: '/orcamento?t=central', key: `pago:${body.idempotencyKey}`, actorId: auth.userId });
        await logLine(tx, auth, l, 'pagamento', `pagamento de ${brl(body.amountCents)} (parcela ${p.installment}/${p.installments}) em ${body.paidOn}${body.interestCents + body.fineCents ? `, juros/multa ${brl(body.interestCents + body.fineCents)}` : ''}${body.discountCents ? `, desconto ${brl(body.discountCents)}` : ''}.`, { paymentId: pay!.id, payableId: p.id });
        return { payment: pay };
      });
      reply.code('duplicate' in r ? 200 : 201);
      return r;
    },
  }),
  defineRoute({
    method: 'POST', url: '/budget/payments/:id/reverse', summary: 'Estorna um pagamento (novo registro que aponta para o original; motivo obrigatório; uma vez)', ...M, params: IdParams,
    body: z.object({ reason: z.string().trim().min(5).max(1000), paidOn: day }),
    handler: async ({ app, auth, params, body }) => {
      if (!isFinance(auth)) throw forbidden('Estorno é do setor Financeiro.');
      return app.db.transaction(async (tx) => {
        const [p] = await tx.select().from(s.budgetPayments).where(and(eq(s.budgetPayments.id, params.id), eq(s.budgetPayments.tenantId, auth.tenantId))).for('update').limit(1);
        if (!p) throw notFound();
        if (p.kind !== 'pagamento') throw unprocessable('Só pagamentos podem ser estornados.');
        await assertOpenPeriod(tx, auth.tenantId, body.paidOn.slice(0, 7));
        const [already] = await tx.select({ id: s.budgetPayments.id }).from(s.budgetPayments).where(eq(s.budgetPayments.reversesId, p.id)).limit(1);
        if (already) throw unprocessable('Este pagamento já foi estornado.');
        const { l } = await loadLine(tx, auth, p.lineId);
        const [r] = await tx.insert(s.budgetPayments).values({ tenantId: auth.tenantId, payableId: p.payableId, lineId: p.lineId, kind: 'estorno', reversesId: p.id, paidOn: body.paidOn, amountCents: p.amountCents, interestCents: p.interestCents, fineCents: p.fineCents, discountCents: p.discountCents, method: p.method, reason: body.reason, idempotencyKey: `estorno:${p.id}`, createdBy: auth.userId }).returning();
        await logLine(tx, auth, l, 'estorno', `estorno de ${brl(p.amountCents)}: ${body.reason}`, { paymentId: p.id, reversalId: r!.id });
        return r;
      });
    },
  }),
  defineRoute({
    method: 'POST', url: '/budget/payments/:id/reconcile', summary: 'Financeiro concilia o pagamento com o extrato', ...M, params: IdParams,
    handler: async ({ app, auth, params }) => {
      if (!isFinance(auth)) throw forbidden('Conciliação é do setor Financeiro.');
      const [p] = await app.db.select().from(s.budgetPayments).where(and(eq(s.budgetPayments.id, params.id), eq(s.budgetPayments.tenantId, auth.tenantId))).for('update').limit(1);
      if (!p) throw notFound();
      if (p.reconciledAt) return { ok: true };
      const { l } = await loadLine(app.db, auth, p.lineId);
      await app.db.update(s.budgetPayments).set({ reconciledAt: new Date(), reconciledBy: auth.userId }).where(eq(s.budgetPayments.id, p.id));
      await logLine(app.db, auth, l, 'conciliado', `pagamento de ${brl(p.amountCents)} conciliado.`, { paymentId: p.id });
      return { ok: true };
    },
  }),

  // ------------------------------------------------------------------ documentos
  defineRoute({
    method: 'POST', url: '/budget/lines/:id/documents', summary: 'Anexa documento ao lançamento (pedido, cotação, pedido de compra, nota fiscal, entrega, comprovante)', ...M, params: IdParams, bodyLimit: 8_000_000,
    body: z.object({ kind: z.enum(['anexo', 'cotacao', 'pedido', 'nota_fiscal', 'entrega', 'comprovante', 'outro']), doc: Doc }),
    handler: async ({ app, auth, params, body, reply }) => {
      const { l, access } = await loadLine(app.db, auth, params.id);
      if (!(access.execute || isFinance(auth))) throw forbidden('Só quem planeja, executa ou o Financeiro anexam documentos.');
      const doc = await saveEvidence(app.db, auth, { entity: 'item', entityId: l.id, costCenterId: l.costCenterId, lineId: l.id, createdBy: l.createdBy, label: l.what }, body.kind, readEvidence(body.doc));
      reply.code(201);
      return { id: doc.id };
    },
  }),

  // ------------------------------------------------------------------ política
  defineRoute({
    method: 'PUT', url: '/budget/policy', summary: 'Política do orçamento: % de alerta e de bloqueio e a reserva do Budget Guardião (global, por centro ou híbrida). Sem valor, nada é presumido', ...M, min: 'total',
    body: z.object({ reportAutoSend: z.boolean().default(false), reportRequireApproval: z.boolean().default(true), alertPct: z.number().int().min(1).max(500).nullable(), blockPct: z.number().int().min(1).max(500).nullable(), reserveMode: z.enum(['nenhuma', 'global', 'centro', 'hibrida']), globalReserveCents: cents0.nullable(), centers: z.array(z.object({ id: uuid, alertPct: z.number().int().min(1).max(500).nullable(), blockPct: z.number().int().min(1).max(500).nullable(), guardianReserveCents: cents0.nullable() })).max(200).default([]) }),
    handler: async ({ app, auth, body }) => {
      if (!canConfigureBudget(auth)) throw forbidden('A política do orçamento é definida pela Diretoria (ou configurada pelo Administrador).');
      if (body.alertPct !== null && body.blockPct !== null && body.alertPct > body.blockPct) throw unprocessable('O alerta precisa vir antes do bloqueio.');
      return app.db.transaction(async (tx) => {
        const cur = await policyOf(tx, auth.tenantId);
        await tx.insert(s.budgetPolicies).values({ tenantId: auth.tenantId, reportAutoSend: body.reportAutoSend, reportRequireApproval: body.reportRequireApproval, alertPct: body.alertPct, blockPct: body.blockPct, reserveMode: body.reserveMode, globalReserveCents: body.globalReserveCents, version: 1, updatedBy: auth.userId })
          .onConflictDoUpdate({ target: s.budgetPolicies.tenantId, set: { reportAutoSend: body.reportAutoSend, reportRequireApproval: body.reportRequireApproval, alertPct: body.alertPct, blockPct: body.blockPct, reserveMode: body.reserveMode, globalReserveCents: body.globalReserveCents, version: sql`${s.budgetPolicies.version} + 1`, updatedBy: auth.userId, updatedAt: new Date() } });
        for (const c of body.centers) await tx.update(s.costCenters).set({ alertPct: c.alertPct, blockPct: c.blockPct, guardianReserveCents: c.guardianReserveCents, updatedAt: new Date() }).where(and(eq(s.costCenters.id, c.id), eq(s.costCenters.tenantId, auth.tenantId)));
        await tx.insert(s.budgetEvents).values({ tenantId: auth.tenantId, entity: 'politica', action: 'alterada', summary: `Política do orçamento alterada (versão ${cur.version + 1}).`, data: { before: { alertPct: cur.alertPct, blockPct: cur.blockPct, reserveMode: cur.reserveMode, globalReserveCents: cur.globalReserveCents }, after: body }, ...eventBy(auth) });
        return { ok: true, version: cur.version + 1 };
      });
    },
  }),
  defineRoute({
    method: 'GET', url: '/budget/policy', summary: 'Política do orçamento vigente e limites por centro de custo', ...M,
    handler: async ({ app, auth }) => {
      const p = await policyOf(app.db, auth.tenantId);
      const ccs = await visibleCostCenters(app.db, auth);
      return { ...p, globalReserveCents: canManageBudgetStructure(auth) ? p.globalReserveCents : null, centers: ccs.map((c) => ({ id: c.id, code: c.code, name: c.name, alertPct: c.alertPct, blockPct: c.blockPct, guardianReserveCents: c.guardianReserveCents })), canEdit: canConfigureBudget(auth) };
    },
  }),
]);
