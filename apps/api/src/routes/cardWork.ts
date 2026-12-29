/**
 * Checklist, evidências e setores marcados nos cartões — as mesmas rotas para tarefas dos quadros (tipo "tarefa")
 * e cartões do Marketing (tipo "mkt"). Ver services/cardWork.ts para as regras de acesso.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  BOARD_KEYS, BOARD_LABELS, CARD_LINK_KINDS, CARD_TYPES, CHECKLIST_STATUSES, checklistStatus, checklistTotals, safeUrl,
  type BoardKey, type CardType, type ChecklistItem,
} from '@isp/domain';
import { defineRoute, type RouteDef } from '../http/route';
import { forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { taskEvent } from '../services/tasks';
import { ownerScope } from '../services/scope';
import { ymd } from './workBoards';
import {
  canReference, loadCardCtx, marksOf, mySectors, searchReferences, sectorLeaders, sectorPeople, summaries, type CardCtx,
} from '../services/cardWork';

const Card = z.object({ type: z.enum(CARD_TYPES), id: z.string().uuid() });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cents = z.number().int().min(0).max(100_000_000_00);
const MAX_ITEMS = 60;

const cardUrl = (c: { type: CardType; id: string }) => (c.type === 'tarefa' ? `/tarefas?task=${c.id}` : `/marketing/quadro?tarefa=${c.id}`);
const boardUrl = (b: BoardKey) => (b === 'marketing' ? '/marketing/quadro' : `/quadro/${b}`);

async function cardEvent(db: DbOrTx, auth: AuthContext, c: CardCtx, type: string, text: string, payload: Record<string, unknown> = {}) {
  if (c.type === 'tarefa') await taskEvent(db, auth, c.id, type, { ...payload, text });
  else await db.insert(s.mktCardEvents).values({ tenantId: auth.tenantId, cardId: c.id, type, text, actorId: auth.userId });
}

async function notify(db: DbOrTx, auth: AuthContext, userIds: string[], ev: { module: string; event: string; title: string; body: string; link: string; key: string }) {
  const ids = [...new Set(userIds)].filter((u) => u && u !== auth.userId);
  if (!ids.length) return;
  await db.insert(s.userNotifications).values(ids.map((userId) => ({ tenantId: auth.tenantId, userId, module: ev.module, event: ev.event, title: ev.title.slice(0, 200), body: ev.body.slice(0, 300), link: ev.link, actorId: auth.userId, dedupeKey: `${ev.key}:${userId}` }))).onConflictDoNothing();
}
const notifyModule = (c: CardCtx) => (c.type === 'tarefa' ? 'atividades' : 'marketing');

async function readChecklist(db: DbOrTx, c: CardCtx, lock = false): Promise<ChecklistItem[]> {
  if (c.type === 'tarefa') {
    const q = db.select({ checklist: s.activities.checklist }).from(s.activities).where(eq(s.activities.id, c.id));
    return ((lock ? await q.for('update') : await q)[0]?.checklist ?? []) as ChecklistItem[];
  }
  const q = db.select({ checklist: s.mktCards.checklist }).from(s.mktCards).where(eq(s.mktCards.id, c.id));
  return ((lock ? await q.for('update') : await q)[0]?.checklist ?? []) as ChecklistItem[];
}
async function writeChecklist(db: DbOrTx, c: CardCtx, list: ChecklistItem[]) {
  if (c.type === 'tarefa') await db.update(s.activities).set({ checklist: list, updatedAt: new Date(), rowVersion: sql`${s.activities.rowVersion} + 1` }).where(eq(s.activities.id, c.id));
  else await db.update(s.mktCards).set({ checklist: list, updatedAt: new Date(), rowVersion: sql`${s.mktCards.rowVersion} + 1` }).where(eq(s.mktCards.id, c.id));
}

/** O que a tela do cartão precisa: checklist e totais, pessoas do setor, arquivos, vínculos, setores marcados e permissões. */
async function workView(db: DbOrTx, auth: AuthContext, c: CardCtx) {
  const today = ymd(new Date(), auth.timezone);
  const [list, people, files, links, marks, mine] = await Promise.all([
    readChecklist(db, c),
    sectorPeople(db, auth.tenantId, c.board),
    db.select({ id: s.workFiles.id, name: s.workFiles.name, mime: s.workFiles.mime, sizeBytes: s.workFiles.sizeBytes, uploadedBy: s.workFiles.uploadedBy, uploadedByName: s.users.name, createdAt: s.workFiles.createdAt })
      .from(s.workFiles).leftJoin(s.users, eq(s.users.id, s.workFiles.uploadedBy))
      .where(and(eq(s.workFiles.tenantId, auth.tenantId), c.type === 'tarefa' ? eq(s.workFiles.activityId, c.id) : eq(s.workFiles.mktCardId, c.id), isNull(s.workFiles.deletedAt))).orderBy(asc(s.workFiles.createdAt)),
    db.select({ id: s.cardLinks.id, kind: s.cardLinks.kind, url: s.cardLinks.url, targetId: s.cardLinks.targetId, label: s.cardLinks.label, note: s.cardLinks.note, createdBy: s.cardLinks.createdBy, createdByName: s.users.name, createdAt: s.cardLinks.createdAt })
      .from(s.cardLinks).leftJoin(s.users, eq(s.users.id, s.cardLinks.createdBy))
      .where(and(eq(s.cardLinks.tenantId, auth.tenantId), eq(s.cardLinks.cardType, c.type), eq(s.cardLinks.cardId, c.id), isNull(s.cardLinks.removedAt))).orderBy(asc(s.cardLinks.createdAt)),
    marksOf(db, auth.tenantId, c.type, [c.id]),
    mySectors(db, auth),
  ]);
  const sums = await summaries(db, auth, links.filter((l) => l.kind === 'tarefa' || l.kind === 'mkt').map((l) => ({ type: l.kind as CardType, id: l.targetId! })));
  const markUsers = marks.length ? await db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(inArray(s.users.id, marks.map((m) => m.createdBy!).filter(Boolean))) : [];
  const canTick = c.canEdit || c.watchers.includes(auth.userId);
  return {
    card: { type: c.type, id: c.id, ref: c.ref, title: c.title, board: c.board, boardLabel: c.board ? BOARD_LABELS[c.board] : null },
    can: { edit: c.canEdit, tick: canTick },
    checklist: list.map((i) => ({ ...i, status: checklistStatus(i), late: !i.done && !!i.dueOn && i.dueOn < today, mine: i.ownerId === auth.userId })),
    totals: checklistTotals(list, today),
    /** quem pode ser dono de item (acesso ao módulo do setor); null = qualquer pessoa ativa */
    people: people ? [...people] : null,
    files,
    links: links.map((l) => ({ ...l, card: l.targetId && (l.kind === 'tarefa' || l.kind === 'mkt') ? sums.get(`${l.kind}:${l.targetId}`) ?? null : null, oppUrl: l.kind === 'oportunidade' ? `/opportunities/${l.targetId}` : null })),
    sectors: marks.map((m) => ({ id: m.id, board: m.board, label: BOARD_LABELS[m.board as BoardKey], reason: m.reason, createdAt: m.createdAt, createdByName: markUsers.find((u) => u.id === m.createdBy)?.name ?? null, mine: mine.includes(m.board as BoardKey) })),
    mySectors: mine,
  };
}

async function assertItemOwner(db: DbOrTx, auth: AuthContext, c: CardCtx, ownerId: string | null | undefined) {
  if (!ownerId) return;
  const [u] = await db.select({ id: s.users.id }).from(s.users).where(and(eq(s.users.id, ownerId), eq(s.users.tenantId, auth.tenantId), eq(s.users.active, true))).limit(1);
  if (!u) throw unprocessable('Escolha uma pessoa ativa da empresa.', [{ path: 'ownerId', message: 'Pessoa inválida' }]);
  const people = await sectorPeople(db, auth.tenantId, c.board);
  if (people && !people.has(ownerId)) throw unprocessable(`O responsável pelo item precisa ter acesso a ${BOARD_LABELS[c.board!]}.`, [{ path: 'ownerId', message: 'Pessoa sem acesso ao setor' }]);
}

const ItemFields = z.object({
  text: z.string().trim().min(1).max(200),
  ownerId: z.string().uuid().nullable(),
  dueOn: isoDate.nullable(),
  plannedCents: cents.nullable(),
  actualCents: cents.nullable(),
  status: z.enum(CHECKLIST_STATUSES),
});

export const cardWorkRoutes: RouteDef<any, any, any>[] = [
  defineRoute({
    method: 'GET', url: '/cards/:type/:id/work', summary: 'Checklist (responsável, prazo, custo previsto × realizado, situação), evidências e setores marcados do cartão', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: Card,
    handler: async ({ app, auth, params }) => workView(app.db, auth, await loadCardCtx(app.db, auth, params.type, params.id)),
  }),

  defineRoute({
    method: 'POST', url: '/cards/:type/:id/checklist', summary: 'Checklist item a item: incluir, alterar, mover ou retirar (sem conflito entre pessoas mexendo ao mesmo tempo)', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: Card,
    body: z.discriminatedUnion('op', [
      ItemFields.partial().required({ text: true }).omit({ status: true, actualCents: true }).extend({ op: z.literal('add') }),
      ItemFields.partial().extend({ op: z.literal('update'), itemId: z.string().max(40) }),
      z.object({ op: z.literal('move'), itemId: z.string().max(40), to: z.number().int().min(0) }),
      z.object({ op: z.literal('remove'), itemId: z.string().max(40) }),
    ]),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const c = await loadCardCtx(tx, auth, params.type, params.id);
      let list = [...(await readChecklist(tx, c, true))];
      const now = new Date().toISOString();
      let assigned: { ownerId: string; text: string } | null = null;
      if (body.op === 'add') {
        if (!c.canEdit) throw forbidden('Só quem pode editar o cartão inclui itens no checklist.');
        if (list.length >= MAX_ITEMS) throw unprocessable(`No máximo ${MAX_ITEMS} itens.`);
        await assertItemOwner(tx, auth, c, body.ownerId);
        list.push({ id: randomUUID().slice(0, 8), text: body.text, done: false, doneAt: null, doneBy: null, status: 'a_fazer', ownerId: body.ownerId ?? null, dueOn: body.dueOn ?? null, plannedCents: body.plannedCents ?? null, actualCents: null });
        if (body.ownerId) assigned = { ownerId: body.ownerId, text: body.text };
        await cardEvent(tx, auth, c, 'checklist', `incluiu no checklist: ${body.text}`, { op: 'add' });
      } else {
        const i = list.findIndex((x) => x.id === body.itemId);
        if (i < 0) throw notFound('Item não encontrado.');
        const item = list[i]!;
        if (body.op === 'remove' || body.op === 'move') {
          if (!c.canEdit) throw forbidden('Só quem pode editar o cartão muda a lista.');
          if (body.op === 'remove') { list = list.filter((_, k) => k !== i); await cardEvent(tx, auth, c, 'checklist', `retirou do checklist: ${item.text}`, { op: 'remove' }); }
          else { list.splice(i, 1); list.splice(Math.min(body.to, list.length), 0, item); }
        } else {
          // execução (situação e custo realizado): quem edita, quem acompanha e o responsável do item; o resto, quem edita
          const execOnly = Object.keys(body).every((k) => ['op', 'itemId', 'status', 'actualCents'].includes(k));
          const mayExec = c.canEdit || c.watchers.includes(auth.userId) || item.ownerId === auth.userId;
          if (execOnly ? !mayExec : !c.canEdit) throw forbidden(execOnly ? 'Só quem edita, acompanha o cartão ou é responsável pelo item registra a execução.' : 'Só quem pode editar o cartão muda o item.');
          if (body.ownerId !== undefined && body.ownerId !== item.ownerId) { await assertItemOwner(tx, auth, c, body.ownerId); if (body.ownerId) assigned = { ownerId: body.ownerId, text: body.text ?? item.text }; }
          const next: ChecklistItem = { ...item, ...Object.fromEntries(Object.entries(body).filter(([k]) => !['op', 'itemId'].includes(k))) };
          if (body.status) {
            const done = body.status === 'feito';
            next.done = done; next.doneAt = done ? (item.done ? item.doneAt : now) : null; next.doneBy = done ? (item.done ? item.doneBy : auth.userId) : null;
          }
          list[i] = next;
          if (body.status && body.status !== checklistStatus(item)) await cardEvent(tx, auth, c, 'checklist', `${body.status === 'feito' ? 'concluiu' : body.status === 'em_andamento' ? 'iniciou' : 'reabriu'} o item: ${item.text}`, { op: 'status', status: body.status });
          else if (body.actualCents !== undefined && body.actualCents !== item.actualCents) await cardEvent(tx, auth, c, 'checklist', `registrou o custo realizado do item: ${item.text}`, { op: 'custo' });
        }
      }
      await writeChecklist(tx, c, list);
      if (assigned) await notify(tx, auth, [assigned.ownerId], { module: notifyModule(c), event: 'checklist_responsavel', title: `Item do checklist para você: ${assigned.text}`, body: `${c.ref} · ${c.title}`, link: cardUrl(c), key: `ck:${c.id}:${assigned.text}:${Date.now()}` });
      return workView(tx, auth, c);
    }),
  }),

  // ------------------------------------------------------------ evidências: arquivos
  defineRoute({
    method: 'POST', url: '/cards/:type/:id/files', summary: 'Anexa evidência em arquivo ao cartão (até 3 MB)', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: Card, bodyLimit: 5_000_000,
    body: z.object({ name: z.string().trim().min(1).max(200), mime: z.string().max(120), data: z.string().min(1) }),
    handler: async ({ app, auth, params, body, reply }) => {
      const c = await loadCardCtx(app.db, auth, params.type, params.id);
      if (!c.canEdit && !c.watchers.includes(auth.userId)) throw forbidden('Só quem edita ou acompanha o cartão anexa evidências.');
      const clean = body.data.replace(/^data:[^;]+;base64,/, '');
      if (!/^[A-Za-z0-9+/=\s]+$/.test(clean)) throw unprocessable('Arquivo inválido.');
      const buf = Buffer.from(clean, 'base64');
      if (buf.length > 3 * 1024 * 1024) throw unprocessable('Arquivo maior que 3 MB.');
      const [f] = await app.db.insert(s.workFiles).values({ tenantId: auth.tenantId, activityId: c.type === 'tarefa' ? c.id : null, mktCardId: c.type === 'mkt' ? c.id : null, name: body.name, mime: body.mime || 'application/octet-stream', sizeBytes: buf.length, data: buf, uploadedBy: auth.userId })
        .returning({ id: s.workFiles.id, name: s.workFiles.name });
      await cardEvent(app.db, auth, c, 'file', `anexou a evidência ${body.name}`, { name: body.name });
      reply.code(201);
      return f!;
    },
  }),
  defineRoute({
    method: 'GET', url: '/cards/:type/:id/files/:fileId', summary: 'Baixa a evidência em arquivo', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: Card.extend({ fileId: z.string().uuid() }),
    handler: async ({ app, auth, params, reply }) => {
      const c = await loadCardCtx(app.db, auth, params.type, params.id);
      const [f] = await app.db.select().from(s.workFiles).where(and(eq(s.workFiles.id, params.fileId), eq(s.workFiles.tenantId, auth.tenantId), c.type === 'tarefa' ? eq(s.workFiles.activityId, c.id) : eq(s.workFiles.mktCardId, c.id), isNull(s.workFiles.deletedAt))).limit(1);
      if (!f) throw notFound('Arquivo não encontrado.');
      reply.header('content-type', f.mime).header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`);
      return reply.send(f.data);
    },
  }),
  defineRoute({
    method: 'DELETE', url: '/cards/:type/:id/files/:fileId', summary: 'Retira a evidência em arquivo (fica no histórico)', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: Card.extend({ fileId: z.string().uuid() }),
    handler: async ({ app, auth, params }) => {
      const c = await loadCardCtx(app.db, auth, params.type, params.id);
      const [f] = await app.db.select({ id: s.workFiles.id, name: s.workFiles.name, uploadedBy: s.workFiles.uploadedBy }).from(s.workFiles).where(and(eq(s.workFiles.id, params.fileId), c.type === 'tarefa' ? eq(s.workFiles.activityId, c.id) : eq(s.workFiles.mktCardId, c.id), isNull(s.workFiles.deletedAt))).limit(1);
      if (!f) throw notFound('Arquivo não encontrado.');
      if (f.uploadedBy !== auth.userId && !c.canEdit) throw forbidden();
      await app.db.update(s.workFiles).set({ deletedAt: new Date(), deletedBy: auth.userId }).where(eq(s.workFiles.id, f.id));
      await cardEvent(app.db, auth, c, 'file_removed', `retirou a evidência ${f.name}`, { name: f.name });
      return { ok: true };
    },
  }),

  // ------------------------------------------------------------ evidências: vínculos
  defineRoute({
    method: 'GET', url: '/cards/:type/:id/referencias', summary: 'Negociações, tarefas e cartões que podem virar evidência (inclui os de outros setores em que o seu foi marcado)', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: Card, query: z.object({ q: z.string().trim().max(80).default('') }),
    handler: async ({ app, auth, params, query }) => {
      await loadCardCtx(app.db, auth, params.type, params.id);
      return searchReferences(app.db, auth, query.q, params);
    },
  }),
  defineRoute({
    method: 'POST', url: '/cards/:type/:id/links', summary: 'Vincula evidência: link externo, negociação, tarefa ou cartão do Marketing', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: Card,
    body: z.object({ kind: z.enum(CARD_LINK_KINDS), url: z.string().max(2000).optional(), targetId: z.string().uuid().optional(), label: z.string().trim().max(200).optional(), note: z.string().trim().max(500).optional() }),
    handler: async ({ app, auth, params, body, reply }) => {
      const c = await loadCardCtx(app.db, auth, params.type, params.id);
      if (!c.canEdit && !c.watchers.includes(auth.userId)) throw forbidden('Só quem edita ou acompanha o cartão vincula evidências.');
      let url: string | null = null, label = body.label ?? '';
      if (body.kind === 'url') {
        url = body.url ? safeUrl(body.url) : null;
        if (!url) throw unprocessable('Informe um endereço que comece com http:// ou https://.', [{ path: 'url', message: 'Endereço inválido' }]);
        if (!label) label = new URL(url).hostname;
      } else {
        if (!body.targetId) throw unprocessable('Escolha o que vincular.', [{ path: 'targetId', message: 'Obrigatório' }]);
        if (body.kind === 'oportunidade') {
          const [o] = await app.db.select({ title: s.opportunities.title, ownerId: s.opportunities.ownerId }).from(s.opportunities).where(and(eq(s.opportunities.id, body.targetId), eq(s.opportunities.tenantId, auth.tenantId), isNull(s.opportunities.deletedAt))).limit(1);
          if (!o) throw notFound('Negociação não encontrada.');
          const [vis] = await app.db.select({ id: s.opportunities.id }).from(s.opportunities).where(and(eq(s.opportunities.id, body.targetId), ownerScope(auth, 'oportunidades', { tenantId: s.opportunities.tenantId, ownerId: s.opportunities.ownerId, deletedAt: s.opportunities.deletedAt }))).limit(1);
          if (!vis) throw forbidden('Você não tem acesso a esta negociação.');
          label = o.title;
        } else {
          if (body.kind === c.type && body.targetId === c.id) throw unprocessable('O cartão não pode ser evidência dele mesmo.');
          if (!(await canReference(app.db, auth, body.kind as CardType, body.targetId))) throw forbidden('Você só vincula tarefas que abre ou em que o seu setor foi marcado.');
          const sum = (await summaries(app.db, auth, [{ type: body.kind as CardType, id: body.targetId }])).get(`${body.kind}:${body.targetId}`)!;
          label = `${sum.ref} · ${sum.title}`;
        }
      }
      const [l] = await app.db.insert(s.cardLinks).values({ tenantId: auth.tenantId, cardType: c.type, cardId: c.id, kind: body.kind, url, targetId: body.targetId ?? null, label: label.slice(0, 200), note: body.note || null, createdBy: auth.userId })
        .onConflictDoNothing().returning({ id: s.cardLinks.id });
      if (!l) throw unprocessable('Isso já está vinculado ao cartão.');
      await cardEvent(app.db, auth, c, 'evidence', `vinculou a evidência ${label}`, { kind: body.kind });
      reply.code(201);
      return workView(app.db, auth, c);
    },
  }),
  defineRoute({
    method: 'DELETE', url: '/cards/:type/:id/links/:linkId', summary: 'Retira a evidência vinculada (fica no histórico)', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: Card.extend({ linkId: z.string().uuid() }),
    handler: async ({ app, auth, params }) => {
      const c = await loadCardCtx(app.db, auth, params.type, params.id);
      const [l] = await app.db.select().from(s.cardLinks).where(and(eq(s.cardLinks.id, params.linkId), eq(s.cardLinks.cardType, c.type), eq(s.cardLinks.cardId, c.id), isNull(s.cardLinks.removedAt))).limit(1);
      if (!l) throw notFound('Evidência não encontrada.');
      if (l.createdBy !== auth.userId && !c.canEdit) throw forbidden();
      await app.db.update(s.cardLinks).set({ removedAt: new Date(), removedBy: auth.userId }).where(eq(s.cardLinks.id, l.id));
      await cardEvent(app.db, auth, c, 'evidence_removed', `retirou a evidência ${l.label}`);
      return workView(app.db, auth, c);
    },
  }),

  // ------------------------------------------------------------ setores marcados
  defineRoute({
    method: 'POST', url: '/cards/:type/:id/setores', summary: 'Marca outro setor no cartão (dependência externa): o cartão aparece no quadro dele e a liderança é avisada', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: Card,
    body: z.object({ board: z.enum(BOARD_KEYS), reason: z.string().trim().max(300).optional() }),
    handler: async ({ app, auth, params, body, reply }) => {
      const c = await loadCardCtx(app.db, auth, params.type, params.id);
      if (!c.canEdit) throw forbidden('Só quem pode editar o cartão marca setores.');
      if (body.board === c.board) throw unprocessable(`O cartão já é de ${BOARD_LABELS[body.board]}.`);
      const [m] = await app.db.insert(s.cardSectorMarks).values({ tenantId: auth.tenantId, cardType: c.type, cardId: c.id, board: body.board, reason: body.reason || null, createdBy: auth.userId }).onConflictDoNothing().returning({ id: s.cardSectorMarks.id });
      if (!m) throw unprocessable(`${BOARD_LABELS[body.board]} já está marcado.`);
      await cardEvent(app.db, auth, c, 'sector', `marcou ${BOARD_LABELS[body.board]}${body.reason ? `: ${body.reason}` : ''}`, { board: body.board });
      await notify(app.db, auth, await sectorLeaders(app.db, auth.tenantId, body.board), {
        module: 'atividades', event: 'setor_marcado', title: `${BOARD_LABELS[body.board]} foi marcado num cartão de ${c.board ? BOARD_LABELS[c.board] : 'outro setor'}`,
        body: `${c.ref} · ${c.title}${body.reason ? ` — ${body.reason}` : ''}`, link: boardUrl(body.board), key: `setor:${m.id}`,
      });
      reply.code(201);
      return workView(app.db, auth, c);
    },
  }),
  defineRoute({
    method: 'DELETE', url: '/cards/:type/:id/setores/:board', summary: 'Desmarca o setor (fica no histórico)', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: Card.extend({ board: z.enum(BOARD_KEYS) }),
    handler: async ({ app, auth, params }) => {
      const c = await loadCardCtx(app.db, auth, params.type, params.id);
      if (!c.canEdit) throw forbidden('Só quem pode editar o cartão desmarca setores.');
      const r = await app.db.update(s.cardSectorMarks).set({ removedAt: new Date(), removedBy: auth.userId })
        .where(and(eq(s.cardSectorMarks.cardType, c.type), eq(s.cardSectorMarks.cardId, c.id), eq(s.cardSectorMarks.board, params.board), isNull(s.cardSectorMarks.removedAt))).returning({ id: s.cardSectorMarks.id });
      if (!r.length) throw notFound('Setor não marcado.');
      await cardEvent(app.db, auth, c, 'sector_removed', `desmarcou ${BOARD_LABELS[params.board]}`);
      return workView(app.db, auth, c);
    },
  }),
  defineRoute({
    method: 'GET', url: '/quadros/:board/marcados', summary: 'Cartões de outros setores que marcaram este (dependência externa), em resumo', tag: 'Quadro de Tarefas', anyAuthenticated: true,
    params: z.object({ board: z.enum(BOARD_KEYS) }),
    handler: async ({ app, auth, params }) => {
      const mine = await mySectors(app.db, auth);
      if (!mine.includes(params.board)) throw forbidden(`Só quem é de ${BOARD_LABELS[params.board]} vê os cartões que marcaram o setor.`);
      const marks = await app.db.select().from(s.cardSectorMarks).where(and(eq(s.cardSectorMarks.tenantId, auth.tenantId), eq(s.cardSectorMarks.board, params.board), isNull(s.cardSectorMarks.removedAt))).orderBy(asc(s.cardSectorMarks.createdAt));
      const sums = await summaries(app.db, auth, marks.map((m) => ({ type: m.cardType as CardType, id: m.cardId })));
      const by = marks.length ? await app.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(inArray(s.users.id, marks.map((m) => m.createdBy!).filter(Boolean))) : [];
      return {
        items: marks.map((m) => {
          const card = sums.get(`${m.cardType}:${m.cardId}`);
          return card ? { markId: m.id, reason: m.reason, markedAt: m.createdAt, markedBy: by.find((u) => u.id === m.createdBy)?.name ?? null, card } : null;
        }).filter((x) => x && !x.card.done),
      };
    },
  }),
];
