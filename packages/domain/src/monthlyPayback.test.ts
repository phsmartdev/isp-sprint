import { describe, expect, it } from 'vitest';
import { b2gFromEconomics } from './b2gViability';
import { econMemory, econPaybackErrors, econPaybackLimit, emptyEconInput, financeEngine, financeEngineDetailed, type DealKind, type EconSettings } from './finance';

const settings: EconSettings = {
  marginTargetBp: 0, marginSuggestedBp: 3500, tmaMonthlyBp: 10,
  commissionBp: 0, lossPrivateBp: 100, lossPublicBp: 100, badDebtBp: 100,
  contingencyCapexBp: 200, contingencyOpexBp: 500, serviceCostBp: 3500,
  overheadBp: 0, incomeTaxBp: 757, paybackMaxPrivate: 6, paybackMaxPublic: 12,
  blockOutsidePolicy: true, netMarginTargetBp: 2000, netMarginMinBp: 900, netMarginMaxBp: 9900,
};
function scenario(D = 6, serviceCostBp = 3500, kind: DealKind = 'recorrencia') {
  return {
    publicSector: false, settings: { ...settings, serviceCostBp },
    input: { ...emptyEconInput(), mode: kind === 'servico' ? 'pontual' as const : 'recorrente' as const,
      termMonths: 12, paybackMonths: D,
      capex: [{ description: 'Investimento', kind, qtyMilli: 1000, unitCents: 800000 }],
      opex: kind === 'servico' ? [] : [{ description: 'Operação', qtyMilli: 1000, unitCents: 10000 }] },
    items: [{ description: 'Link', kind, priceDefined: false, revenueCents: 0,
      doc: { name: 'NFCOM', percentBp: 2465, fixedCents: 0, complete: true } }],
  };
}
describe('preço mensal: caixa, inferência e margem negociada', () => {
  it('usa a margem do setor nas simulações e respeita a recomendação das versões anteriores', () => {
    const args = scenario();
    const input = { ...args.input, termMonths: 36, priceCents: null };
    const configured = { ...args.settings, netMarginTargetPrivateBp: 3000 };
    const legacy = financeEngine({ ...args, input });
    const privateCase = financeEngine({ ...args, input, settings: configured });
    const publicCase = financeEngine({ ...args, input, settings: configured, publicSector: true });
    expect(legacy.targetNetMarginPct).toBe(20);
    expect(publicCase.targetNetMarginPct).toBe(20);
    expect(privateCase.targetNetMarginPct).toBe(30);
    expect(privateCase.netTargetPriceCents!).toBeGreaterThan(publicCase.netTargetPriceCents!);
    expect(financeEngineDetailed({ ...args, input, settings: configured }).result.targetNetMarginPct).toBe(30);
    const override = { ...input, baskets: { implantacao: { netTargetBp: 2500 } } };
    expect(financeEngine({ ...args, input: override, settings: configured }).targetNetMarginPct).toBe(25);
  });
  it('usa a política por vigência no cálculo e na validação das negociações mensais', () => {
    const base = scenario();
    const policy: EconSettings = {
      ...base.settings,
      paybackByTerm: { 12: { private: 6, public: 8 }, 24: { private: 9, public: 12 }, 36: { private: 10, public: 16 } },
    };
    expect([23, 24, 35, 36].map((termMonths) => econPaybackLimit({ termMonths }, policy, true))).toEqual([8, 12, 12, 16]);
    expect(econPaybackLimit({ termMonths: 4 }, policy, true)).toBe(4);
    const input = { ...base.input, termMonths: 36, paybackMonths: null };
    const capped = { ...policy, horizonMaxMonths: 13 };
    const result = financeEngine({ ...base, input, publicSector: true, settings: capped });
    expect(result.term).toMatchObject({ N: 13, D: 13, Dalvo: 13 });
    expect(econPaybackErrors({ ...input, paybackMonths: 14 }, capped, true)).toHaveLength(1);
    expect(econPaybackErrors({ ...input, paybackMonths: 13 }, capped, true)).toHaveLength(0);
  });
  it.each([1, 2, 3, 6, 12])('sugerido respeita a margem base e recupera o investimento no teto de %i meses', (D) => {
    const args = scenario(D);
    const result = financeEngine(args);
    expect(result.decision!.netMarginPct!).toBeGreaterThanOrEqual(19.99);
    expect(result.kpi!.paybackMonths!).toBeLessThanOrEqual(result.term.D + 0.0001);
    if (!result.paybackAdjusted) expect(result.decision!.netMarginPct!).toBeCloseTo(20, 2);
    const products = b2gFromEconomics(args, undefined, result);
    expect(products.recorrente!.lines[0]!.suggestedCents).toBe(result.suggestedCents);
    expect(products.recorrente!.lines[0]!.paybackMonths).toBeCloseTo(result.kpi!.paybackMonths!, 4);
    expect(products.global.netPct).toBeCloseTo(result.decision!.netMarginPct!, 2);
  });
  it('margem contratual é a base; encurtar o teto eleva a mensalidade constante e a margem real', () => {
    const base = financeEngine(scenario(6));
    const fast = financeEngine(scenario(2));
    expect(base.decision!.netMarginPct!).toBeCloseTo(20, 2);
    expect(base.paybackAdjusted).toBe(false);
    expect(base.suggestedCents).toBe(base.netTargetPriceCents);
    expect(fast.suggestedCents!).toBeGreaterThan(base.suggestedCents!);
    expect(fast.suggestedCents!).toBeGreaterThan(fast.netTargetPriceCents!);
    expect(fast.paybackAdjusted).toBe(true);
    expect(fast.decision!.netMarginPct!).toBeGreaterThan(20);
    expect(fast.kpi!.paybackMonths!).toBeLessThanOrEqual(2.0001);
    expect(fast.warnings.join(' ')).toContain('mensalidade permanece constante');
    const first = fast.statement!.month.revenue;
    expect(fast.statement!.after!.revenue).toBe(first);
    expect(fast.statement!.total.revenue).toBe(first * fast.term.N);
  });
  it.each(['recorrencia', 'locacao'] as const)('%s: a inferência limitada se repete em todos os meses sem duplicar o investimento inicial', (kind) => {
    const args = scenario(6, 3500, kind), result = financeEngine(args);
    expect(result.initialCents).toBe(816000);
    expect(result.serviceInvestmentCents).toBe(0);
    expect(result.serviceMonthlyCents).toBe(200000);
    expect(result.serviceMonthlyLimited).toBe(true);
    expect(result.monthlyCostCents).toBe(210500);
    expect(result.opexContingencyCents).toBe(500);
    expect(result.statement!.month.opex).toBe(210500);
    expect(result.statement!.after!.opex).toBe(210500);
    expect(result.statement!.total.opex).toBe(2526000);
    expect(b2gFromEconomics(args, undefined, result).global.costCents).toBe(3342000);
    expect(JSON.stringify(econMemory(result, String))).toContain('com teto mensal aplicado) 200000/mês');
  });
  it.each([
    [999995, 2000, 199999, false],
    [1_000_000, 2000, 200000, false],
    [1_000_005, 2000, 200000, true],
  ])('limita pelo valor inferido para base %i e taxa %i', (unitCents, rate, expected, limited) => {
    const args = scenario(6, rate);
    const result = financeEngine({ ...args, input: { ...args.input, capex: [{ ...args.input.capex[0]!, unitCents }] } });
    expect(result.serviceMonthlyCents).toBe(expected);
    expect(result.serviceMonthlyLimited).toBe(limited);
  });
  it('divide o teto mensal entre Aluguel e Recorrência na mesma negociação', () => {
    const args = scenario(6, 3500);
    const input = {
      ...args.input, scopedBaskets: {},
      capex: [...args.input.capex, { ...args.input.capex[0]!, kind: 'locacao' as const }],
    };
    const result = financeEngine({ ...args, input, items: [...args.items, { ...args.items[0]!, kind: 'locacao' }] });
    expect(result.serviceMonthlyCents).toBe(200000);
    expect(result.deal?.cells.map((cell) => cell.result.serviceMonthlyCents)).toEqual([100000, 100000]);
  });
  it('Serviço único mantém a inferência uma única vez', () => {
    const result = financeEngine(scenario(6, 3500, 'servico'));
    expect(result.initialCents).toBe(1096000);
    expect(result.serviceInvestmentCents).toBe(280000);
    expect(result.serviceMonthlyCents).toBe(0);
    expect(result.monthlyCostCents).toBe(0);
  });
  it('margem da negociação altera o sugerido e é respeitada nos dois motores', () => {
    const a = scenario(6);
    const normal = financeEngine(a);
    const b = { ...a, input: { ...a.input, b2g: { netTargetBp: 3000 } } };
    const changed = financeEngine(b);
    expect(changed.targetNetMarginPct).toBe(30);
    expect(changed.suggestedCents!).toBeGreaterThan(normal.suggestedCents!);
    expect(changed.decision!.netMarginPct).toBeCloseTo(30, 2);
    expect(b2gFromEconomics(b, undefined, changed).global.netPct).toBeCloseTo(30, 2);
  });
  it('alvo volta a ser a margem contratual e a inferência usa o percentual configurado, inclusive zero', () => {
    for (const serviceCostBp of [3500, 2700, 0]) {
      const a = scenario(6, serviceCostBp);
      const r = financeEngine(a);
      expect(r.serviceCostBp).toBe(serviceCostBp);
      expect(r.serviceMonthlyCents).toBe(Math.min(Math.round(800000 * serviceCostBp / 10000), 200000));
      expect(r.decision!.netMarginPct!).toBeGreaterThanOrEqual(19.99);
      expect(r.kpi!.paybackMonths!).toBeLessThanOrEqual(6.0001);
      if (!r.paybackAdjusted) expect(r.decision!.netMarginPct!).toBeCloseTo(20, 2);
      const proposed = financeEngine({ ...a, input: { ...a.input, priceCents: 400000 } });
      expect(proposed.proposedResult!.serviceMonthlyCents).toBe(r.serviceMonthlyCents);
      expect(proposed.suggestedCents).toBe(r.suggestedCents);
      expect(proposed.warnings.filter((w) => w.includes('teto de payback'))).toEqual(r.warnings.filter((w) => w.includes('teto de payback')));
    }
  });
  it('API deve rejeitar o prazo acima do teto privado ou público, inclusive por cesta', () => {
    const a = scenario(7);
    expect(econPaybackErrors(a.input, settings, false)).toHaveLength(1);
    expect(econPaybackErrors(a.input, settings, true)).toEqual([]);
    expect(econPaybackErrors({ ...a.input, paybackMonths: null, baskets: { implantacao: { paybackMonths: 7 } } }, settings, false)).toHaveLength(1);
    expect(econPaybackErrors({ ...a.input, paybackMonths: 13, termMonths: 24 }, settings, true)).toHaveLength(1);
    expect(financeEngine(a).term.D).toBe(6);
    expect(financeEngine({ ...a, publicSector: true }).term.D).toBe(7);
  });
  it('preço informado continua sendo analisado, mesmo quando não atende ao payback', () => {
    const a = scenario(2, 0);
    const r = financeEngine({ ...a, input: { ...a.input, priceCents: 148869 } });
    expect(r.decision!.priceCents).toBe(148869);
    expect(r.decision!.paybackMonths == null || r.decision!.paybackMonths > 2).toBe(true);
    expect(r.decision!.paybackNetMarginPct!).toBeLessThan(0);
    expect(r.suggestedCents!).toBeGreaterThan(r.decision!.priceCents!);
  });
});
