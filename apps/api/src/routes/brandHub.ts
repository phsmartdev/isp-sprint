import { randomBytes } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { defineRoute, IdParams } from '../http/route';
import { forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import * as s from '../db/schema';
import { studioEntries as e } from '../db/marketingStudio';
import { accessEvents as events, accessLinks as links, accessVisitors as visitors } from '../db/marketingAccess';
import { audit } from '../services/audit';
import { active, closedPage, cookieName, coverOf, findLink, findVisitor, gatePage, hubAsset, hubPage, HUB_CSP, identityOf, linkMaterial, linkMaterials, sessionHash, TOKEN } from '../services/brandHub';

const M = { tag: 'Marketing Studio', module: 'campanhas' as const };
const human = (a: AuthContext) => { if (a.sessionId.startsWith('api:') || a.sessionId.startsWith('mcp:')) throw forbidden('Esta ação exige sessão humana.'); };
/** "abc.../arquivo/1" → código do link + caminho; sem código, vale o link principal. */
function split(path: string) { const [first = '', ...rest] = path.split('/'); return TOKEN.test(first) ? { token: first, rest: rest.join('/'), base: `/brandhub/${first}/` } : { token: null, rest: path, base: '/brandhub/' }; }
const html = (reply: FastifyReply, status: number, body: string) => reply.code(status).type('text/html; charset=utf-8').send(body);

async function serve(app: FastifyInstance, req: FastifyRequest, reply: FastifyReply, path: string) {
  const { token, rest, base } = split(path);
  reply.header('Content-Security-Policy', HUB_CSP).header('X-Content-Type-Options', 'nosniff').header('Referrer-Policy', 'no-referrer').header('X-Frame-Options', 'DENY').header('X-Robots-Tag', 'noindex, nofollow');
  const asset = hubAsset(rest);
  if (asset) return reply.header('Cache-Control', 'public, max-age=300').type(asset.type).send(asset.body);
  const link = await findLink(app.db, token);
  if (!link) return html(reply, 404, closedPage(base));
  const visitor = link.mode === 'restrito' ? await findVisitor(app.db, link, req.cookies[cookieName(link)]) : null;
  if (link.mode === 'restrito' && !visitor) return rest ? html(reply, 403, gatePage(link, base)) : html(reply, 200, gatePage(link, base));
  const log = (kind: 'acesso' | 'download', entry?: { id: string; revision: number }) => app.db.insert(events).values({ tenantId: link.tenantId, linkId: link.id, visitorId: visitor?.id ?? null, entryId: entry?.id ?? null, revision: entry?.revision ?? null, kind });
  if (!rest) {
    await log('acesso'); if (visitor) await app.db.update(visitors).set({ lastSeenAt: new Date() }).where(eq(visitors.id, visitor.id));
    return html(reply, 200, await hubPage(app.db, link, base, visitor));
  }
  const [kind, id = ''] = rest.split('/');
  if (!z.string().uuid().safeParse(id).success) return html(reply, 404, closedPage(base));
  if (kind === 'capa') { const c = await coverOf(app.db, link, id); return c ? reply.header('Cache-Control', 'private, max-age=300').type(c.mime).send(Buffer.from(c.data, 'base64')) : html(reply, 404, closedPage(base)); }
  const row = kind === 'arquivo' ? await linkMaterial(app.db, link, id) : null;
  if (!row || !(row.fileData && row.fileName) && !row.link) return html(reply, 404, closedPage(base));
  // O registro entra antes do envio: um download entregue nunca fica sem rastro.
  await log('download', row);
  if (row.fileData && row.fileName) return reply.type('application/octet-stream').header('Content-Disposition', `attachment; filename="${row.fileName}"`).send(Buffer.from(row.fileData, 'base64'));
  return reply.redirect(row.link!, 302);
}

const Enter = z.object({ name: z.string().trim().min(3, 'Informe seu nome completo.').max(120), org: z.string().trim().min(2, 'Informe o setor ou a secretaria.').max(120), email: z.string().trim().toLowerCase().max(160).optional() });
const LinkBody = z.object({ label: z.string().trim().min(2).max(120), audience: z.enum(['colaborador', 'externo']), mode: z.enum(['direto', 'restrito']), emailDomain: z.string().trim().toLowerCase().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'Use só o domínio, por exemplo bktele.com.br.').nullable().default(null), expiresOn: z.string().date().nullable().default(null), entryIds: z.array(z.string().uuid()).max(200).nullable().default(null), isMain: z.boolean().default(false) });
const own = async (app: FastifyInstance, a: AuthContext, id: string) => { const [l] = await app.db.select().from(links).where(and(eq(links.tenantId, a.tenantId), eq(links.id, id))); if (!l) throw notFound('Link não encontrado.'); return l; };
const address = (app: FastifyInstance, l: { token: string; isMain: boolean }) => app.config.publicUrl.replace(/\/$/, '') + '/brandhub' + (l.isMain ? '' : '/' + l.token);

export const brandHubRoutes = [
  defineRoute({ method: 'GET', url: '/public/brandhub', summary: 'Brand Hub público (link principal)', tag: 'Público', public: true, rateLimit: () => ({ max: 300, timeWindow: '1 minute' }), handler: ({ app, req, reply }) => serve(app, req, reply, '') }),
  defineRoute({ method: 'GET', url: '/public/brandhub/*', summary: 'Brand Hub público: página, capas e downloads do link', tag: 'Público', public: true, params: z.object({ '*': z.string().max(120) }), rateLimit: () => ({ max: 300, timeWindow: '1 minute' }), handler: ({ app, req, reply, params }) => serve(app, req, reply, params['*'].replace(/\/$/, '')) }),
  defineRoute({
    method: 'POST', url: '/public/brandhub/*', summary: 'Identificação num link restrito', tag: 'Público', public: true, params: z.object({ '*': z.string().max(60) }), body: Enter, rateLimit: () => ({ max: 20, timeWindow: '1 minute' }),
    handler: async ({ app, req, reply, params, body }) => {
      const { token, rest } = split(params['*']), link = rest === 'entrar' ? await findLink(app.db, token) : null;
      if (!link || link.mode !== 'restrito') throw notFound('Link indisponível.');
      const email = body.email || null;
      if (link.audience === 'colaborador' || email) { if (!z.string().email().safeParse(email).success) throw unprocessable('Informe um e-mail válido.'); }
      if (link.emailDomain && !email?.endsWith('@' + link.emailDomain)) throw unprocessable(`Use o seu e-mail @${link.emailDomain}.`);
      const identity = identityOf({ ...body, email }), session = randomBytes(24).toString('base64url');
      await app.db.transaction(async (tx) => {
        const [v] = await tx.insert(visitors).values({ tenantId: link.tenantId, linkId: link.id, identity, name: body.name, org: body.org, email }).onConflictDoUpdate({ target: [visitors.linkId, visitors.identity], set: { lastSeenAt: new Date() } }).returning();
        if (!v || v.revokedAt) throw forbidden('Seu acesso a este link foi encerrado. Fale com a equipe de Marketing da BKT.');
        await tx.update(visitors).set({ name: body.name, org: body.org, sessions: [...v.sessions.slice(-4), sessionHash(session)] }).where(eq(visitors.id, v.id));
      });
      reply.setCookie(cookieName(link), session, { httpOnly: true, sameSite: 'lax', secure: app.config.cookieSecure, path: '/', maxAge: 30 * 86400 });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'GET', url: '/marketing/brandhub/links', summary: 'Links do Brand Hub com acessos e downloads', ...M, min: 'equipe',
    handler: async ({ app, auth }) => {
      const rows = await app.db.select({ link: links, author: s.users.name }).from(links).leftJoin(s.users, eq(s.users.id, links.createdBy)).where(eq(links.tenantId, auth.tenantId)).orderBy(desc(links.createdAt)).limit(200);
      const seen = await app.db.select({ linkId: events.linkId, access: sql<string>`count(*) filter (where ${events.kind}='acesso')`, downloads: sql<string>`count(*) filter (where ${events.kind}='download')`, last: sql<string | null>`max(${events.createdAt})` }).from(events).where(eq(events.tenantId, auth.tenantId)).groupBy(events.linkId);
      const people = await app.db.select({ linkId: visitors.linkId, n: sql<string>`count(*) filter (where ${visitors.revokedAt} is null)` }).from(visitors).where(eq(visitors.tenantId, auth.tenantId)).groupBy(visitors.linkId);
      return rows.map(({ link: l, author }) => { const x = seen.find((r) => r.linkId === l.id); return { id: l.id, label: l.label, audience: l.audience, mode: l.mode, emailDomain: l.emailDomain, materials: l.entryIds?.length ?? null, isMain: l.isMain, expiresAt: l.expiresAt, revokedAt: l.revokedAt, createdAt: l.createdAt, author, active: active(l), url: address(app, l), access: Number(x?.access ?? 0), downloads: Number(x?.downloads ?? 0), lastAt: x?.last ?? null, people: Number(people.find((p) => p.linkId === l.id)?.n ?? 0) }; });
    },
  }),
  defineRoute({
    method: 'POST', url: '/marketing/brandhub/links', summary: 'Gerar link do Brand Hub (direto ou restrito)', ...M, min: 'total', body: LinkBody,
    handler: async ({ app, auth, req, body }) => {
      human(auth);
      if (body.isMain && body.audience !== 'externo') throw unprocessable('O endereço curto é só do portal de clientes: qualquer pessoa consegue digitá-lo.');
      if (body.entryIds?.length) { const found = await app.db.select({ id: e.id }).from(e).where(and(eq(e.tenantId, auth.tenantId), eq(e.kind, 'material'), eq(e.audience, body.audience), inArray(e.id, body.entryIds))); if (found.length !== new Set(body.entryIds).size) throw unprocessable('Há material de outro público na seleção.'); }
      const expiresAt = body.expiresOn ? new Date(body.expiresOn + 'T23:59:59-03:00') : null;
      if (expiresAt && expiresAt < new Date()) throw unprocessable('A validade já passou.');
      return app.db.transaction(async (tx) => {
        if (body.isMain) await tx.update(links).set({ isMain: false }).where(and(eq(links.tenantId, auth.tenantId), eq(links.isMain, true)));
        const [l] = await tx.insert(links).values({ tenantId: auth.tenantId, token: randomBytes(16).toString('base64url'), label: body.label, audience: body.audience, mode: body.mode, emailDomain: body.mode === 'restrito' ? body.emailDomain : null, entryIds: body.entryIds?.length ? body.entryIds : null, isMain: body.isMain, expiresAt, createdBy: auth.userId }).returning();
        await audit(tx, req, { action: 'marketing.brandhub.gerar_link', entityType: 'marketing_brandhub', entityId: l!.id, metadata: { audience: body.audience, mode: body.mode, label: body.label } });
        return { id: l!.id, url: address(app, l!) };
      });
    },
  }),
  defineRoute({
    method: 'POST', url: '/marketing/brandhub/links/:id/revoke', summary: 'Revogar ou reativar o link inteiro', ...M, min: 'total', params: IdParams, body: z.object({ revoked: z.boolean() }),
    handler: async ({ app, auth, req, params, body }) => {
      human(auth); const l = await own(app, auth, params.id);
      await app.db.transaction(async (tx) => { await tx.update(links).set({ revokedAt: body.revoked ? new Date() : null }).where(eq(links.id, l.id)); await audit(tx, req, { action: body.revoked ? 'marketing.brandhub.revogar_link' : 'marketing.brandhub.reativar_link', entityType: 'marketing_brandhub', entityId: l.id }); });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'GET', url: '/marketing/brandhub/links/:id/access', summary: 'Quem acessou o link e o que baixou', ...M, min: 'equipe', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const l = await own(app, auth, params.id);
      const [materials, people, log] = await Promise.all([
        linkMaterials(app.db, l),
        app.db.select({ id: visitors.id, name: visitors.name, email: visitors.email, org: visitors.org, revokedAt: visitors.revokedAt, createdAt: visitors.createdAt, lastSeenAt: visitors.lastSeenAt }).from(visitors).where(eq(visitors.linkId, l.id)).orderBy(desc(visitors.lastSeenAt)).limit(500),
        app.db.select({ visitorId: events.visitorId, entryId: events.entryId, title: e.title, n: sql<string>`count(*)`, last: sql<string>`max(${events.createdAt})` }).from(events).innerJoin(e, eq(e.id, events.entryId)).where(and(eq(events.linkId, l.id), eq(events.kind, 'download'))).groupBy(events.visitorId, events.entryId, e.title),
      ]);
      return { materials, people, downloads: log.map((d) => ({ ...d, n: Number(d.n) })) };
    },
  }),
  defineRoute({
    method: 'POST', url: '/marketing/brandhub/visitors/:id/revoke', summary: 'Revogar ou devolver o acesso de uma pessoa', ...M, min: 'total', params: IdParams, body: z.object({ revoked: z.boolean() }),
    handler: async ({ app, auth, req, params, body }) => {
      human(auth);
      return app.db.transaction(async (tx) => {
        const [v] = await tx.update(visitors).set({ revokedAt: body.revoked ? new Date() : null, ...(body.revoked ? { sessions: [] } : {}) }).where(and(eq(visitors.tenantId, auth.tenantId), eq(visitors.id, params.id))).returning({ id: visitors.id, linkId: visitors.linkId });
        if (!v) throw notFound('Pessoa não encontrada.');
        await audit(tx, req, { action: body.revoked ? 'marketing.brandhub.revogar_pessoa' : 'marketing.brandhub.devolver_pessoa', entityType: 'marketing_brandhub', entityId: v.linkId, metadata: { visitorId: v.id } });
        return { ok: true };
      });
    },
  }),
];
