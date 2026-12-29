/**
 * Entidade do GLPI na conta e no contrato. A conta pode ter uma ou mais entidades; cada contrato, no máximo uma
 * (quando o contrato é atendido numa entidade própria). Os chamados dessas entidades são lidos do GLPI e aparecem
 * na conta, no contrato e no painel do Sucesso do Cliente. Vincular não abre nem altera nada no GLPI.
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { entityTicketSummary } from '@isp/domain';
import { defineRoute, IdParams, type RouteDef } from '../http/route';
import { notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { ownerScope } from '../services/scope';
import { audit } from '../services/audit';
import { ENTITY_SYSTEM } from '../services/glpiOpen';
import { linkedEntities, syncEntityTickets } from '../services/glpiEntity';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const todayIso = () => new Date().toISOString().slice(0, 10);
const P2 = z.object({ id: z.string().uuid(), linkId: z.string().uuid() });

async function contactOr404(db: DbOrTx, auth: AuthContext, id: string) {
  const [c] = await db.select({ id: s.contacts.id, name: s.contacts.name }).from(s.contacts)
    .where(and(eq(s.contacts.id, id), ownerScope(auth, 'clientes', { tenantId: s.contacts.tenantId, ownerId: s.contacts.ownerId, deletedAt: s.contacts.deletedAt }))).limit(1);
  if (!c) throw notFound('Conta não encontrada.');
  return c;
}

async function view(db: DbOrTx, auth: AuthContext, contactId: string, q: { contractId?: string; from?: string; to?: string }) {
  const links = await linkedEntities(db, auth.tenantId, [contactId]);
  const contracts = links.some((l) => l.contractId) ? await db.select({ id: s.contracts.id, code: s.contracts.code }).from(s.contracts).where(inArray(s.contracts.id, links.filter((l) => l.contractId).map((l) => l.contractId!))) : [];
  const code = new Map(contracts.map((c) => [c.id, c.code]));
  // no contrato: a entidade do contrato; sem ela, as da conta. Na conta: todas.
  const scoped = q.contractId ? (links.filter((l) => l.contractId === q.contractId).length ? links.filter((l) => l.contractId === q.contractId) : links.filter((l) => !l.contractId)) : links;
  const ids = [...new Set(scoped.map((l) => l.entityId))];
  const tickets = ids.length ? await db.select().from(s.glpiEntityTickets).where(and(eq(s.glpiEntityTickets.tenantId, auth.tenantId), inArray(s.glpiEntityTickets.entityId, ids))).orderBy(desc(s.glpiEntityTickets.openedAt)).limit(300) : [];
  const sync = ids.length ? await db.select().from(s.glpiEntitySync).where(and(eq(s.glpiEntitySync.tenantId, auth.tenantId), inArray(s.glpiEntitySync.entityId, ids))) : [];
  const from = q.from ?? `${todayIso().slice(0, 7)}-01`, to = q.to ?? todayIso();
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  return {
    links: links.map((l) => ({ id: l.id, entityId: l.entityId, entityName: l.entityName, contractId: l.contractId, contractCode: l.contractId ? code.get(l.contractId) ?? null : null, createdAt: l.createdAt })),
    scope: { contractId: q.contractId ?? null, entityIds: ids, usingAccountEntities: !!q.contractId && !links.some((l) => l.contractId === q.contractId) },
    period: { from, to },
    summary: entityTicketSummary(tickets.map((t) => ({ status: t.status, openedAt: t.openedAt.toISOString(), dueSolveAt: iso(t.dueSolveAt), solvedAt: iso(t.solvedAt), closedAt: iso(t.closedAt) })), from, to),
    tickets: tickets.slice(0, 100).map((t) => ({ id: t.id, glpiId: t.glpiId, entityName: t.entityName, title: t.title, categoryName: t.categoryName, status: t.status, priority: t.priority, openedAt: t.openedAt, dueSolveAt: t.dueSolveAt, solvedAt: t.solvedAt, closedAt: t.closedAt })),
    sync: { lastSyncAt: sync.length ? sync.map((x) => x.lastSyncAt).filter(Boolean).sort()[0] ?? null : null, errors: sync.filter((x) => x.lastError).map((x) => ({ entityId: x.entityId, error: x.lastError })) },
  };
}

export const glpiEntityRoutes: RouteDef<any, any, any>[] = [
  defineRoute({
    method: 'GET', url: '/contacts/:id/glpi-entities', summary: 'Entidades do GLPI da conta (e dos contratos dela) e os chamados lidos dessas entidades, com o resumo do período', tag: 'GLPI', module: 'clientes', params: IdParams,
    query: z.object({ contractId: z.string().uuid().optional(), from: isoDate.optional(), to: isoDate.optional() }),
    handler: async ({ app, auth, params, query }) => { await contactOr404(app.db, auth, params.id); return view(app.db, auth, params.id, query); },
  }),
  defineRoute({
    method: 'POST', url: '/contacts/:id/glpi-entities', summary: 'Vincula uma entidade do GLPI à conta ou a um contrato dela (o contrato fica com uma só) e lê os chamados dela', tag: 'GLPI', module: 'clientes', params: IdParams,
    body: z.object({ entityId: z.number().int().min(0).max(2_000_000_000), entityName: z.string().trim().max(300).nullable().default(null), contractId: z.string().uuid().nullable().default(null) }),
    handler: async ({ app, auth, params, body, req, reply }) => {
      const link = await app.db.transaction(async (tx) => {
        const c = await contactOr404(tx, auth, params.id);
        if (body.contractId) {
          const [ct] = await tx.select({ id: s.contracts.id }).from(s.contracts).where(and(eq(s.contracts.id, body.contractId), eq(s.contracts.tenantId, auth.tenantId), eq(s.contracts.contactId, c.id))).limit(1);
          if (!ct) throw unprocessable('Este contrato não é desta conta.');
          // o contrato fica com uma entidade só: a anterior sai (fica no histórico)
          await tx.update(s.glpiEntityLinks).set({ removedAt: new Date(), removedBy: auth.userId })
            .where(and(eq(s.glpiEntityLinks.tenantId, auth.tenantId), eq(s.glpiEntityLinks.contractId, ct.id), isNull(s.glpiEntityLinks.removedAt)));
        } else {
          const [dup] = await tx.select({ id: s.glpiEntityLinks.id }).from(s.glpiEntityLinks)
            .where(and(eq(s.glpiEntityLinks.tenantId, auth.tenantId), eq(s.glpiEntityLinks.contactId, c.id), eq(s.glpiEntityLinks.entityId, body.entityId), isNull(s.glpiEntityLinks.contractId), isNull(s.glpiEntityLinks.removedAt))).limit(1);
          if (dup) throw unprocessable('Esta entidade já está vinculada à conta.');
          // a primeira entidade da conta vira a padrão ao abrir chamado (como acontece ao abrir o primeiro chamado)
          const [cu] = await tx.select({ id: s.customers.id }).from(s.customers).where(and(eq(s.customers.tenantId, auth.tenantId), eq(s.customers.contactId, c.id))).limit(1);
          if (cu) {
            const [has] = await tx.select({ id: s.customerExternalIds.id }).from(s.customerExternalIds).where(and(eq(s.customerExternalIds.tenantId, auth.tenantId), eq(s.customerExternalIds.customerId, cu.id), eq(s.customerExternalIds.system, ENTITY_SYSTEM))).limit(1);
            if (!has) await tx.insert(s.customerExternalIds).values({ tenantId: auth.tenantId, customerId: cu.id, system: ENTITY_SYSTEM, externalId: String(body.entityId) }).onConflictDoNothing();
          }
        }
        const [l] = await tx.insert(s.glpiEntityLinks).values({ tenantId: auth.tenantId, contactId: c.id, contractId: body.contractId, entityId: body.entityId, entityName: body.entityName, createdBy: auth.userId }).returning();
        return l!;
      });
      await audit(app.db, req, { action: 'glpi.entity_link', entityType: 'contact', entityId: params.id, metadata: { entityId: body.entityId, contractId: body.contractId } });
      // lê os chamados agora; se o GLPI não responder, o vínculo fica e a rotina tenta de novo
      let warning: string | null = null;
      try { await syncEntityTickets(app.db, auth.tenantId, body.entityId); } catch (e) { warning = `Vínculo salvo, mas a leitura dos chamados falhou agora: ${(e as Error).message}`.slice(0, 300); }
      reply.code(201);
      return { id: link.id, warning };
    },
  }),
  defineRoute({
    method: 'DELETE', url: '/contacts/:id/glpi-entities/:linkId', summary: 'Desvincula a entidade do GLPI da conta ou do contrato (fica no histórico; os chamados lidos não são apagados)', tag: 'GLPI', module: 'clientes', params: P2,
    handler: async ({ app, auth, params, req }) => {
      await contactOr404(app.db, auth, params.id);
      const [l] = await app.db.update(s.glpiEntityLinks).set({ removedAt: new Date(), removedBy: auth.userId })
        .where(and(eq(s.glpiEntityLinks.id, params.linkId), eq(s.glpiEntityLinks.tenantId, auth.tenantId), eq(s.glpiEntityLinks.contactId, params.id), isNull(s.glpiEntityLinks.removedAt))).returning();
      if (!l) throw notFound('Vínculo não encontrado.');
      await audit(app.db, req, { action: 'glpi.entity_unlink', entityType: 'contact', entityId: params.id, metadata: { entityId: l.entityId, contractId: l.contractId } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/contacts/:id/glpi-entities/sync', summary: 'Lê agora os chamados das entidades do GLPI desta conta', tag: 'GLPI', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => {
      await contactOr404(app.db, auth, params.id);
      const ids = [...new Set((await linkedEntities(app.db, auth.tenantId, [params.id])).map((l) => l.entityId))];
      if (!ids.length) throw unprocessable('Vincule uma entidade do GLPI antes.');
      const out: { entityId: number; read?: number; error?: string }[] = [];
      for (const id of ids) { try { out.push({ entityId: id, read: (await syncEntityTickets(app.db, auth.tenantId, id)).read }); } catch (e) { out.push({ entityId: id, error: (e as Error).message.slice(0, 200) }); } }
      return { items: out };
    },
  }),
];
