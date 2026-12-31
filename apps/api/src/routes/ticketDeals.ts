/**
 * Vincular chamado do GLPI (fila dos Dados Planejados) a oportunidades (ADR-149), na web e no celular.
 * Pode vincular quem vê o chamado E a oportunidade. O vínculo é interno do RevOps: nada vai ao GLPI.
 */
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineRoute, type RouteDef } from '../http/route';
import { notFound, unprocessable } from '../http/errors';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { ticketDeals, visibleDeals, visibleQueueTicket } from '../services/dealLinks';

const empty = { deals: [], hidden: 0, count: 0, valueCents: 0 };
const MAX_LINKS = 20;

export const ticketDealRoutes: RouteDef<any, any, any>[] = [
  defineRoute({
    method: 'GET', url: '/chamados-fila/:id/oportunidades', summary: 'Oportunidades vinculadas ao chamado e quanto ele vale para a BK (só as que você vê)', tag: 'Dados Planejados', anyAuthenticated: true,
    params: z.object({ id: z.string().uuid() }),
    handler: async ({ app, auth, params }) => {
      const { r } = await visibleQueueTicket(app.db, auth, params.id);
      return { glpiId: r.glpiId, ...((await ticketDeals(app.db, auth, [r.glpiId])).get(r.glpiId) ?? empty) };
    },
  }),

  defineRoute({
    method: 'POST', url: '/chamados-fila/:id/oportunidades', summary: 'Vincula o chamado a uma oportunidade que você vê (interno; nada vai ao GLPI)', tag: 'Dados Planejados', anyAuthenticated: true,
    params: z.object({ id: z.string().uuid() }),
    body: z.object({ opportunityId: z.string().uuid(), note: z.string().trim().max(300).nullable().default(null) }),
    rateLimit: () => ({ max: 30, timeWindow: '1 minute' }),
    handler: async ({ app, auth, params, body, req, reply }) => {
      const { r } = await visibleQueueTicket(app.db, auth, params.id);
      if (!(await visibleDeals(app.db, auth, [body.opportunityId])).size) throw unprocessable('Oportunidade fora do seu acesso.', [{ path: 'opportunityId', message: 'Você não vê esta oportunidade' }]);
      const n = (await app.db.select({ id: s.glpiTicketOpportunities.id }).from(s.glpiTicketOpportunities).where(and(eq(s.glpiTicketOpportunities.tenantId, auth.tenantId), eq(s.glpiTicketOpportunities.glpiId, r.glpiId)))).length;
      if (n >= MAX_LINKS) throw unprocessable(`O chamado já tem ${MAX_LINKS} oportunidades vinculadas.`);
      const [row] = await app.db.insert(s.glpiTicketOpportunities).values({ tenantId: auth.tenantId, glpiId: r.glpiId, opportunityId: body.opportunityId, note: body.note, createdBy: auth.userId }).onConflictDoNothing().returning({ id: s.glpiTicketOpportunities.id });
      if (row) await audit(app.db, req, { action: 'glpi.ticket_opportunity_link', entityType: 'opportunity', entityId: body.opportunityId, metadata: { glpiId: r.glpiId, queueTicketId: r.id } });
      reply.code(row ? 201 : 200);
      return { glpiId: r.glpiId, ...((await ticketDeals(app.db, auth, [r.glpiId])).get(r.glpiId) ?? empty) };
    },
  }),

  defineRoute({
    method: 'DELETE', url: '/chamados-fila/:id/oportunidades/:opportunityId', summary: 'Desfaz o vínculo do chamado com a oportunidade', tag: 'Dados Planejados', anyAuthenticated: true,
    params: z.object({ id: z.string().uuid(), opportunityId: z.string().uuid() }),
    handler: async ({ app, auth, params, req }) => {
      const { r } = await visibleQueueTicket(app.db, auth, params.id);
      // desvincular também pede ver a oportunidade: quem não a vê não sabe o que está removendo
      if (!(await visibleDeals(app.db, auth, [params.opportunityId])).size) throw notFound('Vínculo não encontrado.');
      const del = await app.db.delete(s.glpiTicketOpportunities).where(and(eq(s.glpiTicketOpportunities.tenantId, auth.tenantId), eq(s.glpiTicketOpportunities.glpiId, r.glpiId), eq(s.glpiTicketOpportunities.opportunityId, params.opportunityId))).returning({ id: s.glpiTicketOpportunities.id });
      if (!del.length) throw notFound('Vínculo não encontrado.');
      await audit(app.db, req, { action: 'glpi.ticket_opportunity_unlink', entityType: 'opportunity', entityId: params.opportunityId, metadata: { glpiId: r.glpiId, queueTicketId: r.id } });
      return { glpiId: r.glpiId, ...((await ticketDeals(app.db, auth, [r.glpiId])).get(r.glpiId) ?? empty) };
    },
  }),

  defineRoute({
    method: 'GET', url: '/opportunities/:id/chamados', summary: 'Chamados do GLPI vinculados à oportunidade (só os que você vê na fila)', tag: 'Oportunidades', module: 'oportunidades',
    params: z.object({ id: z.string().uuid() }),
    handler: async ({ app, auth, params }) => {
      if (!(await visibleDeals(app.db, auth, [params.id])).size) throw notFound('Oportunidade não encontrada.');
      const links = await app.db.select({ glpiId: s.glpiTicketOpportunities.glpiId, createdAt: s.glpiTicketOpportunities.createdAt, by: s.users.name, queueId: s.glpiQueueTickets.id, title: s.glpiQueueTickets.title, statusName: s.glpiQueueTickets.statusName })
        .from(s.glpiTicketOpportunities)
        .leftJoin(s.users, eq(s.users.id, s.glpiTicketOpportunities.createdBy))
        .leftJoin(s.glpiQueueTickets, and(eq(s.glpiQueueTickets.tenantId, s.glpiTicketOpportunities.tenantId), eq(s.glpiQueueTickets.glpiId, s.glpiTicketOpportunities.glpiId)))
        .where(and(eq(s.glpiTicketOpportunities.tenantId, auth.tenantId), eq(s.glpiTicketOpportunities.opportunityId, params.id)));
      // título do chamado só para quem vê o chamado na fila
      const items = [] as { glpiId: number; queueId: string | null; title: string | null; statusName: string | null; linkedBy: string | null; linkedAt: Date }[];
      for (const l of links) {
        let visible = false;
        if (l.queueId) visible = await visibleQueueTicket(app.db, auth, l.queueId).then(() => true, () => false);
        items.push({ glpiId: l.glpiId, queueId: visible ? l.queueId : null, title: visible ? l.title : null, statusName: visible ? l.statusName : null, linkedBy: l.by, linkedAt: l.createdAt });
      }
      return { items };
    },
  }),
];
