import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import {
  BUDGET_ACCESS_LEVEL, type BudgetGrant, BUSINESS_MODULES, DEFAULT_ACTIONS, MODULES, SENSITIVE_ACTIONS, defaultTenantModule, gateAccess, mergeLevels, moduleDecision,
  type AccessLevel, type BusinessModule, type ModuleDecision, type ModuleGrant, type Module, type ReleaseMode, type Sector, type SensitiveAction, SECTOR_ROLES, type SectorRole,
  EMPTY_ROOM, ROOM_PROFILE, applyFeatureOverrides, featureOn, type FeatureOverride, roomAccess, roomScreens, type RoomConfig } from '@isp/domain';
import type { DB } from '../db/client';
import type { Config } from '../config';
import * as s from '../db/schema';
import { hashToken } from '../auth/password';

export type AuthContext = {
  sessionId: string;
  userId: string;
  tenantId: string;
  name: string;
  email: string;
  jobTitle: string | null;
  timezone: string;
  tenantName: string;
  profiles: string[];
  /** Nível efetivo por módulo (maior nível entre os perfis do usuário). */
  access: Record<Module, AccessLevel>;
  /** Papel no orçamento quando a regra própria está ativa; null = valem os perfis. */
  budget: BudgetGrant | null;
  /** Times dos quais o usuário participa. */
  teamIds: string[];
  /** Usuários visíveis no nível "Equipe": membros dos times que ele LIDERA + ele mesmo. */
  teamMemberIds: string[];
  /** Setores do usuário (contratos): definem tarefas e quem conclui cada etapa. */
  sectors: Sector[];
  /** Setores que a pessoa acompanha (inclui os de quem é só visualizador): servem para ver, não para atuar. */
  viewSectors: Sector[];
  /** Só visualiza os setores (não atua na operação). */
  sectorViewer: boolean;
  /** cargo nos setores: só liderança aprova */
  sectorRole: SectorRole;
  /** Etapa 1: módulos de negócio ligados para a pessoa (e por quê), funcionalidades desligadas na empresa e ações sensíveis. */
  modules: Record<BusinessModule, boolean>;
  moduleReasons: Record<BusinessModule, ModuleDecision['reason']>;
  /** funcionalidades fechadas para a pessoa: as desligadas na empresa + as fechadas só para ela (ajuste item por item) */
  disabledFeatures: string[];
  /** só as desligadas na empresa (para explicar o motivo) */
  companyDisabledFeatures: string[];
  /** ajustes da pessoa, item por item (liberar com nível ou fechar) */
  featureOverrides: FeatureOverride[];
  actions: Record<SensitiveAction, boolean>;
  /** Nível do perfil antes de desligar módulos (só para mostrar "módulo desligado" em vez de "sem acesso"). */
  profileAccess: Record<Module, AccessLevel>;
  /** Perfil Relatórios (TV de sala): só estas telas e avisos, só leitura. null = usuário comum. */
  room: RoomConfig | null;
  /** pode entrar de qualquer IP (exceção ao acesso por IP liberado) */
  ipBypass: boolean;
  /** método da requisição em curso (leituras podem ver mais que escritas, ex.: negociações do time) */
  requestMethod?: string;
  /** id da requisição (o mesmo da auditoria geral) */
  requestId?: string;
};

declare module 'fastify' {
  interface FastifyInstance {
    db: DB;
    config: Config;
  }
  interface FastifyRequest {
    auth: AuthContext | null;
    rawBody: string | null;
  }
}

export const SESSION_COOKIE = 'isp_session';

/** Resolve a sessão a partir do cookie. Nunca confia em tenant/usuário vindos do cliente. */
/** Prefixo dos tokens da API de integração (usuário de webservice). */
export const API_TOKEN_PREFIX = 'isk_';

/**
 * API de integração: "Authorization: Bearer isk_…" autentica como o usuário de webservice dono do token.
 * Vale o perfil desse usuário (matriz de acesso, módulos, IP liberado), como para qualquer pessoa.
 */
async function resolveApiToken(app: FastifyInstance, req: FastifyRequest): Promise<AuthContext | null> {
  const h = req.headers.authorization;
  if (!h || !/^Bearer\s+/i.test(h)) return null;
  const token = h.replace(/^Bearer\s+/i, '').trim();
  if (!token.startsWith(API_TOKEN_PREFIX) || token.length > 100) return null;
  const now = new Date();
  const [row] = await app.db
    .select({
      tokenId: s.apiTokens.id, lastUsedAt: s.apiTokens.lastUsedAt,
      userId: s.users.id, tenantId: s.users.tenantId, name: s.users.name, email: s.users.email, jobTitle: s.users.jobTitle, sectors: s.users.sectors,
      sectorViewer: s.users.sectorViewer, sectorRole: s.users.sectorRole, active: s.users.active, service: s.users.service, ipBypass: s.users.ipBypass,
      timezone: s.tenants.timezone, tenantName: s.tenants.name,
    })
    .from(s.apiTokens)
    .innerJoin(s.users, eq(s.users.id, s.apiTokens.userId))
    .innerJoin(s.tenants, eq(s.tenants.id, s.users.tenantId))
    .where(and(eq(s.apiTokens.tokenHash, hashToken(token)), isNull(s.apiTokens.revokedAt), sql`(${s.apiTokens.expiresAt} is null or ${s.apiTokens.expiresAt} > ${now})`))
    .limit(1);
  if (!row || !row.active || !row.service) return null;
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 60_000) {
    await app.db.update(s.apiTokens).set({ lastUsedAt: now, lastUsedIp: req.ip ?? null }).where(eq(s.apiTokens.id, row.tokenId));
  }
  const auth = await buildAuth(app.db, { ...row, sessionId: `api:${row.tokenId}` });
  // integração nunca administra a empresa, mesmo com perfil de gerência/diretoria
  auth.access.configuracoes = 'nenhum';
  return auth;
}

/** Prefixo do token de acesso das IAs (MCP). */
export const MCP_ACCESS_PREFIX = 'mcp_at_';
/** Segredo do processo: só as chamadas internas do servidor MCP usam o token da IA nas rotas da API. */
export const MCP_INTERNAL_KEY = randomBytes(24).toString('hex');

/**
 * IA conectada por MCP: o token vale como o usuário que autorizou, com o perfil dele, sem administração.
 * A liberação do administrador é conferida a cada chamada (revogar, vencer ou tirar o cliente corta na hora).
 * sessionId = "mcp:<leitura|escrita>:<id da conexão>".
 */
export async function resolveMcpAccess(db: DB, token: string, ip?: string | null): Promise<(AuthContext & { mcpTokenId: string; mcpScope: string }) | null> {
  if (!token.startsWith(MCP_ACCESS_PREFIX) || token.length > 120) return null;
  const now = new Date();
  const [row] = await db
    .select({
      tokenId: s.mcpTokens.id, lastUsedAt: s.mcpTokens.lastUsedAt, clientKind: s.mcpTokens.clientKind,
      grantScope: s.mcpGrants.scope, grantClients: s.mcpGrants.clients,
      userId: s.users.id, tenantId: s.users.tenantId, name: s.users.name, email: s.users.email, jobTitle: s.users.jobTitle, sectors: s.users.sectors,
      sectorViewer: s.users.sectorViewer, sectorRole: s.users.sectorRole, active: s.users.active, service: s.users.service, ipBypass: s.users.ipBypass,
      timezone: s.tenants.timezone, tenantName: s.tenants.name,
    })
    .from(s.mcpTokens)
    .innerJoin(s.mcpGrants, eq(s.mcpGrants.id, s.mcpTokens.grantId))
    .innerJoin(s.users, eq(s.users.id, s.mcpTokens.userId))
    .innerJoin(s.tenants, eq(s.tenants.id, s.users.tenantId))
    .where(and(eq(s.mcpTokens.accessHash, hashToken(token)), isNull(s.mcpTokens.revokedAt), gt(s.mcpTokens.accessExpiresAt, now), isNull(s.mcpGrants.revokedAt), sql`(${s.mcpGrants.expiresAt} is null or ${s.mcpGrants.expiresAt} > ${now})`))
    .limit(1);
  if (!row || !row.active || row.service || !row.grantClients.includes(row.clientKind)) return null;
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 60_000) {
    await db.update(s.mcpTokens).set({ lastUsedAt: now, lastUsedIp: ip ?? null }).where(eq(s.mcpTokens.id, row.tokenId));
  }
  const auth = await buildAuth(db, { ...row, sessionId: `mcp:${row.grantScope}:${row.tokenId}` });
  // IA nunca administra a empresa
  auth.access.configuracoes = 'nenhum';
  return Object.assign(auth, { mcpTokenId: row.tokenId, mcpScope: row.grantScope });
}

export async function resolveSession(app: FastifyInstance, req: FastifyRequest): Promise<AuthContext | null> {
  // chamada interna do servidor MCP (app.inject) com o token da IA
  if (req.headers['x-mcp-internal'] === MCP_INTERNAL_KEY) {
    const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim();
    return resolveMcpAccess(app.db, token, null);
  }
  const raw = req.cookies[SESSION_COOKIE];
  if (!raw) return resolveApiToken(app, req);
  const unsigned = req.unsignCookie(raw);
  if (!unsigned.valid || !unsigned.value) return null;
  const now = new Date();
  const [row] = await app.db
    .select({
      sessionId: s.sessions.id,
      userId: s.users.id,
      tenantId: s.users.tenantId,
      name: s.users.name,
      email: s.users.email,
      jobTitle: s.users.jobTitle,
      sectors: s.users.sectors,
      sectorViewer: s.users.sectorViewer,
      sectorRole: s.users.sectorRole,
      active: s.users.active,
      ipBypass: s.users.ipBypass,
      timezone: s.tenants.timezone,
      tenantName: s.tenants.name,
      lastSeenAt: s.sessions.lastSeenAt,
    })
    .from(s.sessions)
    .innerJoin(s.users, eq(s.users.id, s.sessions.userId))
    .innerJoin(s.tenants, eq(s.tenants.id, s.users.tenantId))
    .where(and(eq(s.sessions.tokenHash, hashToken(unsigned.value)), isNull(s.sessions.revokedAt), gt(s.sessions.expiresAt, now)))
    .limit(1);
  if (!row || !row.active) return null;

  if (now.getTime() - row.lastSeenAt.getTime() > 60_000) {
    await app.db.update(s.sessions).set({ lastSeenAt: now }).where(eq(s.sessions.id, row.sessionId));
  }
  return buildAuth(app.db, row);
}

export type UserBasics = { sessionId: string; userId: string; tenantId: string; name: string; email: string; jobTitle: string | null; sectors: string[] | null; sectorViewer?: boolean | null; sectorRole?: string | null; timezone: string; tenantName: string; ipBypass?: boolean };

/** Contexto de acesso de qualquer usuário ativo (ex.: conferir se a pessoa mencionada vê a negociação). */
export async function authForUser(db: DB, tenantId: string, userId: string): Promise<AuthContext | null> {
  const [row] = await db
    .select({ userId: s.users.id, tenantId: s.users.tenantId, name: s.users.name, email: s.users.email, jobTitle: s.users.jobTitle, sectors: s.users.sectors, sectorViewer: s.users.sectorViewer, sectorRole: s.users.sectorRole, active: s.users.active, ipBypass: s.users.ipBypass, timezone: s.tenants.timezone, tenantName: s.tenants.name })
    .from(s.users)
    .innerJoin(s.tenants, eq(s.tenants.id, s.users.tenantId))
    .where(and(eq(s.users.id, userId), eq(s.users.tenantId, tenantId)))
    .limit(1);
  if (!row || !row.active) return null;
  return buildAuth(db, { ...row, sessionId: '' });
}

export type AuthBundle = {
  roles: { key: string; roleId: string }[];
  policies: { roleId: string; module: string; level: string }[];
  memberships: { teamId: string; isLead: boolean }[];
  members: { userId: string }[];
  tms: { module: string; enabled: boolean; mode: string; disabledFeatures: string[] }[];
  grants: { module: string; subjectType: string; subjectId: string; effect: string; validUntil: string | null }[];
  actionRows: { roleId: string; action: string; allowed: boolean }[];
  /** papel no orçamento: null = regra desligada (valem os perfis) */
  budget: BudgetGrant | null;
  room?: (RoomConfig & { members: string[] }) | null;
  /** ajustes da pessoa, item por item */
  features?: FeatureOverride[];
};

/**
 * Perfis, permissões, times, módulos e ações do usuário numa única ida ao banco.
 * Cada requisição autenticada passa por aqui: no banco remoto, cada consulta a menos é uma viagem a menos.
 */
async function authBundle(db: DB, userId: string, tenantId: string): Promise<AuthBundle> {
  const r = await db.execute<AuthBundle>(sql`
    with my_roles as (select r.id, r.key from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = ${userId} and r.tenant_id = ${tenantId}),
         my_teams as (select team_id, is_lead from team_memberships where user_id = ${userId})
    select
      coalesce((select json_agg(json_build_object('key', key, 'roleId', id)) from my_roles), '[]') as roles,
      coalesce((select json_agg(json_build_object('roleId', role_id, 'module', module, 'level', level)) from access_policies where role_id in (select id from my_roles)), '[]') as policies,
      coalesce((select json_agg(json_build_object('teamId', team_id, 'isLead', is_lead)) from my_teams), '[]') as memberships,
      coalesce((select json_agg(distinct jsonb_build_object('userId', user_id)) from team_memberships where team_id in (select team_id from my_teams where is_lead)), '[]') as members,
      coalesce((select json_agg(json_build_object('module', module, 'enabled', enabled, 'mode', mode, 'disabledFeatures', disabled_features)) from tenant_modules where tenant_id = ${tenantId}), '[]') as tms,
      coalesce((select json_agg(json_build_object('module', module, 'subjectType', subject_type, 'subjectId', subject_id, 'effect', effect, 'validUntil', valid_until))
                  from module_grants where tenant_id = ${tenantId} and (subject_id = ${userId} or subject_id in (select team_id from my_teams))), '[]') as grants,
      coalesce((select json_agg(json_build_object('roleId', role_id, 'action', action, 'allowed', allowed)) from action_policies where role_id in (select id from my_roles)), '[]') as "actionRows",
      (select json_build_object('role', a.role, 'costCenterIds', coalesce(a.cost_center_ids, '{}'), 'canConfigure', coalesce(a.can_configure, false))
         from budget_access_settings bs left join budget_access a on a.tenant_id = bs.tenant_id and a.user_id = ${userId} where bs.tenant_id = ${tenantId} and bs.enforced_at is not null) as budget,
      (select json_build_object('screens', rr.screens, 'alerts', rr.alerts, 'message', rr.message, 'seconds', rr.seconds, 'teamIds', rr.team_ids, 'showMoney', rr.show_money,
          'members', coalesce((select json_agg(distinct tm.user_id) from team_memberships tm where tm.team_id = any(rr.team_ids)), '[]'))
        from report_rooms rr where rr.user_id = ${userId} and rr.tenant_id = ${tenantId}) as room,
      coalesce((select json_agg(json_build_object('id', id, 'feature', feature, 'effect', effect, 'level', level, 'validUntil', valid_until)) from user_feature_access where tenant_id = ${tenantId} and user_id = ${userId}), '[]') as features`);
  return r.rows[0]!;
}

async function buildAuth(db: DB, row: UserBasics): Promise<AuthContext> {
  return resolveAuth(row, await authBundle(db, row.userId, row.tenantId));
}

/** A decisão de acesso, sem ir ao banco. É a única: vale para a sessão, a prévia, a matriz e a prévia de impacto. */
export function resolveAuth(row: UserBasics, { roles: roleRows, policies, memberships, members, tms, grants, actionRows, budget: budgetRow, room: saved, features: overrides = [] }: AuthBundle): AuthContext {
  const levels = Object.fromEntries(
    MODULES.map((m) => [m, mergeLevels(policies.filter((p) => p.module === m).map((p) => p.level as AccessLevel))]),
  ) as Record<Module, AccessLevel>;
  // perfil Relatórios: vale só o que foi marcado para a pessoa, mesmo que ela tenha outro perfil junto; sem nada marcado, nada abre
  const isRoom = roleRows.some((r) => r.key === ROOM_PROFILE), cfg: RoomConfig | null = isRoom ? saved ?? EMPTY_ROOM : null;
  const profileAccess = cfg ? roomAccess(levels, cfg) : levels;
  // regra do orçamento ativa: o papel atribuído decide o nível no módulo; sem papel, sem acesso. TV de sala não tem papel nem abre orçamento
  const budget = cfg ? null : budgetRow;
  if (budget) profileAccess.orcamento = budget.role ? BUDGET_ACCESS_LEVEL[budget.role] : 'nenhum';


  // módulos de negócio: teto da empresa + liberação por equipe ou pessoa
  const teamIds = memberships.map((m) => m.teamId);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: row.timezone || 'America/Sao_Paulo' }).format(new Date());
  const decisions = Object.fromEntries(BUSINESS_MODULES.map((m) => {
    const t = tms.find((x) => x.module === m);
    const tm = t ? { module: m, enabled: t.enabled, mode: t.mode as ReleaseMode, disabledFeatures: t.disabledFeatures } : defaultTenantModule(m);
    return [m, moduleDecision(tm, grants.map((g) => ({ module: g.module as BusinessModule, subjectType: g.subjectType as 'equipe' | 'usuario', subjectId: g.subjectId, effect: g.effect as 'liberar' | 'bloquear', validUntil: g.validUntil })), { id: row.userId, teamIds, profiles: roleRows.map((r) => r.key) }, today)];
  })) as Record<BusinessModule, ModuleDecision>;
  const modules = Object.fromEntries(BUSINESS_MODULES.map((m) => [m, decisions[m].enabled])) as Record<BusinessModule, boolean>;
  // ações sensíveis: linha gravada no perfil ou o padrão do perfil; vale se qualquer perfil permitir
  const actions = Object.fromEntries(SENSITIVE_ACTIONS.map((a) => [a, roleRows.some((r) => {
    const saved = actionRows.find((x) => x.roleId === r.roleId && x.action === a);
    return saved ? saved.allowed : (DEFAULT_ACTIONS[r.key]?.[a] ?? false);
  })])) as Record<SensitiveAction, boolean>;

  if (cfg) { for (const a of SENSITIVE_ACTIONS) actions[a] = a === 'ver_financeiro' && cfg.showMoney; }
  const companyDisabledFeatures = [...new Set(BUSINESS_MODULES.flatMap((m) => tms.find((x) => x.module === m)?.disabledFeatures ?? defaultTenantModule(m).disabledFeatures))];
  // ajuste por pessoa, item por item (a TV de sala não tem): eleva só o necessário e não abre os vizinhos
  const featureOverrides = cfg ? [] : overrides;
  const personal = applyFeatureOverrides(profileAccess, companyDisabledFeatures, featureOverrides, today);
  for (const m of MODULES) profileAccess[m] = personal.access[m];
  const access = gateAccess(profileAccess, modules), disabledFeatures = [...new Set([...companyDisabledFeatures, ...personal.personalClosed])];
  // módulo ou funcionalidade desligada tira a tela da sala, sem apagar a escolha
  const room = cfg && { screens: roomScreens(cfg.screens).filter((x) => x.modules.every((m) => access[m] !== 'nenhum') && (!x.feature || featureOn(x.feature, modules, disabledFeatures, access))).map((x) => x.key), alerts: cfg.alerts, message: cfg.message, seconds: cfg.seconds, teamIds: cfg.teamIds, showMoney: cfg.showMoney };

  return {
    room,
    sessionId: row.sessionId,
    userId: row.userId,
    tenantId: row.tenantId,
    name: row.name,
    email: row.email,
    jobTitle: row.jobTitle,
    timezone: row.timezone,
    tenantName: row.tenantName,
    profiles: roleRows.map((r) => r.key),
    access,
    profileAccess,
    budget,
    ipBypass: !!row.ipBypass,
    modules,
    moduleReasons: Object.fromEntries(BUSINESS_MODULES.map((m) => [m, decisions[m].reason])) as Record<BusinessModule, ModuleDecision['reason']>,
    // sem linha gravada para o módulo, vale o padrão (que já deixa desligado o que começa desligado, como os Quadros de Tarefas)
    disabledFeatures,
    companyDisabledFeatures,
    featureOverrides,
    actions,
    teamIds: memberships.map((m) => m.teamId),
    teamMemberIds: [...new Set([row.userId, ...members.map((m) => m.userId), ...(isRoom ? saved?.members ?? [] : [])])],
    // só visualizador: os setores servem para ver (viewSectors), não para atuar (sectors)
    sectors: (row.sectorViewer ? [] : row.sectors ?? []) as Sector[],
    viewSectors: (row.sectors ?? []) as Sector[],
    sectorViewer: !!row.sectorViewer,
    sectorRole: ((SECTOR_ROLES as readonly string[]).includes(row.sectorRole ?? '') ? row.sectorRole : 'operador') as SectorRole,
  };
}
