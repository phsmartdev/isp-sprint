/**
 * Pesquisa (ADR-146), lado interno: página da pesquisa (landing com vídeo opcional), links universais com contas
 * vinculadas (cada conta tem a variação rastreada), respostas sem conta para vincular e envio por WhatsApp.
 */
import { randomBytes } from 'node:crypto';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { SURVEY_LAYOUTS, landingErrors, landingOf, npsOf, type SurveyDefinition } from '@isp/domain';
import { defineRoute, IdParams, type RouteDef } from '../http/route';
import { forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { recomputeAccounts } from '../services/cs';
import { zapiCfg } from '../services/contractNotify';
import { sendZapiText, waPhone } from '../services/whatsapp';
import { notificationAllowed, SUPPRESSED_TEXT } from '../services/notificationGate';
import { hashToken, recordResponse } from '../services/surveyResponses';
import { absoluteLink, linkPath, whatsappText } from '../services/surveyLinkText';
import { assertAccount, canManage, contactVisible, current } from './surveys';

const TAG = 'Sucesso do Cliente';
const slugOf = () => randomBytes(18).toString('base64url'); // 24 caracteres
const keyOf = () => randomBytes(9).toString('base64url'); // 12 caracteres
async function loadLink(db: DbOrTx, auth: AuthContext, id: string) {
  const [l] = await db.select().from(s.surveyLinks).where(and(eq(s.surveyLinks.id, id), eq(s.surveyLinks.tenantId, auth.tenantId))).limit(1);
  if (!l) throw notFound('Link não encontrado.');
  return l;
}
async function visibleContacts(db: DbOrTx, auth: AuthContext, ids: string[]) {
  if (!ids.length) return [];
  const rows = await db.select({ id: s.contacts.id, name: s.contacts.name }).from(s.contacts).where(and(inArray(s.contacts.id, ids), contactVisible(auth)));
  if (rows.length !== new Set(ids).size) throw unprocessable('Alguma conta escolhida não está na sua carteira.');
  return rows;
}
async function addAccounts(db: DbOrTx, auth: AuthContext, linkId: string, ids: string[]) {
  const rows = await visibleContacts(db, auth, ids);
  const existing = await db.select({ contactId: s.surveyLinkAccounts.contactId }).from(s.surveyLinkAccounts).where(and(eq(s.surveyLinkAccounts.linkId, linkId), isNull(s.surveyLinkAccounts.removedAt)));
  const have = new Set(existing.map((e) => e.contactId));
  const fresh = rows.filter((r) => !have.has(r.id));
  if (fresh.length) await db.insert(s.surveyLinkAccounts).values(fresh.map((r) => ({ tenantId: auth.tenantId, linkId, contactId: r.id, key: keyOf(), addedBy: auth.userId })));
  return fresh.length;
}

const LandingBody = z.object({
  layout: z.enum(SURVEY_LAYOUTS), headline: z.string().trim().max(160).default(''), subheadline: z.string().trim().max(600).default(''),
  videoUrl: z.string().trim().max(500).default(''), buttonLabel: z.string().trim().max(40).default('Responder pesquisa'), highlights: z.array(z.string().trim().max(80)).max(3).default([]),
});

export const surveyLinkRoutes: RouteDef<any, any, any>[] = [
  // ------------------------------------------------------------ página da pesquisa
  defineRoute({
    method: 'PUT', url: '/surveys/:id/landing', summary: 'Página da pesquisa: versão (formulário ou vídeo de convite com botão), chamada, texto, vídeo e botão', tag: TAG, module: 'clientes', params: IdParams,
    body: LandingBody,
    handler: async ({ app, auth, req, params, body }) => {
      if (!canManage(auth)) throw forbidden('Só a liderança edita a página da pesquisa.');
      const sv = await current(app.db, auth.tenantId, params.id);
      const landing = landingOf({ ...body, highlights: body.highlights.filter(Boolean) });
      const errs = landingErrors(landing);
      if (errs.length) throw unprocessable(errs[0]!, errs.map((m) => ({ path: 'videoUrl', message: m })));
      await app.db.update(s.surveys).set({ landing, updatedAt: new Date() }).where(eq(s.surveys.id, sv.id));
      await audit(app.db, req, { action: 'survey.landing', tenantId: auth.tenantId, actorId: auth.userId, entityType: 'survey', entityId: sv.id, metadata: { layout: landing.layout, video: landing.videoUrl || null } });
      return { landing };
    },
  }),

  // ------------------------------------------------------------ links universais
  defineRoute({
    method: 'GET', url: '/surveys/:id/links', summary: 'Links universais da pesquisa com as contas vinculadas (aberturas, respostas e NPS por conta) e as respostas sem conta', tag: TAG, module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const sv = await current(app.db, auth.tenantId, params.id);
      const links = await app.db.select().from(s.surveyLinks).where(and(eq(s.surveyLinks.tenantId, auth.tenantId), eq(s.surveyLinks.surveyId, sv.id))).orderBy(desc(s.surveyLinks.createdAt));
      const ids = links.map((l) => l.id);
      const accounts = ids.length ? await app.db.select({ la: s.surveyLinkAccounts, name: s.contacts.name }).from(s.surveyLinkAccounts).innerJoin(s.contacts, eq(s.contacts.id, s.surveyLinkAccounts.contactId))
        .where(and(inArray(s.surveyLinkAccounts.linkId, ids), isNull(s.surveyLinkAccounts.removedAt), contactVisible(auth))).orderBy(s.contacts.name) : [];
      const answered = ids.length ? await app.db.select({ linkId: s.surveyInvites.linkId, contactId: s.surveyInvites.contactId, n: sql<number>`count(*)::int`, last: sql<string>`max(${s.surveyInvites.respondedAt})`, scores: sql<number[]>`array_remove(array_agg(${s.surveyResponses.npsScore}), null)` })
        .from(s.surveyInvites).leftJoin(s.surveyResponses, eq(s.surveyResponses.inviteId, s.surveyInvites.id)).where(inArray(s.surveyInvites.linkId, ids)).groupBy(s.surveyInvites.linkId, s.surveyInvites.contactId) : [];
      const unmatched = ids.length ? await app.db.select().from(s.surveyLinkUnmatched).where(and(inArray(s.surveyLinkUnmatched.linkId, ids), isNull(s.surveyLinkUnmatched.resolvedAt))).orderBy(desc(s.surveyLinkUnmatched.createdAt)) : [];
      const def = sv.definition as SurveyDefinition;
      return {
        canManage: canManage(auth),
        items: links.map((l) => {
          const mine = answered.filter((a) => a.linkId === l.id);
          const accs = accounts.filter((a) => a.la.linkId === l.id).map((a) => {
            const r = mine.find((m) => m.contactId === a.la.contactId);
            const url = absoluteLink(app.config, linkPath(l.slug, a.la.key));
            return { id: a.la.id, contactId: a.la.contactId, name: a.name, url, whatsappText: whatsappText(def.title, url, null, a.name), openedAt: a.la.openedAt, openedCount: a.la.openedCount, responses: r?.n ?? 0, lastResponseAt: r?.last ?? null, nps: r && r.scores.length ? npsOf(r.scores) : null };
          });
          const url = absoluteLink(app.config, linkPath(l.slug));
          return {
            id: l.id, name: l.name, active: l.active, allowUnidentified: l.allowUnidentified, expiresAt: l.expiresAt, openedCount: l.openedCount, createdAt: l.createdAt,
            url, whatsappText: whatsappText(def.title, url), accounts: accs, responses: mine.reduce((t, m) => t + m.n, 0),
            unmatched: unmatched.filter((u) => u.linkId === l.id).map((u) => ({ id: u.id, respondentName: u.respondentName, respondentEmail: u.respondentEmail, company: u.company, document: u.document, npsScore: u.npsScore, createdAt: u.createdAt })),
          };
        }),
      };
    },
  }),
  defineRoute({
    method: 'POST', url: '/surveys/:id/links', summary: 'Cria um link universal da pesquisa e vincula contas (cada conta ganha a própria variação rastreada)', tag: TAG, module: 'clientes', params: IdParams,
    body: z.object({ name: z.string().trim().min(2).max(120), contactIds: z.array(z.string().uuid()).max(500).default([]), allowUnidentified: z.boolean().default(true), expiresAt: z.string().date().nullish() }),
    handler: async ({ app, auth, req, params, body, reply }) => {
      if (!canManage(auth)) throw forbidden('Só a liderança cria links universais.');
      const sv = await current(app.db, auth.tenantId, params.id);
      if (!sv.active) throw unprocessable('Esta pesquisa está desativada.');
      const expiresAt = body.expiresAt ? new Date(`${body.expiresAt}T23:59:59-03:00`) : null;
      if (expiresAt && expiresAt < new Date()) throw unprocessable('A validade precisa ser uma data futura.');
      const out = await app.db.transaction(async (tx) => {
        const [l] = await tx.insert(s.surveyLinks).values({ tenantId: auth.tenantId, surveyId: sv.id, name: body.name, slug: slugOf(), allowUnidentified: body.allowUnidentified, expiresAt, createdBy: auth.userId }).returning();
        const added = await addAccounts(tx, auth, l!.id, body.contactIds);
        return { l: l!, added };
      });
      await audit(app.db, req, { action: 'survey.link.created', tenantId: auth.tenantId, actorId: auth.userId, entityType: 'survey', entityId: sv.id, metadata: { linkId: out.l.id, name: body.name, accounts: out.added } });
      reply.code(201);
      return { id: out.l.id, url: absoluteLink(app.config, linkPath(out.l.slug)), accounts: out.added };
    },
  }),
  defineRoute({
    method: 'PATCH', url: '/survey-links/:id', summary: 'Altera o link universal: nome, ativo, aceitar resposta sem conta, validade', tag: TAG, module: 'clientes', params: IdParams,
    body: z.object({ name: z.string().trim().min(2).max(120).optional(), active: z.boolean().optional(), allowUnidentified: z.boolean().optional(), expiresAt: z.string().date().nullish() }),
    handler: async ({ app, auth, req, params, body }) => {
      if (!canManage(auth)) throw forbidden('Só a liderança altera links universais.');
      const l = await loadLink(app.db, auth, params.id);
      const patch: Partial<typeof s.surveyLinks.$inferInsert> = { updatedAt: new Date() };
      if (body.name !== undefined) patch.name = body.name;
      if (body.active !== undefined) patch.active = body.active;
      if (body.allowUnidentified !== undefined) patch.allowUnidentified = body.allowUnidentified;
      if (body.expiresAt !== undefined) patch.expiresAt = body.expiresAt ? new Date(`${body.expiresAt}T23:59:59-03:00`) : null;
      await app.db.update(s.surveyLinks).set(patch).where(eq(s.surveyLinks.id, l.id));
      await audit(app.db, req, { action: 'survey.link.updated', tenantId: auth.tenantId, actorId: auth.userId, entityType: 'survey', entityId: l.surveyId, metadata: { linkId: l.id, ...body } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/survey-links/:id/accounts', summary: 'Vincula contas ao link universal', tag: TAG, module: 'clientes', params: IdParams,
    body: z.object({ contactIds: z.array(z.string().uuid()).min(1).max(500) }),
    handler: async ({ app, auth, req, params, body }) => {
      if (!canManage(auth)) throw forbidden('Só a liderança vincula contas ao link.');
      const l = await loadLink(app.db, auth, params.id);
      const added = await addAccounts(app.db, auth, l.id, body.contactIds);
      await audit(app.db, req, { action: 'survey.link.accounts', tenantId: auth.tenantId, actorId: auth.userId, entityType: 'survey', entityId: l.surveyId, metadata: { linkId: l.id, added } });
      return { added };
    },
  }),
  defineRoute({
    method: 'POST', url: '/survey-link-accounts/:id/remove', summary: 'Tira a conta do link universal (a variação dela para de funcionar; respostas ficam na conta)', tag: TAG, module: 'clientes', params: IdParams,
    handler: async ({ app, auth, req, params }) => {
      if (!canManage(auth)) throw forbidden('Só a liderança altera as contas do link.');
      const [a] = await app.db.select().from(s.surveyLinkAccounts).where(and(eq(s.surveyLinkAccounts.id, params.id), eq(s.surveyLinkAccounts.tenantId, auth.tenantId), isNull(s.surveyLinkAccounts.removedAt))).limit(1);
      if (!a) throw notFound('Conta não está no link.');
      await app.db.update(s.surveyLinkAccounts).set({ removedAt: new Date() }).where(eq(s.surveyLinkAccounts.id, a.id));
      await audit(app.db, req, { action: 'survey.link.account_removed', tenantId: auth.tenantId, actorId: auth.userId, entityType: 'survey', entityId: a.linkId, metadata: { contactId: a.contactId } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/survey-link-unmatched/:id/resolve', summary: 'Vincula a uma conta a resposta que chegou pelo link universal sem conta reconhecida (a conta entra no link)', tag: TAG, module: 'clientes', params: IdParams,
    body: z.object({ contactId: z.string().uuid() }),
    handler: async ({ app, auth, req, params, body }) => {
      const out = await app.db.transaction(async (tx) => {
        const [u] = await tx.select().from(s.surveyLinkUnmatched).where(and(eq(s.surveyLinkUnmatched.id, params.id), eq(s.surveyLinkUnmatched.tenantId, auth.tenantId))).limit(1).for('update');
        if (!u) throw notFound('Resposta não encontrada.');
        if (u.resolvedAt) throw unprocessable('Esta resposta já foi tratada.');
        await assertAccount(tx, auth, body.contactId);
        const l = await loadLink(tx, auth, u.linkId);
        const [v] = await tx.select({ d: s.surveyVersions.definition }).from(s.surveyVersions).where(and(eq(s.surveyVersions.surveyId, l.surveyId), eq(s.surveyVersions.version, u.version))).limit(1);
        await addAccounts(tx, auth, l.id, [body.contactId]);
        const [i] = await tx.insert(s.surveyInvites).values({ tenantId: auth.tenantId, surveyId: l.surveyId, version: u.version, contactId: body.contactId, linkId: l.id, respondentName: u.respondentName, respondentEmail: u.respondentEmail, tokenHash: hashToken(randomBytes(24).toString('base64url')), expiresAt: u.createdAt, openedAt: u.createdAt, deliveryStatus: 'link_universal', createdBy: auth.userId }).returning();
        await recordResponse(tx, i!, v!.d, u.answers);
        await tx.update(s.surveyLinkUnmatched).set({ resolvedContactId: body.contactId, resolvedInviteId: i!.id, resolvedBy: auth.userId, resolvedAt: new Date() }).where(eq(s.surveyLinkUnmatched.id, u.id));
        return { surveyId: l.surveyId, company: u.company };
      });
      await recomputeAccounts(app.db, auth.tenantId, [body.contactId]);
      await audit(app.db, req, { action: 'survey.link.unmatched_resolved', tenantId: auth.tenantId, actorId: auth.userId, entityType: 'survey', entityId: out.surveyId, metadata: { unmatchedId: params.id, contactId: body.contactId, company: out.company } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/survey-link-unmatched/:id/discard', summary: 'Descarta a resposta sem conta (ex.: teste, spam), com motivo', tag: TAG, module: 'clientes', params: IdParams,
    body: z.object({ reason: z.string().trim().min(5).max(300) }),
    handler: async ({ app, auth, req, params, body }) => {
      if (!canManage(auth)) throw forbidden('Só a liderança descarta respostas.');
      const [u] = await app.db.update(s.surveyLinkUnmatched).set({ resolvedBy: auth.userId, resolvedAt: new Date(), discardedReason: body.reason })
        .where(and(eq(s.surveyLinkUnmatched.id, params.id), eq(s.surveyLinkUnmatched.tenantId, auth.tenantId), isNull(s.surveyLinkUnmatched.resolvedAt))).returning({ id: s.surveyLinkUnmatched.id, linkId: s.surveyLinkUnmatched.linkId });
      if (!u) throw notFound('Resposta não encontrada ou já tratada.');
      await audit(app.db, req, { action: 'survey.link.unmatched_discarded', tenantId: auth.tenantId, actorId: auth.userId, entityType: 'survey', entityId: u.linkId, metadata: { unmatchedId: u.id, reason: body.reason } });
      return { ok: true };
    },
  }),

  // ------------------------------------------------------------ WhatsApp
  defineRoute({
    method: 'POST', url: '/survey-invites/:id/whatsapp', summary: 'Envia o convite pessoal por WhatsApp (Z-API da empresa) para o número informado; gera novo link e invalida o anterior', tag: TAG, module: 'clientes', params: IdParams,
    body: z.object({ phone: z.string().trim().min(8).max(30) }),
    rateLimit: () => ({ max: 30, timeWindow: '1 minute' }),
    handler: async ({ app, auth, req, params, body }) => {
      const to = waPhone(body.phone);
      if (!to) throw unprocessable('Informe um WhatsApp válido, com DDD.', [{ path: 'phone', message: 'WhatsApp inválido' }]);
      const [i] = await app.db.select().from(s.surveyInvites).where(and(eq(s.surveyInvites.id, params.id), eq(s.surveyInvites.tenantId, auth.tenantId))).limit(1);
      if (!i || i.linkId) throw notFound('Convite não encontrado.');
      const acc = await assertAccount(app.db, auth, i.contactId);
      if (i.respondedAt || i.canceledAt || i.expiresAt < new Date()) throw unprocessable('Convite respondido, cancelado ou vencido não pode ser enviado.');
      const zapi = await zapiCfg(app.db, auth.tenantId);
      if (!zapi) throw unprocessable('WhatsApp (Z-API) não configurado em Integrações. Copie a mensagem e envie pelo seu WhatsApp.');
      if (!(await notificationAllowed(app.db, auth.tenantId, 'whatsapp.pesquisa'))) throw unprocessable(SUPPRESSED_TEXT);
      const [v] = await app.db.select({ d: s.surveyVersions.definition }).from(s.surveyVersions).where(and(eq(s.surveyVersions.surveyId, i.surveyId), eq(s.surveyVersions.version, i.version))).limit(1);
      // o link pessoal só existe no envio (guardamos o hash): gera um novo e invalida o anterior
      const token = randomBytes(24).toString('base64url');
      await app.db.update(s.surveyInvites).set({ tokenHash: hashToken(token), respondentPhone: to, lastSendAttemptAt: new Date(), sendAttempts: i.sendAttempts + 1, whatsappStatus: 'enviando' }).where(eq(s.surveyInvites.id, i.id));
      const url = absoluteLink(app.config, `/p/${token}`);
      let ok = true, error: string | null = null;
      try { await sendZapiText(zapi, to, whatsappText(v!.d.title, url, i.respondentName, acc.name)); } catch (e) { ok = false; error = (e as Error).message; }
      await app.db.update(s.surveyInvites).set({ whatsappStatus: ok ? 'enviado' : 'falhou', ...(ok ? { whatsappedAt: new Date() } : {}) }).where(eq(s.surveyInvites.id, i.id));
      await audit(app.db, req, { action: 'survey.invite.whatsapp', tenantId: auth.tenantId, actorId: auth.userId, entityType: 'survey', entityId: i.surveyId, metadata: { inviteId: i.id, ok, error } });
      return { ok, error, url };
    },
  }),
];
