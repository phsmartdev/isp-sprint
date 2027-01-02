import { syncBidProject } from '../services/bidProjects';
import { isBid } from './opportunityItems';
import { consumeForOpportunity, reverseForOpportunity } from '../services/contractLedger';
import { GenBody, branchDefaultTemplate, generateProposal, hasProposal, isProposalStage } from '../services/proposalGen';
import { accountContracts, CS_KEY, csOnStage, ensureAccountCard, isBaseCustomer } from '../services/customerSuccess';
import { freshSnapshot } from '../services/cs';
import { snapshotEconomicsOnWon } from '../services/economics';
import { groupBy } from '../services/group';
import { onArpOpportunityWon, releaseOpportunity } from '../services/arpOpportunity';
import { onContractItemsLost, onContractItemsReopened, onContractItemsWon } from './commitmentControl';
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { OpportunityCreate, OpportunityListQuery, OpportunityTransition, OpportunityUpdate, SALE_TYPE_LABELS, stageAppliesTo, type SaleTypeKey } from '@isp/shared';
import { assertLossReason } from '../services/lossReasons';
import { confirmProposalNumber, releaseProposalNumber } from '../services/proposalNumber';
import { pipelinesOf, resolvePipeline, getActiveInstruction } from '../services/instructions';
import { checkStageRequirements } from '../services/requirements';
import { notifyDealWon } from '../services/alerts';
import { celebrateDealWon } from '../services/people/achievements';
import { runAutomations } from '../services/automations';
import { TERMINAL_STAGES, atLeast, validateTransition, type OpportunityStage } from '@isp/domain';
import { defineRoute, IdParams } from '../http/route';
import { conflict, unprocessable, forbidden } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { assertPortAvailable, portUsage } from '../services/ports';
import { assertBranch, bumpVersion, detailsPatch, createOpportunity, loadOpportunity, opportunityDisplayValue, opportunityDto, opportunityQuery, oppVisibility, planPrice, canEditOpportunity } from '../services/opportunities';
import { assertAssignableUser, assertTenantRefs, level, ownerScope } from '../services/scope';
import { audit } from '../services/audit';
import { pctDelta } from '../services/metrics';

const SORTS = {
  updated_at: s.opportunities.updatedAt,
  created_at: s.opportunities.createdAt,
  title: s.opportunities.title,
  value_cents: opportunityDisplayValue,
  next_action_at: s.opportunities.nextActionAt,
  stage: s.opportunities.stage,
} as const;

/** Filtro avançado: conta, solicitante (quem abriu), nome do deal, produto e qual data o período filtra. */
const ADVANCED = {
  contactId: z.string().uuid().optional(),
  createdBy: z.string().uuid().optional(),
  title: z.string().trim().max(100).optional(),
  product: z.string().trim().max(100).optional(),
  dateField: z.enum(['criacao', 'fechamento', 'movimentacao', 'proxima_acao']).optional(),
};
const FilterQuery = z.object({
  q: z.string().trim().max(100).optional(),
  ownerId: z.union([z.string().uuid(), z.literal('me')]).optional(),
  sourceId: z.string().uuid().optional(),
  planId: z.string().uuid().optional(),
  pipelineId: z.string().uuid().optional(),
  /** período (dia no fuso de São Paulo) da data escolhida em `dateField` (padrão: criação) */
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  ...ADVANCED,
  /** Kanban: colunas em aberto (padrão), de venda fechada, de perdidas ou todas */
  status: z.enum(['abertas', 'pausadas', 'ganhas', 'perdidas', 'todas']).default('abertas'),
});

const OPEN = sql`${s.opportunities.stage} not in ('ganha','perdida')`;
const PAUSED = sql`${s.opportunities.pausedAt} is not null and (${s.opportunities.pausedUntil} is null or ${s.opportunities.pausedUntil} >= current_date)`;

type AdvancedFilter = { contactId?: string; createdBy?: string; title?: string; product?: string; dateField?: 'criacao' | 'fechamento' | 'movimentacao' | 'proxima_acao' };
function filters(auth: AuthContext, f: { q?: string; ownerId?: string; sourceId?: string; planId?: string; pipelineId?: string; from?: string; to?: string } & AdvancedFilter) {
  const where: SQL[] = [oppVisibility(auth)];
  if (f.q) {
    const term = `%${f.q.replace(/[%_\\]/g, '\\$&')}%`;
    where.push(or(ilike(s.opportunities.title, term), ilike(s.contacts.name, term), sql`${s.opportunities.code}::text = ${f.q.replace(/^OP-/i, '')}`)!);
  }
  if (f.ownerId === 'me') where.push(eq(s.opportunities.ownerId, auth.userId));
  else if (f.ownerId) where.push(eq(s.opportunities.ownerId, f.ownerId));
  if (f.sourceId) where.push(eq(s.opportunities.sourceId, f.sourceId));
  if (f.planId) where.push(eq(s.opportunities.planId, f.planId));
  if (f.pipelineId) where.push(eq(s.opportunities.pipelineId, f.pipelineId));
  const esc = (t: string) => `%${t.replace(/[%_\\]/g, '\\$&')}%`;
  if (f.contactId) where.push(eq(s.opportunities.contactId, f.contactId));
  if (f.createdBy) where.push(eq(s.opportunities.createdBy, f.createdBy));
  if (f.title) where.push(ilike(s.opportunities.title, esc(f.title)));
  if (f.product) where.push(sql`exists (select 1 from opportunity_items oi where oi.opportunity_id = ${s.opportunities.id} and oi.description ilike ${esc(f.product)})`);
  const col = f.dateField === 'fechamento' ? sql`coalesce(${s.opportunities.wonAt}, ${s.opportunities.lostAt})` : f.dateField === 'movimentacao' ? sql`${s.opportunities.stageChangedAt}` : f.dateField === 'proxima_acao' ? sql`${s.opportunities.nextActionAt}` : sql`${s.opportunities.createdAt}`;
  const day = sql`(${col} at time zone 'America/Sao_Paulo')::date`;
  if (f.from) where.push(sql`${day} >= ${f.from}::date`);
  if (f.to) where.push(sql`${day} <= ${f.to}::date`);
  return where;
}

/**
 * Indicadores de oportunidades da carteira visível. Comparações só com denominadores equivalentes:
 * posição atual × posição reconstruída no mesmo instante do mês anterior; vendas do mês até hoje ×
 * mesmo intervalo do mês anterior. Sem histórico, delta = null.
 */
/**
 * `at`: situação no fim de um período (filtro do Início): abertas e valor no fim do período × no fim do período anterior;
 * sem `at`, agora × mesmo dia do mês anterior.
 */
export async function opportunityKpis(db: DbOrTx, auth: AuthContext, module: 'oportunidades' | 'inicio' = 'oportunidades', at?: { end: SQL; prevEnd: SQL; past: boolean }, only?: SQL) {
  const tz = auth.timezone;
  const scope = ownerScope(auth, module, { tenantId: s.opportunities.tenantId, ownerId: s.opportunities.ownerId, deletedAt: s.opportunities.deletedAt });
  // filtros da tela (busca, conta, responsável, período...): os indicadores contam só as oportunidades filtradas
  const vis = only ? sql`${scope} and exists (select 1 from ${s.contacts} where ${s.contacts.id} = ${s.opportunities.contactId} and ${only})` : scope;
  const openAt = (t: SQL) => sql`${s.opportunities.createdAt} <= ${t} and coalesce(${s.opportunities.wonAt}, ${s.opportunities.lostAt}, 'infinity') > ${t}`;
  const monthStart = sql`(date_trunc('month', now() at time zone ${tz}) at time zone ${tz})`;
  const prevMonthStart = sql`(date_trunc('month', (now() at time zone ${tz}) - interval '1 month') at time zone ${tz})`;
  const prevSameMoment = sql`(now() - interval '1 month')`;
  const [r] = (
    await db.execute<{ open: number; open_prev: number; value: string; value_prev: string; working: number; proposals: number; won_mtd: number; won_prev_mtd: number }>(sql`
      select
        count(*) filter (where ${at?.past ? openAt(at.end) : sql`${s.opportunities.stage} not in ('ganha','perdida')`})::int open,
        count(*) filter (where ${openAt(at ? at.prevEnd : prevSameMoment)})::int open_prev,
        coalesce(sum(${opportunityDisplayValue}) filter (where ${at?.past ? openAt(at.end) : sql`${s.opportunities.stage} not in ('ganha','perdida')`}),0)::bigint value,
        coalesce(sum(${opportunityDisplayValue}) filter (where ${openAt(at ? at.prevEnd : prevSameMoment)}),0)::bigint value_prev,
        count(*) filter (where exists (select 1 from pipeline_stages ps where ps.pipeline_id = ${s.opportunities.pipelineId} and ps.key = ${s.opportunities.stage} and ps.kind = 'open' and ps.position > 0))::int working,
        count(*) filter (where ${s.opportunities.proposalStatus} = 'enviada' and ${s.opportunities.stage} not in ('ganha','perdida'))::int proposals,
        count(*) filter (where ${s.opportunities.wonAt} >= ${monthStart})::int won_mtd,
        count(*) filter (where ${s.opportunities.wonAt} >= ${prevMonthStart} and ${s.opportunities.wonAt} < ${prevSameMoment})::int won_prev_mtd
      from ${s.opportunities} where ${vis}`)
  ).rows;
  return [
    { key: 'abertas', label: 'Oportunidades', value: r!.open, delta: pctDelta(r!.open, r!.open_prev), unit: 'count', formula: 'Oportunidades abertas agora × abertas no mesmo dia do mês anterior' },
    { key: 'valor', label: 'Valor potencial', value: Number(r!.value), delta: pctDelta(Number(r!.value), Number(r!.value_prev)), unit: 'brl_cents', formula: 'Soma dos valores das oportunidades abertas. Nas cestas independentes, usa o preço de venda informado ou o sugerido salvo na viabilidade.' },
    { key: 'andamento', label: 'Em andamento', value: r!.working, delta: null, unit: 'count', formula: 'Abertas que já passaram da primeira etapa da jornada. Sem histórico de etapa para comparar.' },
    { key: 'propostas', label: 'Propostas enviadas', value: r!.proposals, delta: null, unit: 'count', formula: 'Abertas com proposta enviada e ainda sem resposta' },
    { key: 'vendas_mes', label: 'Vendas (mês)', value: r!.won_mtd, delta: pctDelta(r!.won_mtd, r!.won_prev_mtd), unit: 'count', formula: 'Vendas fechadas (ganho comercial) do dia 1 até hoje × mesmo intervalo do mês anterior. Não é contrato confirmado.' },
  ];
}

/** Cards por coluna no Kanban: o resto da etapa fica na Lista (contagem e valor continuam com o total). */
const PIPELINE_CARDS = 60;

export const opportunityRoutes = [
  defineRoute({
    method: 'GET',
    url: '/opportunities/summary',
    summary: 'Indicadores de oportunidades da carteira visível',
    tag: 'Oportunidades',
    module: 'oportunidades',
    query: FilterQuery.omit({ status: true }),
    handler: async ({ app, auth, query }) => {
      const active = Object.entries(query).some(([, v]) => v != null && v !== '');
      // o tipo de data sozinho (sem período) não filtra nada
      const real = active && Object.entries(query).some(([k, v]) => k !== 'dateField' && v != null && v !== '');
      return { kpis: await opportunityKpis(app.db, auth, 'oportunidades', undefined, real ? and(...filters(auth, query)) : undefined), filtered: real };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/opportunities/recent-wins',
    summary: 'Vendas fechadas desde um instante (até 24 h atrás), na carteira visível: o modo TV comemora cada uma com o parabéns',
    tag: 'Oportunidades',
    module: 'oportunidades',
    query: z.object({ since: z.string().datetime({ offset: true }) }),
    handler: async ({ app, auth, query }) => {
      const floor = Date.now() - 24 * 3_600_000;
      const since = new Date(Math.max(new Date(query.since).getTime(), floor));
      const rows = await app.db
        .select({ id: s.opportunities.id, title: s.opportunities.title, contactName: s.contacts.name, ownerName: s.users.name, wonAt: s.opportunities.wonAt })
        .from(s.opportunities)
        .leftJoin(s.contacts, eq(s.contacts.id, s.opportunities.contactId))
        .leftJoin(s.users, eq(s.users.id, s.opportunities.ownerId))
        .where(and(oppVisibility(auth), sql`${s.opportunities.wonAt} > ${since.toISOString()}::timestamptz`, isNull(s.opportunities.lostAt)))
        .orderBy(asc(s.opportunities.wonAt))
        .limit(20);
      return { items: rows.map((r) => ({ id: r.id, title: r.title || r.contactName || 'Oportunidade', ownerName: r.ownerName ?? '', wonAt: r.wonAt })) };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/opportunities',
    summary: 'Lista oportunidades (tabela) com filtros e paginação',
    tag: 'Oportunidades',
    module: 'oportunidades',
    query: OpportunityListQuery,
    handler: async ({ app, auth, query }) => {
      const where = filters(auth, query);
      if (query.stage) where.push(eq(s.opportunities.stage, query.stage));
      if (query.status === 'abertas') where.push(OPEN);
      if (query.status === 'encerradas') where.push(inArray(s.opportunities.stage, TERMINAL_STAGES as unknown as string[]));
      if (query.status === 'ganhas') where.push(eq(s.opportunities.stage, 'ganha'));
      if (query.status === 'pausadas') where.push(OPEN, PAUSED);
      if (query.status === 'perdidas') where.push(eq(s.opportunities.stage, 'perdida'));
      const cond = and(...where);
      const col = SORTS[query.sort];
      const [rows, [{ total } = { total: 0 }]] = await Promise.all([
        opportunityQuery(app.db, true)
          .where(cond)
          .orderBy(query.dir === 'asc' ? sql`${col} asc nulls last` : sql`${col} desc nulls last`, desc(s.opportunities.id))
          .limit(query.pageSize)
          .offset((query.page - 1) * query.pageSize),
        app.db.select({ total: sql<number>`count(*)::int` }).from(s.opportunities).innerJoin(s.contacts, eq(s.contacts.id, s.opportunities.contactId)).where(cond),
      ]);
      const now = new Date();
      return { items: rows.map((r) => ({ ...opportunityDto(r, now), canEdit: canEditOpportunity(auth, r.ownerId) })), page: query.page, pageSize: query.pageSize, total };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/pipeline',
    summary: 'Kanban: etapas do funil com contagem, valor e cards (fechadas e perdidas na etapa em que a ação aconteceu)',
    tag: 'Oportunidades',
    module: 'oportunidades',
    query: FilterQuery,
    handler: async ({ app, auth, query }) => {
      const pipe = await resolvePipeline(app.db, auth.tenantId, { pipelineId: query.pipelineId, userId: auth.userId, total: level(auth, 'oportunidades') === 'total' });
      const where = filters(auth, { ...query, pipelineId: pipe.id });
      // colunas: sempre as etapas abertas do funil. Venda fechada e perdida aparecem na etapa em que a ação aconteceu
      // (a etapa de onde saíram para "ganha"/"perdida", pelo histórico); sem histórico, na última etapa aberta.
      const open = pipe.stages.filter((st) => st.kind === 'open');
      const want = { abertas: ['open'], pausadas: ['open'], ganhas: ['won'], perdidas: ['lost'], todas: ['open', 'won', 'lost'] }[query.status];
      if (query.status === 'pausadas') where.push(PAUSED);
      const keys = pipe.stages.filter((st) => want.includes(st.kind)).map((st) => st.key);
      where.push(keys.length ? inArray(s.opportunities.stage, keys) : sql`false`);
      const openKeys = sql.raw(`ARRAY[${open.map((st) => `'${st.key.replace(/'/g, "''")}'`).join(',') || "''"}]::text[]`);
      const lastOpen = open.at(-1)?.key ?? '';
      const closedFrom = sql`(select e.from_value from opportunity_events e where e.opportunity_id = ${s.opportunities.id} and e.type = 'stage_changed' and e.to_value = ${s.opportunities.stage} order by e.occurred_at desc limit 1)`;
      const colOf = sql<string>`case when ${s.opportunities.stage} = any(${openKeys}) then ${s.opportunities.stage} else coalesce((select x from (select ${closedFrom} as x) t where x = any(${openKeys})), ${lastOpen}) end`;
      // contagem e valor de TODAS as oportunidades da coluna; cards limitados por coluna (o quadro fica leve com milhares)
      const [totals, perStage] = await Promise.all([
        app.db.select({ stage: colOf, n: sql<number>`count(*)::int`, v: sql<string>`coalesce(sum(${opportunityDisplayValue}),0)::bigint` })
          .from(s.opportunities).innerJoin(s.contacts, eq(s.contacts.id, s.opportunities.contactId)).where(and(...where)).groupBy(sql`1`),
        Promise.all(open.map((st) => opportunityQuery(app.db, true).where(and(...where, sql`${colOf} = ${st.key}`)).orderBy(desc(s.opportunities.updatedAt)).limit(PIPELINE_CARDS))),
      ]);
      const rows = perStage.flat();
      const totalOf = new Map(totals.map((t) => [t.stage, { n: Number(t.n), v: Number(t.v) }]));
      const now = new Date();
      // Sucesso do Cliente trabalha por conta: cada card traz a lista de contratos vigentes da conta
      const ctrs = pipe.key === CS_KEY ? groupBy(await accountContracts(app.db, auth.tenantId, [...new Set(rows.map((r) => r.contactId))]), (c) => c.contactId) : null;
      const dto = (r: (typeof rows)[number]) => ({ ...opportunityDto(r, now), canEdit: canEditOpportunity(auth, r.ownerId), ...(ctrs ? { accountContracts: (ctrs.get(r.contactId) ?? []).map((c) => ({ id: c.id, number: c.number, object: c.object, monthlyCents: c.monthlyCents, billingType: c.billingType, kind: c.kind, stage: c.stage, endAt: c.endAt })) } : {}) });
      return {
        pipeline: { id: pipe.id, key: pipe.key, name: pipe.name },
        stages: open.map((st, i) => {
          const cards = perStage[i]!.map(dto);
          const t = totalOf.get(st.key);
          return { key: st.key as OpportunityStage, name: st.name, color: st.color, requirements: st.requirements, isTerminal: false, count: t?.n ?? 0, valueCents: t?.v ?? 0, cards };
        }),
        terminalStages: pipe.stages.filter((st) => st.kind !== 'open').map((st) => ({ key: st.key, name: st.name })),
        generatedAt: now.toISOString(),
      };
    },
  }),

  defineRoute({
    method: 'POST',
    url: '/opportunities',
    summary: 'Cria oportunidade (persistida imediatamente) — abre o workspace Sprint',
    tag: 'Oportunidades',
    module: 'oportunidades',
    body: OpportunityCreate,
    handler: async ({ app, auth, body, req, reply }) => {
      const opp = await app.db.transaction(async (tx) => {
        const created = await createOpportunity(tx, auth, req, body);
        if (body.leadId) {
          await tx
            .update(s.leads)
            .set({ status: 'convertido', convertedOpportunityId: created.id, updatedAt: new Date(), rowVersion: sql`${s.leads.rowVersion} + 1` })
            .where(and(eq(s.leads.id, body.leadId), eq(s.leads.tenantId, auth.tenantId), isNull(s.leads.convertedOpportunityId)));
        }
        return created;
      });
      await runAutomations(app.db, app.config, auth.tenantId, auth.userId, opp.id, { type: 'criada' });
      // cliente da base: o vendedor escolhe se aciona Sucesso do Cliente (duplica no funil); se não, nada é duplicado
      let customerSuccessId: string | null = null;
      const contactId = (await loadOpportunity(app.db, auth, opp.id)).contactId;
      if (await isBaseCustomer(app.db, auth.tenantId, contactId)) {
        await app.db.insert(s.opportunityEvents).values({ tenantId: auth.tenantId, opportunityId: opp.id, type: 'sucesso_cliente_decisao', actorId: auth.userId, payload: { acionar: !!body.customerSuccess } });
        if (body.customerSuccess) {
          // um card por conta: se a conta já está no funil, a nova negociação só é registrada no card dela
          const card = await ensureAccountCard(app.db, auth.tenantId, auth.userId, { contactId, sourceOpportunityId: opp.id, ownerId: null, reason: 'Sucesso do Cliente acionado na criação' });
          if (!card.created) await app.db.insert(s.opportunityEvents).values({ tenantId: auth.tenantId, opportunityId: card.id, type: 'negociacao_acionou', actorId: auth.userId, payload: { opportunityId: opp.id } });
          customerSuccessId = card.id;
          // jornada previsível: conta que entra no funil já nasce com a jornada (se o gatilho for a etapa de entrada)
          if (card.created) { const { csOnStage } = await import('../services/customerSuccess'); await csOnStage(app.db, app.config, auth.tenantId, auth.userId, card.id, card.stage); }
          await audit(app.db, req, { action: 'opportunity.customer_success', entityType: 'opportunity', entityId: opp.id, metadata: { copy: customerSuccessId } });
        }
      }
      reply.code(201);
      return { ...opportunityDto(await loadOpportunity(app.db, auth, opp.id)), customerSuccessId };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/opportunities/:id',
    summary: 'Detalhe da oportunidade',
    tag: 'Oportunidades',
    module: 'oportunidades',
    params: IdParams,
    handler: async ({ app, auth, params }) => { const r = await loadOpportunity(app.db, auth, params.id, true); return { ...opportunityDto(r), canEdit: canEditOpportunity(auth, r.ownerId) }; },
  }),

  defineRoute({
    method: 'GET', url: '/opportunities/:id/auto-proposal', summary: 'Modelo em que a proposta é gerada sozinha ao entrar na etapa Proposta (padrão da filial ou o único modelo ativo)', tag: 'Oportunidades', module: 'oportunidades', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const o = await loadOpportunity(app.db, auth, params.id);
      const t = await branchDefaultTemplate(app.db, auth.tenantId, o.branchId ?? null);
      return { template: t ? { id: t.id, name: t.name } : null, hasProposal: await hasProposal(app.db, auth.tenantId, o.id) };
    },
  }),

  defineRoute({
    method: 'DELETE', url: '/opportunities/:id', summary: 'Exclui a negociação (some das listas, funil e indicadores; fica no histórico de auditoria). Venda fechada não se exclui: reabra antes', tag: 'Oportunidades', module: 'oportunidades', params: IdParams,
    body: z.object({ rowVersion: z.number().int(), reason: z.string().trim().min(3).max(500) }),
    handler: async ({ app, auth, params, body, req }) => {
      await app.db.transaction(async (tx) => {
        const cur = await loadOpportunity(tx, auth, params.id);
        if (cur.rowVersion !== body.rowVersion) throw conflict(cur.rowVersion);
        if (cur.ownerId !== auth.userId && !atLeast(level(auth, 'oportunidades'), 'equipe')) throw forbidden('Só o responsável pela negociação ou a supervisão exclui.');
        if (cur.stage === 'ganha') throw unprocessable('Venda fechada não pode ser excluída. Reabra a negociação antes, se for o caso.');
        await tx.update(s.opportunities).set({ deletedAt: new Date(), updatedAt: new Date(), rowVersion: sql`${s.opportunities.rowVersion} + 1` }).where(eq(s.opportunities.id, cur.id));
        // negociação excluída libera o saldo reservado nos itens do contrato (e o empenho escolhido)
        await onContractItemsLost(tx, cur.id);
        await tx.insert(s.opportunityEvents).values({ tenantId: auth.tenantId, opportunityId: cur.id, type: 'excluida', actorId: auth.userId, payload: { reason: body.reason, stage: cur.stage } });
        await audit(tx, req, { action: 'opportunity.delete', entityType: 'opportunity', entityId: cur.id, metadata: { reason: body.reason, stage: cur.stage, contact: cur.contactName } });
      });
      return { ok: true };
    },
  }),

  defineRoute({
    method: 'PATCH',
    url: '/opportunities/:id',
    summary: 'Atualiza campos da oportunidade (não altera etapa nem status externos)',
    tag: 'Oportunidades',
    module: 'oportunidades',
    params: IdParams,
    body: OpportunityUpdate,
    handler: async ({ app, auth, params, body, req }) => {
      await app.db.transaction(async (tx) => {
        const cur = await loadOpportunity(tx, auth, params.id);
        if (cur.rowVersion !== body.rowVersion) throw conflict(cur.rowVersion);
        if (body.ownerId && body.ownerId !== cur.ownerId) {
          // troca de responsável: só o próprio responsável, a supervisão, a gerência ou a diretoria
          const lead = auth.profiles.some((p) => ['supervisor', 'gerencia', 'diretoria', 'administrador'].includes(p));
          if (cur.ownerId !== auth.userId && !lead) throw forbidden('Só o responsável pela negociação, a supervisão, a gerência ou a diretoria trocam o responsável.');
          await assertAssignableUser(tx, auth, 'oportunidades', body.ownerId);
        }
        await assertTenantRefs(tx, auth, { sourceId: body.sourceId, campaignId: body.campaignId });
        {
          const branchId = body.branchId === undefined ? cur.branchId : body.branchId;
          if (body.branchId) await assertBranch(tx, auth.tenantId, body.branchId);
        }
        const plan = body.planId === undefined ? undefined : await planPrice(tx, auth, body.planId);
        let pipelineChange: { pipelineId: string; stage: string } | undefined;
        if (body.pipelineId && body.pipelineId !== cur.pipelineId) {
          if (TERMINAL_STAGES.includes(cur.stage as OpportunityStage)) throw unprocessable('Oportunidade encerrada não muda de jornada.');
          const np = await resolvePipeline(tx, auth.tenantId, { pipelineId: body.pipelineId, userId: auth.userId, total: level(auth, 'oportunidades') === 'total' });
          const same = np.stages.find((st) => st.key === cur.stage && st.kind === 'open');
          pipelineChange = { pipelineId: np.id, stage: (same ?? np.stages.find((st) => st.kind === 'open')!).key };
        }
        const patch = {
          title: body.title ?? undefined,
          ownerId: body.ownerId,
          sourceId: body.sourceId,
          campaignId: body.campaignId,
          branchId: body.branchId,
          saleKind: body.saleKind,
          channel: body.channel,
          reasons: body.reasons,
          planId: plan === undefined ? undefined : plan?.id ?? null,
          valueCents: plan === undefined ? undefined : plan?.priceCents ?? null,
          nextAction: body.nextAction,
          nextActionAt: body.nextActionAt === undefined ? undefined : body.nextActionAt ? new Date(body.nextActionAt) : null,
          notes: body.notes,
          pipelineId: pipelineChange?.pipelineId,
          stage: pipelineChange?.stage,
          ...(await detailsPatch(tx, auth, body, pipelineChange?.pipelineId ?? cur.pipelineId, cur.custom ?? {}, { id: cur.id, stage: cur.stage, condominiumId: cur.condominiumId })),
        };
        const changed: Record<string, { from: unknown; to: unknown }> = {};
        for (const [k, v] of Object.entries(patch)) {
          if (v === undefined) continue;
          const before = (cur as Record<string, unknown>)[k];
          const norm = (x: unknown) => (x instanceof Date ? x.toISOString() : Array.isArray(x) || (x && typeof x === 'object') ? JSON.stringify(x) : x ?? null);
          if (norm(before) !== norm(v)) changed[k] = { from: k === 'notes' ? undefined : norm(before), to: k === 'notes' ? undefined : norm(v) };
        }
        const updated = await tx
          .update(s.opportunities)
          .set({ ...patch, ...(pipelineChange ? { stageChangedAt: new Date() } : {}), updatedAt: new Date(), rowVersion: bumpVersion() })
          .where(and(eq(s.opportunities.id, params.id), eq(s.opportunities.tenantId, auth.tenantId), eq(s.opportunities.rowVersion, body.rowVersion)))
          .returning({ rowVersion: s.opportunities.rowVersion });
        if (!updated.length) throw conflict(cur.rowVersion);
        if (changed.saleKind || changed.pipelineId) await syncBidProject(tx, auth, params.id, await isBid(tx, auth.tenantId, { pipelineId: pipelineChange?.pipelineId ?? cur.pipelineId, saleKind: body.saleKind === undefined ? cur.saleKind : body.saleKind }));
        if (changed.ownerId) await tx.update(s.contacts).set({ ownerId: body.ownerId! }).where(and(eq(s.contacts.id, cur.contactId), eq(s.contacts.tenantId, auth.tenantId)));
        if (Object.keys(changed).length) {
          await tx.insert(s.opportunityEvents).values({
            tenantId: auth.tenantId,
            opportunityId: params.id,
            type: changed.ownerId ? 'assigned' : 'updated',
            actorId: auth.userId,
            payload: { changed },
            rowVersion: updated[0]!.rowVersion,
          });
        }
        if (changed.ownerId) await audit(tx, req, { action: 'opportunity.assign', entityType: 'opportunity', entityId: params.id, metadata: changed.ownerId });
      });
      return opportunityDto(await loadOpportunity(app.db, auth, params.id));
    },
  }),

  defineRoute({
    method: 'POST',
    url: '/opportunities/:id/pause',
    summary: 'Pausa a negociação (fica na etapa, sem cobrança de próxima ação) com motivo e, se quiser, data para retomar',
    tag: 'Oportunidades',
    module: 'oportunidades',
    params: IdParams,
    body: z.object({ reason: z.string().trim().min(5, 'Explique o motivo da pausa').max(500), until: z.string().date().nullable().default(null), rowVersion: z.number().int() }),
    handler: async ({ app, auth, params, body }) => {
      const today = new Date().toISOString().slice(0, 10);
      if (body.until && body.until <= today) throw unprocessable('A data para retomar precisa ser depois de hoje.', [{ path: 'until', message: 'Data no futuro' }]);
      return app.db.transaction(async (tx) => {
        const cur = await loadOpportunity(tx, auth, params.id);
        if (cur.rowVersion !== body.rowVersion) throw conflict(cur.rowVersion);
        if (TERMINAL_STAGES.includes(cur.stage as OpportunityStage)) throw unprocessable('Negociação encerrada não é pausada. Reabra antes.');
        const [u] = await tx.update(s.opportunities).set({ pausedAt: new Date(), pausedUntil: body.until, pauseReason: body.reason, pausedBy: auth.userId, updatedAt: new Date(), rowVersion: bumpVersion() })
          .where(and(eq(s.opportunities.id, cur.id), eq(s.opportunities.rowVersion, body.rowVersion))).returning({ rowVersion: s.opportunities.rowVersion });
        if (!u) throw conflict(cur.rowVersion);
        await tx.insert(s.opportunityEvents).values({ tenantId: auth.tenantId, opportunityId: cur.id, type: 'paused', actorId: auth.userId, toValue: body.until, reason: body.reason, rowVersion: u.rowVersion });
        return { ok: true, rowVersion: u.rowVersion };
      });
    },
  }),

  defineRoute({
    method: 'POST',
    url: '/opportunities/:id/resume',
    summary: 'Retoma a negociação pausada',
    tag: 'Oportunidades',
    module: 'oportunidades',
    params: IdParams,
    body: z.object({ rowVersion: z.number().int() }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const cur = await loadOpportunity(tx, auth, params.id);
      if (cur.rowVersion !== body.rowVersion) throw conflict(cur.rowVersion);
      if (!cur.pausedAt) throw unprocessable('A negociação não está pausada.');
      const [u] = await tx.update(s.opportunities).set({ pausedAt: null, pausedUntil: null, pauseReason: null, pausedBy: null, updatedAt: new Date(), rowVersion: bumpVersion() })
        .where(and(eq(s.opportunities.id, cur.id), eq(s.opportunities.rowVersion, body.rowVersion))).returning({ rowVersion: s.opportunities.rowVersion });
      if (!u) throw conflict(cur.rowVersion);
      await tx.insert(s.opportunityEvents).values({ tenantId: auth.tenantId, opportunityId: cur.id, type: 'resumed', actorId: auth.userId, rowVersion: u.rowVersion });
      return { ok: true, rowVersion: u.rowVersion };
    }),
  }),

  defineRoute({
    method: 'POST',
    url: '/opportunities/:id/transition',
    summary: 'Muda a etapa do funil com regras de servidor (409 versão, 422 regra)',
    tag: 'Oportunidades',
    module: 'oportunidades',
    params: IdParams,
    body: OpportunityTransition,
    handler: async ({ app, auth, params, body, req }) => {
      let wasWon = false;
      let autoProposal: { filename: string; number: string; template: string } | null = null;
      await app.db.transaction(async (tx) => {
        const cur = await loadOpportunity(tx, auth, params.id);
        if (cur.rowVersion !== body.rowVersion) throw conflict(cur.rowVersion);
        const from = cur.stage as OpportunityStage;
        wasWon = from === 'ganha';
        // reabrir venda fechada ou perdida exige nível Equipe (supervisão) ou superior
        const pipes = await pipelinesOf(tx, auth.tenantId);
        const pipe = pipes.find((p) => p.id === cur.pipelineId);
        const target = pipe?.stages.find((st) => st.key === body.toStage);
        if (!pipe || !target) throw unprocessable('Etapa não existe nesta jornada.', [{ path: 'toStage', message: 'Etapa inválida para a jornada da oportunidade' }]);
        // etapa marcada para alguns tipos de venda (ex.: Licitação só para licitação) — ADR-150
        if (target.kind === 'open' && !stageAppliesTo(target, cur.saleKind)) throw unprocessable(`A etapa ${target.name} não vale para ${cur.saleKind ? SALE_TYPE_LABELS[cur.saleKind as SaleTypeKey] ?? cur.saleKind : 'oportunidade sem tipo de venda'}.`, [{ path: 'toStage', message: 'Etapa fora do tipo de venda' }]);
        const v = validateTransition({ from, to: body.toStage as OpportunityStage, reason: body.reason, lossReason: body.lossReason, confirm: body.confirm, canReopen: atLeast(level(auth, 'oportunidades'), 'equipe') });
        if (!v.ok) throw unprocessable(v.message, [{ path: v.code, message: v.message }]);
        if (body.toStage === 'perdida' && body.lossReason) await assertLossReason(tx, auth.tenantId, body.lossReason);
        // entrou na etapa Proposta sem proposta anexada: gera no modelo padrão da filial (com as últimas escolhas, se houver)
        if (target.kind === 'open' && isProposalStage(target) && !(await hasProposal(tx, auth.tenantId, cur.id))) {
          const tpl = await branchDefaultTemplate(tx, auth.tenantId, cur.branchId ?? null);
          if (tpl) {
            const [d] = await tx.select().from(s.proposalDrafts).where(and(eq(s.proposalDrafts.opportunityId, cur.id), eq(s.proposalDrafts.tenantId, auth.tenantId)));
            const input = GenBody.parse({ templateId: tpl.id, values: d?.templateId === tpl.id ? d.values : {}, services: { text: d?.servicesText ?? '', photos: d?.photos ?? [] }, ...(d?.validityDays ? { validityDays: d.validityDays } : {}) });
            const g = await generateProposal(tx, auth, { id: cur.id, contactName: cur.contactName, proposalStatus: cur.proposalStatus, rowVersion: cur.rowVersion }, tpl, input, { bump: false, automatic: true });
            if (g) autoProposal = { filename: g.filename, number: g.number, template: g.template };
          }
        }
        if (target.kind !== 'lost') {
          const { content } = await getActiveInstruction(tx, auth.tenantId);
          const issues = await checkStageRequirements(tx, auth.tenantId, cur, target, content, pipe.key);
          if (issues.length) throw unprocessable(`Para entrar em “${target.name}”: ${issues.map((i) => i.message).join(' ')}`, issues);
        }
        // reabrir uma perdida volta a reservar a porta do condomínio
        if (target.kind === 'open' && from === 'perdida' && cur.condominiumId) await assertPortAvailable(tx, auth.tenantId, cur.condominiumId, cur.id);
        if (target.kind === 'won' && cur.condominiumId) {
          // a venda ocupa uma porta da CTO do condomínio
          const [c] = await tx.select({ name: s.condominiums.name, ports: s.condominiums.ctoPorts }).from(s.condominiums).where(eq(s.condominiums.id, cur.condominiumId)).limit(1);
          if (c?.ports != null) {
            const used = (await portUsage(tx, auth.tenantId, [cur.condominiumId], cur.id)).get(cur.condominiumId) ?? 0;
            if (used >= c.ports) throw unprocessable(`A CTO do ${c.name} está sem portas livres (${used} de ${c.ports} ocupadas). Libere uma porta ou fale com a engenharia antes de fechar.`, [{ path: 'condominiumId', message: 'Sem portas livres na CTO' }]);
          }
        }
        const now = new Date();
        const reopening = TERMINAL_STAGES.includes(from);
        // numeração da proposta (ADR-151): venda fechada confirma; perdida devolve o número ainda não aprovado
        if (body.toStage === 'ganha') await confirmProposalNumber(tx, auth.tenantId, params.id);
        if (body.toStage === 'perdida') await releaseProposalNumber(tx, auth.tenantId, params.id);
        const updated = await tx
          .update(s.opportunities)
          .set({
            stage: body.toStage,
            stageChangedAt: now,
            wonAt: body.toStage === 'ganha' ? now : reopening ? null : undefined,
            portReleasedAt: body.toStage === 'ganha' ? null : undefined,
            portReleaseReason: body.toStage === 'ganha' ? null : undefined,
            lostAt: body.toStage === 'perdida' ? now : reopening ? null : undefined,
            lossReason: body.toStage === 'perdida' ? body.lossReason : reopening ? null : undefined,
            // encerrar tira a pausa (a pausa é só de negociação em aberto)
            ...(TERMINAL_STAGES.includes(body.toStage as OpportunityStage) ? { pausedAt: null, pausedUntil: null, pauseReason: null, pausedBy: null } : {}),
            updatedAt: now,
            rowVersion: bumpVersion(),
          })
          .where(and(eq(s.opportunities.id, params.id), eq(s.opportunities.tenantId, auth.tenantId), eq(s.opportunities.rowVersion, body.rowVersion)))
          .returning({ rowVersion: s.opportunities.rowVersion });
        if (!updated.length) throw conflict(cur.rowVersion);
        // contrato por medição: venda fechada dá saída no saldo; reabrir uma venda fechada estorna
        if (target.kind === 'won') await consumeForOpportunity(tx, auth.tenantId, auth.userId, cur);
        if (reopening && from === 'ganha') await reverseForOpportunity(tx, auth.tenantId, auth.userId, cur);
        // ata de registro de preços: ganho não consome saldo (exige formalização documental); perda libera as reservas
        if (target.kind === 'won' && cur.arpId) await onArpOpportunityWon(tx, auth, cur.id);
        // controle de empenhos: itens reservados do contrato viram medição na venda; perda libera; reabrir cancela a medição em aberto
        if (target.kind === 'won') await onContractItemsWon(tx, auth, { id: cur.id, code: cur.code, title: cur.title ?? '' });
        if (target.kind === 'lost') await onContractItemsLost(tx, cur.id);
        if (reopening && from === 'ganha') await onContractItemsReopened(tx, cur.id);
        if (target.kind === 'lost' && cur.arpId) await releaseOpportunity(tx, auth, cur.id, 'Oportunidade perdida');
        await tx.insert(s.opportunityEvents).values({
          tenantId: auth.tenantId,
          opportunityId: params.id,
          type: reopening ? 'reopened' : 'stage_changed',
          actorId: auth.userId,
          fromValue: from,
          toValue: body.toStage,
          reason: body.reason ?? null,
          payload: body.lossReason ? { lossReason: body.lossReason } : null,
          rowVersion: updated[0]!.rowVersion,
        });
        if (reopening || TERMINAL_STAGES.includes(body.toStage as OpportunityStage)) {
          await audit(tx, req, { action: reopening ? 'opportunity.reopen' : `opportunity.${body.toStage}`, entityType: 'opportunity', entityId: params.id, metadata: { from, to: body.toStage } });
        }
      });
      // fotografia da viabilidade econômica no dia do fechamento
      if (body.toStage === 'ganha') { const o = await loadOpportunity(app.db, auth, params.id); await snapshotEconomicsOnWon(app.db, { ...o, tenantId: auth.tenantId }, auth.userId).catch((e) => req.log.error(e, 'viabilidade econômica')); }
      await runAutomations(app.db, app.config, auth.tenantId, auth.userId, params.id, body.toStage === 'ganha' ? { type: 'ganha' } : body.toStage === 'perdida' ? { type: 'perdida' } : { type: 'entrou_na_etapa', stage: body.toStage });
      await csOnStage(app.db, app.config, auth.tenantId, auth.userId, params.id, body.toStage).catch((e) => req.log.error(e, 'jornada CS'));
      const dto = opportunityDto(await loadOpportunity(app.db, auth, params.id));
      // ganhar (ou reabrir uma ganha) muda o valor anual consolidado da conta: Tier e IPC recalculam na hora
      if (body.toStage === 'ganha' || wasWon) await freshSnapshot(app.db, auth.tenantId, dto.contactId).catch((e) => req.log.error(e, 'tier da conta'));
      if (body.toStage === 'ganha') await notifyDealWon(app.db, app.config, auth, dto);
      // Pessoas & Cultura: conquista no feed (pontos e badges da venda, nunca o valor)
      if (body.toStage === 'ganha') await celebrateDealWon(app.db, auth.tenantId, params.id).catch((e) => req.log.error(e, 'conquista de venda no feed'));
      return autoProposal ? { ...dto, autoProposal } : dto;
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/opportunities/:id/timeline',
    summary: 'Linha do tempo: eventos da oportunidade e atividades vinculadas',
    tag: 'Oportunidades',
    module: 'oportunidades',
    params: IdParams,
    handler: async ({ app, auth, params }) => {
      await loadOpportunity(app.db, auth, params.id);
      const events = await app.db
        .select({
          id: s.opportunityEvents.id,
          type: s.opportunityEvents.type,
          fromValue: s.opportunityEvents.fromValue,
          toValue: s.opportunityEvents.toValue,
          reason: s.opportunityEvents.reason,
          payload: s.opportunityEvents.payload,
          occurredAt: s.opportunityEvents.occurredAt,
          observedAt: s.opportunityEvents.observedAt,
          sourceSystem: s.opportunityEvents.sourceSystem,
          actorName: s.users.name,
        })
        .from(s.opportunityEvents)
        .leftJoin(s.users, eq(s.users.id, s.opportunityEvents.actorId))
        .where(and(eq(s.opportunityEvents.opportunityId, params.id), eq(s.opportunityEvents.tenantId, auth.tenantId)))
        .orderBy(desc(s.opportunityEvents.occurredAt));
      const acts = await app.db
        .select({ id: s.activityEvents.id, type: s.activityEvents.type, payload: s.activityEvents.payload, occurredAt: s.activityEvents.occurredAt, actorName: s.users.name, title: s.activities.title, activityType: s.activities.type })
        .from(s.activityEvents)
        .innerJoin(s.activities, eq(s.activities.id, s.activityEvents.activityId))
        .leftJoin(s.users, eq(s.users.id, s.activityEvents.actorId))
        .where(and(eq(s.activities.opportunityId, params.id), eq(s.activities.tenantId, auth.tenantId)));
      const items = [
        ...events.map((e) => ({ kind: 'opportunity' as const, ...e })),
        ...acts.map((a) => ({ kind: 'activity' as const, ...a, observedAt: a.occurredAt, sourceSystem: 'crm' })),
      ].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
      // nomes legíveis para os IDs que aparecem nas alterações (responsável, plano, origem, jornada...)
      const ids = new Set<string>();
      const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      for (const e of events) {
        const ch = (e.payload?.changed ?? {}) as Record<string, { from?: unknown; to?: unknown }>;
        for (const v of Object.values(ch)) for (const x of [v?.from, v?.to]) if (typeof x === 'string' && UUID.test(x)) ids.add(x);
      }
      const labels: Record<string, string> = {};
      if (ids.size) {
        const list = [...ids];
        const t = auth.tenantId;
        const groups = await Promise.all([
          app.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(and(eq(s.users.tenantId, t), inArray(s.users.id, list))),
          app.db.select({ id: s.plans.id, name: s.plans.name }).from(s.plans).where(and(eq(s.plans.tenantId, t), inArray(s.plans.id, list))),
          app.db.select({ id: s.leadSources.id, name: s.leadSources.name }).from(s.leadSources).where(and(eq(s.leadSources.tenantId, t), inArray(s.leadSources.id, list))),
          app.db.select({ id: s.campaigns.id, name: s.campaigns.name }).from(s.campaigns).where(and(eq(s.campaigns.tenantId, t), inArray(s.campaigns.id, list))),
          app.db.select({ id: s.pipelines.id, name: s.pipelines.name }).from(s.pipelines).where(and(eq(s.pipelines.tenantId, t), inArray(s.pipelines.id, list))),
          app.db.select({ id: s.condominiums.id, name: s.condominiums.name }).from(s.condominiums).where(and(eq(s.condominiums.tenantId, t), inArray(s.condominiums.id, list))),
          app.db.select({ id: s.deliveryRoutes.id, name: s.deliveryRoutes.name }).from(s.deliveryRoutes).where(and(eq(s.deliveryRoutes.tenantId, t), inArray(s.deliveryRoutes.id, list))),
        ]);
        for (const g of groups) for (const r of g) labels[r.id] = r.name;
      }
      return { items, labels };
    },
  }),
  defineRoute({
    method: 'POST',
    url: '/opportunities/:id/release-port',
    summary: 'Cliente cancelou: libera a porta da CTO ocupada por esta venda (supervisão ou gerência)',
    tag: 'Oportunidades',
    module: 'oportunidades',
    min: 'equipe',
    params: IdParams,
    body: z.object({ reason: z.string().trim().min(3).max(300), rowVersion: z.number().int() }),
    handler: async ({ app, auth, params, body, req }) => {
      const dto = await app.db.transaction(async (tx) => {
        const cur = await loadOpportunity(tx, auth, params.id);
        if (cur.rowVersion !== body.rowVersion) throw conflict(cur.rowVersion);
        if (cur.stage !== 'ganha' || !cur.condominiumId) throw unprocessable('Só venda fechada em condomínio ocupa porta da CTO.');
        if (cur.portReleasedAt) throw unprocessable('A porta desta venda já foi liberada.');
        const now = new Date();
        await tx.update(s.opportunities).set({ portReleasedAt: now, portReleaseReason: body.reason, updatedAt: now, rowVersion: bumpVersion() }).where(eq(s.opportunities.id, cur.id));
        await tx.insert(s.opportunityEvents).values({ tenantId: auth.tenantId, opportunityId: cur.id, type: 'port_released', actorId: auth.userId, reason: body.reason });
        return opportunityDto(await loadOpportunity(tx, auth, params.id));
      });
      await audit(app.db, req, { action: 'opportunity.port_release', entityType: 'opportunity', entityId: params.id, metadata: { reason: body.reason } });
      return dto;
    },
  }),
];
