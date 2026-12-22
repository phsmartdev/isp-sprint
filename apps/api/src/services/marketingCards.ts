import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { MktPriority } from '@isp/domain';
import type { AuthContext } from '../http/context';
import type { DB, DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { actionLinks } from '../db/seo';
import { AppError, unprocessable } from '../http/errors';
import { usersWithModule } from './moduleAccess';

export type ActionLink = { cardId: string; code: number; column: string; title: string; doneAt: string | null; createdAt: string; baseline: Record<string, unknown> };
/** Última tarefa ligada a cada origem. Tarefa arquivada não conta. */
export async function linksOf(db: DbOrTx, tenantId: string, origin: string, keys?: string[]): Promise<Map<string, ActionLink>> {
  if (keys && !keys.length) return new Map(); const c = s.mktCards, l = actionLinks;
  const rows = await db.selectDistinctOn([l.originKey], { key: l.originKey, cardId: c.id, code: c.code, column: c.column, title: c.title, doneAt: c.completedAt, createdAt: l.createdAt, baseline: l.baseline }).from(l).innerJoin(c, eq(c.id, l.cardId)).where(and(eq(l.tenantId, tenantId), eq(l.origin, origin), isNull(c.archivedAt), keys ? inArray(l.originKey, keys) : undefined)).orderBy(l.originKey, desc(l.createdAt));
  return new Map(rows.map((r) => [r.key, { cardId: r.cardId, code: r.code, column: r.column, title: r.title, doneAt: r.doneAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(), baseline: r.baseline }]));
}
/** Cria a tarefa no backlog do Quadro do Marketing. Planejar na Sprint continua com a liderança, pelas regras do Quadro. */
export async function createLinkedCard(db: DB, auth: AuthContext, v: { origin: string; key: string; title: string; briefing: string; ownerId: string; dueOn: string | null; priority: MktPriority; baseline: Record<string, unknown> }) {
  if (!(await usersWithModule(db, auth.tenantId, 'marketing', 'campanhas')).has(v.ownerId)) throw unprocessable('O responsável precisa ter acesso ao Marketing.', [{ path: 'ownerId', message: 'Pessoa sem acesso ao Marketing' }]);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`mkt-code:${auth.tenantId}`}))`);
    const open = (await linksOf(tx, auth.tenantId, v.origin, [v.key])).get(v.key); if (open && open.column !== 'concluido') throw new AppError(409, 'Já existe', `Já existe a tarefa MKT-${open.code} para isso.`);
    const [{ n, p }] = (await tx.select({ n: sql<number>`coalesce(max(${s.mktCards.code}),0)::int`, p: sql<number>`coalesce(max(${s.mktCards.position}) filter (where ${s.mktCards.column} = 'backlog'),0)::int` }).from(s.mktCards).where(eq(s.mktCards.tenantId, auth.tenantId))) as [{ n: number; p: number }];
    const [c] = await tx.insert(s.mktCards).values({ tenantId: auth.tenantId, code: n + 1, title: v.title, briefing: v.briefing, column: 'backlog', position: p + 1, ownerId: v.ownerId, dueOn: v.dueOn, priority: v.priority, requester: 'Inteligência Digital', createdBy: auth.userId }).returning();
    await tx.insert(s.mktCardEvents).values({ tenantId: auth.tenantId, cardId: c!.id, type: 'criado', text: 'Criada pela Inteligência Digital', actorId: auth.userId });
    await tx.insert(actionLinks).values({ tenantId: auth.tenantId, origin: v.origin, originKey: v.key, cardId: c!.id, baseline: v.baseline, createdBy: auth.userId });
    if (v.ownerId !== auth.userId) await tx.insert(s.userNotifications).values({ tenantId: auth.tenantId, userId: v.ownerId, module: 'marketing', event: 'mkt_atribuida', title: `Nova tarefa de Marketing para você: ${c!.title}`.slice(0, 200), body: `MKT-${c!.code} · ${c!.title}`.slice(0, 300), link: `/marketing/quadro?tarefa=${c!.id}`, actorId: auth.userId, dedupeKey: `mkt:mkt_atribuida:${c!.id}` }).onConflictDoNothing();
    return { id: c!.id, code: c!.code };
  });
}
