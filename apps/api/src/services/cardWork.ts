/**
 * Trabalho dentro do cartão, igual para as tarefas dos quadros e os cartões do Marketing (29/12/2026):
 * checklist com responsável, prazo, custo previsto × realizado e situação; evidências (arquivo ou vínculo);
 * setores marcados (dependência externa), que fazem o cartão aparecer no quadro desse setor.
 *
 * Quem tem um setor marcado num cartão pode vê-lo em resumo e vinculá-lo como evidência, mesmo sem acesso a ele.
 */
import { and, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  BOARD_ACCESS, BOARD_KEYS, BOARD_LABELS, MKT_COLUMN_LABELS, TASK_STATUS_LABELS, atLeast, boardOfTask,
  type BoardKey, type CardType, type ChecklistItem, type MktColumn, type TaskStatus,
} from '@isp/domain';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { forbidden, notFound, unprocessable } from '../http/errors';
import { level, ownerScope } from './scope';
import { activityScope } from './tasks';
import { usersWithModule } from './moduleAccess';
import { boardRole, boardsConfig, loadBoardTask, teamsByUser, ymd } from '../routes/workBoards';

export type CardCtx = {
  type: CardType; id: string; tenantId: string; ref: string; title: string; ownerId: string;
  /** observadores (Marketing) ou participantes (tarefa) */
  watchers: string[]; board: BoardKey | null; canEdit: boolean; canView: true;
};

const mktIsLead = (auth: AuthContext) => atLeast(level(auth, 'campanhas'), 'equipe');
export const taskRef = (id: string) => `T-${id.slice(0, 6).toUpperCase()}`;

/** Abre o cartão com as regras de cada quadro (perfil, liderança do quadro, acesso ao Marketing). */
export async function loadCardCtx(db: DbOrTx, auth: AuthContext, type: CardType, id: string): Promise<CardCtx> {
  if (type === 'tarefa') {
    const { t, can } = await loadBoardTask(db, auth, id);
    const boards = await boardsConfig(db, auth.tenantId);
    const byUser = await teamsByUser(db, auth.tenantId);
    const board = boardOfTask({ boardKey: t.boardKey, ownerId: t.ownerId, ownerTeamIds: byUser.get(t.ownerId) ?? [] }, boards);
    return { type, id: t.id, tenantId: t.tenantId, ref: taskRef(t.id), title: t.title, ownerId: t.ownerId, watchers: t.participants, board, canEdit: can.edit, canView: true };
  }
  if (level(auth, 'campanhas') === 'nenhum') throw forbidden('Seu perfil não tem acesso ao Marketing.');
  const [c] = await db.select().from(s.mktCards).where(and(eq(s.mktCards.id, id), eq(s.mktCards.tenantId, auth.tenantId), isNull(s.mktCards.archivedAt))).limit(1);
  if (!c) throw notFound('Tarefa não encontrada.');
  const canEdit = mktIsLead(auth) || c.ownerId === auth.userId || c.createdBy === auth.userId;
  return { type, id: c.id, tenantId: c.tenantId, ref: `MKT-${c.code}`, title: c.title, ownerId: c.ownerId, watchers: c.observerIds, board: 'marketing', canEdit, canView: true };
}

/** Quem pode ser responsável, observador ou dono de item no setor do cartão: quem tem acesso ao módulo dele. */
export async function sectorPeople(db: DbOrTx, tenantId: string, board: BoardKey | null): Promise<Set<string> | null> {
  if (!board) return null;
  const a = BOARD_ACCESS[board];
  return usersWithModule(db, tenantId, a.module, a.technical);
}

/** A pessoa tem o módulo do setor liberado (o mesmo critério dos responsáveis e observadores)? */
export const hasSectorAccess = (auth: AuthContext, board: BoardKey) => {
  const a = BOARD_ACCESS[board];
  return !!auth.modules[a.module] && level(auth, a.technical) !== 'nenhum';
};

/**
 * Setores da pessoa: os quadros das equipes dela, se o quadro tem equipes configuradas; senão, os setores cujo
 * módulo está liberado para ela. Não depende do submenu do quadro estar ligado.
 */
export async function mySectors(db: DbOrTx, auth: AuthContext): Promise<BoardKey[]> {
  const boards = await boardsConfig(db, auth.tenantId);
  const mine = (await teamsByUser(db, auth.tenantId)).get(auth.userId) ?? [];
  return boards.filter((b) => (b.teamIds.length ? b.teamIds.some((t) => mine.includes(t)) : hasSectorAccess(auth, b.key))).map((b) => b.key);
}

/** Liderança do setor (gestores, diretores e líderes das equipes do quadro), para o aviso de setor marcado. */
export async function sectorLeaders(db: DbOrTx, tenantId: string, board: BoardKey): Promise<string[]> {
  const cfg = (await boardsConfig(db, tenantId)).find((b) => b.key === board)!;
  if (!cfg.teamIds.length) return [];
  const [teams, leads] = await Promise.all([
    db.select({ managerIds: s.teams.managerIds, directorIds: s.teams.directorIds }).from(s.teams).where(and(inArray(s.teams.id, cfg.teamIds), isNull(s.teams.deletedAt))),
    db.select({ userId: s.teamMemberships.userId }).from(s.teamMemberships).where(and(inArray(s.teamMemberships.teamId, cfg.teamIds), eq(s.teamMemberships.isLead, true))),
  ]);
  return [...new Set([...teams.flatMap((t) => [...t.managerIds, ...t.directorIds]), ...leads.map((l) => l.userId)])];
}

/** Setores marcados ativos de um ou mais cartões. */
export async function marksOf(db: DbOrTx, tenantId: string, type: CardType, ids: string[]) {
  if (!ids.length) return [];
  return db.select().from(s.cardSectorMarks).where(and(eq(s.cardSectorMarks.tenantId, tenantId), eq(s.cardSectorMarks.cardType, type), inArray(s.cardSectorMarks.cardId, ids), isNull(s.cardSectorMarks.removedAt)));
}

export type CardSummary = {
  type: CardType; id: string; ref: string; title: string; board: BoardKey | null; boardLabel: string | null;
  ownerName: string; dueOn: string | null; status: string; statusLabel: string; done: boolean; canOpen: boolean; url: string | null;
};

/** Resumo de tarefas e cartões (sem o conteúdo): o que dá para mostrar a quem só foi marcado. */
export async function summaries(db: DbOrTx, auth: AuthContext, items: { type: CardType; id: string }[]): Promise<Map<string, CardSummary>> {
  const out = new Map<string, CardSummary>();
  const taskIds = items.filter((i) => i.type === 'tarefa').map((i) => i.id);
  const mktIds = items.filter((i) => i.type === 'mkt').map((i) => i.id);
  const owner = alias(s.users, 'card_owner');
  if (taskIds.length) {
    const [rows, visible, boards, byUser] = await Promise.all([
      db.select({ id: s.activities.id, title: s.activities.title, status: s.activities.status, dueAt: s.activities.dueAt, ownerId: s.activities.ownerId, ownerName: owner.name, boardKey: s.activities.boardKey, completedAt: s.activities.completedAt })
        .from(s.activities).innerJoin(owner, eq(owner.id, s.activities.ownerId)).where(and(eq(s.activities.tenantId, auth.tenantId), inArray(s.activities.id, taskIds), isNull(s.activities.deletedAt))),
      db.select({ id: s.activities.id }).from(s.activities).where(and(inArray(s.activities.id, taskIds), activityScope(auth))),
      boardsConfig(db, auth.tenantId), teamsByUser(db, auth.tenantId),
    ]);
    const vis = new Set(visible.map((v) => v.id));
    for (const r of rows) {
      const board = boardOfTask({ boardKey: r.boardKey, ownerId: r.ownerId, ownerTeamIds: byUser.get(r.ownerId) ?? [] }, boards);
      out.set(`tarefa:${r.id}`, {
        type: 'tarefa', id: r.id, ref: taskRef(r.id), title: r.title, board, boardLabel: board ? BOARD_LABELS[board] : null, ownerName: r.ownerName,
        dueOn: r.dueAt ? ymd(r.dueAt, auth.timezone) : null, status: r.status, statusLabel: TASK_STATUS_LABELS[r.status as TaskStatus] ?? r.status,
        done: !!r.completedAt, canOpen: vis.has(r.id), url: vis.has(r.id) ? `/tarefas?task=${r.id}` : null,
      });
    }
  }
  if (mktIds.length) {
    const rows = await db.select({ id: s.mktCards.id, code: s.mktCards.code, title: s.mktCards.title, column: s.mktCards.column, dueOn: s.mktCards.dueOn, ownerName: owner.name })
      .from(s.mktCards).innerJoin(owner, eq(owner.id, s.mktCards.ownerId)).where(and(eq(s.mktCards.tenantId, auth.tenantId), inArray(s.mktCards.id, mktIds), isNull(s.mktCards.archivedAt)));
    const canOpen = level(auth, 'campanhas') !== 'nenhum';
    for (const r of rows) out.set(`mkt:${r.id}`, {
      type: 'mkt', id: r.id, ref: `MKT-${r.code}`, title: r.title, board: 'marketing', boardLabel: BOARD_LABELS.marketing, ownerName: r.ownerName, dueOn: r.dueOn,
      status: r.column, statusLabel: MKT_COLUMN_LABELS[r.column as MktColumn] ?? r.column, done: r.column === 'concluido', canOpen, url: canOpen ? `/marketing/quadro?tarefa=${r.id}` : null,
    });
  }
  return out;
}

/**
 * Pode vincular como evidência? Sim se a pessoa abre o cartão, ou se um setor dela está marcado nele
 * (o cartão a envolve, mesmo sem acesso ao quadro de origem).
 */
export async function canReference(db: DbOrTx, auth: AuthContext, type: CardType, id: string): Promise<boolean> {
  const sum = (await summaries(db, auth, [{ type, id }])).get(`${type}:${id}`);
  if (!sum) return false;
  if (sum.canOpen) return true;
  const sectors = await mySectors(db, auth);
  return (await marksOf(db, auth.tenantId, type, [id])).some((m) => sectors.includes(m.board as BoardKey));
}

/** Busca o que pode virar evidência: negociações que a pessoa vê, tarefas e cartões que ela abre ou em que o setor dela foi marcado. */
export async function searchReferences(db: DbOrTx, auth: AuthContext, q: string, self: { type: CardType; id: string }) {
  const like = `%${q.replace(/[%_]/g, '')}%`;
  const sectors = await mySectors(db, auth);
  const marked = sectors.length ? await db.select({ cardType: s.cardSectorMarks.cardType, cardId: s.cardSectorMarks.cardId }).from(s.cardSectorMarks)
    .where(and(eq(s.cardSectorMarks.tenantId, auth.tenantId), inArray(s.cardSectorMarks.board, sectors), isNull(s.cardSectorMarks.removedAt))) : [];
  const markedTasks = marked.filter((m) => m.cardType === 'tarefa').map((m) => m.cardId);
  const markedMkt = marked.filter((m) => m.cardType === 'mkt').map((m) => m.cardId);
  const opps = level(auth, 'oportunidades') === 'nenhum' ? [] : await db.select({ id: s.opportunities.id, title: s.opportunities.title })
    .from(s.opportunities).where(and(ownerScope(auth, 'oportunidades', { tenantId: s.opportunities.tenantId, ownerId: s.opportunities.ownerId, deletedAt: s.opportunities.deletedAt }), ilike(s.opportunities.title, like))).limit(8);
  const tasks = await db.select({ id: s.activities.id }).from(s.activities)
    .where(and(eq(s.activities.tenantId, auth.tenantId), isNull(s.activities.deletedAt), ilike(s.activities.title, like),
      markedTasks.length ? or(activityScope(auth), inArray(s.activities.id, markedTasks)) : activityScope(auth))).limit(8);
  const mktOpen = level(auth, 'campanhas') !== 'nenhum';
  const mkts = mktOpen || markedMkt.length ? await db.select({ id: s.mktCards.id }).from(s.mktCards)
    .where(and(eq(s.mktCards.tenantId, auth.tenantId), isNull(s.mktCards.archivedAt), or(ilike(s.mktCards.title, like), sql`('MKT-' || ${s.mktCards.code}) ilike ${like}`),
      mktOpen ? undefined : inArray(s.mktCards.id, markedMkt))).limit(8) : [];
  const sums = await summaries(db, auth, [...tasks.map((t) => ({ type: 'tarefa' as const, id: t.id })), ...mkts.map((m) => ({ type: 'mkt' as const, id: m.id }))]);
  const markedSet = new Set(marked.map((m) => `${m.cardType}:${m.cardId}`));
  return {
    opportunities: opps.map((o) => ({ kind: 'oportunidade' as const, id: o.id, label: o.title })),
    cards: [...sums.values()].filter((c) => !(c.type === self.type && c.id === self.id)).map((c) => ({ kind: c.type, id: c.id, label: `${c.ref} · ${c.title}`, summary: c, viaMark: !c.canOpen && markedSet.has(`${c.type}:${c.id}`) })),
  };
}

/** Totais do checklist para listas de cartões (barra no cartão do quadro). */
export function checklistBrief(list: ChecklistItem[]) {
  return { done: list.filter((i) => i.done).length, total: list.length };
}

/** O quadro existe? (os quadros são fixos) */
export const isBoard = (b: string): b is BoardKey => (BOARD_KEYS as readonly string[]).includes(b);
export { boardRole };

/** Setor da tarefa (o escolhido nela ou o da equipe do responsável). */
export async function taskSector(db: DbOrTx, tenantId: string, t: { boardKey?: string | null; ownerId: string }): Promise<BoardKey | null> {
  const [boards, byUser] = await Promise.all([boardsConfig(db, tenantId), teamsByUser(db, tenantId)]);
  return boardOfTask({ boardKey: t.boardKey ?? null, ownerId: t.ownerId, ownerTeamIds: byUser.get(t.ownerId) ?? [] }, boards);
}

/** Marketing: o responsável também precisa estar liberado no módulo (as pessoas do Marketing são as do módulo). */
export async function assertMarketingOwner(db: DbOrTx, tenantId: string, boardKey: string | null | undefined, ownerId: string) {
  if (boardKey !== 'marketing') return;
  const people = await sectorPeople(db, tenantId, 'marketing');
  if (people && !people.has(ownerId)) throw unprocessable('O responsável precisa ter acesso ao Marketing.', [{ path: 'ownerId', message: 'Pessoa sem acesso ao Marketing' }]);
}

/** Observadores (participantes) só entre quem tem acesso ao módulo do setor da tarefa; quem já estava continua. */
export async function assertSectorWatchers(db: DbOrTx, tenantId: string, t: { boardKey?: string | null; ownerId: string }, added: string[]) {
  if (!added.length) return;
  const board = await taskSector(db, tenantId, t);
  const people = await sectorPeople(db, tenantId, board);
  if (!people) return;
  if (added.some((u) => !people.has(u))) {
    throw unprocessable(`Participantes precisam ter acesso a ${BOARD_LABELS[board!]}.`, [{ path: 'participants', message: 'Pessoa sem acesso ao setor' }]);
  }
}
