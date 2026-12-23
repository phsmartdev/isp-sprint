import { describe, expect, it } from 'vitest';
import { checkExpired, evidenceMissing, purchaseAmount } from './budgetEvidence';
describe('evidências do orçamento', () => {
  it('enviada, validada e exceção não são falta; pendente e recusada são', () => { expect((['pendente', 'enviada', 'validada', 'recusada', 'excecao'] as const).filter(evidenceMissing)).toEqual(['pendente', 'recusada']); });
  it('o valor da compra é o da cotação escolhida, e a conferência cai só se ele subir', () => {
    expect(purchaseAmount({ estimatedCents: 100, quotes: [{ amountCents: 90, chosen: false }] })).toBe(100); expect(purchaseAmount({ estimatedCents: 100, quotes: [{ amountCents: 120, chosen: true }] })).toBe(120);
    expect([checkExpired(100, 120), checkExpired(100, 100), checkExpired(100, 80), checkExpired(null, 500)]).toEqual([true, false, false, false]);
  });
});
