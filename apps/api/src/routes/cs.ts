/** Sucesso do Cliente: carteira, cobertura, conta 360°, IPC, prioridade, pesquisas, visitas, planos, jornadas, kickoff e configuração. */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { completeIpcReview, csmUsers } from '../services/cs';
import { openTicketsByContact } from '../services/glpiEntity';
import { createSatisfactionFollowup,isNegativeRating } from '../services/satisfaction';
import { ensureCustomerSuccessPipeline } from '../services/customerSuccess';
import {
  CS_ACTIVITY_KINDS, CS_LEVELS, IPC_CRITERIA, coverage, distributeAccounts, levelRank, validateCsConfig, type CsConfig, type CsLevel,
} from '@isp/domain';
import { customerLink } from '../http/externalPortal';
import { defineRoute, IdParams } from '../http/route';
import { AppError, forbidden, notFound, unprocessable } from '../http/errors';
import * as s from '../db/schema';
import type { DbOrTx } from '../db/client';
import type { AuthContext } from '../http/context';
import { audit } from '../services/audit';
import { level, ownerScope } from '../services/scope';
import { contractMoney } from '../services/commitmentControl';
import { CONTRACT_ITEM_KIND_LABELS, JOURNEY_PHASE_LABELS, contractSignals, csMacroOf, worstTone, SLIDE_TABLE_SOURCES, atLeast, itemKindOf, milestoneChanges } from '@isp/domain';
import { logMilestone } from '../services/journeyTrail';
import {
  accountIds, addDays, alertsFor, csConfigOf, explain, generateCadence, hashToken, newShareToken, openMilestoneTasks, recomputeAccounts, regenerateKickoff, runCsDaily, snapshotOf, startJourney, syncAlerts, todayIso, type Snapshot,
} from '../services/cs';

export const manager = (a: AuthContext) => atLeast(level(a, 'clientes'), 'equipe') || a.sectors.includes('diretoria');
const isAdmin = (a: AuthContext) => a.access.configuracoes === 'total';
const ContactParams = z.object({ contactId: z.string().uuid() });
const Period = z.object({ from: z.string().date().optional(), to: z.string().date().optional() });
const monthStart = () => `${todayIso().slice(0, 7)}-01`;

/** Acesso à conta: estar na carteira de clientes do usuário ou ser o CSM dela. */
export async function account(db: DbOrTx, auth: AuthContext, contactId: string) {
  const [c] = await db.select({ id: s.contacts.id, name: s.contacts.name, ownerId: s.contacts.ownerId }).from(s.contacts).where(and(eq(s.contacts.id, contactId), eq(s.contacts.tenantId, auth.tenantId), isNull(s.contacts.deletedAt))).limit(1);
  if (!c) throw notFound('Cliente não encontrado.');
  const [a] = await db.select().from(s.csAccounts).where(and(eq(s.csAccounts.tenantId, auth.tenantId), eq(s.csAccounts.contactId, contactId))).limit(1);
  const [inScope] = await db.select({ id: s.contacts.id }).from(s.contacts).where(and(eq(s.contacts.id, contactId), ownerScope(auth, 'clientes', { tenantId: s.contacts.tenantId, ownerId: s.contacts.ownerId, deletedAt: s.contacts.deletedAt }))).limit(1);
  const isCsm = a?.csmId === auth.userId;
  if (!inScope && !isCsm && !manager(auth)) throw notFound('Cliente não encontrado.');
  return { contact: c, acc: a ?? null, canEdit: isCsm || manager(auth) || (!!inScope && auth.sectors.includes('sucesso_cliente')) };
}
export function requireEdit(x: { canEdit: boolean }) { if (!x.canEdit) throw forbidden('Só o CSM da conta ou a gestão alteram o acompanhamento.'); }

type Row = { contactId: string; name: string; csmId: string | null; csmName: string | null; snapshot: Snapshot };
/** Carteira visível: gestão vê todas; CSM vê as suas e as da própria carteira de clientes. */
async function portfolio(db: DbOrTx, auth: AuthContext, f: { csmId?: string; tier?: string; level?: string; classKey?: string; teamId?: string }) {
  const rows = await db.select({ contactId: s.csAccounts.contactId, name: s.contacts.name, ownerId: s.contacts.ownerId, csmId: s.csAccounts.csmId, csmName: s.users.name, snapshot: s.csAccounts.snapshot }).from(s.csAccounts).innerJoin(s.contacts, eq(s.contacts.id, s.csAccounts.contactId)).leftJoin(s.users, eq(s.users.id, s.csAccounts.csmId))
    .where(and(eq(s.csAccounts.tenantId, auth.tenantId), isNull(s.contacts.deletedAt), isNotNull(s.csAccounts.snapshot)));
  let team: Set<string> | null = null;
  if (f.teamId) team = new Set((await db.select({ u: s.teamMemberships.userId }).from(s.teamMemberships).where(eq(s.teamMemberships.teamId, f.teamId))).map((x) => x.u));
  const all = manager(auth);
  return rows.filter((r) => (all || r.csmId === auth.userId || r.ownerId === auth.userId)
    && (!f.csmId || r.csmId === f.csmId) && (!team || (r.csmId && team.has(r.csmId)))
    && (!f.tier || (r.snapshot as Snapshot).tier === f.tier) && (!f.level || (r.snapshot as Snapshot).effective.level === f.level) && (!f.classKey || (r.snapshot as Snapshot).classKey === f.classKey))
    .map((r) => ({ contactId: r.contactId, name: r.name, csmId: r.csmId, csmName: r.csmName, snapshot: r.snapshot as Snapshot })) as Row[];
}

/** Acompanhamentos (atividades de Sucesso do Cliente) das contas no período, com o peso gravado na época. */
async function followUps(db: DbOrTx, tenantId: string, contactIds: string[], from: string, to: string) {
  if (!contactIds.length) return [];
  return db.select({ id: s.activities.id, contactId: s.activities.contactId, ownerId: s.activities.ownerId, kind: s.activities.csKind, plannedAt: s.activities.csPlannedAt, cadenceKey: s.activities.csCadenceKey, completedAt: s.activities.completedAt, result: s.activities.csResult, weight: s.activities.csWeight, dueAt: s.activities.dueAt, title: s.activities.title })
    .from(s.activities).where(and(eq(s.activities.tenantId, tenantId), inArray(s.activities.contactId, contactIds), isNotNull(s.activities.csKind), isNull(s.activities.deletedAt),
      or(and(isNotNull(s.activities.csPlannedAt), gte(s.activities.csPlannedAt, from), lte(s.activities.csPlannedAt, to)), and(isNull(s.activities.csPlannedAt), gte(s.activities.completedAt, new Date(`${from}T00:00:00Z`)), lte(s.activities.completedAt, new Date(`${to}T23:59:59Z`))))));
}
const cov = (items: Awaited<ReturnType<typeof followUps>>, tol: number) => coverage(items.map((i) => ({ plannedAt: i.plannedAt ?? '', completedAt: i.completedAt?.toISOString() ?? null, validated: !!i.result, weight: i.weight ?? 1, cadence: !!i.cadenceKey && !!i.plannedAt })), tol);

/** Tabelas pelas variáveis do CRM para os slides: produtos do contrato e marcos da jornada (linha 0 = títulos). */
async function slideTables(db: DbOrTx, j: { id: string; contractId: string | null }): Promise<Record<string, string[][]>> {
  const brlOf = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const dOf = (d: string | Date | null) => (d ? new Date(typeof d === 'string' ? `${d.slice(0, 10)}T12:00:00Z` : d).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '—');
  const out: Record<string, string[][]> = {};
  if (j.contractId) {
    const [v] = await db.select({ items: s.contractVersions.items }).from(s.contracts).innerJoin(s.contractVersions, and(eq(s.contractVersions.contractId, s.contracts.id), eq(s.contractVersions.version, s.contracts.currentVersion))).where(eq(s.contracts.id, j.contractId)).limit(1);
    out.produtos = [['Item', 'Qtd.', 'Valor unitário', 'Classificação', 'Total'], ...(v?.items ?? []).map((i) => [i.description, String(i.qty), brlOf(i.unitCents), CONTRACT_ITEM_KIND_LABELS[itemKindOf(i)], brlOf(i.qty * i.unitCents)])];
  }
  const ms = await db.select({ title: s.csMilestones.title, phase: s.csMilestones.phase, plannedAt: s.csMilestones.plannedAt, doneAt: s.csMilestones.doneAt }).from(s.csMilestones).where(eq(s.csMilestones.journeyId, j.id)).orderBy(asc(s.csMilestones.position));
  out.marcos = [['Marco', 'Fase', 'Previsto', 'Situação'], ...ms.map((m) => [m.title, JOURNEY_PHASE_LABELS[m.phase as keyof typeof JOURNEY_PHASE_LABELS] ?? m.phase, dOf(m.plannedAt), m.doneAt ? `Concluído em ${dOf(m.doneAt)}` : 'Previsto'])];
  return out;
}

export const csRoutes = [
  // ------------------------------------------------------------------ funil do Sucesso do Cliente (30/11/2026)
  defineRoute({
    method: 'GET', url: '/cs/funnel', summary: 'Funil do Sucesso do Cliente: um card por conta (contratos, oportunidades, saúde e próximos passos) e os KPIs da carteira', tag: 'Sucesso do Cliente', module: 'clientes',
    query: z.object({ csmId: z.string().uuid().optional(), q: z.string().trim().max(100).optional() }),
    handler: async ({ app, auth, query }) => {
      // o funil existe desde a primeira abertura (antes só nascia com a primeira conta); inativo → não aparece
      const [found] = await app.db.select().from(s.pipelines).where(and(eq(s.pipelines.tenantId, auth.tenantId), eq(s.pipelines.key, 'sucesso_cliente'))).limit(1);
      const pipe = found ?? await ensureCustomerSuccessPipeline(app.db, auth.tenantId);
      if (!pipe.active) return { pipeline: null, stages: [], kpis: null };
      const stages = await app.db.select({ key: s.pipelineStages.key, name: s.pipelineStages.name, color: s.pipelineStages.color, kind: s.pipelineStages.kind }).from(s.pipelineStages)
        .where(and(eq(s.pipelineStages.pipelineId, pipe.id), eq(s.pipelineStages.active, true))).orderBy(asc(s.pipelineStages.position));
      const own = level(auth, 'clientes') === 'proprio';
      const rows = await app.db.execute<{ id: string; contact_id: string; name: string; stage: string; row_version: number; stage_changed_at: string; value_cents: string | null; owner_id: string; owner_name: string; csm_id: string | null; csm_name: string | null; snapshot: Snapshot | null; next_action: string | null; next_action_at: string | null }>(sql`
        select o.id, o.contact_id, c.name, o.stage, o.row_version, o.stage_changed_at, o.value_cents, o.owner_id, uo.name as owner_name, a.csm_id, uc.name as csm_name, a.snapshot, o.next_action, o.next_action_at
          from opportunities o join contacts c on c.id = o.contact_id join users uo on uo.id = o.owner_id
          left join cs_accounts a on a.tenant_id = o.tenant_id and a.contact_id = o.contact_id left join users uc on uc.id = a.csm_id
         where o.tenant_id = ${auth.tenantId} and o.pipeline_id = ${pipe.id} and o.deleted_at is null and o.stage not in ('ganha','perdida')
           ${own ? sql`and (o.owner_id = ${auth.userId} or a.csm_id = ${auth.userId})` : sql``}
           ${query.csmId ? sql`and coalesce(a.csm_id, o.owner_id) = ${query.csmId}` : sql``}
           ${query.q ? sql`and c.name ilike ${`%${query.q.replace(/[%_\\]/g, '\\$&')}%`}` : sql``}
         order by o.stage_changed_at desc limit 2000`);
      const ids = [...new Set(rows.rows.map((r) => r.contact_id))];
      // oportunidades e contratos atrelados à conta do card
      const counts = ids.length ? (await app.db.execute<{ contact_id: string; opps: number; opp_cents: string; contracts: number; tasks: number; late: number }>(sql`
        select x.contact_id,
          (select count(*)::int from opportunities o join pipelines p on p.id = o.pipeline_id where o.tenant_id = ${auth.tenantId} and o.contact_id = x.contact_id and o.deleted_at is null and p.key <> 'sucesso_cliente' and o.stage not in ('ganha','perdida')) as opps,
          (select coalesce(sum(o.value_cents), 0) from opportunities o join pipelines p on p.id = o.pipeline_id where o.tenant_id = ${auth.tenantId} and o.contact_id = x.contact_id and o.deleted_at is null and p.key <> 'sucesso_cliente' and o.stage not in ('ganha','perdida')) as opp_cents,
          (select count(*)::int from contracts k where k.tenant_id = ${auth.tenantId} and k.contact_id = x.contact_id and k.stage <> 'arquivado' and k.validated_at is not null) as contracts,
          (select count(*)::int from activities t where t.tenant_id = ${auth.tenantId} and t.contact_id = x.contact_id and t.deleted_at is null and t.status not in ('concluida','cancelada')) as tasks,
          (select count(*)::int from activities t where t.tenant_id = ${auth.tenantId} and t.contact_id = x.contact_id and t.deleted_at is null and t.status not in ('concluida','cancelada') and t.due_at < now()) as late
        from unnest(array[${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}]) as x(contact_id)`)).rows : [];
      const byContact = new Map(counts.map((c) => [c.contact_id, c]));
      // valores dos contratos da conta (não arquivados): global, mensalidade e consumido
      const ctrs = ids.length ? await app.db.select({ id: s.contracts.id, contactId: s.contracts.contactId, monthlyCents: s.contractVersions.monthlyCents, totalCents: s.contractVersions.totalCents }).from(s.contracts)
        .innerJoin(s.contractVersions, and(eq(s.contractVersions.contractId, s.contracts.id), eq(s.contractVersions.version, s.contracts.currentVersion)))
        .where(and(eq(s.contracts.tenantId, auth.tenantId), inArray(s.contracts.contactId, ids), sql`${s.contracts.stage} <> 'arquivado'`)) : [];
      const money = await contractMoney(app.db, ctrs.map((c) => ({ id: c.id, monthlyCents: Number(c.monthlyCents ?? 0), totalCents: c.totalCents == null ? null : Number(c.totalCents) })));
      const moneyOf = new Map<string, { globalCents: number; monthlyCents: number; consumedCents: number }>();
      for (const c of ctrs) { const m = money.get(c.id); const t = moneyOf.get(c.contactId) ?? { globalCents: 0, monthlyCents: 0, consumedCents: 0 }; if (m) { t.globalCents += m.globalCents; t.monthlyCents += m.monthlyCents; t.consumedCents += m.consumedCents; } moneyOf.set(c.contactId, t); }
      const cards = rows.rows.map((r) => {
        const sn = r.snapshot, c = byContact.get(r.contact_id);
        return {
          id: r.id, contactId: r.contact_id, name: r.name, stage: r.stage, rowVersion: r.row_version, stageChangedAt: r.stage_changed_at,
          mrrCents: Number(r.value_cents ?? 0), csmId: r.csm_id ?? r.owner_id, csmName: r.csm_name ?? r.owner_name,
          health: sn?.health.score ?? null, healthLabel: sn?.health.label ?? null, tier: sn?.tier ?? null, ipc: sn?.ipc.total ?? null, ipcReviewDue: sn?.ipc.reviewDue ?? false,
          daysToEnd: sn?.daysToEnd ?? null, nextAction: r.next_action, nextActionAt: r.next_action_at,
          openOpportunities: c?.opps ?? 0, openOpportunitiesCents: Number(c?.opp_cents ?? 0), contracts: c?.contracts ?? 0, openTasks: c?.tasks ?? 0, lateTasks: c?.late ?? 0,
          globalCents: moneyOf.get(r.contact_id)?.globalCents ?? 0, recurringCents: moneyOf.get(r.contact_id)?.monthlyCents ?? 0, consumedCents: moneyOf.get(r.contact_id)?.consumedCents ?? 0,
        };
      });
      // KPIs do playbook (4.2 Indicadores Operacionais): % contas saudáveis, receita em risco (R$ e %), mais carteira, renovações e expansão
      const total = cards.length;
      const scored = cards.filter((c) => c.health !== null);
      const healthy = scored.filter((c) => c.health! >= 75).length;
      const mrr = cards.reduce((t, c) => t + c.mrrCents, 0);
      const atRisk = cards.filter((c) => c.health !== null && c.health < 75);
      const riskCents = atRisk.reduce((t, c) => t + c.mrrCents, 0);
      const renewals = cards.filter((c) => c.daysToEnd !== null && c.daysToEnd >= 0 && c.daysToEnd <= 90);
      const expansionCents = cards.reduce((t, c) => t + c.openOpportunitiesCents, 0);
      const kpis = [
        { key: 'contas', label: 'Contas na carteira', value: total, hint: `${scored.length} com Health Score calculado` },
        { key: 'saudaveis', label: 'Contas saudáveis', value: scored.length ? Math.round((healthy / scored.length) * 100) : null, unit: '%', hint: `${healthy} de ${scored.length} com Health Score alto (PCSC)` },
        { key: 'mrr', label: 'Receita sob gestão', value: mrr, unit: 'brl_mes', hint: 'Mensal dos contratos recorrentes vigentes das contas' },
        { key: 'risco', label: 'Receita em risco', value: riskCents, unit: 'brl_mes', hint: `${mrr ? Math.round((riskCents / mrr) * 100) : 0}% da carteira · ${atRisk.length} conta(s) em atenção ou risco` },
        { key: 'renovacoes', label: 'Renovações em 90 dias', value: renewals.length, hint: `${renewals.reduce((t, c) => t + c.mrrCents, 0) / 100 ? `R$ ${(renewals.reduce((t, c) => t + c.mrrCents, 0) / 100).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}/mês a renovar` : 'nenhuma receita a renovar no período'}` },
        { key: 'expansao', label: 'Expansão em negociação', value: expansionCents, unit: 'brl', hint: `${cards.reduce((t, c) => t + c.openOpportunities, 0)} oportunidade(s) aberta(s) nas contas` },
      ];
      return { pipeline: { id: pipe.id, name: pipe.name }, stages: stages.filter((x) => x.kind === 'open'), closedStages: stages.filter((x) => x.kind !== 'open'), cards, kpis, riskPct: mrr ? Math.round((riskCents / mrr) * 100) : 0 };
    },
  }),
  defineRoute({
    method: 'GET', url: '/cs/csms', summary: 'CSMs (membros do time Sucesso do Cliente; sem esse time, o setor no cadastro)', tag: 'Sucesso do Cliente', module: 'clientes',
    handler: async ({ app, auth }) => ({ items: await csmUsers(app.db, auth.tenantId) }),
  }),
  // ------------------------------------------------------------------ configuração
  defineRoute({
    method: 'GET', url: '/cs/config', summary: 'Configuração do Sucesso do Cliente (versão vigente e histórico)', tag: 'Sucesso do Cliente', module: 'clientes',
    handler: async ({ app, auth }) => {
      const cur = await csConfigOf(app.db, auth.tenantId);
      const history = await app.db.select({ version: s.csSettings.version, note: s.csSettings.note, createdAt: s.csSettings.createdAt, by: s.users.name }).from(s.csSettings).leftJoin(s.users, eq(s.users.id, s.csSettings.createdBy)).where(eq(s.csSettings.tenantId, auth.tenantId)).orderBy(desc(s.csSettings.version));
      const pipes = await app.db.select({ key: s.pipelines.key, name: s.pipelines.name, id: s.pipelines.id }).from(s.pipelines).where(and(eq(s.pipelines.tenantId, auth.tenantId), eq(s.pipelines.active, true)));
      const stages = await app.db.select({ pipelineId: s.pipelineStages.pipelineId, key: s.pipelineStages.key, name: s.pipelineStages.name }).from(s.pipelineStages).where(eq(s.pipelineStages.tenantId, auth.tenantId)).orderBy(asc(s.pipelineStages.position));
      const csms = await app.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(and(eq(s.users.tenantId, auth.tenantId), eq(s.users.active, true))).orderBy(asc(s.users.name));
      return { ...cur, history, pipelines: pipes.map((p) => ({ ...p, stages: stages.filter((x) => x.pipelineId === p.id) })), users: csms, canEdit: isAdmin(auth) };
    },
  }),
  defineRoute({
    method: 'POST', url: '/cs/config', summary: 'Nova versão da configuração (cálculos antigos mantêm a versão da época)', tag: 'Sucesso do Cliente', module: 'configuracoes', min: 'total',
    body: z.object({ config: z.record(z.string(), z.unknown()), note: z.string().trim().min(5, 'Explique a mudança').max(1000) }),
    handler: async ({ app, auth, body, req, reply }) => {
      const merged = { ...(await csConfigOf(app.db, auth.tenantId)).config, ...body.config } as CsConfig;
      const errs = validateCsConfig(merged);
      if (errs.length) throw unprocessable(errs.join(' '));
      const cur = await csConfigOf(app.db, auth.tenantId);
      await app.db.insert(s.csSettings).values({ tenantId: auth.tenantId, version: cur.version + 1, config: merged as unknown as Record<string, unknown>, note: body.note, createdBy: auth.userId });
      await audit(app.db, req, { action: 'cs.config', entityType: 'tenant', entityId: auth.tenantId, metadata: { version: cur.version + 1 } });
      await recomputeAccounts(app.db, auth.tenantId);
      reply.code(201);
      return { version: cur.version + 1 };
    },
  }),

  // ------------------------------------------------------------------ carteira, atenção, gestão
  defineRoute({
    method: 'GET', url: '/cs/portfolio', summary: 'Carteira: contas com Tier, IPC, classe, saúde, criticidade e motivo; prioridades de hoje; contas críticas sem acompanhamento', tag: 'Sucesso do Cliente', module: 'clientes',
    query: Period.extend({ csmId: z.string().uuid().optional(), tier: z.string().max(20).optional(), level: z.enum(CS_LEVELS).optional(), classKey: z.string().max(80).optional(), teamId: z.string().uuid().optional() }),
    handler: async ({ app, auth, query }) => {
      const { config: cfg, version } = await csConfigOf(app.db, auth.tenantId);
      const from = query.from ?? monthStart(), to = query.to ?? todayIso();
      const rows = await portfolio(app.db, auth, query);
      const ids = rows.map((r) => r.contactId);
      const fu = await followUps(app.db, auth.tenantId, ids, from, to);
      const alerts = ids.length ? await app.db.select().from(s.csAlerts).where(and(eq(s.csAlerts.tenantId, auth.tenantId), inArray(s.csAlerts.contactId, ids), isNull(s.csAlerts.resolvedAt))) : [];
      const today = todayIso();
      const accounts = rows.map((r) => {
        const sn = r.snapshot;
        const mine = fu.filter((f) => f.contactId === r.contactId);
        const al = alerts.filter((a) => a.contactId === r.contactId);
        const score = levelRank(sn.effective.level) * 1000 + Math.min(300, sn.overdueFollowUpDays * 5) + al.filter((a) => a.level === 'alta').length * 50 + al.length * 10 + (sn.health.score === null ? 0 : 100 - sn.health.score) + (sn.ipc.total ?? 0) / 2 + (sn.daysToEnd !== null && sn.daysToEnd < 90 ? 90 - sn.daysToEnd : 0);
        return {
          contactId: r.contactId, name: r.name, csmId: r.csmId, csmName: r.csmName, tier: sn.tier, acvCents: sn.groupAcvCents, ipc: sn.ipc.total, ipcPending: sn.ipc.pending.length, classKey: sn.classKey,
          health: sn.health.score, healthLabel: sn.health.label, criticality: sn.criticality.level, effective: sn.effective, manual: sn.manual, lastContactAt: sn.lastContactAt, nextContactAt: sn.nextContactAt,
          daysToEnd: sn.daysToEnd, overdueDays: sn.overdueFollowUpDays, satisfaction: sn.satisfaction.last, reason: explain(sn), reasons: sn.criticality.reasons,
          alerts: al.map((a) => ({ key: a.key, level: a.level, text: a.text, category: a.category })), coverage: cov(mine, cfg.onTimeToleranceDays), priorityScore: Math.round(score),
          expansion: sn.expansion, policy: sn.policy, computedAt: sn.computedAt,
        };
      }).sort((a, b) => b.priorityScore - a.priorityScore);
      // chamados abertos nas entidades do GLPI vinculadas a cada conta (sem vínculo: linked=false, não zero)
      const tickets = await openTicketsByContact(app.db, auth.tenantId, accounts.map((a) => a.contactId)).catch(() => new Map<string, { open: number; overdue: number; linked: boolean }>());
      for (const a of accounts) (a as typeof a & { tickets: unknown }).tickets = tickets.get(a.contactId) ?? { open: 0, overdue: 0, linked: false };
      const overall = cov(fu, cfg.onTimeToleranceDays);
      const by = <K extends string>(f: (a: (typeof accounts)[number]) => K | null) => { const m: Record<string, number> = {}; for (const a of accounts) { const k = f(a) ?? 'sem'; m[k] = (m[k] ?? 0) + 1; } return m; };
      const critical = accounts.filter((a) => a.effective.level === 'critica');
      const criticalLate = critical.filter((a) => a.overdueDays > 0 || (a.lastContactAt === null) || (a.policy?.contactDays && a.lastContactAt && (Date.parse(today) - Date.parse(a.lastContactAt)) / 86_400_000 > a.policy.contactDays));
      const todayList = await app.db.select({ id: s.activities.id, title: s.activities.title, dueAt: s.activities.dueAt, contactId: s.activities.contactId, kind: s.activities.csKind, plannedAt: s.activities.csPlannedAt, rowVersion: s.activities.rowVersion })
        .from(s.activities).where(and(eq(s.activities.tenantId, auth.tenantId), eq(s.activities.ownerId, query.csmId ?? auth.userId), isNotNull(s.activities.csKind), isNull(s.activities.completedAt), isNull(s.activities.deletedAt), lte(s.activities.dueAt, new Date(`${addDays(today, 1)}T03:00:00Z`)))).orderBy(asc(s.activities.dueAt)).limit(100);
      const rank = new Map(accounts.map((a, i) => [a.contactId, i]));
      const priorities = todayList.map((t) => { const a = accounts.find((x) => x.contactId === t.contactId); return { ...t, account: a?.name ?? '', level: a?.effective.level ?? 'baixa', why: a?.reason ?? '', late: !!t.plannedAt && t.plannedAt < today }; })
        .sort((x, y) => levelRank(y.level as CsLevel) - levelRank(x.level as CsLevel) || Number(y.late) - Number(x.late) || (rank.get(x.contactId!) ?? 0) - (rank.get(y.contactId!) ?? 0));
      return {
        period: { from, to }, ruleVersion: version, accounts, coverage: overall,
        totals: {
          accounts: accounts.length, acvCents: accounts.reduce((t, a) => t + a.acvCents, 0), byTier: by((a) => a.tier), byLevel: by((a) => a.effective.level), byClass: by((a) => a.classKey),
          byIpc: by((a) => (a.ipc === null ? null : a.ipc >= 80 ? '80-100' : a.ipc >= 60 ? '60-79' : a.ipc >= 40 ? '40-59' : '20-39')),
          withoutContact: accounts.filter((a) => !a.lastContactAt).length, alerts: alerts.length, atRisk: accounts.filter((a) => a.health !== null && a.health < 50).length,
          renewals90: accounts.filter((a) => a.daysToEnd !== null && a.daysToEnd >= 0 && a.daysToEnd <= 90).length, openExpansion: accounts.reduce((t, a) => t + a.expansion.openValueCents, 0),
          glpi: { linkedAccounts: [...tickets.values()].filter((x) => x.linked).length, open: [...tickets.values()].reduce((s2, x) => s2 + x.open, 0), overdue: [...tickets.values()].reduce((s2, x) => s2 + x.overdue, 0) },
        },
        criticalLate: { count: criticalLate.length, ofCritical: critical.length, share: critical.length ? criticalLate.length / critical.length : null, accounts: criticalLate.map((a) => ({ contactId: a.contactId, name: a.name, csmName: a.csmName, overdueDays: a.overdueDays, lastContactAt: a.lastContactAt, nextContactAt: a.nextContactAt, reason: a.reason })) },
        priorities, canManage: manager(auth),
      };
    },
  }),

  defineRoute({
    method: 'GET', url: '/cs/work', summary: 'Trabalho do CSM no período: acompanhamentos por semana e tipo (feitos × previstos), contas atendidas, alertas resolvidos, pesquisas, oportunidades e as últimas atividades', tag: 'Sucesso do Cliente', module: 'clientes',
    query: Period.extend({ csmId: z.string().uuid().optional() }),
    handler: async ({ app, auth, query }) => {
      const from = query.from ?? monthStart(), to = query.to ?? todayIso();
      // de quem é o trabalho: o CSM filtrado; sem filtro, a gestão vê o time e o CSM vê o próprio
      const who = query.csmId ?? (manager(auth) ? null : auth.userId);
      const rows = await portfolio(app.db, auth, { csmId: query.csmId });
      const ids = rows.map((r) => r.contactId), name = new Map(rows.map((r) => [r.contactId, r.name]));
      const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1);
      const prevFrom = addDays(from, -days), prevTo = addDays(from, -1);
      const startTs = (d: string) => new Date(`${d}T00:00:00Z`), endTs = (d: string) => new Date(`${d}T23:59:59Z`);
      const done = ids.length ? await app.db.select({ id: s.activities.id, type: s.activities.type, title: s.activities.title, contactId: s.activities.contactId, completedAt: s.activities.completedAt, csKind: s.activities.csKind })
        .from(s.activities).where(and(eq(s.activities.tenantId, auth.tenantId), inArray(s.activities.contactId, ids), isNull(s.activities.deletedAt), isNotNull(s.activities.completedAt),
          gte(s.activities.completedAt, startTs(prevFrom)), lte(s.activities.completedAt, endTs(to)), who ? eq(s.activities.ownerId, who) : sql`true`)) : [];
      const cur = done.filter((a) => a.completedAt! >= startTs(from));
      const prev = done.filter((a) => a.completedAt! < startTs(from));
      const group = (type: string) => (type === 'visita' ? 'visita' : type === 'reuniao' ? 'reuniao' : type === 'ligacao' ? 'ligacao' : type === 'email' || type === 'whatsapp' ? 'mensagem' : 'outro');
      const planned = (await followUps(app.db, auth.tenantId, ids, from, to)).filter((f) => f.plannedAt && (!who || f.ownerId === who));
      const weeks: { from: string; to: string; visita: number; reuniao: number; ligacao: number; mensagem: number; outro: number; planned: number }[] = [];
      for (let d = from; d <= to && weeks.length < 6; d = addDays(d, 7)) {
        const end = addDays(d, 6) < to ? addDays(d, 6) : to;
        const w = { from: d, to: end, visita: 0, reuniao: 0, ligacao: 0, mensagem: 0, outro: 0, planned: planned.filter((f) => f.plannedAt! >= d && f.plannedAt! <= end).length };
        for (const a of cur) { const day = a.completedAt!.toISOString().slice(0, 10); if (day >= d && day <= end) w[group(a.type)]++; }
        weeks.push(w);
      }
      const alerts = ids.length ? await app.db.select({ contactId: s.csAlerts.contactId, text: s.csAlerts.text, firstSeenAt: s.csAlerts.firstSeenAt, resolvedAt: s.csAlerts.resolvedAt }).from(s.csAlerts)
        .where(and(eq(s.csAlerts.tenantId, auth.tenantId), inArray(s.csAlerts.contactId, ids), gte(s.csAlerts.resolvedAt, startTs(from)), lte(s.csAlerts.resolvedAt, endTs(to)))) : [];
      const resolveDays = alerts.map((a) => (a.resolvedAt!.getTime() - a.firstSeenAt.getTime()) / 86_400_000).filter((x) => x >= 0);
      const surveys = ids.length ? await app.db.select({ contactId: s.csSurveys.contactId, kind: s.csSurveys.kind, score: s.csSurveys.score, scale: s.csSurveys.scale, respondedAt: s.csSurveys.respondedAt }).from(s.csSurveys)
        .where(and(eq(s.csSurveys.tenantId, auth.tenantId), inArray(s.csSurveys.contactId, ids), gte(s.csSurveys.respondedAt, from), lte(s.csSurveys.respondedAt, to))) : [];
      const opps = ids.length ? await app.db.select({ contactId: s.opportunities.contactId, title: s.opportunities.title, valueCents: s.opportunities.valueCents, createdAt: s.opportunities.createdAt }).from(s.opportunities)
        .where(and(inArray(s.opportunities.contactId, ids), gte(s.opportunities.createdAt, startTs(from)), lte(s.opportunities.createdAt, endTs(to)),
          ownerScope(auth, 'oportunidades', { tenantId: s.opportunities.tenantId, ownerId: s.opportunities.ownerId, deletedAt: s.opportunities.deletedAt }))) : [];
      const recent = [
        ...cur.map((a) => ({ at: a.completedAt!.toISOString(), kind: group(a.type), text: a.title, account: name.get(a.contactId!) ?? null, contactId: a.contactId })),
        ...alerts.map((a) => ({ at: a.resolvedAt!.toISOString(), kind: 'alerta', text: a.text, account: name.get(a.contactId) ?? null, contactId: a.contactId })),
        ...surveys.map((x) => ({ at: `${x.respondedAt}T12:00:00.000Z`, kind: 'pesquisa', text: `Pesquisa respondida · nota ${x.score} de ${x.scale}`, account: name.get(x.contactId) ?? null, contactId: x.contactId })),
        ...opps.map((o) => ({ at: o.createdAt.toISOString(), kind: 'oportunidade', text: `Oportunidade criada · ${o.title}`, account: name.get(o.contactId) ?? null, contactId: o.contactId })),
      ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
      return {
        period: { from, to, prevFrom, prevTo }, scope: who ? 'csm' : 'time', accounts: ids.length,
        followUps: { done: cur.length, previous: prev.length, planned: planned.length },
        accountsServed: new Set(cur.map((a) => a.contactId)).size,
        alertsResolved: { count: alerts.length, avgDays: resolveDays.length ? Math.round((resolveDays.reduce((a, b) => a + b, 0) / resolveDays.length) * 10) / 10 : null },
        surveys: { answered: surveys.length, accounts: new Set(surveys.map((x) => x.contactId)).size },
        opportunities: { count: opps.length, valueCents: opps.reduce((a, o) => a + Number(o.valueCents ?? 0), 0) },
        weeks, recent,
        source: 'Atividades concluídas nas contas da carteira (tarefas, ligações, reuniões, visitas, e-mails e WhatsApp), alertas do Sucesso do Cliente, pesquisas registradas e oportunidades criadas.',
      };
    },
  }),

  defineRoute({
    method: 'GET', url: '/cs/coverage', summary: 'Cobertura simples e ponderada agrupada (CSM, equipe, Tier, classe, criticidade, conta ou mês)', tag: 'Sucesso do Cliente', module: 'clientes',
    query: Period.extend({ groupBy: z.enum(['csm', 'equipe', 'tier', 'classe', 'criticidade', 'conta', 'mes']).default('csm'), csmId: z.string().uuid().optional() }),
    handler: async ({ app, auth, query }) => {
      const { config: cfg } = await csConfigOf(app.db, auth.tenantId);
      const from = query.from ?? addDays(todayIso(), -180), to = query.to ?? todayIso();
      const rows = await portfolio(app.db, auth, { csmId: query.csmId });
      const fu = await followUps(app.db, auth.tenantId, rows.map((r) => r.contactId), from, to);
      const acc = new Map(rows.map((r) => [r.contactId, r]));
      const teams = query.groupBy === 'equipe' ? await app.db.select({ userId: s.teamMemberships.userId, name: s.teams.name }).from(s.teamMemberships).innerJoin(s.teams, eq(s.teams.id, s.teamMemberships.teamId)).where(eq(s.teams.tenantId, auth.tenantId)) : [];
      const keyOf = (f: (typeof fu)[number]) => {
        const a = acc.get(f.contactId!);
        switch (query.groupBy) {
          case 'csm': return a?.csmName ?? 'Sem CSM';
          case 'equipe': return teams.find((t) => t.userId === a?.csmId)?.name ?? 'Sem equipe';
          case 'tier': return a?.snapshot.tier ?? 'Sem Tier';
          case 'classe': return a?.snapshot.classKey ?? 'Sem classe';
          case 'criticidade': return a?.snapshot.effective.level ?? 'baixa';
          case 'conta': return a?.name ?? '—';
          default: return (f.plannedAt ?? f.completedAt?.toISOString() ?? '').slice(0, 7);
        }
      };
      const groups = new Map<string, typeof fu>();
      for (const f of fu) { const k = keyOf(f); groups.set(k, [...(groups.get(k) ?? []), f]); }
      const noFollow = rows.filter((r) => !fu.some((f) => f.contactId === r.contactId && f.completedAt && f.result)).map((r) => ({ contactId: r.contactId, name: r.name, csmName: r.csmName, level: r.snapshot.effective.level }));
      return { from, to, groupBy: query.groupBy, overall: cov(fu, cfg.onTimeToleranceDays), groups: [...groups.entries()].map(([key, items]) => ({ key, ...cov(items, cfg.onTimeToleranceDays) })).sort((a, b) => a.key.localeCompare(b.key)), withoutFollowUp: noFollow, weights: cfg.coverageWeights, tolerance: cfg.onTimeToleranceDays };
    },
  }),

  defineRoute({
    method: 'GET', url: '/cs/team', summary: 'Painel gerencial: carteira, cobertura, capacidade e scorecard por CSM', tag: 'Sucesso do Cliente', module: 'clientes', min: 'equipe',
    query: Period,
    handler: async ({ app, auth, query }) => {
      const { config: cfg } = await csConfigOf(app.db, auth.tenantId);
      const from = query.from ?? monthStart(), to = query.to ?? todayIso();
      const rows = await portfolio(app.db, auth, {});
      const fu = await followUps(app.db, auth.tenantId, rows.map((r) => r.contactId), from, to);
      const won = rows.length ? await app.db.execute<{ contact_id: string; v: string; n: number }>(sql`select contact_id, coalesce(sum(value_cents),0)::bigint v, count(*)::int n from opportunities where tenant_id = ${auth.tenantId} and stage = 'ganha' and won_at between ${new Date(`${from}T00:00:00Z`)} and ${new Date(`${to}T23:59:59Z`)} and contact_id in (${sql.join(rows.map((r) => sql`${r.contactId}`), sql`, `)}) group by contact_id`) : { rows: [] };
      const visits = rows.length ? await app.db.select({ contactId: s.csVisits.contactId, status: s.csVisits.status, summary: s.csVisits.summary, plannedAt: s.csVisits.plannedAt }).from(s.csVisits).where(and(eq(s.csVisits.tenantId, auth.tenantId), gte(s.csVisits.plannedAt, new Date(`${from}T00:00:00Z`)), lte(s.csVisits.plannedAt, new Date(`${to}T23:59:59Z`)))) : [];
      const plans = await app.db.select({ contactId: s.csActionPlans.contactId, status: s.csActionPlans.status, kind: s.csActionPlans.kind }).from(s.csActionPlans).where(eq(s.csActionPlans.tenantId, auth.tenantId));
      const csms = new Map<string, { id: string | null; name: string; accounts: Row[] }>();
      for (const r of rows) { const k = r.csmId ?? 'none'; const cur = csms.get(k) ?? { id: r.csmId, name: r.csmName ?? 'Sem CSM', accounts: [] }; cur.accounts.push(r); csms.set(k, cur); }
      const per = (days: number | null) => (days ? 30 / days : 0);
      const out = [...csms.values()].map((c) => {
        const ids = new Set(c.accounts.map((a) => a.contactId));
        const mine = fu.filter((f) => ids.has(f.contactId!));
        const cv = cov(mine, cfg.onTimeToleranceDays);
        const crit = c.accounts.filter((a) => a.snapshot.effective.level === 'critica');
        const critCov = cov(mine.filter((f) => crit.some((a) => a.contactId === f.contactId)), cfg.onTimeToleranceDays);
        const demandMin = c.accounts.reduce((t, a) => t + per(a.snapshot.policy?.contactDays ?? null) * cfg.effortMinutes.contato + per(a.snapshot.policy?.visitDays ?? null) * cfg.effortMinutes.visita + per(a.snapshot.policy?.reviewDays ?? null) * cfg.effortMinutes.revisao, 0);
        const done = mine.filter((f) => f.completedAt);
        const quality = done.length ? done.filter((f) => !!f.result && f.result.trim().length >= 15).length / done.length : null;
        const v = visits.filter((x) => ids.has(x.contactId));
        const vDone = v.filter((x) => x.status === 'realizada');
        const wonRows = won.rows.filter((w) => ids.has(w.contact_id));
        const additional = wonRows.reduce((t, w) => t + Number(w.v), 0);
        const plansMine = plans.filter((p) => ids.has(p.contactId));
        const risk = crit.length ? critCov.weighted : null;
        const comercial = c.accounts.length ? Math.min(1, (wonRows.length + c.accounts.filter((a) => a.snapshot.expansion.openCount > 0).length) / c.accounts.length) : null;
        const comp = { operacional: cv.weighted, comercial, qualidade: quality, risco: risk };
        const ws = cfg.scorecard;
        const avail = (Object.keys(comp) as (keyof typeof comp)[]).filter((k) => comp[k] !== null);
        const total = avail.length ? avail.reduce((t, k) => t + (comp[k] ?? 0) * ws[k], 0) / avail.reduce((t, k) => t + ws[k], 0) : null;
        const points = mine.filter((f) => f.result && f.completedAt && (!f.plannedAt || f.completedAt.toISOString().slice(0, 10) <= addDays(f.plannedAt, cfg.onTimeToleranceDays))).reduce((t, f) => t + (f.weight ?? 1) * 10, 0) + vDone.filter((x) => (x.summary ?? '').trim().length >= 20).length * 20 + plansMine.filter((p) => p.status === 'concluido').length * 15;
        return {
          csmId: c.id, name: c.name, accounts: c.accounts.length, acvCents: c.accounts.reduce((t, a) => t + a.snapshot.groupAcvCents, 0),
          byLevel: Object.fromEntries(CS_LEVELS.map((l) => [l, c.accounts.filter((a) => a.snapshot.effective.level === l).length])),
          coverage: cv, criticalCoverage: critCov, visits: { planned: v.length, done: vDone.length, late: v.filter((x) => x.status === 'agendada' && x.plannedAt < new Date()).length },
          contacts: done.filter((f) => f.kind === 'contato').length, withoutContact: c.accounts.filter((a) => !a.snapshot.lastContactAt).length,
          satisfaction: (() => { const xs = c.accounts.map((a) => a.snapshot.satisfaction.last).filter((x): x is number => x !== null); return xs.length ? Math.round(xs.reduce((t, x) => t + x, 0) / xs.length) : null; })(),
          renewals: c.accounts.filter((a) => a.snapshot.daysToEnd !== null && a.snapshot.daysToEnd >= 0 && a.snapshot.daysToEnd <= 120).length,
          newBusiness: wonRows.reduce((t, w) => t + w.n, 0), additionalCents: additional, openExpansionCents: c.accounts.reduce((t, a) => t + a.snapshot.expansion.openValueCents, 0),
          capacity: { demandHours: Math.round(demandMin / 6) / 10, capacityHours: cfg.csmCapacityHoursMonth, load: cfg.csmCapacityHoursMonth ? demandMin / 60 / cfg.csmCapacityHoursMonth : null },
          scorecard: { ...comp, total, weights: ws }, gamification: { points, rule: 'Só conta o que foi realizado e comprovado: acompanhamento no prazo com resultado (10 × peso), visita realizada com resumo (20) e plano de ação concluído (15).' },
        };
      }).sort((a, b) => b.accounts - a.accounts);
      return { from, to, csms: out, note: 'Comparação justa: a carga considera criticidade, frequência e esforço de cada interação, não só a quantidade de contas.' };
    },
  }),

  defineRoute({
    method: 'POST', url: '/cs/recompute', summary: 'Recalcula as contas (todas ou uma), a cadência e os alertas', tag: 'Sucesso do Cliente', module: 'clientes',
    body: z.object({ contactId: z.string().uuid().optional() }),
    handler: async ({ app, auth, body }) => {
      if (body.contactId) {
        const x = await account(app.db, auth, body.contactId);
        requireEdit(x);
        await recomputeAccounts(app.db, auth.tenantId, [body.contactId]);
        const cad = await generateCadence(app.db, auth.tenantId, [body.contactId]);
        const sn = await snapshotOf(app.db, auth.tenantId, body.contactId);
        if (sn) await syncAlerts(app.db, auth.tenantId, body.contactId, await alertsFor(app.db, auth.tenantId, (await csConfigOf(app.db, auth.tenantId)).config, body.contactId, sn));
        return { accounts: 1, cadence: cad };
      }
      if (!manager(auth)) throw forbidden('Recalcular a carteira inteira é com a gestão.');
      return runCsDaily(app.db, app.config, auth.tenantId);
    },
  }),

  defineRoute({
    method: 'POST', url: '/cs/distribute', summary: 'Distribui a carteira entre CSMs equilibrando valor anual e quantidade (prévia com dryRun; auditado)', tag: 'Sucesso do Cliente', module: 'clientes',
    body: z.object({
      csmIds: z.array(z.string().uuid()).min(1).max(20),
      scope: z.enum(['sem_csm', 'todas']).default('todas'),
      keep: z.boolean().default(true),
      dryRun: z.boolean().default(true),
      justification: z.string().trim().max(500).default(''),
    }),
    handler: async ({ app, auth, body, req }) => {
      if (!manager(auth)) throw forbidden('Distribuir a carteira é com a gestão.');
      const csmIds = [...new Set(body.csmIds)];
      const users = await app.db.select({ id: s.users.id, name: s.users.name, sectors: s.users.sectors }).from(s.users).where(and(eq(s.users.tenantId, auth.tenantId), eq(s.users.active, true), inArray(s.users.id, csmIds)));
      if (users.length !== csmIds.length) throw unprocessable('Escolha só usuários ativos da empresa.');
      const csms = await csmUsers(app.db, auth.tenantId);
      const notCsm = users.filter((u) => !csms.some((c) => c.id === u.id));
      if (notCsm.length) throw unprocessable(`${notCsm.map((u) => u.name).join(', ')} não ${notCsm.length > 1 ? 'são' : 'é'} do time Sucesso do Cliente: só CSMs recebem carteira.`);
      // contas do Sucesso do Cliente (com contrato, jornada ou acompanhamento); quem ainda não tem fotografia é calculado antes
      const ids = await accountIds(app.db, auth.tenantId);
      const load0 = () => (ids.length ? app.db.select({ contactId: s.csAccounts.contactId, csmId: s.csAccounts.csmId, snapshot: s.csAccounts.snapshot }).from(s.csAccounts).where(and(eq(s.csAccounts.tenantId, auth.tenantId), inArray(s.csAccounts.contactId, ids))) : Promise.resolve([]));
      let rows = await load0();
      const missing = ids.filter((id) => !rows.some((r) => r.contactId === id && r.snapshot));
      if (missing.length) { await recomputeAccounts(app.db, auth.tenantId, missing); rows = await load0(); }
      const acc = ids.map((id) => { const r = rows.find((x) => x.contactId === id); return { id, csmId: r?.csmId ?? null, acvCents: (r?.snapshot as Snapshot | null)?.groupAcvCents ?? 0 }; });
      const pool = body.scope === 'sem_csm' ? acc.filter((a) => !a.csmId) : acc;
      const { assign, load } = distributeAccounts(pool, csmIds, body.keep);
      const moves = [...assign.entries()].filter(([id, to]) => acc.find((a) => a.id === id)?.csmId !== to);
      const preview = {
        accounts: pool.length, changes: moves.length,
        csms: users.map((u) => ({ id: u.id, name: u.name, accounts: load.get(u.id)!.count, acvCents: load.get(u.id)!.acvCents })),
        outside: acc.length - pool.length,
      };
      if (body.dryRun) return { ...preview, applied: false };
      if (body.justification.length < 10) throw unprocessable('Explique o motivo da distribuição (pelo menos 10 caracteres).');
      for (const [contactId, to] of moves) {
        const from = acc.find((a) => a.id === contactId)?.csmId ?? null;
        await app.db.insert(s.csAccounts).values({ tenantId: auth.tenantId, contactId, csmId: to })
          .onConflictDoUpdate({ target: [s.csAccounts.tenantId, s.csAccounts.contactId], set: { csmId: to, updatedAt: new Date() } });
        await app.db.insert(s.csAssessments).values({ tenantId: auth.tenantId, contactId, kind: 'csm', data: { from, to, via: 'distribuicao' }, justification: body.justification, actorId: auth.userId });
        // acompanhamentos em aberto passam para o novo CSM (como na troca individual)
        await app.db.update(s.activities).set({ ownerId: to, updatedAt: new Date() }).where(and(eq(s.activities.tenantId, auth.tenantId), eq(s.activities.contactId, contactId), isNotNull(s.activities.csKind), isNull(s.activities.completedAt), isNull(s.activities.deletedAt)));
      }
      const changed = moves.map(([id]) => id);
      if (changed.length) { await recomputeAccounts(app.db, auth.tenantId, changed); await generateCadence(app.db, auth.tenantId, changed); }
      await audit(app.db, req, { action: 'cs.distribute', entityType: 'tenant', entityId: auth.tenantId, metadata: { csmIds, scope: body.scope, keep: body.keep, changes: changed.length, justification: body.justification } });
      return { ...preview, applied: true };
    },
  }),

  // ------------------------------------------------------------------ conta 360°
  defineRoute({
    method: 'GET', url: '/cs/accounts/:contactId', summary: 'Visão 360° da conta no Sucesso do Cliente', tag: 'Sucesso do Cliente', module: 'clientes', params: ContactParams,
    handler: async ({ app, auth, params }) => {
      const x = await account(app.db, auth, params.contactId);
      let sn = await snapshotOf(app.db, auth.tenantId, params.contactId);
      if (!sn || Date.now() - Date.parse(sn.computedAt) > 6 * 3600_000) sn = await snapshotOf(app.db, auth.tenantId, params.contactId, true);
      const t = auth.tenantId, c = params.contactId;
      const [journeys, surveys, visits, plans, alerts, ipcHist, hist, opps, acts, csm] = await Promise.all([
        app.db.select().from(s.csJourneys).where(and(eq(s.csJourneys.tenantId, t), eq(s.csJourneys.contactId, c))).orderBy(desc(s.csJourneys.createdAt)),
        app.db.select({ v: s.csSurveys, by: s.users.name }).from(s.csSurveys).leftJoin(s.users, eq(s.users.id, s.csSurveys.actorId)).where(and(eq(s.csSurveys.tenantId, t), eq(s.csSurveys.contactId, c))).orderBy(desc(s.csSurveys.respondedAt)).limit(30),
        app.db.select({ v: s.csVisits, csm: s.users.name }).from(s.csVisits).leftJoin(s.users, eq(s.users.id, s.csVisits.csmId)).where(and(eq(s.csVisits.tenantId, t), eq(s.csVisits.contactId, c))).orderBy(desc(s.csVisits.plannedAt)).limit(50),
        app.db.select({ p: s.csActionPlans, owner: s.users.name }).from(s.csActionPlans).leftJoin(s.users, eq(s.users.id, s.csActionPlans.ownerId)).where(and(eq(s.csActionPlans.tenantId, t), eq(s.csActionPlans.contactId, c))).orderBy(desc(s.csActionPlans.createdAt)),
        app.db.select().from(s.csAlerts).where(and(eq(s.csAlerts.tenantId, t), eq(s.csAlerts.contactId, c), isNull(s.csAlerts.resolvedAt))),
        app.db.select({ a: s.csAssessments, by: s.users.name }).from(s.csAssessments).leftJoin(s.users, eq(s.users.id, s.csAssessments.actorId)).where(and(eq(s.csAssessments.tenantId, t), eq(s.csAssessments.contactId, c), eq(s.csAssessments.kind, 'ipc'))).orderBy(desc(s.csAssessments.createdAt)).limit(20),
        app.db.select({ a: s.csAssessments, by: s.users.name }).from(s.csAssessments).leftJoin(s.users, eq(s.users.id, s.csAssessments.actorId)).where(and(eq(s.csAssessments.tenantId, t), eq(s.csAssessments.contactId, c), inArray(s.csAssessments.kind, ['tier', 'saude', 'criticidade', 'prioridade_manual', 'csm']))).orderBy(desc(s.csAssessments.createdAt)).limit(60),
        app.db.select({ id: s.opportunities.id, code: s.opportunities.code, title: s.opportunities.title, stage: s.opportunities.stage, valueCents: s.opportunities.valueCents, wonAt: s.opportunities.wonAt, createdAt: s.opportunities.createdAt }).from(s.opportunities).where(and(eq(s.opportunities.tenantId, t), eq(s.opportunities.contactId, c), isNull(s.opportunities.deletedAt))).orderBy(desc(s.opportunities.createdAt)).limit(30),
        app.db.select({ id: s.activities.id, title: s.activities.title, kind: s.activities.csKind, dueAt: s.activities.dueAt, plannedAt: s.activities.csPlannedAt, completedAt: s.activities.completedAt, result: s.activities.csResult, cadence: s.activities.csCadenceKey, planId: s.activities.csPlanId, ownerName: s.users.name, rowVersion: s.activities.rowVersion }).from(s.activities).leftJoin(s.users, eq(s.users.id, s.activities.ownerId)).where(and(eq(s.activities.tenantId, t), eq(s.activities.contactId, c), isNull(s.activities.deletedAt), or(isNotNull(s.activities.csKind), isNotNull(s.activities.csPlanId)))).orderBy(desc(s.activities.dueAt)).limit(120),
        x.acc?.csmId ? app.db.select({ id: s.users.id, name: s.users.name, email: s.users.email }).from(s.users).where(eq(s.users.id, x.acc.csmId)).limit(1) : Promise.resolve([]),
      ]);
      const cls = await app.db.select({ classKey: s.contactClassifications.classKey, createdAt: s.contactClassifications.createdAt, notes: s.contactClassifications.notes, by: s.users.name }).from(s.contactClassifications).leftJoin(s.users, eq(s.users.id, s.contactClassifications.classifiedBy)).where(and(eq(s.contactClassifications.tenantId, t), eq(s.contactClassifications.contactId, c))).orderBy(desc(s.contactClassifications.createdAt)).limit(10);
      const { config: cfg } = await csConfigOf(app.db, t);
      const ixc = await app.db.select({ enabled: s.integrations.enabled }).from(s.integrations).where(and(eq(s.integrations.tenantId, t), eq(s.integrations.kind, 'ixc'))).limit(1);
      return {
        contact: x.contact, canEdit: x.canEdit, csm: csm[0] ?? null, churnRisk: x.acc?.churnRisk ?? null, snapshot: sn, reason: sn ? explain(sn) : null,
        coverage: cov(await followUps(app.db, t, [c], addDays(todayIso(), -90), todayIso()), cfg.onTimeToleranceDays),
        journeys, surveys: surveys.map(({ v, by }) => ({ ...v, actorName: by })), visits: visits.map(({ v, csm: n }) => ({ ...v, csmName: n })), plans: plans.map(({ p, owner }) => ({ ...p, ownerName: owner })),
        alerts, ipcHistory: ipcHist.map(({ a, by }) => ({ ...a, actorName: by })), history: hist.map(({ a, by }) => ({ ...a, actorName: by })), classHistory: cls,
        opportunities: opps, followUps: acts, ixc: { configured: !!ixc[0]?.enabled, dataAvailable: false },
        options: { visitTypes: cfg.visitTypes, surveyKinds: cfg.surveyKinds, ipcPoints: cfg.ipcPoints },
      };
    },
  }),

  defineRoute({
    method: 'GET', url: '/cs/accounts/:contactId/presentation', summary: 'Apresentação da conta: andamento e saúde de cada contrato (prazo, jornada, consumo, tarefas) e da conta inteira; só sinais com dado real', tag: 'Sucesso do Cliente', module: 'clientes', params: ContactParams,
    handler: async ({ app, auth, params }) => {
      const x = await account(app.db, auth, params.contactId);
      const t = auth.tenantId, c = params.contactId;
      let sn = await snapshotOf(app.db, t, c);
      if (!sn || Date.now() - Date.parse(sn.computedAt) > 6 * 3600_000) sn = await snapshotOf(app.db, t, c, true);
      const today = todayIso();
      const versions = await app.db.select({ id: s.contracts.id, number: s.contractVersions.number, object: s.contractVersions.object, monthlyCents: s.contractVersions.monthlyCents, totalCents: s.contractVersions.totalCents, startAt: s.contractVersions.startAt, endAt: s.contractVersions.endAt, billingType: s.contracts.billingType, kind: s.contracts.kind, stage: s.contracts.stage })
        .from(s.contracts).innerJoin(s.contractVersions, and(eq(s.contractVersions.contractId, s.contracts.id), eq(s.contractVersions.version, s.contracts.currentVersion)))
        .where(and(eq(s.contracts.tenantId, t), eq(s.contracts.contactId, c), isNotNull(s.contracts.validatedAt), sql`${s.contracts.stage} <> 'arquivado'`)).orderBy(desc(s.contracts.createdAt));
      const journeys = await app.db.select().from(s.csJourneys).where(and(eq(s.csJourneys.tenantId, t), eq(s.csJourneys.contactId, c))).orderBy(desc(s.csJourneys.createdAt));
      const ms = journeys.length ? await app.db.select({ journeyId: s.csMilestones.journeyId, phase: s.csMilestones.phase, title: s.csMilestones.title, plannedAt: s.csMilestones.plannedAt, doneAt: s.csMilestones.doneAt, position: s.csMilestones.position })
        .from(s.csMilestones).where(inArray(s.csMilestones.journeyId, journeys.map((j) => j.id))).orderBy(asc(s.csMilestones.position)) : [];
      const tasks = await app.db.select({ contractId: s.activities.contractId, dueAt: s.activities.dueAt }).from(s.activities)
        .where(and(eq(s.activities.tenantId, t), eq(s.activities.contactId, c), isNull(s.activities.deletedAt), sql`${s.activities.status} not in ('concluida','cancelada')`));
      const now = Date.now();
      const late = (d: Date | null) => !!d && d.getTime() < now;
      const journeyOf = (contractId: string | null) => {
        const j = journeys.find((y) => y.contractId === contractId && y.status !== 'cancelada') ?? null;
        if (!j) return null;
        const list = ms.filter((m) => m.journeyId === j.id);
        const open = list.filter((m) => !m.doneAt);
        const lateList = open.filter((m) => m.plannedAt && m.plannedAt < today);
        const next = open.filter((m) => m.plannedAt).sort((a, b) => a.plannedAt!.localeCompare(b.plannedAt!));
        const phases = (['onboarding', 'adocao', 'renovacao'] as const).map((ph) => ({ phase: ph, label: JOURNEY_PHASE_LABELS[ph], done: list.filter((m) => m.phase === ph && m.doneAt).length, total: list.filter((m) => m.phase === ph).length })).filter((p) => p.total);
        const current = phases.find((p) => p.done < p.total)?.phase ?? null;
        return { id: j.id, templateName: j.templateName, status: j.status, startedAt: j.startedAt, done: list.length - open.length, total: list.length, late: lateList.length, phase: current, phases,
          lateItems: lateList.slice(0, 5).map((m) => ({ title: m.title, plannedAt: m.plannedAt })), upcoming: next.filter((m) => m.plannedAt! >= today).slice(0, 4).map((m) => ({ title: m.title, plannedAt: m.plannedAt, phase: m.phase })) };
      };
      const contracts = versions.map((v) => {
        const snc = sn?.contracts.find((k) => k.id === v.id) ?? null;
        const days = v.endAt ? Math.round((Date.parse(v.endAt) - Date.parse(today)) / 86_400_000) : null;
        const elapsed = v.startAt && v.endAt ? Math.max(0, Math.min(1, (Date.parse(today) - Date.parse(v.startAt)) / Math.max(1, Date.parse(v.endAt) - Date.parse(v.startAt)))) : null;
        const journey = journeyOf(v.id);
        const own = tasks.filter((k) => k.contractId === v.id);
        const signals = contractSignals({ daysToEnd: days, endAt: v.endAt, journey, consumption: snc?.consumption ?? null, tasks: { open: own.length, late: own.filter((k) => late(k.dueAt)).length } });
        return { id: v.id, number: v.number, object: v.object, billingType: v.billingType, kind: v.kind, stage: v.stage, startAt: v.startAt, endAt: v.endAt, daysToEnd: days, elapsedShare: elapsed,
          monthlyCents: v.monthlyCents, totalCents: v.totalCents, acvCents: snc?.acvCents ?? null, consumption: snc?.consumption ?? null, journey, signals, status: worstTone(signals) };
      });
      const loose = journeyOf(null);
      const [card] = await app.db.select({ id: s.opportunities.id, stage: s.opportunities.stage, stageChangedAt: s.opportunities.stageChangedAt, stageName: s.pipelineStages.name })
        .from(s.opportunities).innerJoin(s.pipelines, eq(s.pipelines.id, s.opportunities.pipelineId)).leftJoin(s.pipelineStages, and(eq(s.pipelineStages.pipelineId, s.pipelines.id), eq(s.pipelineStages.key, s.opportunities.stage)))
        .where(and(eq(s.opportunities.tenantId, t), eq(s.opportunities.contactId, c), eq(s.pipelines.key, 'sucesso_cliente'), isNull(s.opportunities.deletedAt), sql`${s.opportunities.stage} not in ('ganha','perdida')`)).limit(1);
      const [csm] = x.acc?.csmId ? await app.db.select({ name: s.users.name }).from(s.users).where(eq(s.users.id, x.acc.csmId)).limit(1) : [];
      const [alerts] = await app.db.select({ n: sql<number>`count(*)::int` }).from(s.csAlerts).where(and(eq(s.csAlerts.tenantId, t), eq(s.csAlerts.contactId, c), isNull(s.csAlerts.resolvedAt)));
      const macro = card ? csMacroOf(card.stage) : null;
      const all = contracts.flatMap((k) => k.signals);
      return {
        generatedAt: new Date().toISOString(),
        account: {
          id: c, name: x.contact.name, csm: csm?.name ?? null,
          card: card ? { id: card.id, stage: card.stage, stageName: card.stageName ?? card.stage, macro: macro ? { name: macro.name, ref: macro.ref } : null, daysInStage: Math.max(0, Math.floor((now - card.stageChangedAt.getTime()) / 86_400_000)) } : null,
          tier: sn?.tier ?? null, acvCents: sn?.groupAcvCents ?? null, mrrCents: versions.filter((v) => v.billingType === 'recorrente').reduce((a, v) => a + v.monthlyCents, 0),
          health: sn ? { score: sn.health.score, label: sn.health.label } : null, criticality: sn?.effective.level ?? null, ipc: sn?.ipc.total ?? null, ipcReviewDue: sn?.ipc.reviewDue ?? false, classKey: sn?.classKey ?? null,
          lastContactAt: sn?.lastContactAt ?? null, nextContactAt: sn?.nextContactAt ?? null, openAlerts: alerts?.n ?? 0,
          tasks: { open: tasks.length, late: tasks.filter((k) => late(k.dueAt)).length },
          status: worstTone(all), counts: { ok: contracts.filter((k) => k.status === 'ok').length, atencao: contracts.filter((k) => k.status === 'atencao').length, risco: contracts.filter((k) => k.status === 'risco').length },
        },
        contracts, accountJourney: loose,
      };
    },
  }),
  defineRoute({
    method: 'GET', url: '/cs/accounts/:contactId/history', summary: 'Histórico consolidado da conta: card do funil de CS, todas as oportunidades, contratos, tarefas concluídas e avaliações (IPC, pesquisas)', tag: 'Sucesso do Cliente', module: 'clientes', params: ContactParams,
    query: z.object({ limit: z.coerce.number().int().min(10).max(500).default(200) }),
    handler: async ({ app, auth, params, query }) => {
      await account(app.db, auth, params.contactId);
      const t = auth.tenantId, c = params.contactId;
      const r = await app.db.execute<{ at: string; source: string; kind: string; title: string; detail: string | null; who: string | null; ref_id: string | null; ref_label: string | null }>(sql`
        select * from (
          select e.occurred_at as at, case when p.key = 'sucesso_cliente' then 'funil_cs' else 'oportunidade' end as source, e.type as kind,
                 coalesce(e.to_value, '') as title, e.reason as detail, u.name as who, o.id as ref_id, 'OP-' || o.code || ' · ' || o.title as ref_label
            from opportunity_events e join opportunities o on o.id = e.opportunity_id join pipelines p on p.id = o.pipeline_id left join users u on u.id = e.actor_id
           where e.tenant_id = ${t} and o.contact_id = ${c} and o.deleted_at is null
             and e.type in ('created','stage_changed','won','lost','conta_acionada','contrato_incluido','glpi_ticket_opened','approval_requested','approval_decided','approval_escalated','proposal_sent','ipc_revisao_agendada','ipc_revisado','duplicated_from')
          union all
          select ce.occurred_at, 'contrato', ce.type, ce.summary, null, u.name, k.id, coalesce((select v.number from contract_versions v where v.contract_id = k.id order by v.version desc limit 1), 'CT-' || k.code)
            from contract_events ce join contracts k on k.id = ce.contract_id left join users u on u.id = ce.actor_id
           where ce.tenant_id = ${t} and k.contact_id = ${c}
          union all
          select a.completed_at, 'atividade', a.type, a.title, a.notes, u.name, a.id, null
            from activities a left join users u on u.id = a.completed_by
           where a.tenant_id = ${t} and a.contact_id = ${c} and a.deleted_at is null and a.status = 'concluida' and a.completed_at is not null
          union all
          select x.created_at, 'avaliacao', x.kind, case x.kind when 'ipc' then 'Avaliação do IPC' else 'Avaliação: ' || x.kind end, x.justification, u.name, x.id, case when x.score is null then null else 'Score ' || x.score end
            from cs_assessments x left join users u on u.id = x.actor_id
           where x.tenant_id = ${t} and x.contact_id = ${c}
        ) h order by at desc limit ${query.limit}`);
      return { items: r.rows };
    },
  }),
  defineRoute({
    method: 'GET', url: '/cs/accounts/:contactId/jornada-3d', summary: 'Jornada 3D (somente leitura): etapa da conta no funil Sucesso do Cliente, histórico de etapas, marcos e oportunidades da conta', tag: 'Sucesso do Cliente', module: 'clientes', params: ContactParams,
    handler: async ({ app, auth, params }) => {
      await account(app.db, auth, params.contactId);
      const t = auth.tenantId, c = params.contactId;
      // card da conta no funil Sucesso do Cliente (aberto; senão o mais recente) e as etapas do funil
      const [pipe] = await app.db.select({ id: s.pipelines.id }).from(s.pipelines).where(and(eq(s.pipelines.tenantId, t), eq(s.pipelines.key, 'sucesso_cliente'))).limit(1);
      const stages = pipe ? await app.db.select({ key: s.pipelineStages.key, name: s.pipelineStages.name, position: s.pipelineStages.position, kind: s.pipelineStages.kind }).from(s.pipelineStages).where(eq(s.pipelineStages.pipelineId, pipe.id)).orderBy(asc(s.pipelineStages.position)) : [];
      const cards = pipe ? await app.db.select({ id: s.opportunities.id, code: s.opportunities.code, stage: s.opportunities.stage, stageChangedAt: s.opportunities.stageChangedAt, createdAt: s.opportunities.createdAt, ownerName: s.users.name })
        .from(s.opportunities).leftJoin(s.users, eq(s.users.id, s.opportunities.ownerId))
        .where(and(eq(s.opportunities.tenantId, t), eq(s.opportunities.pipelineId, pipe.id), eq(s.opportunities.contactId, c), isNull(s.opportunities.deletedAt))).orderBy(desc(s.opportunities.createdAt)).limit(5) : [];
      const card = cards.find((x) => !['ganha', 'perdida'].includes(x.stage)) ?? cards[0] ?? null;
      const events = card ? await app.db.select({ type: s.opportunityEvents.type, from: s.opportunityEvents.fromValue, to: s.opportunityEvents.toValue, reason: s.opportunityEvents.reason, at: s.opportunityEvents.occurredAt, actor: s.users.name })
        .from(s.opportunityEvents).leftJoin(s.users, eq(s.users.id, s.opportunityEvents.actorId))
        .where(and(eq(s.opportunityEvents.tenantId, t), eq(s.opportunityEvents.opportunityId, card.id), inArray(s.opportunityEvents.type, ['created', 'stage_changed']))).orderBy(asc(s.opportunityEvents.occurredAt)).limit(200) : [];
      // marcos de todas as jornadas da conta (visão consolidada; cada marco indica o contrato)
      const journeys = await app.db.select({ id: s.csJourneys.id, contractId: s.csJourneys.contractId, templateName: s.csJourneys.templateName, status: s.csJourneys.status, startedAt: s.csJourneys.startedAt, number: s.contractVersions.number, endAt: s.contractVersions.endAt })
        .from(s.csJourneys).leftJoin(s.contracts, eq(s.contracts.id, s.csJourneys.contractId)).leftJoin(s.contractVersions, and(eq(s.contractVersions.contractId, s.contracts.id), eq(s.contractVersions.version, s.contracts.currentVersion)))
        .where(and(eq(s.csJourneys.tenantId, t), eq(s.csJourneys.contactId, c))).orderBy(asc(s.csJourneys.startedAt));
      const milestones = journeys.length ? await app.db.select({ id: s.csMilestones.id, journeyId: s.csMilestones.journeyId, phase: s.csMilestones.phase, key: s.csMilestones.key, title: s.csMilestones.title, plannedAt: s.csMilestones.plannedAt, doneAt: s.csMilestones.doneAt, notes: s.csMilestones.notes, ownerName: s.users.name })
        .from(s.csMilestones).leftJoin(s.users, eq(s.users.id, s.csMilestones.ownerId)).where(inArray(s.csMilestones.journeyId, journeys.map((j) => j.id))).orderBy(asc(s.csMilestones.position)) : [];
      // oportunidades fora do funil de CS (expansão): etapa com nome e se é a primeira do funil
      const opps = await app.db.select({ id: s.opportunities.id, code: s.opportunities.code, title: s.opportunities.title, stage: s.opportunities.stage, valueCents: s.opportunities.valueCents, wonAt: s.opportunities.wonAt, createdAt: s.opportunities.createdAt, pipelineId: s.opportunities.pipelineId })
        .from(s.opportunities).innerJoin(s.pipelines, eq(s.pipelines.id, s.opportunities.pipelineId))
        .where(and(eq(s.opportunities.tenantId, t), eq(s.opportunities.contactId, c), isNull(s.opportunities.deletedAt), sql`${s.pipelines.key} <> 'sucesso_cliente'`)).orderBy(desc(s.opportunities.createdAt)).limit(30);
      const oppStages = opps.length ? await app.db.select({ pipelineId: s.pipelineStages.pipelineId, key: s.pipelineStages.key, name: s.pipelineStages.name, position: s.pipelineStages.position }).from(s.pipelineStages).where(inArray(s.pipelineStages.pipelineId, [...new Set(opps.map((o) => o.pipelineId))])) : [];
      const firstPos = new Map<string, number>();
      for (const st of oppStages) firstPos.set(st.pipelineId, Math.min(firstPos.get(st.pipelineId) ?? Infinity, st.position));
      return {
        stages, card: card ? { ...card, stageName: stages.find((x) => x.key === card.stage)?.name ?? card.stage } : null,
        stageEvents: events.map((e) => ({ ...e, fromName: stages.find((x) => x.key === e.from)?.name ?? e.from, toName: stages.find((x) => x.key === e.to)?.name ?? e.to })),
        journeys, milestones,
        opportunities: opps.map((o) => { const st = oppStages.find((x) => x.pipelineId === o.pipelineId && x.key === o.stage); return { ...o, stageName: st?.name ?? o.stage, firstStage: !!st && st.position === firstPos.get(o.pipelineId) }; }),
      };
    },
  }),

  defineRoute({
    method: 'PATCH', url: '/cs/accounts/:contactId', summary: 'Define CSM e risco de cancelamento da conta', tag: 'Sucesso do Cliente', module: 'clientes', params: ContactParams,
    body: z.object({ csmId: z.string().uuid().nullable().optional(), churnRisk: z.enum(['baixo', 'medio', 'alto']).nullable().optional(), justification: z.string().trim().max(500).optional() }),
    handler: async ({ app, auth, params, body }) => {
      const x = await account(app.db, auth, params.contactId);
      requireEdit(x);
      if (body.csmId !== undefined && !manager(auth)) throw forbidden('Trocar o CSM da conta é com a gestão.');
      if (body.csmId) { const [u] = await app.db.select({ id: s.users.id }).from(s.users).where(and(eq(s.users.id, body.csmId), eq(s.users.tenantId, auth.tenantId), eq(s.users.active, true))).limit(1); if (!u) throw unprocessable('Usuário inválido.'); }
      await app.db.insert(s.csAccounts).values({ tenantId: auth.tenantId, contactId: params.contactId, csmId: body.csmId ?? x.acc?.csmId ?? null, churnRisk: body.churnRisk === undefined ? x.acc?.churnRisk ?? null : body.churnRisk })
        .onConflictDoUpdate({ target: [s.csAccounts.tenantId, s.csAccounts.contactId], set: { ...(body.csmId !== undefined ? { csmId: body.csmId } : {}), ...(body.churnRisk !== undefined ? { churnRisk: body.churnRisk } : {}), updatedAt: new Date() } });
      if (body.csmId !== undefined) {
        await app.db.insert(s.csAssessments).values({ tenantId: auth.tenantId, contactId: params.contactId, kind: 'csm', data: { from: x.acc?.csmId ?? null, to: body.csmId }, justification: body.justification ?? null, actorId: auth.userId });
        // acompanhamentos futuros em aberto passam para o novo CSM
        if (body.csmId) await app.db.update(s.activities).set({ ownerId: body.csmId, updatedAt: new Date() }).where(and(eq(s.activities.tenantId, auth.tenantId), eq(s.activities.contactId, params.contactId), isNotNull(s.activities.csKind), isNull(s.activities.completedAt), isNull(s.activities.deletedAt)));
      }
      await recomputeAccounts(app.db, auth.tenantId, [params.contactId]);
      await generateCadence(app.db, auth.tenantId, [params.contactId]);
      return { ok: true };
    },
  }),

  defineRoute({
    method: 'POST', url: '/cs/accounts/:contactId/priority', summary: 'Prioridade manual (a calculada é mantida em separado)', tag: 'Sucesso do Cliente', module: 'clientes', params: ContactParams,
    body: z.object({ level: z.enum(CS_LEVELS).nullable(), reason: z.string().trim().min(10, 'Explique o motivo (mín. 10 caracteres)').max(1000), reviewAt: z.string().date().nullable().default(null) }),
    handler: async ({ app, auth, params, body }) => {
      const x = await account(app.db, auth, params.contactId);
      requireEdit(x);
      if (body.level && !body.reviewAt) throw unprocessable('Defina o prazo de revisão da prioridade manual.', [{ path: 'reviewAt', message: 'Obrigatório' }]);
      await app.db.insert(s.csAccounts).values({ tenantId: auth.tenantId, contactId: params.contactId, manualLevel: body.level, manualReason: body.reason, manualBy: auth.userId, manualAt: new Date(), manualReviewAt: body.reviewAt })
        .onConflictDoUpdate({ target: [s.csAccounts.tenantId, s.csAccounts.contactId], set: { manualLevel: body.level, manualReason: body.reason, manualBy: auth.userId, manualAt: new Date(), manualReviewAt: body.reviewAt, updatedAt: new Date() } });
      await app.db.insert(s.csAssessments).values({ tenantId: auth.tenantId, contactId: params.contactId, kind: 'prioridade_manual', data: { reviewAt: body.reviewAt }, level: body.level ?? 'removida', justification: body.reason, actorId: auth.userId, ruleVersion: (await csConfigOf(app.db, auth.tenantId)).version });
      await recomputeAccounts(app.db, auth.tenantId, [params.contactId]);
      await generateCadence(app.db, auth.tenantId, [params.contactId]);
      return { ok: true };
    },
  }),

  defineRoute({
    method: 'POST', url: '/cs/accounts/:contactId/ipc', summary: 'Avaliação do Score IPC (critérios qualitativos; os objetivos são calculados)', tag: 'Sucesso do Cliente', module: 'clientes', params: ContactParams,
    body: z.object({ levels: z.object(Object.fromEntries(IPC_CRITERIA.map((k) => [k, z.enum(['baixo', 'medio', 'alto']).nullable().optional()])) as Record<(typeof IPC_CRITERIA)[number], z.ZodOptional<z.ZodNullable<z.ZodEnum<['baixo', 'medio', 'alto']>>>>), justification: z.string().trim().min(10, 'Justifique a avaliação').max(2000), evidence: z.string().trim().max(2000).nullable().default(null) }),
    handler: async ({ app, auth, params, body }) => {
      const x = await account(app.db, auth, params.contactId);
      requireEdit(x);
      const { config: cfg, version } = await csConfigOf(app.db, auth.tenantId);
      const sn = await snapshotOf(app.db, auth.tenantId, params.contactId, true);
      if (sn?.ipc.inherited) throw unprocessable(`Esta conta assume o IPC de ${sn.ipc.inherited.via === 'estrutura' && sn.ipc.inherited.structureName ? `${sn.ipc.inherited.structureName} (estrutura)` : sn.ipc.inherited.fromName}. Avalie o IPC na conta principal (${sn.ipc.inherited.rootName}), ou desfaça a relação para individualizar.`);
      const levels = Object.fromEntries(Object.entries(body.levels).filter(([, v]) => v)) as Record<string, string>;
      // critérios objetivos com dado confiável não são sobrescritos pela avaliação manual
      for (const k of sn?.ipc.auto ?? []) delete levels[k];
      const merged = { ...levels, ...Object.fromEntries((sn?.ipc.auto ?? []).map((k) => [k, (sn!.ipc.levels as Record<string, string>)[k]])) };
      const { ipcScore } = await import('@isp/domain');
      const sc = ipcScore(merged as never, cfg);
      await app.db.insert(s.csAssessments).values({ tenantId: auth.tenantId, contactId: params.contactId, kind: 'ipc', data: levels, score: sc.total, level: sc.complete ? 'completa' : 'incompleta', justification: body.justification, evidence: body.evidence, ruleVersion: version, actorId: auth.userId });
      await recomputeAccounts(app.db, auth.tenantId, [params.contactId]);
      await completeIpcReview(app.db, auth.tenantId, params.contactId, auth.userId, sc.total);
      return { total: sc.total, pending: sc.pending };
    },
  }),

  defineRoute({
    method: 'POST', url: '/cs/accounts/:contactId/surveys', summary: 'Registra resposta de pesquisa (NPS, CSAT, experiência…)', tag: 'Sucesso do Cliente', module: 'clientes', params: ContactParams,
    body: z.object({ kind: z.string().trim().min(2).max(40), score: z.number().int().min(0).max(10), scale: z.number().int().refine((v) => [5, 10].includes(v), 'Escala 5 ou 10'), respondent: z.string().trim().max(200).nullable().default(null), comment: z.string().trim().max(2000).nullable().default(null), respondedAt: z.string().date() }),
    handler: async ({ app, auth, params, body, reply }) => {
      const x = await account(app.db, auth, params.contactId);
      requireEdit(x);
      const kind=body.kind.toLowerCase();
      if (body.scale === 5 && (body.score < 1 || body.score > 5)) throw unprocessable('Na escala de 5, a nota vai de 1 a 5.');
      if ((kind==='nps' && body.scale!==10)||(kind==='csat' && body.scale!==5)) throw unprocessable('A escala precisa corresponder ao indicador.');
      if(body.respondedAt>todayIso()) throw unprocessable('A data da resposta não pode estar no futuro.');
      await app.db.transaction(async tx=>{
        const followupActivityId=isNegativeRating(kind,body.score)?await createSatisfactionFollowup(tx,auth.tenantId,params.contactId,auth.userId,'Pesquisa registrada manualmente com insatisfação. Registre a tratativa na conta.'):null;
        await tx.insert(s.csSurveys).values({tenantId:auth.tenantId,contactId:params.contactId,...body,kind,followupActivityId,actorId:auth.userId});
      });
      // A pesquisa é da conta; não encerra automaticamente jornadas de contratos distintos.
      await recomputeAccounts(app.db, auth.tenantId, [params.contactId]);
      reply.code(201);
      return { ok: true };
    },
  }),

  defineRoute({
    method: 'POST', url: '/cs/accounts/:contactId/followups', summary: 'Registra acompanhamento realizado (conclui o previsto ou entra como ação adicional)', tag: 'Sucesso do Cliente', module: 'clientes', params: ContactParams,
    body: z.object({ activityId: z.string().uuid().nullable().default(null), kind: z.enum(CS_ACTIVITY_KINDS), doneAt: z.string().datetime({ offset: true }).optional(), result: z.string().trim().min(5, 'Descreva o resultado do acompanhamento').max(2000), nextAction: z.string().trim().max(300).nullable().default(null), nextAt: z.string().date().nullable().default(null) }),
    handler: async ({ app, auth, params, body, reply }) => {
      const x = await account(app.db, auth, params.contactId);
      requireEdit(x);
      const at = body.doneAt ? new Date(body.doneAt) : new Date();
      if (at.getTime() > Date.now() + 3600_000) throw unprocessable('A data de realização não pode estar no futuro.');
      let id = body.activityId;
      if (id) {
        const [a] = await app.db.select().from(s.activities).where(and(eq(s.activities.id, id), eq(s.activities.tenantId, auth.tenantId), eq(s.activities.contactId, params.contactId))).limit(1);
        if (!a) throw notFound('Acompanhamento não encontrado.');
        if (a.completedAt && a.csResult) throw unprocessable('Este acompanhamento já foi registrado.');
        await app.db.update(s.activities).set({ completedAt: at, completedBy: auth.userId, csResult: body.result, csKind: a.csKind ?? body.kind, updatedAt: new Date(), rowVersion: sql`${s.activities.rowVersion} + 1` }).where(eq(s.activities.id, id));
        await app.db.insert(s.activityEvents).values({ tenantId: auth.tenantId, activityId: id, type: 'completed', actorId: auth.userId, payload: { csResult: true } });
        const doneMs = await app.db.update(s.csMilestones).set({ doneAt: at, doneBy: auth.userId }).where(and(eq(s.csMilestones.activityId, id), isNull(s.csMilestones.doneAt))).returning({ id: s.csMilestones.id, journeyId: s.csMilestones.journeyId });
        for (const dm of doneMs) await logMilestone(app.db, auth.tenantId, dm.journeyId, dm.id, [{ type: 'concluido', from: null, to: at, via: 'acompanhamento' }], auth.userId);
      } else {
        const type = body.kind === 'visita' ? 'visita' : body.kind === 'reuniao' || body.kind === 'revisao' ? 'reuniao' : body.kind === 'contato' ? 'ligacao' : 'tarefa';
        const [a] = await app.db.insert(s.activities).values({ tenantId: auth.tenantId, type, title: `Acompanhamento registrado · ${x.contact.name}`.slice(0, 200), notes: body.result, dueAt: at, priority: 'media', ownerId: auth.userId, contactId: params.contactId, csKind: body.kind, csResult: body.result, completedAt: at, completedBy: auth.userId, createdBy: auth.userId }).returning({ id: s.activities.id });
        id = a!.id;
        await app.db.insert(s.activityEvents).values({ tenantId: auth.tenantId, activityId: id, type: 'created', actorId: auth.userId, payload: { csAdicional: true } });
      }
      if (body.nextAction && body.nextAt) await app.db.insert(s.activities).values({ tenantId: auth.tenantId, type: 'tarefa', title: body.nextAction.slice(0, 200), dueAt: new Date(`${body.nextAt}T12:00:00Z`), priority: 'media', ownerId: auth.userId, contactId: params.contactId, createdBy: auth.userId });
      await recomputeAccounts(app.db, auth.tenantId, [params.contactId]);
      await generateCadence(app.db, auth.tenantId, [params.contactId]);
      reply.code(201);
      return { id };
    },
  }),

  // ------------------------------------------------------------------ planos de ação e ocorrências
  defineRoute({
    method: 'POST', url: '/cs/accounts/:contactId/plans', summary: 'Abre plano de ação ou registra ocorrência (com passos como tarefas)', tag: 'Sucesso do Cliente', module: 'clientes', params: ContactParams,
    body: z.object({ kind: z.enum(['plano', 'ocorrencia']).default('plano'), title: z.string().trim().min(3).max(200), reason: z.string().trim().max(2000).nullable().default(null), severity: z.enum(['baixa', 'media', 'alta']).nullable().default(null), ownerId: z.string().uuid().nullable().default(null), dueAt: z.string().date().nullable().default(null), alertKey: z.string().max(80).nullable().default(null), steps: z.array(z.object({ title: z.string().trim().min(3).max(200), dueAt: z.string().date() })).max(20).default([]) }),
    handler: async ({ app, auth, params, body, reply }) => {
      const x = await account(app.db, auth, params.contactId);
      requireEdit(x);
      const ownerId = body.ownerId ?? x.acc?.csmId ?? auth.userId;
      const [p] = await app.db.insert(s.csActionPlans).values({ tenantId: auth.tenantId, contactId: params.contactId, kind: body.kind, title: body.title, reason: body.reason, severity: body.severity, ownerId, dueAt: body.dueAt, alertKey: body.alertKey, createdBy: auth.userId }).returning();
      for (const st of body.steps) await app.db.insert(s.activities).values({ tenantId: auth.tenantId, type: 'tarefa', title: st.title, dueAt: new Date(`${st.dueAt}T12:00:00Z`), priority: body.severity === 'alta' ? 'alta' : 'media', ownerId, contactId: params.contactId, csPlanId: p!.id, createdBy: auth.userId });
      await recomputeAccounts(app.db, auth.tenantId, [params.contactId]);
      reply.code(201);
      return p;
    },
  }),
  defineRoute({
    method: 'PATCH', url: '/cs/plans/:id', summary: 'Conclui ou cancela plano de ação / ocorrência', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams,
    body: z.object({ status: z.enum(['concluido', 'cancelado']), note: z.string().trim().min(5, 'Descreva o desfecho').max(1000) }),
    handler: async ({ app, auth, params, body }) => {
      const [p] = await app.db.select().from(s.csActionPlans).where(and(eq(s.csActionPlans.id, params.id), eq(s.csActionPlans.tenantId, auth.tenantId))).limit(1);
      if (!p) throw notFound('Plano não encontrado.');
      requireEdit(await account(app.db, auth, p.contactId));
      if (p.status !== 'aberto') throw unprocessable('Plano já encerrado.');
      await app.db.update(s.csActionPlans).set({ status: body.status, closedAt: new Date(), closedNote: body.note }).where(eq(s.csActionPlans.id, p.id));
      await recomputeAccounts(app.db, auth.tenantId, [p.contactId]);
      return { ok: true };
    },
  }),

  // ------------------------------------------------------------------ visitas
  defineRoute({
    method: 'POST', url: '/cs/accounts/:contactId/visits', summary: 'Agenda visita (vira compromisso na agenda do CSM)', tag: 'Sucesso do Cliente', module: 'clientes', params: ContactParams,
    body: z.object({ type: z.string().trim().min(2).max(60), modality: z.enum(['presencial', 'remota']).default('presencial'), objective: z.string().trim().min(5).max(1000), plannedAt: z.string().datetime({ offset: true }), participants: z.string().trim().max(1000).nullable().default(null), contractIds: z.array(z.string().uuid()).max(20).default([]), csmId: z.string().uuid().nullable().default(null) }),
    handler: async ({ app, auth, params, body, reply }) => {
      const x = await account(app.db, auth, params.contactId);
      requireEdit(x);
      if (body.contractIds.length) { const ok = await app.db.select({ id: s.contracts.id }).from(s.contracts).where(and(inArray(s.contracts.id, body.contractIds), eq(s.contracts.contactId, params.contactId))); if (ok.length !== body.contractIds.length) throw unprocessable('Contrato de outra conta.'); }
      const csmId = body.csmId ?? x.acc?.csmId ?? auth.userId;
      // usa a visita prevista pela cadência, se houver uma aberta perto da data (não duplica o compromisso)
      const day = body.plannedAt.slice(0, 10);
      const [planned] = await app.db.select({ id: s.activities.id }).from(s.activities).where(and(eq(s.activities.tenantId, auth.tenantId), eq(s.activities.contactId, params.contactId), eq(s.activities.csKind, 'visita'), isNull(s.activities.completedAt), isNull(s.activities.deletedAt), sql`not exists (select 1 from cs_visits v where v.activity_id = ${s.activities.id})`, sql`${s.activities.csPlannedAt} between ${addDays(day, -45)} and ${addDays(day, 45)}`)).orderBy(asc(s.activities.csPlannedAt)).limit(1);
      let activityId = planned?.id ?? null;
      if (activityId) await app.db.update(s.activities).set({ dueAt: new Date(body.plannedAt), ownerId: csmId, updatedAt: new Date() }).where(eq(s.activities.id, activityId));
      else activityId = (await app.db.insert(s.activities).values({ tenantId: auth.tenantId, type: 'visita', title: `Visita (${body.type}) · ${x.contact.name}`.slice(0, 200), notes: body.objective, dueAt: new Date(body.plannedAt), priority: 'media', ownerId: csmId, contactId: params.contactId, csKind: 'visita', createdBy: auth.userId }).returning({ id: s.activities.id }))[0]!.id;
      const [v] = await app.db.insert(s.csVisits).values({ tenantId: auth.tenantId, contactId: params.contactId, contractIds: body.contractIds, csmId, type: body.type, modality: body.modality, participants: body.participants, objective: body.objective, plannedAt: new Date(body.plannedAt), activityId, createdBy: auth.userId }).returning();
      reply.code(201);
      return v;
    },
  }),
  defineRoute({
    method: 'PATCH', url: '/cs/visits/:id', summary: 'Registra a visita realizada (resumo, demandas, riscos, oportunidades, próximos passos) ou cancela', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams,
    body: z.object({ status: z.enum(['realizada', 'cancelada']), doneAt: z.string().datetime({ offset: true }).optional(), summary: z.string().trim().max(4000).nullable().default(null), demands: z.string().trim().max(2000).nullable().default(null), risks: z.string().trim().max(2000).nullable().default(null), opportunities: z.string().trim().max(2000).nullable().default(null), nextSteps: z.array(z.object({ title: z.string().trim().min(3).max(200), dueAt: z.string().date() })).max(20).default([]), participants: z.string().trim().max(1000).nullable().optional(), createOpportunity: z.boolean().default(false) }),
    handler: async ({ app, auth, params, body, req }) => {
      const [v] = await app.db.select().from(s.csVisits).where(and(eq(s.csVisits.id, params.id), eq(s.csVisits.tenantId, auth.tenantId))).limit(1);
      if (!v) throw notFound('Visita não encontrada.');
      const x = await account(app.db, auth, v.contactId);
      requireEdit(x);
      if (v.status !== 'agendada') throw unprocessable('Visita já registrada.');
      if (body.status === 'realizada' && (body.summary ?? '').length < 20) throw unprocessable('Descreva o resumo da visita (mín. 20 caracteres): sem registro, a visita não conta como realizada.', [{ path: 'summary', message: 'Obrigatório' }]);
      const at = body.doneAt ? new Date(body.doneAt) : new Date();
      if (body.status === 'realizada' && at.getTime() > Date.now() + 3600_000) throw unprocessable('A visita não pode ser registrada como realizada no futuro.');
      await app.db.update(s.csVisits).set({ status: body.status, doneAt: body.status === 'realizada' ? at : null, summary: body.summary, demands: body.demands, risks: body.risks, opportunities: body.opportunities, nextSteps: body.nextSteps.map((n) => `${n.title} (${n.dueAt})`).join('\n') || null, ...(body.participants !== undefined ? { participants: body.participants } : {}), updatedAt: new Date() }).where(eq(s.csVisits.id, v.id));
      if (v.activityId) {
        if (body.status === 'realizada') await app.db.update(s.activities).set({ completedAt: at, completedBy: auth.userId, csResult: body.summary, updatedAt: new Date() }).where(eq(s.activities.id, v.activityId));
        else await app.db.update(s.activities).set({ deletedAt: new Date(), updatedAt: new Date() }).where(and(eq(s.activities.id, v.activityId), isNull(s.activities.csCadenceKey)));
      }
      for (const n of body.nextSteps) await app.db.insert(s.activities).values({ tenantId: auth.tenantId, type: 'tarefa', title: n.title, dueAt: new Date(`${n.dueAt}T12:00:00Z`), priority: 'media', ownerId: v.csmId, contactId: v.contactId, createdBy: auth.userId });
      let opportunityId: string | null = null;
      if (body.status === 'realizada' && body.createOpportunity && body.opportunities) {
        const { createOpportunity } = await import('../services/opportunities');
        const o = await createOpportunity(app.db, auth, req, { contactId: v.contactId, reasons: [], channel: 'Sucesso do Cliente', title: `Expansão: ${body.opportunities.slice(0, 120)}`, notes: `Identificada em visita de ${at.toISOString().slice(0, 10)}.\n${body.opportunities}` } as never, { trustedContact: true });
        opportunityId = o.id;
      }
      await recomputeAccounts(app.db, auth.tenantId, [v.contactId]);
      await generateCadence(app.db, auth.tenantId, [v.contactId]);
      return { ok: true, opportunityId };
    },
  }),
  defineRoute({
    method: 'POST', url: '/cs/visits/:id/files', summary: 'Anexa arquivo à visita (até 3 MB)', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams, bodyLimit: 4_500_000,
    body: z.object({ name: z.string().trim().min(1).max(200), mime: z.string().max(120), data: z.string().min(4).max(4_400_000) }),
    handler: async ({ app, auth, params, body, reply }) => {
      const [v] = await app.db.select().from(s.csVisits).where(and(eq(s.csVisits.id, params.id), eq(s.csVisits.tenantId, auth.tenantId))).limit(1);
      if (!v) throw notFound('Visita não encontrada.');
      requireEdit(await account(app.db, auth, v.contactId));
      const data = Buffer.from(body.data, 'base64');
      if (data.length > 3_300_000) throw unprocessable('Arquivo maior que 3 MB.');
      const [f] = await app.db.insert(s.csFiles).values({ tenantId: auth.tenantId, contactId: v.contactId, visitId: v.id, name: body.name, mime: body.mime, sizeBytes: data.length, data, uploadedBy: auth.userId }).returning({ id: s.csFiles.id, name: s.csFiles.name });
      reply.code(201);
      return f;
    },
  }),
  defineRoute({
    method: 'GET', url: '/cs/visits/:id/files', summary: 'Arquivos da visita', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const [v] = await app.db.select().from(s.csVisits).where(and(eq(s.csVisits.id, params.id), eq(s.csVisits.tenantId, auth.tenantId))).limit(1);
      if (!v) throw notFound('Visita não encontrada.');
      await account(app.db, auth, v.contactId);
      return { items: await app.db.select({ id: s.csFiles.id, name: s.csFiles.name, sizeBytes: s.csFiles.sizeBytes, createdAt: s.csFiles.createdAt }).from(s.csFiles).where(eq(s.csFiles.visitId, v.id)) };
    },
  }),
  defineRoute({
    method: 'GET', url: '/cs/files/:id', summary: 'Baixa arquivo de visita', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params, reply }) => {
      const [f] = await app.db.select().from(s.csFiles).where(and(eq(s.csFiles.id, params.id), eq(s.csFiles.tenantId, auth.tenantId))).limit(1);
      if (!f) throw notFound('Arquivo não encontrado.');
      await account(app.db, auth, f.contactId);
      reply.header('content-type', f.mime).header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`).header('x-content-type-options', 'nosniff');
      return reply.send(f.data);
    },
  }),

  // ------------------------------------------------------------------ jornadas e kickoff
  defineRoute({
    method: 'GET', url: '/cs/journeys', summary: 'Jornadas (por conta, contrato ou todas da carteira)', tag: 'Sucesso do Cliente', module: 'clientes',
    query: z.object({ contactId: z.string().uuid().optional(), contractId: z.string().uuid().optional(), status: z.enum(['ativa', 'concluida', 'cancelada']).optional() }),
    handler: async ({ app, auth, query }) => {
      if (query.contactId) await account(app.db, auth, query.contactId);
      const rows = await app.db.select({ j: s.csJourneys, client: s.contacts.name, csm: s.users.name, ownerId: s.contacts.ownerId }).from(s.csJourneys).innerJoin(s.contacts, eq(s.contacts.id, s.csJourneys.contactId)).leftJoin(s.users, eq(s.users.id, s.csJourneys.csmId))
        .where(and(eq(s.csJourneys.tenantId, auth.tenantId), query.contactId ? eq(s.csJourneys.contactId, query.contactId) : undefined, query.contractId ? eq(s.csJourneys.contractId, query.contractId) : undefined, query.status ? eq(s.csJourneys.status, query.status) : undefined)).orderBy(desc(s.csJourneys.createdAt)).limit(300);
      const visible = rows.filter((r) => manager(auth) || query.contactId || query.contractId || r.j.csmId === auth.userId || r.ownerId === auth.userId);
      const ms = visible.length ? await app.db.select({ journeyId: s.csMilestones.journeyId, plannedAt: s.csMilestones.plannedAt, doneAt: s.csMilestones.doneAt, title: s.csMilestones.title, phase: s.csMilestones.phase }).from(s.csMilestones).where(inArray(s.csMilestones.journeyId, visible.map((r) => r.j.id))).orderBy(asc(s.csMilestones.position)) : [];
      const today = todayIso();
      return { items: visible.map(({ j, client, csm }) => { const m = ms.filter((x) => x.journeyId === j.id); const done = m.filter((x) => x.doneAt).length; const next = m.find((x) => !x.doneAt); return { ...j, shareTokenHash: undefined, client, csmName: csm, progress: m.length ? done / m.length : 0, total: m.length, done, late: m.filter((x) => !x.doneAt && x.plannedAt && x.plannedAt < today).length, next: next ? { title: next.title, plannedAt: next.plannedAt, phase: next.phase } : null }; }) };
    },
  }),
  defineRoute({
    method: 'POST', url: '/cs/journeys', summary: 'Inicia a jornada manualmente para um contrato (idempotente)', tag: 'Sucesso do Cliente', module: 'clientes',
    body: z.object({ contractId: z.string().uuid() }),
    handler: async ({ app, auth, body, reply }) => {
      const [c] = await app.db.select().from(s.contracts).where(and(eq(s.contracts.id, body.contractId), eq(s.contracts.tenantId, auth.tenantId))).limit(1);
      if (!c) throw notFound('Contrato não encontrado.');
      requireEdit(await account(app.db, auth, c.contactId));
      const r = await startJourney(app.db, app.config, auth.tenantId, auth.userId, { contactId: c.contactId, contractId: c.id, opportunityId: c.opportunityId });
      await recomputeAccounts(app.db, auth.tenantId, [c.contactId]);
      reply.code(r.created ? 201 : 200);
      return r;
    },
  }),
  defineRoute({
    method: 'GET', url: '/cs/journeys/:id', summary: 'Jornada com marcos, apresentação vigente e versões', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const [j] = await app.db.select().from(s.csJourneys).where(and(eq(s.csJourneys.id, params.id), eq(s.csJourneys.tenantId, auth.tenantId))).limit(1);
      if (!j) throw notFound('Jornada não encontrada.');
      const x = await account(app.db, auth, j.contactId);
      const ms = await app.db.select({ m: s.csMilestones, owner: s.users.name, act: s.activities.completedAt }).from(s.csMilestones).leftJoin(s.users, eq(s.users.id, s.csMilestones.ownerId)).leftJoin(s.activities, eq(s.activities.id, s.csMilestones.activityId)).where(eq(s.csMilestones.journeyId, j.id)).orderBy(asc(s.csMilestones.position));
      const versions = await app.db.select({ id: s.csPresentations.id, version: s.csPresentations.version, note: s.csPresentations.note, createdAt: s.csPresentations.createdAt, by: s.users.name }).from(s.csPresentations).leftJoin(s.users, eq(s.users.id, s.csPresentations.createdBy)).where(eq(s.csPresentations.journeyId, j.id)).orderBy(desc(s.csPresentations.version));
      const [cur] = await app.db.select().from(s.csPresentations).where(eq(s.csPresentations.journeyId, j.id)).orderBy(desc(s.csPresentations.version)).limit(1);
      const [contract] = j.contractId ? await app.db.select({ id: s.contracts.id, number: s.contractVersions.number, endAt: s.contractVersions.endAt }).from(s.contracts).innerJoin(s.contractVersions, and(eq(s.contractVersions.contractId, s.contracts.id), eq(s.contractVersions.version, s.contracts.currentVersion))).where(eq(s.contracts.id, j.contractId)).limit(1) : [];
      const [csm] = j.csmId ? await app.db.select({ name: s.users.name }).from(s.users).where(eq(s.users.id, j.csmId)).limit(1) : [];
      const users = await app.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(and(eq(s.users.tenantId, auth.tenantId), eq(s.users.active, true))).orderBy(asc(s.users.name));
      return { journey: { ...j, shareTokenHash: undefined, shared: !!j.shareTokenHash && !!j.shareExpiresAt && j.shareExpiresAt > new Date() }, client: x.contact, contract: contract ?? null, csmName: csm?.name ?? null, canEdit: x.canEdit, milestones: ms.map(({ m, owner }) => ({ ...m, ownerName: owner })), presentation: cur ?? null, versions, users, tables: await slideTables(app.db, j) };
    },
  }),
  defineRoute({
    method: 'PATCH', url: '/cs/milestones/:id', summary: 'Conclui, reabre ou reprograma um marco da jornada', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams,
    body: z.object({ done: z.boolean().optional(), plannedAt: z.string().date().nullable().optional(), ownerId: z.string().uuid().nullable().optional(), notes: z.string().trim().max(2000).nullable().optional() }),
    handler: async ({ app, auth, params, body }) => {
      const [m] = await app.db.select({ m: s.csMilestones, contactId: s.csJourneys.contactId }).from(s.csMilestones).innerJoin(s.csJourneys, eq(s.csJourneys.id, s.csMilestones.journeyId)).where(and(eq(s.csMilestones.id, params.id), eq(s.csMilestones.tenantId, auth.tenantId))).limit(1);
      if (!m) throw notFound('Marco não encontrado.');
      requireEdit(await account(app.db, auth, m.contactId));
      const doneAt = body.done === undefined ? undefined : body.done ? new Date() : null;
      await logMilestone(app.db, auth.tenantId, m.m.journeyId, m.m.id, milestoneChanges(m.m, { doneAt, plannedAt: body.plannedAt, ownerId: body.ownerId, notes: body.notes }), auth.userId);
      await app.db.update(s.csMilestones).set({ ...(doneAt !== undefined ? { doneAt, doneBy: doneAt ? auth.userId : null } : {}), ...(body.plannedAt !== undefined ? { plannedAt: body.plannedAt } : {}), ...(body.ownerId !== undefined ? { ownerId: body.ownerId } : {}), ...(body.notes !== undefined ? { notes: body.notes } : {}) }).where(eq(s.csMilestones.id, m.m.id));
      if (body.done && m.m.activityId) await app.db.update(s.activities).set({ completedAt: new Date(), completedBy: auth.userId, csResult: body.notes ?? m.m.notes ?? `Marco concluído: ${m.m.title}`, updatedAt: new Date() }).where(and(eq(s.activities.id, m.m.activityId), isNull(s.activities.completedAt)));
      if (body.plannedAt && m.m.activityId) await app.db.update(s.activities).set({ dueAt: new Date(`${body.plannedAt}T12:00:00Z`), updatedAt: new Date() }).where(and(eq(s.activities.id, m.m.activityId), isNull(s.activities.completedAt)));
      const [left] = await app.db.select({ n: sql<number>`count(*)::int` }).from(s.csMilestones).where(and(eq(s.csMilestones.journeyId, m.m.journeyId), isNull(s.csMilestones.doneAt)));
      await app.db.update(s.csJourneys).set({ status: left?.n ? 'ativa' : 'concluida', updatedAt: new Date() }).where(and(eq(s.csJourneys.id, m.m.journeyId), sql`status <> 'cancelada'`));
      await openMilestoneTasks(app.db, auth.tenantId, m.m.journeyId);
      await recomputeAccounts(app.db, auth.tenantId, [m.contactId]);
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/cs/journeys/:id/presentation', summary: 'Salva nova versão da apresentação (não altera os dados oficiais do contrato)', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams, bodyLimit: 2_000_000,
    body: z.object({
      slides: z.array(z.object({
        id: z.string().max(60), key: z.string().max(60), title: z.string().max(200), layout: z.enum(['capa', 'texto', 'duas_colunas', 'tabela', 'encerramento']), body: z.string().max(8000),
        table: z.array(z.array(z.string().max(500)).max(12)).max(300).optional(), hidden: z.boolean(), pending: z.array(z.string().max(200)).max(40),
        /** área das informações no slide, em % (x, y, largura, altura) */
        frame: z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), w: z.number().min(5).max(100), h: z.number().min(5).max(100) }).nullable().optional(),
        /** tabela pelas variáveis do CRM (produtos do contrato, marcos da jornada) em vez da tabela manual */
        source: z.enum(SLIDE_TABLE_SOURCES).nullable().optional(),
      })).min(1).max(60),
      branding: z.object({ clientLogo: z.string().max(600_000).regex(/^data:image\/(png|jpeg|webp|svg\+xml);base64,/, 'Envie PNG, JPG, WebP ou SVG').nullable().optional() }).optional(),
      note: z.string().trim().max(300).default(''), regenerate: z.boolean().default(false),
    }),
    handler: async ({ app, auth, params, body, reply }) => {
      const [j] = await app.db.select().from(s.csJourneys).where(and(eq(s.csJourneys.id, params.id), eq(s.csJourneys.tenantId, auth.tenantId))).limit(1);
      if (!j) throw notFound('Jornada não encontrada.');
      requireEdit(await account(app.db, auth, j.contactId));
      if (body.regenerate) { await regenerateKickoff(app.db, auth.tenantId, j.id, auth.userId, body.note || 'Regerada com os dados atuais do CRM'); reply.code(201); return { ok: true }; }
      const [last] = await app.db.select({ v: s.csPresentations.version }).from(s.csPresentations).where(eq(s.csPresentations.journeyId, j.id)).orderBy(desc(s.csPresentations.version)).limit(1);
      const [prev] = await app.db.select({ branding: s.csPresentations.branding }).from(s.csPresentations).where(eq(s.csPresentations.journeyId, j.id)).orderBy(desc(s.csPresentations.version)).limit(1);
      const branding = body.branding ?? prev?.branding ?? {};
      await app.db.insert(s.csPresentations).values({ tenantId: auth.tenantId, journeyId: j.id, version: (last?.v ?? 0) + 1, slides: body.slides as unknown as Record<string, unknown>[], branding, note: body.note || null, createdBy: auth.userId });
      reply.code(201);
      return { version: (last?.v ?? 0) + 1 };
    },
  }),
  defineRoute({
    method: 'GET', url: '/cs/presentations/:id', summary: 'Versão específica da apresentação', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const [p] = await app.db.select({ p: s.csPresentations, contactId: s.csJourneys.contactId }).from(s.csPresentations).innerJoin(s.csJourneys, eq(s.csJourneys.id, s.csPresentations.journeyId)).where(and(eq(s.csPresentations.id, params.id), eq(s.csPresentations.tenantId, auth.tenantId))).limit(1);
      if (!p) throw notFound('Versão não encontrada.');
      await account(app.db, auth, p.contactId);
      return p.p;
    },
  }),
  defineRoute({
    method: 'POST', url: '/cs/journeys/:id/share', summary: 'Gera (ou revoga) link autorizado de 30 dias para o cliente ver a apresentação', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams,
    body: z.object({ revoke: z.boolean().default(false) }),
    handler: async ({ app, auth, params, body }) => {
      const [j] = await app.db.select().from(s.csJourneys).where(and(eq(s.csJourneys.id, params.id), eq(s.csJourneys.tenantId, auth.tenantId))).limit(1);
      if (!j) throw notFound('Jornada não encontrada.');
      requireEdit(await account(app.db, auth, j.contactId));
      if (body.revoke) { await app.db.update(s.csJourneys).set({ shareTokenHash: null, shareExpiresAt: null }).where(eq(s.csJourneys.id, j.id)); return { url: null }; }
      const t = newShareToken();
      const exp = new Date(Date.now() + 30 * 86_400_000);
      await app.db.update(s.csJourneys).set({ shareTokenHash: t.hash, shareExpiresAt: exp }).where(eq(s.csJourneys.id, j.id));
      return { url: customerLink(app.config, `/k/${t.token}`), expiresAt: exp.toISOString() };
    },
  }),
  defineRoute({
    method: 'POST', url: '/cs/journeys/:id/kickoff', summary: 'Registra a reunião de kickoff (conclui o marco)', tag: 'Sucesso do Cliente', module: 'clientes', params: IdParams,
    body: z.object({ at: z.string().datetime({ offset: true }), participants: z.string().trim().min(3).max(1000), notes: z.string().trim().min(10, 'Registre o que foi combinado').max(4000) }),
    handler: async ({ app, auth, params, body }) => {
      const [j] = await app.db.select().from(s.csJourneys).where(and(eq(s.csJourneys.id, params.id), eq(s.csJourneys.tenantId, auth.tenantId))).limit(1);
      if (!j) throw notFound('Jornada não encontrada.');
      requireEdit(await account(app.db, auth, j.contactId));
      const at = new Date(body.at);
      if (at.getTime() > Date.now() + 3600_000) throw unprocessable('O kickoff só é registrado depois de acontecer.');
      const notes = `Participantes: ${body.participants}\n${body.notes}`;
      await app.db.update(s.csJourneys).set({ kickoffAt: at, kickoffNotes: notes, updatedAt: new Date() }).where(eq(s.csJourneys.id, j.id));
      const [m] = await app.db.select().from(s.csMilestones).where(and(eq(s.csMilestones.journeyId, j.id), eq(s.csMilestones.key, 'kickoff'))).limit(1);
      if (m && !m.doneAt) {
        await app.db.update(s.csMilestones).set({ doneAt: at, doneBy: auth.userId, notes }).where(eq(s.csMilestones.id, m.id));
        await logMilestone(app.db, auth.tenantId, j.id, m.id, [{ type: 'concluido', from: null, to: at, via: 'kickoff' }], auth.userId);
        if (m.activityId) await app.db.update(s.activities).set({ completedAt: at, completedBy: auth.userId, csResult: notes, updatedAt: new Date() }).where(and(eq(s.activities.id, m.activityId), isNull(s.activities.completedAt)));
        else await app.db.insert(s.activities).values({ tenantId: auth.tenantId, type: 'reuniao', title: 'Reunião de kickoff', dueAt: at, priority: 'media', ownerId: auth.userId, contactId: j.contactId, contractId: j.contractId, csKind: 'reuniao', csResult: notes, completedAt: at, completedBy: auth.userId, createdBy: auth.userId });
      }
      if (j.opportunityId) await app.db.insert(s.opportunityEvents).values({ tenantId: auth.tenantId, opportunityId: j.opportunityId, type: 'cs_kickoff', actorId: auth.userId, payload: { journeyId: j.id } });
      await recomputeAccounts(app.db, auth.tenantId, [j.contactId]);
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'GET', url: '/cs/slide-templates', summary: 'Modelos de apresentação salvos', tag: 'Sucesso do Cliente', module: 'clientes',
    handler: async ({ app, auth }) => ({ items: await app.db.select({ id: s.csSlideTemplates.id, name: s.csSlideTemplates.name, slides: s.csSlideTemplates.slides, createdAt: s.csSlideTemplates.createdAt }).from(s.csSlideTemplates).where(eq(s.csSlideTemplates.tenantId, auth.tenantId)).orderBy(asc(s.csSlideTemplates.name)) }),
  }),
  defineRoute({
    method: 'POST', url: '/cs/slide-templates', summary: 'Salva a apresentação como modelo reutilizável (sem os dados do cliente)', tag: 'Sucesso do Cliente', module: 'clientes', bodyLimit: 2_000_000,
    body: z.object({ name: z.string().trim().min(2).max(80), slides: z.array(z.record(z.string(), z.unknown())).min(1).max(60) }),
    handler: async ({ app, auth, body, reply }) => {
      if (!(manager(auth) || auth.sectors.includes('sucesso_cliente'))) throw forbidden('Modelos são do time de Sucesso do Cliente ou da gestão.');
      const [t] = await app.db.insert(s.csSlideTemplates).values({ tenantId: auth.tenantId, name: body.name, slides: body.slides, createdBy: auth.userId }).returning({ id: s.csSlideTemplates.id });
      reply.code(201);
      return t;
    },
  }),

  // ------------------------------------------------------------------ link autorizado (público)
  defineRoute({
    method: 'GET', url: '/public/kickoff/:token', summary: 'Apresentação de kickoff compartilhada por link (somente leitura, expira)', tag: 'Sucesso do Cliente', public: true,
    params: z.object({ token: z.string().min(20).max(100) }),
    handler: async ({ app, params }) => {
      const [j] = await app.db.select({ id: s.csJourneys.id, exp: s.csJourneys.shareExpiresAt, client: s.contacts.name }).from(s.csJourneys).innerJoin(s.contacts, eq(s.contacts.id, s.csJourneys.contactId)).where(eq(s.csJourneys.shareTokenHash, hashToken(params.token))).limit(1);
      if (!j || !j.exp || j.exp < new Date()) throw new AppError(404, 'Link expirado ou inválido', 'Peça um novo link ao seu gerente de sucesso.');
      const [p] = await app.db.select({ slides: s.csPresentations.slides, branding: s.csPresentations.branding }).from(s.csPresentations).where(eq(s.csPresentations.journeyId, j.id)).orderBy(desc(s.csPresentations.version)).limit(1);
      const [jj] = await app.db.select().from(s.csJourneys).where(eq(s.csJourneys.id, j.id)).limit(1);
      return { client: j.client, slides: ((p?.slides ?? []) as { hidden?: boolean }[]).filter((x) => !x.hidden).map((x) => ({ ...x, pending: [] })), branding: p?.branding ?? {}, tables: await slideTables(app.db, jj!) };
    },
  }),
];
