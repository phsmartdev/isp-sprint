import { HOME_MODELS, roomScreenBlock, roomScreens } from '@isp/domain';
import { authForUser } from '../http/context';
import { ensureTeamCostCenters } from '../services/budget';
import { openTeamWork, transferTeamWork, workTotal } from '../services/teamTransfer';
import { assertSectors } from './contractSectors';
import { partnerCostsFromProducts, type PlanProduct } from '@isp/domain';
import { randomBytes } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  BRAND_SLOTS, ImageUpload, PasswordChange, PlanUpsert, SecurityUpdate, SourceUpsert, UserCreate, UserUpdate,
} from '@isp/shared';
import { defaultSectorRole, ADMIN_PROFILES, DEFAULT_ACCESS, MODULES, PROFILE_KEYS, PROFILE_LABELS, ROOM_PROFILE, type RoomConfig, allowedLevels, type AccessLevel, type Module, type ProfileKey, BUSINESS_MODULES, FEATURES, SENSITIVE_ACTION_LABELS, type SensitiveAction } from '@isp/domain';
import { defineRoute, IdParams } from '../http/route';
import { notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { assertNotBudgetDirector } from './budgetAccess';
import { notifyUserAccess } from '../services/alerts';
import { decodeImage } from '../services/images';
import { hashPassword, verifyPassword } from '../auth/password';
import { clientIp, forgetIpPolicy, ipPolicyOf } from '../services/ipAccess';
import { ipAllowed, validateIpPolicy } from '@isp/domain';

const ADMIN = { module: 'configuracoes' as const, min: 'total' as const };
/** Usuário e grupos no GLPI do cadastro (ausente = não muda). */
const glpiFields = (b: { glpiUserId?: number | null; glpiUserName?: string | null; glpiGroups?: { id: number; name: string }[] }) => ({
  ...(b.glpiUserId !== undefined ? { glpiUserId: b.glpiUserId, glpiUserName: b.glpiUserId === null ? null : b.glpiUserName ?? null } : {}),
  ...(b.glpiGroups !== undefined ? { glpiGroupIds: b.glpiGroups.map((g) => g.id), glpiGroupNames: b.glpiGroups.map((g) => g.name) } : {}),
});

/** Time que pode receber trabalho: da empresa e não excluído. */
async function liveTeam(db: DbOrTx, tenantId: string, id: string) {
  const [t] = await db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(and(eq(s.teams.id, id), eq(s.teams.tenantId, tenantId), isNull(s.teams.deletedAt))).limit(1);
  if (!t) throw unprocessable('O time de destino não existe ou foi excluído.', [{ path: 'transferTo', message: 'Time inválido' }]);
  return t;
}
const SlotParams = z.object({ slot: z.enum(BRAND_SLOTS) });
const startedAt = Date.now();

async function roleMap(db: DbOrTx, tenantId: string) {
  const rows = await db.select().from(s.roles).where(eq(s.roles.tenantId, tenantId));
  return Object.fromEntries(rows.map((r) => [r.key, r.id])) as Record<string, string>;
}

/** Garante papéis e matriz padrão para empresas antigas (idempotente). */
export async function ensureRoles(db: DbOrTx, tenantId: string) {
  const map = await roleMap(db, tenantId);
  for (const key of PROFILE_KEYS) {
    if (!map[key]) {
      const [r] = await db.insert(s.roles).values({ tenantId, key, name: PROFILE_LABELS[key], isSystem: true }).returning();
      map[key] = r!.id;
      await db.insert(s.accessPolicies).values(MODULES.map((m) => ({ roleId: r!.id, module: m, level: DEFAULT_ACCESS[key][m] })));
    }
  }
  return map;
}

async function userRow(db: DbOrTx, auth: AuthContext, id: string) {
  const [u] = await db.select().from(s.users).where(and(eq(s.users.id, id), eq(s.users.tenantId, auth.tenantId))).limit(1);
  if (!u) throw notFound('Usuário não encontrado.');
  return u;
}

/** Usuário excluído que tinha histórico: e-mail trocado por este marcador (some da lista e libera o e-mail original). */
const DELETED_USER_PREFIX = 'excluido.';
const DELETED_USER_DOMAIN = '@usuario-excluido.invalid';

/** Guarda o que a TV da sala mostra. Quem sai do perfil Relatórios perde a configuração. */
async function saveRoom(tx: DbOrTx, auth: AuthContext, userId: string, profile: string | undefined, room: RoomConfig | undefined) {
  if (profile !== ROOM_PROFILE) { if (profile) await tx.delete(s.reportRooms).where(eq(s.reportRooms.userId, userId)); return; }
  if (!room) return;
  if (room.teamIds.length) {
    const valid = await tx.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.tenantId, auth.tenantId), inArray(s.teams.id, room.teamIds), isNull(s.teams.deletedAt)));
    if (valid.length !== room.teamIds.length) throw unprocessable('Time inválido.', [{ path: 'room', message: 'Time não encontrado nesta empresa' }]);
  }
  const v = { ...room, updatedAt: new Date(), updatedBy: auth.userId };
  await tx.insert(s.reportRooms).values({ userId, tenantId: auth.tenantId, ...v }).onConflictDoUpdate({ target: s.reportRooms.userId, set: v });
}

const SUP_NEEDS_TEAM = 'O supervisor precisa supervisionar ao menos um time: ele só vê as informações dos times que lidera.';
async function setTeams(db: DbOrTx, auth: AuthContext, userId: string, teamIds: string[], leadTeamIds: string[]) {
  const all = [...new Set([...teamIds, ...leadTeamIds])];
  if (all.length) {
    const valid = await db.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.tenantId, auth.tenantId), inArray(s.teams.id, all), isNull(s.teams.deletedAt)));
    if (valid.length !== all.length) throw unprocessable('Time inválido.', [{ path: 'teamIds', message: 'Time não encontrado nesta empresa' }]);
  }
  await db.delete(s.teamMemberships).where(eq(s.teamMemberships.userId, userId));
  if (all.length) await db.insert(s.teamMemberships).values(all.map((teamId) => ({ teamId, userId, isLead: leadTeamIds.includes(teamId) })));
}

const AUDIT_LABELS: Record<string, string> = {
  'auth.login': 'Entrou no sistema',
  'auth.logout': 'Saiu do sistema',
  'auth.login_failed': 'Tentativa de login falhou',
  'auth.login_blocked': 'Login bloqueado',
  'user.create': 'Cadastrou novo usuário',
  'instruction.upload': 'Enviou modelo de instrução',
  'instruction.activate': 'Ativou modelo de instrução',
  'instruction.export': 'Exportou modelo de instrução',
  'smtp.update': 'Alterou o SMTP',
  'notifications.update': 'Alterou notificações',
  'attachment.upload': 'Anexou arquivo em oportunidade',
  'attachment.delete': 'Removeu anexo de oportunidade',
  'email.send': 'Enviou e-mail ao cliente',
  'user.update': 'Atualizou usuário',
  'user.password_reset': 'Gerou nova senha temporária',
  'security.update': 'Alterou nível de acesso',
  'security.action': 'Alterou ação sensível',
  'module.update': 'Alterou módulo',
  'module.grant': 'Registrou regra de módulo',
  'module.grant_revoked': 'Retirou regra de módulo',
  'budget.access': 'Alterou papéis do orçamento',
  'plan.create': 'Cadastrou plano',
  'plan.update': 'Atualizou plano',
  'source.create': 'Cadastrou origem de lead',
  'source.update': 'Atualizou origem de lead',
  'stage.rename': 'Editou etapa de venda',
  'branding.upload': 'Personalizou imagem',
  'branding.delete': 'Removeu imagem personalizada',
  'lead.create': 'Cadastrou lead',
  'lead.assign': 'Reatribuiu lead',
  'lead.bulk_assign': 'Reatribuiu leads em massa',
  'opportunity.create': 'Criou oportunidade',
  'opportunity.assign': 'Reatribuiu oportunidade',
  'opportunity.ganha': 'Marcou venda fechada',
  'opportunity.perdida': 'Marcou oportunidade perdida',
  'opportunity.reopen': 'Reabriu oportunidade',
  'contact.create': 'Cadastrou cliente',
  'customer.view': 'Consultou ficha de cliente',
  'export.csv': 'Exportou relatório',
  'profile.update': 'Atualizou o próprio perfil',
  'profile.password': 'Trocou a própria senha',
};

/** Eventos da governança de acesso (filtro dos Logs e histórico de cada módulo). */
const ACCESS_EVENTS = ['budget.access', 'module.update', 'module.grant', 'module.grant_revoked', 'security.action', 'security.update'];
function describeAccess(action: string, m: Record<string, any>) {
  const until = (v: unknown) => (v ? ` até ${String(v).split('-').reverse().join('/')}` : ''), note = m.note ?? m.reason, why = note ? ` Motivo: ${note}` : '';
  if (action === 'module.update') {
    const a = m.from ?? {}, b = m.to ?? {}, was: string[] = a.disabledFeatures ?? [], now: string[] = b.disabledFeatures ?? [], name = (k: string) => (FEATURES.find((f) => f.key === k)?.label ?? k).replace(/ \(.*\)$/, ''), out: string[] = [];
    if (a.enabled !== b.enabled) out.push(b.enabled ? 'Ligou na empresa' : 'Desligou na empresa');
    if (a.mode !== b.mode) out.push(b.mode === 'liberados' ? 'Passou para só liberados' : 'Passou para todos os perfis com acesso');
    const off = now.filter((k) => !was.includes(k)), on = was.filter((k) => !now.includes(k));
    if (off.length) out.push(`Desligou: ${off.map(name).join(', ')}`);
    if (on.length) out.push(`Ligou: ${on.map(name).join(', ')}`);
    return `${out.join('. ') || 'Sem mudança'}.${why}`;
  }
  if (action === 'budget.access') { const n = (x: any) => ['diretoria', 'gestao', 'lideranca'].map((r) => (x?.rows ?? []).filter((y: any) => y.role === r).length); const [d, g, l] = n(m.to); return `${m.from?.enforced !== m.to?.enforced ? (m.to?.enforced ? 'Ativou a regra própria. ' : 'Desligou a regra própria. ') : ''}${d} Diretoria, ${g} Gestão, ${l} Liderança.${why}`; }
  const who = m.subjectName ? ` ${m.subjectName}` : '', kind = m.subjectType === 'equipe' ? 'a equipe' : 'a pessoa';
  if (action === 'module.grant') return `${m.effect === 'liberar' ? 'Liberou' : 'Bloqueou'} ${kind}${who}${until(m.validUntil)}${m.from ? ` (antes: ${m.from.effect === 'liberar' ? 'liberada' : 'bloqueada'}${until(m.from.validUntil)})` : ''}.${why}`;
  if (action === 'module.grant_revoked') return `Retirou ${m.effect === 'liberar' ? 'a liberação' : 'o bloqueio'} de ${kind.slice(2)}${who}.${why}`;
  return `${PROFILE_LABELS[m.profile as ProfileKey] ?? m.profile} · ${(SENSITIVE_ACTION_LABELS[m.action as SensitiveAction] ?? m.action).replace(/ \(.*\)$/, '')}: ${m.from ? 'permitida' : 'negada'} → ${m.to ? 'permitida' : 'negada'}.${why}`;
}

function describeAudit(action: string, metadata: Record<string, unknown> | null) {
  const label = AUDIT_LABELS[action] ?? action;
  const m = metadata ?? {};
  const details =
    action === 'security.update' ? `${m.profile} · ${m.module}: ${m.from} → ${m.to}`
    : ACCESS_EVENTS.includes(action) ? describeAccess(action, m)
    : action === 'stage.rename' ? `Alterou nome de "${m.from}" para "${m.to}"`
    : action.startsWith('plan.') ? `${m.name ?? ''}${m.priceCents !== undefined ? ` - R$ ${(Number(m.priceCents) / 100).toFixed(2).replace('.', ',')}` : ''}`
    : action.startsWith('branding.') ? `Espaço: ${m.slot}`
    : action === 'user.create' || action === 'user.update' ? `${m.name ?? ''}${m.profile ? ` - Perfil: ${m.profile}` : ''}`
    : action.startsWith('instruction.') ? `Versão ${m.version ?? ''}${m.changes !== undefined ? ` · ${m.changes} mudança(s)` : ''}`
    : action.startsWith('attachment.') ? String(m.filename ?? '')
    : action === 'smtp.update' ? `${m.host}:${m.port}${m.passwordChanged ? ' · senha alterada' : ''}`
    : action === 'email.send' ? (m.kind === 'proposta' ? 'Proposta' : 'Follow-up')
    : action === 'export.csv' ? `${m.kind} · ${m.from} a ${m.to} (${m.rows} linhas)`
    : '';
  return { label, details };
}

/** Plano com produtos: a mensalidade é a soma (quantidade × valor unitário) dos produtos. */
function withProductPrice<T extends { priceCents?: number; partnerCosts?: Record<string, number>; products?: PlanProduct[] }>(b: T): T {
  if (!b.products) return b;
  // custo de parceiro (ex.: PlayHub) sai dos produtos do plano ligados a ele
  const partnerCosts = partnerCostsFromProducts(b.products);
  return b.products.length ? { ...b, partnerCosts, priceCents: b.products.reduce((a, i) => a + i.qty * i.unitPriceCents, 0) } : { ...b, partnerCosts };
}

export const adminRoutes = [
  // ------------------------------------------------------------------ visão geral
  defineRoute({
    method: 'GET',
    url: '/admin/overview',
    summary: 'Administração — números da plataforma, informações do sistema e atividades recentes',
    tag: 'Administração',
    ...ADMIN,
    handler: async ({ app, auth }) => {
      const t = auth.tenantId;
      const [[u], [p], [st], [mig], logs] = await Promise.all([
        app.db.select({ n: sql<number>`count(*)::int` }).from(s.users).where(and(eq(s.users.tenantId, t), eq(s.users.active, true))),
        app.db.select({ n: sql<number>`count(*)::int` }).from(s.plans).where(and(eq(s.plans.tenantId, t), eq(s.plans.active, true))),
        app.db.select({ n: sql<number>`count(*)::int` }).from(s.pipelineStages).where(and(eq(s.pipelineStages.tenantId, t), eq(s.pipelineStages.active, true))),
        app.db.execute<{ at: string | null; n: number }>(sql`select to_timestamp(max(created_at)/1000.0) at, count(*)::int n from drizzle.__drizzle_migrations`).then((r) => r.rows),
        app.db
          .select({ id: s.auditLogs.id, action: s.auditLogs.action, metadata: s.auditLogs.metadata, createdAt: s.auditLogs.createdAt, actorId: s.auditLogs.actorId, actorName: s.users.name })
          .from(s.auditLogs)
          .leftJoin(s.users, eq(s.users.id, s.auditLogs.actorId))
          .where(and(eq(s.auditLogs.tenantId, t), sql`${s.auditLogs.action} not like 'auth.%' and ${s.auditLogs.action} <> 'customer.view'`))
          .orderBy(desc(s.auditLogs.createdAt))
          .limit(5),
      ]);
      const sources = await app.db.select({ n: sql<number>`count(*)::int` }).from(s.leadSources).where(and(eq(s.leadSources.tenantId, t), eq(s.leadSources.active, true)));
      return {
        counts: { users: u!.n, plans: p!.n, stages: st!.n, sources: sources[0]!.n, integrations: (await app.db.select({ n: sql<number>`count(*)::int` }).from(s.smtpSettings).where(eq(s.smtpSettings.tenantId, t)))[0]!.n, pipelines: (await app.db.select({ n: sql<number>`count(*)::int` }).from(s.pipelines).where(and(eq(s.pipelines.tenantId, t), eq(s.pipelines.active, true))))[0]!.n },
        system: {
          version: 'v1.2.0-fase1',
          online: true,
          lastUpdate: mig?.at ?? null,
          migrations: mig?.n ?? 0,
          database: 'Operacional',
          uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
          ixcMode: process.env.IXC_MODE ?? 'mock',
        },
        recent: logs.map((l) => ({ ...l, ...describeAudit(l.action, l.metadata ?? null) })),
      };
    },
  }),

  // ------------------------------------------------------------------ usuários e times
  defineRoute({
    method: 'GET',
    url: '/admin/users',
    summary: 'Usuários, perfis, times e metas',
    tag: 'Administração',
    ...ADMIN,
    handler: async ({ app, auth }) => {
      const users = await app.db
        .select({
          id: s.users.id, name: s.users.name, email: s.users.email, jobTitle: s.users.jobTitle, phone: s.users.phone, glpiUserId: s.users.glpiUserId, glpiUserName: s.users.glpiUserName, glpiGroupIds: s.users.glpiGroupIds, glpiGroupNames: s.users.glpiGroupNames, active: s.users.active, ipBypass: s.users.ipBypass, lastLoginAt: s.users.lastLoginAt,
          goalSales: s.users.goalSales, goalProposals: s.users.goalProposals, goalLeads: s.users.goalLeads, sectors: s.users.sectors, sectorViewer: s.users.sectorViewer, sectorRole: s.users.sectorRole, isCsm: s.users.isCsm, primaryHome: s.users.primaryHome, playbookRoles: s.users.playbookRoles, createdAt: s.users.createdAt,
          hasAvatar: sql<boolean>`exists(select 1 from user_avatars ua where ua.user_id = "users"."id")`,
          profile: sql<string | null>`(select r.key from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = "users"."id" order by case r.key when 'administrador' then 0 when 'gerencia' then 1 when 'supervisor' then 2 when 'analista' then 3 else 4 end limit 1)`,
        })
        .from(s.users)
        // usuários de webservice ficam em Configurações → Webservice (API)
        .where(and(eq(s.users.tenantId, auth.tenantId), eq(s.users.service, false), sql`${s.users.email} not like ${`%${DELETED_USER_DOMAIN}`}`))
        .orderBy(asc(s.users.name));
      const memberships = users.length
        ? await app.db.select().from(s.teamMemberships).where(inArray(s.teamMemberships.userId, users.map((u) => u.id)))
        : [];
      const rooms = new Map((await app.db.select().from(s.reportRooms).where(eq(s.reportRooms.tenantId, auth.tenantId))).map((r) => [r.userId, r]));
      const teams = await app.db.select().from(s.teams).where(and(eq(s.teams.tenantId, auth.tenantId), isNull(s.teams.deletedAt))).orderBy(asc(s.teams.name));
      return {
        users: users.map((u) => ({
          ...u,
          room: rooms.get(u.id) ?? null,
          teamIds: memberships.filter((m) => m.userId === u.id).map((m) => m.teamId),
          leadTeamIds: memberships.filter((m) => m.userId === u.id && m.isLead).map((m) => m.teamId),
        })),
        teams,
      };
    },
  }),

  defineRoute({
    method: 'POST',
    url: '/admin/users',
    summary: 'Cadastra usuário com senha temporária (mostrada uma única vez)',
    tag: 'Administração',
    ...ADMIN,
    body: UserCreate,
    handler: async ({ app, auth, body, req, reply }) => {
      const temp = randomBytes(9).toString('base64url');
      const result = await app.db.transaction(async (tx) => {
        const roles = await ensureRoles(tx, auth.tenantId);
        const [exists] = await tx.select({ id: s.users.id }).from(s.users).where(sql`lower(${s.users.email}) = ${body.email}`).limit(1);
        if (exists) throw unprocessable('E-mail já cadastrado.', [{ path: 'email', message: 'Já existe um usuário com este e-mail' }]);
        await assertSectors(tx, auth.tenantId, body.sectors);
        if (body.profile === 'supervisor' && !body.leadTeamIds.length) throw unprocessable(SUP_NEEDS_TEAM, [{ path: 'leadTeamIds', message: 'Escolha os times que ele supervisiona' }]);
        const [u] = await tx.insert(s.users).values({ tenantId: auth.tenantId, name: body.name, email: body.email, jobTitle: body.jobTitle, phone: body.phone ?? null, ...glpiFields(body), isCsm: body.isCsm, primaryHome: body.primaryHome, sectorRole: body.sectorRole ?? (body.sectorViewer ? 'observador' : defaultSectorRole(body.profile)), sectorViewer: body.sectorRole ? body.sectorRole === 'observador' : body.sectorViewer, sectors: body.sectors, playbookRoles: body.playbookRoles, passwordHash: await hashPassword(temp) }).returning();
        await tx.insert(s.userRoles).values({ userId: u!.id, roleId: roles[body.profile]! });
        await setTeams(tx, auth, u!.id, body.profile === ROOM_PROFILE ? [] : body.teamIds, body.profile === ROOM_PROFILE ? [] : body.leadTeamIds);
        await saveRoom(tx, auth, u!.id, body.profile, body.room);
        await audit(tx, req, { action: 'user.create', entityType: 'user', entityId: u!.id, metadata: { name: body.name, profile: body.profile, room: body.room } });
        return u!;
      });
      reply.code(201);
      const emailSent = await notifyUserAccess(app.db, app.config, auth, 'convite_usuario', { name: result.name, email: result.email }, temp);
      return { id: result.id, temporaryPassword: temp, emailSent };
    },
  }),

  defineRoute({
    method: 'POST', url: '/admin/users/:id/room-status', summary: 'Perfil Relatórios: quais telas escolhidas aparecem na TV e, das que não aparecem, o motivo (módulo não liberado para este usuário ou funcionalidade desligada)', tag: 'Administração', ...ADMIN, params: IdParams,
    body: z.object({ screens: z.array(z.string().max(60)).max(100) }),
    handler: async ({ app, auth, params, body }) => {
      const who = await authForUser(app.db as never, auth.tenantId, params.id);
      if (!who) throw notFound('Usuário não encontrado.');
      return { hidden: roomScreens(body.screens).map((x) => ({ key: x.key, label: x.label, block: roomScreenBlock(x, who.modules, who.moduleReasons, who.disabledFeatures) })).filter((x) => x.block) };
    },
  }),
  defineRoute({
    method: 'PATCH',
    url: '/admin/users/:id',
    summary: 'Atualiza perfil, times, metas, cargo ou situação do usuário',
    tag: 'Administração',
    ...ADMIN,
    params: IdParams,
    body: UserUpdate,
    handler: async ({ app, auth, params, body, req }) => {
      await app.db.transaction(async (tx) => {
        const u = await userRow(tx, auth, params.id);
        if (body.active === false || body.profile === ROOM_PROFILE) await assertNotBudgetDirector(tx, auth.tenantId, params.id);
        if (params.id === auth.userId && (body.active === false || (body.profile && !ADMIN_PROFILES.includes(body.profile)))) {
          throw unprocessable('Você não pode remover o próprio acesso de administração nem se desativar.');
        }
        if (body.email && body.email !== u.email.toLowerCase()) {
          const [exists] = await tx.select({ id: s.users.id }).from(s.users).where(sql`lower(${s.users.email}) = ${body.email} and ${s.users.id} <> ${u.id}`).limit(1);
          if (exists) throw unprocessable('E-mail já cadastrado.', [{ path: 'email', message: 'Já existe um usuário com este e-mail' }]);
          // e-mail novo: desfaz o vínculo com a conta Google anterior
          await tx.update(s.users).set({ email: body.email, googleSub: null }).where(eq(s.users.id, u.id));
        }
        await assertSectors(tx, auth.tenantId, body.sectors);
        await tx
          .update(s.users)
          .set({ name: body.name, jobTitle: body.jobTitle, phone: body.phone, ...glpiFields(body), active: body.active, ipBypass: body.ipBypass, goalSales: body.goalSales, goalProposals: body.goalProposals, goalLeads: body.goalLeads, sectors: body.sectors, ...(body.sectorRole ? { sectorRole: body.sectorRole, sectorViewer: body.sectorRole === 'observador' } : body.sectorViewer !== undefined ? { sectorViewer: body.sectorViewer, sectorRole: body.sectorViewer ? 'observador' : 'operador' } : {}), isCsm: body.isCsm, primaryHome: body.primaryHome, playbookRoles: body.playbookRoles, updatedAt: new Date() })
          .where(eq(s.users.id, u.id));
        if (body.active === false) await tx.update(s.sessions).set({ revokedAt: new Date() }).where(eq(s.sessions.userId, u.id));
        if (body.profile) {
          const roles = await ensureRoles(tx, auth.tenantId);
          await tx.delete(s.userRoles).where(eq(s.userRoles.userId, u.id));
          await tx.insert(s.userRoles).values({ userId: u.id, roleId: roles[body.profile]! });
        }
        const current = await tx.select().from(s.teamMemberships).where(eq(s.teamMemberships.userId, u.id));
        const leads = body.leadTeamIds ?? current.filter((c) => c.isLead).map((c) => c.teamId);
        const [role] = await tx.select({ key: s.roles.key }).from(s.userRoles).innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId)).where(eq(s.userRoles.userId, u.id)).limit(1);
        if ((body.profile ?? role?.key) === 'supervisor' && !leads.length) throw unprocessable(SUP_NEEDS_TEAM, [{ path: 'leadTeamIds', message: 'Escolha os times que ele supervisiona' }]);
        const profile = body.profile ?? role?.key;
        await saveRoom(tx, auth, u.id, profile, body.room);
        // a TV não faz parte de time nenhum: o recorte dela fica na configuração da sala
        if (profile === ROOM_PROFILE) { if (current.length) await setTeams(tx, auth, u.id, [], []); }
        else if (body.teamIds || body.leadTeamIds) await setTeams(tx, auth, u.id, body.teamIds ?? current.map((c) => c.teamId), leads);
        await audit(tx, req, { action: 'user.update', entityType: 'user', entityId: u.id, metadata: { name: body.name ?? u.name, profile: body.profile, active: body.active, sectors: body.sectors, playbookRoles: body.playbookRoles, ipBypass: body.ipBypass, primaryHome: body.primaryHome, ...(body.email && body.email !== u.email.toLowerCase() ? { emailFrom: u.email, emailTo: body.email } : {}) } });
      });
      return { ok: true };
    },
  }),

  defineRoute({
    method: 'DELETE',
    url: '/admin/users/:id',
    summary: 'Exclui o usuário: sem histórico sai do banco; com histórico, o acesso e os dados de contato são apagados e o nome fica só nos registros antigos',
    tag: 'Administração',
    ...ADMIN,
    params: IdParams,
    handler: async ({ app, auth, params, req }) => {
      if (params.id === auth.userId) throw unprocessable('Você não pode excluir o próprio usuário.');
      const u = await userRow(app.db, auth, params.id);
      await assertNotBudgetDirector(app.db, auth.tenantId, u.id);
      if (u.service) throw unprocessable('Usuário de webservice: exclua em Configurações → Webservice (API).');
      const mode = await app.db.transaction(async (tx) => {
        // 1) tenta apagar de vez (usuário sem histórico); qualquer vínculo com registros desfaz só este passo (savepoint)
        try {
          await tx.transaction(async (sp) => {
            await sp.delete(s.sessions).where(eq(s.sessions.userId, u.id));
            await sp.delete(s.budgetAccess).where(eq(s.budgetAccess.userId, u.id));
            await sp.delete(s.teamMemberships).where(eq(s.teamMemberships.userId, u.id));
            await sp.delete(s.userRoles).where(eq(s.userRoles.userId, u.id));
            await sp.delete(s.userAvatars).where(eq(s.userAvatars.userId, u.id));
            await sp.delete(s.users).where(eq(s.users.id, u.id));
          });
          return 'definitiva' as const;
        } catch (e) {
          const code = (e as { code?: string; cause?: { code?: string } }).code ?? (e as { cause?: { code?: string } }).cause?.code;
          if (code !== '23503' && code !== '23514' && code !== 'P0001') throw e;
        }
        // 2) tem histórico (oportunidades, contratos, tarefas, eventos): some da lista, perde o acesso e os contatos;
        //    o nome continua nos registros antigos para a rastreabilidade. O e-mail fica livre para um novo cadastro.
        await tx.update(s.users).set({
          active: false, email: `${DELETED_USER_PREFIX}${u.id}${DELETED_USER_DOMAIN}`, googleSub: null, passwordHash: await hashPassword(randomBytes(24).toString('base64url')),
          phone: null, ipBypass: false, sectors: [], playbookRoles: [], isCsm: false, glpiUserId: null, glpiUserName: null, glpiGroupIds: [], glpiGroupNames: [], updatedAt: new Date(),
        }).where(eq(s.users.id, u.id));
        await tx.update(s.sessions).set({ revokedAt: new Date() }).where(and(eq(s.sessions.userId, u.id), isNull(s.sessions.revokedAt)));
        await tx.delete(s.teamMemberships).where(eq(s.teamMemberships.userId, u.id));
        await tx.delete(s.userAvatars).where(eq(s.userAvatars.userId, u.id));
        return 'historico' as const;
      });
      await audit(app.db, req, { action: 'user.delete', entityType: 'user', entityId: u.id, metadata: { name: u.name, email: u.email, mode } });
      return { ok: true, mode };
    },
  }),

  defineRoute({
    method: 'POST',
    url: '/admin/users/:id/reset-password',
    summary: 'Gera nova senha temporária e encerra as sessões do usuário',
    tag: 'Administração',
    ...ADMIN,
    params: IdParams,
    handler: async ({ app, auth, params, req }) => {
      const u = await userRow(app.db, auth, params.id);
      const temp = randomBytes(9).toString('base64url');
      await app.db.update(s.users).set({ passwordHash: await hashPassword(temp), failedLogins: 0, lockedUntil: null }).where(eq(s.users.id, u.id));
      await app.db.update(s.sessions).set({ revokedAt: new Date() }).where(eq(s.sessions.userId, u.id));
      await audit(app.db, req, { action: 'user.password_reset', entityType: 'user', entityId: u.id });
      const emailSent = await notifyUserAccess(app.db, app.config, auth, 'nova_senha', { name: u.name, email: u.email }, temp);
      return { temporaryPassword: temp, emailSent };
    },
  }),

  defineRoute({
    method: 'PUT',
    url: '/admin/users/:id/avatar',
    summary: 'Envia foto do usuário (PNG, JPG ou WebP até 2 MB)',
    tag: 'Administração',
    ...ADMIN,
    params: IdParams,
    body: ImageUpload,
    bodyLimit: 3_200_000,
    handler: async ({ app, auth, params, body }) => {
      await userRow(app.db, auth, params.id);
      const img = decodeImage(body.data);
      await app.db.insert(s.userAvatars).values({ userId: params.id, mime: img.mime, data: img.data }).onConflictDoUpdate({ target: s.userAvatars.userId, set: { mime: img.mime, data: img.data, updatedAt: new Date() } });
      return { ok: true };
    },
  }),

  defineRoute({
    method: 'POST',
    url: '/admin/teams',
    summary: 'Cria time',
    tag: 'Administração',
    ...ADMIN,
    body: z.object({ name: z.string().trim().min(2).max(60), homeModel: z.enum(HOME_MODELS).nullable().optional() }),
    handler: async ({ app, auth, body, reply, req }) => {
      const [t] = await app.db.insert(s.teams).values({ tenantId: auth.tenantId, name: body.name, homeModel: body.homeModel }).returning();
      await audit(app.db, req, { action: 'team.create', entityType: 'team', entityId: t!.id, metadata: { name: t!.name, homeModel: t!.homeModel } });
      reply.code(201);
      return t;
    },
  }),

  defineRoute({
    method: 'PATCH',
    url: '/admin/teams/:id',
    summary: 'Edita o nome do time ou ativa/inativa (inativo sai das escolhas; os membros continuam vinculados)',
    tag: 'Administração',
    ...ADMIN,
    params: IdParams,
    body: z.object({ name: z.string().trim().min(2).max(60).optional(), active: z.boolean().optional(), homeModel: z.enum(HOME_MODELS).nullable().optional() }),
    handler: async ({ app, auth, params, body, req }) => {
      if (body.name) {
        const [dup] = await app.db.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.tenantId, auth.tenantId), sql`lower(${s.teams.name}) = lower(${body.name})`, sql`${s.teams.id} <> ${params.id}`, isNull(s.teams.deletedAt))).limit(1);
        if (dup) throw unprocessable('Já existe um time com esse nome.', [{ path: 'name', message: 'Nome em uso' }]);
      }
      const [t] = await app.db.update(s.teams).set({ ...(body.name ? { name: body.name } : {}), ...(body.active !== undefined ? { active: body.active } : {}), ...(body.homeModel !== undefined ? { homeModel: body.homeModel } : {}) })
        .where(and(eq(s.teams.id, params.id), eq(s.teams.tenantId, auth.tenantId))).returning();
      if (!t) throw notFound('Time não encontrado.');
      await audit(app.db, req, { action: 'team.update', entityType: 'team', entityId: t.id, metadata: { name: body.name, active: body.active, homeModel: body.homeModel } });
      return t;
    },
  }),

  defineRoute({
    method: 'DELETE',
    url: '/admin/teams/:id',
    summary: 'Exclui o time: sai de todas as escolhas, telas e do orçamento (centro de custo inativado); as pessoas ficam sem esse time; o histórico continua',
    tag: 'Administração',
    ...ADMIN,
    params: IdParams,
    query: z.object({ transferTo: z.string().uuid().optional() }),
    handler: async ({ app, auth, params, query, req }) => app.db.transaction(async (tx) => {
      const [t] = await tx.select().from(s.teams).where(and(eq(s.teams.id, params.id), eq(s.teams.tenantId, auth.tenantId), isNull(s.teams.deletedAt))).limit(1);
      if (!t) throw notFound('Time não encontrado.');
      let moved = null;
      if (query.transferTo) {
        const to = await liveTeam(tx, auth.tenantId, query.transferTo);
        if (to.id === t.id) throw unprocessable('Escolha outro time para receber o que está em aberto.');
        moved = await transferTeamWork(tx, auth.tenantId, t.id, to.id);
        await audit(tx, req, { action: 'team.transfer', entityType: 'team', entityId: t.id, metadata: { to: to.id, toName: to.name, ...moved } });
      }
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      // o nome fica livre para um time novo; o antigo guarda a marca da exclusão
      await tx.update(s.teams).set({ active: false, deletedAt: new Date(), name: `${t.name} (excluído ${stamp})`.slice(0, 120), managerIds: [] }).where(eq(s.teams.id, t.id));
      await tx.delete(s.teamMemberships).where(eq(s.teamMemberships.teamId, t.id));
      await audit(tx, req, { action: 'team.delete', entityType: 'team', entityId: t.id, metadata: { name: t.name } });
      await ensureTeamCostCenters(tx, auth.tenantId);
      return { ok: true, moved };
    }),
  }),

  defineRoute({
    method: 'GET',
    url: '/admin/teams/:id/open-work',
    summary: 'O que está em aberto num time (metas, objetivos, intervenções, rituais e projetos), para decidir a transferência',
    tag: 'Administração',
    ...ADMIN,
    params: IdParams,
    handler: async ({ app, auth, params }) => openTeamWork(app.db, auth.tenantId, params.id),
  }),

  defineRoute({
    method: 'GET',
    url: '/admin/teams/deleted-with-work',
    summary: 'Times excluídos que ainda têm metas, intervenções, rituais, objetivos ou projetos em aberto',
    tag: 'Administração',
    ...ADMIN,
    handler: async ({ app, auth }) => {
      const gone = await app.db.select({ id: s.teams.id, name: s.teams.name, deletedAt: s.teams.deletedAt }).from(s.teams).where(and(eq(s.teams.tenantId, auth.tenantId), sql`${s.teams.deletedAt} is not null`)).orderBy(desc(s.teams.deletedAt));
      const out = [];
      for (const t of gone) {
        const work = await openTeamWork(app.db, auth.tenantId, t.id);
        if (workTotal(work)) out.push({ id: t.id, name: t.name.replace(/\s*\(excluído [^)]*\)\s*$/, ''), deletedAt: t.deletedAt, work });
      }
      return { items: out };
    },
  }),

  defineRoute({
    method: 'POST',
    url: '/admin/teams/:id/transfer',
    summary: 'Leva o que está em aberto de um time (inclusive excluído) para outro time ativo; o histórico fica onde está',
    tag: 'Administração',
    ...ADMIN,
    params: IdParams,
    body: z.object({ toTeamId: z.string().uuid() }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const [from] = await tx.select().from(s.teams).where(and(eq(s.teams.id, params.id), eq(s.teams.tenantId, auth.tenantId))).limit(1);
      if (!from) throw notFound('Time não encontrado.');
      const to = await liveTeam(tx, auth.tenantId, body.toTeamId);
      if (to.id === from.id) throw unprocessable('Escolha outro time para receber o que está em aberto.');
      const moved = await transferTeamWork(tx, auth.tenantId, from.id, to.id);
      await audit(tx, req, { action: 'team.transfer', entityType: 'team', entityId: from.id, metadata: { to: to.id, toName: to.name, ...moved } });
      return { moved };
    }),
  }),

  // ------------------------------------------------------------------ segurança
  defineRoute({
    method: 'GET',
    url: '/admin/security',
    summary: 'Matriz de segurança: nível de cada perfil em cada módulo',
    tag: 'Administração',
    ...ADMIN,
    handler: async ({ app, auth }) => {
      const roles = await ensureRoles(app.db, auth.tenantId);
      const rows = await app.db.select().from(s.accessPolicies).where(inArray(s.accessPolicies.roleId, PROFILE_KEYS.map((k) => roles[k]!)));
      const counts = await app.db
        .select({ key: s.roles.key, n: sql<number>`count(*)::int` })
        .from(s.userRoles)
        .innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId))
        .innerJoin(s.users, eq(s.users.id, s.userRoles.userId))
        .where(and(eq(s.roles.tenantId, auth.tenantId), eq(s.users.active, true)))
        .groupBy(s.roles.key);
      return {
        profiles: PROFILE_KEYS.map((k) => ({ key: k, users: counts.find((c) => c.key === k)?.n ?? 0 })),
        modules: MODULES.map((m) => ({ key: m, allowed: allowedLevels(m) })),
        matrix: Object.fromEntries(
          PROFILE_KEYS.map((k) => [k, Object.fromEntries(MODULES.map((m) => [m, (rows.find((r) => r.roleId === roles[k] && r.module === m)?.level ?? 'nenhum') as AccessLevel]))]),
        ),
        defaults: DEFAULT_ACCESS,
      };
    },
  }),

  defineRoute({
    method: 'PUT',
    url: '/admin/security',
    summary: 'Altera o nível de um perfil em um módulo (auditado)',
    tag: 'Administração',
    ...ADMIN,
    body: SecurityUpdate,
    handler: async ({ app, auth, body, req }) => {
      if (!allowedLevels(body.module).includes(body.level)) throw unprocessable('Nível não disponível para este módulo.', [{ path: 'level', message: 'Configurações aceita apenas Sem acesso ou Total' }]);
      if (ADMIN_PROFILES.includes(body.profile) && body.module === 'configuracoes' && body.level !== 'total') {
        throw unprocessable(`${PROFILE_LABELS[body.profile as ProfileKey]} precisa manter acesso total a Configurações, senão ninguém conseguiria administrar a plataforma.`);
      }
      return app.db.transaction(async (tx) => {
        const roles = await ensureRoles(tx, auth.tenantId);
        const roleId = roles[body.profile]!;
        const [cur] = await tx.select().from(s.accessPolicies).where(and(eq(s.accessPolicies.roleId, roleId), eq(s.accessPolicies.module, body.module))).limit(1);
        await tx
          .insert(s.accessPolicies)
          .values({ roleId, module: body.module, level: body.level, updatedBy: auth.userId })
          .onConflictDoUpdate({ target: [s.accessPolicies.roleId, s.accessPolicies.module], set: { level: body.level, updatedAt: new Date(), updatedBy: auth.userId } });
        await audit(tx, req, { action: 'security.update', entityType: 'access_policy', entityId: `${body.profile}:${body.module}`, metadata: { profile: body.profile, module: body.module, from: cur?.level ?? null, to: body.level } });
        return { profile: body.profile as ProfileKey, module: body.module as Module, level: body.level };
      });
    },
  }),

  // ------------------------------------------------------------------ acesso por IP liberado
  defineRoute({
    method: 'GET', url: '/admin/ip-access', summary: 'Acesso por IP liberado: situação, endereços autorizados, seu IP atual e quem pode entrar de qualquer lugar', tag: 'Administração', ...ADMIN,
    handler: async ({ app, auth, req }) => {
      const p = await ipPolicyOf(app.db, auth.tenantId, true);
      const bypass = await app.db.select({ id: s.users.id, name: s.users.name, email: s.users.email }).from(s.users).where(and(eq(s.users.tenantId, auth.tenantId), eq(s.users.ipBypass, true), eq(s.users.active, true)));
      const blocked = await app.db.execute<{ n: number }>(sql`select count(*)::int n from audit_logs where tenant_id = ${auth.tenantId} and action = 'auth.ip_blocked' and created_at > now() - interval '7 days'`);
      return { enabled: p?.enabled ?? false, rules: p?.rules ?? [], myIp: clientIp(req), meBypass: auth.ipBypass, bypassUsers: bypass, blocked7d: blocked.rows[0]?.n ?? 0 };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/ip-access', summary: 'Liga/desliga o acesso por IP e define os endereços autorizados (não deixa você se trancar fora)', tag: 'Administração', ...ADMIN,
    body: z.object({ enabled: z.boolean(), rules: z.array(z.object({ cidr: z.string().trim().min(3).max(60), label: z.string().trim().max(80).default('') })).max(100) }),
    handler: async ({ app, auth, body, req }) => {
      const policy = { enabled: body.enabled, rules: body.rules };
      const e = validateIpPolicy(policy);
      if (e.length) throw unprocessable(e[0]!, e.map((m) => ({ path: 'rules', message: m })));
      const ip = clientIp(req);
      if (body.enabled && !auth.ipBypass && !ipAllowed(ip, policy)) throw unprocessable(`Seu IP atual (${ip ?? 'desconhecido'}) não está na lista: ao ligar, você perderia o acesso. Inclua-o ou marque seu usuário para entrar de qualquer lugar.`);
      const before = await ipPolicyOf(app.db, auth.tenantId, true);
      await app.db.insert(s.tenantIpPolicies).values({ tenantId: auth.tenantId, enabled: body.enabled, rules: body.rules, updatedBy: auth.userId })
        .onConflictDoUpdate({ target: s.tenantIpPolicies.tenantId, set: { enabled: body.enabled, rules: body.rules, updatedBy: auth.userId, updatedAt: new Date() } });
      forgetIpPolicy(auth.tenantId);
      await audit(app.db, req, { action: 'security.ip_access', entityType: 'tenant', entityId: auth.tenantId, metadata: { from: before, to: policy, ip } });
      return { ok: true };
    },
  }),

  // ------------------------------------------------------------------ planos, origens e etapas
  defineRoute({
    method: 'GET',
    url: '/admin/plans',
    summary: 'Catálogo de planos (manual até a integração com o IXC)',
    tag: 'Administração',
    ...ADMIN,
    handler: async ({ app, auth }) => ({ items: await app.db.select().from(s.plans).where(eq(s.plans.tenantId, auth.tenantId)).orderBy(asc(s.plans.priceCents)) }),
  }),
  defineRoute({
    method: 'POST',
    url: '/admin/plans',
    summary: 'Cadastra plano',
    tag: 'Administração',
    ...ADMIN,
    body: PlanUpsert,
    handler: async ({ app, auth, body, req, reply }) => {
      const [p] = await app.db.insert(s.plans).values({ tenantId: auth.tenantId, ...withProductPrice(body) }).returning();
      await audit(app.db, req, { action: 'plan.create', entityType: 'plan', entityId: p!.id, metadata: { name: p!.name, priceCents: p!.priceCents } });
      reply.code(201);
      return p!;
    },
  }),
  defineRoute({
    method: 'PATCH',
    url: '/admin/plans/:id',
    summary: 'Atualiza plano (preço vale para novas oportunidades)',
    tag: 'Administração',
    ...ADMIN,
    params: IdParams,
    body: PlanUpsert.partial(),
    handler: async ({ app, auth, params, body, req }) => {
      const [p] = await app.db.update(s.plans).set({ ...withProductPrice(body), updatedAt: new Date() }).where(and(eq(s.plans.id, params.id), eq(s.plans.tenantId, auth.tenantId))).returning();
      if (!p) throw notFound('Plano não encontrado.');
      await audit(app.db, req, { action: 'plan.update', entityType: 'plan', entityId: p.id, metadata: { name: p.name, priceCents: p.priceCents } });
      return p;
    },
  }),
  defineRoute({
    method: 'GET',
    url: '/admin/sources',
    summary: 'Origens de lead',
    tag: 'Administração',
    ...ADMIN,
    handler: async ({ app, auth }) => ({ items: await app.db.select().from(s.leadSources).where(and(eq(s.leadSources.tenantId, auth.tenantId), isNull(s.leadSources.deletedAt))).orderBy(asc(s.leadSources.name)) }),
  }),
  defineRoute({
    method: 'POST',
    url: '/admin/sources',
    summary: 'Cadastra origem de lead',
    tag: 'Administração',
    ...ADMIN,
    body: SourceUpsert,
    handler: async ({ app, auth, body, req, reply }) => {
      // o mesmo nome de um canal excluído volta a valer (ADR-150): não duplica a origem dos registros antigos
      const [x] = await app.db.insert(s.leadSources).values({ tenantId: auth.tenantId, ...body }).onConflictDoUpdate({ target: [s.leadSources.tenantId, s.leadSources.name], set: { deletedAt: null, active: true } }).returning();
      await audit(app.db, req, { action: 'source.create', entityType: 'source', entityId: x!.id, metadata: { name: x!.name } });
      reply.code(201);
      return x;
    },
  }),
  defineRoute({
    method: 'PATCH',
    url: '/admin/sources/:id',
    summary: 'Renomeia ou ativa/desativa origem',
    tag: 'Administração',
    ...ADMIN,
    params: IdParams,
    body: SourceUpsert.partial(),
    handler: async ({ app, auth, params, body, req }) => {
      const [x] = await app.db.update(s.leadSources).set(body).where(and(eq(s.leadSources.id, params.id), eq(s.leadSources.tenantId, auth.tenantId))).returning();
      if (!x) throw notFound('Origem não encontrada.');
      await audit(app.db, req, { action: 'source.update', entityType: 'source', entityId: x.id, metadata: { name: x.name, active: x.active } });
      return x;
    },
  }),
  defineRoute({
    method: 'DELETE',
    url: '/admin/sources/:id',
    summary: 'Exclui o canal de entrada: some das telas e dos formulários; oportunidades e leads antigos guardam a origem (ADR-150)',
    tag: 'Administração',
    ...ADMIN,
    params: IdParams,
    handler: async ({ app, auth, params, req }) => {
      const [x] = await app.db.update(s.leadSources).set({ deletedAt: new Date(), active: false }).where(and(eq(s.leadSources.id, params.id), eq(s.leadSources.tenantId, auth.tenantId), isNull(s.leadSources.deletedAt))).returning();
      if (!x) throw notFound('Canal não encontrado.');
      await audit(app.db, req, { action: 'source.delete', entityType: 'source', entityId: x.id, metadata: { name: x.name } });
      return { ok: true };
    },
  }),
  // ------------------------------------------------------------------ logs
  defineRoute({
    method: 'GET',
    url: '/admin/logs',
    summary: 'Logs do sistema (trilha de auditoria)',
    tag: 'Administração',
    ...ADMIN,
    query: z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25), group: z.enum(['acesso']).optional(), module: z.enum(BUSINESS_MODULES).optional() }),
    handler: async ({ app, auth, query }) => {
      const where = and(eq(s.auditLogs.tenantId, auth.tenantId), query.group || query.module ? inArray(s.auditLogs.action, ACCESS_EVENTS) : undefined, query.module ? and(eq(s.auditLogs.entityType, 'module'), eq(s.auditLogs.entityId, query.module)) : undefined);
      const rows = await app.db
        .select({ id: s.auditLogs.id, action: s.auditLogs.action, metadata: s.auditLogs.metadata, entityType: s.auditLogs.entityType, entityId: s.auditLogs.entityId, createdAt: s.auditLogs.createdAt, requestId: s.auditLogs.requestId, actorId: s.auditLogs.actorId, actorName: s.users.name })
        .from(s.auditLogs)
        .leftJoin(s.users, eq(s.users.id, s.auditLogs.actorId))
        .where(where)
        .orderBy(desc(s.auditLogs.createdAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize);
      const [{ total } = { total: 0 }] = await app.db.select({ total: sql<number>`count(*)::int` }).from(s.auditLogs).where(where);
      return { items: rows.map((l) => ({ ...l, ...describeAudit(l.action, l.metadata ?? null) })), page: query.page, pageSize: query.pageSize, total };
    },
  }),

  // ------------------------------------------------------------------ personalização
  defineRoute({
    method: 'GET',
    url: '/admin/branding',
    summary: 'Espaços de imagem da Personalização e o que já foi enviado',
    tag: 'Administração',
    ...ADMIN,
    handler: async ({ app, auth }) => {
      const rows = await app.db
        .select({ slot: s.brandAssets.slot, mime: s.brandAssets.mime, sizeBytes: s.brandAssets.sizeBytes, updatedAt: s.brandAssets.updatedAt, sha256: s.brandAssets.sha256, updatedByName: s.users.name })
        .from(s.brandAssets)
        .leftJoin(s.users, eq(s.users.id, s.brandAssets.updatedBy))
        .where(eq(s.brandAssets.tenantId, auth.tenantId));
      return { slots: BRAND_SLOTS.map((slot) => ({ slot, ...(rows.find((r) => r.slot === slot) ?? {}), hasImage: rows.some((r) => r.slot === slot) })) };
    },
  }),
  defineRoute({
    method: 'PUT',
    url: '/admin/branding/:slot',
    summary: 'Envia imagem para um espaço (PNG, JPG ou WebP até 3 MB; SVG não aceito)',
    tag: 'Administração',
    ...ADMIN,
    params: SlotParams,
    // arte de tela cheia (fundo do login) pede mais nitidez: até 3 MB (o base64 ainda cabe nos 4,5 MB da hospedagem)
    body: z.object({ data: z.string().min(16).max(4_200_000) }),
    bodyLimit: 4_400_000,
    handler: async ({ app, auth, params, body, req }) => {
      const img = decodeImage(body.data, 3 * 1024 * 1024);
      await app.db
        .insert(s.brandAssets)
        .values({ tenantId: auth.tenantId, slot: params.slot, mime: img.mime, data: img.data, sizeBytes: img.data.length, sha256: img.sha256, updatedBy: auth.userId })
        .onConflictDoUpdate({ target: [s.brandAssets.tenantId, s.brandAssets.slot], set: { mime: img.mime, data: img.data, sizeBytes: img.data.length, sha256: img.sha256, updatedBy: auth.userId, updatedAt: new Date() } });
      await audit(app.db, req, { action: 'branding.upload', entityType: 'brand_asset', entityId: params.slot, metadata: { slot: params.slot, sizeBytes: img.data.length, mime: img.mime, sha256: img.sha256 } });
      return { slot: params.slot, sha256: img.sha256, sizeBytes: img.data.length };
    },
  }),
  defineRoute({
    method: 'DELETE',
    url: '/admin/branding/:slot',
    summary: 'Remove a imagem e volta ao padrão (espaço vazio)',
    tag: 'Administração',
    ...ADMIN,
    params: SlotParams,
    handler: async ({ app, auth, params, req, reply }) => {
      await app.db.delete(s.brandAssets).where(and(eq(s.brandAssets.tenantId, auth.tenantId), eq(s.brandAssets.slot, params.slot)));
      await audit(app.db, req, { action: 'branding.delete', entityType: 'brand_asset', entityId: params.slot, metadata: { slot: params.slot } });
      return reply.code(204).send();
    },
  }),

  // ------------------------------------------------------------------ meu perfil (qualquer usuário)
  defineRoute({
    method: 'PATCH',
    url: '/me/profile',
    summary: 'Atualiza nome e cargo do próprio usuário',
    tag: 'Perfil',
    anyAuthenticated: true,
    body: z.object({ name: z.string().trim().min(2).max(120), jobTitle: z.string().trim().max(80).optional().nullable() }),
    handler: async ({ app, auth, body, req }) => {
      await app.db.update(s.users).set({ name: body.name, jobTitle: body.jobTitle ?? null, updatedAt: new Date() }).where(eq(s.users.id, auth.userId));
      await audit(app.db, req, { action: 'profile.update', entityType: 'user', entityId: auth.userId });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST',
    url: '/me/password',
    summary: 'Troca a própria senha (encerra as outras sessões)',
    tag: 'Perfil',
    anyAuthenticated: true,
    body: PasswordChange,
    rateLimit: (c) => ({ max: c.loginRateLimitPerMinute, timeWindow: '1 minute' }),
    handler: async ({ app, auth, body, req }) => {
      const u = await userRow(app.db, auth, auth.userId);
      if (!(await verifyPassword(body.current, u.passwordHash))) throw unprocessable('Senha atual incorreta.', [{ path: 'current', message: 'Senha atual incorreta' }]);
      await app.db.update(s.users).set({ passwordHash: await hashPassword(body.next), updatedAt: new Date() }).where(eq(s.users.id, auth.userId));
      await app.db.update(s.sessions).set({ revokedAt: new Date() }).where(and(eq(s.sessions.userId, auth.userId), ne(s.sessions.id, auth.sessionId)));
      await audit(app.db, req, { action: 'profile.password', entityType: 'user', entityId: auth.userId });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'PUT',
    url: '/me/avatar',
    summary: 'Envia a própria foto',
    tag: 'Perfil',
    anyAuthenticated: true,
    body: ImageUpload,
    bodyLimit: 3_200_000,
    handler: async ({ app, auth, body }) => {
      const img = decodeImage(body.data);
      await app.db.insert(s.userAvatars).values({ userId: auth.userId, mime: img.mime, data: img.data }).onConflictDoUpdate({ target: s.userAvatars.userId, set: { mime: img.mime, data: img.data, updatedAt: new Date() } });
      return { ok: true };
    },
  }),

  // ------------------------------------------------------------------ servir imagens
  defineRoute({
    method: 'GET',
    url: '/brand/:slot',
    summary: 'Imagem de um espaço da Personalização da empresa da sessão',
    tag: 'Personalização',
    anyAuthenticated: true,
    params: SlotParams,
    handler: async ({ app, auth, params, reply }) => {
      const [a] = await app.db.select().from(s.brandAssets).where(and(eq(s.brandAssets.tenantId, auth.tenantId), eq(s.brandAssets.slot, params.slot))).limit(1);
      if (!a) throw notFound('Imagem não enviada.');
      return reply
        .header('content-type', a.mime)
        .header('cache-control', 'private, max-age=300')
        .header('etag', `"${a.sha256}"`)
        .header('content-security-policy', "default-src 'none'")
        .send(a.data);
    },
  }),
  defineRoute({
    method: 'GET',
    url: '/public/brand/:slot',
    summary: 'Imagem pública da empresa principal (logo e arte da tela de login)',
    tag: 'Personalização',
    public: true,
    params: SlotParams,
    handler: async ({ app, params, reply, req }) => {
      const slug = process.env.PRIMARY_TENANT_SLUG ?? 'yepnet';
      const [a] = await app.db
        .select({ mime: s.brandAssets.mime, data: s.brandAssets.data, sha256: s.brandAssets.sha256 })
        .from(s.brandAssets)
        .innerJoin(s.tenants, eq(s.tenants.id, s.brandAssets.tenantId))
        // a empresa principal; se o identificador dela for outro, a mais antiga que tiver a imagem
        .where(eq(s.brandAssets.slot, params.slot))
        .orderBy(sql`(${s.tenants.slug} = ${slug}) desc`, asc(s.tenants.createdAt))
        .limit(1);
      if (!a) throw notFound('Imagem não enviada.');
      if (req.headers['if-none-match'] === `"${a.sha256}"`) return reply.code(304).header('etag', `"${a.sha256}"`).header('cache-control', 'public, no-cache').send();
      return reply
        .header('content-type', a.mime)
        // sempre confere com o servidor (troca e remoção valem na hora); sem mudança, volta 304 sem a imagem
        .header('cache-control', 'public, no-cache')
        .header('etag', `"${a.sha256}"`)
        .header('content-security-policy', "default-src 'none'")
        .send(a.data);
    },
  }),
  defineRoute({
    method: 'GET',
    url: '/users/:id/avatar',
    summary: 'Foto de um usuário da mesma empresa',
    tag: 'Perfil',
    anyAuthenticated: true,
    params: IdParams,
    handler: async ({ app, auth, params, reply }) => {
      const [a] = await app.db
        .select({ mime: s.userAvatars.mime, data: s.userAvatars.data })
        .from(s.userAvatars)
        .innerJoin(s.users, eq(s.users.id, s.userAvatars.userId))
        .where(and(eq(s.userAvatars.userId, params.id), eq(s.users.tenantId, auth.tenantId)))
        .limit(1);
      if (!a) throw notFound('Sem foto.');
      return reply.header('content-type', a.mime).header('cache-control', 'private, max-age=300').header('content-security-policy', "default-src 'none'").send(a.data);
    },
  }),
];

