/**
 * Marketing → ABM, fase 7: Painel ABM do trimestre em três camadas (estratégica, tática e operacional).
 * Reaproveita o plano, os resultados, a cobertura de stakeholders e o investimento que já existem; não guarda nada.
 * Cada número traz fonte, período e denominador. Sem dado é "indisponível", nunca zero. Tudo segue o nível de acesso
 * de quem consulta em Contas e Oportunidades (Configurações › Segurança; com "Total", o time todo vê todas as contas); valores de investimento só para Diretoria e Gestão do orçamento.
 */
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { ABM_STRATEGIC_CLASSES, QPLAY_STATUSES, pctOf, strategicFigures, type QPlayStatus } from '@isp/domain';
import { defineRoute, IdParams, type RouteDef } from '../http/route';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { ownerScope } from '../services/scope';
import { loadPlan, planView } from './abmPlan';
import { planResults } from './abmEvaluation';
import { investmentOf, seesFinance } from './abmInvestment';
import { coverageFor } from './abmIntel';

const oppVisible = (auth: AuthContext) => ownerScope(auth, 'oportunidades', { tenantId: s.opportunities.tenantId, ownerId: s.opportunities.ownerId, deletedAt: s.opportunities.deletedAt });

export async function abmPanel(db: DbOrTx, auth: AuthContext, planId: string) {
  const p = await loadPlan(db, auth, planId);
  const view = await planView(db, auth, p);
  const from = p.startsOn, to = p.endsOn;
  const ids = view.accounts.map((a) => a.contactId);
  const n = ids.length;

  // ---------------------------------------------------------------- estratégica: oportunidades das contas-alvo (escopo do CRM)
  const opps = ids.length ? await db.select({
    contactId: s.opportunities.contactId, stage: s.opportunities.stage, valueCents: s.opportunities.valueCents, createdAt: s.opportunities.createdAt, wonAt: s.opportunities.wonAt, lostAt: s.opportunities.lostAt,
    // colunas qualificadas: dentro da subconsulta, o nome solto apontaria para a tabela de contratos
    hadContractBefore: sql<boolean>`exists(select 1 from contracts c where c.tenant_id = "opportunities"."tenant_id" and c.contact_id = "opportunities"."contact_id" and c.created_at < coalesce("opportunities"."won_at", now()) and c.opportunity_id is distinct from "opportunities"."id")`,
  }).from(s.opportunities).where(and(inArray(s.opportunities.contactId, ids), oppVisible(auth))) : [];
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  const strategic = strategicFigures(opps.map((o) => ({ ...o, valueCents: o.valueCents == null ? null : Number(o.valueCents), createdAt: o.createdAt.toISOString(), wonAt: iso(o.wonAt), lostAt: iso(o.lostAt) })), from, to);

  // ---------------------------------------------------------------- tática
  const plays = await db.select({ id: s.abmQuarterPlays.id, status: s.abmQuarterPlays.status, title: s.abmQuarterPlays.title }).from(s.abmQuarterPlays).where(eq(s.abmQuarterPlays.planId, p.id));
  const playIds = plays.map((q) => q.id);
  // engajamento: resultado validado com engajamento no período, ou reunião/visita concluída com a conta no período
  const engagedResults = playIds.length && ids.length ? await db.select({ contactId: s.abmQplayResults.contactId }).from(s.abmQplayResults)
    .where(and(inArray(s.abmQplayResults.quarterPlayId, playIds), inArray(s.abmQplayResults.contactId, ids), eq(s.abmQplayResults.status, 'validado'), eq(s.abmQplayResults.engaged, true))) : [];
  const meetings = ids.length ? await db.select({ contactId: s.activities.contactId, type: s.activities.type }).from(s.activities)
    .where(and(eq(s.activities.tenantId, auth.tenantId), inArray(s.activities.contactId, ids), inArray(s.activities.type, ['reuniao', 'visita']), isNull(s.activities.deletedAt),
      sql`${s.activities.completedAt} >= ${from}::date and ${s.activities.completedAt} < (${to}::date + 1)`)) : [];
  const engaged = new Set([...engagedResults.map((r) => r.contactId), ...meetings.map((m) => m.contactId!)]).size;
  const cov = await coverageFor(db, auth, ids);
  const roleHits = [...cov.values()].reduce((t, c) => t + Math.round((c.items.find((i) => i.key === 'papeis')?.score ?? 0) * 4), 0);
  const newOpps = opps.filter((o) => o.createdAt.toISOString().slice(0, 10) >= from && o.createdAt.toISOString().slice(0, 10) <= to);
  const tactical = {
    engaged: { count: engaged, base: n, pct: pctOf(engaged, n) },
    coverage: { mapped: roleHits, expected: n * 4, pct: pctOf(roleHits, n * 4) },
    meetings: { count: meetings.filter((m) => m.type === 'reuniao').length, visits: meetings.filter((m) => m.type === 'visita').length },
    opportunities: { count: newOpps.length, valueCents: newOpps.reduce((t, o) => t + Number(o.valueCents ?? 0), 0) },
  };

  // ---------------------------------------------------------------- operacional
  const byClass = Object.fromEntries([...ABM_STRATEGIC_CLASSES, 'sem_classe'].map((k) => [k, view.accounts.filter((a) => (a.classKey ?? 'sem_classe') === k).length]));
  const playsByStatus = Object.fromEntries(QPLAY_STATUSES.map((k) => [k, plays.filter((q) => q.status === k).length])) as Record<QPlayStatus, number>;
  const tasks = playIds.length ? await db.select({ total: sql<number>`count(*)::int`, done: sql<number>`count(*) filter (where ${s.activities.completedAt} is not null)::int` })
    .from(s.abmPlayRunSteps).innerJoin(s.abmPlayRuns, eq(s.abmPlayRuns.id, s.abmPlayRunSteps.runId)).innerJoin(s.activities, eq(s.activities.id, s.abmPlayRunSteps.activityId))
    .where(and(inArray(s.abmPlayRuns.quarterPlayId, playIds), isNull(s.activities.deletedAt))) : [{ total: 0, done: 0 }];
  const results = await planResults(db, auth, p.id);
  const finance = seesFinance(auth);
  const inv = finance ? (await investmentOf(db, auth, await db.select().from(s.abmQuarterPlays).where(and(eq(s.abmQuarterPlays.planId, p.id), ne(s.abmQuarterPlays.status, 'rascunho'))))).figures : null;
  const next = ids.length ? await db.select({ contactId: s.abmAccounts.contactId, name: s.contacts.name, nextStep: s.abmAccounts.nextStep, nextStepOn: s.abmAccounts.nextStepOn })
    .from(s.abmAccounts).innerJoin(s.contacts, eq(s.contacts.id, s.abmAccounts.contactId))
    .where(and(eq(s.abmAccounts.tenantId, auth.tenantId), inArray(s.abmAccounts.contactId, ids), sql`${s.abmAccounts.nextStep} is not null`))
    .orderBy(sql`${s.abmAccounts.nextStepOn} asc nulls last`).limit(8) : [];
  const t = tasks[0] ?? { total: 0, done: 0 };
  return {
    period: { year: p.year, quarter: p.quarter, from, to, status: p.status },
    accounts: n, hiddenAccounts: view.hiddenAccounts,
    strategic: {
      ...strategic,
      revenue: null as number | null,
      notes: [
        'Receita realizada das contas-alvo: indisponível até existir fonte financeira autorizada de faturamento no RevOps (contrato assinado não é receita).',
        'Retenção: indisponível; aquisição e expansão vêm dos negócios ganhos no período (com ou sem contrato anterior da conta).',
      ],
      source: `Oportunidades das contas-alvo no CRM. Ganhos e perdidos com data entre ${from} e ${to}; pipeline = abertas hoje.`,
    },
    tactical: { ...tactical, source: 'Engajamento: resultado validado com engajamento nas plays ou reunião/visita concluída no período. Cobertura: papéis-chave (decide, aprova o gasto, avalia, usa) mapeados ÷ 4 por conta. Visitante de site não é identificado.' },
    operational: {
      tiers: view.pyramid.tiers.map((x) => ({ tier: x.tier, count: x.accounts.length })), pending: view.pyramid.pending.length, byClass,
      plays: { total: plays.length, byStatus: playsByStatus },
      tasks: { done: t.done, total: t.total, pct: pctOf(t.done, t.total) },
      results: results.totals,
      investment: inv ? { planned: inv.planned, current: inv.current, committed: inv.committed, realized: inv.realized, roi: inv.roi } : null,
      nextSteps: next,
      source: 'Plano do trimestre, plays, tarefas criadas pelas plays e avaliações validadas.',
    },
    you: { finance },
  };
}

export const abmPanelRoutes: RouteDef<any, any, any>[] = [
  defineRoute({
    method: 'GET', url: '/abm/plans/:id/panel', summary: 'Painel ABM do trimestre: estratégico (pipeline, ganhos por aquisição/expansão, taxa de ganho), tático (engajamento, cobertura, reuniões, oportunidades) e operacional (Tier, classe, pendências, plays, ações, resultados, investimento e próximos passos), com fonte e denominadores', tag: 'Marketing', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => abmPanel(app.db, auth, params.id),
  }),
];
