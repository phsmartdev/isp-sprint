import { and, desc, eq, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import {
  addDays, addMonths, businessMonths, businessParts, businessPartMonths, businessSummary, contractValuesFromItems,
  distributedCents, isMeasured, ledgerTotals, type BusinessHorizon, type BusinessMonth, type BusinessPart, type EconResult,
} from '@isp/domain';
import * as s from '../db/schema';
import type { DbOrTx } from '../db/client';
import type { AuthContext } from '../http/context';
import { contractScope } from './contracts';

type Version = typeof s.contractVersions.$inferSelect;
type Estimate = typeof s.businessContractEstimates.$inferSelect;
type Movement = { id: string; contractId: string; opportunityId: string | null; date: string; cents: number };

export function businessPeriod(timezone: string, horizon: BusinessHorizon, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: timezone, year: 'numeric', month: '2-digit' }).formatToParts(now);
  const start = `${parts.find((p) => p.type === 'year')!.value}-${parts.find((p) => p.type === 'month')!.value}`;
  return businessMonths(start, horizon);
}

function group<T>(rows: T[], key: (row: T) => string | null) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    if (id === null) continue;
    const current = map.get(id);
    if (current) current.push(row);
    else map.set(id, [row]);
  }
  return map;
}

function contractPrice(version: Version) {
  const prices = contractValuesFromItems(version.items, version.termMonths);
  return { monthly: version.monthlyCents, once: prices.oneTimeCents };
}

const normalized = (names: string[]) => names.map((name) => name.trim().toLocaleLowerCase('pt-BR')).sort().join('\u001f');
const billingStart = (v: Version) => {
  const date = v.billingStartAt ?? v.activationAt ?? v.startAt;
  return date && v.startAt && v.startAt > date ? v.startAt : date;
};
const effective = (v: Version) => v.effectiveFrom ?? (v.version === 1 ? v.startAt : null) ?? v.createdAt.toISOString().slice(0, 10);
const partAmount = (parts: BusinessPart[], monthly: boolean) => parts.filter((p) => p.monthly === monthly).reduce((sum, p) => sum + p.priceCents, 0);

function matchingParts(v: Version, result: EconResult | null) {
  const source = businessParts(result);
  if (!('parts' in source) || !v.items.length || !billingStart(v)) return [];
  const price = contractPrice(v);
  if (partAmount(source.parts, true) !== price.monthly || partAmount(source.parts, false) !== price.once
    || source.parts.some((p) => p.monthly && (p.termMonths ?? p.months) !== v.termMonths)) return [];
  if (normalized(source.parts.flatMap((p) => p.items)) !== normalized(v.items.map((i) => i.description))) return [];
  const resultItems = result?.deal?.cells.length
    ? result.deal.cells.flatMap((cell) => cell.proposedResult?.items ?? []) : result?.proposedResult?.items ?? result?.items ?? [];
  const contractItems = v.items.map((i) => `${i.description}|${contractValuesFromItems([i], 1).totalCents}`);
  if (normalized(resultItems.map((i) => `${i.description}|${i.revenueCents}`)) !== normalized(contractItems)) return [];
  return source.parts;
}

function calcEstimate(estimate: Estimate, month: string) {
  const serial = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  return distributedCents(estimate.costCents, serial(estimate.toMonth) - serial(estimate.fromMonth) + 1, serial(month) - serial(estimate.fromMonth));
}

export async function businessPortfolio(db: DbOrTx, auth: AuthContext, months: string[]) {
  const first = `${months[0]}-01`, last = addDays(addMonths(`${months.at(-1)}-01`, 1), -1);
  const contracts = await db.select({
    id: s.contracts.id, accountId: s.contracts.contactId, account: s.contacts.name, branchId: s.contracts.branchId,
    branch: s.salesBranches.name, opportunityId: s.contracts.opportunityId, version: s.contracts.currentVersion,
    validatedAt: s.contracts.validatedAt, billingType: s.contracts.billingType, closureAt: s.contracts.closureAt,
    visible: auth.modules.contratos ? sql<boolean>`(${contractScope(auth)})` : sql<boolean>`false`,
  }).from(s.contracts)
    .innerJoin(s.contacts, and(eq(s.contacts.id, s.contracts.contactId), eq(s.contacts.tenantId, auth.tenantId)))
    .leftJoin(s.salesBranches, and(eq(s.salesBranches.id, s.contracts.branchId), eq(s.salesBranches.tenantId, auth.tenantId)))
    .where(and(eq(s.contracts.tenantId, auth.tenantId), isNotNull(s.contracts.validatedAt), ne(s.contracts.stage, 'arquivado')));
  const ids = contracts.map((c) => c.id);
  if (!ids.length) return { entries: [], confirmed: [] as Movement[], contractedOpportunityIds: [] as (string | null)[], visibleContractIds: [] as string[] };
  const versionRows = await db.select().from(s.contractVersions)
    .where(and(eq(s.contractVersions.tenantId, auth.tenantId), inArray(s.contractVersions.contractId, ids))).orderBy(desc(s.contractVersions.version));
  const ledger = await db.select().from(s.contractLedger)
    .where(and(eq(s.contractLedger.tenantId, auth.tenantId), inArray(s.contractLedger.contractId, ids)));
  const measurements = await db.select({
    id: s.contractMeasurements.id, contractId: s.contractMeasurements.contractId, opportunityId: s.contractMeasurements.opportunityId,
    date: sql<string>`coalesce(${s.contractMeasurements.invoiceDate}::text, ${s.contractMeasurements.competence} || '-01')`,
    cents: sql<number>`sum(round(${s.contractMeasurementItems.qty4}::numeric * ${s.contractMeasurementItems.price4} / 1000000))`.mapWith(Number),
  }).from(s.contractMeasurements)
      .innerJoin(s.contractMeasurementItems, and(eq(s.contractMeasurementItems.measurementId, s.contractMeasurements.id), eq(s.contractMeasurementItems.tenantId, auth.tenantId)))
      .innerJoin(s.contractLines, and(eq(s.contractLines.id, s.contractMeasurementItems.lineId), eq(s.contractLines.tenantId, auth.tenantId), eq(s.contractLines.contractId, s.contractMeasurements.contractId)))
      .innerJoin(s.contracts, and(eq(s.contracts.id, s.contractMeasurements.contractId), eq(s.contracts.tenantId, auth.tenantId)))
      .where(and(eq(s.contractMeasurements.tenantId, auth.tenantId), inArray(s.contractMeasurements.contractId, ids),
        eq(s.contractMeasurements.superseded, false), inArray(s.contractMeasurements.status, ['atestada', 'faturada']),
        ne(s.contractLines.classification, 'recorrente'),
        or(ne(s.contracts.billingType, 'recorrente'), ne(s.contractLines.classification, 'fornecimento'))))
    .groupBy(s.contractMeasurements.id);
  const estimateRows = versionRows.length ? await db.select({
    estimate: s.businessContractEstimates, responsible: s.users.name,
  }).from(s.businessContractEstimates)
    .leftJoin(s.users, and(eq(s.users.id, s.businessContractEstimates.createdBy), eq(s.users.tenantId, auth.tenantId)))
    .where(and(eq(s.businessContractEstimates.tenantId, auth.tenantId), inArray(s.businessContractEstimates.contractVersionId, versionRows.map((v) => v.id))))
    .orderBy(desc(s.businessContractEstimates.createdAt), desc(s.businessContractEstimates.id)) : [];
  const estimatesByVersion = group(estimateRows, (row) => row.estimate.contractVersionId);
  const activeContracts = new Map(contracts.map((c) => [c.id, c]));
  const ledgerByContract = group(ledger, (l) => l.contractId);
  const ledgerById = new Map(ledger.map((l) => [l.id, l]));
  const movementKey = (m: Movement) => m.opportunityId ? `${m.contractId}:${m.opportunityId}` : null;
  const measured = new Map([...group(measurements, movementKey)].map(([key, rows]) => [key, rows.reduce((sum, m) => sum + m.cents, 0)]));
  const movements = new Map<string, Movement>();
  const billedKeys = new Set(ledger.filter((l) => l.kind === 'faturamento' && l.opportunityId).map((l) => `${l.contractId}:${l.opportunityId}`));
  for (const row of ledger) {
    if (row.kind === 'credito') continue;
    const type = activeContracts.get(row.contractId)?.billingType;
    const original = row.kind === 'estorno' && row.reversesId ? ledgerById.get(row.reversesId) : row;
    const opportunityId = original?.opportunityId ?? row.opportunityId;
    const key = `${row.contractId}:${opportunityId}`;
    if (!original) continue;
    if (type === 'frequente' && original.kind !== 'faturamento') continue;
    if ((type === 'recorrente' || type === 'hibrido') && original.kind === 'faturamento') continue;
    if (original.kind !== 'faturamento' && opportunityId && billedKeys.has(key) && type !== 'recorrente' && type !== 'hibrido') continue;
    const id = original.id;
    const prev = movements.get(id);
    movements.set(id, { id, contractId: row.contractId, opportunityId, date: original.occurredOn,
      cents: (prev?.cents ?? 0) + (row.kind === 'estorno' ? -row.amountCents : row.amountCents) });
  }
  // Medição e razão podem registrar o mesmo pedido. A medição tem prioridade e o razão só complementa a diferença.
  const confirmed = [...measurements, ...[...movements.values()].sort((a, b) => a.date.localeCompare(b.date)).flatMap((m) => {
    const key = movementKey(m);
    const used = key ? Math.min(Math.max(0, m.cents), measured.get(key) ?? 0) : 0;
    if (key && used) measured.set(key, measured.get(key)! - used);
    return m.cents > used ? [{ ...m, cents: m.cents - used }] : [];
  })].filter((m) => m.cents > 0);
  const movementByContract = group(confirmed.filter((m) => m.date >= first && m.date <= last), (m) => m.contractId);
  const opportunityIds = [...new Set([...contracts.map((c) => c.opportunityId), ...confirmed.map((m) => m.opportunityId)].filter((id): id is string => id !== null))];
  const snapshots = opportunityIds.length ? await db.select({
    opportunityId: s.opportunityEconomicsSnapshots.opportunityId, result: s.opportunityEconomicsSnapshots.result, at: s.opportunityEconomicsSnapshots.createdAt,
  }).from(s.opportunityEconomicsSnapshots)
    .where(and(eq(s.opportunityEconomicsSnapshots.tenantId, auth.tenantId), inArray(s.opportunityEconomicsSnapshots.opportunityId, opportunityIds)))
    .orderBy(desc(s.opportunityEconomicsSnapshots.createdAt), desc(s.opportunityEconomicsSnapshots.id)) : [];
  const snapshotsByOpp = group(snapshots, (s) => s.opportunityId);
  const versionsByContract = group(versionRows, (v) => v.contractId);

  const entries = contracts.flatMap((contract) => {
    const versions = (versionsByContract.get(contract.id) ?? []).filter((v) => v.version <= contract.version).sort((a, b) => effective(b).localeCompare(effective(a)) || b.version - a.version);
    const current = versions.find((v) => v.version === contract.version);
    const original = versions.reduce<Version | undefined>((oldest, v) => !oldest || v.version < oldest.version ? v : oldest, undefined);
    const estimateIds = new Set<string>();
    const rows: BusinessMonth[] = [];
    const projected = new Map<string, { month: string; revenueCents: number; costCents: number | null }[]>();
    let economicMonths = 0, estimateMonths = 0;
    const monthlyBilling = contract.billingType === 'recorrente' || contract.billingType === 'hibrido';
    const scheduleOneTime = contract.billingType === 'recorrente';
    const confirmedOrders = movementByContract.get(contract.id) ?? [];
    for (const month of months) {
      const start = `${month}-01`, end = addDays(addMonths(start, 1), -1);
      const inMonth = confirmedOrders.filter((m) => m.date.startsWith(month));
      // A competência recebe a cobrança que estiver em vigor no dia contratual de faturamento.
      const due = (v: Version) => {
        const firstBill = billingStart(v);
        const lastDay = Number(end.slice(8));
        const day = Math.min(lastDay, v.billingDay ?? Number(firstBill?.slice(8) ?? '01'));
        return [`${month}-${String(day).padStart(2, '0')}`, firstBill ?? start].sort().at(-1)!;
      };
      const billingVersion = versions.find((v) => {
        const date = due(v);
        return date <= end && effective(v) <= date;
      });
      const version = billingVersion ?? versions.find((v) => effective(v) <= end);
      const events: BusinessMonth[] = inMonth.map((m) => {
        const snap = snapshotsByOpp.get(m.opportunityId ?? '')?.[0];
        const proposal = businessParts((snap?.result as EconResult | undefined) ?? null);
        const costCents = 'parts' in proposal && proposal.parts.every((p) => !p.monthly) && partAmount(proposal.parts, false) === m.cents
          ? proposal.parts.reduce((n, p) => n + p.revenueCents - p.netCents, 0) : null;
        return { month, date: m.date, confirmed: true, revenueCents: m.cents, costCents };
      });
      if (monthlyBilling && billingVersion && billingStart(billingVersion)) {
        const date = due(billingVersion);
        const cap = [billingVersion.endAt, contract.closureAt].filter((d): d is string => !!d).sort()[0];
        if (!cap || date <= cap) {
          const starts = billingStart(billingVersion)!;
          const firstBill = billingStart(original ?? billingVersion) ?? starts;
          const price = contractPrice(billingVersion);
          const revenueCents = price.monthly + (scheduleOneTime && month === firstBill.slice(0, 7) ? price.once : 0);
          if (!projected.has(billingVersion.id)) {
            const snapshotAt = billingVersion.version === 1 ? contract.validatedAt! : billingVersion.createdAt;
            const snap = snapshotsByOpp.get(contract.opportunityId ?? '')?.find((x) => x.at <= snapshotAt);
            const parts = matchingParts(billingVersion, (snap?.result as EconResult | undefined) ?? null);
            projected.set(billingVersion.id, parts.filter((p) => p.monthly || scheduleOneTime).flatMap((p) => businessPartMonths(p, starts)));
          }
          const economy = projected.get(billingVersion.id)!.filter((r) => r.month === month);
          const expectedRevenue = economy.reduce((sum, r) => sum + r.revenueCents, 0);
          if (revenueCents || economy.length) events.push({ month, date, revenueCents,
            costCents: economy.length && expectedRevenue === revenueCents ? economy.reduce((sum, r) => sum + r.costCents!, 0) : null });
        }
        const firstBill = billingStart(original ?? billingVersion);
        for (const amendment of versions.filter((v) => scheduleOneTime && v !== original && effective(v).startsWith(month))) {
          const previous = versions.find((v) => effective(v) < effective(amendment) || (effective(v) === effective(amendment) && v.version < amendment.version));
          const date = effective(amendment);
          if (!previous || !firstBill || month <= firstBill.slice(0, 7) || (contract.closureAt && date > contract.closureAt)) continue;
          const revenueCents = contractPrice(amendment).once - contractPrice(previous).once;
          if (revenueCents) events.push({ month, date, revenueCents, costCents: null });
        }
      }
      const estimate = version && (estimatesByVersion.get(version.id) ?? []).find(({ estimate }) => estimate.fromMonth <= month && month <= estimate.toMonth);
      if (estimate && !events.length && (monthlyBilling || confirmedOrders.length)) {
        events.push({ month, date: version ? due(version) : start, revenueCents: 0, costCents: null });
      }
      if (!events.length) continue;
      if (estimate && events.some((e) => e.costCents == null)) {
        const cents = calcEstimate(estimate.estimate, month);
        const weights = events.map((e) => Math.abs(e.revenueCents));
        const total = weights.reduce((sum, weight) => sum + weight, 0);
        let accrued = 0;
        events.forEach((event, i) => {
          const before = accrued;
          accrued += weights[i]!;
          event.costCents = total ? Math.round(cents * accrued / total) - Math.round(cents * before / total)
            : distributedCents(cents, events.length, i);
        });
        estimateIds.add(estimate.estimate.id);
        estimateMonths++;
      } else if (events.some((e) => e.costCents != null)) economicMonths++;
      rows.push(...events);
    }
    if (!rows.length) return [];
    return [{
      ...contract, months: rows, summary: businessSummary([{ id: contract.id, months: rows }]),
      estimated: estimateMonths > 0, economic: economicMonths > 0,
      estimates: versions.flatMap((v) => (estimatesByVersion.get(v.id) ?? []).map((row) => ({ ...row, applied: estimateIds.has(row.estimate.id) }))),
      currentVersionId: current?.id ?? null, number: current?.number ?? null,
      availableCents: isMeasured(contract.billingType) ? ledgerTotals(ledgerByContract.get(contract.id) ?? []).available : null,
    }];
  });
  return { entries, confirmed, contractedOpportunityIds: contracts.map((c) => c.opportunityId),
    visibleContractIds: contracts.filter((c) => c.visible).map((c) => c.id) };
}
