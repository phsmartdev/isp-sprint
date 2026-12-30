/**
 * Governança de acesso: a matriz, a prévia de impacto e a revisão leem todo mundo de uma vez e decidem com `resolveAuth`,
 * a mesma função da sessão. Aqui não há regra de acesso própria e nada é gravado.
 */
import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import {
  ADMIN_PROFILES, BUSINESS_MODULES, BUSINESS_MODULE_LABELS, FEATURES, MODULES, MODULE_OWNER, PROFILE_KEYS, PROFILE_LABELS, ROOM_ALERTS, ROOM_SCREEN_KEYS, SENSITIVE_ACTIONS, SENSITIVE_ACTION_LABELS,
  accessSummary, defaultTenantModule, featureDef, featureOn, featureStatus,
  type AccessLevel, type AccessSummary, type BudgetGrant, type BusinessModule, type FeatureKey, type Module, type ModuleDecision, type ReleaseMode, type SensitiveAction,
} from '@isp/domain';
import * as s from '../db/schema';
import type { DbOrTx } from '../db/client';
import { resolveAuth, type AuthBundle, type AuthContext, type UserBasics } from '../http/context';
import { routeRegistry } from '../http/route';
import { notFound, unprocessable } from '../http/errors';

export const todayIn = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/Sao_Paulo' }).format(new Date());
type Tm = AuthBundle['tms'][number];
type Grant = AuthBundle['grants'][number] & { id: string };
type Person = UserBasics & { service: boolean; hasAvatar: boolean };
export type Snapshot = {
  people: Person[]; tms: Tm[]; grants: Grant[]; actionRows: AuthBundle['actionRows'];
  roles: Map<string, AuthBundle['roles']>; policies: AuthBundle['policies']; memberships: Map<string, AuthBundle['memberships']>; roleIds: Map<string, string>;
  /** papéis do orçamento; null = regra desligada */ budget: Map<string, BudgetGrant> | null;
  rooms: Map<string, NonNullable<AuthBundle['room']>>;
  /** ajustes item por item, por pessoa */ features: Map<string, NonNullable<AuthBundle['features']>>;
};

const group = <T, V>(rows: T[], key: (r: T) => string, value: (r: T) => V) => { const m = new Map<string, V[]>(); for (const r of rows) { const k = key(r), l = m.get(k); if (l) l.push(value(r)); else m.set(k, [value(r)]); } return m; };

/** Tudo o que a decisão precisa, para as pessoas pedidas (ou todas as ativas), em consultas fixas: o número delas não cresce com o de pessoas. */
export async function loadSnapshot(db: DbOrTx, tenantId: string, userIds?: string[]): Promise<Snapshot> {
  const only = (col: SQL | typeof s.users.id | typeof s.userRoles.userId | typeof s.teamMemberships.userId) => (userIds ? inArray(col as typeof s.users.id, userIds.length ? userIds : ['00000000-0000-0000-0000-000000000000']) : undefined);
  const [people, tms, grants, roles, userRoles, policies, actionRows, memberships, budgetRules, budgetRows, rooms, overrides] = await Promise.all([
    db.select({ userId: s.users.id, tenantId: s.users.tenantId, name: s.users.name, email: s.users.email, jobTitle: s.users.jobTitle, sectors: s.users.sectors, sectorViewer: s.users.sectorViewer, sectorRole: s.users.sectorRole, ipBypass: s.users.ipBypass, service: s.users.service, timezone: s.tenants.timezone, tenantName: s.tenants.name, avatar: s.userAvatars.userId })
      .from(s.users).innerJoin(s.tenants, eq(s.tenants.id, s.users.tenantId)).leftJoin(s.userAvatars, eq(s.userAvatars.userId, s.users.id))
      .where(and(eq(s.users.tenantId, tenantId), eq(s.users.active, true), only(s.users.id))).orderBy(asc(s.users.name), asc(s.users.id)),
    db.select({ module: s.tenantModules.module, enabled: s.tenantModules.enabled, mode: s.tenantModules.mode, disabledFeatures: s.tenantModules.disabledFeatures }).from(s.tenantModules).where(eq(s.tenantModules.tenantId, tenantId)),
    db.select({ id: s.moduleGrants.id, module: s.moduleGrants.module, subjectType: s.moduleGrants.subjectType, subjectId: s.moduleGrants.subjectId, effect: s.moduleGrants.effect, validUntil: s.moduleGrants.validUntil }).from(s.moduleGrants).where(eq(s.moduleGrants.tenantId, tenantId)),
    db.select({ id: s.roles.id, key: s.roles.key }).from(s.roles).where(eq(s.roles.tenantId, tenantId)),
    db.select({ userId: s.userRoles.userId, roleId: s.roles.id, key: s.roles.key }).from(s.userRoles).innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId)).where(and(eq(s.roles.tenantId, tenantId), only(s.userRoles.userId))),
    db.select({ roleId: s.accessPolicies.roleId, module: s.accessPolicies.module, level: s.accessPolicies.level }).from(s.accessPolicies).innerJoin(s.roles, eq(s.roles.id, s.accessPolicies.roleId)).where(eq(s.roles.tenantId, tenantId)),
    db.select({ roleId: s.actionPolicies.roleId, action: s.actionPolicies.action, allowed: s.actionPolicies.allowed }).from(s.actionPolicies).innerJoin(s.roles, eq(s.roles.id, s.actionPolicies.roleId)).where(eq(s.roles.tenantId, tenantId)),
    db.select({ userId: s.teamMemberships.userId, teamId: s.teamMemberships.teamId, isLead: s.teamMemberships.isLead }).from(s.teamMemberships).innerJoin(s.users, eq(s.users.id, s.teamMemberships.userId)).where(and(eq(s.users.tenantId, tenantId), only(s.teamMemberships.userId))),
    db.select({ on: s.budgetAccessSettings.enforcedAt }).from(s.budgetAccessSettings).where(eq(s.budgetAccessSettings.tenantId, tenantId)),
    db.select({ userId: s.budgetAccess.userId, role: s.budgetAccess.role, costCenterIds: s.budgetAccess.costCenterIds, canConfigure: s.budgetAccess.canConfigure }).from(s.budgetAccess).where(eq(s.budgetAccess.tenantId, tenantId)),
    db.select().from(s.reportRooms).where(eq(s.reportRooms.tenantId, tenantId)),
    db.select({ id: s.userFeatureAccess.id, userId: s.userFeatureAccess.userId, feature: s.userFeatureAccess.feature, effect: s.userFeatureAccess.effect, level: s.userFeatureAccess.level, validUntil: s.userFeatureAccess.validUntil }).from(s.userFeatureAccess).where(and(eq(s.userFeatureAccess.tenantId, tenantId), only(s.userFeatureAccess.userId as never))),
  ]);
  return {
    people: people.map(({ avatar, ...p }) => ({ ...p, sessionId: '', hasAvatar: !!avatar })), tms, grants, actionRows, policies, roleIds: new Map(roles.map((r) => [r.key, r.id])), rooms: new Map(rooms.map((r) => [r.userId, { ...r, members: [] }])),
    budget: budgetRules[0]?.on ? new Map(budgetRows.map(({ userId, ...b }) => [userId, b as BudgetGrant])) : null,
    features: group(overrides, (o) => o.userId, (o) => ({ id: o.id, feature: o.feature, effect: o.effect as 'liberar' | 'fechar', level: o.level as never, validUntil: o.validUntil })),
    roles: group(userRoles, (r) => r.userId, (r) => ({ key: r.key, roleId: r.roleId })), memberships: group(memberships, (m) => m.userId, (m) => ({ teamId: m.teamId, isLead: m.isLead })),
  };
}

/** O contexto de acesso de uma pessoa a partir do retrato. (Os membros dos times liderados não entram: servem para filtrar registros, não para abrir módulos.) */
export function authOf(snap: Snapshot, p: UserBasics): AuthContext {
  const roles = snap.roles.get(p.userId) ?? [], memberships = snap.memberships.get(p.userId) ?? [], roleIds = new Set(roles.map((r) => r.roleId)), subjects = new Set([p.userId, ...memberships.map((m) => m.teamId)]);
  return resolveAuth(p, {
    roles, memberships, members: [], tms: snap.tms, policies: snap.policies.filter((x) => roleIds.has(x.roleId)), actionRows: snap.actionRows.filter((x) => roleIds.has(x.roleId)), grants: snap.grants.filter((g) => subjects.has(g.subjectId)), room: snap.rooms.get(p.userId) ?? null,
    budget: snap.budget && (snap.budget.get(p.userId) ?? { role: null, costCenterIds: [], canConfigure: false }), features: snap.features?.get(p.userId) ?? [],
  });
}

/** Alguém que tivesse só este perfil, sem equipe e sem regra individual. */
export function authOfProfile(snap: Snapshot, key: string, timezone: string): AuthContext {
  const roleId = snap.roleIds.get(key), userId = `perfil:${key}`;
  // o perfil Relatórios sozinho alcança todas as telas; quem limita é a escolha de cada usuário
  const rooms = new Map([[userId, { screens: ROOM_SCREEN_KEYS, alerts: [...ROOM_ALERTS], message: null, seconds: 45, teamIds: [], showMoney: false, members: [] }]]);
  return authOf({ ...snap, rooms, roles: new Map([[userId, roleId ? [{ key, roleId }] : []]]), memberships: new Map() }, { sessionId: '', userId, tenantId: '', name: '', email: '', jobTitle: null, sectors: null, timezone, tenantName: '' });
}

export type Cell = AccessSummary & { reason: ModuleDecision['reason'] };
export const cellsOf = (a: AuthContext) => Object.fromEntries(BUSINESS_MODULES.map((m) => [m, { ...accessSummary(m, a.moduleReasons[m], a.modules, a.disabledFeatures, a.access, a.companyDisabledFeatures ?? a.disabledFeatures), reason: a.moduleReasons[m] }])) as Record<BusinessModule, Cell>;
/** Cada funcionalidade para a pessoa, com o ajuste dela (liberar com nível ou fechar), quando houver. */
export const featuresOf = (a: AuthContext) => FEATURES.map((f) => {
  const o = (a.featureOverrides ?? []).find((x) => x.feature === f.key);
  return { key: f.key, module: f.module, label: f.label, ...featureStatus(f.key, a.modules, a.disabledFeatures, a.access, a.companyDisabledFeatures ?? a.disabledFeatures), override: o ? { id: o.id ?? null, effect: o.effect, level: o.level, validUntil: o.validUntil ?? null } : null };
});

export const configOf = (snap: Pick<Snapshot, 'tms'>, m: BusinessModule) => {
  const t = snap.tms.find((x) => x.module === m);
  return t ? { enabled: t.enabled, mode: t.mode as ReleaseMode, disabledFeatures: t.disabledFeatures } : (({ enabled, mode, disabledFeatures }) => ({ enabled, mode, disabledFeatures }))(defaultTenantModule(m));
};
/** Situação da funcionalidade para a empresa: ligada, desligada ou parada por algo de que depende. */
export function featureInCompany(snap: Pick<Snapshot, 'tms'>, key: FeatureKey) {
  const cfg = Object.fromEntries(BUSINESS_MODULES.map((m) => [m, configOf(snap, m)])) as Record<BusinessModule, ReturnType<typeof configOf>>;
  const enabled = Object.fromEntries(BUSINESS_MODULES.map((m) => [m, cfg[m].enabled])) as Record<BusinessModule, boolean>, off = BUSINESS_MODULES.flatMap((m) => cfg[m].disabledFeatures), f = featureDef(key);
  if (featureOn(key, enabled, off)) return { state: 'ligada' as const, blockedBy: null };
  if (off.includes(key)) return { state: 'desligada' as const, blockedBy: null };
  if (!enabled[f.module]) return { state: 'modulo_desligado' as const, blockedBy: f.module as string };
  return { state: 'dependencia' as const, blockedBy: (f.within && off.includes(f.within) ? f.within : (f.requires ?? []).find((m) => !enabled[m])) ?? null };
}
/** A rota dos quadros confere a funcionalidade por dentro (`assertModuleOpen` em workBoards), fora das regras de rota. */
const CHECKED_IN_HANDLER: readonly string[] = ['crm.quadro_tarefas', 'crm.quadro_sucesso', 'produto.quadro_tarefas'];
/** Desligar a funcionalidade também recusa rotas no servidor? Se não, só as telas somem e quem barra é o módulo ou o nível do perfil. */
export const enforcedByServer = (key: string) => CHECKED_IN_HANDLER.includes(key) || routeRegistry.some((r) => r.feature === key);

// ------------------------------------------------------------------ impacto
export type AccessChange =
  | { type: 'modulo'; enabled: boolean; mode: ReleaseMode; disabledFeatures: string[] }
  | { type: 'regra'; subjectType: 'equipe' | 'usuario'; subjectId: string; effect: 'liberar' | 'bloquear'; validUntil: string | null }
  | { type: 'retirar'; grantId: string };

function applyChange(snap: Snapshot, module: BusinessModule, c: AccessChange): Snapshot {
  if (c.type === 'modulo') return { ...snap, tms: [...snap.tms.filter((t) => t.module !== module), { module, enabled: c.enabled, mode: c.mode, disabledFeatures: [...new Set(c.disabledFeatures)] }] };
  if (c.type === 'retirar') return { ...snap, grants: snap.grants.filter((g) => g.id !== c.grantId) };
  return { ...snap, grants: [...snap.grants.filter((g) => !(g.module === module && g.subjectType === c.subjectType && g.subjectId === c.subjectId)), { id: 'proposta', module, subjectType: c.subjectType, subjectId: c.subjectId, effect: c.effect, validUntil: c.validUntil }] };
}

const LIST_MAX = 100;
/** O que mudaria para cada pessoa ativa, com as regras de hoje. Só lê. */
export async function changeImpact(db: DbOrTx, auth: AuthContext, module: BusinessModule, change: AccessChange) {
  const snap = await loadSnapshot(db, auth.tenantId), today = todayIn(auth.timezone);
  if (change.type === 'modulo') { const bad = change.disabledFeatures.find((k) => !FEATURES.some((f) => f.key === k && f.module === module)); if (bad) throw unprocessable(`Funcionalidade fora do módulo: ${bad}`); }
  if (change.type === 'retirar' && !snap.grants.some((g) => g.id === change.grantId && g.module === module)) throw notFound('Regra não encontrada.');
  const teams = await db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(and(eq(s.teams.tenantId, auth.tenantId), isNull(s.teams.deletedAt))).orderBy(asc(s.teams.name));
  if (change.type === 'regra' && !(change.subjectType === 'equipe' ? teams.some((t) => t.id === change.subjectId) : (await db.select({ id: s.users.id }).from(s.users).where(and(eq(s.users.id, change.subjectId), eq(s.users.tenantId, auth.tenantId)))).length)) throw unprocessable(change.subjectType === 'equipe' ? 'Equipe não encontrada.' : 'Pessoa não encontrada.');
  const next = applyChange(snap, module, change);
  const lose: { id: string; name: string; service: boolean; features: number; whole: boolean }[] = [], gain: typeof lose = [], silent: { id: string; name: string }[] = [], touched = new Set<string>();
  const features = new Map<string, { lose: number; gain: number }>();
  for (const p of snap.people) {
    const a = authOf(snap, p), b = authOf(next, p); let less = 0, more = 0, before = 0, after = 0;
    for (const f of FEATURES) {
      const x = featureStatus(f.key, a.modules, a.disabledFeatures, a.access).on, y = featureStatus(f.key, b.modules, b.disabledFeatures, b.access).on;
      if (f.module === module) { before += +x; after += +y; }
      if (x === y) continue;
      const n = features.get(f.key) ?? { lose: 0, gain: 0 }; if (x) { n.lose++; less++; } else { n.gain++; more++; } features.set(f.key, n);
    }
    const who = { id: p.userId, name: p.name, service: p.service };
    if (less) lose.push({ ...who, features: less, whole: before > 0 && after === 0 });
    if (more) gain.push({ ...who, features: more, whole: before === 0 && after > 0 });
    if (less || more) touched.add(p.userId); else if (a.modules[module] !== b.modules[module]) silent.push({ id: p.userId, name: p.name });
  }
  const label = (id: string, type: string) => (type === 'equipe' ? teams.find((t) => t.id === id)?.name : snap.people.find((p) => p.userId === id)?.name) ?? 'Cadastro inativo';
  const kept = next.grants.filter((g) => g.module === module && g.id !== 'proposta' && (!g.validUntil || g.validUntil >= today));
  return {
    module, current: configOf(snap, module), proposed: configOf(next, module), evaluated: snap.people.length,
    /** calculado pessoa a pessoa pela decisão real */
    confirmed: {
      affected: touched.size, lose: { total: lose.length, items: lose.slice(0, LIST_MAX) }, gain: { total: gain.length, items: gain.slice(0, LIST_MAX) },
      teams: teams.map((t) => { const ids = snap.people.filter((p) => snap.memberships.get(p.userId)?.some((m) => m.teamId === t.id)).map((p) => p.userId); return { id: t.id, name: t.name, people: ids.length, affected: ids.filter((i) => touched.has(i)).length }; }).filter((t) => t.affected),
      features: FEATURES.filter((f) => features.has(f.key)).map((f) => ({ key: f.key, label: f.label, module: f.module, external: f.module !== module, ...features.get(f.key)! })),
    },
    /** pode mudar depois: depende do perfil, da validade ou do uso */
    estimated: { silent: { total: silent.length, items: silent.slice(0, LIST_MAX) }, expiring: kept.filter((g) => g.validUntil).length },
    rules: kept.map((g) => ({ id: g.id, subjectType: g.subjectType, subjectName: label(g.subjectId, g.subjectType), effect: g.effect, validUntil: g.validUntil })),
  };
}

export type ActionChange = { profile: string; action: SensitiveAction; allowed: boolean };
/** Quem passa a poder, ou deixa de poder, cada ação sensível (somando todos os perfis da pessoa). Só lê. */
export async function actionImpact(db: DbOrTx, tenantId: string, changes: ActionChange[]) {
  const snap = await loadSnapshot(db, tenantId), key = (r: string, a: string) => `${r}|${a}`;
  const edits = new Map(changes.flatMap((c) => { const id = snap.roleIds.get(c.profile); return id ? [[key(id, c.action), { roleId: id, action: c.action as string, allowed: c.allowed }] as const] : []; }));
  const next = { ...snap, actionRows: [...snap.actionRows.filter((r) => !edits.has(key(r.roleId, r.action))), ...edits.values()] };
  const pairs = snap.people.map((p) => ({ p, a: authOf(snap, p).actions, b: authOf(next, p).actions }));
  return { evaluated: snap.people.length, items: [...new Set(changes.map((c) => c.action))].map((action) => { const of = (from: boolean) => pairs.filter((x) => x.a[action] === from && x.b[action] === !from).map((x) => ({ id: x.p.userId, name: x.p.name })); const lose = of(true), gain = of(false); return { action, label: SENSITIVE_ACTION_LABELS[action], lose: { total: lose.length, items: lose.slice(0, LIST_MAX) }, gain: { total: gain.length, items: gain.slice(0, LIST_MAX) } }; }) };
}

// ------------------------------------------------------------------ matriz
const plain = (v: string) => v.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
export async function peopleMatrix(db: DbOrTx, auth: AuthContext, q: { page: number; pageSize: number; q?: string; team?: string; profile?: string }) {
  const where = and(eq(s.users.tenantId, auth.tenantId), eq(s.users.active, true), eq(s.users.service, false),
    q.team ? sql`exists (select 1 from team_memberships m join teams t on t.id = m.team_id where m.user_id = ${s.users.id} and m.team_id = ${q.team} and t.tenant_id = ${auth.tenantId})` : undefined,
    q.profile ? sql`exists (select 1 from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = ${s.users.id} and r.tenant_id = ${auth.tenantId} and r.key = ${q.profile})` : undefined);
  // só id e nome de todos; o resto é lido apenas para a página
  const all = await db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(where).orderBy(asc(s.users.name), asc(s.users.id)), found = q.q?.trim() ? all.filter((u) => plain(u.name).includes(plain(q.q!.trim()))) : all;
  const snap = await loadSnapshot(db, auth.tenantId, found.slice((q.page - 1) * q.pageSize, q.page * q.pageSize).map((x) => x.id));
  return { view: 'pessoa' as const, page: q.page, pageSize: q.pageSize, total: found.length, columns: snap.people.map((p) => { const a = authOf(snap, p); return { id: p.userId, name: p.name, detail: a.profiles.map((k) => PROFILE_LABELS[k as keyof typeof PROFILE_LABELS] ?? k).join(', ') || 'Sem perfil', hasAvatar: p.hasAvatar, cells: cellsOf(a) }; }) };
}

export async function profileMatrix(db: DbOrTx, auth: AuthContext) {
  const snap = await loadSnapshot(db, auth.tenantId);
  return { view: 'perfil' as const, columns: PROFILE_KEYS.map((k) => {
    const a = authOfProfile(snap, k, auth.timezone), users = snap.people.filter((p) => !p.service && snap.roles.get(p.userId)?.some((r) => r.key === k)).length;
    return { id: k, name: PROFILE_LABELS[k], detail: `${users} ${users === 1 ? 'pessoa' : 'pessoas'}`, cells: cellsOf(a), levels: Object.fromEntries(BUSINESS_MODULES.map((m) => [m, MODULES.filter((t) => MODULE_OWNER[t] === m).map((t) => ({ module: t, level: a.profileAccess[t] }))])) as Record<BusinessModule, { module: Module; level: AccessLevel }[]>, features: featuresOf(a) };
  }) };
}

export async function teamMatrix(db: DbOrTx, auth: AuthContext, q: { page: number; pageSize: number; q?: string }) {
  const [snap, all] = await Promise.all([loadSnapshot(db, auth.tenantId), db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(and(eq(s.teams.tenantId, auth.tenantId), isNull(s.teams.deletedAt))).orderBy(asc(s.teams.name))]);
  const found = q.q?.trim() ? all.filter((t) => plain(t.name).includes(plain(q.q!.trim()))) : all, today = todayIn(auth.timezone);
  const live = snap.grants.filter((g) => !g.validUntil || g.validUntil >= today), cells = new Map(snap.people.filter((p) => !p.service).map((p) => [p.userId, cellsOf(authOf(snap, p))]));
  return { view: 'equipe' as const, page: q.page, pageSize: q.pageSize, total: found.length, columns: found.slice((q.page - 1) * q.pageSize, q.page * q.pageSize).map((t) => {
    const members = snap.people.filter((p) => !p.service && snap.memberships.get(p.userId)?.some((m) => m.teamId === t.id));
    return { id: t.id, name: t.name, detail: `${members.length} ${members.length === 1 ? 'pessoa' : 'pessoas'}`, cells: Object.fromEntries(BUSINESS_MODULES.map((m) => {
      const kinds = members.map((p) => cells.get(p.userId)![m]), access = kinds.filter((c) => c.on > 0).length, rule = live.find((g) => g.module === m && g.subjectType === 'equipe' && g.subjectId === t.id)?.effect ?? null;
      const kind: AccessSummary['kind'] = access === members.length && members.length && kinds.every((c) => c.kind === 'integral') ? 'integral' : access ? 'parcial' : rule === 'bloquear' ? 'bloqueado' : 'sem';
      return [m, { kind, on: access, total: members.length, rule }];
    })) };
  }) };
}

// ------------------------------------------------------------------ revisão
export type Finding = { code: string; kind: 'intencional' | 'possivel_excesso' | 'inconsistencia'; title: string; detail: string; module?: BusinessModule; items?: { id: string; name: string }[] };
/** Confere a configuração e aponta o que merece olhar. Nunca muda nada e não chama de falha o que é escolha da empresa. */
export async function accessReview(db: DbOrTx, auth: AuthContext): Promise<{ checkedAt: string; evaluated: number; items: Finding[] }> {
  const [snap, teams, everyone] = await Promise.all([loadSnapshot(db, auth.tenantId), db.select({ id: s.teams.id, name: s.teams.name, deletedAt: s.teams.deletedAt }).from(s.teams).where(eq(s.teams.tenantId, auth.tenantId)), db.select({ id: s.users.id, name: s.users.name, active: s.users.active }).from(s.users).where(eq(s.users.tenantId, auth.tenantId))]);
  const today = todayIn(auth.timezone), out: Finding[] = [], live = (g: Grant) => !g.validUntil || g.validUntil >= today, label = BUSINESS_MODULE_LABELS, plural = (n: number, a: string, b: string) => `${n} ${n === 1 ? a : b}`;
  const subject = (g: Grant) => (g.subjectType === 'equipe' ? teams.find((t) => t.id === g.subjectId)?.name : everyone.find((u) => u.id === g.subjectId)?.name) ?? 'Cadastro excluído';
  const people = snap.people.filter((p) => !p.service).map((p) => ({ p, a: authOf(snap, p) }));
  for (const m of BUSINESS_MODULES) {
    const cfg = configOf(snap, m), rules = snap.grants.filter((g) => g.module === m);
    if (cfg.enabled && cfg.mode === 'liberados' && !rules.some((g) => live(g) && g.effect === 'liberar')) { const n = people.filter((x) => x.a.modules[m]).length; out.push({ code: 'sem_liberacao', kind: 'inconsistencia', module: m, title: `${label[m]} está em "Só liberados", mas ninguém foi liberado`, detail: n ? `Só ${plural(n, 'pessoa vê', 'pessoas veem')} o módulo, pelo perfil que sempre recebe.` : 'O módulo não aparece para ninguém.' }); }
    for (const type of ['usuario', 'equipe'] as const) { const old = rules.filter((g) => g.subjectType === type && !live(g)); if (old.length) out.push({ code: `vencida_${type}`, kind: 'inconsistencia', module: m, title: `${label[m]}: ${plural(old.length, 'regra vencida', 'regras vencidas')} de ${type === 'usuario' ? 'pessoa' : 'equipe'}`, detail: 'Não vale mais. Retire ou renove.', items: old.map((g) => ({ id: g.id, name: subject(g) })) }); }
    const orphan = rules.filter((g) => live(g) && (g.subjectType === 'equipe' ? !teams.some((t) => t.id === g.subjectId && !t.deletedAt) : !everyone.some((u) => u.id === g.subjectId && u.active)));
    if (orphan.length) out.push({ code: 'alvo_inativo', kind: 'inconsistencia', module: m, title: `${label[m]}: ${plural(orphan.length, 'regra', 'regras')} de pessoa ou equipe inativa`, detail: 'Sem efeito hoje, mas volta a valer se o cadastro for reativado.', items: orphan.map((g) => ({ id: g.id, name: subject(g) })) });
  }
  for (const f of FEATURES) { const st = featureInCompany(snap, f.key); if (st.state === 'dependencia') out.push({ code: 'dependencia', kind: 'inconsistencia', module: f.module, title: `${f.label}: ligada, mas parada`, detail: `Depende de ${label[st.blockedBy as BusinessModule] ?? featureDef(st.blockedBy as FeatureKey).label}, que está desligado.` }); }
  const none = people.filter((x) => !x.a.profiles.length); if (none.length) out.push({ code: 'sem_perfil', kind: 'inconsistencia', title: `${plural(none.length, 'pessoa ativa', 'pessoas ativas')} sem perfil`, detail: 'Entram no sistema, mas não abrem nenhum módulo.', items: none.map(({ p }) => ({ id: p.userId, name: p.name })) });
  const admins = people.filter((x) => x.a.access.configuracoes === 'total');
  if (admins.length === 1) out.push({ code: 'admin_unico', kind: 'inconsistencia', title: 'Só uma pessoa administra a plataforma', detail: 'Se ela perder o acesso, ninguém consegue mudar permissões. Tenha pelo menos duas.', items: admins.map(({ p }) => ({ id: p.userId, name: p.name })) });
  if (admins.length > 1) { const share = admins.length / Math.max(1, people.length); out.push({ code: 'administradores', kind: share > 0.5 && people.length > 4 ? 'possivel_excesso' : 'intencional', title: `${admins.length} pessoas administram a plataforma`, detail: `Perfis ${ADMIN_PROFILES.map((k) => PROFILE_LABELS[k]).join(', ')} têm Configurações em Total por regra do sistema.`, items: admins.map(({ p }) => ({ id: p.userId, name: p.name })) }); }
  for (const k of PROFILE_KEYS) { const a = authOfProfile(snap, k, auth.timezone), on = SENSITIVE_ACTIONS.filter((x) => a.actions[x]); if (on.length) out.push({ code: 'acoes', kind: 'intencional', title: `${PROFILE_LABELS[k]}: ${plural(on.length, 'ação sensível liberada', 'ações sensíveis liberadas')}`, detail: on.map((x) => SENSITIVE_ACTION_LABELS[x].replace(/ \(.*\)$/, '')).join(' · ') }); }
  const order = { inconsistencia: 0, possivel_excesso: 1, intencional: 2 };
  return { checkedAt: new Date().toISOString(), evaluated: people.length, items: out.sort((a, b) => order[a.kind] - order[b.kind]) };
}
