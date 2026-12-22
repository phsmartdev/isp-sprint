import { addMonths } from './contracts';
import type { EconResult } from './finance';

export const DEFAULT_COMPANY_OVERHEAD_MONTHLY_CENTS = 80_000;
export const BUSINESS_HORIZONS = [12, 24, 36] as const;
export type BusinessHorizon = typeof BUSINESS_HORIZONS[number];
export type BusinessMonth = { month: string; date?: string; confirmed?: boolean; revenueCents: number; costCents: number | null; volume?: { recoveryCents: number; profitTaxBp: number } };
export type BusinessProjection = { id: string; months: BusinessMonth[] };

export function businessMonths(start: string, horizon: number) {
  return Array.from({ length: horizon }, (_, i) => addMonths(`${start.slice(0, 7)}-01`, i).slice(0, 7));
}

export function distributedCents(total: number, count: number, index: number) {
  return Math.round(total * (index + 1) / count) - Math.round(total * index / count);
}

export function businessSummary(projections: BusinessProjection[], companyOverheadCents = 0) {
  let revenueCents = 0, coveredRevenueCents = 0, costCents = 0, positiveCents = 0, deficitCents = 0, coveredContracts = 0, contractsWithCost = 0, knownMonths = 0;
  for (const { months } of projections) {
    let result = 0;
    if (months.some((m) => m.costCents !== null)) contractsWithCost++;
    if (months.every((m) => m.costCents !== null)) coveredContracts++;
    for (const month of months) {
      revenueCents += month.revenueCents;
      if (month.costCents === null) continue;
      knownMonths++;
      coveredRevenueCents += month.revenueCents;
      costCents += month.costCents;
      result += month.revenueCents - month.costCents;
    }
    positiveCents += Math.max(0, result);
    deficitCents += Math.max(0, -result);
  }
  const hasCostBasis = knownMonths > 0 || (!projections.length && companyOverheadCents > 0);
  const resultCents = hasCostBasis ? coveredRevenueCents - costCents - companyOverheadCents : null;
  return { revenueCents, coveredRevenueCents, costCents: hasCostBasis ? costCents + companyOverheadCents : null, companyOverheadCents, resultCents,
    positiveCents, deficitCents, contracts: projections.length, coveredContracts, contractsWithCost,
    marginPct: resultCents !== null && coveredRevenueCents > 0 ? resultCents / coveredRevenueCents * 100 : null };
}

export type BusinessSummary = ReturnType<typeof businessSummary>;

export const MAX_BUSINESS_LINKS = 10_000;

type LinkMonth = { netCents: number; operatingPerLinkCents: number; recoveryCents: number; profitTaxBp: number };

/** Mantém os centavos da projeção de um link e reaplica IR/CSLL sobre o resultado mensal positivo do conjunto. */
export function businessLinkImpact(months: LinkMonth[], quantity: number) {
  return months.reduce((total, month) => {
    const one = month.operatingPerLinkCents - month.recoveryCents;
    const volume = quantity * month.operatingPerLinkCents - month.recoveryCents;
    const extraTax = (Math.max(0, volume) - Math.max(0, one)) * month.profitTaxBp / 10_000;
    return total + month.netCents + volume - one - extraTax;
  }, 0);
}

export function businessLinkVolume(before: BusinessSummary, rows: BusinessMonth[]) {
  const months = rows.flatMap((row) => {
    if (!row.volume || row.costCents == null) return [];
    const { recoveryCents, profitTaxBp } = row.volume;
    const netCents = row.revenueCents - row.costCents;
    const operating = netCents > 0 ? Math.round(netCents / (1 - profitTaxBp / 10_000)) : netCents;
    return [{ netCents, operatingPerLinkCents: operating + recoveryCents, recoveryCents, profitTaxBp }];
  });
  if (!months.length || months.length !== rows.length) return null;
  const contributionCents = businessLinkImpact(months, 1);
  let circuitsToPositive = null;
  let circuitsToCoverOverhead = null;
  let impact = contributionCents;
  for (let quantity = 1; quantity <= MAX_BUSINESS_LINKS; quantity++) {
    if (before.resultCents != null && Math.round(before.resultCents + impact) > 0) circuitsToPositive ??= quantity;
    if (Math.round(impact) >= before.companyOverheadCents) circuitsToCoverOverhead ??= quantity;
    if ((before.resultCents == null || circuitsToPositive != null) && circuitsToCoverOverhead != null) break;
    const next = businessLinkImpact(months, quantity + 1);
    // O IR/CSLL sobre o lucro pode reduzir o ganho incremental quando o volume aumenta.
    if (next <= impact) break;
    impact = next;
  }
  return { months, contributionCents, circuitsToPositive, circuitsToCoverOverhead,
    sharedInvestmentCents: months.reduce((total, month) => total + month.recoveryCents, 0),
    additionalLinkCents: Math.round(businessLinkImpact(months, 2) - contributionCents) };
}

export type BusinessLinkVolume = NonNullable<ReturnType<typeof businessLinkVolume>>;
export type BusinessPart = {
  monthly: boolean; months: number; offset: number; priceCents: number; revenueCents: number; netCents: number;
  items: string[]; revenueFlow?: number[]; netFlow?: number[]; termMonths?: number;
  recoveryMonths?: number;
  volume?: { amortizationCents: number; profitTaxBp: number };
  phaseFlow?: { first: { revenue: number; net: number }; afterFrom: number };
};

type PartSource = Pick<EconResult, 'priceCents' | 'priceSource' | 'mode' | 'term' | 'statement' | 'items' | 'fiscal' | 'recommendation' | 'investmentCents'>;
const safeCents = (c: unknown): c is number => typeof c === 'number' && Number.isSafeInteger(c);

/**
 * Apenas interpreta fotografias do motor. Para seções antigas, reparte o ajuste entre a DRE das seções
 * e o resultado líquido consolidado pela receita de cada seção, preservando o resultado oficial total.
 */
export function businessParts(result: EconResult | null): { parts: BusinessPart[] } | { pending: 'price' | 'economics' } {
  if (!result) return { pending: 'economics' };
  if (result.sections?.length) {
    const sections = result.sections;
    if (sections.some((s) => s.priceSource !== 'informado' || s.priceCents == null)) return { pending: 'price' };
    const total = result.sectionsOverview?.total.revenue;
    const margin = result.sectionsOverview?.netMarginPct;
    if (!total || margin == null || !Number.isFinite(margin) || sections.some((s) => !safeCents(s.contract.result) || !safeCents(s.contract.revenue))) return { pending: 'economics' };
    const adjustment = Math.round(total * margin / 100) - sections.reduce((sum, s) => sum + s.contract.result, 0);
    let revenue = 0;
    return { parts: sections.map((s) => {
      const before = Math.round(adjustment * revenue / total);
      revenue += s.contract.revenue;
      return { monthly: s.monthly, months: s.monthly ? s.months : 1, offset: s.monthly ? 0 : s.receiveMonth,
        priceCents: s.priceCents!, revenueCents: s.contract.revenue,
        netCents: s.contract.result + Math.round(adjustment * revenue / total) - before,
        items: sections.length === 1 ? result.items.map((i) => i.description) : [],
        revenueFlow: s.monthly && s.revenueFlow?.[0] === 0 ? s.revenueFlow.slice(1, s.months + 1) : undefined };
    }) };
  }
  if (result.deal?.cells.some((cell) => cell.proposedCents == null)) return { pending: 'price' };
  const candidates = result.deal?.cells.length
    ? result.deal.cells.map((cell) => cell.proposedResult ?? null)
    : [result.proposedResult ?? (result.decision?.basis === 'proposto' && result.priceSource !== 'sugerido' ? result : null)];
  if (candidates.some((p) => p == null || p.priceCents == null)) return { pending: result.deal?.cells.length ? 'economics' : 'price' };
  const parts: BusinessPart[] = [];
  for (const part of candidates as PartSource[]) {
    const monthly = part.mode === 'recorrente';
    const statement = monthly ? part.statement?.total : part.statement?.total ?? part.statement?.month;
    if (!statement || !safeCents(statement.revenue) || !safeCents(statement.net) || (monthly && !(part.term?.N > 0))) return { pending: 'economics' };
    const months = monthly ? part.term.N : 1;
    const rows = part.statement?.month && Array.from({ length: months }, (_, i) =>
      part.statement!.after && part.statement!.afterFrom && i + 1 >= part.statement!.afterFrom ? part.statement!.after : part.statement!.month);
    const exact = rows && rows.reduce((sum, row) => sum + row.revenue, 0) === statement.revenue
      && rows.every((row) => row.net != null) && rows.reduce((sum, row) => sum + (row.net ?? 0), 0) === statement.net;
    const { month: first, after, afterFrom } = part.statement ?? {};
    const phaseFlow = monthly && first && after && afterFrom != null && Number.isInteger(afterFrom)
      && afterFrom > 1 && afterFrom <= months && safeCents(first.net) && safeCents(after.net)
      ? { first: { revenue: first.revenue, net: first.net }, afterFrom }
      : undefined;
    const recoveryMonths = monthly && (first?.amortization ?? 0) > 0
      ? phaseFlow ? phaseFlow.afterFrom - 1 : part.term.D > 0 ? Math.min(part.term.D, months) : undefined
      : undefined;
    const profitTaxPct = part.recommendation?.params.incomeTaxPct;
    const profitTaxBp = part.fiscal?.profitTaxBp ?? (profitTaxPct == null ? null : Math.round(profitTaxPct * 100));
    const amortizationCents = statement.amortization;
    const volume = monthly && safeCents(profitTaxBp) && profitTaxBp >= 0 && profitTaxBp < 10_000
      && safeCents(amortizationCents) && (amortizationCents > 0 ? recoveryMonths != null : amortizationCents === 0 && part.investmentCents === 0)
      ? { amortizationCents, profitTaxBp } : undefined;
    parts.push({ monthly, months, offset: monthly ? 0 : part.term?.d ?? 0,
      priceCents: part.priceCents!, revenueCents: statement.revenue, netCents: statement.net,
      termMonths: monthly ? part.term.termMonths ?? months : undefined,
      revenueFlow: exact ? rows.map((r) => r.revenue) : undefined, netFlow: exact ? rows.map((r) => r.net!) : undefined,
      phaseFlow,
      recoveryMonths,
      volume,
      items: (part.items ?? []).map((i) => i.description) });
  }
  return { parts };
}

export function businessPartMonths(part: BusinessPart, start: string, options?: { useRecordedPhases?: boolean }): BusinessMonth[] {
  const series = part.revenueFlow;
  const exact = series?.length === part.months && series.every(safeCents) && series.reduce((a, b) => a + b, 0) === part.revenueCents;
  const phase = options?.useRecordedPhases && !part.netFlow ? part.phaseFlow : undefined;
  const recoveryMonths = phase ? phase.afterFrom - 1 : 0;
  const remainingMonths = part.months - recoveryMonths;
  const remainingRevenue = part.revenueCents - (phase?.first.revenue ?? 0) * recoveryMonths;
  const remainingNet = part.netCents - (phase?.first.net ?? 0) * recoveryMonths;
  return businessMonths(addMonths(`${start.slice(0, 7)}-01`, part.offset), part.months).map((month, i) => {
    const inRecovery = phase && i < recoveryMonths;
    const revenueCents = exact ? series[i]! : inRecovery ? phase.first.revenue
      : distributedCents(remainingRevenue, remainingMonths, i - recoveryMonths);
    const netCents = part.netFlow?.[i] ?? (inRecovery ? phase.first.net
      : distributedCents(remainingNet, remainingMonths, i - recoveryMonths));
    const volume = part.volume && {
      profitTaxBp: part.volume.profitTaxBp,
      recoveryCents: part.recoveryMonths != null && i < part.recoveryMonths
        ? distributedCents(part.volume.amortizationCents, part.recoveryMonths, i) : 0,
    };
    return { month, date: addMonths(start, part.offset + i), revenueCents, volume,
      costCents: revenueCents - netCents };
  });
}

export function businessScenario(base: BusinessProjection[], proposed: BusinessMonth[], options: {
  replaces?: string; addsTo?: string; start: string; confirmedCents?: number; fullRevenue?: number; companyOverheadCents?: number;
}) {
  const confirmed = options.confirmedCents ?? 0;
  const revenue = options.fullRevenue ?? proposed.reduce((sum, m) => sum + m.revenueCents, 0);
  const remaining = Math.max(0, revenue - confirmed);
  const fractions = (n: number) => confirmed > 0 && revenue > 0 ? Math.round(n * remaining / revenue) : n;
  let revenueSoFar = 0, costSoFar = 0;
  const increment = remaining === 0 && confirmed > 0 ? [] : proposed.map((m) => {
    const priorRevenue = fractions(revenueSoFar), priorCost = fractions(costSoFar);
    revenueSoFar += m.revenueCents;
    costSoFar += m.costCents ?? 0;
    return { ...m, revenueCents: fractions(revenueSoFar) - priorRevenue, costCents: m.costCents == null ? null : fractions(costSoFar) - priorCost };
  });
  const afterRows = base.map((r) => r.id === options.replaces
    ? { ...r, months: r.months.filter((m) => m.confirmed || (options.start.length === 7 ? m.month : m.date ?? `${m.month}-01`) < options.start) } : r)
    .filter((r) => r.months.length > 0);
  if (increment.length) {
    const id = options.replaces ?? options.addsTo;
    const index = afterRows.findIndex((r) => r.id === id);
    if (index >= 0) afterRows[index] = { id: id!, months: [...afterRows[index]!.months, ...increment] };
    else afterRows.push({ id: id ?? 'opportunity', months: increment });
  }
  const before = businessSummary(base, options.companyOverheadCents), after = businessSummary(afterRows, options.companyOverheadCents);
  const beforeResult = before.contracts ? before.resultCents : -before.companyOverheadCents;
  const afterResult = after.contracts ? after.resultCents : -after.companyOverheadCents;
  return { before, after, resultDeltaCents: beforeResult == null || afterResult == null ? null : afterResult - beforeResult,
    marginDeltaPp: before.marginPct == null || after.marginPct == null ? null : after.marginPct - before.marginPct,
    confirmedCents: Math.min(revenue, confirmed) };
}
