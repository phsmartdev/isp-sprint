import { describe, expect, it } from 'vitest';
import { billingCheck, checkConversion, conversionPlan, deliveredMonth } from './lineConversions';
import { q4 } from './commitments';

describe('conversão de itens (De/Para)', () => {
  it('entra no destino o que falta e sai da origem o mesmo valor em R$', () => {
    // falta 1 "novo ponto" de R$ 7.716,50; a origem é fibra a R$ 12,34/m
    const p = conversionPlan({ toQty4: q4(1), toPrice4: q4(7716.5), fromPrice4: q4(12.34) });
    expect(p.value4).toBe(q4(7716.5));
    expect(p.fromQty4).toBe(q4(625.3241));
  });
  it('o valor é igual dos dois lados mesmo quando a quantidade da origem não é inteira', () => {
    const p = conversionPlan({ toQty4: q4(2), toPrice4: q4(6062.08), fromPrice4: q4(5044.5) });
    expect(p.value4).toBe(q4(12124.16));
    expect(p.fromQty4).toBe(q4(2.4034));
  });
  it('bloqueia origem sem saldo, item igual e quantidade zero', () => {
    const p = conversionPlan({ toQty4: q4(1), toPrice4: q4(100), fromPrice4: q4(10) });
    expect(checkConversion(p, { lineId: 'a', available4: q4(5), balanceV4: null, unit: 'm' }, 'b')).toMatchObject({ ok: false, reason: 'sem_saldo_origem' });
    expect(checkConversion(p, { lineId: 'a', available4: q4(50), balanceV4: q4(50), unit: 'm' }, 'b')).toMatchObject({ ok: false, reason: 'sem_valor_origem' });
    expect(checkConversion(p, { lineId: 'a', available4: q4(50), balanceV4: null, unit: 'm' }, 'a')).toMatchObject({ ok: false, reason: 'mesmo_item' });
    expect(checkConversion(conversionPlan({ toQty4: 0, toPrice4: q4(100), fromPrice4: q4(10) }), { lineId: 'a', available4: q4(50), balanceV4: null, unit: 'm' }, 'b')).toMatchObject({ ok: false, reason: 'sem_quantidade' });
    expect(checkConversion(p, { lineId: 'a', available4: q4(10), balanceV4: q4(100), unit: 'm' }, 'b')).toEqual({ ok: true });
  });
});

describe('conferência da demanda com a proposta', () => {
  it('confere só no centavo exato', () => {
    expect(billingCheck(771650, q4(7716.5))).toEqual({ state: 'confere', diffCents: 0 });
    expect(billingCheck(771650, q4(7716.49))).toEqual({ state: 'abaixo', diffCents: -1 });
    expect(billingCheck(771650, q4(7800))).toEqual({ state: 'acima', diffCents: 8350 });
    expect(billingCheck(771650, 0).state).toBe('sem_itens');
    expect(billingCheck(null, q4(10)).state).toBe('sem_proposta');
  });
  it('mês da entrega pela solução no GLPI (horário de Brasília)', () => {
    expect(deliveredMonth({ solvedAt: '2026-12-01T02:00:00Z', closedAt: null })).toBe('2026-11');
    expect(deliveredMonth({ solvedAt: null, closedAt: '2026-12-10T15:00:00Z' })).toBe('2026-12');
    expect(deliveredMonth({ solvedAt: null, closedAt: null })).toBeNull();
  });
});
