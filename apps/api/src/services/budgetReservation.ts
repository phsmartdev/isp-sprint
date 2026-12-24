/**
 * Reserva de saldo da compra (fase 3, 23/12/2026). A compra aprovada reserva o valor escolhido na conta do centro, sob a
 * mesma trava do saldo; sem saldo, não reserva (nada de disponível fictício). Cada despesa da compra consome a reserva;
 * encerrar ou cancelar libera só o que não virou despesa.
 */
import { and, eq, sql } from 'drizzle-orm';
import { RESERVED_PURCHASE, purchaseAmount, quarterLabel, quarterOfMonth, reservationFigures, reservationMonth, type ReservationStatus } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import type { AuthContext } from '../http/context';
import { unprocessable } from '../http/errors';
import { availableFor, lockBalance, logBudget } from './budget';
import { brl } from './email';
import { evidencePolicy } from '../routes/budgetCentral';
import { todayIn } from './vacations';

type Purchase = typeof s.purchaseRequests.$inferSelect;
type Center = { id: string; code: string };
const r = s.budgetReservations;

export const consumedOf = async (db: DbOrTx, purchaseId: string) => Number((await db.execute<{ n: string }>(sql`select coalesce(sum(amount_cents), 0) n from budget_expenses where purchase_id = ${purchaseId} and status = 'valido'`)).rows[0]!.n);

/** Reserva da compra com os números (reservado, realizado, livre, liberado). */
export async function reservationOf(db: DbOrTx, purchaseId: string) {
  const [row] = await db.select().from(r).where(eq(r.purchaseId, purchaseId)).limit(1);
  if (!row) return null;
  const consumed = await consumedOf(db, purchaseId);
  return { id: row.id, status: row.status as ReservationStatus, month: row.month, accountId: row.accountId, closeReason: row.closeReason, closedAt: row.closedAt, ...reservationFigures({ amountCents: Number(row.amountCents), consumedCents: consumed, status: row.status as ReservationStatus }) };
}

/** Linha planejada que já compromete o valor (contratado): a compra dela não reserva de novo. */
async function lineCommits(db: DbOrTx, lineId: string | null) {
  if (!lineId) return false;
  const [l] = await db.select({ c: s.budgetLines.contractedCents }).from(s.budgetLines).where(eq(s.budgetLines.id, lineId)).limit(1);
  return Number(l?.c ?? 0) > 0;
}

async function freeFor(db: DbOrTx, auth: AuthContext, cc: Center, accountId: string, month: string, purchaseId: string) {
  const year = Number(month.slice(0, 4)), quarter = quarterOfMonth(month);
  await lockBalance(db, cc.id, year, quarter);
  return { free: await availableFor(db, auth.tenantId, cc.id, accountId, year, quarter, null, purchaseId), label: quarterLabel(year, quarter) };
}

/** Acerta a reserva depois de cada mudança da compra (aprovar, trocar a cotação, cancelar). */
export async function syncReservation(db: DbOrTx, auth: AuthContext, cc: Center, before: Purchase, p: Purchase) {
  const [cur] = await db.select().from(r).where(eq(r.purchaseId, p.id)).for('update').limit(1);
  const reserved = (RESERVED_PURCHASE as readonly string[]).includes(p.status);
  if (!reserved) {
    if (cur?.status === 'ativa') await close(db, auth, cc, p, 'cancelada', p.status === 'cancelado' ? 'compra cancelada' : 'compra voltou para cotação');
    return;
  }
  if (await lineCommits(db, p.lineId)) return;
  // compra aprovada antes da reserva existir (sem reserva): segue como estava, até mudar de situação
  const entering = !(RESERVED_PURCHASE as readonly string[]).includes(before.status);
  if (!cur && (!entering || !(await evidencePolicy(db, auth.tenantId)).reserva)) return;
  if (!p.accountId) throw unprocessable('Escolha a conta do orçamento antes de aprovar a compra: é nela que o saldo fica reservado.', [{ path: 'accountId', message: 'Obrigatório' }]);
  const amount = purchaseAmount(p);
  if (!cur) {
    const month = reservationMonth(p.neededBy, todayIn(auth.timezone)), { free, label } = await freeFor(db, auth, cc, p.accountId, month, p.id);
    if (amount > free) throw unprocessable(`Sem saldo para reservar a compra no ${label}: precisa de ${brl(amount)} e há ${brl(Math.max(0, free))} disponível nesta conta. Acione o Budget Guardião ou reduza o valor.`, [{ path: 'amountCents', message: 'guardiao' }]);
    await db.insert(r).values({ tenantId: auth.tenantId, purchaseId: p.id, costCenterId: cc.id, accountId: p.accountId, month, amountCents: amount, createdBy: auth.userId });
    await logBudget(db, auth, cc.id, 'compra', p.id, 'reservada', `${cc.code}: ${brl(amount)} reservados para a compra “${p.title}” (${month.split('-').reverse().join('/')}).`, { amountCents: amount, month });
    return;
  }
  if (cur.status !== 'ativa') { if (before.status === 'cancelado' || !(RESERVED_PURCHASE as readonly string[]).includes(before.status)) throw unprocessable('A reserva desta compra já foi encerrada. Abra um novo pedido para comprar de novo.'); return; }
  if (cur.accountId !== p.accountId) throw unprocessable('A conta não muda com saldo reservado. Cancele a compra e abra outra na conta certa.', [{ path: 'accountId', message: 'Reserva ativa' }]);
  const consumed = await consumedOf(db, p.id), next = Math.max(amount, consumed), was = Number(cur.amountCents);
  if (next === was) return;
  if (next > was) {
    const { free, label } = await freeFor(db, auth, cc, cur.accountId, cur.month, p.id);
    if (next - consumed > free) throw unprocessable(`Sem saldo para aumentar a reserva no ${label}: faltam ${brl(next - consumed - free)}. Acione o Budget Guardião.`, [{ path: 'amountCents', message: 'guardiao' }]);
  }
  await db.update(r).set({ amountCents: next, updatedAt: new Date() }).where(eq(r.id, cur.id));
  await logBudget(db, auth, cc.id, 'compra', p.id, 'reserva_ajustada', `${cc.code}: reserva da compra “${p.title}” de ${brl(was)} para ${brl(next)}.`, { before: was, after: next });
}

/** Encerra (última entrega) ou cancela a reserva: libera só o que não virou despesa. */
export async function close(db: DbOrTx, auth: AuthContext, cc: Center, p: Pick<Purchase, 'id' | 'title'>, status: 'encerrada' | 'cancelada', reason: string) {
  const [cur] = await db.select().from(r).where(and(eq(r.purchaseId, p.id), eq(r.status, 'ativa'))).for('update').limit(1);
  if (!cur) return null;
  await db.update(r).set({ status, closeReason: reason, closedBy: auth.userId, closedAt: new Date(), updatedAt: new Date() }).where(eq(r.id, cur.id));
  const f = reservationFigures({ amountCents: Number(cur.amountCents), consumedCents: await consumedOf(db, p.id), status });
  await logBudget(db, auth, cc.id, 'compra', p.id, status === 'encerrada' ? 'reserva_encerrada' : 'reserva_cancelada', `${cc.code}: reserva da compra “${p.title}” ${status}: ${brl(f.realized)} realizados, ${brl(f.released)} voltaram ao disponível (${reason}).`, { realized: f.realized, released: f.released, reason });
  return f;
}
