/**
 * Quadro de Tarefas dos departamentos (27/11/2026) — Etapas 2 a 4 da especificação.
 *
 * O quadro é uma VISÃO sobre as tarefas que já existem (tabela activities): CRM, Contratos, Sucesso do Cliente,
 * Projetos e avulsas. Nada é copiado: abrir, mover e concluir usam a mesma tarefa (o drawer e o PATCH /tasks/:id).
 * O departamento da tarefa é o escolhido nela ou o da equipe do responsável. No Marketing, os cartões do quadro
 * próprio aparecem espelhados (só leitura aqui; editar é no quadro do Marketing).
 */
import { and, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import {
  BOARD_ACCESS, BOARD_FEATURE, BOARD_KEYS, BOARD_LABELS, CAPACITY_CATEGORIES, DEFAULT_CAPACITY_POLICY, boardColumn, boardOfTask, taskCategory, taskOrigin, weekStart, addDaysIso, periodStart, DEFAULT_SPRINT_ANCHOR, MKT_SPRINT_DAYS, atLeast, FRONT_KIND_LABELS, FRONT_LABELS, frontClusters, taskFront,
  type BoardKey, type CapacityCategory, type SprintLength, type Front,
} from '@isp/domain';
import { assertModuleOpen, defineRoute } from '../http/route';
import { forbidden, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { level } from '../services/scope';
import { usersWithModule, usersWithModuleLevel } from '../services/moduleAccess';
import { audit } from '../services/audit';
import { searchBoardTasks } from '../services/dependencies';
import { activityScope, loadTask, taskEvent } from '../services/tasks';
import { notifyTask } from '../services/contractNotify';

const Board = z.object({ board: z.enum(BOARD_KEYS) });
const GESTAO = ['diretoria', 'gerencia', 'administrador'];

/** Configuração dos quadros (equipes, limite em execução); sem registro, o padrão. */
export async function boardsConfig(db: DbOrTx, tenantId: string) {
  const rows = await db.select().from(s.taskBoards).where(eq(s.taskBoards.tenantId, tenantId));
  return BOARD_KEYS.map((key) => {
    const r = rows.find((x) => x.key === key);
    return { key, label: BOARD_LABELS[key], teamIds: r?.teamIds ?? [], memberIds: (r?.memberIds ?? null) as string[] | null, wipLimit: r?.wipLimit ?? 3, wipCountsWaiting: r?.wipCountsWaiting ?? false, sprintDays: (r?.sprintDays ?? (key === 'marketing' ? MKT_SPRINT_DAYS : 7)) as SprintLength, sprintAnchor: r?.sprintAnchor ?? DEFAULT_SPRINT_ANCHOR };
  });
}

/** Quem configura um quadro: administrador, diretoria e gerência da empresa, ou a gestão do próprio quadro (não depende do submenu estar ligado). */
export async function canConfigureBoard(db: DbOrTx, auth: AuthContext, teamIds: string[], board?: BoardKey) {
  // Marketing: só quem tem acesso ao módulo, seja qual for o cargo
  if (board === 'marketing') return boardOpen(auth, 'marketing') && (marketingRole(auth) === 'gestao' || auth.profiles.some((p) => GESTAO.includes(p)));
  if (auth.profiles.some((p) => GESTAO.includes(p))) return true;
  return (await boardRole(db, auth, teamIds)) === 'gestao';
}
const boardOpen = (auth: AuthContext, key: BoardKey) => { try { assertBoardOpen(auth, key); return true; } catch { return false; } };
/**
 * Período da Sprint que contém a data: se já existe Sprint (não cancelada) cobrindo o dia, vale a dela
 * (com a duração gravada); senão, o período pela configuração atual do quadro (7, 15 ou 30 dias).
 */
export async function periodFor(db: DbOrTx, tenantId: string, cfg: { key: BoardKey; sprintDays: number; sprintAnchor: string }, date: string) {
  const [sp] = await db.select({ start: s.workSprints.weekStart, days: s.workSprints.periodDays }).from(s.workSprints)
    .where(and(eq(s.workSprints.tenantId, tenantId), eq(s.workSprints.boardKey, cfg.key), sql`${s.workSprints.status} <> 'cancelada'`,
      sql`${s.workSprints.weekStart} <= ${date}::date`, sql`${s.workSprints.weekStart} + (${s.workSprints.periodDays} - 1) >= ${date}::date`))
    .orderBy(desc(s.workSprints.weekStart)).limit(1);
  const start = sp ? sp.start : periodStart(date, cfg.sprintDays, cfg.sprintAnchor);
  const days = sp ? sp.days : cfg.sprintDays;
  return { start, days, end: addDaysIso(start, days - 1) };
}

/** Diretriz 70/20/10 vigente do quadro (a última versão) ou o padrão. */
export async function capacityPolicy(db: DbOrTx, tenantId: string, board: BoardKey) {
  const [p] = await db.select().from(s.capacityPolicies).where(and(eq(s.capacityPolicies.tenantId, tenantId), eq(s.capacityPolicies.boardKey, board))).orderBy(desc(s.capacityPolicies.version)).limit(1);
  return p ? { version: p.version, comercial: p.commercialBp, interno: p.internalBp, hipotese: p.hypothesisBp, reason: p.reason, createdAt: p.createdAt } : { version: 0, ...DEFAULT_CAPACITY_POLICY, reason: 'Padrão 70/20/10', createdAt: null };
}

/**
 * Papel da pessoa no quadro, pela hierarquia das equipes do quadro (cada time faz a gestão só do seu):
 * gestão = gerente ou diretor de uma equipe do quadro; liderança = líder de uma equipe do quadro; senão colaborador.
 * Quem gere os dois times (a mesma gestão) faz nos dois. Perfil de administrador só configura o quadro.
 */
export async function boardRole(db: DbOrTx, auth: AuthContext, teamIds: string[], board?: BoardKey): Promise<'gestao' | 'lideranca' | 'colaborador'> {
  // Marketing: o papel vem do acesso ao módulo (nível em Campanhas), não do cargo nem das equipes
  if (board === 'marketing') return marketingRole(auth);
  return teamRole(db, auth, teamIds);
}
export function marketingRole(auth: AuthContext): 'gestao' | 'lideranca' | 'colaborador' {
  try { assertBoardOpen(auth, 'marketing'); } catch { return 'colaborador'; }
  const lv = level(auth, 'campanhas');
  return lv === 'total' ? 'gestao' : atLeast(lv, 'equipe') ? 'lideranca' : 'colaborador';
}
/** Pessoas do quadro: no Marketing, quem está liberado no módulo; nos departamentos, quem é das equipes configuradas. */
export async function boardMembers(db: DbOrTx, tenantId: string, cfg: { key: BoardKey; teamIds: string[]; memberIds?: string[] | null }, byUser: Map<string, string[]>) {
  // pessoas escolhidas na configuração, sempre entre quem está liberado no módulo do quadro (perdeu a liberação, sai)
  if (cfg.memberIds) { const ok = await boardCandidates(db, tenantId, cfg.key); return cfg.memberIds.filter((u) => ok.has(u)); }
  if (cfg.key === 'marketing') return [...(await boardCandidates(db, tenantId, 'marketing'))];
  return [...byUser.entries()].filter(([, ts]) => ts.some((t) => cfg.teamIds.includes(t))).map(([u]) => u);
}
/** Quem pode entrar no quadro: usuários ativos liberados no módulo do quadro (mesma decisão do login). */
export const boardCandidates = (db: DbOrTx, tenantId: string, key: BoardKey) => usersWithModule(db, tenantId, BOARD_ACCESS[key].module, BOARD_ACCESS[key].technical);
async function teamRole(db: DbOrTx, auth: AuthContext, teamIds: string[]): Promise<'gestao' | 'lideranca' | 'colaborador'> {
  if (!teamIds.length) return 'colaborador';
  const [mgr] = await db.select({ n: sql<number>`count(*)::int` }).from(s.teams).where(and(inArray(s.teams.id, teamIds), isNull(s.teams.deletedAt), sql`(${auth.userId}::uuid = any(${s.teams.managerIds}) or ${auth.userId}::uuid = any(${s.teams.directorIds}))`));
  if ((mgr?.n ?? 0) > 0) return 'gestao';
  const [lead] = await db.select({ n: sql<number>`count(*)::int` }).from(s.teamMemberships).where(and(inArray(s.teamMemberships.teamId, teamIds), eq(s.teamMemberships.userId, auth.userId), eq(s.teamMemberships.isLead, true)));
  return (lead?.n ?? 0) > 0 ? 'lideranca' : 'colaborador';
}

/** Quadro em que a tarefa está agora (o escolhido nela ou o da equipe do responsável). */
export async function currentBoardOf(db: DbOrTx, tenantId: string, t: { boardKey: string | null; ownerId: string }) {
  const boards = await boardsConfig(db, tenantId);
  const byUser = await teamsByUser(db, tenantId);
  return { board: boardOfTask({ boardKey: t.boardKey, ownerId: t.ownerId, ownerTeamIds: byUser.get(t.ownerId) ?? [] }, boards), boards };
}

/**
 * Gestão da tarefa (responsável, prazo, planejamento): só a liderança ou a gestão do quadro em que ela está.
 * Quem enviou de outro time acompanha, mas não gere — a não ser que seja da mesma gestão.
 */
export async function assertBoardManagement(db: DbOrTx, auth: AuthContext, t: { boardKey: string | null; ownerId: string; originBoard: string | null }) {
  if (!t.originBoard) return; // tarefa do próprio time: valem as regras de sempre da tarefa
  const { board, boards } = await currentBoardOf(db, auth.tenantId, t);
  if (!board || board === t.originBoard) return;
  const role = await boardRole(db, auth, boards.find((b) => b.key === board)!.teamIds, board);
  if (role === 'colaborador') throw forbidden(`Esta tarefa foi enviada para ${BOARD_LABELS[board]}: quem planeja, distribui e muda o prazo é a liderança desse time.`);
}

/** Escopo das tarefas no quadro: liderança/gestão do quadro, todas do departamento (o filtro por equipe vem junto); demais, o perfil. */
export function boardScope(auth: AuthContext, role: 'gestao' | 'lideranca' | 'colaborador') {
  return role === 'colaborador' ? activityScope(auth) : and(eq(s.activities.tenantId, auth.tenantId), isNull(s.activities.deletedAt))!;
}

/**
 * Abre a tarefa pelo perfil; se o perfil não alcança, mas a pessoa é liderança ou gestão do quadro em que a tarefa está,
 * abre para acompanhar e planejar (o planejamento confere a alçada de novo).
 */
export async function loadBoardTask(db: DbOrTx, auth: AuthContext, id: string) {
  try {
    return await loadTask(db, auth, id);
  } catch (e) {
    const [t] = await db.select().from(s.activities).where(and(eq(s.activities.id, id), eq(s.activities.tenantId, auth.tenantId), isNull(s.activities.deletedAt))).limit(1);
    if (!t) throw e;
    const { board, boards } = await currentBoardOf(db, auth.tenantId, t);
    if (!board) throw e;
    try { assertBoardOpen(auth, board); } catch { throw e; }
    if ((await boardRole(db, auth, boards.find((b) => b.key === board)!.teamIds, board)) === 'colaborador') throw e;
    return { t, can: { edit: false, assign: false, approve: false, comment: true } };
  }
}

export function assertBoardOpen(auth: AuthContext, board: BoardKey) {
  assertModuleOpen(auth, board === 'marketing' ? 'campanhas' : 'atividades', BOARD_FEATURE[board]);
  if (level(auth, 'atividades') === 'nenhum') throw forbidden('Seu perfil não tem acesso a tarefas.');
}

/** Equipes de cada pessoa (para achar o quadro da tarefa pelo responsável). */
export async function teamsByUser(db: DbOrTx, tenantId: string) {
  const rows = await db.select({ userId: s.teamMemberships.userId, teamId: s.teamMemberships.teamId }).from(s.teamMemberships).innerJoin(s.teams, eq(s.teams.id, s.teamMemberships.teamId)).where(and(eq(s.teams.tenantId, tenantId), isNull(s.teams.deletedAt)));
  const m = new Map<string, string[]>();
  for (const r of rows) m.set(r.userId, [...(m.get(r.userId) ?? []), r.teamId]);
  return m;
}

/** Contas gerenciadas pelo Sucesso do Cliente (com CSM na carteira). */
export async function managedAccounts(db: DbOrTx, tenantId: string) {
  const rows = await db.select({ id: s.csAccounts.contactId }).from(s.csAccounts).where(and(eq(s.csAccounts.tenantId, tenantId), isNotNull(s.csAccounts.csmId)));
  return new Set(rows.map((r) => r.id));
}
export const frontOfRow = (board: BoardKey, r: { a: typeof s.activities.$inferSelect; ownerName: string | null; oppCode?: number | null; oppTitle?: string | null; contractCode?: number | null; contactName: string | null }, managed: ReadonlySet<string>) =>
  taskFront(board, { ...r.a, ownerName: r.ownerName, oppLabel: r.oppCode ? `OP-${r.oppCode}` : null, contractLabel: r.contractCode ? `CT-${r.contractCode}` : null, contactName: r.contactName ?? (r.a.opportunityId ? r.oppTitle ?? null : null) }, managed);
export const ymd = (d: Date, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

export const workBoardRoutes = [
  defineRoute({
    method: 'GET', url: '/quadros', summary: 'Quadros de Tarefas que a pessoa vê (ligados na empresa e com acesso), com as equipes de cada um', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    handler: async ({ app, auth }) => {
      const all = await boardsConfig(app.db, auth.tenantId);
      const open = all.filter((b) => { try { assertBoardOpen(auth, b.key); return true; } catch { return false; } });
      return { items: await Promise.all(open.map(async (b) => ({ ...b, role: await boardRole(app.db, auth, b.teamIds, b.key) }))) };
    },
  }),

  defineRoute({
    method: 'GET', url: '/quadros/configuracao', summary: 'Os quatro quadros (Comercial, Sucesso do Cliente, Produto e Marketing) para configurar, com o submenu ligado ou não', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    handler: async ({ app, auth }) => {
      const all = await boardsConfig(app.db, auth.tenantId);
      const items = await Promise.all(all.map(async (b) => ({ ...b, role: await boardRole(app.db, auth, b.teamIds, b.key), open: boardOpen(auth, b.key), canConfigure: await canConfigureBoard(app.db, auth, b.teamIds, b.key) })));
      // pessoas de cada quadro: escolhidas entre as liberadas no módulo do quadro
      const visible = items.filter((b) => b.open || b.canConfigure);
      const byUser = await teamsByUser(app.db, auth.tenantId);
      const names = new Map((await app.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(and(eq(s.users.tenantId, auth.tenantId), eq(s.users.active, true)))).map((u) => [u.id, u.name]));
      const sort = (ids: Iterable<string>) => [...ids].filter((u) => names.has(u)).map((id) => ({ id, name: names.get(id)! })).sort((x, y) => x.name.localeCompare(y.name, 'pt-BR'));
      const out = await Promise.all(visible.map(async (b) => ({ ...b, candidates: sort(await boardCandidates(app.db, auth.tenantId, b.key)), members: sort(await boardMembers(app.db, auth.tenantId, b, byUser)), membersAuto: !b.memberIds })));
      return { items: out };
    },
  }),

  defineRoute({
    method: 'GET', url: '/quadros/:board', summary: 'Quadro do departamento: tarefas de todos os módulos (sem cópia), visões, filtros e indicadores', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: Board,
    query: z.object({
      view: z.enum(['todas', 'semana', 'nao_planejadas', 'minhas', 'enviadas']).default('todas'),
      week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      q: z.string().trim().max(100).optional(), ownerId: z.string().uuid().optional(),
      origin: z.string().max(40).optional(), category: z.enum([...CAPACITY_CATEGORIES, 'sem']).optional(), priority: z.enum(['baixa', 'media', 'alta']).optional(),
      blocked: z.coerce.boolean().optional(), includeDone: z.coerce.boolean().optional(),
    }),
    handler: async ({ app, auth, params, query }) => {
      const board = params.board as BoardKey;
      assertBoardOpen(auth, board);
      const boards = await boardsConfig(app.db, auth.tenantId);
      const cfg = boards.find((b) => b.key === board)!;
      const role = await boardRole(app.db, auth, cfg.teamIds, board);
      const byUser = await teamsByUser(app.db, auth.tenantId);
      const members = await boardMembers(app.db, auth.tenantId, cfg, byUser);
      const today = ymd(new Date(), auth.timezone);
      const period = await periodFor(app.db, auth.tenantId, cfg, query.week ?? today);
      const week = period.start;
      const owner = alias(s.users, 'owner');
      // liderança e gestão do quadro veem todas as tarefas do departamento (a especificação: tudo sob a sua responsabilidade),
      // mesmo que o perfil geral só alcance as próprias; colaborador vê o que o perfil dele já permite
      const w: SQL[] = [boardScope(auth, role), isNull(s.activities.parentId), sql`${s.activities.status} <> 'cancelada'`,
        or(eq(s.activities.boardKey, board), and(isNull(s.activities.boardKey), members.length ? inArray(s.activities.ownerId, members) : sql`false`))!];
      // concluídas: só com o filtro, ou as concluídas da semana escolhida (para o progresso)
      if (!query.includeDone) w.push(or(isNull(s.activities.completedAt), sql`${s.activities.completedAt} >= ${week}::date`)!);
      const rows = await app.db.select({
        a: s.activities, ownerName: owner.name, oppCode: s.opportunities.code, oppTitle: s.opportunities.title, oppValue: s.opportunities.valueCents, oppStage: s.opportunities.stage,
        contactName: s.contacts.name, contractCode: s.contracts.code, projectName: s.projects.name,
        // dependências: predecessoras em aberto e se alguma está atrasada ou vence depois desta (sem folga)
        depOpen: sql<number>`(select count(*)::int from activity_dependencies d join activities p on p.id = d.depends_on_id where d.activity_id = ${s.activities.id} and p.deleted_at is null and p.status not in ('concluida','cancelada'))`,
        depRisk: sql<boolean>`exists (select 1 from activity_dependencies d join activities p on p.id = d.depends_on_id where d.activity_id = ${s.activities.id} and p.deleted_at is null and p.status not in ('concluida','cancelada') and (p.due_at < now() or (${s.activities.dueAt} is not null and p.due_at >= ${s.activities.dueAt})))`,
      }).from(s.activities)
        .leftJoin(owner, eq(owner.id, s.activities.ownerId))
        .leftJoin(s.opportunities, eq(s.opportunities.id, s.activities.opportunityId))
        .leftJoin(s.contacts, eq(s.contacts.id, s.activities.contactId))
        .leftJoin(s.contracts, eq(s.contracts.id, s.activities.contractId))
        .leftJoin(s.projects, eq(s.projects.id, s.activities.projectId))
        .where(and(...w)).orderBy(sql`${s.activities.planOrder} asc nulls last`, sql`${s.activities.dueAt} asc nulls last`).limit(1500);
      const now = Date.now();
      const managed = board === 'sucesso_cliente' ? await managedAccounts(app.db, auth.tenantId) : new Set<string>();
      let items = rows
        .filter((r) => boardOfTask({ boardKey: r.a.boardKey, ownerId: r.a.ownerId, ownerTeamIds: byUser.get(r.a.ownerId) ?? [] }, boards) === board)
        .map((r) => {
          const a = r.a;
          const planned = a.plannedWeek === week;
          const front = frontOfRow(board, r, managed);
          const category = taskCategory({ ...a, front: !!front });
          const dueDay = a.dueAt ? ymd(a.dueAt, auth.timezone) : null;
          const done = a.status === 'concluida';
          return {
            id: a.id, ref: `T-${a.id.slice(0, 6).toUpperCase()}`, title: a.title, type: a.type, status: a.status, column: boardColumn({ status: a.status, planned }), rowVersion: a.rowVersion,
            ownerId: a.ownerId, ownerName: r.ownerName, priority: a.priority, dueAt: a.dueAt, dueDay, agreedDueAt: a.agreedDueAt,
            category, categoryAuto: !a.capacityCategory && !!category, estimateMinutes: a.estimateMinutes, remainingMinutes: a.remainingMinutes,
            origin: taskOrigin(a), commercial: !!a.opportunityId, plannedWeek: a.plannedWeek, planned, planOrder: a.planOrder,
            blocked: a.status === 'aguardando', waitingOn: a.waitingOn, protectedCommitment: a.protectedCommitment, observer: a.participants.includes(auth.userId), observers: a.participants.length, depOpen: r.depOpen, depRisk: r.depRisk,
            overdue: !done && !!a.dueAt && a.dueAt.getTime() < now, dueToday: !done && dueDay === today,
            link: a.opportunityId ? { kind: 'oportunidade', label: `OP-${r.oppCode} · ${r.contactName ?? r.oppTitle ?? ''}`, to: `/opportunities/${a.opportunityId}`, valueCents: r.oppValue, stage: r.oppStage }
              : a.contractId ? { kind: 'contrato', label: `Contrato ${r.contractCode ?? ''}`, to: `/contracts/${a.contractId}` }
              : a.projectId ? { kind: 'projeto', label: r.projectName ?? 'Projeto', to: `/projetos/${a.projectId}` }
              : a.contactId ? { kind: 'conta', label: r.contactName ?? 'Conta', to: `/customers/${a.contactId}` } : null,
            readOnly: false, completedAt: a.completedAt, createdAt: a.createdAt, front: front as Front | null,
          };
        });
      // enviadas para outros times: acompanha a execução (só leitura) — quem é do quadro de origem
      let sent: typeof items = [];
      if (query.view === 'enviadas') {
        const isMember = members.includes(auth.userId) || role !== 'colaborador';
        const srows = !isMember ? [] : await app.db.select({ a: s.activities, ownerName: owner.name }).from(s.activities).leftJoin(owner, eq(owner.id, s.activities.ownerId))
          .where(and(eq(s.activities.tenantId, auth.tenantId), isNull(s.activities.deletedAt), eq(s.activities.originBoard, board), sql`${s.activities.boardKey} is distinct from ${board}`, sql`${s.activities.status} <> 'cancelada'`))
          .orderBy(desc(s.activities.sentAt)).limit(300);
        sent = srows.map(({ a, ownerName }) => {
          const done = a.status === 'concluida';
          const dueDay = a.dueAt ? ymd(a.dueAt, auth.timezone) : null;
          return {
            id: a.id, ref: `T-${a.id.slice(0, 6).toUpperCase()}`, title: a.title, type: a.type, status: a.status, column: boardColumn({ status: a.status, planned: !!a.plannedWeek }), rowVersion: a.rowVersion,
            ownerId: a.ownerId, ownerName, priority: a.priority, dueAt: a.dueAt, dueDay, agreedDueAt: a.agreedDueAt, category: taskCategory(a), categoryAuto: false, estimateMinutes: a.estimateMinutes, remainingMinutes: a.remainingMinutes,
            origin: taskOrigin(a), commercial: !!a.opportunityId, plannedWeek: a.plannedWeek, planned: !!a.plannedWeek, planOrder: a.planOrder, blocked: a.status === 'aguardando', waitingOn: a.waitingOn,
            protectedCommitment: a.protectedCommitment, observer: true, observers: a.participants.length, depOpen: 0, depRisk: false, overdue: !done && !!a.dueAt && a.dueAt.getTime() < now, dueToday: !done && dueDay === today,
            link: { kind: 'enviada', label: `Com ${BOARD_LABELS[a.boardKey as BoardKey] ?? 'outro time'}`, to: '', valueCents: null, stage: null }, readOnly: true, completedAt: a.completedAt, createdAt: a.createdAt, front: null as Front | null,
          };
        });
      }
      const all = items;
      // visões e filtros
      if (query.view === 'semana') items = items.filter((i) => i.planned);
      if (query.view === 'nao_planejadas') items = items.filter((i) => !i.planned && i.status !== 'concluida');
      if (query.view === 'minhas') items = items.filter((i) => i.ownerId === auth.userId || i.observer);
      if (query.view === 'enviadas') items = sent;
      if (query.ownerId) items = items.filter((i) => i.ownerId === query.ownerId);
      if (query.origin) items = items.filter((i) => i.origin === query.origin);
      if (query.category) items = items.filter((i) => (query.category === 'sem' ? !i.category : i.category === query.category));
      if (query.priority) items = items.filter((i) => i.priority === query.priority);
      if (query.blocked) items = items.filter((i) => i.blocked);
      if (query.q) { const t = query.q.toLowerCase(); items = items.filter((i) => i.title.toLowerCase().includes(t) || i.ref.toLowerCase().includes(t) || (i.link?.label ?? '').toLowerCase().includes(t)); }
      // indicadores (sobre o quadro todo, não sobre o filtro): esforço estimado, nunca horas trabalhadas
      const open = all.filter((i) => i.status !== 'concluida');
      const plannedAll = all.filter((i) => i.planned);
      const minutes = (l: typeof all) => l.reduce((t, i) => t + (i.estimateMinutes ?? 0), 0);
      const dist = (l: typeof all) => Object.fromEntries(CAPACITY_CATEGORIES.map((c) => [c, minutes(l.filter((i) => i.category === c))])) as Record<CapacityCategory, number>;
      // mesmo critério do Quadro do Marketing: vence em até 2 dias
      const soon = new Date(now + 2 * 86_400_000);
      const kpis = {
        overdue: open.filter((i) => i.overdue).length,
        dueToday: open.filter((i) => i.dueToday).length,
        dueSoon: open.filter((i) => !i.overdue && !i.dueToday && i.dueAt && i.dueAt.getTime() <= soon.getTime()).length,
        blocked: open.filter((i) => i.blocked).length,
        uncategorized: open.filter((i) => !i.category && !i.readOnly).length,
        withoutEstimate: open.filter((i) => !i.estimateMinutes && !i.readOnly).length,
        commercialUnplanned: open.filter((i) => i.commercial && !i.planned).length,
        inExecution: [...open.filter((i) => i.status === 'em_andamento' && !i.readOnly).reduce((m, i) => m.set(i.ownerName ?? '—', (m.get(i.ownerName ?? '—') ?? 0) + 1), new Map<string, number>())].map(([name, n]) => ({ name, n })),
        week: { plannedMinutes: minutes(plannedAll), doneMinutes: minutes(plannedAll.filter((i) => i.status === 'concluida')), plannedCount: plannedAll.length, doneCount: plannedAll.filter((i) => i.status === 'concluida').length, distribution: dist(plannedAll) },
        openDistribution: dist(open),
      };
      // frente principal (70%) agrupada em cartões no topo do quadro: tarefas da Sprint + as que chegaram depois de aberta (fura-fila)
      const [sp] = await app.db.select({ status: s.workSprints.status, openedAt: s.workSprints.openedAt }).from(s.workSprints)
        .where(and(eq(s.workSprints.tenantId, auth.tenantId), eq(s.workSprints.boardKey, board), eq(s.workSprints.weekStart, week), sql`${s.workSprints.status} <> 'cancelada'`)).limit(1);
      const effort = (i: (typeof all)[number]) => i.remainingMinutes ?? i.estimateMinutes ?? 0;
      const policy = await capacityPolicy(app.db, auth.tenantId, board);
      const fc = frontClusters(plannedAll.map((i) => ({ front: i.front, category: i.category, minutes: effort(i), ownerId: i.ownerId, done: i.status === 'concluida' })), 0);
      const late = sp?.openedAt ? open.filter((i) => i.front && !i.planned && i.createdAt && i.createdAt > sp.openedAt! && i.dueDay && i.dueDay >= period.start && i.dueDay <= period.end) : [];
      const fronts = {
        label: FRONT_LABELS[board], status: sp?.status ?? null,
        clusters: fc.clusters.map((c) => ({ ...c, kindLabel: FRONT_KIND_LABELS[c.kind], taskIds: plannedAll.filter((i) => i.front?.key === c.key).map((i) => i.id), late: late.filter((i) => i.front!.key === c.key).map((i) => ({ id: i.id, title: i.title })) })),
        lateOnly: [...new Map(late.filter((i) => !fc.clusters.some((c) => c.key === i.front!.key)).map((i) => [i.front!.key, i.front!])).values()].map((f) => ({ ...f, kindLabel: FRONT_KIND_LABELS[f.kind], late: late.filter((i) => i.front!.key === f.key).map((i) => ({ id: i.id, title: i.title })) })),
        frontMinutes: fc.frontMinutes,
      };
      const owners = [...new Map(all.map((i) => [i.ownerId, i.ownerName ?? ''])).entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      return { board: { ...cfg, role, memberCount: members.length }, week, period, today, policy, kpis, fronts, owners, items, total: all.length };
    },
  }),

  defineRoute({
    method: 'GET', url: '/quadros/dependencias/busca', summary: 'Busca tarefas abertas dos quadros ligados (inclusive de outros departamentos) para usar como predecessora', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    query: z.object({ q: z.string().trim().min(2).max(100) }),
    handler: async ({ app, auth, query }) => {
      const open = BOARD_KEYS.filter((b) => b !== 'marketing').filter((b) => { try { assertBoardOpen(auth, b); return true; } catch { return false; } });
      return { items: await searchBoardTasks(app.db, auth, query.q, open) };
    },
  }),

  defineRoute({
    method: 'PUT', url: '/quadros/:board/config', summary: 'Equipes do departamento e limite de tarefas em execução (gestão)', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: Board,
    body: z.object({ teamIds: z.array(z.string().uuid()).max(30), wipLimit: z.number().int().min(1).max(20), wipCountsWaiting: z.boolean(), sprintDays: z.union([z.literal(7), z.literal(15), z.literal(30)]).optional(),
      /** pessoas do quadro (entre as liberadas no módulo); null = automático; ausente = mantém */
      memberIds: z.array(z.string().uuid()).max(200).nullable().optional() }),
    handler: async ({ app, auth, params, body, req }) => {
      const board = params.board as BoardKey;
      const cfgNow = (await boardsConfig(app.db, auth.tenantId)).find((b) => b.key === board)!;
      if (!(await canConfigureBoard(app.db, auth, cfgNow.teamIds, board))) throw forbidden(board === 'marketing' ? 'O quadro do Marketing é configurado por quem tem acesso ao módulo com gestão total.' : 'Quem configura o quadro é a gestão do departamento, a diretoria, a gerência ou o administrador.');
      if (body.teamIds.length) {
        const ok = await app.db.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.tenantId, auth.tenantId), isNull(s.teams.deletedAt), inArray(s.teams.id, body.teamIds)));
        if (ok.length !== new Set(body.teamIds).size) throw unprocessable('Equipe não encontrada.');
      }
      const before = (await boardsConfig(app.db, auth.tenantId)).find((b) => b.key === board)!;
      let memberIds = before.memberIds;
      if (body.memberIds !== undefined) {
        if (body.memberIds) {
          const ok = await boardCandidates(app.db, auth.tenantId, board);
          const out = [...new Set(body.memberIds)].filter((u) => !ok.has(u));
          if (out.length) throw unprocessable(`Só entra no quadro quem está liberado no módulo de ${BOARD_LABELS[board]} (Configurações → Módulos e liberação).`, [{ path: 'memberIds', message: 'Pessoa sem liberação no módulo' }]);
          memberIds = [...new Set(body.memberIds)];
        } else memberIds = null;
      }
      // mudar a duração da Sprint: só sem Sprint em planejamento ou em andamento; os períodos novos começam nesta semana (ou na próxima, se esta já teve Sprint)
      let sprint = { sprintDays: before.sprintDays, sprintAnchor: before.sprintAnchor };
      if (body.sprintDays && body.sprintDays !== before.sprintDays) {
        const [busy] = await app.db.select({ status: s.workSprints.status }).from(s.workSprints).where(and(eq(s.workSprints.tenantId, auth.tenantId), eq(s.workSprints.boardKey, board), inArray(s.workSprints.status, ['planejamento', 'andamento']))).limit(1);
        if (busy) throw unprocessable(busy.status === 'andamento' ? 'Encerre a Sprint em andamento antes de mudar a duração.' : 'Abra ou descarte a Sprint em planejamento antes de mudar a duração.');
        let anchor = weekStart(ymd(new Date(), auth.timezone));
        const [used] = await app.db.select({ id: s.workSprints.id }).from(s.workSprints).where(and(eq(s.workSprints.tenantId, auth.tenantId), eq(s.workSprints.boardKey, board), eq(s.workSprints.weekStart, anchor), sql`${s.workSprints.status} <> 'cancelada'`)).limit(1);
        if (used) anchor = addDaysIso(anchor, 7);
        sprint = { sprintDays: body.sprintDays, sprintAnchor: anchor };
      }
      await app.db.insert(s.taskBoards).values({ tenantId: auth.tenantId, key: board, teamIds: [...new Set(body.teamIds)], memberIds, wipLimit: body.wipLimit, wipCountsWaiting: body.wipCountsWaiting, ...sprint, updatedBy: auth.userId })
        .onConflictDoUpdate({ target: [s.taskBoards.tenantId, s.taskBoards.key], set: { teamIds: [...new Set(body.teamIds)], memberIds, wipLimit: body.wipLimit, wipCountsWaiting: body.wipCountsWaiting, ...sprint, updatedBy: auth.userId, updatedAt: new Date() } });
      await audit(app.db, req, { action: 'task_board.config', entityType: 'task_board', entityId: board, metadata: { from: before, to: body } });
      return { ok: true };
    },
  }),

  defineRoute({
    method: 'GET', url: '/quadros/:board/politica', summary: 'Diretriz de capacidade 70/20/10 do departamento: vigente e histórico de versões', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: Board,
    handler: async ({ app, auth, params }) => {
      const teamIds = (await boardsConfig(app.db, auth.tenantId)).find((b) => b.key === params.board)!.teamIds;
      if (!boardOpen(auth, params.board as BoardKey) && !(await canConfigureBoard(app.db, auth, teamIds, params.board as BoardKey))) assertBoardOpen(auth, params.board as BoardKey);
      const versions = await app.db.select({ version: s.capacityPolicies.version, comercial: s.capacityPolicies.commercialBp, interno: s.capacityPolicies.internalBp, hipotese: s.capacityPolicies.hypothesisBp, reason: s.capacityPolicies.reason, createdAt: s.capacityPolicies.createdAt, by: s.users.name })
        .from(s.capacityPolicies).leftJoin(s.users, eq(s.users.id, s.capacityPolicies.createdBy)).where(and(eq(s.capacityPolicies.tenantId, auth.tenantId), eq(s.capacityPolicies.boardKey, params.board))).orderBy(desc(s.capacityPolicies.version));
      return { current: await capacityPolicy(app.db, auth.tenantId, params.board as BoardKey), versions };
    },
  }),

  defineRoute({
    method: 'POST', url: '/quadros/:board/politica', summary: 'Nova versão da diretriz 70/20/10 (gerência ou diretoria); não muda planejamentos encerrados', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: Board,
    body: z.object({ comercial: z.number().int().min(0).max(10_000), interno: z.number().int().min(0).max(10_000), hipotese: z.number().int().min(0).max(10_000), reason: z.string().trim().min(10, 'Explique o motivo da mudança').max(500) })
      .refine((b) => b.comercial + b.interno + b.hipotese === 10_000, 'As três categorias somam 100%.'),
    handler: async ({ app, auth, params, body, req, reply }) => {
      const board = params.board as BoardKey;
      const teamIds = (await boardsConfig(app.db, auth.tenantId)).find((b) => b.key === board)!.teamIds;
      if (!(await canConfigureBoard(app.db, auth, teamIds, params.board as BoardKey))) throw forbidden('A diretriz de capacidade do departamento é definida pela gerência ou pela diretoria dele.');
      const cur = await capacityPolicy(app.db, auth.tenantId, board);
      const [r] = await app.db.insert(s.capacityPolicies).values({ tenantId: auth.tenantId, boardKey: board, version: cur.version + 1, commercialBp: body.comercial, internalBp: body.interno, hypothesisBp: body.hipotese, reason: body.reason, createdBy: auth.userId }).returning();
      await audit(app.db, req, { action: 'capacity_policy.create', entityType: 'task_board', entityId: board, metadata: { from: cur, to: body } });
      reply.code(201);
      return { version: r!.version };
    },
  }),

  defineRoute({
    method: 'POST', url: '/quadros/tarefas/:id/enviar', summary: 'Envia a tarefa para o quadro de outro time: entra no backlog dele, com a liderança de lá; quem enviou acompanha em "Enviadas"', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: z.object({ id: z.string().uuid() }),
    body: z.object({ to: z.enum(BOARD_KEYS), note: z.string().trim().max(1000).optional() }),
    handler: async ({ app, auth, params, body }) => {
      const to = body.to as BoardKey;
      assertBoardOpen(auth, to);
      const out = await app.db.transaction(async (tx) => {
        const { t, can } = await loadTask(tx, auth, params.id);
        if (!can.edit) throw forbidden('Só quem pode alterar a tarefa a envia para outro time.');
        if (t.status === 'concluida') throw unprocessable('Tarefa concluída não é enviada.');
        const { board: from, boards } = await currentBoardOf(tx, auth.tenantId, t);
        if (from === to) throw unprocessable(`A tarefa já está em ${BOARD_LABELS[to]}.`);
        if (t.originBoard && from !== t.originBoard) await assertBoardManagement(tx, auth, t); // reenviar de quem recebeu é decisão de quem recebeu
        // chega para a liderança do time de destino, que distribui e planeja
        const target = boards.find((b) => b.key === to)!;
        let newOwner: string | undefined;
        if (to === 'marketing') {
          // Marketing: quem recebe é a liderança liberada no módulo (gestão total primeiro, depois equipe)
          const lv = await usersWithModuleLevel(tx, auth.tenantId, 'marketing', 'campanhas');
          const active = new Set((await tx.select({ id: s.users.id }).from(s.users).where(and(eq(s.users.tenantId, auth.tenantId), eq(s.users.active, true)))).map((u) => u.id));
          newOwner = [...lv].filter(([u]) => active.has(u)).sort((a, b) => (a[1] === 'total' ? 0 : 1) - (b[1] === 'total' ? 0 : 1)).find(([, l]) => atLeast(l, 'equipe'))?.[0];
          if (!newOwner) throw unprocessable('Ninguém com liderança no Marketing está liberado no módulo para receber a tarefa.');
        } else {
          if (!target.teamIds.length) throw unprocessable(`O quadro ${BOARD_LABELS[to]} ainda não tem equipes configuradas.`);
          const [lead] = await tx.select({ userId: s.teamMemberships.userId }).from(s.teamMemberships).innerJoin(s.users, eq(s.users.id, s.teamMemberships.userId))
            .where(and(inArray(s.teamMemberships.teamId, target.teamIds), eq(s.teamMemberships.isLead, true), eq(s.users.active, true))).limit(1);
          const [mgr] = lead ? [] : await tx.select({ ids: s.teams.managerIds }).from(s.teams).where(and(inArray(s.teams.id, target.teamIds), sql`cardinality(${s.teams.managerIds}) > 0`)).limit(1);
          newOwner = lead?.userId ?? mgr?.ids[0];
        }
        if (!newOwner) throw unprocessable(`O quadro ${BOARD_LABELS[to]} não tem líder nem gestor nas equipes: configure antes de enviar.`);
        // acompanham (observadores): quem enviou, o responsável anterior e a liderança do time de origem
        const originTeams = boards.find((b) => b.key === (t.originBoard ?? from))?.teamIds ?? [];
        const originLeads = originTeams.length ? (await tx.select({ id: s.teamMemberships.userId }).from(s.teamMemberships).where(and(inArray(s.teamMemberships.teamId, originTeams), eq(s.teamMemberships.isLead, true)))).map((r) => r.id) : [];
        const watchers = [...new Set([...t.participants, auth.userId, t.ownerId, ...originLeads])].filter((u) => u !== newOwner);
        await tx.update(s.activities).set({
          boardKey: to, originBoard: t.originBoard ?? from ?? null, sentBy: auth.userId, sentAt: new Date(), ownerId: newOwner, participants: watchers,
          plannedWeek: null, planOrder: null, status: t.status === 'em_andamento' || t.status === 'aguardando' ? 'a_fazer' : t.status,
          updatedAt: new Date(), rowVersion: sql`${s.activities.rowVersion} + 1`,
        }).where(eq(s.activities.id, t.id));
        await taskEvent(tx, auth, t.id, 'enviada', { from, to, toOwner: newOwner, note: body.note ?? null });
        return { owner: newOwner };
      });
      await notifyTask(app.db, app.config, params.id, 'criada', { cycle: `enviada:${to}:${Date.now()}` }).catch(() => undefined);
      return { ok: true, ...out };
    },
  }),

  defineRoute({
    method: 'PATCH', url: '/quadros/tarefas/:id/planejamento', summary: 'Departamento, categoria 70/20/10 (mudar a automática exige justificativa), esforço, prazo acordado e compromisso protegido', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: z.object({ id: z.string().uuid() }),
    body: z.object({
      rowVersion: z.number().int(),
      boardKey: z.enum(BOARD_KEYS).nullable().optional(),
      capacityCategory: z.enum(CAPACITY_CATEGORIES).nullable().optional(), categoryReason: z.string().trim().max(500).optional(),
      estimateMinutes: z.number().int().min(0).max(60 * 400).nullable().optional(), remainingMinutes: z.number().int().min(0).max(60 * 400).nullable().optional(),
      agreedDueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), protectedCommitment: z.boolean().optional(),
    }),
    handler: async ({ app, auth, params, body }) => {
      if (level(auth, 'atividades') === 'nenhum') throw forbidden('Seu perfil não tem acesso a tarefas.');
      return app.db.transaction(async (tx) => {
        const { t, can } = await loadBoardTask(tx, auth, params.id);
        // pode planejar: quem pode alterar a tarefa ou a liderança/gestão do quadro em que ela está
        if (!can.edit) {
          const { board, boards } = await currentBoardOf(tx, auth.tenantId, t);
          if (!board || (await boardRole(tx, auth, boards.find((b) => b.key === board)!.teamIds, board)) === 'colaborador') throw forbidden('Você pode comentar, mas não alterar esta tarefa.');
        }
        if (body.boardKey !== undefined && body.boardKey !== t.boardKey) throw unprocessable('Para passar a tarefa a outro time, use "Enviar para outro time".');
        // o responsável estima o próprio esforço; o resto do planejamento é da liderança do quadro em que a tarefa está
        const onlyEffort = Object.keys(body).every((k) => ['rowVersion', 'estimateMinutes', 'remainingMinutes'].includes(k));
        if (!(onlyEffort && t.ownerId === auth.userId)) await assertBoardManagement(tx, auth, t);
        if (t.rowVersion !== body.rowVersion) throw unprocessable('A tarefa foi alterada por outra pessoa. Recarregue.');
        const before = { boardKey: t.boardKey, category: taskCategory(t), estimateMinutes: t.estimateMinutes, remainingMinutes: t.remainingMinutes, agreedDueAt: t.agreedDueAt, protectedCommitment: t.protectedCommitment };
        // tarefa de oportunidade nasce comercial: tirar dessa categoria (ou trocar uma escolhida) pede justificativa
        if (body.capacityCategory !== undefined && body.capacityCategory !== before.category && before.category && (body.categoryReason ?? '').length < 10)
          throw unprocessable('Explique por que a categoria muda (mínimo 10 caracteres).', [{ path: 'categoryReason', message: 'Obrigatório' }]);
        const agreedDueAt = body.agreedDueOn === undefined ? undefined : body.agreedDueOn === null ? null : new Date(`${body.agreedDueOn}T23:59:00${tzOffset(auth.timezone)}`);
        await tx.update(s.activities).set({
          boardKey: body.boardKey, capacityCategory: body.capacityCategory, estimateMinutes: body.estimateMinutes, remainingMinutes: body.remainingMinutes,
          agreedDueAt, protectedCommitment: body.protectedCommitment, updatedAt: new Date(), rowVersion: sql`${s.activities.rowVersion} + 1`,
        }).where(eq(s.activities.id, t.id));
        const changed = Object.entries({ boardKey: body.boardKey, category: body.capacityCategory, estimateMinutes: body.estimateMinutes, remainingMinutes: body.remainingMinutes, agreedDueAt: body.agreedDueOn, protectedCommitment: body.protectedCommitment })
          .filter(([k, v]) => v !== undefined && JSON.stringify(v) !== JSON.stringify((before as Record<string, unknown>)[k === 'agreedDueAt' ? 'agreedDueAt' : k]));
        if (changed.length) await taskEvent(tx, auth, t.id, 'planejamento', { from: before, to: Object.fromEntries(changed), reason: body.categoryReason ?? null });
        return { ok: true };
      });
    },
  }),
];

/** Deslocamento do fuso (só para gravar o fim do dia do prazo acordado). */
function tzOffset(tz: string) {
  const d = new Date();
  const local = new Date(d.toLocaleString('en-US', { timeZone: tz }));
  const utc = new Date(d.toLocaleString('en-US', { timeZone: 'UTC' }));
  const min = Math.round((local.getTime() - utc.getTime()) / 60_000);
  const sign = min >= 0 ? '+' : '-';
  const a = Math.abs(min);
  return `${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}

