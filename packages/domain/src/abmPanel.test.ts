import { describe, expect, it } from 'vitest';
import { pctOf, strategicFigures, winRate, type PanelOpp } from './abmPanel';

const o = (x: Partial<PanelOpp>): PanelOpp => ({ contactId: 'c', stage: 'proposta', valueCents: 1000, createdAt: '2027-01-05', wonAt: null, lostAt: null, hadContractBefore: false, ...x });
describe('painel ABM', () => {
  it('taxa de ganho só com base; sem base é indisponível, não zero', () => {
    expect(winRate(3, 1)).toBe(75); expect(winRate(0, 0)).toBeNull(); expect(pctOf(1, 3)).toBe(33.3);
  });
  it('pipeline aberto, ganhos do período por aquisição e expansão, perdidos fora do período não contam', () => {
    const r = strategicFigures([
      o({}), o({ valueCents: null }),
      o({ stage: 'ganha', wonAt: '2027-02-01', valueCents: 5000 }), o({ stage: 'ganha', wonAt: '2027-03-01', valueCents: 2000, hadContractBefore: true }),
      o({ stage: 'ganha', wonAt: '2026-12-01' }), o({ stage: 'perdida', lostAt: '2027-01-20' }), o({ stage: 'perdida', lostAt: '2026-11-01' }),
    ], '2027-01-01', '2027-03-31');
    expect(r.pipeline).toEqual({ count: 2, valueCents: 1000, withoutValue: 1 });
    expect(r.won).toMatchObject({ count: 2, valueCents: 7000, byKind: { aquisicao: { count: 1, valueCents: 5000 }, expansao: { count: 1, valueCents: 2000 } } });
    expect(r).toMatchObject({ lost: 1, winRate: 66.7 });
  });
});
