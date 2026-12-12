import { describe, expect, it } from 'vitest';
import { recurringFranchises } from '../src/services/commitmentControl';

describe('franquia mensal dos recorrentes', () => {
  it('linha → produto da versão (nº do item ou descrição) → contratado ÷ meses', () => {
    const lines = [
      { id: 'a', itemNumber: '64', description: 'Manutenção 6 fibras', classification: 'recorrente', qty4: 1_260_000 * 10_000, monthlyQty4: null },
      { id: 'b', itemNumber: '9', description: 'Gerenciamento GPON', classification: 'recorrente', qty4: 18_000 * 10_000, monthlyQty4: null },
      { id: 'c', itemNumber: '10', description: 'Outro', classification: 'recorrente', qty4: 240_000, monthlyQty4: null },
      { id: 'd', itemNumber: '11', description: 'Link', classification: 'recorrente', qty4: 120_000, monthlyQty4: 10_000 },
      { id: 'e', itemNumber: '1', description: 'OLT', classification: 'fornecimento', qty4: 10_000, monthlyQty4: null },
    ];
    const items = [{ itemNumber: '64', description: 'x', qty: 105_000, kind: 'recorrente' }, { description: 'gerenciamento gpon ', qty: 1_500, recurring: true }];
    const fr = recurringFranchises(lines, items, 24);
    expect(Object.fromEntries(fr)).toEqual({ a: 1_050_000_000, b: 15_000_000, c: 10_000, d: 10_000 });
  });
});
