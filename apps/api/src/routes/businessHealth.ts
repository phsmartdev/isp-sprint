import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { DEFAULT_COMPANY_OVERHEAD_MONTHLY_CENTS, businessLinkVolume, businessParts, businessPartMonths, businessScenario, businessSummary, isMonthlyKind, type DealKind, type EconResult } from '@isp/domain';
import { assertModuleOpen, defineRoute, IdParams } from '../http/route';
import { forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import * as s from '../db/schema';
import { requireAction } from '../services/modules';
import { requireLevel } from '../services/scope';
import { hasSector, loadContract } from '../services/contracts';
import { loadOpportunity } from '../services/opportunities';
import { businessPeriod, businessPortfolio } from '../services/businessHealth';
import { econSettingsOf } from '../services/economics';
import { audit } from '../services/audit';
import { todayIn } from '../services/vacations';

const horizon = z.enum(['12', '24', '36']).default('12').transform((v) => Number(v) as 12 | 24 | 36);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const date = z.string().date();
const portfolioRoute = { module: 'inteligencia', min: 'total', tag: 'Saúde do negócio' } as const;

function requireBusinessAccess(auth: AuthContext) {
  assertModuleOpen(auth, 'inteligencia', null);
  requireLevel(auth, 'inteligencia', 'total');
  requireAction(auth, 'ver_financeiro');
}

const canEdit = (auth: AuthContext) => !auth.sectorViewer && hasSector(auth, ['financeiro', 'diretoria']);
const projections = (entries: Awaited<ReturnType<typeof businessPortfolio>>['entries']) => entries.map(({ id, months }) => ({ id, months }));

export const businessHealthRoutes = [
  defineRoute({
    ...portfolioRoute, method: 'GET', url: '/intelligence/business-health', summary: 'Projeção consolidada da carteira contratada',
    query: z.object({ horizon }),
    handler: async ({ app, auth, query }) => {
      requireBusinessAccess(auth);
      const months = businessPeriod(auth.timezone, query.horizon);
      const [{ entries }, settings] = await app.db.transaction(async (tx) => {
        const portfolio = await businessPortfolio(tx, auth, months);
        return [portfolio, await econSettingsOf(tx, auth.tenantId)] as const;
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
      const monthlyOverhead = settings?.companyOverheadMonthlyCents ?? DEFAULT_COMPANY_OVERHEAD_MONTHLY_CENTS;
      const rows = projections(entries);
      return {
        summary: businessSummary(rows, monthlyOverhead * months.length),
        monthly: months.map((month) => ({
          month, ...businessSummary(rows.flatMap((row) => {
            const period = row.months.filter((m) => m.month === month);
            return period.length ? [{ id: row.id, months: period }] : [];
          }), monthlyOverhead),
        })),
        contracts: entries.filter((r) => r.visible).map((r) => ({
          id: r.id, number: r.number, accountId: r.accountId, account: r.account, branch: r.branch, branchId: r.branchId,
          versionId: r.currentVersionId, summary: r.summary, economic: r.economic, estimated: r.estimated, availableCents: r.availableCents,
          estimates: r.estimates.map(({ estimate, responsible, applied }) => ({
            fromMonth: estimate.fromMonth, toMonth: estimate.toMonth, costCents: estimate.costCents, source: estimate.source,
            responsible, applied, createdAt: estimate.createdAt,
          }), monthlyOverhead),
        })),
        canEdit: canEdit(auth),
      };
    },
  }),
  defineRoute({
    ...portfolioRoute, method: 'POST', url: '/intelligence/business-health/contracts/:id/estimates', summary: 'Registra estimativa do custo de um contrato',
    params: IdParams,
    body: z.object({ versionId: z.string().uuid(), fromMonth: month, toMonth: month, costCents: z.number().int().min(0).max(1e12), source: z.string().trim().min(3).max(500) }),
    handler: async ({ app, auth, params, body, req, reply }) => {
      requireBusinessAccess(auth);
      assertModuleOpen(auth, 'contratos', null);
      if (!canEdit(auth)) throw forbidden('As estimativas são registradas pelo Financeiro ou pela Diretoria.');
      if (body.fromMonth > body.toMonth) throw unprocessable('A competência final deve ser igual ou posterior à inicial.');
      return app.db.transaction(async (tx) => {
        const contract = await loadContract(tx, auth, params.id);
        const [version] = await tx.select().from(s.contractVersions).where(and(eq(s.contractVersions.tenantId, auth.tenantId),
          eq(s.contractVersions.contractId, contract.id), eq(s.contractVersions.id, body.versionId))).limit(1);
        if (!version) throw notFound('Versão contratual não encontrada.');
        if (!contract.validatedAt || contract.stage === 'arquivado' || contract.currentVersion !== version.version) {
          throw unprocessable('Selecione a versão atual de um contrato validado e ativo.');
        }
        const first = [version.billingStartAt ?? version.activationAt, version.startAt, version.effectiveFrom].filter(Boolean).sort().at(-1);
        if (!first || body.fromMonth < first.slice(0, 7) || (version.endAt && body.toMonth > version.endAt.slice(0, 7))) {
          throw unprocessable('As competências devem estar dentro da vigência de faturamento da versão contratual.');
        }
        const { versionId, ...estimate } = body;
        const [saved] = await tx.insert(s.businessContractEstimates).values({
          ...estimate, contractVersionId: versionId, tenantId: auth.tenantId, createdBy: auth.userId,
        }).returning({ id: s.businessContractEstimates.id });
        await audit(tx, req, { action: 'contract.business_estimate', entityType: 'contract', entityId: contract.id,
          metadata: { estimateId: saved!.id, versionId, fromMonth: body.fromMonth, toMonth: body.toMonth } });
        reply.code(201);
        return saved!;
      });
    },
  }),
  defineRoute({
    method: 'GET', url: '/opportunities/:id/economics/business-impact', summary: 'Impacto projetado da oportunidade na carteira contratada',
    tag: 'Saúde do negócio', module: 'oportunidades', params: IdParams,
    query: z.object({ horizon, start: date.optional(), replaces: z.string().uuid().optional(),
      started: z.literal('true').optional(), confirmCircuit: z.literal('true').optional() }),
    handler: async ({ app, auth, params, query }) => {
      requireBusinessAccess(auth);
      assertModuleOpen(auth, 'oportunidades', 'crm.viabilidade');
      return app.db.transaction(async (tx) => {
        const opp = await loadOpportunity(tx, auth, params.id);
        const now = todayIn(auth.timezone);
        const months = businessPeriod(auth.timezone, query.horizon);
        const portfolio = await businessPortfolio(tx, auth, months);
        const base = projections(portfolio.entries);
        const settings = await econSettingsOf(tx, auth.tenantId);
        const companyOverheadCents = (settings?.companyOverheadMonthlyCents ?? DEFAULT_COMPANY_OVERHEAD_MONTHLY_CENTS) * months.length;
        const before = businessSummary(base, companyOverheadCents);
        const consuming = opp.saleKind === 'consumo_contrato' || !!opp.measurementContractId;
        const alreadyContracted = portfolio.contractedOpportunityIds.includes(opp.id);
        const contracts = consuming ? [] : portfolio.entries.filter((r) => r.visible && r.accountId === opp.contactId && r.opportunityId !== opp.id)
          .map((r) => ({ id: r.id, label: r.number ? `Contrato ${r.number}` : r.account, branch: r.branch }));
        const response = { before, contracts, consuming, startMonth: months[0], endMonth: months.at(-1) };
        if (alreadyContracted || opp.stage === 'perdida') return { ...response, pending: alreadyContracted ? 'contracted' : 'closed' };
        if (query.replaces && !contracts.some((c) => c.id === query.replaces)) throw notFound('Contrato de origem fora da carteira acessível da conta.');
        if (consuming && !opp.measurementContractId) return { ...response, pending: 'contract' };
        if (consuming && !portfolio.visibleContractIds.includes(opp.measurementContractId!)) return { ...response, pending: 'contractAccess' };
        const [saved] = await tx.select({ result: s.opportunityEconomics.result }).from(s.opportunityEconomics)
          .where(and(eq(s.opportunityEconomics.tenantId, auth.tenantId), eq(s.opportunityEconomics.opportunityId, opp.id))).limit(1);
        const source = businessParts((saved?.result as EconResult | undefined) ?? null);
        if ('pending' in source) return { ...response, pending: source.pending };
        if (!query.start) return { ...response, pending: 'start' };
        const startDate = query.start;
        const start = startDate.slice(0, 7);
        const started = query.started === 'true';
        if (started && startDate > now) return { ...response, pending: 'startedFuture' };
        if (!started && !months.includes(start)) return { ...response, pending: 'period' };
        const confirmed = consuming ? portfolio.confirmed.filter((m) => m.contractId === opp.measurementContractId && m.opportunityId === opp.id).reduce((sum, m) => sum + m.cents, 0) : 0;
        const parts = source.parts.map((part) => {
          const rows = businessPartMonths(part, startDate, { useRecordedPhases: true });
          const visible = rows.filter((m) => months.includes(m.month) && (!started || part.monthly || (m.date ?? now) >= now));
          return { part, rows, visible };
        });
        const proposed = parts.flatMap(({ visible }) => visible);
        if (started && !proposed.length) return { ...response, pending: 'noRemainingProjection' };
        const fullRevenue = source.parts.reduce((sum, part) => sum + part.revenueCents, 0);
        const scenario = businessScenario(base, proposed, {
          replaces: query.replaces, addsTo: consuming ? opp.measurementContractId! : undefined, start: startDate,
          confirmedCents: confirmed, fullRevenue, companyOverheadCents,
        });
        const baskets = parts.map(({ part, rows, visible }) => {
          const phases = part.recoveryMonths == null ? [] : [
            { phase: 'recovery' as const, rows: rows.slice(0, part.recoveryMonths) },
            { phase: 'after' as const, rows: rows.slice(part.recoveryMonths) },
          ].flatMap(({ phase, rows: phaseRows }) => phaseRows.length ? [{
            phase, startMonth: phaseRows[0]!.month, endMonth: phaseRows.at(-1)!.month, months: phaseRows.length,
            resultCents: businessSummary([{ id: 'phase', months: phaseRows }]).resultCents,
          }] : []);
          return { items: part.items, monthly: part.monthly, phases,
            summary: businessSummary(visible.length ? [{ id: 'basket', months: visible }] : []) };
        });
        let links = null;
        let canConfirmCircuit = false;
        let missingLinkCostBasis = false;
        if (!query.replaces && !consuming && source.parts.length === 1 && source.parts[0]!.monthly && proposed.length) {
          const items = await tx.select({ bandwidth: s.opportunityItems.linkBandwidthMilliMbps, quantity: s.opportunityItems.qtyMilli,
            basketKind: s.opportunityItems.basketKind, kind: s.opportunityItems.dealKind }).from(s.opportunityItems)
            .where(and(eq(s.opportunityItems.tenantId, auth.tenantId), eq(s.opportunityItems.opportunityId, opp.id))).limit(2);
          const [item] = items;
          if (items.length === 1 && item?.quantity === 1000 && isMonthlyKind((item.basketKind ?? item.kind) as DealKind)) {
            canConfirmCircuit = !(item.bandwidth && item.bandwidth > 0);
            if (!canConfirmCircuit || query.confirmCircuit === 'true') {
              links = businessLinkVolume(before, proposed);
              missingLinkCostBasis = links == null;
            }
          }
        }
        return { ...response, scenario, baskets, links, canConfirmCircuit, missingLinkCostBasis,
          estimatedPhases: source.parts.some((p) => !p.netFlow && p.phaseFlow),
          distributed: source.parts.some((p) => p.monthly && p.months > 1 && !p.netFlow && !p.phaseFlow),
          limitedProjection: source.parts.some((p) => p.monthly && p.termMonths != null && p.termMonths > p.months) };
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
    },
  }),
];
