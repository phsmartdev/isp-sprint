import { describe, expect, it } from 'vitest';
import type { EconResult } from '@isp/domain';
import { acceptedProposalAmounts, suggestedHistoryAmounts } from '../src/services/acceptedProposals';

describe('valores do histórico de propostas aceitas', () => {
  const recurring = { basketKind: 'recorrencia', dealKind: 'recorrencia', qtyMilli: 1000, unitCents: 50000, discountCents: 1000, surchargeCents: 0, priceDefined: true };
  const installation = { ...recurring, basketKind: 'servico', unitCents: 10000, discountCents: 0 };

  it('separa mensalidades e cobranças únicas pelo preço aceito', () => {
    const result = { deal: { cells: [{ ritmo: 'mensal', proposedCents: 60000 }, { ritmo: 'unico', proposedCents: 20000 }] } } as EconResult;
    expect(acceptedProposalAmounts(result, [], 99999)).toEqual({ monthlyCents: 60000, oneTimeCents: 20000, recordedCents: null });
  });

  it('usa os itens com preço definido e mantém o desconto', () => {
    expect(acceptedProposalAmounts(null, [recurring, installation], null)).toEqual({ monthlyCents: 49000, oneTimeCents: 10000, recordedCents: null });
  });

  it('preserva zero explícito e deixa preço sugerido fora do histórico', () => {
    const suggestion = { mode: 'recorrente', decision: { basis: 'sugerido', priceCents: 90000 } } as EconResult;
    expect(acceptedProposalAmounts(suggestion, [], 90000)).toEqual({ monthlyCents: null, oneTimeCents: null, recordedCents: null });
    expect(acceptedProposalAmounts(suggestion, [{ ...recurring, unitCents: 0, discountCents: 0 }], null).monthlyCents).toBe(0);
    expect(acceptedProposalAmounts(suggestion, [recurring, { ...recurring, priceDefined: false }], null).monthlyCents).toBeNull();
  });

  it('mostra valor legado sem inferir sua periodicidade', () => {
    expect(acceptedProposalAmounts(null, [], 30000)).toEqual({ monthlyCents: null, oneTimeCents: null, recordedCents: 30000 });
  });

  it('mantém a mensalidade negociada mesmo sem preço para a instalação', () => {
    const result = { deal: { cells: [{ ritmo: 'mensal', proposedCents: 60000 }, { ritmo: 'unico', proposedCents: null }], suggested: { mensal: 50000, unico: 20000 } } } as EconResult;
    expect(acceptedProposalAmounts(result, [], null)).toEqual({ monthlyCents: 60000, oneTimeCents: null, recordedCents: null });
    expect(suggestedHistoryAmounts(result)).toEqual({ suggestedMonthlyCents: 50000, suggestedOneTimeCents: 20000 });
  });
});
