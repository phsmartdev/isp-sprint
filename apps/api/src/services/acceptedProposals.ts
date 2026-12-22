import { and, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { isMonthlyKind, itemTotal, type DealKind, type EconResult, type ItemValues } from '@isp/domain';
import * as s from '../db/schema';
import type { DbOrTx } from '../db/client';
import type { AuthContext } from '../http/context';
import { oppVisibility, type OpportunityRow } from './opportunities';

type AcceptedItem = ItemValues & { basketKind: string | null; dealKind: string; priceDefined: boolean };
type AcceptedAmounts = { monthlyCents: number | null; oneTimeCents: number | null; recordedCents: number | null };

export function acceptedProposalAmounts(result: EconResult | null, items: AcceptedItem[], recorded: number | null): AcceptedAmounts {
  const itemPrices = items.map((item) => ({
    monthly: isMonthlyKind((item.basketKind ?? item.dealKind) as DealKind),
    cents: item.priceDefined ? itemTotal(item) : null,
  }));
  const byFrequency = (prices: { monthly: boolean; cents: number | null }[]): AcceptedAmounts => {
    const sum = (monthly: boolean) => {
      const evaluated = prices.filter((row) => row.monthly === monthly);
      const relevant = evaluated.some((row) => row.cents != null) ? evaluated : itemPrices.filter((row) => row.monthly === monthly);
      return relevant.length && relevant.every((row) => row.cents != null)
        ? relevant.reduce((total, row) => total + (row.cents ?? 0), 0) : null;
    };
    return { monthlyCents: sum(true), oneTimeCents: sum(false), recordedCents: null };
  };
  if (result?.deal?.cells.some((cell) => cell.proposedCents != null)) {
    return byFrequency(result.deal.cells.map((cell) => ({ monthly: cell.ritmo === 'mensal', cents: cell.proposedCents ?? null })));
  }
  if (result?.sections?.some((section) => section.priceSource === 'informado' && section.priceCents != null)) {
    return byFrequency(result.sections.map((section) => ({ monthly: section.monthly, cents: section.priceSource === 'informado' ? section.priceCents : null })));
  }
  if (!result?.deal?.cells.length && !result?.sections?.length && result?.decision?.basis === 'proposto') {
    const { priceCents, oneTimeCents } = result.decision;
    return {
      monthlyCents: result.mode === 'recorrente' ? priceCents : null,
      oneTimeCents: result.mode === 'recorrente' ? oneTimeCents : priceCents,
      recordedCents: null,
    };
  }
  if (items.length) return byFrequency(itemPrices);
  return { monthlyCents: null, oneTimeCents: null, recordedCents: result ? null : recorded };
}

export function suggestedHistoryAmounts(result: EconResult | null) {
  if (result?.deal) {
    return { suggestedMonthlyCents: result.deal.suggested?.mensal ?? null, suggestedOneTimeCents: result.deal.suggested?.unico ?? null };
  }
  return {
    suggestedMonthlyCents: result?.mode === 'recorrente' ? result.suggestedCents ?? null : null,
    suggestedOneTimeCents: result?.mode === 'recorrente' ? result.suggestedOneTimeCents ?? null : result?.suggestedCents ?? null,
  };
}

export async function acceptedProposalHistory(db: DbOrTx, auth: AuthContext, opp: Pick<OpportunityRow, 'id' | 'customerId' | 'contactId'>) {
  const o = s.opportunities;
  const sameClient = opp.customerId
    ? or(eq(o.customerId, opp.customerId), and(isNull(o.customerId), eq(o.contactId, opp.contactId)))
    : eq(o.contactId, opp.contactId);
  const rows = await db.select({
    id: o.id, title: o.title, recorded: o.valueCents,
    result: sql<EconResult | null>`coalesce(
      (select snap.result from ${s.opportunityEconomicsSnapshots} snap
       where snap.tenant_id = ${o.tenantId} and snap.opportunity_id = ${o.id} and snap.reason = 'ganha'
       order by snap.created_at desc, snap.id desc limit 1),
      ${s.opportunityEconomics.result}
    )`,
  }).from(o)
    .leftJoin(s.opportunityEconomics, and(eq(s.opportunityEconomics.opportunityId, o.id), eq(s.opportunityEconomics.tenantId, o.tenantId)))
    .where(and(
      oppVisibility(auth), ne(o.id, opp.id), sameClient,
      or(eq(o.proposalStatus, 'aceita'), eq(o.stage, 'ganha')),
    ))
    .orderBy(desc(sql`coalesce(${o.wonAt}, ${o.stageChangedAt})`), desc(o.code));

  const byOpportunity = new Map<string, AcceptedItem[]>();
  if (rows.length) {
    const items = await db.select({
      opportunityId: s.opportunityItems.opportunityId, basketKind: s.opportunityItems.basketKind,
      dealKind: s.opportunityItems.dealKind, priceDefined: s.opportunityItems.priceDefined,
      qtyMilli: s.opportunityItems.qtyMilli, unitCents: s.opportunityItems.unitCents,
      discountCents: s.opportunityItems.discountCents, surchargeCents: s.opportunityItems.surchargeCents,
    }).from(s.opportunityItems).where(and(
      eq(s.opportunityItems.tenantId, auth.tenantId), inArray(s.opportunityItems.opportunityId, rows.map((row) => row.id)),
    ));
    for (const item of items) {
      const previous = byOpportunity.get(item.opportunityId);
      if (previous) previous.push(item);
      else byOpportunity.set(item.opportunityId, [item]);
    }
  }

  const accepted = rows.map((row) => ({
    id: row.id, title: row.title,
    ...acceptedProposalAmounts(row.result, byOpportunity.get(row.id) ?? [], row.recorded),
    ...suggestedHistoryAmounts(row.result),
  }));
  const monthly = accepted.flatMap((row) => row.monthlyCents == null ? [] : [row.monthlyCents]);
  return {
    items: accepted.slice(0, 3),
    monthlyCount: monthly.length,
    averageMonthlyCents: monthly.length ? Math.round(monthly.reduce((total, cents) => total + cents, 0) / monthly.length) : null,
  };
}
