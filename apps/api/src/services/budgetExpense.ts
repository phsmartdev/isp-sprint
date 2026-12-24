/**
 * Lançamento de despesa (fase 3, 23/12/2026): uma regra só para a despesa avulsa e para a que nasce da compra.
 * Saldo conferido sob trava; o mesmo envio não vira duas despesas; a mesma nota do mesmo fornecedor entra uma vez só;
 * valor, mês e fornecedor iguais geram só um aviso.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { invoiceKey, maybeSameExpense, quarterLabel, quarterOfMonth, spendCheck } from '@isp/domain';
import type { FastifyRequest } from 'fastify';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import type { AuthContext } from '../http/context';
import { unprocessable } from '../http/errors';
import { expenseEvidence, requireExpenseDoc } from '../routes/budgetCentral';
import { audit } from './audit';
import { accountsOf, availableFor, loadCostCenter, lockBalance, logBudget } from './budget';
import { assertOpenPeriod } from './budgetClosing';
import { readEvidence, type DocInput } from './budgetEvidence';
import { brl } from './email';
import type { z } from 'zod';

export type ExpenseInput = {
  costCenterId: string; accountId: string; lineId?: string | null; occurredOn: string; description: string; amountCents: number;
  supplierId?: string | null; paymentMethod?: string | null; financeCheck: boolean; doc?: z.infer<typeof DocInput> | null; noDocReason?: string | null;
  resourceId?: string | null; assetId?: string | null; purchaseId?: string | null; invoiceNumber?: string | null; idempotencyKey?: string | null;
};
export type ExpenseResult = { id: string; availableAfter: number; repeatedIn: Awaited<ReturnType<typeof expenseEvidence>>; possibleDuplicate: { id: string; description: string; occurredOn: string } | null; replay?: boolean };

export async function leafAccount(db: DbOrTx, tenantId: string, id: string) {
  const all = await accountsOf(db, tenantId), a = all.find((x) => x.id === id);
  if (!a || !a.active) throw unprocessable('Conta contábil não encontrada ou inativa.', [{ path: 'accountId', message: 'Conta inválida' }]);
  if (!a.leaf) throw unprocessable('Lance na subcategoria (conta analítica), não na categoria.', [{ path: 'accountId', message: 'Escolha uma subcategoria' }]);
  return { a, all };
}

export async function createExpense(db: DbOrTx, auth: AuthContext, req: FastifyRequest, body: ExpenseInput): Promise<ExpenseResult> {
  const e = s.budgetExpenses;
  // nova tentativa do mesmo envio: devolve a despesa já lançada
  if (body.idempotencyKey) {
    const [old] = await db.select({ id: e.id, cc: e.costCenterId, amount: e.amountCents }).from(e).where(and(eq(e.tenantId, auth.tenantId), eq(e.idempotencyKey, body.idempotencyKey))).limit(1);
    if (old) { if (old.cc !== body.costCenterId || Number(old.amount) !== body.amountCents) throw unprocessable('Este envio já foi usado para outra despesa. Abra o formulário de novo.'); return { id: old.id, availableAfter: 0, repeatedIn: null, possibleDuplicate: null, replay: true }; }
  }
  const cc = await loadCostCenter(db, auth, body.costCenterId, 'executar');
  if (!body.financeCheck) throw unprocessable('Antes de executar, faça a checagem prévia com o Financeiro (política 11.2).', [{ path: 'financeCheck', message: 'Obrigatório' }]);
  await assertOpenPeriod(db, auth.tenantId, body.occurredOn.slice(0, 7));
  await leafAccount(db, auth.tenantId, body.accountId);
  if (body.lineId) {
    const [l] = await db.select().from(s.budgetLines).where(and(eq(s.budgetLines.id, body.lineId), eq(s.budgetLines.costCenterId, cc.id), isNull(s.budgetLines.deletedAt))).limit(1);
    if (!l || l.status !== 'aprovado') throw unprocessable('O item planejado escolhido não está aprovado.');
    if (l.accountId !== body.accountId) throw unprocessable('O gasto precisa estar na mesma conta do item planejado.');
  }
  if (body.purchaseId) {
    const [p] = await db.select({ cc: s.purchaseRequests.costCenterId }).from(s.purchaseRequests).where(and(eq(s.purchaseRequests.id, body.purchaseId), eq(s.purchaseRequests.tenantId, auth.tenantId))).limit(1);
    if (!p || p.cc !== cc.id) throw unprocessable('A compra informada não é deste centro de custo.');
  }
  const key = invoiceKey(body.invoiceNumber), supplierId = body.supplierId ?? null;
  if (key && supplierId) {
    const [dup] = await db.select({ description: e.description, on: e.occurredOn }).from(e).where(and(eq(e.tenantId, auth.tenantId), eq(e.supplierId, supplierId), eq(e.invoiceKey, key), eq(e.status, 'valido'))).limit(1);
    if (dup) throw unprocessable(`A nota ${body.invoiceNumber} deste fornecedor já foi lançada em “${dup.description}” (${dup.on.split('-').reverse().join('/')}).`, [{ path: 'invoiceNumber', message: 'Nota já lançada' }]);
  }
  if (key && !supplierId && body.purchaseId) {
    // compra sem fornecedor: a mesma nota não entra duas vezes na mesma compra
    const [dup] = await db.select({ description: e.description, on: e.occurredOn }).from(e).where(and(eq(e.tenantId, auth.tenantId), eq(e.purchaseId, body.purchaseId), eq(e.invoiceKey, key), eq(e.status, 'valido'))).limit(1);
    if (dup) throw unprocessable(`A nota ${body.invoiceNumber} já foi lançada nesta compra em “${dup.description}” (${dup.on.split('-').reverse().join('/')}).`, [{ path: 'invoiceNumber', message: 'Nota já lançada' }]);
  }
  const year = Number(body.occurredOn.slice(0, 4)), quarter = quarterOfMonth(body.occurredOn.slice(0, 7));
  await lockBalance(db, cc.id, year, quarter);
  const available = await availableFor(db, auth.tenantId, cc.id, body.accountId, year, quarter, body.lineId, body.purchaseId);
  const chk = spendCheck(available, body.amountCents);
  if (!chk.ok) throw unprocessable(`Sem saldo aprovado nesta conta no ${quarterLabel(year, quarter)} (disponível ${brl(Math.max(0, available))}; faltam ${brl(chk.missingCents)}). Acione o Budget Guardião.`, [{ path: 'amountCents', message: 'guardiao' }]);
  const doc = body.doc ? readEvidence(body.doc) : null;
  await requireExpenseDoc(db, auth, !!doc, body.noDocReason);
  // aviso, sem bloquear: mesmo centro, valor e mês, com o mesmo fornecedor ou a mesma descrição
  const month = body.occurredOn.slice(0, 7), near = await db.select({ id: e.id, description: e.description, occurredOn: e.occurredOn, supplierId: e.supplierId, amountCents: e.amountCents, costCenterId: e.costCenterId }).from(e)
    .where(and(eq(e.tenantId, auth.tenantId), eq(e.costCenterId, cc.id), eq(e.amountCents, body.amountCents), eq(e.status, 'valido'), sql`to_char(${e.occurredOn}, 'YYYY-MM') = ${month}`)).limit(20);
  const twin = near.find((x) => maybeSameExpense({ ...x, amountCents: Number(x.amountCents) }, { costCenterId: cc.id, amountCents: body.amountCents, occurredOn: body.occurredOn, supplierId, description: body.description }));
  const [row] = await db.insert(e).values({
    tenantId: auth.tenantId, costCenterId: cc.id, accountId: body.accountId, lineId: body.lineId ?? null, occurredOn: body.occurredOn, description: body.description, amountCents: body.amountCents,
    supplierId, paymentMethod: body.paymentMethod ?? null, financeCheck: true, docName: doc?.name ?? null, docMime: doc?.mime ?? null, docSize: doc?.size ?? null, docData: doc?.data ?? null,
    resourceId: body.resourceId ?? null, assetId: body.assetId ?? null, purchaseId: body.purchaseId ?? null, invoiceNumber: body.invoiceNumber?.trim() || null, invoiceKey: key, idempotencyKey: body.idempotencyKey ?? null, createdBy: auth.userId,
  }).returning({ id: e.id });
  await logBudget(db, auth, cc.id, 'gasto', row!.id, 'lancado', `${cc.code}: gasto “${body.description}” de −${brl(body.amountCents)} em ${body.occurredOn}${body.invoiceNumber ? `, nota ${body.invoiceNumber}` : ''}${doc ? ' (com comprovante)' : ''}.`, body.purchaseId ? { purchaseId: body.purchaseId } : undefined);
  const repeatedIn = await expenseEvidence(db, auth, { entity: 'gasto', entityId: row!.id, costCenterId: cc.id, lineId: body.lineId ?? null, createdBy: auth.userId, label: body.description }, doc, body.noDocReason);
  await audit(db, req, { action: 'budget.expense', entityType: 'budget_expense', entityId: row!.id, metadata: { amountCents: body.amountCents, purchaseId: body.purchaseId ?? null } });
  return { id: row!.id, availableAfter: available - body.amountCents, repeatedIn, possibleDuplicate: twin ? { id: twin.id, description: twin.description, occurredOn: twin.occurredOn } : null };
}
