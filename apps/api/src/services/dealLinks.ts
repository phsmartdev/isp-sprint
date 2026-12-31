/**
 * Quanto um chamado ou uma tarefa vale para a BK (ADR-149): as oportunidades vinculadas, com valor e etapa.
 * Só entram as oportunidades que a pessoa pode ver (mesma regra da lista de oportunidades); as outras viram só uma
 * contagem ("+1 fora do seu acesso"), sem título, valor ou dono. Sem "ver financeiro", o valor sai oculto pela
 * redação global de valores (campos *Cents).
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { STAGE_LABELS, type OpportunityStage } from '@isp/domain';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { notFound } from '../http/errors';
import { level } from './scope';
import { oppVisibility } from './opportunities';

export type Deal = { id: string; code: number; title: string; stage: string; stageLabel: string; valueCents: number | null; contactName: string | null; ownerName: string | null; lost: boolean };
export type DealSummary = { deals: Deal[]; hidden: number; valueCents: number; count: number };

/** Valor "em jogo": soma das oportunidades vinculadas que não foram perdidas. Sem valor informado não soma (nem vira zero na tela). */
export function summarize(deals: Deal[], hidden: number): DealSummary {
  return { deals, hidden, count: deals.length + hidden, valueCents: deals.filter((d) => !d.lost && d.valueCents != null).reduce((a, d) => a + (d.valueCents ?? 0), 0) };
}

/** Oportunidades visíveis entre os ids pedidos, já no formato da tela. */
export async function visibleDeals(db: DbOrTx, auth: AuthContext, ids: string[]): Promise<Map<string, Deal>> {
  const out = new Map<string, Deal>();
  const uniq = [...new Set(ids)];
  if (!uniq.length) return out;
  const rows = await db.select({ id: s.opportunities.id, code: s.opportunities.code, title: s.opportunities.title, stage: s.opportunities.stage, stageName: s.pipelineStages.name, valueCents: s.opportunities.valueCents, contactName: s.contacts.name, ownerName: s.users.name })
    .from(s.opportunities)
    .innerJoin(s.contacts, eq(s.contacts.id, s.opportunities.contactId))
    .leftJoin(s.users, eq(s.users.id, s.opportunities.ownerId))
    .leftJoin(s.pipelineStages, and(eq(s.pipelineStages.pipelineId, s.opportunities.pipelineId), eq(s.pipelineStages.key, s.opportunities.stage)))
    .where(and(oppVisibility(auth), inArray(s.opportunities.id, uniq)));
  for (const { stageName, ...r } of rows) out.set(r.id, { ...r, stageLabel: stageName ?? STAGE_LABELS[r.stage as OpportunityStage] ?? r.stage, lost: r.stage === 'perdida' });
  return out;
}

/** Resumo por chamado (número do GLPI) das oportunidades vinculadas. */
export async function ticketDeals(db: DbOrTx, auth: AuthContext, glpiIds: number[]): Promise<Map<number, DealSummary>> {
  const out = new Map<number, DealSummary>();
  if (!glpiIds.length) return out;
  const links = await db.select({ glpiId: s.glpiTicketOpportunities.glpiId, opportunityId: s.glpiTicketOpportunities.opportunityId })
    .from(s.glpiTicketOpportunities)
    .innerJoin(s.opportunities, and(eq(s.opportunities.id, s.glpiTicketOpportunities.opportunityId), isNull(s.opportunities.deletedAt)))
    .where(and(eq(s.glpiTicketOpportunities.tenantId, auth.tenantId), inArray(s.glpiTicketOpportunities.glpiId, [...new Set(glpiIds)])));
  if (!links.length) return out;
  const vis = await visibleDeals(db, auth, links.map((l) => l.opportunityId));
  const by = new Map<number, { deals: Deal[]; hidden: number }>();
  for (const l of links) {
    const e = by.get(l.glpiId) ?? { deals: [], hidden: 0 };
    const d = vis.get(l.opportunityId);
    if (d) e.deals.push(d); else e.hidden++;
    by.set(l.glpiId, e);
  }
  for (const [k, v] of by) out.set(k, summarize(v.deals.sort((a, b) => (b.valueCents ?? 0) - (a.valueCents ?? 0)), v.hidden));
  return out;
}

/**
 * Chamado da fila dos Dados Planejados que a pessoa pode ver: quem vê tudo, a equipe que executa (pessoa ou grupo do
 * GLPI) ou quem abriu/acompanha. Mesmo 404 para "não existe" e "não é seu".
 */
export async function visibleQueueTicket(db: DbOrTx, auth: AuthContext, id: string) {
  const [r] = await db.select().from(s.glpiQueueTickets).where(and(eq(s.glpiQueueTickets.id, id), eq(s.glpiQueueTickets.tenantId, auth.tenantId), isNull(s.glpiQueueTickets.removedAt))).limit(1);
  if (!r) throw notFound('Chamado não encontrado.');
  const [me] = await db.select({ glpiGroupIds: s.users.glpiGroupIds, glpiUserId: s.users.glpiUserId, name: s.users.name }).from(s.users).where(eq(s.users.id, auth.userId)).limit(1);
  const myGroups = me?.glpiGroupIds ?? [];
  const team = r.userIds.includes(auth.userId) || r.groupIds.some((g) => myGroups.includes(g));
  const requester = r.requesterUserIds.includes(auth.userId) || r.relatedUserIds.includes(auth.userId);
  const all = level(auth, 'inicio') === 'total';
  if (!all && !team && !requester) throw notFound('Chamado não encontrado.');
  return { r, me, team };
}
