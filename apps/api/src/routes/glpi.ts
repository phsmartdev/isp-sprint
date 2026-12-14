/** Chamados no GLPI a partir da negociação: abrir, acompanhar, responder e receber o retorno (webhook + releitura). */
import { drainAutomationQueue } from '../services/automationQueue';
import { timingSafeEqual } from 'node:crypto';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { GLPI_TEMPLATE_VARS, GLPI_VALIDATION_DECISIONS, normalizeGlpiCatalog, glpiBody, glpiOpen, glpiStatusLabel, glpiTicketErrors, glpiTicketUrl, glpiValidationError, glpiValidationHeader, pendingValidations, webhookTicketId } from '@isp/domain';
import { defineRoute, IdParams } from '../http/route';
import { AppError, forbidden, notFound, unauthorized, unprocessable } from '../http/errors';
import { level } from '../services/scope';
import * as s from '../db/schema';
import type { DB } from '../db/client';
import { audit } from '../services/audit';
import { loadOpportunity } from '../services/opportunities';
import { integrationRow, logEvent } from '../services/integrations';
import { ENTITY_SYSTEM, assertTicketAccess, glpiContext, glpiTemplates, openGlpiTicket, viaGlpi, type GlpiOrigin } from '../services/glpiOpen';
import { GLPI_CHUNK_BYTES, GLPI_UPLOAD_MAX_FILES, createUpload, maxUploadBytes, putChunk } from '../services/glpiUploads';
import { GlpiV1Error, glpiReadCatalog } from '../services/glpi';
import { GLPI_SLA_HOURS, glpiSlaTaskTitle, crcAnswer, GlpiError, glpiAnswerValidation, glpiCategories, glpiConfig, glpiCreateTicket, glpiEntities, glpiFollowup, glpiGroups, syncTicket, validWebhookSignature, type GlpiCfg } from '../services/glpi';

const TicketParams = z.object({ id: z.string().uuid('ID inválido') });
const HookParams = z.object({ token: z.string().min(20).max(64) });
const Search = z.object({ q: z.string().trim().max(80).optional() });

async function ticketFor(app: { db: DB }, auth: Parameters<typeof loadOpportunity>[1], id: string) {
  const [t] = await app.db.select().from(s.glpiTickets).where(and(eq(s.glpiTickets.id, id), eq(s.glpiTickets.tenantId, auth.tenantId))).limit(1);
  if (!t) throw notFound('Chamado não encontrado.');
  await assertTicketAccess(app.db, auth, t); // visibilidade da origem (oportunidade, conta, orçamento) vale para o chamado
  return { t };
}

/** Campos da abertura (oportunidade, conta, orçamento ou interno). Sem entidade = chamado interno da própria empresa. */
const OpenFields = {
  entityId: z.number().int().min(0).nullable().optional(), entityName: z.string().trim().max(300).nullable().optional(),
  categoryId: z.number().int().positive().nullable().optional(), categoryName: z.string().trim().max(300).nullable().optional(),
  groupId: z.number().int().positive().nullable().optional(), groupName: z.string().trim().max(300).nullable().optional(),
  type: z.number().int(), urgency: z.number().int(), title: z.string().trim().max(250), content: z.string().trim().max(20_000),
  rememberEntity: z.boolean().default(true), templateId: z.string().uuid().nullable().optional(),
  files: z.array(z.object({ name: z.string().trim().min(1).max(200), mime: z.string().max(150).default('application/octet-stream'), base64: z.string().min(1).max(14_500_000) })).max(10).default([]),
  budgetDocumentIds: z.array(z.string().uuid()).max(10).default([]),
  uploadIds: z.array(z.string().uuid()).max(20).default([]),
  /** "Para faturamento": a demanda entra nas entregas da Execução do contrato da conta */
  billable: z.boolean().default(false),
};
const Origin = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('oportunidade'), id: z.string().uuid() }),
  z.object({ kind: z.literal('conta'), id: z.string().uuid() }),
  z.object({ kind: z.literal('orcamento'), id: z.string().uuid(), payableId: z.string().uuid().nullable().optional() }),
  z.object({ kind: z.literal('interno') }),
]);
/** Chamado para a tela: situação, retornos e anexos. */
async function ticketsView(db: DB, tenantId: string, rows: { t: typeof s.glpiTickets.$inferSelect; openedByName: string }[]) {
  const ids = rows.map((r) => r.t.id);
  const events = ids.length ? await db.select({ e: s.glpiTicketEvents, actorName: s.users.name }).from(s.glpiTicketEvents).leftJoin(s.users, eq(s.users.id, s.glpiTicketEvents.actorId)).where(inArray(s.glpiTicketEvents.ticketId, ids)).orderBy(asc(s.glpiTicketEvents.occurredAt), asc(s.glpiTicketEvents.createdAt)) : [];
  const atts = ids.length ? await db.select({ ticketId: s.glpiTicketAttachments.ticketId, name: s.glpiTicketAttachments.name, size: s.glpiTicketAttachments.size, glpiDocumentId: s.glpiTicketAttachments.glpiDocumentId, error: s.glpiTicketAttachments.error, status: s.glpiTicketAttachments.status }).from(s.glpiTicketAttachments).where(inArray(s.glpiTicketAttachments.ticketId, ids)) : [];
  const r = await integrationRow(db, tenantId, 'glpi');
  const base = r.config.baseUrl ?? null;
  return rows.map(({ t, openedByName }) => ({
    id: t.id, glpiId: t.glpiId, title: t.title, entityName: t.entityName, categoryName: t.categoryName, groupName: t.groupName, type: t.type, urgency: t.urgency,
    origin: t.origin, internal: t.internal, opportunityId: t.opportunityId, budgetLineId: t.budgetLineId, billable: t.billable,
    status: t.status, statusName: t.statusName ?? glpiStatusLabel(t.status), open: glpiOpen(t.status), solvedAt: t.solvedAt, closedAt: t.closedAt,
    lastSyncAt: t.lastSyncAt, syncError: t.syncError, unseen: t.unseen, openedByName, createdAt: t.createdAt, url: base ? glpiTicketUrl(base, t.glpiId) : null,
    attachments: atts.filter((a) => a.ticketId === t.id).map(({ ticketId: _t, ...a }) => a),
    events: events.filter((x) => x.e.ticketId === t.id && !(x.e.kind === 'Validation' && x.e.validationId == null)).map(({ e, actorName }) => ({ id: e.id, kind: e.kind, direction: e.direction, author: e.direction === 'saida' ? actorName : e.author, text: e.text, isPrivate: e.isPrivate, occurredAt: e.occurredAt, validationId: e.validationId, validationStatus: e.validationStatus })),
  }));
}
const TemplateBody = z.object({
  name: z.string().trim().min(3).max(120), purpose: z.enum(['pagamento', 'geral']).default('geral'), title: z.string().trim().min(3).max(250), content: z.string().trim().min(10).max(20_000),
  categoryId: z.number().int().positive().nullable().optional(), categoryName: z.string().trim().max(300).nullable().optional(),
  groupId: z.number().int().positive().nullable().optional(), groupName: z.string().trim().max(300).nullable().optional(),
  type: z.number().int().default(2), urgency: z.number().int().min(1).max(5).default(3), entityMode: z.enum(['interno', 'cliente', 'escolher']).default('interno'), active: z.boolean().default(true),
});

export const glpiRoutes = [
  defineRoute({
    method: 'POST', url: '/glpi/uploads', summary: 'Começa o envio de um anexo grande para o GLPI (depois vêm as partes de 8 MB)', tag: 'GLPI', anyAuthenticated: true,
    body: z.object({ name: z.string().trim().min(1).max(200), mime: z.string().max(150).default('application/octet-stream'), size: z.number().int().min(0).max(4096 * 1024 * 1024) }),
    handler: async ({ app, auth, body, reply }) => { reply.code(201); return createUpload(app.db, auth, body); },
  }),
  defineRoute({
    method: 'PUT', url: '/glpi/uploads/:id/chunks/:n', bodyLimit: GLPI_CHUNK_BYTES + 1024, summary: 'Uma parte (8 MB) do anexo, em binário (application/octet-stream)', tag: 'GLPI', anyAuthenticated: true,
    params: z.object({ id: z.string().uuid(), n: z.coerce.number().int().min(0).max(1000) }),
    handler: async ({ app, auth, params, req }) => {
      const b = req.body as unknown;
      if (!Buffer.isBuffer(b)) throw unprocessable('Envie a parte como application/octet-stream.');
      return putChunk(app.db, auth, params.id, params.n, b);
    },
  }),
  defineRoute({
    method: 'GET', url: '/glpi/catalog', summary: 'Catálogo de serviços do GLPI (formulários por categoria, com perguntas), na última leitura', tag: 'GLPI', anyAuthenticated: true,
    handler: async ({ app, auth }) => {
      const [snap] = await app.db.select({ s: s.glpiCatalogSnapshots, by: s.users.name }).from(s.glpiCatalogSnapshots).leftJoin(s.users, eq(s.users.id, s.glpiCatalogSnapshots.fetchedBy)).where(eq(s.glpiCatalogSnapshots.tenantId, auth.tenantId)).orderBy(desc(s.glpiCatalogSnapshots.createdAt)).limit(1);
      if (!snap) return { catalog: null, fetchedAt: null, fetchedBy: null, errors: [], raw: null };
      const counts = Object.fromEntries(Object.entries(snap.s.data).map(([k, v]) => [k, v.length]));
      return { catalog: normalizeGlpiCatalog(snap.s.data), fetchedAt: snap.s.createdAt, fetchedBy: snap.by, errors: snap.s.errors, counts };
    },
  }),
  defineRoute({
    method: 'POST', url: '/admin/glpi/catalog/sync', summary: 'Lê o catálogo de serviços do GLPI agora (formulários, categorias, seções, perguntas e destinos, pela API REST)', tag: 'GLPI', module: 'configuracoes', min: 'total',
    handler: async ({ app, auth, req }) => {
      const c = await glpiConfig(app.db, auth.tenantId);
      let r: Awaited<ReturnType<typeof glpiReadCatalog>>;
      try { r = await glpiReadCatalog(c); } catch (e) { if (e instanceof GlpiV1Error) throw new AppError(502, 'Falha no GLPI', e.message); throw e; }
      await app.db.insert(s.glpiCatalogSnapshots).values({ tenantId: auth.tenantId, fetchedBy: auth.userId, data: r.data, errors: r.errors });
      const cat = normalizeGlpiCatalog(r.data);
      await audit(app.db, req, { action: 'glpi.catalog_sync', entityType: 'tenant', entityId: auth.tenantId, metadata: { forms: cat.forms.length, categories: cat.categories.length, errors: r.errors.length } });
      return { forms: cat.forms.length, active: cat.forms.filter((f) => f.active).length, categories: cat.categories.length, errors: r.errors };
    },
  }),

  defineRoute({
    method: 'GET', url: '/glpi/templates', summary: 'Modelos de chamado do GLPI (ex.: Pagamento de orçamento), com as variáveis', tag: 'GLPI', anyAuthenticated: true,
    query: z.object({ purpose: z.enum(['pagamento', 'geral']).optional(), all: z.coerce.boolean().optional() }),
    handler: async ({ app, auth, query }) => {
      const items = await glpiTemplates(app.db, auth.tenantId, query.purpose);
      const all = query.all && auth.access.configuracoes === 'total' ? await app.db.select().from(s.glpiTicketTemplates).where(eq(s.glpiTicketTemplates.tenantId, auth.tenantId)).orderBy(s.glpiTicketTemplates.name) : items;
      return { items: all, vars: GLPI_TEMPLATE_VARS };
    },
  }),
  defineRoute({
    method: 'POST', url: '/admin/glpi/templates', summary: 'Cria modelo de chamado do GLPI', tag: 'GLPI', module: 'configuracoes', min: 'total', body: TemplateBody,
    handler: async ({ app, auth, body, req, reply }) => {
      const [t] = await app.db.insert(s.glpiTicketTemplates).values({ tenantId: auth.tenantId, ...body, createdBy: auth.userId }).returning();
      await audit(app.db, req, { action: 'glpi.template_create', entityType: 'glpi_template', entityId: t!.id, metadata: { name: body.name } });
      reply.code(201);
      return t;
    },
  }),
  defineRoute({
    method: 'PATCH', url: '/admin/glpi/templates/:id', summary: 'Altera (ou desativa) modelo de chamado do GLPI', tag: 'GLPI', module: 'configuracoes', min: 'total', params: IdParams, body: TemplateBody.partial(),
    handler: async ({ app, auth, params, body, req }) => {
      const [t] = await app.db.update(s.glpiTicketTemplates).set({ ...body, updatedAt: new Date() }).where(and(eq(s.glpiTicketTemplates.id, params.id), eq(s.glpiTicketTemplates.tenantId, auth.tenantId))).returning();
      if (!t) throw notFound('Modelo não encontrado.');
      await audit(app.db, req, { action: 'glpi.template_update', entityType: 'glpi_template', entityId: t.id, metadata: { changed: Object.keys(body) } });
      return t;
    },
  }),
  defineRoute({
    method: 'GET', url: '/glpi/context', summary: 'Contexto para abrir chamado (variáveis do modelo, entidade já usada, documentos do lançamento do orçamento)', tag: 'GLPI', anyAuthenticated: true,
    query: z.object({ kind: z.enum(['oportunidade', 'conta', 'orcamento', 'interno']), id: z.string().uuid().optional(), payableId: z.string().uuid().optional() }),
    handler: async ({ app, auth, query }) => {
      if (query.kind !== 'interno' && !query.id) throw unprocessable('Informe a origem do chamado.');
      const origin = (query.kind === 'interno' ? { kind: 'interno' } : query.kind === 'orcamento' ? { kind: 'orcamento', id: query.id!, payableId: query.payableId ?? null } : { kind: query.kind, id: query.id! }) as GlpiOrigin;
      const x = await glpiContext(app.db, auth, origin);
      return { vars: x.vars, linked: x.linked, docs: x.docs, maxUploadBytes: await maxUploadBytes(app.db, auth.tenantId), maxFiles: GLPI_UPLOAD_MAX_FILES, chunkBytes: GLPI_CHUNK_BYTES };
    },
  }),
  defineRoute({
    method: 'POST', url: '/glpi-tickets', bodyLimit: 60_000_000, summary: 'Abre chamado no GLPI de uma oportunidade, conta, lançamento do orçamento (pagamento) ou interno; sem entidade = interno; com anexos', tag: 'GLPI', anyAuthenticated: true,
    body: z.object({ origin: Origin, ...OpenFields }),
    handler: async ({ app, auth, body, req, reply }) => {
      const r = await openGlpiTicket(app.db, auth, body);
      await audit(app.db, req, { action: 'glpi.ticket_open', entityType: body.origin.kind === 'oportunidade' ? 'opportunity' : body.origin.kind === 'conta' ? 'contact' : body.origin.kind === 'orcamento' ? 'budget_line' : 'glpi_ticket', entityId: 'id' in body.origin ? body.origin.id : r.id, metadata: { glpiId: r.glpiId, internal: r.internal, attachments: r.attachments, origin: body.origin.kind } });
      reply.code(201);
      return { id: r.id, glpiId: r.glpiId, slaHours: r.slaHours, internal: r.internal, attachments: r.attachments, sending: r.sending, warning: r.warning };
    },
  }),
  defineRoute({
    method: 'GET', url: '/glpi-tickets', summary: 'Chamados do GLPI de uma conta (todas as origens: conta e oportunidades dela), de um lançamento do orçamento ou os internos abertos por mim', tag: 'GLPI', anyAuthenticated: true,
    query: z.object({ contactId: z.string().uuid().optional(), budgetLineId: z.string().uuid().optional(), internal: z.coerce.boolean().optional() }),
    handler: async ({ app, auth, query }) => {
      const base = app.db.select({ t: s.glpiTickets, openedByName: s.users.name }).from(s.glpiTickets).innerJoin(s.users, eq(s.users.id, s.glpiTickets.openedBy));
      let rows: { t: typeof s.glpiTickets.$inferSelect; openedByName: string }[] = [];
      if (query.contactId) {
        await glpiContext(app.db, auth, { kind: 'conta', id: query.contactId });
        rows = await base.where(and(eq(s.glpiTickets.tenantId, auth.tenantId), eq(s.glpiTickets.contactId, query.contactId))).orderBy(desc(s.glpiTickets.createdAt)).limit(200);
      } else if (query.budgetLineId) {
        await glpiContext(app.db, auth, { kind: 'orcamento', id: query.budgetLineId });
        rows = await base.where(and(eq(s.glpiTickets.tenantId, auth.tenantId), eq(s.glpiTickets.budgetLineId, query.budgetLineId))).orderBy(desc(s.glpiTickets.createdAt)).limit(200);
      } else {
        rows = await base.where(and(eq(s.glpiTickets.tenantId, auth.tenantId), eq(s.glpiTickets.internal, true), eq(s.glpiTickets.openedBy, auth.userId))).orderBy(desc(s.glpiTickets.createdAt)).limit(200);
      }
      return { items: await ticketsView(app.db, auth.tenantId, rows) };
    },
  }),

  defineRoute({
    method: 'GET', url: '/glpi/status', summary: 'A integração com o GLPI está pronta para abrir chamados?', tag: 'GLPI', anyAuthenticated: true,
    handler: async ({ app, auth }) => {
      const r = await integrationRow(app.db, auth.tenantId, 'glpi');
      try { const c = await glpiConfig(app.db, auth.tenantId); return { ready: true, baseUrl: c.baseUrl, message: null }; }
      catch (e) { return { ready: false, baseUrl: null, message: r.enabled ? (e as Error).message : 'A integração com o GLPI ainda não foi ligada pela gerência.' }; }
    },
  }),
  defineRoute({
    method: 'GET', url: '/glpi/entities', summary: 'Entidades do GLPI (busca por nome) e a já vinculada ao cliente da oportunidade', tag: 'GLPI', anyAuthenticated: true,
    query: Search.extend({ opportunityId: z.string().uuid().optional() }),
    handler: async ({ app, auth, query }) => {
      const c = await glpiConfig(app.db, auth.tenantId);
      let linked: { id: number; name: string | null } | null = null;
      if (query.opportunityId) {
        const opp = await loadOpportunity(app.db, auth, query.opportunityId);
        if (opp.customerId) {
          const [x] = await app.db.select().from(s.customerExternalIds).where(and(eq(s.customerExternalIds.tenantId, auth.tenantId), eq(s.customerExternalIds.customerId, opp.customerId), eq(s.customerExternalIds.system, ENTITY_SYSTEM))).limit(1);
          if (x) {
            const [last] = await app.db.select({ name: s.glpiTickets.entityName }).from(s.glpiTickets).where(and(eq(s.glpiTickets.tenantId, auth.tenantId), eq(s.glpiTickets.entityId, Number(x.externalId)))).orderBy(desc(s.glpiTickets.createdAt)).limit(1);
            linked = { id: Number(x.externalId), name: last?.name ?? null };
          }
        }
      }
      const items = await viaGlpi(() => glpiEntities(c, query.q));
      return { linked, items: items.map((e) => ({ id: e.id, name: e.completename || e.name })) };
    },
  }),
  defineRoute({
    method: 'GET', url: '/glpi/categories', summary: 'Categorias de chamado do GLPI', tag: 'GLPI', anyAuthenticated: true, query: Search,
    handler: async ({ app, auth, query }) => {
      const c = await glpiConfig(app.db, auth.tenantId);
      return { items: (await viaGlpi(() => glpiCategories(c, query.q))).map((e) => ({ id: e.id, name: e.completename || e.name })) };
    },
  }),
  defineRoute({
    method: 'GET', url: '/glpi/groups', summary: 'Grupos técnicos do GLPI (para atribuir o chamado)', tag: 'GLPI', anyAuthenticated: true, query: Search,
    handler: async ({ app, auth, query }) => {
      const c = await glpiConfig(app.db, auth.tenantId);
      return { items: (await viaGlpi(() => glpiGroups(c, query.q))).map((e) => ({ id: e.id, name: e.completename || e.name })) };
    },
  }),

  defineRoute({
    method: 'GET', url: '/opportunities/:id/glpi-tickets', summary: 'Chamados do GLPI abertos nesta oportunidade, com os retornos', tag: 'GLPI', module: 'oportunidades', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const opp = await loadOpportunity(app.db, auth, params.id);
      const rows = await app.db.select({ t: s.glpiTickets, openedByName: s.users.name }).from(s.glpiTickets).innerJoin(s.users, eq(s.users.id, s.glpiTickets.openedBy))
        .where(and(eq(s.glpiTickets.tenantId, auth.tenantId), eq(s.glpiTickets.opportunityId, opp.id))).orderBy(desc(s.glpiTickets.createdAt));
      // quem é dono da oportunidade (ou abriu o chamado) "viu" os retornos ao abrir a aba
      const mine = rows.filter((x) => x.t.unseen > 0 && (opp.ownerId === auth.userId || x.t.openedBy === auth.userId)).map((x) => x.t.id);
      if (mine.length) await app.db.update(s.glpiTickets).set({ unseen: 0 }).where(inArray(s.glpiTickets.id, mine));
      return { items: await ticketsView(app.db, auth.tenantId, rows) };
    },
  }),
  defineRoute({
    method: 'GET', url: '/opportunities/:id/glpi-tickets/unseen', summary: 'Quantos retornos do GLPI ainda não foram vistos nesta oportunidade', tag: 'GLPI', module: 'oportunidades', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const opp = await loadOpportunity(app.db, auth, params.id);
      const rows = await app.db.select({ unseen: s.glpiTickets.unseen, status: s.glpiTickets.status }).from(s.glpiTickets).where(and(eq(s.glpiTickets.tenantId, auth.tenantId), eq(s.glpiTickets.opportunityId, opp.id)));
      return { total: rows.length, open: rows.filter((r) => glpiOpen(r.status)).length, unseen: rows.reduce((a, r) => a + r.unseen, 0) };
    },
  }),
  defineRoute({
    method: 'POST', url: '/opportunities/:id/glpi-tickets', summary: 'Abre chamado no GLPI na entidade do cliente, ligado a esta oportunidade', tag: 'GLPI', module: 'oportunidades', params: IdParams,
    body: z.object({
      ...OpenFields,
    }),
    handler: async ({ app, auth, params, body, req, reply }) => {
      const r = await openGlpiTicket(app.db, auth, { ...body, origin: { kind: 'oportunidade', id: params.id } });
      await audit(app.db, req, { action: 'glpi.ticket_open', entityType: 'opportunity', entityId: params.id, metadata: { glpiId: r.glpiId, entityId: body.entityId ?? null, internal: r.internal, attachments: r.attachments } });
      reply.code(201);
      return { id: r.id, glpiId: r.glpiId, slaHours: r.slaHours, warning: r.warning };
    },
  }),
  defineRoute({
    method: 'POST', url: '/glpi-tickets/:id/followups', summary: 'Envia um acompanhamento ao chamado (público ou privado, como no GLPI)', tag: 'GLPI', anyAuthenticated: true, params: TicketParams,
    body: z.object({ text: z.string().trim().min(3).max(10_000), isPrivate: z.boolean().default(false) }),
    handler: async ({ app, auth, params, body, reply }) => {
      const { t } = await ticketFor(app, auth, params.id);
      if (t.status === 6) throw unprocessable('O chamado está fechado no GLPI. Abra um novo chamado se precisar.');
      const c = await glpiConfig(app.db, auth.tenantId);
      const [me] = await app.db.select({ name: s.users.name }).from(s.users).where(eq(s.users.id, auth.userId)).limit(1);
      const f = await viaGlpi(() => glpiFollowup(c, t.glpiId, t.entityId, me?.name ?? 'usuário', body.text, body.isPrivate));
      await app.db.insert(s.glpiTicketEvents).values({ tenantId: auth.tenantId, ticketId: t.id, kind: 'Followup', externalId: `Followup:${f.id}`, direction: 'saida', text: body.text, isPrivate: body.isPrivate, occurredAt: new Date(Math.floor(Date.now() / 1000) * 1000), actorId: auth.userId }).onConflictDoNothing();
      reply.code(201);
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/glpi-tickets/:id/validations/:validationId', summary: 'Aprova ou recusa, a partir da negociação, uma aprovação pedida no GLPI', tag: 'GLPI', anyAuthenticated: true,
    params: z.object({ id: z.string().uuid(), validationId: z.coerce.number().int().positive() }),
    body: z.object({ decision: z.enum(GLPI_VALIDATION_DECISIONS), comment: z.string().trim().max(4000).optional() }),
    handler: async ({ app, auth, params, body, req }) => {
      const { t } = await ticketFor(app, auth, params.id);
      // aprovar é decisão comercial: dono da oportunidade ou quem gerencia oportunidades da equipe; fora de oportunidade, quem abriu
      if (t.opportunityId) {
        const opp = await loadOpportunity(app.db, auth, t.opportunityId);
        if (opp.ownerId !== auth.userId && !['equipe', 'total'].includes(level(auth, 'oportunidades'))) throw forbidden('Só o dono da oportunidade ou a gestão comercial responde aprovações do GLPI.');
      } else if (t.openedBy !== auth.userId && !auth.profiles.some((p) => ['administrador', 'diretoria', 'gerencia'].includes(p))) throw forbidden('Só quem abriu o chamado ou a gestão responde aprovações do GLPI.');
      const err = glpiValidationError(body.decision, body.comment);
      if (err) throw unprocessable(err, [{ path: 'comment', message: err }]);
      const evs = await app.db.select({ validationId: s.glpiTicketEvents.validationId, validationStatus: s.glpiTicketEvents.validationStatus, occurredAt: s.glpiTicketEvents.occurredAt }).from(s.glpiTicketEvents).where(and(eq(s.glpiTicketEvents.ticketId, t.id), eq(s.glpiTicketEvents.validationId, params.validationId)));
      if (!evs.length) throw notFound('Aprovação não encontrada neste chamado.');
      if (!pendingValidations(evs.map((e) => ({ ...e, occurredAt: e.occurredAt.toISOString() }))).length) throw unprocessable('Esta aprovação já foi respondida. Clique em Atualizar para ver a situação atual.');
      const [me] = await app.db.select({ name: s.users.name }).from(s.users).where(eq(s.users.id, auth.userId)).limit(1);
      const approve = body.decision === 'aprovar';
      const html = glpiBody(glpiValidationHeader(approve, me?.name ?? 'usuário'), body.comment ?? '');
      const c = await glpiConfig(app.db, auth.tenantId);
      await viaGlpi(() => glpiAnswerValidation(c, t.glpiId, t.entityId, params.validationId, approve, html));
      // registra a decisão com quem decidiu e o que escreveu; a releitura do GLPI traz o mesmo id e não duplica
      const st = approve ? 3 : 4;
      await app.db.insert(s.glpiTicketEvents).values({ tenantId: auth.tenantId, ticketId: t.id, kind: 'Validation', externalId: `Validation:${params.validationId}:${st}`, direction: 'saida', text: body.comment ?? '', occurredAt: new Date(Math.floor(Date.now() / 1000) * 1000), actorId: auth.userId, validationId: params.validationId, validationStatus: st }).onConflictDoNothing();
      await audit(app.db, req, { action: approve ? 'glpi.validation_approve' : 'glpi.validation_refuse', entityType: t.opportunityId ? 'opportunity' : 'glpi_ticket', entityId: t.opportunityId ?? t.id, metadata: { glpiId: t.glpiId, validationId: params.validationId, comment: body.comment ?? null } });
      return viaGlpi(() => syncTicket(app.db, c, t));
    },
  }),
  defineRoute({
    method: 'POST', url: '/glpi-tickets/:id/sync', summary: 'Relê o chamado no GLPI agora', tag: 'GLPI', anyAuthenticated: true, params: TicketParams,
    handler: async ({ app, auth, params }) => {
      const { t } = await ticketFor(app, auth, params.id);
      const c = await glpiConfig(app.db, auth.tenantId);
      const r = await viaGlpi(() => syncTicket(app.db, c, t));
      await drainAutomationQueue(app.db, app.config, auth.tenantId).catch(() => undefined);
      return r;
    },
  }),
  defineRoute({
    method: 'POST', url: '/admin/integrations/glpi/test', summary: 'Confere endereço, cliente OAuth e usuário de integração do GLPI', tag: 'Integrações', module: 'configuracoes', min: 'total',
    handler: async ({ app, auth }) => {
      let c: GlpiCfg;
      try { c = await glpiConfig(app.db, auth.tenantId, { requireEnabled: false }); } catch (e) { return { ok: false, message: (e as Error).message }; }
      try {
        const ents = await glpiEntities(c);
        const message = `Conectado. O usuário de integração enxerga ${ents.length}${ents.length === 50 ? '+' : ''} entidade(s).`;
        await logEvent(app.db, auth.tenantId, 'glpi', 'recebido', `Teste de conexão: ${message}`);
        return { ok: true, message };
      } catch (e) {
        await logEvent(app.db, auth.tenantId, 'glpi', 'erro', `Teste de conexão: ${(e as Error).message}`);
        return { ok: false, message: (e as Error).message };
      }
    },
  }),

  // ------------------------------------------------------------------ webhook do GLPI (público, por código secreto + assinatura)
  defineRoute({
    method: 'GET', url: '/hooks/glpi/:token', summary: 'Validação do endereço pelo GLPI (desafio crc_token)', tag: 'Integrações', public: true, params: HookParams,
    query: z.object({ crc_token: z.string().max(200).optional() }),
    handler: async ({ app, params, query, reply }) => {
      const r = await hookIntegration(app, params.token);
      const secret = await webhookSecret(app, r.tenantId);
      if (!query.crc_token || !secret) throw unauthorized();
      return reply.type('text/plain').send(crcAnswer(query.crc_token, secret));
    },
  }),
  defineRoute({
    method: 'POST', url: '/hooks/glpi/:token', summary: 'Aviso do GLPI (chamado, acompanhamento, solução ou tarefa criados/alterados)', tag: 'Integrações', public: true, params: HookParams,
    handler: async ({ app, params, req }) => {
      const r = await hookIntegration(app, params.token);
      const secret = await webhookSecret(app, r.tenantId);
      const raw = req.rawBody ?? '';
      const sig = req.headers['x-glpi-signature'];
      const ts = req.headers['x-glpi-timestamp'];
      if (!secret || !validWebhookSignature(raw, typeof ts === 'string' ? ts : undefined, typeof sig === 'string' ? sig : undefined, secret)) {
        await logEvent(app.db, r.tenantId, 'glpi', 'erro', 'Aviso recusado: assinatura ausente ou inválida.');
        throw unauthorized();
      }
      let payload: unknown = null;
      try { payload = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch { payload = null; }
      const glpiId = webhookTicketId(payload);
      if (!glpiId) return { ok: true, ignored: 'sem chamado' };
      const [t] = await app.db.select().from(s.glpiTickets).where(and(eq(s.glpiTickets.tenantId, r.tenantId), eq(s.glpiTickets.glpiId, glpiId))).limit(1);
      if (!t) return { ok: true, ignored: 'chamado não aberto pelo CRM' };
      try {
        const c = await glpiConfig(app.db, r.tenantId);
        const res = await syncTicket(app.db, c, t);
        await drainAutomationQueue(app.db, app.config, r.tenantId).catch(() => undefined);
        await logEvent(app.db, r.tenantId, 'glpi', 'recebido', `Chamado #${glpiId}: ${res.added} retorno(s) novo(s).`);
        return { ok: true, ...res };
      } catch (e) {
        await logEvent(app.db, r.tenantId, 'glpi', 'erro', `Chamado #${glpiId}: ${(e as Error).message}`);
        return { ok: false };
      }
    },
  }),
];

async function hookIntegration(app: { db: DB }, token: string) {
  const [r] = await app.db.select().from(s.integrations).where(and(eq(s.integrations.kind, 'glpi'), eq(s.integrations.webhookToken, token))).limit(1);
  if (!r || !sameLen(r.webhookToken, token)) throw notFound('Endereço de integração inválido.');
  return r;
}
const sameLen = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
async function webhookSecret(app: { db: DB }, tenantId: string) {
  try { return (await glpiConfig(app.db, tenantId, { requireEnabled: true })).webhookSecret; } catch { return null; }
}
