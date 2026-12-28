/**
 * Produtos e serviços da oportunidade: a lista inteira é salva de uma vez (conferida no servidor), o total vira o
 * valor da oportunidade e cada mudança entra no histórico. Licitação guarda o lance por item ou global.
 */
import { and, asc, desc, eq, ilike, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { MAX_LINK_BANDWIDTH_MILLI_MBPS, isMonthlyKind, netMarginTargetForSector, usesScopedBaskets, resolveBasketDoc, DEAL_KIND_LABELS, bidItemResultError, BID_MODES, ITEM_UNITS, itemErrors, itemTotal, itemsTotals, TERMINAL_STAGES, DEAL_KINDS, COST_PROFILE_SHORT, defaultCostProfile, econTargetErrors, econPaybackErrors, econInputErrors, type EconInput, type ItemValues, type CostProfile, type DealKind } from '@isp/domain';
import { defineRoute } from '../http/route';
import { conflict, unprocessable } from '../http/errors';
import * as s from '../db/schema';
import { bumpVersion, loadOpportunity, opportunityDto } from '../services/opportunities';
import { pipelinesOf } from '../services/instructions';
import { assertDeliveryAddresses, deliveryAddressesOf } from './deliveryAddresses';

import { EconBody } from './economicsInput';
import { computeEconomics, economicsContext, scopedEconomicsInput, invalidBasketDoc, costItemsOf, publicSectorOf, econSettingsOf, resolveCostLines, learnCostLines, saveEconomics } from '../services/economics';
import { requireAction } from '../services/modules';

const OppParams = z.object({ id: z.string().uuid() });
const cents = z.number().int().min(0).max(100_000_000_000);
const ItemBody = z.object({
  linkBandwidthMilliMbps: z.number().int().min(1).max(MAX_LINK_BANDWIDTH_MILLI_MBPS).nullable().optional(),
  linkProtected: z.boolean().optional(),
  basketKind: z.enum(DEAL_KINDS).optional(), referenceUnitCents: cents.nullable().optional(),
  description: z.string().trim().min(2).max(300), unit: z.enum(ITEM_UNITS), qtyMilli: z.number().int().min(1).max(1_000_000_000),
  unitCents: cents, priceDefined: z.boolean().optional(), discountCents: cents.default(0), surchargeCents: cents.default(0), notes: z.string().trim().max(1000).nullable().optional(), bidUnitCents: cents.nullable().optional(), dealKind: z.enum(DEAL_KINDS).default('recorrencia'),
  /** documento fiscal do item (tributos da viabilidade econômica) */ fiscalDocTypeId: z.string().uuid().nullable().optional(),
  /** endereço de entrega do item (um dos outros endereços da oportunidade); vazio = o principal */ deliveryAddressId: z.string().uuid().nullable().optional(),
  /** perfil de custo derivado do tipo; valor recebido é normalizado pelo servidor */ costProfile: z.enum(['fornecimento', 'implantacao', 'instalacao']).nullable().optional(),
  section: z.number().int().min(0).max(9).default(0),
  /** número do item no contrato/ata e unidade original (EVENTO, FOLHA, UST): saem na tabela da proposta */
  itemCode: z.string().trim().max(20).nullable().optional(), unitLabel: z.string().trim().max(20).nullable().optional(),
});

type AllocationItem = ItemValues & { description: string; priceDefined?: boolean; basketKind?: string | null; dealKind: string };
function commercialAllocation(items: AllocationItem[], kind: DealKind) {
  return items.filter((it) => it.priceDefined !== false && (it.basketKind ?? it.dealKind) === kind && itemTotal(it) > 0)
    .map((it) => JSON.stringify([it.description, it.qtyMilli, it.unitCents, it.discountCents, it.surchargeCents])).sort().join('\n');
}

/** Licitação: tipo de venda do formulário (ou, nas oportunidades antigas, a jornada com essa chave). */
export async function isBid(db: Parameters<typeof pipelinesOf>[0], tenantId: string, opp: { pipelineId: string; saleKind?: string | null }) {
  if (opp.saleKind) return opp.saleKind === 'licitacao';
  const pipes = await pipelinesOf(db, tenantId, { includeInactive: true });
  return pipes.find((p) => p.id === opp.pipelineId)?.key === 'licitacao';
}

export const opportunityItemRoutes = [
  defineRoute({
    method: 'GET', url: '/product-catalog', summary: 'Catálogo de produtos e serviços já usados nas negociações (busca pela descrição)', tag: 'Oportunidades', module: 'oportunidades',
    query: z.object({ q: z.string().trim().max(100).optional() }),
    handler: async ({ app, auth, query }) => {
      const t = query.q ? `%${query.q.replace(/[%_\\]/g, '\\$&')}%` : null;
      const items = await app.db.select({ id: s.productCatalog.id, description: s.productCatalog.description, unit: s.productCatalog.unit, lastUnitCents: s.productCatalog.lastUnitCents, lastPriceDefined: s.productCatalog.lastPriceDefined, dealKind: s.productCatalog.dealKind, fiscalDocTypeId: s.productCatalog.fiscalDocTypeId, timesUsed: s.productCatalog.timesUsed })
        .from(s.productCatalog).where(and(eq(s.productCatalog.tenantId, auth.tenantId), t ? ilike(s.productCatalog.description, t) : undefined))
        .orderBy(desc(s.productCatalog.timesUsed), asc(s.productCatalog.description)).limit(300);
      return { items };
    },
  }),
  defineRoute({
    method: 'GET', url: '/catalog-search', summary: 'Busca de produto/serviço ou custo para lançar na negociação: nome, data de cadastro, último contrato, documento fiscal e último preço', tag: 'Oportunidades', module: 'oportunidades',
    query: z.object({ type: z.enum(['produto', 'custo']), q: z.string().trim().max(100).optional(), dealKind: z.string().max(30).optional() }),
    handler: async ({ app, auth, query }) => {
      const like = query.q ? `%${query.q.replace(/[%_\\]/g, '\\$&')}%` : '%';
      if (query.type === 'produto') {
        // último contrato: o contrato mais recente nascido de uma negociação que usou o item (mesma descrição)
        const r = await app.db.execute<{ id: string; name: string; unit: string; created_at: string; last_unit_cents: string; last_price_defined: boolean; deal_kind: string; fiscal_doc_type_id: string | null; doc_label: string | null; contract_id: string | null; contract_number: string | null; contract_code: number | null; last_used_at: string }>(sql`
          select p.id, p.description as name, p.unit, p.created_at, p.last_unit_cents, p.last_price_defined, p.deal_kind, p.fiscal_doc_type_id, p.last_used_at,
                 case when d.id is null then null else d.code || ' · ' || d.name end as doc_label,
                 lc.id as contract_id, lc.number as contract_number, lc.code as contract_code
          from product_catalog p
          left join fiscal_doc_types d on d.id = p.fiscal_doc_type_id and d.tenant_id = p.tenant_id
          left join lateral (
            select c.id, c.code, (select v.number from contract_versions v where v.contract_id = c.id order by v.version desc limit 1) as number
            from opportunity_items oi join contracts c on c.opportunity_id = oi.opportunity_id and c.tenant_id = oi.tenant_id
            where oi.tenant_id = p.tenant_id and lower(oi.description) = lower(p.description)
            order by c.created_at desc limit 1
          ) lc on true
          where p.tenant_id = ${auth.tenantId} and p.description ilike ${like}
          order by p.times_used desc, p.description asc limit 100`);
        return { items: r.rows.map((x) => ({
          id: x.id, name: x.name, unit: x.unit, createdAt: x.created_at, lastUsedAt: x.last_used_at,
          lastPriceCents: x.last_price_defined ? Number(x.last_unit_cents) : null, dealKind: x.deal_kind,
          fiscalDocTypeId: x.fiscal_doc_type_id, fiscalDoc: x.doc_label,
          lastContract: x.contract_id ? { id: x.contract_id, label: x.contract_number || `CT-${x.contract_code}` } : null,
        })) };
      }
      // custos: item do catálogo de custos; último uso = linha com o item na viabilidade de uma negociação que virou contrato
      const cat = (await costItemsOf(app.db, auth.tenantId)).filter((i) => i.active && (!query.q || i.name.toLowerCase().includes(query.q.toLowerCase())));
      if (!cat.length) return { items: [] };
      const ids = cat.map((c) => c.id);
      const used = await app.db.execute<{ item_id: string; unit_cents: string | null; contract_id: string | null; contract_number: string | null; contract_code: number | null }>(sql`
        select distinct on (line->>'costItemId') line->>'costItemId' as item_id, line->>'unitCents' as unit_cents, c.id as contract_id, c.code as contract_code,
               (select v.number from contract_versions v where v.contract_id = c.id order by v.version desc limit 1) as contract_number
        from opportunity_economics e
        cross join lateral jsonb_array_elements(coalesce(e.input->'capex', '[]'::jsonb) || coalesce(e.input->'opex', '[]'::jsonb)) line
        left join contracts c on c.opportunity_id = e.opportunity_id and c.tenant_id = e.tenant_id
        where e.tenant_id = ${auth.tenantId} and line->>'costItemId' = any(array[${sql.join(ids.map((i) => sql`${i}`), sql`, `)}]::text[])
        order by line->>'costItemId', (c.id is null), c.created_at desc nulls last, e.updated_at desc`);
      const created = await app.db.select({ id: s.costItems.id, createdAt: s.costItems.createdAt }).from(s.costItems).where(and(eq(s.costItems.tenantId, auth.tenantId), inArray(s.costItems.id, ids)));
      return { items: cat.slice(0, 100).map((c) => {
        const u = used.rows.find((x) => x.item_id === c.id);
        return {
          id: c.id, name: c.name, unit: c.unit, kind: c.kind, impact: c.impact, createdAt: created.find((x) => x.id === c.id)?.createdAt ?? null,
          currentPriceCents: c.unitCents, lastPriceCents: u?.unit_cents != null ? Number(u.unit_cents) : c.unitCents,
          fiscalDoc: null, lastContract: u?.contract_id ? { id: u.contract_id, label: u.contract_number || `CT-${u.contract_code}` } : null,
        };
      }) };
    },
  }),
  defineRoute({
    method: 'GET', url: '/opportunities/:id/items', summary: 'Produtos e serviços da oportunidade, com totais e lance (licitação)', tag: 'Oportunidades', module: 'oportunidades', params: OppParams,
    handler: async ({ app, auth, params }) => {
      const opp = await loadOpportunity(app.db, auth, params.id);
      const rows = await app.db.select().from(s.opportunityItems).where(and(eq(s.opportunityItems.opportunityId, opp.id), eq(s.opportunityItems.tenantId, auth.tenantId))).orderBy(asc(s.opportunityItems.position));
      return {
        items: rows.map((r) => ({ ...r, costProfile: defaultCostProfile(r.dealKind as DealKind), totalCents: itemTotal(r) })),
        totals: itemsTotals(rows),
        bid: await isBid(app.db, auth.tenantId, opp),
        bidMode: opp.bidMode ?? null, bidGlobalCents: opp.bidGlobalCents ?? null,
        rowVersion: opp.rowVersion,
        /** endereços de entrega para escolher em cada produto (o principal é o vazio) */
        deliveryAddresses: await deliveryAddressesOf(app.db, auth.tenantId, opp.id),
        principalAddress: [[opp.installStreet, opp.installNumber].filter(Boolean).join(', '), opp.installDistrict, opp.installCity].filter(Boolean).join(' · ') || null,
        editable: !TERMINAL_STAGES.includes(opp.stage as (typeof TERMINAL_STAGES)[number]),
      };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/opportunities/:id/items', summary: 'Salva a lista de produtos e serviços (o total vira o valor da oportunidade)', tag: 'Oportunidades', module: 'oportunidades', params: OppParams,
    body: z.object({ rowVersion: z.number().int(), items: z.array(ItemBody).max(300), bidMode: z.enum(BID_MODES).nullable().optional(), bidGlobalCents: cents.nullable().optional(), economics: EconBody.optional(), economicsUpdatedAt: z.string().datetime().nullable().optional() }),
    handler: async ({ app, auth, params, body }) => {
      await app.db.transaction(async (tx) => {
        const opp = await loadOpportunity(tx, auth, params.id);
        if (opp.rowVersion !== body.rowVersion) throw conflict(opp.rowVersion);
        if (TERMINAL_STAGES.includes(opp.stage as (typeof TERMINAL_STAGES)[number])) throw unprocessable('Oportunidade encerrada: os itens não mudam mais.');
        const scoped = usesScopedBaskets(opp);
        const economics = body.economics && scopedEconomicsInput(body.economics as EconInput, scoped);
        const ctx = scoped ? await economicsContext(tx, { ...opp, tenantId: auth.tenantId }) : null;
        if (economics) {
          requireAction(auth, 'ver_financeiro', 'Seu perfil não permite alterar os custos da negociação.');
          if (body.economicsUpdatedAt !== undefined) {
            const [saved] = await tx.select({ updatedAt: s.opportunityEconomics.updatedAt }).from(s.opportunityEconomics).where(eq(s.opportunityEconomics.opportunityId, opp.id)).limit(1).for('update');
            if ((saved?.updatedAt.getTime() ?? null) !== (body.economicsUpdatedAt == null ? null : new Date(body.economicsUpdatedAt).getTime())) throw conflict(opp.rowVersion);
          }
          if (ctx && invalidBasketDoc(economics, ctx)) throw unprocessable('Escolha um documento fiscal ativo da filial e compatível com o tipo da cesta.');
          const errors = econInputErrors(economics);
          if (errors.length) throw unprocessable(errors.join(' '));
          const version = await econSettingsOf(tx, auth.tenantId);
          const publicSector = ctx?.publicSector ?? await publicSectorOf(tx, opp);
          if (!version || netMarginTargetForSector(version.settings, publicSector) == null) throw unprocessable('Configure a margem líquida esperada em Configurações → Viabilidade para salvar os custos.');
          const targetErrors = econTargetErrors(economics, version.settings, publicSector);
          if (targetErrors.length) throw unprocessable(targetErrors.join(' '));
          const paybackErrors = econPaybackErrors(economics, version.settings, publicSector);
          if (paybackErrors.length) throw unprocessable(paybackErrors.join(' '));
        }
        for (const [i, it] of body.items.entries()) {
          it.costProfile = defaultCostProfile(it.dealKind);
          if (ctx) {
            if (!it.basketKind) throw unprocessable(`Item ${i + 1}: informe a cesta de origem.`);
            const basket = (economics ?? ctx.input).scopedBaskets?.[it.basketKind];
            const doc = resolveBasketDoc(it.basketKind, basket?.fiscalDocId, ctx.fiscal.basketDocs ?? []);
            it.fiscalDocTypeId = doc?.id ?? null;
            if (opp.referencePricing) {
              if (it.referenceUnitCents == null) throw unprocessable(`Item ${i + 1}: informe o preço referência tabelado.`);
              const referenceTotal = Math.round(it.qtyMilli * it.referenceUnitCents / 1000);
              if (it.priceDefined !== false && (it.unitCents > it.referenceUnitCents || itemTotal(it) > referenceTotal)) {
                throw unprocessable(`Item ${i + 1}: o preço comercial supera o preço referência.`);
              }
            }
          }
          if (it.priceDefined === false && (it.unitCents !== 0 || it.discountCents !== 0 || it.surchargeCents !== 0)) throw unprocessable(`Item ${i + 1}: sem valor de venda, não informe desconto ou acréscimo.`);
          const err = itemErrors({ ...it, notes: it.notes ?? null, bidUnitCents: it.bidUnitCents ?? null });
          if (err) throw unprocessable(`Item ${i + 1}: ${err}`, [{ path: `items.${i}`, message: err }]);
        }
        if (!scoped && body.items.some((i) => i.priceDefined === false) && body.items.some((i) => i.priceDefined !== false)) throw unprocessable('Informe o valor de todos os produtos ou deixe todos em branco para usar o preço sugerido.');
        const docIds = [...new Set(body.items.map((i) => i.fiscalDocTypeId).filter(Boolean) as string[])];
        if (docIds.length) {
          const found = await tx.select({ id: s.fiscalDocTypes.id }).from(s.fiscalDocTypes).where(and(eq(s.fiscalDocTypes.tenantId, auth.tenantId), inArray(s.fiscalDocTypes.id, docIds)));
          if (found.length !== docIds.length) throw unprocessable('Documento fiscal inválido em algum item.');
        }
        await assertDeliveryAddresses(tx, auth.tenantId, opp.id, body.items.map((i) => i.deliveryAddressId).filter(Boolean) as string[]);
        // documento fiscal pré-preenchido pelo perfil e pelo tipo (venda pura = NF-e; locação; o resto = serviço), da filial da oportunidade
        if (opp.branchId && body.items.some((i) => i.fiscalDocTypeId === undefined)) {
          const bdocs = await tx.select({ id: s.fiscalDocTypes.id, kind: s.fiscalDocTypes.fiscalKind }).from(s.fiscalDocTypes).where(and(eq(s.fiscalDocTypes.tenantId, auth.tenantId), eq(s.fiscalDocTypes.branchId, opp.branchId), eq(s.fiscalDocTypes.active, true))).orderBy(asc(s.fiscalDocTypes.code));
          for (const it of body.items) {
            if (it.fiscalDocTypeId !== undefined) continue; // null = o usuário deixou sem documento de propósito
            const prof = it.costProfile ?? defaultCostProfile(it.dealKind as DealKind);
            const want = prof === 'fornecimento' && it.dealKind === 'venda' ? 'venda' : it.dealKind === 'locacao' ? 'locacao' : 'servico';
            it.fiscalDocTypeId = bdocs.find((d) => d.kind === want)?.id ?? null;
          }
        }
        const bid = await isBid(tx, auth.tenantId, opp);
        const before = await tx.select().from(s.opportunityItems).where(eq(s.opportunityItems.opportunityId, opp.id)).orderBy(asc(s.opportunityItems.position));
        const beforeTotals = itemsTotals(before);
        await tx.delete(s.opportunityItems).where(and(eq(s.opportunityItems.opportunityId, opp.id), eq(s.opportunityItems.tenantId, auth.tenantId)));
        // resultado do pregão por item (nosso final e vencedora) acompanha o item de mesma descrição ao salvar a lista
        const prevRes = new Map<string, (typeof before)[number][]>();
        for (const b of before) { const k = b.description.trim().toLowerCase(); prevRes.set(k, [...(prevRes.get(k) ?? []), b]); }
        const carry = (desc: string) => {
          const b = prevRes.get(desc.trim().toLowerCase())?.shift();
          return b ? { linkBandwidthMilliMbps: b.linkBandwidthMilliMbps, linkProtected: b.linkProtected, finalUnitCents: b.finalUnitCents, winnerIsUs: b.winnerIsUs, winnerCompany: b.winnerCompany, winnerUnitCents: b.winnerUnitCents, itemCode: b.itemCode, unitLabel: b.unitLabel } : {};
        };
        if (body.items.length) {
          await tx.insert(s.opportunityItems).values(body.items.map((it, position) => {
            const prior = carry(it.description);
            const linkBandwidthMilliMbps = scoped && isMonthlyKind(it.basketKind ?? it.dealKind)
              ? it.linkBandwidthMilliMbps === undefined ? prior.linkBandwidthMilliMbps ?? null : it.linkBandwidthMilliMbps
              : null;
            const { itemCode: priorCode, unitLabel: priorUnit, ...priorBid } = prior as typeof prior & { itemCode?: string | null; unitLabel?: string | null };
            return {
              ...(bid ? priorBid : {}),
              linkBandwidthMilliMbps,
              linkProtected: linkBandwidthMilliMbps != null && (it.linkProtected ?? prior.linkProtected ?? false),
              basketKind: scoped ? it.basketKind : null, referenceUnitCents: scoped && opp.referencePricing ? it.referenceUnitCents : null,
              tenantId: auth.tenantId, opportunityId: opp.id, position, description: it.description, unit: it.unit, itemCode: (it.itemCode === undefined ? priorCode : it.itemCode) || null, unitLabel: (it.unitLabel === undefined ? priorUnit : it.unitLabel) || null, qtyMilli: it.qtyMilli, unitCents: it.unitCents, priceDefined: it.priceDefined ?? (it.unitCents > 0 || it.surchargeCents > 0),
              discountCents: it.discountCents, surchargeCents: it.surchargeCents, notes: it.notes ?? null, bidUnitCents: bid ? it.bidUnitCents ?? null : null, fiscalDocTypeId: it.fiscalDocTypeId ?? null, deliveryAddressId: it.deliveryAddressId ?? null, costProfile: defaultCostProfile(it.dealKind), dealKind: it.dealKind, section: it.section ?? 0, createdBy: auth.userId,
            };
          }));
        }
        // cada item lançado/importado fica no catálogo para as próximas negociações (último valor e tipo usados)
        const seen = new Set<string>();
        for (const it of body.items) {
          const key = it.description.trim().toLowerCase();
          if (!key || seen.has(key)) continue;
          seen.add(key);
          await tx.execute(sql`
            insert into product_catalog (tenant_id, description, unit, last_unit_cents, last_price_defined, deal_kind, fiscal_doc_type_id)
            values (${auth.tenantId}, ${it.description.trim().slice(0, 300)}, ${it.unit}, ${it.unitCents}, ${it.priceDefined ?? true}, ${it.dealKind}, ${it.fiscalDocTypeId ?? null})
            on conflict (tenant_id, lower(description)) do update set unit = excluded.unit, last_unit_cents = case when ${scoped && it.priceDefined === false} then product_catalog.last_unit_cents else excluded.last_unit_cents end,
              last_price_defined = case when ${scoped && it.priceDefined === false} then product_catalog.last_price_defined else excluded.last_price_defined end, deal_kind = excluded.deal_kind,
              fiscal_doc_type_id = coalesce(excluded.fiscal_doc_type_id, product_catalog.fiscal_doc_type_id), times_used = product_catalog.times_used + 1, last_used_at = now()`);
        }
        const totals = itemsTotals(body.items.map((i) => ({ ...i, bidUnitCents: bid ? i.bidUnitCents ?? null : null })));
        // com itens, o valor da oportunidade é a soma deles; sem itens, volta ao plano (se houver)
        let valueCents: number | null = totals.total;
        if (!body.items.length) {
          const [p] = opp.planId ? await tx.select({ price: s.plans.priceCents }).from(s.plans).where(eq(s.plans.id, opp.planId)).limit(1) : [];
          valueCents = p?.price ?? null;
        }
        const bidMode = bid ? body.bidMode ?? opp.bidMode ?? null : null;
        const bidGlobalCents = bid && bidMode === 'global' ? body.bidGlobalCents ?? null : null;
        const updated = await tx.update(s.opportunities).set({ valueCents, bidMode, bidGlobalCents, updatedAt: new Date(), rowVersion: bumpVersion() })
          .where(and(eq(s.opportunities.id, opp.id), eq(s.opportunities.rowVersion, body.rowVersion))).returning({ rowVersion: s.opportunities.rowVersion });
        if (!updated.length) throw conflict(opp.rowVersion);
        let result;
        if (economics) {
          const input = await learnCostLines(tx, auth.tenantId, auth.userId, await resolveCostLines(tx, auth.tenantId, economics));
          result = await saveEconomics(tx, { ...opp, tenantId: auth.tenantId }, input, auth.userId, 'produtos_e_custos');
          if (!result) throw unprocessable('Parâmetros de viabilidade não encontrados.');
        }
        if (scoped && !opp.referencePricing) {
          const current = result ?? computeEconomics(await economicsContext(tx, { ...opp, tenantId: auth.tenantId }));
          for (const kind of DEAL_KINDS) {
            const next = body.items.filter((it) => it.basketKind === kind);
            if (commercialAllocation(before, kind) === commercialAllocation(next, kind)) continue;
            const total = itemsTotals(next).total;
            const cell = current?.deal?.cells.find((c) => c.basketKind === kind);
            if (total > 0 && (cell?.suggestedCents == null || total > cell.suggestedCents)) {
              throw unprocessable(`${DEAL_KIND_LABELS[kind]}: a distribuição comercial deve caber no preço sugerido da cesta. Confira custos, documento fiscal e margem.`);
            }
          }
        }
        // perfil de custo alterado na oportunidade fica no histórico (e na fotografia da viabilidade ao fechar)
        const profOf = (x: { costProfile?: string | null; dealKind: string }) => (x.costProfile ?? defaultCostProfile(x.dealKind as DealKind)) as CostProfile;
        const profChanges = body.items.flatMap((it) => { const b = before.find((x) => x.description.trim().toLowerCase() === it.description.trim().toLowerCase()); return b && profOf(b) !== profOf(it) ? [`${it.description}: ${COST_PROFILE_SHORT[profOf(b)]} → ${COST_PROFILE_SHORT[profOf(it)]}`] : []; });
        await tx.insert(s.opportunityEvents).values({
          tenantId: auth.tenantId, opportunityId: opp.id, type: 'updated', actorId: auth.userId, rowVersion: updated[0]!.rowVersion,
          payload: { changed: { ...(profChanges.length ? { 'perfil de custo': { from: '', to: profChanges.join('; ') } } : {}), itens: { from: `${beforeTotals.count} item(ns) · ${(beforeTotals.total / 100).toFixed(2)}`, to: `${totals.count} item(ns) · ${(totals.total / 100).toFixed(2)}` }, ...(bid && (bidMode !== (opp.bidMode ?? null) || bidGlobalCents !== (opp.bidGlobalCents ?? null)) ? { lance: { from: opp.bidMode ?? null, to: bidMode === 'global' ? `global ${((bidGlobalCents ?? 0) / 100).toFixed(2)}` : bidMode } } : {}) } },
        });
      });
      return opportunityDto(await loadOpportunity(app.db, auth, params.id));
    },
  }),
  defineRoute({
    method: 'PUT', url: '/opportunities/:id/items/bid-results', summary: 'Licitação: resultado por item (nosso preço unitário final e o da empresa vencedora). Vale também depois do encerramento', tag: 'Oportunidades', module: 'oportunidades', params: OppParams,
    body: z.object({ rowVersion: z.number().int(), items: z.array(z.object({ id: z.string().uuid(), finalUnitCents: cents.nullable(), winnerIsUs: z.boolean().default(false), winnerCompany: z.string().trim().max(200).nullable().optional(), winnerUnitCents: cents.nullable() })).max(300) }),
    handler: async ({ app, auth, params, body }) => {
      await app.db.transaction(async (tx) => {
        const opp = await loadOpportunity(tx, auth, params.id);
        if (opp.rowVersion !== body.rowVersion) throw conflict(opp.rowVersion);
        if (!(await isBid(tx, auth.tenantId, opp))) throw unprocessable('Resultado por item é só para oportunidades do tipo Licitação.');
        const rows = await tx.select().from(s.opportunityItems).where(and(eq(s.opportunityItems.opportunityId, opp.id), eq(s.opportunityItems.tenantId, auth.tenantId)));
        const byId = new Map(rows.map((r) => [r.id, r]));
        const fmt = (c: number | null) => (c == null ? '—' : (c / 100).toFixed(2));
        const describe = (r: { description: string; finalUnitCents: number | null; winnerIsUs: boolean; winnerCompany: string | null; winnerUnitCents: number | null }) =>
          `${r.description}: nosso ${fmt(r.finalUnitCents)}, vencedora ${r.winnerIsUs ? 'nós' : r.winnerCompany ?? '—'} ${r.winnerIsUs ? fmt(r.finalUnitCents) : fmt(r.winnerUnitCents)}`;
        const from: string[] = [], to: string[] = [];
        for (const [i, it] of body.items.entries()) {
          const cur = byId.get(it.id);
          if (!cur) throw unprocessable(`Item ${i + 1} não é desta oportunidade.`);
          const next = { finalUnitCents: it.finalUnitCents, winnerIsUs: it.winnerIsUs, winnerCompany: it.winnerIsUs ? null : it.winnerCompany?.trim() || null, winnerUnitCents: it.winnerIsUs ? null : it.winnerUnitCents };
          const err = bidItemResultError(next);
          if (err) throw unprocessable(`${cur.description}: ${err}`, [{ path: `items.${i}`, message: err }]);
          const a = describe(cur), b = describe({ ...cur, ...next });
          if (a === b) continue;
          from.push(a); to.push(b);
          await tx.update(s.opportunityItems).set(next).where(and(eq(s.opportunityItems.id, cur.id), eq(s.opportunityItems.tenantId, auth.tenantId)));
        }
        const updated = await tx.update(s.opportunities).set({ updatedAt: new Date(), rowVersion: bumpVersion() })
          .where(and(eq(s.opportunities.id, opp.id), eq(s.opportunities.rowVersion, body.rowVersion))).returning({ rowVersion: s.opportunities.rowVersion });
        if (!updated.length) throw conflict(opp.rowVersion);
        if (to.length) await tx.insert(s.opportunityEvents).values({ tenantId: auth.tenantId, opportunityId: opp.id, type: 'updated', actorId: auth.userId, rowVersion: updated[0]!.rowVersion, payload: { changed: { 'resultado por item': { from: from.join('; '), to: to.join('; ') } } } });
      });
      const opp = await loadOpportunity(app.db, auth, params.id);
      const rows = await app.db.select().from(s.opportunityItems).where(and(eq(s.opportunityItems.opportunityId, opp.id), eq(s.opportunityItems.tenantId, auth.tenantId))).orderBy(asc(s.opportunityItems.position));
      return { rowVersion: opp.rowVersion, items: rows };
    },
  }),
];
