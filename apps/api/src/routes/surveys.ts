/**
 * Funcionalidade 02 — Pesquisas por link: construtor versionado, convites individuais (conta e pessoa), respostas e
 * destino de cada resposta (automático ou com revisão). Influência nunca é destino (ADR-056). NPS/CSAT entram no
 * registro de pesquisas do Sucesso do Cliente, que já alimenta a saúde da conta; a jornada é atualizada.
 */
import { randomBytes } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  QUESTION_TYPES, SURVEY_DESTINATION_LABELS, landingOf, answerErrors, atLeast, inviteStatus, npsOf, updatesFrom, validateSurvey,
  type AnswerValue, type SurveyDefinition,
} from '@isp/domain';
import { customerLink } from '../http/externalPortal';
import { defineRoute, IdParams } from '../http/route';
import { AppError, conflict, forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { level } from '../services/scope';
import { audit } from '../services/audit';
import { sendEmail } from '../services/email';
import { recomputeAccounts } from '../services/cs';
import { satisfactionOf } from '../services/satisfaction';
import { applyUpdate, hashToken, previousOf } from '../services/surveyResponses';
import { zapiCfg } from '../services/contractNotify';
import { sendZapiText, waPhone } from '../services/whatsapp';
import { notificationAllowed, SUPPRESSED_TEXT } from '../services/notificationGate';
import { absoluteLink, linkPath, whatsappText } from '../services/surveyLinkText';

export const canManage = (auth: AuthContext) => atLeast(level(auth, 'clientes'), 'equipe') && auth.profiles.some(p => ['administrador','diretoria','gerencia','supervisor'].includes(p));
const hash = hashToken;
const canonical = (v: unknown): string => (Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v));
export const contactVisible = (auth: AuthContext) => {
  const l = level(auth, 'clientes');
  const ids = l === 'equipe' ? [...new Set([auth.userId,...auth.teamMemberIds])] : [auth.userId];
  return and(eq(s.contacts.tenantId,auth.tenantId),isNull(s.contacts.deletedAt),l === 'total' ? undefined : l === 'nenhum' ? sql`false` : or(inArray(s.contacts.ownerId,ids),sql`exists (select 1 from cs_accounts ca where ca.tenant_id = ${auth.tenantId} and ca.contact_id = ${s.contacts.id} and ca.csm_id in (${sql.join(ids.map(id=>sql`${id}`),sql`,`)}))`));
};
export async function assertAccount(db: DbOrTx, auth: AuthContext, contactId: string, _edit = true) {
  const [a] = await db.select({id:s.contacts.id,name:s.contacts.name,csmId:s.csAccounts.csmId}).from(s.contacts).leftJoin(s.csAccounts,and(eq(s.csAccounts.contactId,s.contacts.id),eq(s.csAccounts.tenantId,auth.tenantId))).where(and(eq(s.contacts.id,contactId),contactVisible(auth))).limit(1);
  if (!a) throw notFound('Conta não encontrada na sua carteira.');
  return a;
}
const deliveryOf = (i: typeof s.surveyInvites.$inferSelect) => i.deliveryStatus ?? (i.emailedAt ? 'aceito' : 'desconhecido');

const OptionBody = z.object({ key: z.string().trim().min(1).max(40), label: z.string().trim().min(1).max(200), maps: z.string().max(40).nullable().optional() });
const QuestionBody = z.object({ key: z.string().trim().min(1).max(40).regex(/^[a-z0-9_-]+$/i), type: z.enum(QUESTION_TYPES), text: z.string().trim().max(500), required: z.boolean(), options: z.array(OptionBody).max(20).optional(), destination: z.string().max(60), mode: z.enum(['automatica', 'pendente']) });
const DefinitionBody = z.object({ title: z.string().trim().max(200), intro: z.string().trim().max(2000).default(''), thanks: z.string().trim().max(500).default('Obrigado! Sua resposta foi registrada.'), questions: z.array(QuestionBody).min(1).max(40) });
function checkDef(d: z.infer<typeof DefinitionBody>) {
  const errs = validateSurvey(d as SurveyDefinition);
  if (errs.length) throw unprocessable(errs[0]!, errs.map((m) => ({ path: 'definition', message: m })));
}
export async function current(db: DbOrTx, tenantId: string, id: string) {
  const [r] = await db.select({ s: s.surveys, def: s.surveyVersions.definition }).from(s.surveys).innerJoin(s.surveyVersions, and(eq(s.surveyVersions.surveyId, s.surveys.id), eq(s.surveyVersions.version, s.surveys.currentVersion))).where(and(eq(s.surveys.id, id), eq(s.surveys.tenantId, tenantId))).limit(1);
  if (!r) throw notFound('Pesquisa não encontrada.');
  return { ...r.s, definition: r.def };
}

function statsOf(def: SurveyDefinition, responses: { answers: Record<string, unknown>; npsScore: number | null }[]) {
  const nps = npsOf(responses.map((r) => r.npsScore).filter((x): x is number => x !== null));
  const csatQ = def.questions.find((q) => q.type === 'csat');
  const csat = csatQ ? responses.map((r) => r.answers[csatQ.key]).filter((x): x is number => typeof x === 'number') : [];
  const perQuestion = def.questions.map((q) => {
    const vals = responses.map((r) => r.answers[q.key]).filter((v) => v !== undefined && v !== null && v !== '');
    const dist: Record<string, number> = {};
    for (const v of vals) for (const k of Array.isArray(v) ? v : [v]) dist[String(k)] = (dist[String(k)] ?? 0) + 1;
    return { key: q.key, text: q.text, type: q.type, answered: vals.length, distribution: q.type === 'texto' ? {} : dist, texts: q.type === 'texto' ? (vals as string[]).slice(-20) : [], options: q.options?.map((o) => ({ key: o.key, label: o.label })) };
  });
  return { nps, csatAvg: csat.length ? Math.round((csat.reduce((a, b) => a + b, 0) / csat.length) * 10) / 10 : null, perQuestion };
}

export const surveyRoutes = [
  // ------------------------------------------------------------ construtor
  defineRoute({
    method: 'GET', url: '/surveys', summary: 'Pesquisas com convites, taxa de resposta, NPS, CSAT e atualizações pendentes', tag: 'Sucesso do Cliente', module: 'clientes',
    handler: async ({ app, auth }) => {
      const rows = await app.db.select({ s: s.surveys, def: s.surveyVersions.definition }).from(s.surveys).innerJoin(s.surveyVersions, and(eq(s.surveyVersions.surveyId, s.surveys.id), eq(s.surveyVersions.version, s.surveys.currentVersion))).where(eq(s.surveys.tenantId, auth.tenantId)).orderBy(asc(s.surveys.name));
      const inv = await app.db.select({ surveyId: s.surveyInvites.surveyId, n: sql<number>`count(*)::int`, r: sql<number>`count(${s.surveyInvites.respondedAt})::int` }).from(s.surveyInvites).innerJoin(s.contacts,eq(s.contacts.id,s.surveyInvites.contactId)).where(and(eq(s.surveyInvites.tenantId, auth.tenantId), isNull(s.surveyInvites.canceledAt),contactVisible(auth))).groupBy(s.surveyInvites.surveyId);
      const nps = await app.db.select({ surveyId: s.surveyResponses.surveyId, score: s.surveyResponses.npsScore }).from(s.surveyResponses).innerJoin(s.contacts,eq(s.contacts.id,s.surveyResponses.contactId)).where(and(eq(s.surveyResponses.tenantId, auth.tenantId), sql`${s.surveyResponses.npsScore} is not null`,contactVisible(auth)));
      const [pend] = await app.db.select({ n: sql<number>`count(*)::int` }).from(s.surveyUpdates).innerJoin(s.contacts,eq(s.contacts.id,s.surveyUpdates.contactId)).where(and(eq(s.surveyUpdates.tenantId, auth.tenantId), eq(s.surveyUpdates.status, 'pendente'),contactVisible(auth)));
      return {
        canManage: canManage(auth), pendingUpdates: pend?.n ?? 0,
        items: rows.map(({ s: x, def }) => { const i = inv.find((v) => v.surveyId === x.id); return { ...x, title: def.title, questions: def.questions.length, invites: i?.n ?? 0, responses: i?.r ?? 0, responseRate: i?.n ? Math.round((i.r / i.n) * 100) : null, nps: npsOf(nps.filter((n) => n.surveyId === x.id).map((n) => n.score!)) }; }),
      };
    },
  }),
  defineRoute({
    method: 'GET', url: '/surveys/:id', summary: 'Pesquisa: definição vigente, versões, convites, respostas e indicadores por pergunta', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const sv = await current(app.db, auth.tenantId, params.id);
      const versions = await app.db.select({ v: s.surveyVersions, by: s.users.name }).from(s.surveyVersions).leftJoin(s.users, eq(s.users.id, s.surveyVersions.createdBy)).where(eq(s.surveyVersions.surveyId, sv.id)).orderBy(desc(s.surveyVersions.version));
      const invites = await app.db.select({ i: s.surveyInvites, account: s.contacts.name, person: s.people.name, by: s.users.name }).from(s.surveyInvites).innerJoin(s.contacts, eq(s.contacts.id, s.surveyInvites.contactId)).innerJoin(s.users, eq(s.users.id, s.surveyInvites.createdBy))
        .leftJoin(s.accountStakeholders, eq(s.accountStakeholders.id, s.surveyInvites.stakeholderId)).leftJoin(s.people, eq(s.people.id, s.accountStakeholders.personId))
        .where(and(eq(s.surveyInvites.surveyId, sv.id), contactVisible(auth))).orderBy(desc(s.surveyInvites.createdAt));
      const responses = await app.db.select().from(s.surveyResponses).where(and(eq(s.surveyResponses.surveyId, sv.id), eq(s.surveyResponses.tenantId,auth.tenantId), sql`exists(select 1 from survey_invites si join contacts on contacts.id=si.contact_id where si.id=${s.surveyResponses.inviteId} and ${contactVisible(auth)})`)).orderBy(desc(s.surveyResponses.createdAt));
      // convites pessoais (as respostas do link universal viram convites já respondidos e não entram na taxa)
      const active = invites.filter((x) => !x.i.canceledAt && !x.i.linkId);
      const linkNames = new Map((await app.db.select({ id: s.surveyLinks.id, name: s.surveyLinks.name }).from(s.surveyLinks).where(eq(s.surveyLinks.surveyId, sv.id))).map((l) => [l.id, l.name]));
      return {
        ...sv, landing: landingOf(sv.landing), canManage: canManage(auth),
        versions: versions.map((x) => ({ ...x.v, createdByName: x.by })),
        invites: invites.slice(0,300).map(({ i, account, person, by }) => ({ via: i.linkId ? linkNames.get(i.linkId) ?? 'Link universal' : null, respondentPhone: i.respondentPhone, whatsappStatus: i.whatsappStatus, whatsappedAt: i.whatsappedAt, id: i.id, version: i.version, contactId: i.contactId, account, stakeholderId: i.stakeholderId, person, respondentName: i.respondentName, respondentEmail: i.respondentEmail, status: inviteStatus(i), expiresAt: i.expiresAt, openedAt: i.openedAt, respondedAt: i.respondedAt, emailedAt: i.emailedAt, cancelReason: i.cancelReason, createdByName: by, createdAt: i.createdAt })),
        responses: responses.slice(0,300).map((r) => ({ id: r.id, inviteId: r.inviteId, version: r.version, answers: r.answers, npsScore: r.npsScore, createdAt: r.createdAt, account: invites.find((x) => x.i.id === r.inviteId)?.account, person: invites.find((x) => x.i.id === r.inviteId)?.person ?? invites.find((x) => x.i.id === r.inviteId)?.i.respondentName ?? null })),
        stats: { invites: active.length, responses: responses.length, linkResponses: invites.filter((x) => x.i.linkId).length, responseRate: active.length ? Math.round((active.filter((x) => x.i.respondedAt).length / active.length) * 100) : null, ...statsOf(sv.definition, responses.filter(r=>r.version===sv.currentVersion)) },
      };
    },
  }),
  defineRoute({
    method: 'POST', url: '/surveys', summary: 'Cria pesquisa (versão 1)', tag: 'Sucesso do Cliente', module: 'clientes', min: 'equipe',
    body: z.object({ name: z.string().trim().min(3).max(120), definition: DefinitionBody }),
    handler: async ({ app, auth, body, reply }) => {
      if (!canManage(auth)) throw forbidden('Somente a liderança gerencia modelos de pesquisa.');
      checkDef(body.definition);
      const id = await app.db.transaction(async (tx) => {
        const [x] = await tx.insert(s.surveys).values({ tenantId: auth.tenantId, name: body.name, createdBy: auth.userId }).onConflictDoNothing().returning({ id: s.surveys.id });
        if (!x) throw unprocessable('Já existe uma pesquisa com este nome.', [{ path: 'name', message: 'Escolha outro nome' }]);
        await tx.insert(s.surveyVersions).values({ tenantId: auth.tenantId, surveyId: x.id, version: 1, definition: body.definition as SurveyDefinition, note: 'Criação', createdBy: auth.userId });
        return x.id;
      });
      reply.code(201);
      return { id };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/surveys/:id', summary: 'Edita a pesquisa; mudança nas perguntas gera nova versão (convites já enviados seguem a versão deles)', tag: 'Sucesso do Cliente', module: 'clientes', min: 'equipe', params: IdParams,
    body: z.object({ rowVersion: z.number().int(), name: z.string().trim().min(3).max(120), definition: DefinitionBody, note: z.string().trim().min(3).max(300) }),
    handler: async ({ app, auth, params, body }) => {
      if (!canManage(auth)) throw forbidden('Somente a liderança gerencia modelos de pesquisa.');
      checkDef(body.definition);
      return app.db.transaction(async (tx) => {
        const sv = await current(tx, auth.tenantId, params.id);
        if (sv.rowVersion !== body.rowVersion) throw conflict(sv.rowVersion);
        const changed = canonical(sv.definition) !== canonical(body.definition);
        const version = changed ? sv.currentVersion + 1 : sv.currentVersion;
        if (changed) await tx.insert(s.surveyVersions).values({ tenantId: auth.tenantId, surveyId: sv.id, version, definition: body.definition as SurveyDefinition, note: body.note, createdBy: auth.userId });
        const [dup] = await tx.select({ id: s.surveys.id }).from(s.surveys).where(and(eq(s.surveys.tenantId, auth.tenantId), eq(s.surveys.name, body.name), sql`${s.surveys.id} <> ${sv.id}`)).limit(1);
        if (dup) throw unprocessable('Já existe uma pesquisa com este nome.', [{ path: 'name', message: 'Escolha outro nome' }]);
        await tx.update(s.surveys).set({ name: body.name, currentVersion: version, rowVersion: sv.rowVersion + 1, updatedAt: new Date() }).where(eq(s.surveys.id, sv.id));
        return { version };
      });
    },
  }),
  defineRoute({
    method: 'POST', url: '/surveys/:id/active', summary: 'Ativa ou desativa (desativada não recebe novos convites; os enviados continuam valendo)', tag: 'Sucesso do Cliente', module: 'clientes', min: 'equipe', params: IdParams,
    body: z.object({ active: z.boolean() }),
    handler: async ({ app, auth, params, body }) => {
      if (!canManage(auth)) throw forbidden('Somente a liderança gerencia modelos de pesquisa.');
      const r = await app.db.update(s.surveys).set({ active: body.active, updatedAt: new Date(), rowVersion: sql`${s.surveys.rowVersion} + 1` }).where(and(eq(s.surveys.id, params.id), eq(s.surveys.tenantId, auth.tenantId))).returning({ id: s.surveys.id });
      if (!r.length) throw notFound('Pesquisa não encontrada.');
      return { ok: true };
    },
  }),

  // ------------------------------------------------------------ convites
  defineRoute({
    method: 'POST', url: '/surveys/:id/invites', summary: 'Cria convite individual (conta e, opcionalmente, pessoa da conta); pode enviar por e-mail pelo SMTP da empresa', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams,
    body: z.object({ contactId: z.string().uuid(), stakeholderId: z.string().uuid().nullable().default(null), respondentName: z.string().trim().max(160).nullable().default(null), respondentEmail: z.string().trim().toLowerCase().email().max(200).nullable().default(null), respondentPhone: z.string().trim().max(30).nullable().default(null), days: z.number().int().min(1).max(90).default(15), sendEmail: z.boolean().default(false), sendWhatsApp: z.boolean().default(false) }),
    handler: async ({ app, auth, params, body, req, reply }) => {
      const sv = await current(app.db, auth.tenantId, params.id);
      if (!sv.active) throw unprocessable('Esta pesquisa está desativada.');
      const acc = await assertAccount(app.db, auth, body.contactId);
      let name = body.respondentName, email = body.respondentEmail;
      if (body.stakeholderId) {
        const [st] = await app.db.select({ id: s.accountStakeholders.id, contactId: s.accountStakeholders.contactId, active: s.accountStakeholders.active, name: s.people.name, email: s.people.email }).from(s.accountStakeholders).innerJoin(s.people, eq(s.people.id, s.accountStakeholders.personId)).where(and(eq(s.accountStakeholders.id, body.stakeholderId), eq(s.accountStakeholders.tenantId, auth.tenantId))).limit(1);
        if (!st || st.contactId !== body.contactId || !st.active) throw unprocessable('A pessoa precisa estar ativa nesta conta.', [{ path: 'stakeholderId', message: 'Escolha uma pessoa da conta' }]);
        name = st.name; email = st.email;
      } else if (sv.definition.questions.some((q) => q.destination.startsWith('stakeholder_') || q.destination.startsWith('pessoa_'))) {
        throw unprocessable('Esta pesquisa atualiza dados de uma pessoa: escolha a pessoa da conta que vai responder.', [{ path: 'stakeholderId', message: 'Escolha a pessoa' }]);
      }
      if (body.sendEmail && !email) throw unprocessable('Informe o e-mail de quem vai responder para enviar por e-mail.', [{ path: 'respondentEmail', message: 'Informe o e-mail' }]);
      const phone = waPhone(body.respondentPhone);
      if (body.sendWhatsApp && !phone) throw unprocessable('Informe o WhatsApp de quem vai responder, com DDD.', [{ path: 'respondentPhone', message: 'Informe o WhatsApp' }]);
      const token = randomBytes(24).toString('base64url');
      const expiresAt = new Date(Date.now() + body.days * 86_400_000);
      const [i] = await app.db.insert(s.surveyInvites).values({ tenantId: auth.tenantId, surveyId: sv.id, version: sv.currentVersion, contactId: body.contactId, stakeholderId: body.stakeholderId, respondentName: name, respondentEmail: email, respondentPhone: phone, tokenHash: hash(token), expiresAt, deliveryStatus: body.sendEmail ? 'enviando' : 'nao_enviado', lastSendAttemptAt: body.sendEmail ? new Date() : null, sendAttempts: body.sendEmail ? 1 : 0, createdBy: auth.userId }).returning({ id: s.surveyInvites.id });
      const url = customerLink(app.config, `/p/${token}`);
      let emailed: { ok: boolean; error?: string } | null = null;
      if (body.sendEmail && email) {
        const r = await sendEmail(app.db, { tenantId: auth.tenantId, kind: 'pesquisa', brand: { audience: 'externo', module: 'Sucesso do Cliente', title: 'Sua experiência importa para nós.', cta: { label: 'Responder à pesquisa', href: `${app.config.externalPublicUrl ? url : app.config.publicUrl + url}` } }, to: email, subject: sv.definition.title, text: `Olá${name ? `, ${name.split(' ')[0]}` : ''}!\n\n${sv.definition.intro || 'Gostaríamos de ouvir sua opinião.'}\n\nResponda aqui: ${app.config.externalPublicUrl ? url : app.config.publicUrl + url}\n\nO link é pessoal e vale até ${expiresAt.toLocaleDateString('pt-BR')}.`, createdBy: auth.userId });
        emailed = r.ok ? { ok: true } : { ok: false, error: r.error };
        await app.db.update(s.surveyInvites).set({ deliveryStatus:r.ok?'aceito':'falhou', ...(r.ok?{emailedAt:new Date()}:{}) }).where(and(eq(s.surveyInvites.id, i!.id),eq(s.surveyInvites.tokenHash,hash(token))));
      }
      const full = absoluteLink(app.config, `/p/${token}`);
      let whatsapped: { ok: boolean; error?: string } | null = null;
      if (body.sendWhatsApp && phone) {
        const zapi = await zapiCfg(app.db, auth.tenantId);
        if (!zapi) whatsapped = { ok: false, error: 'WhatsApp (Z-API) não configurado em Integrações.' };
        else if (!(await notificationAllowed(app.db, auth.tenantId, 'whatsapp.pesquisa'))) whatsapped = { ok: false, error: SUPPRESSED_TEXT };
        else { try { await sendZapiText(zapi, phone, whatsappText(sv.definition.title, full, name, acc.name)); whatsapped = { ok: true }; } catch (e) { whatsapped = { ok: false, error: (e as Error).message }; } }
        await app.db.update(s.surveyInvites).set({ whatsappStatus: whatsapped.ok ? 'enviado' : 'falhou', ...(whatsapped.ok ? { whatsappedAt: new Date() } : {}), sendAttempts: sql`${s.surveyInvites.sendAttempts} + 1`, lastSendAttemptAt: new Date() }).where(eq(s.surveyInvites.id, i!.id));
      }
      await audit(app.db, req, { action: 'survey.invite.created', tenantId: auth.tenantId, actorId: auth.userId, entityType: 'survey', entityId: sv.id, metadata: { inviteId: i!.id, contactId: body.contactId, account: acc.name, emailed: emailed?.ok ?? false, whatsapp: whatsapped?.ok ?? false } });
      reply.code(201);
      return { id: i!.id, url, expiresAt, emailed, whatsapped, whatsappText: whatsappText(sv.definition.title, full, name, acc.name) };
    },
  }),
  defineRoute({
    method: 'POST', url: '/survey-invites/:id/cancel', summary: 'Cancela o convite (motivo obrigatório); o link para de funcionar', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams,
    body: z.object({ reason: z.string().trim().min(5).max(500) }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async tx => {
      const [i] = await tx.select().from(s.surveyInvites).where(and(eq(s.surveyInvites.id, params.id), eq(s.surveyInvites.tenantId, auth.tenantId))).limit(1).for('update');
      if (!i) throw notFound('Convite não encontrado.');
      await assertAccount(tx, auth, i.contactId);
      const st = inviteStatus(i);
      if (st === 'respondido' || st === 'cancelado') throw unprocessable(st === 'respondido' ? 'Convite já respondido.' : 'Convite já cancelado.');
      await tx.update(s.surveyInvites).set({ canceledAt: new Date(), canceledBy: auth.userId, cancelReason: body.reason }).where(eq(s.surveyInvites.id, i.id));
      await audit(tx, req, {action:'survey.invite.canceled',tenantId:auth.tenantId,actorId:auth.userId,entityType:'survey',entityId:i.surveyId,metadata:{inviteId:i.id,reason:body.reason}});
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'GET', url: '/accounts/:id/surveys', summary: 'Convites e respostas de pesquisa da conta', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => {
      await assertAccount(app.db, auth, params.id, false);
      const rows = await app.db.select({ i: s.surveyInvites, survey: s.surveys.name, person: s.people.name, nps: s.surveyResponses.npsScore, response: s.surveyResponses, definition: s.surveyVersions.definition, followup: s.activities }).from(s.surveyInvites).innerJoin(s.surveys, eq(s.surveys.id, s.surveyInvites.surveyId))
        .leftJoin(s.accountStakeholders, eq(s.accountStakeholders.id, s.surveyInvites.stakeholderId)).leftJoin(s.people, eq(s.people.id, s.accountStakeholders.personId)).leftJoin(s.surveyResponses, eq(s.surveyResponses.inviteId, s.surveyInvites.id))
        .innerJoin(s.surveyVersions,and(eq(s.surveyVersions.surveyId,s.surveyInvites.surveyId),eq(s.surveyVersions.version,s.surveyInvites.version))).leftJoin(s.activities,eq(s.activities.id,s.surveyResponses.followupActivityId)).where(and(eq(s.surveyInvites.contactId, params.id),eq(s.surveyInvites.tenantId,auth.tenantId))).orderBy(desc(s.surveyInvites.createdAt)).limit(100);
      const ratings=await app.db.select().from(s.csSurveys).where(and(eq(s.csSurveys.tenantId,auth.tenantId),eq(s.csSurveys.contactId,params.id)));
      const linkRows = await app.db.select({ la: s.surveyLinkAccounts, link: s.surveyLinks, survey: s.surveys.name }).from(s.surveyLinkAccounts).innerJoin(s.surveyLinks, eq(s.surveyLinks.id, s.surveyLinkAccounts.linkId)).innerJoin(s.surveys, eq(s.surveys.id, s.surveyLinks.surveyId))
        .where(and(eq(s.surveyLinkAccounts.tenantId, auth.tenantId), eq(s.surveyLinkAccounts.contactId, params.id), isNull(s.surveyLinkAccounts.removedAt))).orderBy(desc(s.surveyLinkAccounts.createdAt));
      const linkName = new Map(linkRows.map((r) => [r.link.id, r.link.name]));
      const links = linkRows.map(({ la, link, survey }) => ({ id: la.id, survey, surveyId: link.surveyId, name: link.name, active: link.active && (!link.expiresAt || link.expiresAt > new Date()), url: absoluteLink(app.config, linkPath(link.slug, la.key)), openedAt: la.openedAt, openedCount: la.openedCount, responses: rows.filter((r) => r.i.linkId === link.id).length }));
      return { summary:satisfactionOf(ratings,new Date().toISOString().slice(0,10)), links, items: rows.map(({ i, survey, person, nps, response, definition, followup }) => ({ via: i.linkId ? linkName.get(i.linkId) ?? 'Link universal' : null, whatsappedAt: i.whatsappedAt, id: i.id, surveyId: i.surveyId, survey, person: person ?? i.respondentName, status: inviteStatus(i), createdAt: i.createdAt, respondedAt: i.respondedAt, expiresAt: i.expiresAt, npsScore: nps, csatScore: response?.answers[definition.questions.find(q=>q.type==='csat')?.key ?? ''] ?? null, delivery:deliveryOf(i), emailedAt:i.emailedAt, openedAt:i.openedAt, sendAttempts:i.sendAttempts, followup:response?.followupActivityId ? (followup?.csResult && followup.completedAt ? 'tratado' : 'pendente') : response && ((nps !== null && nps <= 6) || definition.questions.some(q=>q.type==='csat' && typeof response.answers[q.key]==='number' && Number(response.answers[q.key])<=2)) ? 'sem_responsavel' : null })) };
    },
  }),

  defineRoute({
    method:'GET',url:'/accounts/:id/surveys/recipients',summary:'Pessoas ativas da conta para convites',tag:'Sucesso do Cliente',module:'clientes',params:IdParams,
    handler:async ({app,auth,params}) => {
      await assertAccount(app.db,auth,params.id);
      const items=await app.db.select({id:s.accountStakeholders.id,name:s.people.name,email:s.people.email,active:s.accountStakeholders.active}).from(s.accountStakeholders).innerJoin(s.people,eq(s.people.id,s.accountStakeholders.personId)).where(and(eq(s.accountStakeholders.tenantId,auth.tenantId),eq(s.accountStakeholders.contactId,params.id),eq(s.accountStakeholders.active,true)));
      return {items};
    },
  }),
  defineRoute({
    method:'POST',url:'/survey-invites/:id/reissue',summary:'Gera novo link pessoal, invalida o anterior e preserva o convite',tag:'Sucesso do Cliente',module:'clientes',params:IdParams,
    body:z.object({days:z.number().int().min(1).max(90).default(15),sendEmail:z.boolean().default(false)}),
    handler:async ({app,auth,params,body,req}) => {
      const token=randomBytes(24).toString('base64url'), url='/p/'+token, expiresAt=new Date(Date.now()+body.days*86400000);
      const result=await app.db.transaction(async tx=>{
        const [i]=await tx.select().from(s.surveyInvites).where(and(eq(s.surveyInvites.id,params.id),eq(s.surveyInvites.tenantId,auth.tenantId))).limit(1).for('update');
        if(!i) throw notFound('Convite não encontrado.');
        await assertAccount(tx,auth,i.contactId);
        if(i.respondedAt || i.canceledAt) throw unprocessable('Convite respondido ou cancelado não pode ser reemitido.');
        if(i.lastSendAttemptAt && Date.now()-i.lastSendAttemptAt.getTime()<60000) throw unprocessable('Aguarde um minuto antes de reemitir.');
        if(body.sendEmail && !i.respondentEmail) throw unprocessable('Convite sem e-mail.');
        const [v]=await tx.select({def:s.surveyVersions.definition}).from(s.surveyVersions).where(and(eq(s.surveyVersions.surveyId,i.surveyId),eq(s.surveyVersions.version,i.version))).limit(1);
        if(!v) throw notFound('Versão não encontrada.');
        await tx.update(s.surveyInvites).set({tokenHash:hash(token),expiresAt,openedAt:null,emailedAt:null,deliveryStatus:body.sendEmail?'enviando':'nao_enviado',lastSendAttemptAt:new Date(),sendAttempts:i.sendAttempts+(body.sendEmail?1:0)}).where(eq(s.surveyInvites.id,i.id));
        return {i,def:v.def};
      });
      let emailed:{ok:boolean;error?:string}|null=null;
      if(body.sendEmail && result.i.respondentEmail){
        const r=await sendEmail(app.db,{tenantId:auth.tenantId,kind:'pesquisa',to:result.i.respondentEmail,subject:result.def.title,text:'Olá! Gostaríamos de ouvir sua opinião.\n\nResponda aqui: '+app.config.publicUrl+url+'\n\nEste link substitui o anterior.',createdBy:auth.userId});
        emailed=r.ok?{ok:true}:{ok:false,error:r.error};
        await app.db.update(s.surveyInvites).set({deliveryStatus:r.ok?'aceito':'falhou',...(r.ok?{emailedAt:new Date()}:{})}).where(and(eq(s.surveyInvites.id,params.id),eq(s.surveyInvites.tokenHash,hash(token))));
      }
      await audit(app.db,req,{action:'survey.invite.reissued',tenantId:auth.tenantId,actorId:auth.userId,entityType:'survey',entityId:result.i.surveyId,metadata:{inviteId:params.id,emailed:emailed?.ok??false}});
      return {url,expiresAt,emailed};
    },
  }),
  // ------------------------------------------------------------ revisão das atualizações
  defineRoute({
    method: 'GET', url: '/survey-updates', summary: 'Atualizações vindas de pesquisas (pendentes por padrão) nas contas visíveis', tag: 'Sucesso do Cliente', module: 'clientes',
    query: z.object({ status: z.enum(['pendente', 'aplicada', 'rejeitada', 'sem_alvo']).default('pendente') }),
    handler: async ({ app, auth, query: q }) => {
      const rows = await app.db.select({ u: s.surveyUpdates, account: s.contacts.name, person: s.people.name, survey: s.surveys.name, respondedAt: s.surveyResponses.createdAt, by: s.users.name })
        .from(s.surveyUpdates).innerJoin(s.contacts, eq(s.contacts.id, s.surveyUpdates.contactId)).innerJoin(s.surveyResponses, eq(s.surveyResponses.id, s.surveyUpdates.responseId)).innerJoin(s.surveys, eq(s.surveys.id, s.surveyResponses.surveyId))
        .leftJoin(s.accountStakeholders, eq(s.accountStakeholders.id, s.surveyUpdates.stakeholderId)).leftJoin(s.people, eq(s.people.id, s.accountStakeholders.personId)).leftJoin(s.users, eq(s.users.id, s.surveyUpdates.decidedBy))
        .where(and(eq(s.surveyUpdates.tenantId, auth.tenantId), eq(s.surveyUpdates.status, q.status), contactVisible(auth))).orderBy(desc(s.surveyUpdates.createdAt)).limit(200);
      return { canDecide: canManage(auth), items: rows.map(({ u, ...x }) => ({ ...u, ...x, destinationLabel: SURVEY_DESTINATION_LABELS[u.destination as keyof typeof SURVEY_DESTINATION_LABELS], decidedByName: x.by })) };
    },
  }),
  defineRoute({
    method: 'POST', url: '/survey-updates/:id/decide', summary: 'Aprova (aplica no cadastro) ou rejeita a atualização vinda da pesquisa', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams,
    body: z.object({ approve: z.boolean(), note: z.string().trim().max(500).default('') }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      if (!canManage(auth)) throw forbidden('Só a liderança revisa as atualizações vindas de pesquisas.');
      const [u] = await tx.select().from(s.surveyUpdates).where(and(eq(s.surveyUpdates.id, params.id), eq(s.surveyUpdates.tenantId, auth.tenantId))).limit(1).for('update');
      if (!u) throw notFound('Atualização não encontrada.');
      await assertAccount(tx, auth, u.contactId);
      if (u.status !== 'pendente') throw unprocessable('Esta atualização já foi decidida.');
      if (!body.approve && body.note.length < 5) throw unprocessable('Diga por que a atualização foi rejeitada.');
      let status: 'aplicada' | 'rejeitada' | 'sem_alvo' = body.approve ? 'aplicada' : 'rejeitada';
      if (body.approve) { if (!u.destination.startsWith('cs_') && canonical(await previousOf(tx,u.destination,u.stakeholderId)) !== canonical(u.previous)) throw unprocessable('O cadastro mudou desde a resposta. Revise os dados antes de decidir.'); const [inv] = await tx.select({ name: s.surveyInvites.respondentName }).from(s.surveyInvites).innerJoin(s.surveyResponses, eq(s.surveyResponses.inviteId, s.surveyInvites.id)).where(eq(s.surveyResponses.id, u.responseId)).limit(1); status = (await applyUpdate(tx, u, inv?.name ?? null, auth.userId)) ?? 'aplicada'; }
      await tx.update(s.surveyUpdates).set({ status, decidedBy: auth.userId, decidedAt: new Date(), note: body.note || null }).where(eq(s.surveyUpdates.id, u.id));
      if (u.destination.startsWith('cs_')) await recomputeAccounts(tx, auth.tenantId, [u.contactId]);
      return { status };
    }),
  }),

];
