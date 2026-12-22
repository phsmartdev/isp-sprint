import { describe, expect, it } from 'vitest';
import { BUSINESS_HORIZONS, DEFAULT_COMPANY_OVERHEAD_MONTHLY_CENTS, businessLinkImpact, businessLinkVolume, businessMonths, businessPartMonths, businessParts, businessScenario, businessSummary } from './businessHealth';
import { emptyEconInput, financeEngine, type EconResult, type EconSettings } from './finance';

describe('Saúde do negócio', () => {
  it('divide a implantação, encontra a quantidade mínima e aplica IR/CSLL ao lucro do conjunto', () => {
    const before = businessSummary([], 10);
    const row = { month: '2026-12', revenueCents: 100, costCents: 130, volume: { recoveryCents: 50, profitTaxBp: 1000 } };
    const links = businessLinkVolume(before, [row]);
    expect(links).toMatchObject({ contributionCents: -30, sharedInvestmentCents: 50, circuitsToCoverOverhead: 4, circuitsToPositive: 4 });
    expect([1, 3, 4, 7].map(n => businessLinkImpact(links!.months, n))).toEqual([-30, 9, 27, 81]);
    expect(businessLinkVolume(businessSummary([]), [row])?.circuitsToPositive).toBeNull();
  });

  it('compartilha a implantação, mas volume não compensa um custo recorrente maior que a receita líquida', () => {
    const before = businessSummary([{ id: 'carteira', months: [{month: '2026-12', revenueCents: 1_159_000, costCents: 0}] }]);
    const rows = Array.from({ length: 12 }, () => ({ month: '2026-12', revenueCents: 500_000, costCents: 606_143,
      volume: { recoveryCents: 84_243, profitTaxBp: 768 } }));
    const links = businessLinkVolume(before, rows);
    expect(links).toMatchObject({ contributionCents: -1_273_716, sharedInvestmentCents: 1_010_916,
      additionalLinkCents: -262_800, circuitsToPositive: null });
    expect(before.resultCents! + businessLinkImpact(links!.months, 7)).toBe(-1_691_516);
  });

  it('compara cestas mensais e pontuais no mesmo horizonte, exigindo preço em todas', () => {
    const deal = { deal: { cells: [
      { proposedCents: 100, proposedResult: { mode: 'recorrente', priceCents: 100, term: { N: 2, d: 0 }, statement: { month: { revenue: 100, net: 20 }, total: { revenue: 200, net: 40 } }, items: [] } },
      { proposedCents: 50, proposedResult: { mode: 'pontual', priceCents: 50, term: { N: 1, d: 1 }, statement: { total: { revenue: 50, net: 10 } }, items: [] } },
    ] } } as unknown as EconResult;
    const source = businessParts(deal);
    expect(source).toHaveProperty('parts');
    if (!('parts' in source)) throw new Error('cestas sem projeção');
    const rows = source.parts.flatMap((p) => businessPartMonths(p, '2026-12-01'));
    expect(rows.map(({ month, revenueCents }) => [month, revenueCents])).toEqual([['2026-12', 100], ['2027-01', 100], ['2027-01', 50]]);
    expect(businessScenario([], rows, { start: '2026-12', companyOverheadCents: 20 })).toMatchObject({ resultDeltaCents: 50, after: { resultCents: 30 } });
    deal.deal!.cells[1]!.proposedCents = null;
    expect(businessParts(deal)).toEqual({ pending: 'price' });
  });
  it('pondera a margem pela receita coberta e conserva resultado positivo e déficit separadamente', () => {
    const summary = businessSummary([
      { id: 'a', months: [{ month: '2026-12', revenueCents: 1000, costCents: 600 }, { month: '2027-01', revenueCents: 300, costCents: null }] },
      { id: 'b', months: [{ month: '2026-12', revenueCents: 500, costCents: 600 }] },
    ]);
    expect(summary).toMatchObject({ revenueCents: 1800, coveredRevenueCents: 1500, costCents: 1200,
      resultCents: 300, marginPct: 20, positiveCents: 400, deficitCents: 100, contractsWithCost: 2, coveredContracts: 1 });
    expect(businessSummary([{ id: 'zero', months: [{ month: '2026-12', revenueCents: 0, costCents: 500 }] }]))
      .toMatchObject({ resultCents: -500, marginPct: null });
    expect(businessSummary([])).toMatchObject({ revenueCents: 0, resultCents: null, marginPct: null });
  });

  it.each(BUSINESS_HORIZONS)('distribui centavos em %s competências sem perder o total', (months) => {
    const series = businessPartMonths({ monthly: true, months, offset: 0, priceCents: 1000,
      revenueCents: 1000 * months + 1, netCents: 101, items: [] }, '2026-12-31');
    expect(series.map((r) => r.month)).toEqual(businessMonths('2026-12', months));
    expect(series[2]!.date).toBe('2027-02-28');
    expect(businessSummary([{ id: 'a', months: series }])).toMatchObject({ revenueCents: 1000 * months + 1, resultCents: 101 });
  });

  it('aplica a estrutura uma vez por mês ao mesmo horizonte com e sem a oportunidade', () => {
    const monthly = DEFAULT_COMPANY_OVERHEAD_MONTHLY_CENTS;
    const month = { month: '2026-12', revenueCents: 100_000, costCents: 40_000 };
    const base = [{ id: 'a', months: [month] }, { id: 'b', months: [month] }];
    const overhead = 12 * monthly;
    expect(businessSummary(base, monthly)).toMatchObject({ contracts: 2, costCents: 160_000, resultCents: 40_000 });
    expect(businessScenario(base, [month], { start: month.month, companyOverheadCents: overhead })).toMatchObject({
      before: { companyOverheadCents: 960_000, resultCents: -840_000 },
      after: { companyOverheadCents: 960_000, resultCents: -780_000 },
      resultDeltaCents: 60_000,
    });
    expect(businessScenario([], [month], { start: month.month, companyOverheadCents: overhead })).toMatchObject({
      before: { resultCents: -overhead, marginPct: null }, resultDeltaCents: 60_000,
    });
    expect(businessSummary([{ id: 'pending', months: [{ ...month, costCents: null }] }], monthly))
      .toMatchObject({ companyOverheadCents: monthly, resultCents: null });
  });

  it('preserva a cobrança anterior à data efetiva e os pedidos já confirmados em uma renovação', () => {
    const before = [{ id: 'original', months: [
      { month: '2026-12', date: '2026-12-10', revenueCents: 100, costCents: 60 },
      { month: '2027-01', date: '2027-01-10', revenueCents: 100, costCents: 60 },
      { month: '2027-01', date: '2027-01-15', confirmed: true, revenueCents: 50, costCents: 20 },
    ] }];
    const result = businessScenario(before, [{ month: '2026-12', date: '2026-12-11', revenueCents: 500, costCents: 350 }],
      { replaces: 'original', start: '2026-12-11' });
    expect(result.before).toMatchObject({ revenueCents: 250, resultCents: 110 });
    expect(result.after).toMatchObject({ revenueCents: 650, resultCents: 220, contracts: 1 });
    expect(result.resultDeltaCents).toBe(110);
    expect(result.marginDeltaPp).toBeLessThan(0);
  });

  it('exclui o consumo já confirmado e mantém a base intacta', () => {
    const rows = [{ id: 'contrato', months: [{ month: '2026-12', revenueCents: 600, costCents: 420 }] }];
    const proposal = [{ month: '2026-12', revenueCents: 1000, costCents: 700 }];
    const partial = businessScenario(rows, proposal, { start: '2026-12', addsTo: 'contrato', confirmedCents: 600 });
    expect(partial).toMatchObject({ confirmedCents: 600, resultDeltaCents: 120, after: { contracts: 1, revenueCents: 1000, resultCents: 300 } });
    expect(businessScenario(rows, proposal, { start: '2026-12', confirmedCents: 1000 }).after).toEqual(businessSummary(rows));
    expect(businessScenario([], proposal, { start: '2026-12' })).toMatchObject({ resultDeltaCents: 300, marginDeltaPp: null });
  });

  it('reaproveita uma série compatível e exige preço proposto', () => {
    const result = { mode: 'recorrente', priceCents: 100,
      priceSource: 'informado', decision: { basis: 'proposto' }, term: { N: 4, d: 0 },
      statement: { month: { revenue: 100, net: 20 }, after: { revenue: 100, net: 40 }, afterFrom: 3, total: { revenue: 400, net: 120 } },
    } as EconResult;
    const source = businessParts(result);
    expect(source).toMatchObject({ parts: [{ netFlow: [20, 20, 40, 40] }] });
    expect(businessParts({ ...result, priceSource: 'sugerido' })).toEqual({ pending: 'price' });
    expect(businessParts(null)).toEqual({ pending: 'economics' });
  });

  it('usa os valores registrados por fase quando a média espalharia a implantação além da recuperação', () => {
    const result = { mode: 'recorrente', priceCents: 100, priceSource: 'informado', decision: { basis: 'proposto' },
      term: { N: 4 }, statement: { month: { revenue: 100, net: -10 }, after: { revenue: 100, net: 40 },
        afterFrom: 3, total: { revenue: 402, net: 61 } } } as EconResult;
    const source = businessParts(result);
    if (!('parts' in source)) throw new Error('Cesta sem projeção');
    const [part] = source.parts;
    expect(businessPartMonths(part!, '2026-01-01').reduce((sum, m) => sum + m.revenueCents, 0)).toBe(402);
    const rows = businessPartMonths(part!, '2026-01-01', { useRecordedPhases: true });
    expect(rows.map(({ month, costCents }) => [month, costCents])).toEqual([
      ['2026-01', 110], ['2026-02', 110], ['2026-03', 60], ['2026-04', 61],
    ]);
    const summary = businessSummary([{ id: 'link', months: rows }]);
    expect(summary).toMatchObject({ revenueCents: 402, resultCents: 61 });
  });

  it('lê a DRE no preço proposto sem alterar os resultados oficiais do FINANCE-3.1', () => {
    const settings: EconSettings = { marginTargetBp: 2000, netMarginTargetBp: 2000, tmaMonthlyBp: 100, commissionBp: 0,
      lossPrivateBp: 0, lossPublicBp: 0, contingencyCapexBp: 0, contingencyOpexBp: 0, paybackMaxPrivate: 6, paybackMaxPublic: 12,
      overheadBp: 0, incomeTaxBp: 0, blockOutsidePolicy: true };
    const args = { input: { ...emptyEconInput(), mode: 'recorrente' as const, termMonths: 12, priceCents: 200_000,
      capex: [{ description: 'Instalação', qtyMilli: 1000, unitCents: 300_000 }] },
      items: [{ description: 'Link', revenueCents: 200_000, kind: 'recorrencia' as const, doc: { name: 'NF', percentBp: 1500, fixedCents: 0, complete: true } }],
      settings, publicSector: false };
    const result = financeEngine(args);
    const before = structuredClone(result);
    expect(businessParts(result)).toMatchObject({ parts: [{ priceCents: 200_000, revenueCents: 2_400_000 }] });
    expect(result).toEqual(before);
    expect(financeEngine(args)).toEqual(before);
  });
});
