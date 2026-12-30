import { homeContext } from '../services/homeContext';
/**
 * Etapa 1 — Configuração → Módulos: liga/desliga os sete módulos de negócio por empresa, modo de liberação,
 * funcionalidades, liberações e bloqueios por equipe ou pessoa (com motivo e validade), ações sensíveis por perfil
 * e a prévia do acesso efetivo de um usuário. Tudo auditado; nada amplia o nível do perfil.
 */
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { accessReview, actionImpact, changeImpact, enforcedByServer, featureInCompany, featuresOf, peopleMatrix, profileMatrix, teamMatrix, todayIn } from '../services/accessGovernance';
import type { DbOrTx } from '../db/client';
import { z } from 'zod';
import {
  BUSINESS_MODULES, BUSINESS_MODULE_HINTS, BUSINESS_MODULE_LABELS, DEFAULT_ACTIONS, FEATURES, FEATURE_LEVELS, MODULE_OWNER, MODULES, PROFILE_KEYS, PROFILE_LABELS, RELEASE_MODES,
  SENSITIVE_ACTIONS, SENSITIVE_ACTION_LABELS, ACCESS_LEVELS, defaultTenantModule, grantErrors, type AccessLevel, type BusinessModule, type FeatureDef, type Module,
} from '@isp/domain';
import { defineRoute, IdParams } from '../http/route';
import { AppError, forbidden, notFound, unprocessable } from '../http/errors';
import { authForUser, type AuthContext } from '../http/context';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { ensureRoles } from './admin';

const ADMIN = { module: 'configuracoes' as const, min: 'total' as const };
const ModParams = z.object({ module: z.enum(BUSINESS_MODULES) });
const Config = z.object({ enabled: z.boolean(), mode: z.enum(RELEASE_MODES), disabledFeatures: z.array(z.string().max(60)).max(30) });
const ActionEdit = z.object({ profile: z.enum(PROFILE_KEYS), action: z.enum(SENSITIVE_ACTIONS), allowed: z.boolean() });
const Paged = { page: z.coerce.number().int().min(1).max(10_000).default(1), pageSize: z.coerce.number().int().min(1).max(50).default(12), q: z.string().max(80).optional() };
const stale = () => new AppError(409, 'Configuração desatualizada', 'Outra pessoa mudou esta configuração enquanto você editava. Atualize a tela e confira antes de salvar.');
const sameConfig = (a: z.infer<typeof Config>, b: z.infer<typeof Config>) => a.enabled === b.enabled && a.mode === b.mode && [...a.disabledFeatures].sort().join() === [...b.disabledFeatures].sort().join();
/** Uma mudança de política por vez na empresa: duas pessoas salvando juntas não se atropelam. */
const lockPolicies = (tx: DbOrTx, tenantId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`politicas:${tenantId}`}))`);

/** Pessoas precisam ser ativas e da empresa. */
async function assertActiveUsers(db: DbOrTx, tenantId: string, ids: string[]) {
  const u = [...new Set(ids)];
  if (!u.length) return;
  const ok = await db.select({ id: s.users.id }).from(s.users).where(and(eq(s.users.tenantId, tenantId), eq(s.users.active, true), inArray(s.users.id, u)));
  if (ok.length !== u.length) throw unprocessable('Há pessoa inativa ou de fora da empresa na escolha.');
}
/** Supervisão só enxerga os times que lidera: quem tem esse perfil não pode ficar sem liderar nenhum time. */
async function assertSupervisorsLead(db: DbOrTx, tenantId: string, ids: string[]) {
  if (!ids.length) return;
  const r = await db.execute<{ name: string }>(sql`select u.name from users u join user_roles ur on ur.user_id = u.id join roles r on r.id = ur.role_id
    where u.tenant_id = ${tenantId} and r.key = 'supervisor' and u.id in ${sql.raw(`(${[...new Set(ids)].map((i) => `'${i.replace(/[^0-9a-f-]/gi, '')}'`).join(',')})`)}
    and not exists (select 1 from team_memberships m join teams t on t.id = m.team_id where m.user_id = u.id and m.is_lead and t.deleted_at is null)`);
  if (r.rows.length) throw unprocessable(`${r.rows.map((x) => x.name).join(', ')} tem perfil Supervisão e ficaria sem liderar nenhum time (a Supervisão só enxerga os times que lidera). Coloque como liderança de outro time ou troque o perfil antes.`);
}

/** Monta o organograma (o mesmo para quem edita e para quem só consulta). */
async function buildOrgChart(db: DbOrTx, auth: AuthContext) {
  const [users, teams, members, grants] = await Promise.all([
    db.select({ id: s.users.id, name: s.users.name, jobTitle: s.users.jobTitle, hasAvatar: s.userAvatars.userId }).from(s.users).leftJoin(s.userAvatars, eq(s.userAvatars.userId, s.users.id)).where(and(eq(s.users.tenantId, auth.tenantId), eq(s.users.active, true))).orderBy(asc(s.users.name)),
    db.select({ id: s.teams.id, name: s.teams.name, managerIds: s.teams.managerIds, managerKinds: s.teams.managerKinds, directorIds: s.teams.directorIds, functionalGroupOf: s.teams.functionalGroupOf }).from(s.teams).where(and(eq(s.teams.tenantId, auth.tenantId), eq(s.teams.active, true), isNull(s.teams.deletedAt))).orderBy(asc(s.teams.name)),
    db.select({ teamId: s.teamMemberships.teamId, userId: s.teamMemberships.userId, isLead: s.teamMemberships.isLead, role: s.teamMemberships.role }).from(s.teamMemberships).innerJoin(s.teams, eq(s.teams.id, s.teamMemberships.teamId)).where(eq(s.teams.tenantId, auth.tenantId)),
    db.select().from(s.moduleGrants).where(eq(s.moduleGrants.tenantId, auth.tenantId)),
  ]);
  const rank = (l: AccessLevel) => ACCESS_LEVELS.indexOf(l);
  const people = [];
  for (const u of users) {
    const a = await authForUser(db, auth.tenantId, u.id);
    if (!a) continue;
    // o que a pessoa enxerga em cada módulo de negócio: o maior nível entre as telas do módulo (já com o módulo ligado ou não para ela)
    const view = Object.fromEntries(BUSINESS_MODULES.map((bm: BusinessModule) => {
      const techs = (MODULES as readonly Module[]).filter((m) => MODULE_OWNER[m] === bm);
      const lvl = techs.reduce<AccessLevel>((best, m) => (rank(a.access[m] ?? 'nenhum') > rank(best) ? a.access[m]! : best), 'nenhum');
      const prof = techs.reduce<AccessLevel>((best, m) => (rank(a.profileAccess[m] ?? 'nenhum') > rank(best) ? a.profileAccess[m]! : best), 'nenhum');
      return [bm, { level: a.modules[bm] ? lvl : 'nenhum', enabled: a.modules[bm], reason: a.moduleReasons[bm], profileLevel: prof }];
    }));
    people.push({ id: u.id, name: u.name, jobTitle: u.jobTitle, hasAvatar: !!u.hasAvatar, profile: a.profiles[0] ?? null, profiles: a.profiles, view });
  }
  const [tn] = await db.select({ name: s.tenants.orgTopName, title: s.tenants.orgTopTitle }).from(s.tenants).where(eq(s.tenants.id, auth.tenantId));
  return {
    top: { name: tn?.name ?? null, title: tn?.title ?? null },
    modules: BUSINESS_MODULES.map((m: BusinessModule) => ({ key: m, label: BUSINESS_MODULE_LABELS[m], technical: (MODULES as readonly Module[]).filter((t) => MODULE_OWNER[t] === m) })),
    profiles: PROFILE_KEYS.map((k) => ({ key: k, label: PROFILE_LABELS[k] })),
    people,
    teams: teams.map((t) => ({
      id: t.id, name: t.name, directorIds: t.directorIds, managerIds: t.managerIds, functionalGroupOf: t.functionalGroupOf,
      managers: t.managerIds.map((u) => ({ userId: u, kind: t.managerKinds[u] ?? 'hierarquico_funcional' })),
      leadIds: members.filter((m) => m.teamId === t.id && m.isLead).map((m) => m.userId),
      memberIds: members.filter((m) => m.teamId === t.id && !m.isLead && m.role !== 'participante').map((m) => m.userId),
      participantIds: members.filter((m) => m.teamId === t.id && !m.isLead && m.role === 'participante').map((m) => m.userId),
    })),
    grants: grants.map((g) => ({ id: g.id, module: g.module, subjectType: g.subjectType, subjectId: g.subjectId, effect: g.effect, reason: g.reason, validUntil: g.validUntil })),
  };
}

/** Equipes, times liderados e as regras (vigentes ou vencidas) que alcançam a pessoa. */
async function ownPolicies(db: DbOrTx, a: AuthContext) {
  const [teams, rules] = await Promise.all([
    db.select({ id: s.teams.id, name: s.teams.name, lead: s.teamMemberships.isLead }).from(s.teamMemberships).innerJoin(s.teams, eq(s.teams.id, s.teamMemberships.teamId)).where(and(eq(s.teamMemberships.userId, a.userId), eq(s.teams.tenantId, a.tenantId))).orderBy(asc(s.teams.name)),
    db.select().from(s.moduleGrants).where(and(eq(s.moduleGrants.tenantId, a.tenantId), inArray(s.moduleGrants.subjectId, [a.userId, ...a.teamIds]))),
  ]);
  const today = todayIn(a.timezone);
  return { teams, rules: rules.map((g) => ({ id: g.id, module: g.module, subjectType: g.subjectType, subjectName: g.subjectType === 'equipe' ? teams.find((t) => t.id === g.subjectId)?.name ?? '?' : a.name, effect: g.effect, reason: g.reason, validUntil: g.validUntil, expired: !!g.validUntil && g.validUntil < today })) };
}

/** Quem pode ver o organograma, além da Administração. */
async function orgChartViewers(db: DbOrTx, tenantId: string) {
  const [t] = await db.select({ ids: s.tenants.orgChartViewerIds, profiles: s.tenants.orgChartViewerProfiles }).from(s.tenants).where(eq(s.tenants.id, tenantId));
  return { userIds: t?.ids ?? [], profiles: t?.profiles ?? [] };
}
/** Administração (Configurações em Total) sempre; os demais só se autorizados por pessoa ou perfil. */
export async function canViewOrgChart(db: DbOrTx, auth: AuthContext) {
  if (auth.access.configuracoes === 'total') return true;
  const v = await orgChartViewers(db, auth.tenantId);
  return v.userIds.includes(auth.userId) || auth.profiles.some((p) => v.profiles.includes(p));
}

export const moduleRoutes = [
  defineRoute({
    method: 'GET', url: '/admin/modules', summary: 'Os módulos de negócio: situação na empresa, funcionalidades e liberações por equipe ou pessoa', tag: 'Administração', ...ADMIN,
    handler: async ({ app, auth }) => {
      const rows = await app.db.select().from(s.tenantModules).where(eq(s.tenantModules.tenantId, auth.tenantId));
      const grants = await app.db.select().from(s.moduleGrants).where(eq(s.moduleGrants.tenantId, auth.tenantId)).orderBy(asc(s.moduleGrants.createdAt));
      const users = await app.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(eq(s.users.tenantId, auth.tenantId));
      const teams = await app.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(eq(s.teams.tenantId, auth.tenantId));
      const today = todayIn(auth.timezone), userName = new Map(users.map((u) => [u.id, u.name])), teamName = new Map(teams.map((t) => [t.id, t.name]));
      const features = (FEATURES as readonly FeatureDef[]).map((f) => ({ key: f.key, module: f.module, label: f.label, requires: f.requires ?? [], within: f.within ?? null, levels: FEATURE_LEVELS[f.key as keyof typeof FEATURE_LEVELS], enforced: enforcedByServer(f.key), ...featureInCompany({ tms: rows }, f.key as keyof typeof FEATURE_LEVELS) }));
      return {
        items: BUSINESS_MODULES.map((m) => {
          const r = rows.find((x) => x.module === m);
          const cfg = r ? { enabled: r.enabled, mode: r.mode, disabledFeatures: r.disabledFeatures } : defaultTenantModule(m);
          return {
            key: m, label: BUSINESS_MODULE_LABELS[m], hint: BUSINESS_MODULE_HINTS[m], ...cfg, saved: !!r, updatedAt: r?.updatedAt ?? null, updatedByName: r?.updatedBy ? userName.get(r.updatedBy) ?? null : null,
            technical: MODULES.filter((t) => MODULE_OWNER[t] === m),
            features: features.filter((f) => f.module === m),
            /** funcionalidades de outros módulos que param se este for desligado (declaradas no catálogo) */
            dependents: features.filter((f) => f.module !== m && f.requires.includes(m)),
            grants: grants.filter((g) => g.module === m).map((g) => ({
              id: g.id, subjectType: g.subjectType, subjectId: g.subjectId, effect: g.effect, reason: g.reason, validUntil: g.validUntil, expired: !!g.validUntil && g.validUntil < today, createdAt: g.createdAt, createdByName: g.createdBy ? userName.get(g.createdBy) ?? null : null,
              subjectName: (g.subjectType === 'usuario' ? userName : teamName).get(g.subjectId) ?? '?',
            })),
          };
        }),
      };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/modules/:module', summary: 'Liga ou desliga o módulo na empresa, define quem recebe (todos ou só liberados) e as funcionalidades desligadas', tag: 'Administração', ...ADMIN, params: ModParams,
    // `expected`: como estava quando a pessoa abriu; se mudou no meio, 409 em vez de apagar a mudança da outra
    body: Config.extend({ note: z.string().trim().min(10, 'Explique o motivo (pelo menos 10 caracteres).').max(500), expected: Config.optional() }),
    handler: async ({ app, auth, req, params, body }) => {
      const allowed = FEATURES.filter((f) => f.module === params.module).map((f) => f.key as string);
      const bad = body.disabledFeatures.find((f) => !allowed.includes(f));
      if (bad) throw unprocessable(`Funcionalidade fora do módulo: ${bad}`);
      return app.db.transaction(async (tx) => {
        await lockPolicies(tx, auth.tenantId);
        const [cur] = await tx.select().from(s.tenantModules).where(and(eq(s.tenantModules.tenantId, auth.tenantId), eq(s.tenantModules.module, params.module))).limit(1);
        const { enabled, mode, disabledFeatures } = cur ?? defaultTenantModule(params.module), before = { enabled, mode: mode as z.infer<typeof Config>['mode'], disabledFeatures };
        if (body.expected && !sameConfig(body.expected, before)) throw stale();
        const value = { enabled: body.enabled, mode: body.mode, disabledFeatures: [...new Set(body.disabledFeatures)], updatedBy: auth.userId, updatedAt: new Date() };
        await tx.insert(s.tenantModules).values({ tenantId: auth.tenantId, module: params.module, ...value }).onConflictDoUpdate({ target: [s.tenantModules.tenantId, s.tenantModules.module], set: value });
        await audit(tx, req, { action: 'module.update', entityType: 'module', entityId: params.module, metadata: { from: before, to: { enabled: value.enabled, mode: value.mode, disabledFeatures: value.disabledFeatures }, note: body.note } });
        return { ok: true };
      });
    },
  }),
  defineRoute({
    method: 'POST', url: '/admin/modules/:module/impact', summary: 'Prévia de impacto: quem ganharia ou perderia acesso com a mudança. Não grava nada', tag: 'Administração', ...ADMIN, params: ModParams,
    body: z.discriminatedUnion('type', [
      Config.extend({ type: z.literal('modulo') }),
      z.object({ type: z.literal('regra'), subjectType: z.enum(['equipe', 'usuario']), subjectId: z.string().uuid(), effect: z.enum(['liberar', 'bloquear']), validUntil: z.string().date().nullable().default(null) }),
      z.object({ type: z.literal('retirar'), grantId: z.string().uuid() }),
    ]),
    handler: ({ app, auth, params, body }) => changeImpact(app.db, auth, params.module, body),
  }),
  defineRoute({
    method: 'POST', url: '/admin/modules/:module/grants', summary: 'Libera ou bloqueia o módulo para uma equipe ou pessoa (substitui a regra anterior do mesmo alvo)', tag: 'Administração', ...ADMIN, params: ModParams,
    body: z.object({ subjectType: z.enum(['equipe', 'usuario']), subjectId: z.string().uuid(), effect: z.enum(['liberar', 'bloquear']), reason: z.string().trim().max(500), validUntil: z.string().date().nullable().default(null) }),
    handler: async ({ app, auth, req, params, body, reply }) => {
      const errs = grantErrors(body, todayIn(auth.timezone));
      if (errs.length) throw unprocessable(errs[0]!);
      const tbl = body.subjectType === 'usuario' ? s.users : s.teams;
      const [subj] = await app.db.select({ id: tbl.id, name: tbl.name }).from(tbl).where(and(eq(tbl.id, body.subjectId), eq(tbl.tenantId, auth.tenantId))).limit(1);
      if (!subj) throw unprocessable(body.subjectType === 'usuario' ? 'Pessoa não encontrada.' : 'Equipe não encontrada.');
      const value = { effect: body.effect, reason: body.reason, validUntil: body.validUntil, createdBy: auth.userId, createdAt: new Date() };
      const g = await app.db.transaction(async (tx) => {
      await lockPolicies(tx, auth.tenantId);
      const [old] = await tx.select({ effect: s.moduleGrants.effect, reason: s.moduleGrants.reason, validUntil: s.moduleGrants.validUntil }).from(s.moduleGrants).where(and(eq(s.moduleGrants.tenantId, auth.tenantId), eq(s.moduleGrants.module, params.module), eq(s.moduleGrants.subjectType, body.subjectType), eq(s.moduleGrants.subjectId, body.subjectId))).limit(1);
      const [row] = await tx.insert(s.moduleGrants).values({ tenantId: auth.tenantId, module: params.module, subjectType: body.subjectType, subjectId: body.subjectId, ...value })
        .onConflictDoUpdate({ target: [s.moduleGrants.tenantId, s.moduleGrants.module, s.moduleGrants.subjectType, s.moduleGrants.subjectId], set: value }).returning();
      await audit(tx, req, { action: 'module.grant', entityType: 'module', entityId: params.module, metadata: { subjectType: body.subjectType, subjectId: body.subjectId, subjectName: subj.name, effect: body.effect, reason: body.reason, validUntil: body.validUntil, from: old ?? null } });
      return row;
      });
      reply.code(201);
      return g;
    },
  }),
  defineRoute({
    method: 'POST', url: '/admin/users/:id/features', summary: 'Ajuste de acesso por pessoa, item por item: libera a funcionalidade com um nível, ou fecha só para ela (substitui o ajuste anterior do mesmo item)', tag: 'Administração', ...ADMIN, params: IdParams,
    body: z.object({ feature: z.enum(FEATURES.map((f) => f.key) as [string, ...string[]]), effect: z.enum(['liberar', 'fechar']), level: z.enum(['proprio', 'equipe', 'total']).nullable().default(null), reason: z.string().trim().max(500), validUntil: z.string().date().nullable().default(null) }),
    handler: async ({ app, auth, req, params, body, reply }) => {
      const errs = grantErrors(body, todayIn(auth.timezone));
      if (errs.length) throw unprocessable(errs[0]!);
      if (body.effect === 'liberar' && !body.level) throw unprocessable('Escolha o nível (próprio, equipe ou total).', [{ path: 'level', message: 'Escolha o nível' }]);
      const [u] = await app.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(and(eq(s.users.id, params.id), eq(s.users.tenantId, auth.tenantId))).limit(1);
      if (!u) throw unprocessable('Pessoa não encontrada.');
      const value = { effect: body.effect, level: body.effect === 'liberar' ? body.level : null, reason: body.reason, validUntil: body.validUntil, createdBy: auth.userId, createdAt: new Date() };
      const row = await app.db.transaction(async (tx) => {
        await lockPolicies(tx, auth.tenantId);
        const [old] = await tx.select().from(s.userFeatureAccess).where(and(eq(s.userFeatureAccess.tenantId, auth.tenantId), eq(s.userFeatureAccess.userId, u.id), eq(s.userFeatureAccess.feature, body.feature))).limit(1);
        const [r] = old
          ? await tx.update(s.userFeatureAccess).set(value).where(eq(s.userFeatureAccess.id, old.id)).returning()
          : await tx.insert(s.userFeatureAccess).values({ tenantId: auth.tenantId, userId: u.id, feature: body.feature, ...value }).returning();
        await audit(tx, req, { action: 'user.feature_access', entityType: 'user', entityId: u.id, metadata: { userName: u.name, feature: body.feature, from: old ? { effect: old.effect, level: old.level, reason: old.reason, validUntil: old.validUntil } : null, to: { effect: value.effect, level: value.level, reason: body.reason, validUntil: body.validUntil } } });
        return r;
      });
      reply.code(201);
      return row;
    },
  }),
  defineRoute({
    method: 'POST', url: '/admin/user-features/:id/revoke', summary: 'Desfaz o ajuste do item para a pessoa (volta a valer o perfil e a regra do módulo)', tag: 'Administração', ...ADMIN, params: IdParams,
    body: z.object({ note: z.string().trim().min(10, 'Explique o motivo (pelo menos 10 caracteres).').max(500) }),
    handler: async ({ app, auth, req, params, body }) => app.db.transaction(async (tx) => {
      await lockPolicies(tx, auth.tenantId);
      const [g] = await tx.delete(s.userFeatureAccess).where(and(eq(s.userFeatureAccess.id, params.id), eq(s.userFeatureAccess.tenantId, auth.tenantId))).returning();
      if (!g) throw notFound();
      await audit(tx, req, { action: 'user.feature_access_revoked', entityType: 'user', entityId: g.userId, metadata: { feature: g.feature, effect: g.effect, level: g.level, reason: g.reason, note: body.note } });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/admin/module-grants/:id/revoke', summary: 'Retira a liberação ou o bloqueio (volta à regra do módulo)', tag: 'Administração', ...ADMIN, params: IdParams,
    body: z.object({ note: z.string().trim().min(10, 'Explique o motivo (pelo menos 10 caracteres).').max(500) }),
    handler: async ({ app, auth, req, params, body }) => {
      return app.db.transaction(async (tx) => {
        await lockPolicies(tx, auth.tenantId);
        const [g] = await tx.delete(s.moduleGrants).where(and(eq(s.moduleGrants.id, params.id), eq(s.moduleGrants.tenantId, auth.tenantId))).returning();
        if (!g) throw notFound();
        const tbl = g.subjectType === 'usuario' ? s.users : s.teams, [subj] = await tx.select({ name: tbl.name }).from(tbl).where(and(eq(tbl.id, g.subjectId), eq(tbl.tenantId, auth.tenantId))).limit(1);
        await audit(tx, req, { action: 'module.grant_revoked', entityType: 'module', entityId: g.module, metadata: { subjectType: g.subjectType, subjectId: g.subjectId, subjectName: subj?.name ?? null, effect: g.effect, reason: g.reason, validUntil: g.validUntil, note: body.note } });
        return { ok: true };
      });
    },
  }),
  defineRoute({
    method: 'GET', url: '/admin/actions', summary: 'Ações sensíveis por perfil (ver financeiro, exportar, validar contrato, alterar valores, arquivar)', tag: 'Administração', ...ADMIN,
    handler: async ({ app, auth }) => {
      const roles = await ensureRoles(app.db, auth.tenantId);
      const rows = await app.db.select().from(s.actionPolicies).where(inArray(s.actionPolicies.roleId, PROFILE_KEYS.map((k) => roles[k]!)));
      return {
        actions: SENSITIVE_ACTIONS.map((a) => ({ key: a, label: SENSITIVE_ACTION_LABELS[a] })),
        profiles: PROFILE_KEYS.map((k) => ({ key: k, label: PROFILE_LABELS[k] })),
        matrix: Object.fromEntries(PROFILE_KEYS.map((k) => [k, Object.fromEntries(SENSITIVE_ACTIONS.map((a) => [a, rows.find((r) => r.roleId === roles[k] && r.action === a)?.allowed ?? DEFAULT_ACTIONS[k]?.[a] ?? false]))])),
      };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/actions', summary: 'Permite ou nega uma ação sensível a um perfil (auditado)', tag: 'Administração', ...ADMIN,
    body: ActionEdit,
    handler: async ({ app, auth, req, body }) => {
      const roles = await ensureRoles(app.db, auth.tenantId);
      const roleId = roles[body.profile]!;
      const [cur] = await app.db.select().from(s.actionPolicies).where(and(eq(s.actionPolicies.roleId, roleId), eq(s.actionPolicies.action, body.action))).limit(1);
      await app.db.insert(s.actionPolicies).values({ roleId, action: body.action, allowed: body.allowed, updatedBy: auth.userId })
        .onConflictDoUpdate({ target: [s.actionPolicies.roleId, s.actionPolicies.action], set: { allowed: body.allowed, updatedBy: auth.userId, updatedAt: new Date() } });
      await audit(app.db, req, { action: 'security.action', entityType: 'action_policy', entityId: `${body.profile}:${body.action}`, metadata: { profile: body.profile, action: body.action, from: cur?.allowed ?? DEFAULT_ACTIONS[body.profile]?.[body.action] ?? false, to: body.allowed } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/actions/batch', summary: 'Salva várias ações sensíveis de uma vez, com motivo: ou todas valem, ou nenhuma (auditado uma a uma)', tag: 'Administração', ...ADMIN,
    body: z.object({ changes: z.array(ActionEdit).min(1).max(PROFILE_KEYS.length * SENSITIVE_ACTIONS.length), note: z.string().trim().min(10, 'Explique o motivo (pelo menos 10 caracteres).').max(500) }),
    handler: async ({ app, auth, req, body }) => {
      if (new Set(body.changes.map((c) => `${c.profile}:${c.action}`)).size !== body.changes.length) throw unprocessable('A mesma ação aparece duas vezes para o mesmo perfil.');
      return app.db.transaction(async (tx) => {
        await lockPolicies(tx, auth.tenantId);
        const roles = await ensureRoles(tx, auth.tenantId), saved = await tx.select().from(s.actionPolicies).where(inArray(s.actionPolicies.roleId, PROFILE_KEYS.map((k) => roles[k]!)));
        for (const c of body.changes) {
          const roleId = roles[c.profile]!, from = saved.find((x) => x.roleId === roleId && x.action === c.action)?.allowed ?? DEFAULT_ACTIONS[c.profile]?.[c.action] ?? false;
          // a tela só manda o que mudou; se já está assim, outra pessoa mudou antes
          if (from === c.allowed) throw stale();
          await tx.insert(s.actionPolicies).values({ roleId, action: c.action, allowed: c.allowed, updatedBy: auth.userId }).onConflictDoUpdate({ target: [s.actionPolicies.roleId, s.actionPolicies.action], set: { allowed: c.allowed, updatedBy: auth.userId, updatedAt: new Date() } });
          await audit(tx, req, { action: 'security.action', entityType: 'action_policy', entityId: `${c.profile}:${c.action}`, metadata: { profile: c.profile, action: c.action, from, to: c.allowed, note: body.note } });
        }
        return { ok: true };
      });
    },
  }),
  defineRoute({
    method: 'POST', url: '/admin/actions/impact', summary: 'Prévia de impacto das ações sensíveis, somando todos os perfis de cada pessoa. Não grava nada', tag: 'Administração', ...ADMIN,
    body: z.object({ changes: z.array(ActionEdit).min(1).max(PROFILE_KEYS.length * SENSITIVE_ACTIONS.length) }),
    handler: ({ app, auth, body }) => actionImpact(app.db, auth.tenantId, body.changes),
  }),
  defineRoute({
    method: 'GET', url: '/admin/access-matrix', summary: 'Matriz de acesso efetivo por pessoa, perfil ou equipe, numa consulta só e paginada', tag: 'Administração', ...ADMIN,
    query: z.object({ view: z.enum(['pessoa', 'perfil', 'equipe']).default('pessoa'), ...Paged, team: z.string().uuid().optional(), profile: z.enum(PROFILE_KEYS).optional() }),
    handler: async ({ app, auth, query }) => (query.view === 'perfil' ? profileMatrix(app.db, auth) : query.view === 'equipe' ? teamMatrix(app.db, auth, query) : peopleMatrix(app.db, auth, query)),
  }),
  defineRoute({
    method: 'GET', url: '/admin/access-review', summary: 'Revisão de acessos: regras vencidas, liberações sem efeito, dependências, administradores. Só aponta, não muda nada', tag: 'Administração', ...ADMIN,
    handler: ({ app, auth }) => accessReview(app.db, auth),
  }),
  defineRoute({
    method: 'GET', url: '/admin/org-chart', summary: 'Organograma de acessos: pessoas, times (gestores, líderes e membros) e, por módulo, o que cada pessoa enxerga e por quê', tag: 'Administração', ...ADMIN,
    handler: async ({ app, auth }) => ({ ...(await buildOrgChart(app.db, auth)), canEdit: true, viewers: await orgChartViewers(app.db, auth.tenantId) }),
  }),
  defineRoute({
    method: 'GET', url: '/org-chart', summary: 'Organograma só para consulta: Administração e as pessoas ou perfis autorizados', tag: 'Administração', anyAuthenticated: true,
    handler: async ({ app, auth }) => {
      if (!(await canViewOrgChart(app.db, auth))) throw forbidden('O organograma é visto só por pessoas autorizadas. Peça à Administração.');
      const edit = auth.access.configuracoes === 'total';
      return { ...(await buildOrgChart(app.db, auth)), canEdit: edit };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/org-chart/viewers', summary: 'Define quem pode ver o organograma (pessoas e perfis), além da Administração', tag: 'Administração', ...ADMIN,
    body: z.object({ userIds: z.array(z.string().uuid()).max(500), profiles: z.array(z.enum(PROFILE_KEYS)).max(10) }),
    handler: async ({ app, auth, req, body }) => {
      await assertActiveUsers(app.db, auth.tenantId, body.userIds);
      const before = await orgChartViewers(app.db, auth.tenantId);
      await app.db.update(s.tenants).set({ orgChartViewerIds: [...new Set(body.userIds)], orgChartViewerProfiles: [...new Set(body.profiles)], updatedAt: new Date() }).where(eq(s.tenants.id, auth.tenantId));
      await audit(app.db, req, { action: 'org_chart.viewers', entityType: 'tenant', entityId: auth.tenantId, metadata: { from: before, to: body } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/org-chart/top', summary: 'Define quem encabeça o organograma (nome e cargo)', tag: 'Administração', ...ADMIN,
    body: z.object({ name: z.string().trim().min(2).max(120), title: z.string().trim().max(120).nullable().default(null) }),
    handler: async ({ app, auth, req, body }) => {
      await app.db.update(s.tenants).set({ orgTopName: body.name, orgTopTitle: body.title || null, updatedAt: new Date() }).where(eq(s.tenants.id, auth.tenantId));
      await audit(app.db, req, { action: 'org_chart.top', entityType: 'tenant', entityId: auth.tenantId, metadata: { name: body.name, title: body.title } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/org-chart/teams/:id', summary: 'Monta o time pelo organograma: diretoria, gestores (hierárquico/funcional), liderança, operação e participantes (substitui a composição atual, auditado)', tag: 'Administração', ...ADMIN, params: IdParams,
    body: z.object({
      directorIds: z.array(z.string().uuid()).max(10).default([]),
      managers: z.array(z.object({ userId: z.string().uuid(), kind: z.enum(['hierarquico_funcional', 'hierarquico', 'funcional']) })).max(20).optional(),
      managerIds: z.array(z.string().uuid()).max(20).optional(),
      leadIds: z.array(z.string().uuid()).max(30), memberIds: z.array(z.string().uuid()).max(300), participantIds: z.array(z.string().uuid()).max(300).default([]),
    }),
    handler: async ({ app, auth, req, params, body }) => {
      const mgrs = body.managers ?? (body.managerIds ?? []).map((userId) => ({ userId, kind: 'hierarquico_funcional' as const }));
      const leads = [...new Set(body.leadIds)], members = [...new Set(body.memberIds)].filter((x) => !leads.includes(x));
      const participants = [...new Set(body.participantIds)].filter((x) => !leads.includes(x) && !members.includes(x));
      const managers = [...new Set(mgrs.map((m) => m.userId))], kinds = Object.fromEntries(mgrs.map((m) => [m.userId, m.kind]));
      const directors = [...new Set(body.directorIds)];
      return app.db.transaction(async (tx) => {
        const [t] = await tx.select().from(s.teams).where(and(eq(s.teams.id, params.id), eq(s.teams.tenantId, auth.tenantId), isNull(s.teams.deletedAt)));
        if (!t) throw notFound('Time não encontrado.');
        await assertActiveUsers(tx, auth.tenantId, [...leads, ...members, ...participants, ...managers, ...directors]);
        const before = await tx.select().from(s.teamMemberships).where(eq(s.teamMemberships.teamId, t.id));
        await tx.delete(s.teamMemberships).where(eq(s.teamMemberships.teamId, t.id));
        const rows = [...leads.map((u) => ({ teamId: t.id, userId: u, isLead: true, role: 'operacao' })), ...members.map((u) => ({ teamId: t.id, userId: u, isLead: false, role: 'operacao' })), ...participants.map((u) => ({ teamId: t.id, userId: u, isLead: false, role: 'participante' }))];
        if (rows.length) await tx.insert(s.teamMemberships).values(rows);
        await tx.update(s.teams).set({ managerIds: managers, managerKinds: kinds, directorIds: directors }).where(eq(s.teams.id, t.id));
        await assertSupervisorsLead(tx, auth.tenantId, before.filter((b) => b.isLead && !leads.includes(b.userId)).map((b) => b.userId));
        await audit(tx, req, { action: 'org_chart.team', entityType: 'team', entityId: t.id, metadata: { name: t.name, directors, managers: mgrs, leads, members, participants, before: { leads: before.filter((b) => b.isLead).map((b) => b.userId), members: before.filter((b) => !b.isLead).map((b) => b.userId), managers: t.managerIds } } });
        return { ok: true };
      });
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/org-chart/functional/:id', summary: 'Gestão funcional de uma pessoa: setores (times inteiros) e pessoas atreladas (auditado)', tag: 'Administração', ...ADMIN, params: IdParams,
    body: z.object({ teamIds: z.array(z.string().uuid()).max(50), userIds: z.array(z.string().uuid()).max(300), groupName: z.string().trim().min(2).max(60).optional() }),
    handler: async ({ app, auth, req, params, body }) => {
      return app.db.transaction(async (tx) => {
        await assertActiveUsers(tx, auth.tenantId, [params.id, ...body.userIds]);
        const [me] = await tx.select({ name: s.users.name }).from(s.users).where(eq(s.users.id, params.id));
        const teams = await tx.select().from(s.teams).where(and(eq(s.teams.tenantId, auth.tenantId), isNull(s.teams.deletedAt)));
        const kindOf = (t: typeof teams[number], u: string) => (t.managerIds.includes(u) ? t.managerKinds[u] ?? 'hierarquico_funcional' : null);
        /** grupo de pessoas: time em que a pessoa é a única gestão, só funcional (é o "setor" das pessoas avulsas) */
        const isGroup = (t: typeof teams[number]) => t.functionalGroupOf === params.id;
        let group = teams.find(isGroup) ?? null;
        const wanted = new Set(body.teamIds.filter((id) => id !== group?.id));
        // setores: atrela ou solta a gestão só funcional (quem já é hierárquico no time continua como está)
        for (const t of teams) {
          if (group && t.id === group.id) continue;
          const k = kindOf(t, params.id);
          if (wanted.has(t.id) && !k) await tx.update(s.teams).set({ managerIds: [...t.managerIds, params.id], managerKinds: { ...t.managerKinds, [params.id]: 'funcional' } }).where(eq(s.teams.id, t.id));
          if (!wanted.has(t.id) && k === 'funcional') {
            const { [params.id]: _drop, ...rest } = t.managerKinds;
            await tx.update(s.teams).set({ managerIds: t.managerIds.filter((x) => x !== params.id), managerKinds: rest }).where(eq(s.teams.id, t.id));
          }
        }
        // pessoas avulsas: ficam no grupo (criado na primeira vez)
        const people = [...new Set(body.userIds)].filter((u) => u !== params.id);
        if (people.length && !group) {
          const [created] = await tx.insert(s.teams).values({ tenantId: auth.tenantId, name: body.groupName ?? `Gestão funcional — ${me?.name ?? ''}`.slice(0, 60), managerIds: [params.id], managerKinds: { [params.id]: 'funcional' }, functionalGroupOf: params.id }).returning();
          group = created ?? null;
        }
        if (group) {
          if (body.groupName && body.groupName !== group.name) await tx.update(s.teams).set({ name: body.groupName }).where(eq(s.teams.id, group.id));
          await tx.delete(s.teamMemberships).where(and(eq(s.teamMemberships.teamId, group.id), eq(s.teamMemberships.isLead, false)));
          if (people.length) await tx.insert(s.teamMemberships).values(people.map((u) => ({ teamId: group!.id, userId: u, isLead: false, role: 'operacao' }))).onConflictDoNothing();
        }
        await audit(tx, req, { action: 'org_chart.functional', entityType: 'user', entityId: params.id, metadata: { teamIds: [...wanted], userIds: people, groupId: group?.id ?? null } });
        return { ok: true, groupId: group?.id ?? null };
      });
    },
  }),
  defineRoute({
    method: 'POST', url: '/admin/org-chart/move', summary: 'Move uma pessoa para um time (sai do time de origem, se informado), como liderança ou membro', tag: 'Administração', ...ADMIN,
    body: z.object({ userId: z.string().uuid(), fromTeamId: z.string().uuid().nullable().default(null), toTeamId: z.string().uuid(), lead: z.boolean().default(false) }),
    handler: async ({ app, auth, req, body }) => {
      return app.db.transaction(async (tx) => {
        const ts = await tx.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(and(eq(s.teams.tenantId, auth.tenantId), isNull(s.teams.deletedAt), inArray(s.teams.id, [body.toTeamId, ...(body.fromTeamId ? [body.fromTeamId] : [])])));
        if (!ts.some((t) => t.id === body.toTeamId) || (body.fromTeamId && !ts.some((t) => t.id === body.fromTeamId))) throw notFound('Time não encontrado.');
        await assertActiveUsers(tx, auth.tenantId, [body.userId]);
        const wasLead = body.fromTeamId ? (await tx.select().from(s.teamMemberships).where(and(eq(s.teamMemberships.teamId, body.fromTeamId), eq(s.teamMemberships.userId, body.userId))))[0]?.isLead ?? false : false;
        if (body.fromTeamId && body.fromTeamId !== body.toTeamId) await tx.delete(s.teamMemberships).where(and(eq(s.teamMemberships.teamId, body.fromTeamId), eq(s.teamMemberships.userId, body.userId)));
        await tx.insert(s.teamMemberships).values({ teamId: body.toTeamId, userId: body.userId, isLead: body.lead, role: 'operacao' }).onConflictDoUpdate({ target: [s.teamMemberships.teamId, s.teamMemberships.userId], set: { isLead: body.lead, role: 'operacao' } });
        if (wasLead) await assertSupervisorsLead(tx, auth.tenantId, [body.userId]);
        await audit(tx, req, { action: 'org_chart.move', entityType: 'user', entityId: body.userId, metadata: { from: body.fromTeamId, to: body.toTeamId, lead: body.lead } });
        return { ok: true };
      });
    },
  }),
  defineRoute({
    method: 'GET', url: '/admin/access-preview/:id', summary: 'Prévia do acesso efetivo de um usuário: módulos (e por quê), níveis por módulo técnico e ações', tag: 'Administração', ...ADMIN, params: IdParams,
    handler: async ({ app, auth, params }) => {
      const a = await authForUser(app.db, auth.tenantId, params.id);
      if (!a) throw notFound('Usuário não encontrado ou inativo.');
      return {
        profiles: a.profiles, modules: Object.fromEntries(BUSINESS_MODULES.map((m: BusinessModule) => [m, { enabled: a.modules[m], reason: a.moduleReasons[m] }])),
        access: a.access, profileAccess: a.profileAccess, actions: a.actions, disabledFeatures: a.disabledFeatures, home: await homeContext(app.db, a),
        features: featuresOf(a), ...(await ownPolicies(app.db, a)),
      };
    },
  }),
];
