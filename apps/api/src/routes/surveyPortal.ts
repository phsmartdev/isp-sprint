/**
 * Portal da pesquisa (ADR-146): as únicas rotas abertas da pesquisa, sem login. Ficam isoladas do resto do sistema:
 * no portal externo passam pelo gateway, que só deixa estes endereços e esses métodos, e devolvem só o necessário
 * (título, perguntas sem destino interno, página e, no link da conta, o nome da conta). Nada de ids internos.
 *  - /public/survey/:token           convite pessoal (uma resposta)
 *  - /public/survey-link/:slug/:key  link universal na variação da conta (rastreado na conta)
 *  - /public/survey-link/:slug       link universal sem conta: a pessoa informa a empresa; casa com as contas vinculadas
 */
import { randomBytes } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { companyKey, docDigits, inviteStatus, landingOf, videoEmbedOf, type SurveyDefinition } from '@isp/domain';
import { defineRoute, type RouteDef } from '../http/route';
import { AppError } from '../http/errors';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { recomputeAccounts } from '../services/cs';
import { checkAnswers, hashToken, recordResponse } from '../services/surveyResponses';

const Token = z.string().min(20).max(100).regex(/^[A-Za-z0-9_-]+$/);
const Key = z.string().min(10).max(40).regex(/^[A-Za-z0-9_-]+$/);
const Answers = z.record(z.string().max(40), z.union([z.number(), z.string().max(4000), z.array(z.string().max(40)).max(20), z.boolean(), z.null()]));
const gone = () => new AppError(404, 'Link indisponível', 'Este link não está mais disponível. Peça um novo a quem enviou.');
/** limite de respostas por conta num link universal (evita enxurrada pelo mesmo endereço) */
const MAX_PER_ACCOUNT = 200;

/** Versão pública da pergunta: sem destino, modo ou valores internos. */
const publicQuestions = (d: SurveyDefinition) => d.questions.map((q) => ({ key: q.key, type: q.type, text: q.text, required: q.required, options: q.options?.map((o) => ({ key: o.key, label: o.label })) }));
/** Página: só o que a tela precisa; o vídeo só sai se for YouTube ou Vimeo reconhecido. */
function publicLanding(raw: unknown, def: SurveyDefinition) {
  const l = landingOf(raw);
  const video = l.layout === 'video' ? videoEmbedOf(l.videoUrl) : null;
  return { layout: video ? 'video' : 'formulario', headline: l.headline || def.title, subheadline: l.subheadline || def.intro, buttonLabel: l.buttonLabel, highlights: l.highlights, video: video ? { provider: video.provider, embedUrl: video.embedUrl } : null };
}

async function inviteByToken(db: DbOrTx, token: string, lock = false) {
  const q = db.select().from(s.surveyInvites).where(eq(s.surveyInvites.tokenHash, hashToken(token))).limit(1);
  const [i] = lock ? await q.for('update') : await q;
  const st = i ? inviteStatus(i) : null;
  if (!i || i.linkId || st === 'cancelado' || st === 'expirado') throw new AppError(404, 'Link expirado ou cancelado', 'Este convite não está mais disponível. Peça um novo link a quem enviou.');
  if (st === 'respondido') throw new AppError(409, 'Pesquisa já respondida', 'Este convite já foi respondido. Obrigado!');
  return i;
}

async function linkBySlug(db: DbOrTx, slug: string) {
  const [r] = await db.select({ link: s.surveyLinks, survey: s.surveys, def: s.surveyVersions.definition }).from(s.surveyLinks)
    .innerJoin(s.surveys, eq(s.surveys.id, s.surveyLinks.surveyId))
    .innerJoin(s.surveyVersions, and(eq(s.surveyVersions.surveyId, s.surveys.id), eq(s.surveyVersions.version, s.surveys.currentVersion)))
    .where(eq(s.surveyLinks.slug, slug)).limit(1);
  if (!r || !r.link.active || !r.survey.active || (r.link.expiresAt && r.link.expiresAt < new Date())) throw gone();
  return r;
}
async function linkAccount(db: DbOrTx, linkId: string, key: string) {
  const [a] = await db.select({ la: s.surveyLinkAccounts, name: s.contacts.name }).from(s.surveyLinkAccounts).innerJoin(s.contacts, eq(s.contacts.id, s.surveyLinkAccounts.contactId))
    .where(and(eq(s.surveyLinkAccounts.linkId, linkId), eq(s.surveyLinkAccounts.key, key), isNull(s.surveyLinkAccounts.removedAt), isNull(s.contacts.deletedAt))).limit(1);
  if (!a) throw gone();
  return a;
}

/** Resposta pelo link universal: vira um convite já respondido da conta, com a marca do link (rastreio na conta). */
async function answerForAccount(tx: DbOrTx, r: Awaited<ReturnType<typeof linkBySlug>>, contactId: string, who: { name?: string | null; email?: string | null }, answers: Record<string, unknown>) {
  const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(s.surveyInvites).where(and(eq(s.surveyInvites.linkId, r.link.id), eq(s.surveyInvites.contactId, contactId)));
  if ((n?.n ?? 0) >= MAX_PER_ACCOUNT) throw new AppError(429, 'Limite de respostas', 'Este link já recebeu o máximo de respostas para esta empresa.');
  checkAnswers(r.def, answers);
  const now = new Date();
  const [i] = await tx.insert(s.surveyInvites).values({
    tenantId: r.link.tenantId, surveyId: r.survey.id, version: r.survey.currentVersion, contactId, linkId: r.link.id,
    respondentName: who.name?.trim() || null, respondentEmail: who.email?.trim().toLowerCase() || null,
    tokenHash: hashToken(randomBytes(24).toString('base64url')), expiresAt: now, openedAt: now, deliveryStatus: 'link_universal', createdBy: r.link.createdBy,
  }).returning();
  await recordResponse(tx, i!, r.def, answers);
  return contactId;
}

const Respondent = z.object({ name: z.string().trim().max(160).nullish(), email: z.string().trim().toLowerCase().email().max(200).nullish().or(z.literal('')) });

export const surveyPortalRoutes: RouteDef<any, any, any>[] = [
  defineRoute({
    method: 'GET', url: '/public/survey/:token', summary: 'Pesquisa pelo link pessoal (marca como aberta)', tag: 'Portal da pesquisa', public: true,
    params: z.object({ token: Token }),
    rateLimit: (c) => ({ max: c.loginRateLimitPerMinute * 4, timeWindow: '1 minute' }),
    handler: async ({ app, params }) => {
      const i = await inviteByToken(app.db, params.token);
      const [v] = await app.db.select({ d: s.surveyVersions.definition, landing: s.surveys.landing }).from(s.surveyVersions).innerJoin(s.surveys, eq(s.surveys.id, s.surveyVersions.surveyId)).where(and(eq(s.surveyVersions.surveyId, i.surveyId), eq(s.surveyVersions.version, i.version))).limit(1);
      const [c] = await app.db.select({ name: s.contacts.name }).from(s.contacts).where(eq(s.contacts.id, i.contactId)).limit(1);
      if (!i.openedAt) await app.db.update(s.surveyInvites).set({ openedAt: new Date() }).where(and(eq(s.surveyInvites.id, i.id), eq(s.surveyInvites.tokenHash, hashToken(params.token)), isNull(s.surveyInvites.canceledAt)));
      return { title: v!.d.title, intro: v!.d.intro, questions: publicQuestions(v!.d), landing: publicLanding(v!.landing, v!.d), account: c?.name ?? null, respondentName: i.respondentName, expiresAt: i.expiresAt, identify: false };
    },
  }),
  defineRoute({
    method: 'POST', url: '/public/survey/:token', summary: 'Envia as respostas (uma vez por link); aplica ou deixa para revisão o que muda no cadastro', tag: 'Portal da pesquisa', public: true,
    params: z.object({ token: Token }), body: z.object({ answers: Answers }),
    rateLimit: (c) => ({ max: c.loginRateLimitPerMinute, timeWindow: '1 minute' }),
    handler: async ({ app, params, body }) => {
      const out = await app.db.transaction(async (tx) => {
        const i = await inviteByToken(tx, params.token, true);
        const [v] = await tx.select({ d: s.surveyVersions.definition }).from(s.surveyVersions).where(and(eq(s.surveyVersions.surveyId, i.surveyId), eq(s.surveyVersions.version, i.version))).limit(1);
        await recordResponse(tx, i, v!.d, body.answers);
        return { tenantId: i.tenantId, contactId: i.contactId, thanks: v!.d.thanks };
      });
      await recomputeAccounts(app.db, out.tenantId, [out.contactId]);
      return { ok: true, thanks: out.thanks };
    },
  }),

  defineRoute({
    method: 'GET', url: '/public/survey-link/:slug/:key', summary: 'Link universal na variação de uma conta (abre e conta a visita da conta)', tag: 'Portal da pesquisa', public: true,
    params: z.object({ slug: Token, key: Key }),
    rateLimit: (c) => ({ max: c.loginRateLimitPerMinute * 4, timeWindow: '1 minute' }),
    handler: async ({ app, params }) => {
      const r = await linkBySlug(app.db, params.slug);
      const a = await linkAccount(app.db, r.link.id, params.key);
      await app.db.update(s.surveyLinkAccounts).set({ openedCount: sql`${s.surveyLinkAccounts.openedCount} + 1`, openedAt: a.la.openedAt ?? new Date() }).where(eq(s.surveyLinkAccounts.id, a.la.id));
      await app.db.update(s.surveyLinks).set({ openedCount: sql`${s.surveyLinks.openedCount} + 1` }).where(eq(s.surveyLinks.id, r.link.id));
      return { title: r.def.title, intro: r.def.intro, questions: publicQuestions(r.def), landing: publicLanding(r.survey.landing, r.def), account: a.name, respondentName: null, expiresAt: r.link.expiresAt, identify: false, askName: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/public/survey-link/:slug/:key', summary: 'Resposta pelo link universal da conta (cada pessoa da conta pode responder)', tag: 'Portal da pesquisa', public: true,
    params: z.object({ slug: Token, key: Key }), body: z.object({ answers: Answers, respondent: Respondent.default({}) }),
    rateLimit: (c) => ({ max: c.loginRateLimitPerMinute, timeWindow: '1 minute' }),
    handler: async ({ app, params, body }) => {
      const out = await app.db.transaction(async (tx) => {
        const r = await linkBySlug(tx, params.slug);
        const a = await linkAccount(tx, r.link.id, params.key);
        await answerForAccount(tx, r, a.la.contactId, { name: body.respondent.name, email: body.respondent.email || null }, body.answers);
        return { tenantId: r.link.tenantId, contactId: a.la.contactId, thanks: r.def.thanks };
      });
      await recomputeAccounts(app.db, out.tenantId, [out.contactId]);
      return { ok: true, thanks: out.thanks };
    },
  }),

  defineRoute({
    method: 'GET', url: '/public/survey-link/:slug', summary: 'Link universal sem conta: pede a empresa de quem responde', tag: 'Portal da pesquisa', public: true,
    params: z.object({ slug: Token }),
    rateLimit: (c) => ({ max: c.loginRateLimitPerMinute * 4, timeWindow: '1 minute' }),
    handler: async ({ app, params }) => {
      const r = await linkBySlug(app.db, params.slug);
      if (!r.link.allowUnidentified) throw gone();
      await app.db.update(s.surveyLinks).set({ openedCount: sql`${s.surveyLinks.openedCount} + 1` }).where(eq(s.surveyLinks.id, r.link.id));
      return { title: r.def.title, intro: r.def.intro, questions: publicQuestions(r.def), landing: publicLanding(r.survey.landing, r.def), account: null, respondentName: null, expiresAt: r.link.expiresAt, identify: true, askName: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/public/survey-link/:slug', summary: 'Resposta pelo link universal sem conta: casa pelo CNPJ ou nome com as contas vinculadas; sem casamento, fica para vincular', tag: 'Portal da pesquisa', public: true,
    params: z.object({ slug: Token }),
    body: z.object({ answers: Answers, respondent: z.object({ name: z.string().trim().min(2, 'Informe seu nome.').max(160), email: z.string().trim().toLowerCase().email('E-mail inválido.').max(200).nullish().or(z.literal('')), company: z.string().trim().min(2, 'Informe a empresa.').max(200), document: z.string().trim().max(30).nullish() }) }),
    rateLimit: (c) => ({ max: c.loginRateLimitPerMinute, timeWindow: '1 minute' }),
    handler: async ({ app, params, body }) => {
      const out = await app.db.transaction(async (tx) => {
        const r = await linkBySlug(tx, params.slug);
        if (!r.link.allowUnidentified) throw gone();
        const { answers, npsScore } = checkAnswers(r.def, body.answers);
        const linked = await tx.select({ contactId: s.surveyLinkAccounts.contactId, name: s.contacts.name, document: s.contacts.document }).from(s.surveyLinkAccounts).innerJoin(s.contacts, eq(s.contacts.id, s.surveyLinkAccounts.contactId))
          .where(and(eq(s.surveyLinkAccounts.linkId, r.link.id), isNull(s.surveyLinkAccounts.removedAt), isNull(s.contacts.deletedAt)));
        const doc = docDigits(body.respondent.document);
        const key = companyKey(body.respondent.company);
        const byDoc = doc.length >= 11 ? linked.filter((l) => docDigits(l.document) === doc) : [];
        const byName = byDoc.length ? [] : linked.filter((l) => key && companyKey(l.name) === key);
        const match = byDoc.length === 1 ? byDoc[0] : byName.length === 1 ? byName[0] : null;
        if (match) {
          await answerForAccount(tx, r, match.contactId, { name: body.respondent.name, email: body.respondent.email || null }, answers);
          return { tenantId: r.link.tenantId, contactId: match.contactId as string | null, thanks: r.def.thanks };
        }
        await tx.insert(s.surveyLinkUnmatched).values({ tenantId: r.link.tenantId, linkId: r.link.id, version: r.survey.currentVersion, respondentName: body.respondent.name, respondentEmail: body.respondent.email || null, company: body.respondent.company, document: doc || null, answers, npsScore });
        return { tenantId: r.link.tenantId, contactId: null, thanks: r.def.thanks };
      });
      if (out.contactId) await recomputeAccounts(app.db, out.tenantId, [out.contactId]);
      // mesma resposta com ou sem casamento: o link não revela quais empresas estão vinculadas
      return { ok: true, thanks: out.thanks };
    },
  }),
];
