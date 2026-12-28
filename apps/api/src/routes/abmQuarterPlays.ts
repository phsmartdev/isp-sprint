/**
 * Marketing → ABM, fase 3: play do trimestre. Um modelo da biblioteca (versão congelada) executado nas contas-alvo
 * de um plano, com dono do resultado, validador, prazo e plano de medição. Ao iniciar, cada conta ganha uma execução
 * com as etapas como tarefas reais. Sugestão só entre as contas do trimestre; nada de oportunidade automática.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  EVIDENCE_SOURCES, KPI_COMPARATORS, KPI_UNITS, QPLAY_STATUSES, atLeast, executionProgress, planSteps, pendingReasons, qplayEditable, qplayTransition, simulatePlay, tierFromScore,
  type MeasurementPlan, type PlayDefinition, type QPlayStatus,
} from '@isp/domain';
import { defineRoute, IdParams, type RouteDef } from '../http/route';
import { conflict, forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { assertAssignableUser, level, ownerScope } from '../services/scope';
import { dueAtOf } from '../services/projects';
import { applyStatus, taskEvent } from '../services/tasks';
import { ensureTemplates, playsWithDefinition } from './abmPlays';
import { abmTierBands } from './abmPlan';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const canEdit = (auth: AuthContext) => atLeast(level(auth, 'clientes'), 'equipe');
const isManager = (auth: AuthContext) => atLeast(level(auth, 'clientes'), 'total');
const todayOf = (auth: AuthContext) => new Intl.DateTimeFormat('en-CA', { timeZone: auth.timezone }).format(new Date());
const contactVisible = (auth: AuthContext) => ownerScope(auth, 'clientes', { tenantId: s.contacts.tenantId, ownerId: s.contacts.ownerId, deletedAt: s.contacts.deletedAt });
const C_ID = sql.raw('"contacts"."id"'), C_TENANT = sql.raw('"contacts"."tenant_id"');
const SCORE = sql<number | null>`coalesce(
  (select case when ca.snapshot->'ipc'->>'total' ~ '^[0-9]+$' then (ca.snapshot->'ipc'->>'total')::int end from cs_accounts ca where ca.tenant_id = ${C_TENANT} and ca.contact_id = ${C_ID} limit 1),
  (select x.score from cs_assessments x where x.tenant_id = ${C_TENANT} and x.contact_id = ${C_ID} and x.kind = 'ipc' and x.level = 'completa' order by x.created_at desc limit 1))`;
const CLASS = sql<string | null>`(select cc.class_key from contact_classifications cc where cc.tenant_id = ${C_TENANT} and cc.contact_id = ${C_ID} order by cc.created_at desc limit 1)`;
const CLUSTER_IDS = sql<string[]>`array(select ac.cluster_id::text from abm_account_clusters ac where ac.contact_id = ${C_ID})`;

const Measurement = z.object({
  objective: z.string().trim().max(500).default(''), kpi: z.string().trim().max(200).default(''), unit: z.enum(KPI_UNITS).default('contas'), source: z.string().trim().max(200).default(''),
  rule: z.string().trim().max(500).default(''), scope: z.enum(['play', 'conta']).default('play'), baseline: z.number().min(0).max(1e12).nullable().default(0), baselineOn: isoDate.nullable().default(null),
  target: z.number().min(0).max(1e12).nullable().default(null), comparator: z.enum(KPI_COMPARATORS).default('gte'), windowEnd: isoDate.nullable().default(null),
  partialRule: z.string().trim().max(500).default(''), evidenceRequired: z.string().trim().max(500).default(''), evidenceSources: z.array(z.enum(EVIDENCE_SOURCES)).max(6).default(['crm']),
});
const Fields = z.object({
  title: z.string().trim().min(3).max(160), market: z.enum(['B2G', 'B2B', 'ambos']).default('ambos'), clusterId: z.string().uuid().nullable().default(null),
  ownerId: z.string().uuid().nullable().default(null), validatorId: z.string().uuid().nullable().default(null), startOn: isoDate.nullable().default(null), deadlineOn: isoDate.nullable().default(null),
  contactIds: z.array(z.string().uuid()).max(300).default([]), measurement: Measurement,
});

const event = (db: DbOrTx, auth: AuthContext, planId: string, qpId: string, type: string, payload: Record<string, unknown> = {}, contactId: string | null = null) =>
  db.insert(s.abmQuarterEvents).values({ tenantId: auth.tenantId, planId, contactId, type: `play:${type}`, payload: { quarterPlayId: qpId, ...payload }, actorId: auth.userId });

async function planOr404(db: DbOrTx, auth: AuthContext, id: string) {
  const [p] = await db.select().from(s.abmQuarterPlans).where(and(eq(s.abmQuarterPlans.id, id), eq(s.abmQuarterPlans.tenantId, auth.tenantId)));
  if (!p) throw notFound('Plano trimestral não encontrado.');
  return p;
}
async function qpOr404(db: DbOrTx, auth: AuthContext, id: string, lock = false) {
  const q = db.select().from(s.abmQuarterPlays).where(and(eq(s.abmQuarterPlays.id, id), eq(s.abmQuarterPlays.tenantId, auth.tenantId)));
  const [r] = lock ? await q.for('update') : await q;
  if (!r) throw notFound('Play do trimestre não encontrada.');
  return r;
}
async function definitionOf(db: DbOrTx, playId: string, version: number) {
  const [v] = await db.select({ d: s.abmPlayVersions.definition }).from(s.abmPlayVersions).where(and(eq(s.abmPlayVersions.playId, playId), eq(s.abmPlayVersions.version, version)));
  return v?.d as PlayDefinition | undefined;
}
/** Contas do plano (ativas) que a pessoa vê; a play só pode usar estas. */
async function planContacts(db: DbOrTx, auth: AuthContext, planId: string, ids?: string[]) {
  return db.select({ contactId: s.contacts.id, name: s.contacts.name, nature: s.contacts.nature, score: SCORE, classKey: CLASS, clusterIds: CLUSTER_IDS })
    .from(s.abmQuarterAccounts).innerJoin(s.contacts, eq(s.contacts.id, s.abmQuarterAccounts.contactId))
    .where(and(eq(s.abmQuarterAccounts.planId, planId), isNull(s.abmQuarterAccounts.removedAt), contactVisible(auth), ids ? inArray(s.contacts.id, ids.length ? ids : ['00000000-0000-0000-0000-000000000000']) : sql`true`))
    .orderBy(asc(s.contacts.name));
}
const marketOf = (nature: string | null) => (nature === 'publica' ? 'B2G' : 'B2B');

/** Andamento por conta e total, lido das tarefas (fonte única). */
async function progressOf(db: DbOrTx, qpIds: string[]) {
  if (!qpIds.length) return new Map<string, { byContact: Map<string, ReturnType<typeof executionProgress>>; total: ReturnType<typeof executionProgress> }>();
  const rows = await db.select({ qp: s.abmQuarterPlayAccounts.quarterPlayId, contactId: s.abmQuarterPlayAccounts.contactId, status: s.activities.status, deletedAt: s.activities.deletedAt })
    .from(s.abmQuarterPlayAccounts).innerJoin(s.abmPlayRunSteps, eq(s.abmPlayRunSteps.runId, s.abmQuarterPlayAccounts.runId)).innerJoin(s.activities, eq(s.activities.id, s.abmPlayRunSteps.activityId))
    .where(inArray(s.abmQuarterPlayAccounts.quarterPlayId, qpIds));
  const st = (r: (typeof rows)[number]) => (r.deletedAt || r.status === 'cancelada' ? 'cancelada' : r.status === 'concluida' ? 'concluida' : 'pendente') as 'pendente' | 'concluida' | 'cancelada';
  const out = new Map<string, { byContact: Map<string, ReturnType<typeof executionProgress>>; total: ReturnType<typeof executionProgress> }>();
  for (const id of qpIds) {
    const mine = rows.filter((r) => r.qp === id);
    const byContact = new Map<string, ReturnType<typeof executionProgress>>();
    for (const c of new Set(mine.map((r) => r.contactId))) byContact.set(c, executionProgress(mine.filter((r) => r.contactId === c).map((r) => ({ status: st(r) }))));
    out.set(id, { byContact, total: executionProgress(mine.map((r) => ({ status: st(r) }))) });
  }
  return out;
}
const stateOf = (q: typeof s.abmQuarterPlays.$inferSelect, accounts: number, steps: number) => ({ status: q.status as QPlayStatus, accounts, ownerId: q.ownerId, validatorId: q.validatorId, startOn: q.startOn, deadlineOn: q.deadlineOn, steps, measurement: q.measurement });

/** Cria a execução por conta (etapas = tarefas reais), como "Aplicar play" na conta. Conta fora do programa ABM entra como selecionada. */
async function startRuns(tx: DbOrTx, auth: AuthContext, q: typeof s.abmQuarterPlays.$inferSelect, def: PlayDefinition, playName: string) {
  const accts = await tx.select().from(s.abmQuarterPlayAccounts).where(and(eq(s.abmQuarterPlayAccounts.quarterPlayId, q.id), isNull(s.abmQuarterPlayAccounts.runId)));
  const busy: string[] = [];
  for (const a of accts) {
    const [c] = await tx.select({ name: s.contacts.name, ownerId: s.contacts.ownerId }).from(s.contacts).where(eq(s.contacts.id, a.contactId));
    let [abm] = await tx.select().from(s.abmAccounts).where(and(eq(s.abmAccounts.tenantId, auth.tenantId), eq(s.abmAccounts.contactId, a.contactId)));
    if (!abm) {
      [abm] = await tx.insert(s.abmAccounts).values({ tenantId: auth.tenantId, contactId: a.contactId, tier: '1_muitos', status: 'selecionada', ownerId: c?.ownerId ?? q.ownerId!, priority: 'media', reason: `Conta-alvo do trimestre, na play "${q.title}".`, createdBy: auth.userId }).returning();
      await tx.insert(s.abmEvents).values({ tenantId: auth.tenantId, abmId: abm!.id, type: 'criada', payload: { origin: 'play_trimestre', quarterPlayId: q.id }, actorId: auth.userId });
    }
    const [run] = await tx.insert(s.abmPlayRuns).values({ tenantId: auth.tenantId, playId: q.playId, playVersion: q.playVersion, abmId: abm!.id, contactId: a.contactId, quarterPlayId: q.id, ownerId: q.ownerId!, startOn: q.startOn!, reason: `Play do trimestre: ${q.title}`, createdBy: auth.userId })
      .onConflictDoNothing().returning({ id: s.abmPlayRuns.id });
    if (!run) { busy.push(c?.name ?? a.contactId); continue; }
    for (const [i, st] of planSteps(def.steps, q.startOn!).entries()) {
      const owner = st.assignee === 'responsavel_conta' ? abm!.ownerId : q.ownerId!;
      const notes = [st.instructions, '', `Play do trimestre: ${q.title} · ${playName} (versão ${q.playVersion}) · ${c?.name ?? ''}`, `KPI: ${q.measurement.kpi}`, `Evidência exigida: ${q.measurement.evidenceRequired}`].filter((x) => x !== null).join('\n');
      const [act] = await tx.insert(s.activities).values({
        tenantId: auth.tenantId, type: st.type, title: st.title, notes, priority: 'media', ownerId: owner, createdBy: auth.userId, contactId: a.contactId,
        dueAt: dueAtOf(auth, st.dueOn) as unknown as Date, status: 'a_fazer', category: 'Play ABM', tags: ['abm', 'play', 'trimestre'], participants: owner === q.ownerId ? [] : [q.ownerId!],
      }).returning({ id: s.activities.id });
      await taskEvent(tx, auth, act!.id, 'created', { delegatedTo: owner !== auth.userId ? owner : null, playRunId: run.id });
      await tx.insert(s.abmPlayRunSteps).values({ tenantId: auth.tenantId, runId: run.id, stepKey: st.key, position: i, activityId: act!.id });
    }
    await tx.update(s.abmQuarterPlayAccounts).set({ runId: run.id }).where(eq(s.abmQuarterPlayAccounts.id, a.id));
    await tx.insert(s.abmEvents).values({ tenantId: auth.tenantId, abmId: abm!.id, type: 'play_iniciado', payload: { runId: run.id, play: playName, quarterPlayId: q.id, steps: def.steps.length }, actorId: auth.userId });
  }
  if (busy.length) throw unprocessable(`Esta play já está em andamento em: ${busy.slice(0, 5).join(', ')}${busy.length > 5 ? '…' : ''}. Conclua ou cancele lá antes, ou tire a conta desta play.`);
}
/** Cancela as tarefas em aberto das execuções da play (motivo no histórico de cada tarefa). */
async function closeRuns(tx: DbOrTx, auth: AuthContext, qpId: string, status: 'cancelado' | 'concluido', reason: string) {
  const runs = await tx.select().from(s.abmPlayRuns).where(and(eq(s.abmPlayRuns.quarterPlayId, qpId), eq(s.abmPlayRuns.status, 'em_andamento')));
  for (const r of runs) {
    if (status === 'cancelado') {
      const open = await tx.select().from(s.activities).innerJoin(s.abmPlayRunSteps, eq(s.abmPlayRunSteps.activityId, s.activities.id))
        .where(and(eq(s.abmPlayRunSteps.runId, r.id), sql`${s.activities.deletedAt} is null`, sql`${s.activities.status} not in ('concluida', 'cancelada')`));
      for (const o of open) await applyStatus(tx, auth, o.activities, 'cancelada', { note: `Play do trimestre cancelada: ${reason}` });
    }
    await tx.update(s.abmPlayRuns).set({ status, outcome: reason, closedAt: new Date(), closedBy: auth.userId, rowVersion: r.rowVersion + 1, updatedAt: new Date() }).where(eq(s.abmPlayRuns.id, r.id));
  }
}

export const abmQuarterPlayRoutes: RouteDef<any, any, any>[] = [
  defineRoute({
    method: 'GET', url: '/abm/plans/:id/plays', summary: 'Plays do trimestre (filtros: situação, mercado, cluster, dono) com andamento da execução', tag: 'Marketing', module: 'clientes', params: IdParams,
    query: z.object({ status: z.enum(QPLAY_STATUSES).optional(), market: z.enum(['B2G', 'B2B', 'ambos']).optional(), clusterId: z.string().uuid().optional(), ownerId: z.string().uuid().optional() }),
    handler: async ({ app, auth, params, query: f }) => {
      const plan = await planOr404(app.db, auth, params.id);
      const w = [eq(s.abmQuarterPlays.planId, plan.id), eq(s.abmQuarterPlays.tenantId, auth.tenantId)];
      if (f.status) w.push(eq(s.abmQuarterPlays.status, f.status));
      if (f.market) w.push(eq(s.abmQuarterPlays.market, f.market));
      if (f.clusterId) w.push(eq(s.abmQuarterPlays.clusterId, f.clusterId));
      if (f.ownerId) w.push(eq(s.abmQuarterPlays.ownerId, f.ownerId));
      const rows = await app.db.select({ q: s.abmQuarterPlays, playName: s.abmPlays.name, ownerName: s.users.name, cluster: s.abmClusters.name, accounts: sql<number>`(select count(*)::int from abm_quarter_play_accounts a where a.quarter_play_id = ${s.abmQuarterPlays.id})` })
        .from(s.abmQuarterPlays).innerJoin(s.abmPlays, eq(s.abmPlays.id, s.abmQuarterPlays.playId)).leftJoin(s.users, eq(s.users.id, s.abmQuarterPlays.ownerId)).leftJoin(s.abmClusters, eq(s.abmClusters.id, s.abmQuarterPlays.clusterId))
        .where(and(...w)).orderBy(desc(s.abmQuarterPlays.createdAt));
      const prog = await progressOf(app.db, rows.map((r) => r.q.id));
      return { items: rows.map((r) => ({ ...r.q, playName: r.playName, ownerName: r.ownerName, clusterName: r.cluster, accounts: r.accounts, progress: prog.get(r.q.id)?.total ?? executionProgress([]) })), you: { edit: canEdit(auth), manage: isManager(auth) } };
    },
  }),
  defineRoute({
    method: 'GET', url: '/abm/plans/:id/plays/candidates', summary: 'Contas-alvo do trimestre para a play, com Tier, classe, cluster e mercado (sugestão; quem decide é a pessoa)', tag: 'Marketing', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const plan = await planOr404(app.db, auth, params.id);
      await ensureTemplates(app.db, auth);
      const bands = plan.bands ? { tier1Above: plan.bands.tier1Above, tier2From: plan.bands.tier2From } : await abmTierBands(app.db, auth.tenantId);
      const rows = await planContacts(app.db, auth, plan.id);
      const plays = (await playsWithDefinition(app.db, auth.tenantId)).filter((p) => p.active && p.definition.audience.target === 'conta').map((p) => ({ id: p.id, name: p.name, category: p.category, objective: p.objective, version: p.currentVersion, steps: p.definition.steps.map((x) => ({ title: x.title, dayOffset: x.dayOffset })), successCriteria: p.definition.successCriteria }));
      return { accounts: rows.map((r) => { const score = r.score == null ? null : Number(r.score); return { ...r, score, market: marketOf(r.nature), tier: tierFromScore(score, bands), pending: pendingReasons({ score, classKey: r.classKey }) }; }), plays, today: todayOf(auth) };
    },
  }),
  defineRoute({
    method: 'POST', url: '/abm/plans/:id/plays', summary: 'Nova play do trimestre em rascunho, a partir de um modelo da biblioteca (versão congelada) e só com contas-alvo do plano', tag: 'Marketing', module: 'clientes', params: IdParams,
    body: Fields.extend({ playId: z.string().uuid() }),
    handler: async ({ app, auth, params, body, reply }) => {
      if (!canEdit(auth)) throw forbidden('Sem permissão para criar plays.');
      const plan = await planOr404(app.db, auth, params.id);
      if (plan.status === 'encerrado') throw unprocessable('O trimestre está encerrado.');
      const [p] = await playsWithDefinition(app.db, auth.tenantId, [body.playId]);
      if (!p || !p.active) throw unprocessable('Modelo não encontrado ou desativado.');
      if (p.definition.audience.target !== 'conta') throw unprocessable('No trimestre, use plays para a conta (as de pessoa ficam na Conta 360).');
      const ids = [...new Set(body.contactIds)];
      if ((await planContacts(app.db, auth, plan.id, ids)).length !== ids.length) throw unprocessable('Só contas-alvo deste trimestre (e da sua carteira) podem entrar na play.');
      for (const u of [body.ownerId, body.validatorId]) if (u) await assertAssignableUser(app.db, auth, 'clientes', u);
      return app.db.transaction(async (tx) => {
        const { contactIds: _c, playId: _p, ...f } = body;
        const [q] = await tx.insert(s.abmQuarterPlays).values({ tenantId: auth.tenantId, planId: plan.id, playId: p.id, playVersion: p.currentVersion, ...f, measurement: f.measurement as MeasurementPlan, createdBy: auth.userId }).returning();
        if (ids.length) await tx.insert(s.abmQuarterPlayAccounts).values(ids.map((contactId) => ({ tenantId: auth.tenantId, quarterPlayId: q!.id, contactId })));
        await event(tx, auth, plan.id, q!.id, 'criada', { title: q!.title, play: p.name, version: p.currentVersion, accounts: ids.length });
        reply.code(201);
        return { id: q!.id };
      });
    },
  }),
  defineRoute({
    method: 'GET', url: '/abm/quarter-plays/:id', summary: 'Play do trimestre: contas com andamento, plano de medição, simulação das tarefas e histórico', tag: 'Marketing', module: 'clientes', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const q = await qpOr404(app.db, auth, params.id);
      const [play] = await app.db.select({ name: s.abmPlays.name }).from(s.abmPlays).where(eq(s.abmPlays.id, q.playId));
      const def = await definitionOf(app.db, q.playId, q.playVersion);
      const accts = await app.db.select({ contactId: s.abmQuarterPlayAccounts.contactId, runId: s.abmQuarterPlayAccounts.runId, name: s.contacts.name, nature: s.contacts.nature, runStatus: s.abmPlayRuns.status })
        .from(s.abmQuarterPlayAccounts).innerJoin(s.contacts, eq(s.contacts.id, s.abmQuarterPlayAccounts.contactId)).leftJoin(s.abmPlayRuns, eq(s.abmPlayRuns.id, s.abmQuarterPlayAccounts.runId))
        .where(and(eq(s.abmQuarterPlayAccounts.quarterPlayId, q.id), contactVisible(auth))).orderBy(asc(s.contacts.name));
      const [{ n: totalAccounts } = { n: 0 }] = await app.db.select({ n: sql<number>`count(*)::int` }).from(s.abmQuarterPlayAccounts).where(eq(s.abmQuarterPlayAccounts.quarterPlayId, q.id));
      const prog = (await progressOf(app.db, [q.id])).get(q.id)!;
      const uids = [q.ownerId, q.validatorId].filter(Boolean) as string[];
      const users = uids.length ? await app.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(inArray(s.users.id, uids)) : [];
      const events = await app.db.select({ id: s.abmQuarterEvents.id, type: s.abmQuarterEvents.type, payload: s.abmQuarterEvents.payload, createdAt: s.abmQuarterEvents.createdAt, actorName: s.users.name })
        .from(s.abmQuarterEvents).leftJoin(s.users, eq(s.users.id, s.abmQuarterEvents.actorId)).where(and(eq(s.abmQuarterEvents.planId, q.planId), sql`${s.abmQuarterEvents.payload}->>'quarterPlayId' = ${q.id}`)).orderBy(desc(s.abmQuarterEvents.createdAt)).limit(50);
      const steps = def?.steps ?? [];
      return {
        play: { ...q, playName: play?.name ?? '', ownerName: users.find((u) => u.id === q.ownerId)?.name ?? null, validatorName: users.find((u) => u.id === q.validatorId)?.name ?? null },
        steps: steps.map((x) => ({ title: x.title, dayOffset: x.dayOffset, type: x.type })), successCriteria: def?.successCriteria ?? '',
        accounts: accts.map((a) => ({ ...a, market: marketOf(a.nature), progress: prog.byContact.get(a.contactId) ?? executionProgress([]) })), hiddenAccounts: totalAccounts - accts.length,
        progress: prog.total, simulation: q.startOn ? simulatePlay(steps, totalAccounts, q.startOn) : null,
        events, you: { edit: canEdit(auth) && qplayEditable(q.status as QPlayStatus), manage: isManager(auth) },
      };
    },
  }),
  defineRoute({
    method: 'PATCH', url: '/abm/quarter-plays/:id', summary: 'Edita a play em rascunho ou revisão (contas, datas, dono, validador e medição)', tag: 'Marketing', module: 'clientes', params: IdParams,
    body: Fields.extend({ rowVersion: z.number().int() }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      if (!canEdit(auth)) throw forbidden('Sem permissão para editar plays.');
      const q = await qpOr404(tx, auth, params.id, true);
      if (q.rowVersion !== body.rowVersion) throw conflict(q.rowVersion);
      if (!qplayEditable(q.status as QPlayStatus)) throw unprocessable('Depois de aprovada, a play só muda voltando para rascunho (com motivo).');
      const ids = [...new Set(body.contactIds)];
      if ((await planContacts(tx, auth, q.planId, ids)).length !== ids.length) throw unprocessable('Só contas-alvo deste trimestre (e da sua carteira) podem entrar na play.');
      for (const u of [body.ownerId, body.validatorId]) if (u && u !== q.ownerId && u !== q.validatorId) await assertAssignableUser(tx, auth, 'clientes', u);
      const { contactIds: _c, rowVersion: _r, ...f } = body;
      // contas que a pessoa não vê continuam na play
      const visible = new Set((await planContacts(tx, auth, q.planId)).map((r) => r.contactId));
      const cur = await tx.select().from(s.abmQuarterPlayAccounts).where(eq(s.abmQuarterPlayAccounts.quarterPlayId, q.id));
      const del = cur.filter((c) => visible.has(c.contactId) && !ids.includes(c.contactId)).map((c) => c.id);
      const add = ids.filter((x) => !cur.some((c) => c.contactId === x));
      if (del.length) await tx.delete(s.abmQuarterPlayAccounts).where(inArray(s.abmQuarterPlayAccounts.id, del));
      if (add.length) await tx.insert(s.abmQuarterPlayAccounts).values(add.map((contactId) => ({ tenantId: auth.tenantId, quarterPlayId: q.id, contactId })));
      await tx.update(s.abmQuarterPlays).set({ ...f, measurement: f.measurement as MeasurementPlan, updatedAt: new Date(), rowVersion: sql`${s.abmQuarterPlays.rowVersion} + 1` }).where(eq(s.abmQuarterPlays.id, q.id));
      await event(tx, auth, q.planId, q.id, 'alterada', { added: add.length, removed: del.length, measurementChanged: JSON.stringify(q.measurement) !== JSON.stringify(f.measurement) });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/abm/quarter-plays/:id/status', summary: 'Ciclo de vida: revisão, aprovação (gestão), agendar, iniciar (cria as tarefas por conta), pausar, concluir ou cancelar (com motivo)', tag: 'Marketing', module: 'clientes', params: IdParams,
    body: z.object({ rowVersion: z.number().int(), to: z.enum(QPLAY_STATUSES), reason: z.string().trim().max(1000).optional() }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const q = await qpOr404(tx, auth, params.id, true);
      if (q.rowVersion !== body.rowVersion) throw conflict(q.rowVersion);
      const needsManager = ['aprovado', 'agendado', 'em_execucao', 'concluido', 'cancelado', 'pausado'].includes(body.to) || (body.to === 'rascunho' && q.status !== 'revisao');
      if (needsManager ? !isManager(auth) : !canEdit(auth)) throw forbidden(needsManager ? 'Só a gestão do ABM aprova, inicia, pausa, conclui ou cancela a play.' : 'Sem permissão.');
      const plan = await planOr404(tx, auth, q.planId);
      if (plan.status === 'encerrado' && !['cancelado', 'concluido'].includes(body.to)) throw unprocessable('O trimestre está encerrado.');
      const def = await definitionOf(tx, q.playId, q.playVersion);
      const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(s.abmQuarterPlayAccounts).where(eq(s.abmQuarterPlayAccounts.quarterPlayId, q.id));
      const err = qplayTransition(stateOf(q, n, def?.steps.length ?? 0), body.to, { today: todayOf(auth), reason: body.reason });
      if (err) throw unprocessable(err);
      const patch: Partial<typeof s.abmQuarterPlays.$inferInsert> = { status: body.to, statusReason: body.reason ?? null };
      if (body.to === 'aprovado') Object.assign(patch, { approvedBy: auth.userId, approvedAt: new Date() });
      if (body.to === 'rascunho') Object.assign(patch, { approvedBy: null, approvedAt: null });
      if (body.to === 'em_execucao' && !q.startedAt) {
        if (!def) throw unprocessable('A versão do modelo não foi encontrada.');
        const [p] = await tx.select({ name: s.abmPlays.name }).from(s.abmPlays).where(eq(s.abmPlays.id, q.playId));
        await startRuns(tx, auth, q, def, p?.name ?? q.title);
        Object.assign(patch, { startedAt: new Date() });
      }
      if (body.to === 'concluido') {
        const prog = (await progressOf(tx, [q.id])).get(q.id)!.total;
        if (prog.open) throw unprocessable(`Ainda há ${prog.open} ação(ões) em aberto: conclua ou cancele as tarefas antes de concluir a play.`);
        await closeRuns(tx, auth, q.id, 'concluido', body.reason?.trim() || 'Execução da play do trimestre concluída.');
        Object.assign(patch, { closedAt: new Date() });
      }
      if (body.to === 'cancelado') { await closeRuns(tx, auth, q.id, 'cancelado', body.reason!); Object.assign(patch, { closedAt: new Date() }); }
      await tx.update(s.abmQuarterPlays).set({ ...patch, updatedAt: new Date(), rowVersion: sql`${s.abmQuarterPlays.rowVersion} + 1` }).where(eq(s.abmQuarterPlays.id, q.id));
      await event(tx, auth, q.planId, q.id, `status:${body.to}`, { from: q.status, reason: body.reason ?? null });
      return { ok: true };
    }),
  }),
];
