/** Viabilidade econômica: parâmetros do motor, documentos fiscais por filial e o cálculo de cada oportunidade. */
import { and, desc, eq, inArray, lte, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DEFAULT_COMPANY_OVERHEAD_MONTHLY_CENTS, netMarginTargetForSector, usesScopedBaskets, sectionErrors, COST_IMPACTS, ECON_MODES, econTargetErrors, econPaybackErrors, econInputErrors, econBasketViews, type EconResult, econSettingsErrors, fiscalDocErrors, TERMINAL_STAGES, type EconInput, DEAL_KINDS, viabilityRecommendationPayload, ENVELOPE_RETENTIONS, FISCAL_REGIME_LABELS, fiscalEnvelopeErrors, regimeOfYear, type FiscalEnvelopeValues } from '@isp/domain';
import { FISCAL_KINDS, FISCAL_KIND_LABELS } from '@isp/shared';
import { defineRoute, IdParams } from '../http/route';
import { conflict, forbidden, notFound, unprocessable } from '../http/errors';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { loadOpportunity, oppVisibility } from '../services/opportunities';
import { catalogSectionCosts, publicSectorOf, computeEconomics, costItemsOf, economicsRun, econSettingsHistory, econSettingsOf, econStatus, economicsContext, economicsHistory, fiscalDocsOf, isStale, pendingDecisions, recordFiscalDocVersion, learnCostLines, resolveCostLines, saveEconomics, scopedEconomicsInput, invalidBasketDoc, today, type EconContext } from '../services/economics';
import { requireAction } from '../services/modules';
import { buildEconCsv, buildEconPdf, econFileName, letterheadMime, letterheadSample } from '../services/economicsExport';

import { EconBody } from './economicsInput';
import { acceptedProposalHistory } from '../services/acceptedProposals';

const ADMIN = { module: 'configuracoes', min: 'total' } as const;
const RunParams = z.object({ id: z.string().uuid(), runId: z.union([z.literal('ultimo'), z.string().uuid()]) });
const PaybackBand = z.object({ private: z.number().int().min(1).max(120), public: z.number().int().min(1).max(120) });
const LinkBandBase = z.number().int().min(0).max(100_000_000);
const BoundedLinkBand = z.object({ maxMbps: z.number().int().min(1).max(1_000_000), minimumBaseCents: LinkBandBase });
const bp = z.number().int().min(0).max(9_999);
const Tax = z.object({ name: z.string().trim().min(1).max(60), percentBp: z.number().int().min(0).max(10_000), fixedCents: z.number().int().min(0).max(100_000_000), active: z.boolean(), validFrom: z.string().date().nullable().optional(), validTo: z.string().date().nullable().optional() });


export const economicsRoutes = [
  // ------------------------------------------------------------------ parâmetros (Configurações → Viabilidade)
  defineRoute({
    method: 'GET', url: '/admin/viability/econ', summary: 'Parâmetros do motor financeiro: versão vigente e histórico de versões com vigência', tag: 'Viabilidade', ...ADMIN,
    handler: async ({ app, auth }) => {
      const cur = await econSettingsOf(app.db, auth.tenantId);
      return { current: cur ? { id: cur.id, validFrom: cur.validFrom, ...cur.settings, companyOverheadMonthlyCents: cur.companyOverheadMonthlyCents } : null, versions: await econSettingsHistory(app.db, auth.tenantId), today: today() };
    },
  }),
  defineRoute({
    method: 'POST', url: '/admin/viability/econ', summary: 'Publica uma versão dos parâmetros com data de vigência (hoje ou futura; versões anteriores ficam no histórico)', tag: 'Viabilidade', ...ADMIN,
    body: z.object({
      marginTargetBp: bp, marginSuggestedBp: bp, marginMaxBp: bp, tmaAnnualBp: z.number().int().min(0).max(99_999), inflationAnnualBp: bp, horizonMaxMonths: z.number().int().min(1).max(240), badDebtBp: bp, commissionBp: bp, lossPrivateBp: bp, lossPublicBp: bp, contingencyCapexBp: bp, contingencyOpexBp: bp, serviceCostBp: bp.optional(), overheadBp: bp, incomeTaxBp: bp, netMarginTargetBp: bp.nullable().optional(), netMarginTargetPrivateBp: bp.optional(), netMarginMinBp: bp.nullable().optional(), netMarginMaxBp: bp.nullable().optional(), netMarginMinPrivateBp: bp.nullable().optional(), netMarginMaxPrivateBp: bp.nullable().optional(),
      linkCosts: z.object({
        transitCentsPerMbps: z.number().int().min(0).max(100_000),
        protectedTransitCentsPerMbps: z.number().int().min(0).max(100_000),
        publicIpMonthlyCents: z.number().int().min(0).max(100_000_000),
        poleMonthlyCents: z.number().int().min(0).max(100_000_000),
        monthlyServiceBp: bp,
        serviceBands: z.tuple([
          BoundedLinkBand, BoundedLinkBand, BoundedLinkBand, BoundedLinkBand,
          z.object({ maxMbps: z.null(), minimumBaseCents: LinkBandBase }),
        ]).refine(([first, second, third, fourth]) => first.maxMbps <= second.maxMbps && second.maxMbps < third.maxMbps && third.maxMbps < fourth.maxMbps, {
          message: 'Os limites das faixas de banda devem estar em ordem crescente.',
        }).optional(),
      }).optional(),
      legacyOneTimeX100: z.number().int().min(100).max(2000).nullable().optional(), legacyRecurringX100: z.number().int().min(100).max(2000).nullable().optional(),
      variableExpenseBp: bp.nullable().optional(),
      companyOverheadMonthlyCents: z.number().int().min(0).max(1e12).optional(),
      /** prazo médio de pagamento do órgão (dias): payback de caixa informativo na viabilidade B2G */ paymentTermDays: z.number().int().min(0).max(720).nullable().optional(),
      paybackByTerm: z.object({ 12: PaybackBand, 24: PaybackBand, 36: PaybackBand }).optional(),
      paybackMaxPrivate: z.number().int().min(1).max(120).optional(), paybackMaxPublic: z.number().int().min(1).max(120).optional(), blockOutsidePolicy: z.boolean(),
      validFrom: z.string().date(),
    }),
    handler: async ({ app, auth, body, req, reply }) => {
      const { validFrom, companyOverheadMonthlyCents, ...rest } = body;
      const before = await econSettingsOf(app.db, auth.tenantId);
      // a TMA é informada ao ano; a mensal equivalente fica guardada junto (compatível com os cálculos anteriores)
      const paybackByTerm = rest.paybackByTerm ?? before?.settings.paybackByTerm;
      const paybackMaxPrivate = paybackByTerm?.[12].private ?? rest.paybackMaxPrivate;
      const paybackMaxPublic = paybackByTerm?.[12].public ?? rest.paybackMaxPublic;
      if (paybackMaxPrivate == null || paybackMaxPublic == null) throw unprocessable('Preencha os tetos de payback por vigência e setor.');
      const netMarginTargetPrivateBp = rest.netMarginTargetPrivateBp ?? before?.settings.netMarginTargetPrivateBp;
      const netMarginMinPrivateBp = rest.netMarginMinPrivateBp === undefined ? before?.settings.netMarginMinPrivateBp : rest.netMarginMinPrivateBp;
      const netMarginMaxPrivateBp = rest.netMarginMaxPrivateBp === undefined ? before?.settings.netMarginMaxPrivateBp : rest.netMarginMaxPrivateBp;
      const values = { ...rest, linkCosts: rest.linkCosts ? { ...before?.settings.linkCosts, ...rest.linkCosts } : before?.settings.linkCosts, netMarginTargetPrivateBp, netMarginMinPrivateBp, netMarginMaxPrivateBp, paybackByTerm, paybackMaxPrivate, paybackMaxPublic, serviceCostBp: rest.serviceCostBp ?? before?.settings.serviceCostBp ?? 3500, tmaMonthlyBp: Math.round(((1 + rest.tmaAnnualBp / 10_000) ** (1 / 12) - 1) * 10_000) };
      const e = econSettingsErrors(values);
      if (e.length) throw unprocessable(e.join(' '));
      if (validFrom < today()) throw unprocessable('A vigência começa hoje ou numa data futura: cálculos já salvos não mudam de regra.');
      const persisted = { ...values, companyOverheadMonthlyCents: companyOverheadMonthlyCents ?? before?.companyOverheadMonthlyCents ?? DEFAULT_COMPANY_OVERHEAD_MONTHLY_CENTS };
      const [v] = await app.db.insert(s.econSettingsVersions).values({ tenantId: auth.tenantId, values: persisted, validFrom, createdBy: auth.userId }).returning({ id: s.econSettingsVersions.id });
      await audit(app.db, req, { action: 'viability.econ', entityType: 'viability', entityId: v!.id, metadata: { validFrom, from: before ? { ...before.settings, companyOverheadMonthlyCents: before.companyOverheadMonthlyCents } : null, to: persisted } });
      reply.code(201);
      return { id: v!.id, validFrom, ...persisted };
    },
  }),

  // ------------------------------------------------------------------ timbrado por filial (Configurações → Modelos → Timbrado)
  defineRoute({
    method: 'GET', url: '/admin/letterheads', summary: 'Filiais com o timbrado de cada uma (sem o arquivo)', tag: 'Configurações', ...ADMIN,
    handler: async ({ app, auth }) => {
      const [branches, lhs] = await Promise.all([
        app.db.select({ id: s.salesBranches.id, name: s.salesBranches.name, active: s.salesBranches.active }).from(s.salesBranches).where(eq(s.salesBranches.tenantId, auth.tenantId)).orderBy(s.salesBranches.position, s.salesBranches.name),
        app.db.select({ branchId: s.branchLetterheads.branchId, filename: s.branchLetterheads.filename, mime: s.branchLetterheads.mime, topMm: s.branchLetterheads.topMm, bottomMm: s.branchLetterheads.bottomMm, sideMm: s.branchLetterheads.sideMm, updatedAt: s.branchLetterheads.updatedAt, size: sql<number>`length(${s.branchLetterheads.data})::int` }).from(s.branchLetterheads).where(eq(s.branchLetterheads.tenantId, auth.tenantId)),
      ]);
      return { items: branches.map((b) => ({ ...b, letterhead: lhs.find((l) => l.branchId === b.id) ?? null })) };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/letterheads/:id', summary: 'Envia ou troca o timbrado da filial (PNG, JPG ou PDF em A4) e as margens da área do texto; sem arquivo, só atualiza as margens', tag: 'Configurações', ...ADMIN, params: IdParams,
    bodyLimit: 12_000_000,
    body: z.object({ data: z.string().min(10).max(11_500_000).optional(), filename: z.string().trim().min(1).max(160).optional(), topMm: z.number().int().min(0).max(120), bottomMm: z.number().int().min(0).max(120), sideMm: z.number().int().min(5).max(60) }),
    handler: async ({ app, auth, params, body, req }) => {
      const [br] = await app.db.select({ id: s.salesBranches.id, name: s.salesBranches.name }).from(s.salesBranches).where(and(eq(s.salesBranches.id, params.id), eq(s.salesBranches.tenantId, auth.tenantId))).limit(1);
      if (!br) throw notFound('Filial não encontrada.');
      if (body.topMm + body.bottomMm > 220) throw unprocessable('As margens de cima e de baixo não deixam espaço para o texto.');
      const margins = { topMm: body.topMm, bottomMm: body.bottomMm, sideMm: body.sideMm, updatedBy: auth.userId, updatedAt: new Date() };
      if (body.data) {
        const data = Buffer.from(body.data.replace(/^data:[^;]+;base64,/, ''), 'base64');
        if (data.length > 8_000_000) throw unprocessable('Arquivo maior que 8 MB. Exporte o timbrado com qualidade menor.');
        const mime = await letterheadMime(data).catch(() => null);
        if (!mime) throw unprocessable('Envie o timbrado em PNG, JPG ou PDF (página A4).');
        await app.db.insert(s.branchLetterheads).values({ tenantId: auth.tenantId, branchId: br.id, filename: body.filename ?? 'timbrado', mime, data, ...margins })
          .onConflictDoUpdate({ target: s.branchLetterheads.branchId, set: { filename: body.filename ?? 'timbrado', mime, data, ...margins } });
      } else {
        const r = await app.db.update(s.branchLetterheads).set(margins).where(and(eq(s.branchLetterheads.branchId, br.id), eq(s.branchLetterheads.tenantId, auth.tenantId))).returning({ id: s.branchLetterheads.id });
        if (!r.length) throw unprocessable('Envie o arquivo do timbrado.');
      }
      await audit(app.db, req, { action: 'branch.letterhead', entityType: 'branch', entityId: br.id, metadata: { branch: br.name, file: body.filename ?? null, topMm: body.topMm, bottomMm: body.bottomMm, sideMm: body.sideMm } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'DELETE', url: '/admin/letterheads/:id', summary: 'Remove o timbrado da filial (os PDFs voltam ao papel em branco)', tag: 'Configurações', ...ADMIN, params: IdParams,
    handler: async ({ app, auth, params, req, reply }) => {
      const r = await app.db.delete(s.branchLetterheads).where(and(eq(s.branchLetterheads.branchId, params.id), eq(s.branchLetterheads.tenantId, auth.tenantId))).returning({ id: s.branchLetterheads.id });
      if (!r.length) throw notFound('Filial sem timbrado.');
      await audit(app.db, req, { action: 'branch.letterhead_remove', entityType: 'branch', entityId: params.id });
      return reply.code(204).send();
    },
  }),
  defineRoute({
    method: 'GET', url: '/admin/letterheads/:id/preview', summary: 'Prévia em PDF do timbrado com a área do texto marcada', tag: 'Configurações', ...ADMIN, params: IdParams,
    handler: async ({ app, auth, params, reply }) => {
      const [row] = await app.db.select({ lh: s.branchLetterheads, name: s.salesBranches.name }).from(s.branchLetterheads).innerJoin(s.salesBranches, eq(s.salesBranches.id, s.branchLetterheads.branchId)).where(and(eq(s.branchLetterheads.branchId, params.id), eq(s.branchLetterheads.tenantId, auth.tenantId))).limit(1);
      if (!row) throw notFound('Filial sem timbrado.');
      return reply.header('content-type', 'application/pdf').header('content-disposition', `inline; filename="Timbrado-${row.name.replace(/[^\w-]+/g, '_')}.pdf"`).send(await letterheadSample(row.lh, row.name));
    },
  }),

  // ------------------------------------------------------------------ documentos fiscais por filial (Configurações → Filiais)
  defineRoute({
    method: 'GET', url: '/admin/fiscal-docs', summary: 'Documentos fiscais de todas as filiais, com os tributos (com year: os do ano de vigência e de que ano vieram)', tag: 'Configurações', ...ADMIN,
    query: z.object({ year: z.coerce.number().int().min(2020).max(2100).optional() }),
    handler: async ({ app, auth, query }) => ({ items: await fiscalDocsOf(app.db, auth.tenantId, null, query.year ?? null), year: query.year ?? null, thisYear: Number(today().slice(0, 4)) }),
  }),
  // envelope temporal da empresa: DRE (alíquota efetiva sobre o lucro) e retenções na fonte, por ano
  defineRoute({
    method: 'GET', url: '/admin/fiscal-docs/:id/envelope', summary: 'DRE (alíquota efetiva sobre o lucro) e retenções na fonte da empresa no ano, com o histórico de publicações', tag: 'Configurações', ...ADMIN, params: IdParams,
    query: z.object({ year: z.coerce.number().int().min(2020).max(2100) }),
    handler: async ({ app, auth, params, query }) => {
      const rows = await app.db.select({ e: s.fiscalEnvelopes, by: s.users.name }).from(s.fiscalEnvelopes).leftJoin(s.users, eq(s.users.id, s.fiscalEnvelopes.createdBy))
        .where(and(eq(s.fiscalEnvelopes.tenantId, auth.tenantId), eq(s.fiscalEnvelopes.branchId, params.id), lte(s.fiscalEnvelopes.year, query.year))).orderBy(desc(s.fiscalEnvelopes.year), desc(s.fiscalEnvelopes.createdAt)).limit(50);
      const cur = rows[0] ?? null;
      return {
        year: query.year, regime: regimeOfYear(query.year), regimeLabel: FISCAL_REGIME_LABELS[regimeOfYear(query.year)],
        retentions: Object.entries(ENVELOPE_RETENTIONS).map(([key, label]) => ({ key, label })),
        current: cur ? { id: cur.e.id, year: cur.e.year, values: cur.e.values, createdAt: cur.e.createdAt, createdByName: cur.by, inherited: cur.e.year !== query.year } : null,
        history: rows.filter((r) => r.e.year === query.year).map((r) => ({ id: r.e.id, values: r.e.values, createdAt: r.e.createdAt, createdByName: r.by })),
      };
    },
  }),
  defineRoute({
    method: 'POST', url: '/admin/fiscal-docs/:id/envelope', summary: 'Publica a DRE (alíquota efetiva sobre o lucro) e as retenções na fonte da empresa para o ano; a anterior fica no histórico', tag: 'Configurações', ...ADMIN, params: IdParams,
    body: z.object({ year: z.number().int().min(2020).max(2100), profitTaxBp: bp.nullable(), retentions: z.record(z.string(), bp.nullable()).default({}), note: z.string().trim().max(300).nullable().optional() }),
    handler: async ({ app, auth, params, body, req, reply }) => {
      const [br] = await app.db.select({ id: s.salesBranches.id, name: s.salesBranches.name }).from(s.salesBranches).where(and(eq(s.salesBranches.id, params.id), eq(s.salesBranches.tenantId, auth.tenantId))).limit(1);
      if (!br) throw notFound('Filial não encontrada.');
      const values: FiscalEnvelopeValues = { profitTaxBp: body.profitTaxBp, retentions: Object.fromEntries(Object.entries(body.retentions).filter(([, v]) => v != null)) as FiscalEnvelopeValues['retentions'], note: body.note ?? null };
      const e = fiscalEnvelopeErrors({ year: body.year, values });
      if (e.length) throw unprocessable(e.join(' '));
      const [v] = await app.db.insert(s.fiscalEnvelopes).values({ tenantId: auth.tenantId, branchId: br.id, year: body.year, values: values as unknown as Record<string, unknown>, createdBy: auth.userId }).returning({ id: s.fiscalEnvelopes.id });
      await audit(app.db, req, { action: 'viability.envelope', entityType: 'sales_branch', entityId: br.id, metadata: { branch: br.name, year: body.year, values } });
      reply.code(201);
      return { id: v!.id };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/fiscal-docs/:id', summary: 'Salva os documentos fiscais de uma filial por tipo fiscal (venda, prestação de serviço, aluguel); o código é único no tipo fiscal da filial', tag: 'Configurações', ...ADMIN, params: IdParams,
    body: z.object({ year: z.number().int().min(2020).max(2100).optional(), items: z.array(z.object({ id: z.string().uuid().nullable(), fiscalKind: z.enum(FISCAL_KINDS), code: z.string().trim().min(1).max(30), name: z.string().trim().min(2).max(80), active: z.boolean(), taxes: z.array(Tax).max(20) })).max(30) }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const [br] = await tx.select({ id: s.salesBranches.id, name: s.salesBranches.name, fiscalKinds: s.salesBranches.fiscalKinds }).from(s.salesBranches).where(and(eq(s.salesBranches.id, params.id), eq(s.salesBranches.tenantId, auth.tenantId))).limit(1);
      if (!br) throw notFound('Filial não encontrada.');
      const codes = body.items.map((i) => `${i.fiscalKind}|${i.code.toUpperCase()}`);
      if (new Set(codes).size !== codes.length) throw unprocessable('Há documentos com o mesmo código no mesmo tipo fiscal.');
      const notAllowed = br.fiscalKinds.length ? body.items.filter((i) => i.active && !br.fiscalKinds.includes(i.fiscalKind)) : [];
      if (notAllowed.length) throw unprocessable(`A filial ${br.name} não aceita ${[...new Set(notAllowed.map((i) => FISCAL_KIND_LABELS[i.fiscalKind]))].join(', ')}: libere o tipo fiscal na filial antes.`);
      for (const [i, d] of body.items.entries()) { const e = fiscalDocErrors(d); if (e.length) throw unprocessable(`Documento ${i + 1}: ${e.join(' ')}`); }
      const kept: string[] = [];
      // envelope temporal: com year, os tributos vão para o ano (e também para o cadastro base quando é o ano corrente)
      const year = body.year ?? null, thisYear = Number(today().slice(0, 4));
      for (const [position, d] of body.items.entries()) {
        const base = { fiscalKind: d.fiscalKind, code: d.code.toUpperCase(), name: d.name, active: d.active, position, updatedBy: auth.userId, updatedAt: new Date() };
        let byYear: Record<string, unknown> = {};
        if (d.id) {
          const [cur] = await tx.select({ taxesByYear: s.fiscalDocTypes.taxesByYear }).from(s.fiscalDocTypes).where(and(eq(s.fiscalDocTypes.id, d.id), eq(s.fiscalDocTypes.tenantId, auth.tenantId), eq(s.fiscalDocTypes.branchId, br.id))).limit(1);
          if (!cur) throw unprocessable('Documento não pertence a esta filial.');
          byYear = (cur.taxesByYear ?? {}) as Record<string, unknown>;
        }
        const values = year == null ? { ...base, taxes: d.taxes } : { ...base, taxesByYear: { ...byYear, [String(year)]: d.taxes } as Record<string, typeof d.taxes>, ...(year === thisYear || !d.id ? { taxes: d.taxes } : {}) };
        if (d.id) {
          const [u] = await tx.update(s.fiscalDocTypes).set(values).where(and(eq(s.fiscalDocTypes.id, d.id), eq(s.fiscalDocTypes.tenantId, auth.tenantId), eq(s.fiscalDocTypes.branchId, br.id))).returning({ id: s.fiscalDocTypes.id });
          kept.push(u!.id);
          await recordFiscalDocVersion(tx, auth.tenantId, u!.id, d.taxes, auth.userId, year);
        } else {
          const [n] = await tx.insert(s.fiscalDocTypes).values({ tenantId: auth.tenantId, branchId: br.id, taxes: d.taxes, ...values }).returning({ id: s.fiscalDocTypes.id });
          kept.push(n!.id);
          await recordFiscalDocVersion(tx, auth.tenantId, n!.id, d.taxes, auth.userId, year);
        }
      }
      // documento tirado da lista só é desativado: itens antigos continuam apontando para ele
      await tx.update(s.fiscalDocTypes).set({ active: false, updatedBy: auth.userId, updatedAt: new Date() })
        .where(and(eq(s.fiscalDocTypes.tenantId, auth.tenantId), eq(s.fiscalDocTypes.branchId, br.id), ...(kept.length ? [notInArray(s.fiscalDocTypes.id, kept)] : [])));
      await audit(tx, req, { action: 'fiscal_docs.update', entityType: 'sales_branch', entityId: br.id, metadata: { branch: br.name, items: body.items.map((d) => ({ fiscalKind: d.fiscalKind, code: d.code, active: d.active, taxes: d.taxes.map((t) => `${t.name} ${t.percentBp / 100}%${t.fixedCents ? ` + R$ ${t.fixedCents / 100}` : ''}${t.active ? '' : ' (inativo)'}`) })) } });
      return { items: await fiscalDocsOf(tx, auth.tenantId, br.id, year) };
    }),
  }),
  defineRoute({
    method: 'GET', url: '/fiscal-docs', summary: 'Documentos fiscais ativos (para escolher no item e no produto)', tag: 'Oportunidades', module: 'oportunidades',
    handler: async ({ app, auth }) => ({ items: (await fiscalDocsOf(app.db, auth.tenantId)).filter((d) => d.active) }),
  }),

  // ------------------------------------------------------------------ catálogo de custos (Configurações → Viabilidade)
  defineRoute({
    method: 'GET', url: '/admin/cost-items', summary: 'Catálogo de custos: itens de investimento e mensais, preço vigente e histórico de preços', tag: 'Viabilidade', ...ADMIN,
    handler: async ({ app, auth }) => {
      const items = await costItemsOf(app.db, auth.tenantId);
      const prices = items.length ? await app.db.select({ id: s.costItemPrices.id, itemId: s.costItemPrices.itemId, unitCents: s.costItemPrices.unitCents, validFrom: s.costItemPrices.validFrom, createdAt: s.costItemPrices.createdAt, createdByName: s.users.name })
        .from(s.costItemPrices).leftJoin(s.users, eq(s.users.id, s.costItemPrices.createdBy)).where(eq(s.costItemPrices.tenantId, auth.tenantId)).orderBy(desc(s.costItemPrices.validFrom), desc(s.costItemPrices.createdAt)) : [];
      return { items: items.map((i) => ({ ...i, prices: prices.filter((p) => p.itemId === i.id).slice(0, 20) })), today: today() };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/cost-items', summary: 'Salva os itens do catálogo de custos (incluir, renomear, desativar); o preço tem rota própria com vigência', tag: 'Viabilidade', ...ADMIN,
    body: z.object({ items: z.array(z.object({ id: z.string().uuid().nullable(), name: z.string().trim().min(2).max(120), kind: z.enum(['investimento', 'mensal']), unit: z.string().trim().min(1).max(12), impact: z.enum(COST_IMPACTS).nullable().optional(), active: z.boolean() })).max(500) }),
    handler: async ({ app, auth, body, req }) => app.db.transaction(async (tx) => {
      const keys = body.items.map((i) => `${i.kind}|${i.name.toLowerCase()}|${i.unit.toLowerCase()}`);
      if (new Set(keys).size !== keys.length) throw unprocessable('Há itens com a mesma descrição e unidade no mesmo tipo.');
      for (const it of body.items) {
        const v = { name: it.name, kind: it.kind, unit: it.unit, impact: it.kind === 'mensal' ? 'operacional' : it.impact ?? null, active: it.active, updatedAt: new Date() };
        if (it.id) await tx.update(s.costItems).set(v).where(and(eq(s.costItems.id, it.id), eq(s.costItems.tenantId, auth.tenantId)));
        else await tx.insert(s.costItems).values({ tenantId: auth.tenantId, ...v });
      }
      await audit(tx, req, { action: 'cost_items.update', entityType: 'tenant', entityId: auth.tenantId, metadata: { items: body.items.map((i) => `${i.name} (${i.kind}${i.active ? '' : ', inativo'})`) } });
      return { items: await costItemsOf(tx, auth.tenantId) };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/admin/cost-items/:id/prices', summary: 'Publica o preço de custo de um item com data de vigência (hoje ou futura); os anteriores ficam no histórico', tag: 'Viabilidade', ...ADMIN, params: IdParams,
    body: z.object({ unitCents: z.number().int().min(0).max(10_000_000_000), validFrom: z.string().date() }),
    handler: async ({ app, auth, params, body, req, reply }) => {
      const [it] = await app.db.select({ id: s.costItems.id, name: s.costItems.name }).from(s.costItems).where(and(eq(s.costItems.id, params.id), eq(s.costItems.tenantId, auth.tenantId))).limit(1);
      if (!it) throw notFound('Item do catálogo não encontrado.');
      if (body.validFrom < today()) throw unprocessable('A vigência começa hoje ou numa data futura: cálculos já salvos não mudam de preço.');
      const [p] = await app.db.insert(s.costItemPrices).values({ tenantId: auth.tenantId, itemId: it.id, unitCents: body.unitCents, validFrom: body.validFrom, createdBy: auth.userId }).returning({ id: s.costItemPrices.id });
      await audit(app.db, req, { action: 'cost_items.price', entityType: 'cost_item', entityId: it.id, metadata: { name: it.name, unitCents: body.unitCents, validFrom: body.validFrom } });
      reply.code(201);
      return { id: p!.id };
    },
  }),
  defineRoute({
    method: 'GET', url: '/cost-items', summary: 'Catálogo de custos ativo com o preço vigente (para lançar na viabilidade)', tag: 'Oportunidades', module: 'oportunidades',
    handler: async ({ app, auth }) => ({ items: (await costItemsOf(app.db, auth.tenantId)).filter((i) => i.active) }),
  }),

  // ------------------------------------------------------------------ viabilidade econômica da oportunidade
  defineRoute({
    method: 'GET', url: '/opportunities/:id/economics', summary: 'Viabilidade econômica: entradas e resultado SALVOS (consultar não recalcula), situação da decisão e histórico', tag: 'Oportunidades', module: 'oportunidades', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const opp = await loadOpportunity(app.db, auth, params.id);
      const ctx = await economicsContext(app.db, { ...opp, tenantId: auth.tenantId });
      const { savedResult, model: _model, ...rest } = ctx;
      // "stale" só avisa que itens, tributos, parâmetros ou o motor mudaram desde o salvo; nada é gravado
      const open = !TERMINAL_STAGES.includes(opp.stage as (typeof TERMINAL_STAGES)[number]);
      const stale = open && savedResult != null && isStale(savedResult, computeEconomics(ctx));
      const [history, st] = await Promise.all([economicsHistory(app.db, auth.tenantId, opp.id), econStatus(app.db, auth.tenantId, opp.id)]);
      const decision = { status: st.status, decisions: st.decisions.map(({ actorId: _a, ...d }) => d), canDecide: st.status === 'em_decisao' && auth.actions.aprovar_viabilidade && st.submittedBy !== auth.userId };
      if (!auth.actions.ver_financeiro) {
        // sem "ver financeiro": só o veredito; nada de custos, fluxo, TIR, payback, pesos ou taxas
        return { financeHidden: true, publicSector: ctx.publicSector, saved: ctx.saved, stale, editable: false, history, input: null, items: [], settings: null, settingsVersion: null, branchDocs: [], ...decision, canDecide: false,
          result: savedResult ? { verdict: savedResult.verdict, mode: savedResult.mode, withReservations: savedResult.withReservations, withinPolicy: savedResult.withinPolicy } : null };
      }
      const acceptedHistory = await acceptedProposalHistory(app.db, auth, opp);
      return { ...rest, acceptedHistory, financeHidden: false, result: savedResult, recomendacao_viabilidade: savedResult ? viabilityRecommendationPayload(savedResult.recommendation, savedResult.mode) : null, stale, history, editable: open, ...decision };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/opportunities/:id/economics', summary: 'Salva a viabilidade econômica (calcula no servidor com os parâmetros vigentes e guarda a fotografia auditável)', tag: 'Oportunidades', module: 'oportunidades', params: IdParams,
    body: EconBody.extend({ economicsUpdatedAt: z.string().datetime().nullable().optional() }),
    handler: async ({ app, auth, params, body: payload, req }) => app.db.transaction(async (tx) => {
      const { economicsUpdatedAt, ...submitted } = payload;
      requireAction(auth, 'ver_financeiro', 'A viabilidade econômica é preenchida por quem vê valores financeiros.');
      const opp = await loadOpportunity(tx, auth, params.id);
      if (TERMINAL_STAGES.includes(opp.stage as (typeof TERMINAL_STAGES)[number])) throw unprocessable('Oportunidade encerrada: a viabilidade fica como estava no fechamento.');
      if (economicsUpdatedAt !== undefined) {
        const [saved] = await tx.select({ updatedAt: s.opportunityEconomics.updatedAt }).from(s.opportunityEconomics).where(eq(s.opportunityEconomics.opportunityId, opp.id)).limit(1).for('update');
        if ((saved?.updatedAt.getTime() ?? null) !== (economicsUpdatedAt == null ? null : new Date(economicsUpdatedAt).getTime())) throw conflict(opp.rowVersion);
      }
      const body = scopedEconomicsInput(submitted as EconInput, usesScopedBaskets(opp));
      if (body.scopedBaskets && invalidBasketDoc(body, await economicsContext(tx, { ...opp, tenantId: auth.tenantId }))) throw unprocessable('Escolha um documento fiscal ativo da filial e compatível com o tipo da cesta.');
      const e = [...econInputErrors(body), ...(body.pricingMode !== 'global' ? sectionErrors((body.sections ?? []) as never) : [])];
      if (e.length) throw unprocessable(e.join(' '));
      const pricingSettings = await econSettingsOf(tx, auth.tenantId);
      const publicSector = await publicSectorOf(tx, opp);
      const targetErrors = pricingSettings ? econTargetErrors(body, pricingSettings.settings, publicSector) : [];
      if (targetErrors.length) throw unprocessable(targetErrors.join(' '));
      const paybackErrors = pricingSettings ? econPaybackErrors(body as EconInput, pricingSettings.settings, publicSector) : [];
      if (paybackErrors.length) throw unprocessable(paybackErrors.join(' '));
      if (netMarginTargetForSector(pricingSettings?.settings, publicSector) == null && !(body.sections?.length && body.pricingMode !== 'global')) throw unprocessable('Configure a margem líquida esperada em Configurações → Viabilidade para calcular o preço.');
      // planilha: confere o catálogo e aprende os itens pela descrição + unidade (impacto e preço da cotação)
      const input = body.sections?.length && body.pricingMode !== 'global'
        ? await catalogSectionCosts(tx, auth.tenantId, auth.userId, { ...(body as EconInput), capex: [], opex: [], extraInitialCents: 0 })
        : await learnCostLines(tx, auth.tenantId, auth.userId, await resolveCostLines(tx, auth.tenantId, body as EconInput));
      const result = await saveEconomics(tx, { ...opp, tenantId: auth.tenantId }, input, auth.userId);
      if (!result) throw unprocessable(NO_SETTINGS);
      await audit(tx, req, { action: 'opportunity.economics', entityType: 'opportunity', entityId: opp.id, metadata: { verdict: result.verdict, priceCents: result.priceCents, minCents: result.floor.minCents, recommendedCents: result.recommendedCents, paybackMonths: result.kpi?.paybackMonths ?? null, engine: result.engineVersion } });
      return { result, recomendacao_viabilidade: viabilityRecommendationPayload(result.recommendation, result.mode), history: await economicsHistory(tx, auth.tenantId, opp.id) };
    }),
  }),
  defineRoute({
    method: 'GET', url: '/opportunities/:id/economics/runs/:runId', summary: 'Um cálculo salvo exatamente como foi gravado (sem recalcular), com a conferência do hash; runId "ultimo" = o mais recente', tag: 'Oportunidades', module: 'oportunidades', params: RunParams,
    handler: async ({ app, auth, params }) => {
      requireAction(auth, 'ver_financeiro', 'O cálculo mostra valores financeiros que seu perfil não vê.');
      const opp = await loadOpportunity(app.db, auth, params.id);
      const run = await economicsRun(app.db, auth.tenantId, opp.id, params.runId);
      if (!run) throw notFound('Cálculo não encontrado.');
      return run;
    },
  }),
  defineRoute({
    method: 'GET', url: '/opportunities/:id/economics/runs/:runId/export', summary: 'Exporta um cálculo salvo em CSV ou PDF (DRE, indicadores, custos, tributos, fluxo de caixa, hash); nada é recalculado', tag: 'Oportunidades', module: 'oportunidades', params: RunParams,
    query: z.object({ format: z.enum(['csv', 'pdf']).default('pdf') }),
    handler: async ({ app, auth, params, query, reply, req }) => {
      requireAction(auth, 'exportar');
      requireAction(auth, 'ver_financeiro', 'A exportação traz valores financeiros que seu perfil não vê.');
      const opp = await loadOpportunity(app.db, auth, params.id);
      const run = await economicsRun(app.db, auth.tenantId, opp.id, params.runId);
      if (!run) throw notFound('Cálculo não encontrado.');
      const [acc] = await app.db.select({ name: s.contacts.name }).from(s.contacts).where(eq(s.contacts.id, opp.contactId)).limit(1);
      const h = { code: opp.code, title: opp.title ?? '', account: acc?.name ?? '' };
      const name = econFileName(opp.code);
      const [lh] = opp.branchId ? await app.db.select().from(s.branchLetterheads).where(and(eq(s.branchLetterheads.branchId, opp.branchId), eq(s.branchLetterheads.tenantId, auth.tenantId))).limit(1) : [];
      await audit(app.db, req, { action: 'opportunity.economics_export', entityType: 'opportunity', entityId: opp.id, metadata: { runId: run.id, format: query.format } });
      if (query.format === 'csv') return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${name}.csv"`).send(buildEconCsv(run, h));
      return reply.header('content-type', 'application/pdf').header('content-disposition', `attachment; filename="${name}.pdf"`).send(await buildEconPdf(run, h, lh ?? null));
    },
  }),
  defineRoute({
    method: 'POST', url: '/opportunities/:id/economics/submit', summary: 'Envia a viabilidade salva para decisão da gestão (exige cálculo atualizado e 100% dos tributos parametrizados na filial)', tag: 'Oportunidades', module: 'oportunidades', params: IdParams,
    handler: async ({ app, auth, params, req }) => {
      requireAction(auth, 'ver_financeiro', 'A viabilidade econômica é enviada por quem vê valores financeiros.');
      const opp = await loadOpportunity(app.db, auth, params.id);
      if (TERMINAL_STAGES.includes(opp.stage as (typeof TERMINAL_STAGES)[number])) throw unprocessable('Oportunidade encerrada.');
      const ctx = await economicsContext(app.db, { ...opp, tenantId: auth.tenantId });
      if (!ctx.savedResult) throw unprocessable('Salve a viabilidade econômica antes de enviar.');
      if (ctx.input.pricingMode === 'global' && ctx.settings && econBasketViews(ctx.input, ctx.items, ctx.settings, ctx.savedResult).some((v) => v.result.decision?.basis !== 'proposto')) throw unprocessable('Defina ou adote o preço global de cada cesta e salve antes de enviar para decisão.');
      if (ctx.savedResult.priceSource === 'sugerido') throw unprocessable('Os produtos estão sem preço: defina o preço (nos produtos ou no campo Preço da viabilidade) e salve antes de enviar.');
      assertDecidable(ctx);
      const st = await econStatus(app.db, auth.tenantId, opp.id);
      if (st.status === 'em_decisao') throw unprocessable('Esta viabilidade já está em decisão.');
      if (st.status === 'aprovada') throw unprocessable('Esta viabilidade já foi aprovada. Para mudar, salve de novo e envie a nova versão.');
      await app.db.insert(s.opportunityEconDecisions).values({ tenantId: auth.tenantId, opportunityId: opp.id, snapshotId: st.snapshotId!, action: 'enviada', actorId: auth.userId });
      // dentro de todas as regras (VPL > 0, TIR > TMA, payback e margem na política): aprovação automática; senão, alçada superior
      const auto = ctx.savedResult.autoApproval?.ok === true;
      if (auto) await app.db.insert(s.opportunityEconDecisions).values({ tenantId: auth.tenantId, opportunityId: opp.id, snapshotId: st.snapshotId!, action: 'aprovada', reason: 'Aprovação automática: VPL positivo, TIR acima da TMA, payback e margem dentro da política.', actorId: null });
      await audit(app.db, req, { action: 'opportunity.economics_submit', entityType: 'opportunity', entityId: opp.id, metadata: { snapshotId: st.snapshotId, verdict: ctx.savedResult.verdict, autoApproved: auto } });
      return econStatus(app.db, auth.tenantId, opp.id).then((x) => ({ status: x.status, autoApproved: auto }));
    },
  }),
  defineRoute({
    method: 'POST', url: '/opportunities/:id/economics/decision', summary: 'Aprova ou devolve (com motivo) a viabilidade em decisão — gestão e diretoria; ninguém decide o que enviou', tag: 'Oportunidades', module: 'oportunidades', params: IdParams,
    body: z.object({ decision: z.enum(['aprovar', 'devolver']), reason: z.string().trim().max(1000).optional() }),
    handler: async ({ app, auth, params, body, req }) => {
      requireAction(auth, 'aprovar_viabilidade', 'Aprovar a viabilidade econômica é da gestão e da diretoria.');
      requireAction(auth, 'ver_financeiro', 'Para decidir a viabilidade é preciso ver os valores financeiros.');
      const opp = await loadOpportunity(app.db, auth, params.id);
      const st = await econStatus(app.db, auth.tenantId, opp.id);
      if (st.status !== 'em_decisao') throw unprocessable('Não há viabilidade aguardando decisão nesta oportunidade.');
      if (st.submittedBy === auth.userId) throw forbidden('Quem enviou a viabilidade não pode decidir sobre ela.');
      if (body.decision === 'devolver' && (body.reason ?? '').length < 5) throw unprocessable('Diga o motivo da devolução.', [{ path: 'reason', message: 'Motivo obrigatório' }]);
      if (body.decision === 'aprovar') assertDecidable(await economicsContext(app.db, { ...opp, tenantId: auth.tenantId }));
      await app.db.insert(s.opportunityEconDecisions).values({ tenantId: auth.tenantId, opportunityId: opp.id, snapshotId: st.snapshotId!, action: body.decision === 'aprovar' ? 'aprovada' : 'devolvida', reason: body.reason || null, actorId: auth.userId });
      await audit(app.db, req, { action: body.decision === 'aprovar' ? 'opportunity.economics_approve' : 'opportunity.economics_return', entityType: 'opportunity', entityId: opp.id, metadata: { snapshotId: st.snapshotId, reason: body.reason ?? null } });
      return econStatus(app.db, auth.tenantId, opp.id).then((x) => ({ status: x.status }));
    },
  }),
  defineRoute({
    method: 'GET', url: '/economics/pending', summary: 'Viabilidades aguardando decisão, nas oportunidades que você enxerga (gestão e diretoria)', tag: 'Oportunidades', module: 'oportunidades',
    handler: async ({ app, auth }) => {
      if (!auth.actions.aprovar_viabilidade || !auth.actions.ver_financeiro) return { items: [] };
      const sent = await app.db.selectDistinct({ id: s.opportunityEconDecisions.opportunityId }).from(s.opportunityEconDecisions).where(and(eq(s.opportunityEconDecisions.tenantId, auth.tenantId), eq(s.opportunityEconDecisions.action, 'enviada')));
      if (!sent.length) return { items: [] };
      const opps = await app.db.select({ id: s.opportunities.id, code: s.opportunities.code, title: s.opportunities.title, account: s.contacts.name, result: s.opportunityEconomics.result })
        .from(s.opportunities).innerJoin(s.contacts, eq(s.contacts.id, s.opportunities.contactId)).innerJoin(s.opportunityEconomics, eq(s.opportunityEconomics.opportunityId, s.opportunities.id))
        .where(and(oppVisibility(auth), inArray(s.opportunities.id, sent.map((x) => x.id))));
      const pend = await pendingDecisions(app.db, auth.tenantId, opps.map((o) => o.id));
      return { items: pend.map((p) => { const o = opps.find((x) => x.id === p.opportunityId)!; const r = o.result as unknown as EconResult; return { ...p, code: o.code, title: o.title, account: o.account, verdict: r.verdict, priceCents: r.priceCents, mode: r.mode, paybackMonths: r.kpi?.paybackMonths ?? null, marginPct: r.kpi?.marginPct ?? null, mine: p.submittedBy === auth.userId }; }) };
    },
  }),
];

const NO_SETTINGS = 'A empresa ainda não informou os parâmetros da viabilidade (margem mínima, TMA, glosa, payback…). Quem administra preenche em Configurações → Viabilidade.';

/** Decisão (enviar ou aprovar) só com cálculo atualizado e 100% dos tributos parametrizados na filial. */
function assertDecidable(ctx: EconContext) {
  const fresh = computeEconomics(ctx);
  if (!fresh) throw unprocessable(NO_SETTINGS);
  if (isStale(ctx.savedResult!, fresh)) throw unprocessable('A viabilidade mudou desde que foi salva (produtos, tributos ou parâmetros). Abra a aba Viabilidade econômica, confira e salve de novo.');
  if (fresh.withReservations && ctx.scoped) throw unprocessable('Confira o documento fiscal e os tributos vigentes de cada cesta na aba Produtos.');
  if (fresh.withReservations) throw unprocessable('Todos os produtos precisam de documento fiscal com tributos vigentes cadastrados na filial (Configurações → Filiais e documentos fiscais).');
}
