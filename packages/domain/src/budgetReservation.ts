/**
 * Reserva da compra (fase 3, 23/12/2026): a compra aprovada separa o saldo da conta do centro; cada despesa da compra
 * consome a reserva; ao encerrar ou cancelar, só o que não virou despesa volta a ficar disponível.
 */
export const RESERVATION_STATUS = ['ativa', 'encerrada', 'cancelada'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUS)[number];
export const RESERVATION_STATUS_LABELS: Record<ReservationStatus, string> = { ativa: 'Reservado', encerrada: 'Encerrada', cancelada: 'Cancelada' };
/** Situações em que a compra já tem o saldo reservado. */
export const RESERVED_PURCHASE = ['aprovado', 'comprado', 'recebido'] as const;

/** Reservado, realizado, ainda comprometido e liberado. A parte realizada nunca conta duas vezes. */
export function reservationFigures(r: { amountCents: number; consumedCents: number; status: ReservationStatus }) {
  const rest = Math.max(0, r.amountCents - r.consumedCents);
  return { reserved: r.amountCents, realized: r.consumedCents, open: r.status === 'ativa' ? rest : 0, released: r.status === 'ativa' ? 0 : rest, over: Math.max(0, r.consumedCents - r.amountCents) };
}

/** Mês em que o saldo fica reservado: o da necessidade, se for futuro; senão, o mês atual. */
export const reservationMonth = (neededBy: string | null | undefined, today: string) => (neededBy && neededBy.slice(0, 7) > today.slice(0, 7) ? neededBy.slice(0, 7) : today.slice(0, 7));

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export type ExpenseLike = { costCenterId: string; amountCents: number; occurredOn: string; supplierId: string | null; description: string };
/** Possível lançamento em dobro (só aviso): mesmo centro, valor e mês, e mesmo fornecedor ou mesma descrição. */
export const maybeSameExpense = (a: ExpenseLike, b: ExpenseLike) => a.costCenterId === b.costCenterId && a.amountCents === b.amountCents && a.occurredOn.slice(0, 7) === b.occurredOn.slice(0, 7)
  && ((!!a.supplierId && a.supplierId === b.supplierId) || norm(a.description) === norm(b.description));
/** Número de nota comparável: sem espaços, pontos, traços e zeros à esquerda. */
export const invoiceKey = (n: string | null | undefined) => { const k = (n ?? '').toUpperCase().replace(/[\s.\-/]/g, '').replace(/^0+(?=.)/, ''); return k || null; };
