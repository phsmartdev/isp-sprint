/**
 * Respostas de pesquisa (convite pessoal ou link universal): validar, gravar, aplicar no cadastro e abrir o
 * acompanhamento quando a nota é ruim. Usado pelas rotas internas e pelo portal da pesquisa (ADR-146).
 */
import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { answerErrors, updatesFrom, type AnswerValue, type SurveyDefinition } from '@isp/domain';
import { unprocessable } from '../http/errors';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { createSatisfactionFollowup, isNegativeRating } from './satisfaction';

export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

/** Aplica o que a resposta muda no cadastro. Nunca toca na influência. */
export async function applyUpdate(db: DbOrTx, u: typeof s.surveyUpdates.$inferSelect, respondent: string | null, actorId: string | null) {
  const v = u.value as string | number;
  if (u.destination === 'cs_nps' || u.destination === 'cs_csat') {
    const [response] = await db.select().from(s.surveyResponses).where(and(eq(s.surveyResponses.id, u.responseId), eq(s.surveyResponses.tenantId, u.tenantId))).limit(1);
    if (!response) return 'sem_alvo' as const;
    await db.insert(s.csSurveys).values({ tenantId: u.tenantId, contactId: u.contactId, kind: u.destination === 'cs_nps' ? 'nps' : 'csat', score: Number(v), scale: u.destination === 'cs_nps' ? 10 : 5, respondent, stakeholderId: u.stakeholderId, surveyResponseId: response.id, followupActivityId: response.followupActivityId, comment: null, respondedAt: response.createdAt.toISOString().slice(0, 10), actorId });
    // A conta pode ter vários contratos. Não concluir uma jornada sem associação explícita.
    return null;
  }
  if (!u.stakeholderId) return 'sem_alvo' as const;
  const [st] = await db.select().from(s.accountStakeholders).where(eq(s.accountStakeholders.id, u.stakeholderId)).limit(1);
  if (!st) return 'sem_alvo' as const;
  if (u.destination === 'stakeholder_interesse' || u.destination === 'stakeholder_posicionamento') {
    const field = u.destination === 'stakeholder_interesse' ? 'interest' : 'stance';
    await db.update(s.accountStakeholders).set({ [field]: String(v), rowVersion: st.rowVersion + 1, updatedAt: new Date() }).where(eq(s.accountStakeholders.id, st.id));
    await db.insert(s.stakeholderEvents).values({ tenantId: u.tenantId, stakeholderId: st.id, type: 'alterado', payload: { fields: [field], from: st[field], to: v, via: 'pesquisa', surveyUpdateId: u.id }, actorId });
  } else {
    const field = u.destination === 'pessoa_email' ? 'email' : 'phone';
    await db.update(s.people).set({ [field]: field === 'email' ? String(v).toLowerCase() : String(v), updatedAt: new Date(), rowVersion: sql`${s.people.rowVersion} + 1` }).where(eq(s.people.id, st.personId));
    await db.insert(s.stakeholderEvents).values({ tenantId: u.tenantId, stakeholderId: st.id, type: 'alterado', payload: { fields: [field], to: v, via: 'pesquisa', surveyUpdateId: u.id }, actorId });
  }
  return null;
}

export async function previousOf(db: DbOrTx, destination: string, stakeholderId: string | null) {
  if (!stakeholderId || destination.startsWith('cs_')) return null;
  const [r] = await db.select({ interest: s.accountStakeholders.interest, stance: s.accountStakeholders.stance, email: s.people.email, phone: s.people.phone }).from(s.accountStakeholders).innerJoin(s.people, eq(s.people.id, s.accountStakeholders.personId)).where(eq(s.accountStakeholders.id, stakeholderId)).limit(1);
  if (!r) return null;
  return destination === 'stakeholder_interesse' ? r.interest : destination === 'stakeholder_posicionamento' ? r.stance : destination === 'pessoa_email' ? r.email : r.phone;
}

/** Valida as respostas contra a versão da pesquisa; devolve as respostas normalizadas ou lança 422 com os campos. */
export function checkAnswers(def: SurveyDefinition, raw: Record<string, unknown>) {
  const answers = Object.fromEntries(def.questions.map((q) => [q.key, (raw[q.key] ?? null) as AnswerValue]));
  const errs = answerErrors(def, answers);
  for (const q of def.questions) {
    const val = answers[q.key];
    if (typeof val !== 'string' || !val.trim()) continue;
    if (q.destination === 'pessoa_email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim())) errs[q.key] = 'Informe um e-mail válido.';
    if (q.destination === 'pessoa_telefone' && !/^\d{8,15}$/.test(val.replace(/\D/g, ''))) errs[q.key] = 'Informe um telefone válido.';
  }
  if (Object.keys(errs).length) throw unprocessable('Confira as respostas destacadas.', Object.entries(errs).map(([path, message]) => ({ path, message })));
  const npsQ = def.questions.find((q) => q.type === 'nps');
  return { answers, npsScore: npsQ && typeof answers[npsQ.key] === 'number' ? (answers[npsQ.key] as number) : null };
}

/** Grava a resposta de um convite (já travado na transação) e tudo o que ela dispara. */
export async function recordResponse(tx: DbOrTx, i: typeof s.surveyInvites.$inferSelect, def: SurveyDefinition, raw: Record<string, unknown>) {
  const { answers, npsScore } = checkAnswers(def, raw);
  const [r] = await tx.insert(s.surveyResponses).values({ tenantId: i.tenantId, inviteId: i.id, surveyId: i.surveyId, version: i.version, contactId: i.contactId, stakeholderId: i.stakeholderId, answers, npsScore }).returning();
  await tx.update(s.surveyInvites).set({ respondedAt: new Date(), openedAt: i.openedAt ?? new Date() }).where(eq(s.surveyInvites.id, i.id));
  const negative = def.questions.filter((q) => (q.type === 'nps' || q.type === 'csat') && typeof answers[q.key] === 'number' && isNegativeRating(q.type, Number(answers[q.key])));
  if (negative.length) {
    const activityId = await createSatisfactionFollowup(tx, i.tenantId, i.contactId, null, 'Resposta de pesquisa com insatisfação. Avalie o retorno e registre a tratativa na conta.');
    if (activityId) await tx.update(s.surveyResponses).set({ followupActivityId: activityId }).where(eq(s.surveyResponses.id, r!.id));
  }
  for (const up of updatesFrom(def, answers)) {
    const previous = await previousOf(tx, up.destination, i.stakeholderId);
    const [row] = await tx.insert(s.surveyUpdates).values({ tenantId: i.tenantId, responseId: r!.id, contactId: i.contactId, stakeholderId: i.stakeholderId, destination: up.destination, value: up.value, previous, status: 'pendente' }).returning();
    if (up.mode === 'automatica') { const st = await applyUpdate(tx, row!, i.respondentName, null); await tx.update(s.surveyUpdates).set({ status: st ?? 'aplicada', decidedAt: new Date() }).where(eq(s.surveyUpdates.id, row!.id)); }
  }
  return { responseId: r!.id, npsScore };
}
