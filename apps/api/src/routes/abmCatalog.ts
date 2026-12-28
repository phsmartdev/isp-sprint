/**
 * Marketing → ABM, fase 2: clusters por desafio, ficha ABM da conta (evidências, hipótese, cobertura de stakeholders)
 * e catálogo de canais com a matriz de prioridade por Tier. Score e classe continuam só leitura (CRM).
 * Nenhuma rota ativa plataforma externa nem dispara mensagem.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  ABM_CHANNEL_GROUP_KEYS, ABM_CHANNEL_STATUSES, DEFAULT_ABM_CHANNELS, DEFAULT_ABM_CLUSTERS, DEFAULT_CHANNEL_MATRIX, EVIDENCE_ORIGINS, EVIDENCE_VALIDATIONS,
  atLeast, channelError, pendingReasons, profileAlerts, safeUrl, stakeholderCoverage, tierFromScore, validateChannelMatrix,
  type AbmChannelStatus, type ChannelMatrix,
} from '@isp/domain';
import { defineRoute, IdParams, type RouteDef } from '../http/route';
import { conflict, forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { level, ownerScope } from '../services/scope';
import { abmTierBands } from './abmPlan';

const contactVisible = (auth: AuthContext) => ownerScope(auth, 'clientes', { tenantId: s.contacts.tenantId, ownerId: s.contacts.ownerId, deletedAt: s.contacts.deletedAt });
const isManager = (auth: AuthContext) => atLeast(level(auth, 'clientes'), 'total');
const canEditAccount = (auth: AuthContext) => atLeast(level(auth, 'clientes'), 'equipe');
const needEditor = (auth: AuthContext) => { if (!canEditAccount(auth)) throw forbidden('Sem permissão para editar a ficha ABM.'); };
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ContactParams = z.object({ contactId: z.string().uuid() });
const log = (db: DbOrTx, auth: AuthContext, entity: string, entityId: string | null, type: string, payload: Record<string, unknown> = {}, contactId: string | null = null) =>
  db.insert(s.abmChangeLog).values({ tenantId: auth.tenantId, entity, entityId, contactId, type, payload, actorId: auth.userId });

async function visibleContact(db: DbOrTx, auth: AuthContext, contactId: string) {
  const [c] = await db.select({ id: s.contacts.id, name: s.contacts.name, segment: s.contacts.segment, nature: s.contacts.nature, city: s.contacts.city, ownerId: s.contacts.ownerId, ownerName: s.users.name })
    .from(s.contacts).leftJoin(s.users, eq(s.users.id, s.contacts.ownerId)).where(and(eq(s.contacts.id, contactId), contactVisible(auth))).limit(1);
  if (!c) throw notFound('Conta não encontrada na sua carteira.');
  return c;
}

/** Cria os 4 clusters e os canais da especificação uma vez por empresa (idempotente). */
export async function ensureAbmCatalog(db: DbOrTx, tenantId: string) {
  const [has] = await db.select({ n: sql<number>`(select count(*)::int from abm_clusters where tenant_id = ${tenantId}) + (select count(*)::int from abm_channels where tenant_id = ${tenantId})` }).from(sql`(select 1) x`);
  if ((has?.n ?? 0) > 0) return;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`abm-catalog:${tenantId}`}))`);
    await tx.insert(s.abmClusters).values(DEFAULT_ABM_CLUSTERS.map((c, i) => ({ tenantId, name: c.name, problem: c.problem, sort: i }))).onConflictDoNothing();
    await tx.insert(s.abmChannels).values(DEFAULT_ABM_CHANNELS.map((c, i) => ({ tenantId, group: c.group, name: c.name, sort: i }))).onConflictDoNothing();
  });
}

async function abmConfig(db: DbOrTx, tenantId: string) {
  const [r] = await db.select().from(s.abmSettings).where(eq(s.abmSettings.tenantId, tenantId)).orderBy(desc(s.abmSettings.version)).limit(1);
  return { version: r?.version ?? 0, config: (r?.config ?? {}) as Record<string, unknown> };
}

const ProfileBody = z.object({
  rowVersion: z.number().int().optional(), hypothesis: z.string().trim().max(2000).nullable(), potentialRevenueCents: z.number().int().min(0).max(1e13).nullable(),
  portfolio: z.string().trim().max(500).nullable(), nextAction: z.string().trim().max(300).nullable(), nextActionOn: isoDate.nullable(),
});
const ChannelBody = z.object({
  group: z.enum(ABM_CHANNEL_GROUP_KEYS), name: z.string().trim().min(2).max(80), status: z.enum(ABM_CHANNEL_STATUSES).default('em_avaliacao'), ownerId: z.string().uuid().nullable().default(null),
  audience: z.string().trim().max(300).nullable().default(null), format: z.string().trim().max(200).nullable().default(null), frequency: z.string().trim().max(120).nullable().default(null),
  kpi: z.string().trim().max(200).nullable().default(null), plannedCostCents: z.number().int().min(0).max(1e12).nullable().default(null),
  rules: z.string().trim().max(1000).nullable().default(null), integration: z.string().trim().max(500).nullable().default(null),
});
async function assertOwner(db: DbOrTx, auth: AuthContext, ownerId: string | null) {
  if (!ownerId) return;
  const [u] = await db.select({ id: s.users.id }).from(s.users).where(and(eq(s.users.id, ownerId), eq(s.users.tenantId, auth.tenantId))).limit(1);
  if (!u) throw unprocessable('Responsável não encontrado.', [{ path: 'ownerId', message: 'Escolha um usuário' }]);
}

export const abmCatalogRoutes: RouteDef<any, any, any>[] = [
  // ------------------------------------------------------------ clusters
  defineRoute({
    method: 'GET', url: '/abm/clusters', summary: 'Clusters por desafio (segurança pública, educação, governo digital, enterprise e utilities) com a quantidade de contas', tag: 'Marketing', module: 'clientes',
    handler: async ({ app, auth }) => {
      await ensureAbmCatalog(app.db, auth.tenantId);
      const rows = await app.db.select({ c: s.abmClusters, n: sql<number>`(select count(*)::int from abm_account_clusters ac where ac.cluster_id = ${s.abmClusters.id})` })
        .from(s.abmClusters).where(eq(s.abmClusters.tenantId, auth.tenantId)).orderBy(asc(s.abmClusters.sort), asc(s.abmClusters.name));
      return { items: rows.map((r) => ({ id: r.c.id, name: r.c.name, problem: r.c.problem, active: r.c.active, accounts: r.n })), you: { manage: isManager(auth) } };
    },
  }),
  defineRoute({
    method: 'POST', url: '/abm/clusters', summary: 'Novo cluster por desafio', tag: 'Marketing', module: 'clientes', min: 'total',
    body: z.object({ name: z.string().trim().min(2).max(80), problem: z.string().trim().max(500).nullable().default(null) }),
    handler: async ({ app, auth, body, reply }) => {
      const [dup] = await app.db.select({ id: s.abmClusters.id }).from(s.abmClusters).where(and(eq(s.abmClusters.tenantId, auth.tenantId), sql`lower(${s.abmClusters.name}) = lower(${body.name})`));
      if (dup) throw unprocessable('Já existe um cluster com este nome.');
      const [c] = await app.db.insert(s.abmClusters).values({ tenantId: auth.tenantId, name: body.name, problem: body.problem, sort: 100, createdBy: auth.userId }).returning();
      await log(app.db, auth, 'cluster', c!.id, 'criado', { name: body.name });
      reply.code(201); return { id: c!.id };
    },
  }),
  defineRoute({
    method: 'PATCH', url: '/abm/clusters/:id', summary: 'Renomeia, descreve ou desativa o cluster (não apaga; contas mantêm o vínculo)', tag: 'Marketing', module: 'clientes', min: 'total', params: IdParams,
    body: z.object({ name: z.string().trim().min(2).max(80).optional(), problem: z.string().trim().max(500).nullable().optional(), active: z.boolean().optional() }),
    handler: async ({ app, auth, params, body }) => {
      const [c] = await app.db.select().from(s.abmClusters).where(and(eq(s.abmClusters.id, params.id), eq(s.abmClusters.tenantId, auth.tenantId)));
      if (!c) throw notFound('Cluster não encontrado.');
      if (body.name && body.name.toLowerCase() !== c.name.toLowerCase()) {
        const [dup] = await app.db.select({ id: s.abmClusters.id }).from(s.abmClusters).where(and(eq(s.abmClusters.tenantId, auth.tenantId), sql`lower(${s.abmClusters.name}) = lower(${body.name})`));
        if (dup) throw unprocessable('Já existe um cluster com este nome.');
      }
      await app.db.update(s.abmClusters).set({ ...body, updatedAt: new Date() }).where(eq(s.abmClusters.id, c.id));
      await log(app.db, auth, 'cluster', c.id, 'alterado', { from: { name: c.name, problem: c.problem, active: c.active }, to: body });
      return { ok: true };
    },
  }),

  // ------------------------------------------------------------ ficha ABM da conta
  defineRoute({
    method: 'GET', url: '/abm/accounts/:contactId/profile', summary: 'Ficha ABM da conta: resumo do CRM (só leitura), clusters, hipótese, receita potencial, evidências, cobertura de stakeholders, planos e alertas', tag: 'Marketing', module: 'clientes', params: ContactParams,
    handler: async ({ app, auth, params }) => {
      const c = await visibleContact(app.db, auth, params.contactId);
      await ensureAbmCatalog(app.db, auth.tenantId);
      const t = auth.tenantId, cid = c.id;
      const [crm] = (await app.db.execute<{ score: number | null; assessed_at: string | null; class_key: string | null; csm: string | null }>(sql`select
        coalesce((select case when ca.snapshot->'ipc'->>'total' ~ '^[0-9]+$' then (ca.snapshot->'ipc'->>'total')::int end from cs_accounts ca where ca.tenant_id = ${t} and ca.contact_id = ${cid} limit 1),
                 (select x.score from cs_assessments x where x.tenant_id = ${t} and x.contact_id = ${cid} and x.kind = 'ipc' and x.level = 'completa' order by x.created_at desc limit 1)) as score,
        (select to_char(max(x.created_at), 'YYYY-MM-DD') from cs_assessments x where x.tenant_id = ${t} and x.contact_id = ${cid} and x.kind = 'ipc') as assessed_at,
        (select cc.class_key from contact_classifications cc where cc.tenant_id = ${t} and cc.contact_id = ${cid} order by cc.created_at desc limit 1) as class_key,
        (select u.name from cs_accounts ca join users u on u.id = ca.csm_id where ca.tenant_id = ${t} and ca.contact_id = ${cid} limit 1) as csm`)).rows;
      const score = crm?.score == null ? null : Number(crm.score);
      const bands = await abmTierBands(app.db, t);
      const market = c.nature === 'publica' ? 'B2G' as const : 'B2B' as const;
      const [clusters, all, [profile], evidences, people, plans, [abm], history] = await Promise.all([
        app.db.select({ id: s.abmClusters.id, name: s.abmClusters.name }).from(s.abmAccountClusters).innerJoin(s.abmClusters, eq(s.abmClusters.id, s.abmAccountClusters.clusterId)).where(eq(s.abmAccountClusters.contactId, cid)).orderBy(asc(s.abmClusters.sort)),
        app.db.select({ id: s.abmClusters.id, name: s.abmClusters.name, active: s.abmClusters.active }).from(s.abmClusters).where(eq(s.abmClusters.tenantId, t)).orderBy(asc(s.abmClusters.sort), asc(s.abmClusters.name)),
        app.db.select().from(s.abmAccountProfiles).where(and(eq(s.abmAccountProfiles.tenantId, t), eq(s.abmAccountProfiles.contactId, cid))),
        app.db.select({ e: s.abmEvidences, by: s.users.name }).from(s.abmEvidences).leftJoin(s.users, eq(s.users.id, s.abmEvidences.createdBy)).where(and(eq(s.abmEvidences.tenantId, t), eq(s.abmEvidences.contactId, cid))).orderBy(desc(s.abmEvidences.observedOn), desc(s.abmEvidences.createdAt)),
        app.db.select({ roles: s.accountStakeholders.roles, email: s.people.email, phone: s.people.phone }).from(s.accountStakeholders).innerJoin(s.people, eq(s.people.id, s.accountStakeholders.personId)).where(and(eq(s.accountStakeholders.tenantId, t), eq(s.accountStakeholders.contactId, cid), eq(s.accountStakeholders.active, true))),
        app.db.select({ id: s.abmQuarterPlans.id, year: s.abmQuarterPlans.year, quarter: s.abmQuarterPlans.quarter, status: s.abmQuarterPlans.status }).from(s.abmQuarterAccounts).innerJoin(s.abmQuarterPlans, eq(s.abmQuarterPlans.id, s.abmQuarterAccounts.planId)).where(and(eq(s.abmQuarterAccounts.contactId, cid), isNull(s.abmQuarterAccounts.removedAt))).orderBy(desc(s.abmQuarterPlans.year), desc(s.abmQuarterPlans.quarter)),
        app.db.select({ id: s.abmAccounts.id }).from(s.abmAccounts).where(and(eq(s.abmAccounts.tenantId, t), eq(s.abmAccounts.contactId, cid))),
        app.db.select({ id: s.abmChangeLog.id, entity: s.abmChangeLog.entity, type: s.abmChangeLog.type, payload: s.abmChangeLog.payload, createdAt: s.abmChangeLog.createdAt, actorName: s.users.name }).from(s.abmChangeLog).leftJoin(s.users, eq(s.users.id, s.abmChangeLog.actorId)).where(and(eq(s.abmChangeLog.tenantId, t), eq(s.abmChangeLog.contactId, cid))).orderBy(desc(s.abmChangeLog.createdAt)).limit(30),
      ]);
      const coverage = stakeholderCoverage(market, people.map((p) => ({ roles: p.roles, reachable: !!(p.email?.trim() || p.phone?.trim()) })));
      const active = evidences.filter((e) => !e.e.archivedAt);
      return {
        account: { contactId: cid, name: c.name, segment: c.segment, nature: c.nature, market, city: c.city, ownerId: c.ownerId, ownerName: c.ownerName, csmName: crm?.csm ?? null, abmId: abm?.id ?? null },
        crm: { score, assessedAt: crm?.assessed_at ?? null, classKey: crm?.class_key ?? null, tier: tierFromScore(score, bands), pending: pendingReasons({ score, classKey: crm?.class_key ?? null }), bands },
        clusters, allClusters: all, profile: profile ?? null,
        evidences: active.map((e) => ({ ...e.e, createdByName: e.by })), archivedEvidences: evidences.length - active.length,
        evidenceSummary: { validada: active.filter((e) => e.e.validation === 'validada').length, em_validacao: active.filter((e) => e.e.validation === 'em_validacao').length, hipotese: active.filter((e) => e.e.validation === 'hipotese').length },
        coverage, plans,
        alerts: profileAlerts({ score, classKey: crm?.class_key ?? null, ownerId: c.ownerId, nextAction: profile?.nextAction ?? null, hypothesis: profile?.hypothesis ?? null, clusters: clusters.length, coveragePct: coverage.pct }),
        history, you: { edit: canEditAccount(auth) },
      };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/abm/accounts/:contactId/profile', summary: 'Salva hipótese, receita potencial, portfólio e próxima ação da conta (com trilha). Score e classe não mudam aqui.', tag: 'Marketing', module: 'clientes', params: ContactParams, body: ProfileBody,
    handler: async ({ app, auth, params, body }) => {
      needEditor(auth);
      await visibleContact(app.db, auth, params.contactId);
      return app.db.transaction(async (tx) => {
        const [cur] = await tx.select().from(s.abmAccountProfiles).where(and(eq(s.abmAccountProfiles.tenantId, auth.tenantId), eq(s.abmAccountProfiles.contactId, params.contactId))).for('update');
        const { rowVersion, ...v } = body;
        if (cur && rowVersion !== undefined && cur.rowVersion !== rowVersion) throw conflict(cur.rowVersion);
        if (!cur) await tx.insert(s.abmAccountProfiles).values({ tenantId: auth.tenantId, contactId: params.contactId, ...v, updatedBy: auth.userId });
        else await tx.update(s.abmAccountProfiles).set({ ...v, updatedBy: auth.userId, updatedAt: new Date(), rowVersion: sql`${s.abmAccountProfiles.rowVersion} + 1` }).where(eq(s.abmAccountProfiles.id, cur.id));
        const changed = Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== (cur ? (cur as Record<string, unknown>)[k] : null));
        if (changed.length) await log(tx, auth, 'ficha', cur?.id ?? null, 'ficha_alterada', { fields: changed }, params.contactId);
        return { ok: true };
      });
    },
  }),
  defineRoute({
    method: 'PUT', url: '/abm/accounts/:contactId/clusters', summary: 'Define os clusters da conta (um ou mais)', tag: 'Marketing', module: 'clientes', params: ContactParams,
    body: z.object({ clusterIds: z.array(z.string().uuid()).max(20) }),
    handler: async ({ app, auth, params, body }) => {
      needEditor(auth);
      await visibleContact(app.db, auth, params.contactId);
      const ids = [...new Set(body.clusterIds)];
      if (ids.length) {
        const ok = await app.db.select({ id: s.abmClusters.id }).from(s.abmClusters).where(and(eq(s.abmClusters.tenantId, auth.tenantId), inArray(s.abmClusters.id, ids)));
        if (ok.length !== ids.length) throw unprocessable('Cluster inválido.');
      }
      return app.db.transaction(async (tx) => {
        const cur = (await tx.select({ clusterId: s.abmAccountClusters.clusterId }).from(s.abmAccountClusters).where(eq(s.abmAccountClusters.contactId, params.contactId))).map((r) => r.clusterId);
        const add = ids.filter((x) => !cur.includes(x)), del = cur.filter((x) => !ids.includes(x));
        if (del.length) await tx.delete(s.abmAccountClusters).where(and(eq(s.abmAccountClusters.contactId, params.contactId), inArray(s.abmAccountClusters.clusterId, del)));
        if (add.length) await tx.insert(s.abmAccountClusters).values(add.map((clusterId) => ({ tenantId: auth.tenantId, contactId: params.contactId, clusterId, createdBy: auth.userId })));
        if (add.length || del.length) await log(tx, auth, 'clusters', null, 'clusters_alterados', { added: add, removed: del }, params.contactId);
        return { ok: true };
      });
    },
  }),
  defineRoute({
    method: 'POST', url: '/abm/accounts/:contactId/evidences', summary: 'Nova evidência da conta: origem, link http(s) opcional, data, observação e grau de validação', tag: 'Marketing', module: 'clientes', params: ContactParams,
    body: z.object({ origin: z.enum(EVIDENCE_ORIGINS), url: z.string().trim().max(1000).nullable().default(null), observedOn: isoDate, note: z.string().trim().min(5).max(2000), validation: z.enum(EVIDENCE_VALIDATIONS).default('hipotese') }),
    handler: async ({ app, auth, params, body, reply }) => {
      needEditor(auth);
      await visibleContact(app.db, auth, params.contactId);
      const url = body.url ? safeUrl(body.url) : null;
      if (body.url && !url) throw unprocessable('Use um link que comece com http:// ou https://.', [{ path: 'url', message: 'Link inválido' }]);
      const [e] = await app.db.insert(s.abmEvidences).values({ tenantId: auth.tenantId, contactId: params.contactId, origin: body.origin, url, observedOn: body.observedOn, note: body.note, validation: body.validation, createdBy: auth.userId }).returning();
      await log(app.db, auth, 'evidencia', e!.id, 'evidencia_criada', { origin: body.origin, validation: body.validation }, params.contactId);
      reply.code(201); return { id: e!.id };
    },
  }),
  defineRoute({
    method: 'PATCH', url: '/abm/evidences/:id', summary: 'Muda o grau de validação da evidência (com trilha)', tag: 'Marketing', module: 'clientes', params: IdParams,
    body: z.object({ validation: z.enum(EVIDENCE_VALIDATIONS) }),
    handler: async ({ app, auth, params, body }) => {
      needEditor(auth);
      const [e] = await app.db.select().from(s.abmEvidences).where(and(eq(s.abmEvidences.id, params.id), eq(s.abmEvidences.tenantId, auth.tenantId)));
      if (!e) throw notFound('Evidência não encontrada.');
      await visibleContact(app.db, auth, e.contactId);
      if (e.archivedAt) throw unprocessable('Evidência arquivada não muda.');
      await app.db.update(s.abmEvidences).set({ validation: body.validation }).where(eq(s.abmEvidences.id, e.id));
      await log(app.db, auth, 'evidencia', e.id, 'evidencia_validacao', { from: e.validation, to: body.validation }, e.contactId);
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/abm/evidences/:id/archive', summary: 'Arquiva a evidência com motivo (não apaga)', tag: 'Marketing', module: 'clientes', params: IdParams,
    body: z.object({ reason: z.string().trim().min(5).max(500) }),
    handler: async ({ app, auth, params, body }) => {
      needEditor(auth);
      const [e] = await app.db.select().from(s.abmEvidences).where(and(eq(s.abmEvidences.id, params.id), eq(s.abmEvidences.tenantId, auth.tenantId)));
      if (!e) throw notFound('Evidência não encontrada.');
      await visibleContact(app.db, auth, e.contactId);
      if (!e.archivedAt) await app.db.update(s.abmEvidences).set({ archivedAt: new Date(), archivedBy: auth.userId }).where(eq(s.abmEvidences.id, e.id));
      await log(app.db, auth, 'evidencia', e.id, 'evidencia_arquivada', { reason: body.reason }, e.contactId);
      return { ok: true };
    },
  }),

  // ------------------------------------------------------------ canais
  defineRoute({
    method: 'GET', url: '/abm/channels', summary: 'Catálogo de canais por grupo e a matriz de prioridade por Tier (sugestão editável; não obriga canal)', tag: 'Marketing', module: 'clientes',
    handler: async ({ app, auth }) => {
      await ensureAbmCatalog(app.db, auth.tenantId);
      const rows = await app.db.select({ c: s.abmChannels, ownerName: s.users.name }).from(s.abmChannels).leftJoin(s.users, eq(s.users.id, s.abmChannels.ownerId)).where(eq(s.abmChannels.tenantId, auth.tenantId)).orderBy(asc(s.abmChannels.sort), asc(s.abmChannels.name));
      const cfg = await abmConfig(app.db, auth.tenantId);
      const m = cfg.config.channelMatrix;
      return { items: rows.map((r) => ({ ...r.c, ownerName: r.ownerName })), matrix: validateChannelMatrix(m) ? m : DEFAULT_CHANNEL_MATRIX, matrixCustom: validateChannelMatrix(m), you: { manage: isManager(auth) } };
    },
  }),
  defineRoute({
    method: 'POST', url: '/abm/channels', summary: 'Novo canal no catálogo (ativo exige responsável)', tag: 'Marketing', module: 'clientes', min: 'total', body: ChannelBody,
    handler: async ({ app, auth, body, reply }) => {
      const err = channelError(body); if (err) throw unprocessable(err, [{ path: 'ownerId', message: err }]);
      await assertOwner(app.db, auth, body.ownerId);
      const [dup] = await app.db.select({ id: s.abmChannels.id }).from(s.abmChannels).where(and(eq(s.abmChannels.tenantId, auth.tenantId), sql`lower(${s.abmChannels.name}) = lower(${body.name})`));
      if (dup) throw unprocessable('Já existe um canal com este nome.');
      const [c] = await app.db.insert(s.abmChannels).values({ tenantId: auth.tenantId, ...body, sort: 100, createdBy: auth.userId }).returning();
      await log(app.db, auth, 'canal', c!.id, 'criado', { name: body.name, group: body.group, status: body.status });
      reply.code(201); return { id: c!.id };
    },
  }),
  defineRoute({
    method: 'PATCH', url: '/abm/channels/:id', summary: 'Edita o canal: status, responsável, público, formato, frequência, KPI, custo previsto, regras e integração', tag: 'Marketing', module: 'clientes', min: 'total', params: IdParams,
    body: ChannelBody.partial().extend({ rowVersion: z.number().int() }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const [c] = await tx.select().from(s.abmChannels).where(and(eq(s.abmChannels.id, params.id), eq(s.abmChannels.tenantId, auth.tenantId))).for('update');
      if (!c) throw notFound('Canal não encontrado.');
      if (c.rowVersion !== body.rowVersion) throw conflict(c.rowVersion);
      const { rowVersion: _rv, ...v } = body;
      const next = { status: (v.status ?? c.status) as AbmChannelStatus, ownerId: v.ownerId !== undefined ? v.ownerId : c.ownerId };
      const err = channelError(next); if (err) throw unprocessable(err, [{ path: 'ownerId', message: err }]);
      if (v.ownerId) await assertOwner(tx, auth, v.ownerId);
      if (v.name && v.name.toLowerCase() !== c.name.toLowerCase()) {
        const [dup] = await tx.select({ id: s.abmChannels.id }).from(s.abmChannels).where(and(eq(s.abmChannels.tenantId, auth.tenantId), sql`lower(${s.abmChannels.name}) = lower(${v.name})`));
        if (dup) throw unprocessable('Já existe um canal com este nome.');
      }
      const changed = Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined && (v as Record<string, unknown>)[k] !== (c as Record<string, unknown>)[k]);
      await tx.update(s.abmChannels).set({ ...v, updatedAt: new Date(), rowVersion: sql`${s.abmChannels.rowVersion} + 1` }).where(eq(s.abmChannels.id, c.id));
      if (changed.length) await log(tx, auth, 'canal', c.id, 'alterado', { fields: changed, from: Object.fromEntries(changed.map((k) => [k, (c as Record<string, unknown>)[k]])), to: Object.fromEntries(changed.map((k) => [k, (v as Record<string, unknown>)[k]])) });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'PUT', url: '/abm/channels/matrix', summary: 'Matriz de prioridade dos grupos de canal por Tier (nova versão da configuração do ABM)', tag: 'Marketing', module: 'clientes', min: 'total',
    body: z.object({ matrix: z.record(z.string(), z.array(z.string()).length(3)), note: z.string().trim().min(5).max(500) }),
    handler: async ({ app, auth, body }) => {
      if (!validateChannelMatrix(body.matrix)) throw unprocessable('Matriz inválida: use Alta, Média ou Seletiva para cada grupo e Tier.');
      return app.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`abm-settings:${auth.tenantId}`}))`);
        const cur = await abmConfig(tx, auth.tenantId);
        const matrix = Object.fromEntries(ABM_CHANNEL_GROUP_KEYS.map((k) => [k, (body.matrix as ChannelMatrix)[k]]));
        await tx.insert(s.abmSettings).values({ tenantId: auth.tenantId, version: cur.version + 1, config: { ...cur.config, channelMatrix: matrix }, note: body.note, createdBy: auth.userId });
        return { version: cur.version + 1 };
      });
    },
  }),
];
