import { describe, expect, it } from 'vitest';
import { invoiceKey, maybeSameExpense, reservationFigures, reservationMonth } from './budgetReservation';

describe('reserva da compra', () => {
  it('a parte realizada sai da reserva e não conta duas vezes', () => {
    expect(reservationFigures({ amountCents: 1000, consumedCents: 300, status: 'ativa' })).toEqual({ reserved: 1000, realized: 300, open: 700, released: 0, over: 0 });
    expect(reservationFigures({ amountCents: 1000, consumedCents: 300, status: 'encerrada' })).toMatchObject({ open: 0, released: 700 });
    expect(reservationFigures({ amountCents: 1000, consumedCents: 1200, status: 'ativa' })).toMatchObject({ open: 0, over: 200 });
  });
  it('reserva no mês da necessidade, nunca no passado', () => { expect(reservationMonth('2027-02-10', '2026-12-23')).toBe('2027-02'); expect(reservationMonth('2026-11-01', '2026-12-23')).toBe('2026-12'); expect(reservationMonth(null, '2026-12-23')).toBe('2026-12'); });
  it('aviso de despesa em dobro e número de nota comparável', () => {
    const a = { costCenterId: 'c', amountCents: 500, occurredOn: '2026-12-02', supplierId: null, description: 'Cabo de rede' };
    expect(maybeSameExpense(a, { ...a, occurredOn: '2026-12-20', description: 'cabo  de REDE' })).toBe(true);
    expect(maybeSameExpense(a, { ...a, amountCents: 501 })).toBe(false); expect(maybeSameExpense(a, { ...a, occurredOn: '2027-01-02' })).toBe(false);
    expect(invoiceKey(' 000.123-4 ')).toBe('1234'); expect(invoiceKey('NF 0012')).toBe('NF0012'); expect(invoiceKey('  ')).toBeNull();
  });
});
