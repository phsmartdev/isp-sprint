/**
 * Marketing → ABM: plano trimestral e pirâmide (Playbook ABM, fase 1).
 * A base elegível vem do CRM (contas visíveis para quem consulta); score IPC e classe estratégica são só lidos.
 * O Tier sai do score pelas faixas aprovadas. Nada é incluído, criado ou disparado automaticamente.
 */
import { and, asc, desc, eq, ilike, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  ABM_PLAN_STATUSES, ABM_STRATEGIC_CLASSES, DEFAULT_ABM_TIER_BANDS, atLeast, buildPyramid, pendingReasons, planTransition, quarterBounds, selectionRule, tierFromScore, validateTierBands,
  type AbmPlanStatus, type AbmPyramidTier, type AbmTierBands,
} from '@isp/domain';
import { defineRoute, IdParams, type RouteDef } from '../http/route';
import { conflict, forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { assertAssignableUser, level, ownerScope } from '../services/scope';

const C_ID = sql.raw('"contacts"."id"'), C_TENANT = sql.raw('"contacts"."tenant_id"');
const contactVisible = (auth: AuthContext) => ownerScope(auth, 'clientes', { tenantId: s.contacts.tenantId, ownerId: s.contacts.ownerId, deletedAt: s.contacts.deletedAt });
/** Gestão do plano (criar, aprovar, iniciar, encerrar, faixas, ajuste de Tier, mudar a seleção depois da aprovação). */
const isManager = (auth: AuthContext) => atLeast(level(auth, 'clientes'), 'total');
/** Montar a seleção enquanto o plano está em rascunho. */
const canSelect = (auth: AuthContext) => atLeast(level(auth, 'clientes'), 'equipe');
const needManager = (auth: AuthContext) => { if (!isManager(auth)) throw forbidden('Só a gestão do ABM (acesso total a Clientes) pode fazer isso.'); };

// ------------------------------------------------------------ leitura do CRM (fonte oficial)
const SCORE = sql<number | null>`coalesce(
  (select case when ca.snapshot->'ipc'->>'total' ~ '^[0-9]+$' then (ca.snapshot->'ipc'->>'total')::int end from cs_accounts ca where ca.tenant_id = ${C_TENANT} and ca.contact_id = ${C_ID} limit 1),
  (select x.score from cs_assessments x where x.tenant_id = ${C_TENANT} and x.contact_id = ${C_ID} and x.kind = 'ipc' and x.level = 'completa' order by x.created_at desc limit 1))`;
const ASSESSED = sql<string | null>`(select to_char(max(x.created_at), 'YYYY-MM-DD') from cs_assessments x where x.tenant_id = ${C_TENANT} and x.contact_id = ${C_ID} and x.kind = 'ipc')`;
const CLASS = sql<string | null>`(select cc.class_key from contact_classifications cc where cc.tenant_id = ${C_TENANT} and cc.contact_id = ${C_ID} order by cc.created_at desc limit 1)`;
const CLUSTERS = sql<string[]>`array(select c.name from abm_account_clusters ac join abm_clusters c on c.id = ac.cluster_id where ac.contact_id = ${C_ID} order by c.sort, c.name)`;
const tierSql = (b: AbmTierBands) => sql<number | null>`(case when ${SCORE} is null then null when ${SCORE} > ${b.tier1Above} then 1 when ${SCORE} >= ${b.tier2From} then 2 else 3 end)`;
const market = (nature: string | null) => (nature === 'publica' ? 'B2G' : 'B2B');

type Facts = { contactId: string; name: string; segment: string; nature: string | null; city: string | null; ownerName: string | null; score: number | null; assessedAt: string | null; classKey: string | null; inAbm: boolean; clusters: string[] };
async function crmFacts(db: DbOrTx, auth: AuthContext, ids: string[], onlyVisible = true): Promise<Map<string, Facts>> {
  if (!ids.length) return new Map();
  const rows = await db.select({ contactId: s.contacts.id, name: s.contacts.name, segment: s.contacts.segment, nature: s.contacts.nature, city: s.contacts.city, ownerName: s.users.name, score: SCORE, assessedAt: ASSESSED, classKey: CLASS, clusters: CLUSTERS,
    inAbm: sql<boolean>`exists (select 1 from abm_accounts aa where aa.tenant_id = ${C_TENANT} and aa.contact_id = ${C_ID})` })
    .from(s.contacts).leftJoin(s.users, eq(s.users.id, s.contacts.ownerId))
    .where(and(onlyVisible ? contactVisible(auth) : and(eq(s.contacts.tenantId, auth.tenantId), isNull(s.contacts.deletedAt)), inArray(s.contacts.id, ids)));
  return new Map(rows.map((r) => [r.contactId, { ...r, score: r.score == null ? null : Number(r.score) }]));
}

// ------------------------------------------------------------ faixas aprovadas (abm_settings, versionado)
export async function abmTierBands(db: DbOrTx, tenantId: string): Promise<AbmTierBands & { version: number; custom: boolean }> {
  const [r] = await db.select().from(s.abmSettings).where(eq(s.abmSettings.tenantId, tenantId)).orderBy(desc(s.abmSettings.version)).limit(1);
  const b = (r?.config as { tierBands?: AbmTierBands } | undefined)?.tierBands;
  return { ...(b ?? DEFAULT_ABM_TIER_BANDS), version: r?.version ?? 0, custom: !!b };
}
const planBands = async (db: DbOrTx, p: typeof s.abmQuarterPlans.$inferSelect) => (p.bands ? { tier1Above: p.bands.tier1Above, tier2From: p.bands.tier2From } : await abmTierBands(db, p.tenantId));

const event = (db: DbOrTx, auth: AuthContext, planId: string, type: string, payload: Record<string, unknown> = {}, contactId: string | null = null) =>
  db.insert(s.abmQuarterEvents).values({ tenantId: auth.tenantId, planId, contactId, type, payload, actorId: auth.userId });

export async function loadPlan(db: DbOrTx, auth: AuthContext, id: string, lock = false) {
  const q = db.select().from(s.abmQuarterPlans).where(and(eq(s.abmQuarterPlans.id, id), eq(s.abmQuarterPlans.tenantId, auth.tenantId)));
  const [p] = lock ? await q.for('update') : await q;
  if (!p) throw notFound('Plano trimestral não encontrado.');
  return p;
}
const activeAccounts = (db: DbOrTx, planId: string) => db.select().from(s.abmQuarterAccounts).where(and(eq(s.abmQuarterAccounts.planId, planId), isNull(s.abmQuarterAccounts.removedAt)));

/** Visão do plano: contas visíveis para quem consulta, com o Tier atual do CRM (ou o congelado, se encerrado). */
export async function planView(db: DbOrTx, auth: AuthContext, p: typeof s.abmQuarterPlans.$inferSelect) {
  const bands = await planBands(db, p);
  const rows = await activeAccounts(db, p.id);
  const facts = await crmFacts(db, auth, rows.map((r) => r.contactId));
  const hidden = rows.filter((r) => !facts.has(r.contactId)).length;
  const accounts = rows.filter((r) => facts.has(r.contactId)).map((r) => {
    const f = facts.get(r.contactId)!;
    const closed = p.status === 'encerrado' && r.frozen;
    const score = closed ? r.frozen!.score : f.score;
    const classKey = closed ? r.frozen!.classKey : f.classKey;
    const crmTier = tierFromScore(score, bands);
    const tier = (closed ? r.frozen!.tier : (r.tierOverride ?? crmTier)) as AbmPyramidTier | null;
    return {
      contactId: r.contactId, name: f.name, segment: f.segment, nature: f.nature, market: market(f.nature), city: f.city, ownerName: f.ownerName, inAbm: f.inAbm, clusters: f.clusters ?? [],
      score, assessedAt: closed ? r.frozen!.assessedAt : f.assessedAt, classKey, crmTier, tier, tierOverride: r.tierOverride, tierOverrideReason: r.tierOverrideReason,
      pending: pendingReasons({ score, classKey }), justification: r.justification, selectedAt: r.selectedAt, frozen: !!closed,
    };
  });
  const pyramid = buildPyramid(accounts, p.capacity);
  const events = await db.select({ id: s.abmQuarterEvents.id, type: s.abmQuarterEvents.type, payload: s.abmQuarterEvents.payload, createdAt: s.abmQuarterEvents.createdAt, actorName: s.users.name, contactName: s.contacts.name })
    .from(s.abmQuarterEvents).leftJoin(s.users, eq(s.users.id, s.abmQuarterEvents.actorId)).leftJoin(s.contacts, eq(s.contacts.id, s.abmQuarterEvents.contactId))
    .where(eq(s.abmQuarterEvents.planId, p.id)).orderBy(desc(s.abmQuarterEvents.createdAt)).limit(60);
  const [owner] = await db.select({ name: s.users.name }).from(s.users).where(eq(s.users.id, p.ownerId));
  return {
    plan: { ...p, ownerName: owner?.name ?? null }, bands, accounts, pyramid: { tiers: pyramid.tiers.map(({ items, ...t }) => ({ ...t, accounts: items.map((a) => a.contactId) })), pending: pyramid.pending.map((a) => a.contactId) },
    hiddenAccounts: hidden, events: isManager(auth) ? events : events.map((e) => ({ ...e, payload: {} })),
    you: { manage: isManager(auth), select: canSelect(auth) && selectionRule(p.status as AbmPlanStatus) === 'livre' || isManager(auth) && selectionRule(p.status as AbmPlanStatus) !== 'bloqueada', selection: selectionRule(p.status as AbmPlanStatus) },
  };
}

const Capacity = z.object({ '1': z.number().int().min(0).max(1000).optional(), '2': z.number().int().min(0).max(5000).optional(), '3': z.number().int().min(0).max(20000).optional() });

export const abmPlanRoutes: RouteDef<any, any, any>[] = [
  defineRoute({
    method: 'GET', url: '/abm/plans', summary: 'Planos trimestrais do ABM (ano, trimestre, situação e quantidade de contas-alvo)', tag: 'Marketing', module: 'clientes',
    handler: async ({ app, auth }) => {
      const rows = await app.db.select({ p: s.abmQuarterPlans, n: sql<number>`(select count(*)::int from abm_quarter_accounts qa where qa.plan_id = ${s.abmQuarterPlans.id} and qa.removed_at is null)` })
        .from(s.abmQuarterPlans).where(eq(s.abmQuarterPlans.tenantId, auth.tenantId)).orderBy(desc(s.abmQuarterPlans.year), desc(s.abmQuarterPlans.quarter));
      return { items: rows.map((r) => ({ id: r.p.id, year: r.p.year, quarter: r.p.quarter, status: r.p.status, startsOn: r.p.startsOn, endsOn: r.p.endsOn, accounts: r.n })), bands: await abmTierBands(app.db, auth.tenantId), you: { manage: isManager(auth) } };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/abm/plans/bands', summary: 'Faixas de Tier pelo score IPC (nova versão da configuração do ABM; vale para planos ainda não aprovados)', tag: 'Marketing', module: 'clientes', min: 'total',
    body: z.object({ tier1Above: z.number().int(), tier2From: z.number().int(), note: z.string().trim().min(5).max(500) }),
    handler: async ({ app, auth, body }) => {
      const err = validateTierBands(body);
      if (err) throw unprocessable(err);
      return app.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`abm-settings:${auth.tenantId}`}))`);
        const [cur] = await tx.select().from(s.abmSettings).where(eq(s.abmSettings.tenantId, auth.tenantId)).orderBy(desc(s.abmSettings.version)).limit(1);
        const version = (cur?.version ?? 0) + 1;
        await tx.insert(s.abmSettings).values({ tenantId: auth.tenantId, version, config: { ...(cur?.config ?? {}), tierBands: { tier1Above: body.tier1Above, tier2From: body.tier2From } }, note: body.note, createdBy: auth.userId });
        return { version };
      });
    },
  }),
  defineRoute({
    method: 'POST', url: '/abm/plans', summary: 'Novo plano trimestral em rascunho (ano e trimestre; um por trimestre). Não copia contas de outro trimestre.', tag: 'Marketing', module: 'clientes', min: 'total',
    body: z.object({ year: z.number().int().min(2024).max(2100), quarter: z.number().int().min(1).max(4), objective: z.string().trim().max(1000).nullable().default(null), ownerId: z.string().uuid().optional(), capacity: Capacity.default({}) }),
    handler: async ({ app, auth, body, reply }) => app.db.transaction(async (tx) => {
      const ownerId = body.ownerId ?? auth.userId;
      await assertAssignableUser(tx, auth, 'clientes', ownerId);
      const [dup] = await tx.select({ id: s.abmQuarterPlans.id }).from(s.abmQuarterPlans).where(and(eq(s.abmQuarterPlans.tenantId, auth.tenantId), eq(s.abmQuarterPlans.year, body.year), eq(s.abmQuarterPlans.quarter, body.quarter)));
      if (dup) throw unprocessable('Já existe um plano para este trimestre.');
      const [p] = await tx.insert(s.abmQuarterPlans).values({ tenantId: auth.tenantId, year: body.year, quarter: body.quarter, ...quarterBounds(body.year, body.quarter), objective: body.objective, ownerId, capacity: body.capacity, createdBy: auth.userId }).returning();
      await event(tx, auth, p!.id, 'criado', { year: body.year, quarter: body.quarter });
      reply.code(201);
      return { id: p!.id };
    }),
  }),
  defineRoute({
    method: 'GET', url: '/abm/plans/:id', summary: 'Plano trimestral: contas-alvo com score, classe e Tier do CRM, pirâmide, pendências e trilha', tag: 'Marketing', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => planView(app.db, auth, await loadPlan(app.db, auth, params.id)),
  }),
  defineRoute({
    method: 'PATCH', url: '/abm/plans/:id', summary: 'Objetivo, dono e capacidade por Tier do plano (não muda depois de encerrado)', tag: 'Marketing', module: 'clientes', min: 'total', params: IdParams,
    body: z.object({ rowVersion: z.number().int(), objective: z.string().trim().max(1000).nullable().optional(), ownerId: z.string().uuid().optional(), capacity: Capacity.optional() }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const p = await loadPlan(tx, auth, params.id, true);
      if (p.rowVersion !== body.rowVersion) throw conflict(p.rowVersion);
      if (p.status === 'encerrado') throw unprocessable('Plano encerrado não muda.');
      if (body.ownerId && body.ownerId !== p.ownerId) await assertAssignableUser(tx, auth, 'clientes', body.ownerId);
      const { rowVersion: _rv, ...rest } = body;
      const changed = Object.keys(rest).filter((k) => JSON.stringify((rest as Record<string, unknown>)[k]) !== JSON.stringify((p as Record<string, unknown>)[k]));
      await tx.update(s.abmQuarterPlans).set({ ...rest, updatedAt: new Date(), rowVersion: sql`${s.abmQuarterPlans.rowVersion} + 1` }).where(eq(s.abmQuarterPlans.id, p.id));
      if (changed.length) await event(tx, auth, p.id, 'alterado', { fields: changed, from: Object.fromEntries(changed.map((k) => [k, (p as Record<string, unknown>)[k]])), to: Object.fromEntries(changed.map((k) => [k, (rest as Record<string, unknown>)[k]])) });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/plans/:id/status', summary: 'Aprovar, voltar para rascunho, iniciar ou encerrar o plano. Aprovar grava as faixas; encerrar congela score, Tier e classe de cada conta.', tag: 'Marketing', module: 'clientes', min: 'total', params: IdParams,
    body: z.object({ rowVersion: z.number().int(), to: z.enum(ABM_PLAN_STATUSES), note: z.string().trim().max(500).optional() }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const p = await loadPlan(tx, auth, params.id, true);
      if (p.rowVersion !== body.rowVersion) throw conflict(p.rowVersion);
      const rows = await activeAccounts(tx, p.id);
      const err = planTransition(p.status as AbmPlanStatus, body.to, { accounts: rows.length, objective: p.objective });
      if (err) throw unprocessable(err);
      if (body.to === 'rascunho' && !body.note) throw unprocessable('Diga por que o plano volta para rascunho.', [{ path: 'note', message: 'Informe o motivo' }]);
      const patch: Partial<typeof s.abmQuarterPlans.$inferInsert> = { status: body.to };
      if (body.to === 'aprovado') { const b = await abmTierBands(tx, auth.tenantId); Object.assign(patch, { bands: { tier1Above: b.tier1Above, tier2From: b.tier2From, version: b.version }, approvedBy: auth.userId, approvedAt: new Date() }); }
      if (body.to === 'rascunho') Object.assign(patch, { bands: null, approvedBy: null, approvedAt: null });
      if (body.to === 'encerrado') {
        const bands = await planBands(tx, p);
        const facts = await crmFacts(tx, auth, rows.map((r) => r.contactId), false);
        for (const r of rows) {
          const f = facts.get(r.contactId);
          const score = f?.score ?? null;
          await tx.update(s.abmQuarterAccounts).set({ frozen: { score, tier: r.tierOverride ?? tierFromScore(score, bands), classKey: f?.classKey ?? null, assessedAt: f?.assessedAt ?? null, overridden: r.tierOverride != null } }).where(eq(s.abmQuarterAccounts.id, r.id));
        }
        Object.assign(patch, { closedBy: auth.userId, closedAt: new Date() });
      }
      await tx.update(s.abmQuarterPlans).set({ ...patch, updatedAt: new Date(), rowVersion: sql`${s.abmQuarterPlans.rowVersion} + 1` }).where(eq(s.abmQuarterPlans.id, p.id));
      await event(tx, auth, p.id, `status:${body.to}`, { from: p.status, note: body.note ?? null, accounts: rows.length });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'GET', url: '/abm/plans/:id/base', summary: 'Base elegível do CRM para o plano: busca e filtros por mercado, Tier, classe e pendência (só contas da sua carteira)', tag: 'Marketing', module: 'clientes', params: IdParams,
    query: z.object({ q: z.string().max(100).optional(), market: z.enum(['B2G', 'B2B']).optional(), tier: z.enum(['1', '2', '3', 'sem']).optional(), classKey: z.enum([...ABM_STRATEGIC_CLASSES, 'sem']).optional(), inAbm: z.coerce.boolean().optional(), clusterId: z.string().uuid().optional(), page: z.coerce.number().int().min(1).max(500).default(1) }),
    handler: async ({ app, auth, params, query: q }) => {
      const p = await loadPlan(app.db, auth, params.id);
      const bands = await planBands(app.db, p);
      const T = tierSql(bands);
      const w: SQL[] = [contactVisible(auth), sql`not exists (select 1 from abm_quarter_accounts qa where qa.plan_id = ${p.id} and qa.contact_id = ${C_ID} and qa.removed_at is null)`];
      if (q.q) w.push(ilike(s.contacts.name, `%${q.q.replace(/[%_\\]/g, '\\$&')}%`));
      if (q.market) w.push(q.market === 'B2G' ? eq(s.contacts.nature, 'publica') : sql`coalesce(${s.contacts.nature}, '') <> 'publica'`);
      if (q.tier) w.push(q.tier === 'sem' ? sql`${SCORE} is null` : sql`${T} = ${Number(q.tier)}`);
      if (q.classKey) w.push(q.classKey === 'sem' ? sql`${CLASS} is null` : sql`${CLASS} = ${q.classKey}`);
      if (q.clusterId) w.push(sql`exists (select 1 from abm_account_clusters ac where ac.contact_id = ${C_ID} and ac.cluster_id = ${q.clusterId})`);
      if (q.inAbm) w.push(sql`exists (select 1 from abm_accounts aa where aa.tenant_id = ${C_TENANT} and aa.contact_id = ${C_ID})`);
      const size = 50;
      const rows = await app.db.select({ contactId: s.contacts.id, name: s.contacts.name, segment: s.contacts.segment, nature: s.contacts.nature, city: s.contacts.city, score: SCORE, classKey: CLASS, assessedAt: ASSESSED, clusters: CLUSTERS,
        inAbm: sql<boolean>`exists (select 1 from abm_accounts aa where aa.tenant_id = ${C_TENANT} and aa.contact_id = ${C_ID})`, total: sql<number>`count(*) over ()::int` })
        .from(s.contacts).where(and(...w)).orderBy(sql`${SCORE} desc nulls last`, asc(s.contacts.name)).limit(size).offset((q.page - 1) * size);
      return {
        items: rows.map(({ total: _t, ...r }) => { const score = r.score == null ? null : Number(r.score); return { ...r, score, market: market(r.nature), tier: tierFromScore(score, bands), pending: pendingReasons({ score, classKey: r.classKey }) }; }),
        total: rows[0]?.total ?? 0, page: q.page, pageSize: size, bands,
      };
    },
  }),
  defineRoute({
    method: 'POST', url: '/abm/plans/:id/accounts', summary: 'Inclui contas-alvo (IDs do CRM) no plano. Depois de aprovado, só a gestão, com motivo.', tag: 'Marketing', module: 'clientes', params: IdParams,
    body: z.object({ contactIds: z.array(z.string().uuid()).min(1).max(200), justification: z.string().trim().max(500).optional() }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const p = await loadPlan(tx, auth, params.id, true);
      const rule = selectionRule(p.status as AbmPlanStatus);
      if (rule === 'bloqueada') throw unprocessable('Plano encerrado: a seleção está congelada.');
      if (rule === 'livre' && !canSelect(auth)) throw forbidden('Sem permissão para montar a seleção.');
      if (rule === 'com_motivo') { needManager(auth); if (!body.justification || body.justification.length < 5) throw unprocessable('O plano já foi aprovado: diga por que esta conta entra agora.', [{ path: 'justification', message: 'Informe o motivo' }]); }
      const ids = [...new Set(body.contactIds)];
      const visible = await tx.select({ id: s.contacts.id }).from(s.contacts).where(and(contactVisible(auth), inArray(s.contacts.id, ids)));
      if (visible.length !== ids.length) throw unprocessable('Alguma conta não está no CRM ou não está na sua carteira.');
      const already = new Set((await activeAccounts(tx, p.id)).map((r) => r.contactId));
      const add = ids.filter((x) => !already.has(x));
      if (add.length) await tx.insert(s.abmQuarterAccounts).values(add.map((contactId) => ({ tenantId: auth.tenantId, planId: p.id, contactId, justification: body.justification ?? null, selectedBy: auth.userId })));
      for (const c of add) await event(tx, auth, p.id, 'conta_incluida', { justification: body.justification ?? null, afterApproval: rule === 'com_motivo' }, c);
      return { added: add.length, skipped: ids.length - add.length };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/plans/:id/accounts/:contactId/remove', summary: 'Retira a conta do plano (com motivo depois da aprovação). Bloqueado se houver play em andamento na conta no período.', tag: 'Marketing', module: 'clientes',
    params: z.object({ id: z.string().uuid(), contactId: z.string().uuid() }), body: z.object({ reason: z.string().trim().max(500).optional() }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const p = await loadPlan(tx, auth, params.id, true);
      const rule = selectionRule(p.status as AbmPlanStatus);
      if (rule === 'bloqueada') throw unprocessable('Plano encerrado: a seleção está congelada.');
      if (rule === 'livre' && !canSelect(auth)) throw forbidden('Sem permissão para mudar a seleção.');
      if (rule === 'com_motivo') { needManager(auth); if (!body.reason || body.reason.length < 5) throw unprocessable('O plano já foi aprovado: diga por que a conta sai.', [{ path: 'reason', message: 'Informe o motivo' }]); }
      const [r] = await tx.select().from(s.abmQuarterAccounts).where(and(eq(s.abmQuarterAccounts.planId, p.id), eq(s.abmQuarterAccounts.contactId, params.contactId), isNull(s.abmQuarterAccounts.removedAt)));
      if (!r) throw notFound('Esta conta não está no plano.');
      const [run] = await tx.select({ id: s.abmPlayRuns.id }).from(s.abmPlayRuns).where(and(eq(s.abmPlayRuns.tenantId, auth.tenantId), eq(s.abmPlayRuns.contactId, params.contactId), eq(s.abmPlayRuns.status, 'em_andamento'), sql`${s.abmPlayRuns.startOn} <= ${p.endsOn}`)).limit(1);
      if (run) throw unprocessable('A conta tem play em andamento neste período. Conclua ou cancele a play antes de retirá-la do plano.');
      await tx.update(s.abmQuarterAccounts).set({ removedAt: new Date(), removedBy: auth.userId, removedReason: body.reason ?? null }).where(eq(s.abmQuarterAccounts.id, r.id));
      await event(tx, auth, p.id, 'conta_retirada', { reason: body.reason ?? null }, params.contactId);
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/plans/:id/accounts/:contactId/tier', summary: 'Ajuste autorizado do Tier da conta no plano, com motivo e trilha. Não muda score, categoria nem classe no CRM.', tag: 'Marketing', module: 'clientes', min: 'total',
    params: z.object({ id: z.string().uuid(), contactId: z.string().uuid() }), body: z.object({ tier: z.number().int().min(1).max(3).nullable(), reason: z.string().trim().min(5).max(500) }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const p = await loadPlan(tx, auth, params.id, true);
      if (p.status === 'encerrado') throw unprocessable('Plano encerrado: correções exigem uma nova versão do resultado.');
      const [r] = await tx.select().from(s.abmQuarterAccounts).where(and(eq(s.abmQuarterAccounts.planId, p.id), eq(s.abmQuarterAccounts.contactId, params.contactId), isNull(s.abmQuarterAccounts.removedAt)));
      if (!r) throw notFound('Esta conta não está no plano.');
      await tx.update(s.abmQuarterAccounts).set({ tierOverride: body.tier, tierOverrideReason: body.tier == null ? null : body.reason }).where(eq(s.abmQuarterAccounts.id, r.id));
      await event(tx, auth, p.id, 'tier_ajustado', { from: r.tierOverride, to: body.tier, reason: body.reason }, params.contactId);
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'GET', url: '/abm/plans/:id/reuse', summary: 'Contas do plano anterior para reaproveitar (seleção explícita; nada é copiado sozinho). Revalida se a conta ainda está no CRM e na sua carteira.', tag: 'Marketing', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const p = await loadPlan(app.db, auth, params.id);
      const [prev] = await app.db.select().from(s.abmQuarterPlans).where(and(eq(s.abmQuarterPlans.tenantId, auth.tenantId), sql`(${s.abmQuarterPlans.year} * 4 + ${s.abmQuarterPlans.quarter}) < ${p.year * 4 + p.quarter}`)).orderBy(desc(s.abmQuarterPlans.year), desc(s.abmQuarterPlans.quarter)).limit(1);
      if (!prev) return { from: null, items: [] };
      const rows = await activeAccounts(app.db, prev.id);
      const mine = new Set((await activeAccounts(app.db, p.id)).map((r) => r.contactId));
      const facts = await crmFacts(app.db, auth, rows.map((r) => r.contactId));
      const bands = await planBands(app.db, p);
      return {
        from: { id: prev.id, year: prev.year, quarter: prev.quarter, status: prev.status },
        items: rows.filter((r) => facts.has(r.contactId)).map((r) => { const f = facts.get(r.contactId)!; return { contactId: r.contactId, name: f.name, market: market(f.nature), score: f.score, classKey: f.classKey, tier: tierFromScore(f.score, bands), pending: pendingReasons(f), alreadyIn: mine.has(r.contactId) }; }),
      };
    },
  }),
];
