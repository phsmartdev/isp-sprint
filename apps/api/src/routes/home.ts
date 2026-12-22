import { marketingDigital } from '../services/digitalMarketing';
import { areaHome, homeContext, homeLevel } from '../services/homeContext';
import { forbidden } from '../http/errors';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { pipelinesOf, resolvePipeline } from '../services/instructions';
import { z } from 'zod';
import { defineRoute } from '../http/route';
import { periodBounds } from '../services/period';
import * as s from '../db/schema';
import { level, ownerScope, visibleUserIds } from '../services/scope';
import { opportunityDisplayValue, opportunityDto, opportunityQuery } from '../services/opportunities';
import { opportunityKpis } from './opportunities';
import { pctDelta, ratio } from '../services/metrics';
import { strategicContribution } from '../services/strategicContribution';
import { ensureFreshEvents } from '../services/businessEvents';

/** Início: visão do dia na carteira visível pelo nível do módulo Início. */
export const homeRoutes = [
  defineRoute({ method:'GET', url:'/home/digital', summary:'Métricas e publicações do site para Home de Marketing', tag:'Início', module:'inicio', handler:async ({app,auth})=>{ const ctx=await homeContext(app.db,auth); if(!ctx.available.includes('marketing')) throw forbidden('Home de Marketing indisponível.'); return marketingDigital(app.db,auth.tenantId); } }),
  defineRoute({ method: 'GET', url: '/home/context', summary: 'Homes disponíveis e preferida', tag: 'Início', module: 'inicio', handler: async ({ app, auth }) => homeContext(app.db, auth) }),
  defineRoute({ method: 'GET', url: '/home/area', summary: 'Resumo contextual com dados autorizados', tag: 'Início', module: 'inicio', query: z.object({ model: z.enum(['marketing', 'sucesso_cliente', 'geral']) }), handler: async ({ app, auth, query }) => areaHome(app.db, auth, query.model) }),
  defineRoute({
    method: 'GET',
    url: '/home',
    summary: 'Início: indicadores, meta do mês, agenda de hoje, pipeline e oportunidades recentes',
    tag: 'Início',
    module: 'inicio',
    query: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), pipelineId: z.string().uuid().optional() }),
    handler: async ({ app, auth: original, query }) => {
      const ctx = await homeContext(app.db, original);
      if (!ctx.available.includes('comercial')) throw forbidden('Home Comercial indisponível.');
      const auth = { ...original, access: { ...original.access, inicio: homeLevel(original, 'oportunidades') } };
      const tz = auth.timezone;
      // período escolhido no Início; padrão: do dia 1 do mês até hoje (no fuso da empresa)
      const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
      const from = query.from ?? `${todayStr.slice(0, 7)}-01`;
      const to = query.to && query.to >= from ? query.to : todayStr < from ? from : todayStr;
      const p = periodBounds(auth, from, to);
      const oppScope = ownerScope(auth, 'inicio', { tenantId: s.opportunities.tenantId, ownerId: s.opportunities.ownerId, deletedAt: s.opportunities.deletedAt });
      const leadScope = ownerScope({ ...auth, access: { ...auth.access, leads: homeLevel(original, 'leads') } }, 'leads', { tenantId: s.leads.tenantId, ownerId: s.leads.ownerId, deletedAt: s.leads.deletedAt });
      const users = visibleUserIds(auth, 'inicio');
      const localDay = sql`(${s.activities.dueAt} at time zone ${tz})::date`;
      const today = sql`(now() at time zone ${tz})::date`;

      await ensureFreshEvents(app.db, auth.tenantId);
      const strategy = await strategicContribution(app.db, auth, todayStr);
      const pipe = await resolvePipeline(app.db, auth.tenantId, { userId: auth.userId, total: level(auth, 'oportunidades') === 'total', pipelineId: query.pipelineId });
      const [oppK, actK, month, goals, agenda, pipeline, recent] = await Promise.all([
        // o período vale para tudo: situação no fim do período escolhido (no período que termina hoje, é a situação de agora)
        opportunityKpis(app.db, auth, 'inicio', { end: p.to, prevEnd: p.prevTo, past: to < todayStr }),
        app.db
          .select({
            today: sql<number>`count(*) filter (where ${localDay} = ${today})::int`,
            yesterday: sql<number>`count(*) filter (where ${localDay} = ${today} - 1)::int`,
          })
          .from(s.activities)
          .where(and(eq(s.activities.tenantId, auth.tenantId), isNull(s.activities.deletedAt), eq(s.activities.ownerId, auth.userId), sql`${ctx.access.agenda}`)),
        app.db.execute<{ won: number; won_prev: number; proposals: number; proposals_prev: number; leads: number; leads_prev: number }>(sql`
          select
            (select count(*) from ${s.opportunities} where ${oppScope} and ${p.inCur(s.opportunities.wonAt)})::int won,
            (select count(*) from ${s.opportunities} where ${oppScope} and ${p.inPrev(s.opportunities.wonAt)})::int won_prev,
            (select count(*) from ${s.opportunities} where ${oppScope} and ${s.opportunities.proposalStatus} in ('enviada','aceita') and ${p.inCur(s.opportunities.createdAt)})::int proposals,
            (select count(*) from ${s.opportunities} where ${oppScope} and ${s.opportunities.proposalStatus} in ('enviada','aceita') and ${p.inPrev(s.opportunities.createdAt)})::int proposals_prev,
            (select count(*) from ${s.leads} where ${leadScope} and ${original.modules.marketing && !original.disabledFeatures.includes('marketing.leads')} and ${p.inCur(s.leads.createdAt)})::int leads,
            (select count(*) from ${s.leads} where ${leadScope} and ${original.modules.marketing && !original.disabledFeatures.includes('marketing.leads')} and ${p.inPrev(s.leads.createdAt)})::int leads_prev`),
        app.db
          .select({ sales: sql<number>`coalesce(sum(${s.users.goalSales}),0)::int`, proposals: sql<number>`coalesce(sum(${s.users.goalProposals}),0)::int`, leads: sql<number>`coalesce(sum(${s.users.goalLeads}),0)::int` })
          .from(s.users)
          .where(and(eq(s.users.tenantId, auth.tenantId), eq(s.users.active, true), users === 'all' ? undefined : inArray(s.users.id, users.length ? users : [auth.userId]))),
        app.db
          .select({ id: s.activities.id, type: s.activities.type, title: s.activities.title, notes: s.activities.notes, dueAt: s.activities.dueAt, completedAt: s.activities.completedAt, rowVersion: s.activities.rowVersion, opportunityId: s.activities.opportunityId, contractId: s.activities.contractId, contactId: s.activities.contactId, projectId: s.activities.projectId })
          .from(s.activities)
          .where(and(eq(s.activities.tenantId, auth.tenantId), isNull(s.activities.deletedAt), eq(s.activities.ownerId, auth.userId), sql`${localDay} = ${today}`, sql`${ctx.access.agenda}`))
          .orderBy(asc(s.activities.dueAt))
          .limit(5),
        // funil: abertas criadas até o fim do período (num período passado, também as que estavam abertas nele), por jornada e etapa
        app.db
          .select({ pipelineId: s.opportunities.pipelineId, stage: s.opportunities.stage, n: sql<number>`count(*)::int`, value: sql<number>`coalesce(sum(${opportunityDisplayValue}),0)::bigint` })
          .from(s.opportunities)
          .where(and(oppScope, sql`${s.opportunities.createdAt} < ${p.to}`,
            to < todayStr ? sql`(coalesce(${s.opportunities.wonAt}, ${s.opportunities.lostAt}, 'infinity') >= ${p.to} or ${s.opportunities.stage} not in ('ganha','perdida'))` : sql`${s.opportunities.stage} not in ('ganha','perdida')`))
          .groupBy(s.opportunities.pipelineId, s.opportunities.stage),
        // recentes: movimentadas no período
        opportunityQuery(app.db, true).where(and(oppScope, sql`${s.opportunities.createdAt} < ${p.to}`, sql`${s.opportunities.updatedAt} >= ${p.from}`)).orderBy(desc(s.opportunities.updatedAt)).limit(5),
      ]);
      const m = month.rows[0]!;
      const g = goals[0]!;
      const a = actK[0]!;
      return {
        kpis: [
          oppK.find((k) => k.key === 'abertas')!,
          oppK.find((k) => k.key === 'valor')!,
          { key: 'atividades_hoje', label: 'Atividades hoje', value: a.today, delta: null, deltaAbs: a.today - a.yesterday, unit: 'count', formula: 'Suas atividades com data de hoje × ontem' },
          oppK.find((k) => k.key === 'propostas')!,
        ],
        goal: {
          sales: m.won,
          target: g.sales,
          progress: ratio(m.won, g.sales),
          delta: pctDelta(m.won, m.won_prev),
          formula: 'Vendas fechadas (ganho comercial) no período escolhido ÷ meta de vendas cadastrada em Configurações → Usuários. Comparação: período anterior de mesmo tamanho.',
        },
        performance: [
          { key: 'vendas', label: 'Vendas', value: m.won, target: g.sales, progress: ratio(m.won, g.sales) },
          { key: 'propostas', label: 'Propostas enviadas', value: m.proposals, target: g.proposals, progress: ratio(m.proposals, g.proposals) },
          ...(original.modules.marketing && !original.disabledFeatures.includes('marketing.leads') && homeLevel(original, 'leads') !== 'nenhum' ? [{ key: 'leads', label: 'Novos leads', value: m.leads, target: g.leads, progress: ratio(m.leads, g.leads) }] : []),
        ],
        agenda: agenda.map((x) => ({ ...x, overdue: !x.completedAt && !!x.dueAt && x.dueAt < new Date() })),
        pipelineName: pipe.name,
        pipelineId: pipe.id,
        pipeline: (() => {
          const mine = pipeline.filter((r) => r.pipelineId === pipe.id);
          const open = pipe.stages.filter((st) => st.kind === 'open');
          const rows = open.map((st) => {
            const row = mine.find((r) => r.stage === st.key);
            return { stage: st.key, name: st.name, color: st.color, count: row?.n ?? 0, valueCents: Number(row?.value ?? 0) };
          });
          // abertas numa etapa que a jornada não tem mais (etapa renomeada/removida): aparecem juntas, para o total bater com o card
          const orphan = mine.filter((r) => !open.some((st) => st.key === r.stage));
          if (orphan.length) rows.push({ stage: '_outras', name: 'Outras etapas', color: null, count: orphan.reduce((t, r) => t + r.n, 0), valueCents: orphan.reduce((t, r) => t + Number(r.value), 0) });
          return rows;
        })(),
        // abertas em cada jornada (o card "Oportunidades abertas" soma todas; o funil mostra uma por vez)
        pipelines: (await pipelinesOf(app.db, auth.tenantId)).map((pl) => ({ id: pl.id, name: pl.name, open: pipeline.filter((r) => r.pipelineId === pl.id).reduce((t, r) => t + r.n, 0) })).filter((pl) => pl.open > 0 || pl.id === pipe.id),
        recent: recent.map((o) => opportunityDto(o)),
        today: new Date().toISOString(),
        period: { from, to },
        strategy,
      };
    },
  }),
];
