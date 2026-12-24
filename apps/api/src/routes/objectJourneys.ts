/**
 * Jornadas de qualquer objeto (leads, contratos, atividades, contas, chamados): configuração (etapas e automações),
 * exclusão de jornada vazia e o quadro com os itens de cada etapa. As jornadas de venda continuam em business.ts.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { atLeast } from '@isp/domain';
import {
  JOURNEY_OBJECT_MODULE, ObjectAutomationSchema, ObjectJourneyUpsert, ObjectStagesPut, checkObjectAutomation, type JourneyObject,
} from '@isp/shared';
import { defineRoute, IdParams } from '../http/route';
import { forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { moveItem } from '../services/objectJourneys';

const ADMIN = { module: 'configuracoes' as const, min: 'total' as const };
const slugify = (v: string) =>
  v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'e_$1').slice(0, 40) || 'item';

/** Etapas iniciais de cada tipo de jornada (a empresa ajusta depois). */
const DEFAULT_STAGES: Record<JourneyObject, { key: string; name: string; kind: 'open' | 'done' | 'canceled'; color: string }[]> = {
  lead: [
    { key: 'novo', name: 'Novo', kind: 'open', color: '#3885D3' }, { key: 'em_contato', name: 'Em contato', kind: 'open', color: '#4FBBFF' },
    { key: 'qualificado', name: 'Qualificado', kind: 'open', color: '#2F5986' }, { key: 'convertido', name: 'Convertido', kind: 'done', color: '#22A447' },
    { key: 'descartado', name: 'Descartado', kind: 'canceled', color: '#FF5050' },
  ],
  contrato: [
    { key: 'implantacao', name: 'Implantação', kind: 'open', color: '#3885D3' }, { key: 'acompanhamento', name: 'Acompanhamento', kind: 'open', color: '#4FBBFF' },
    { key: 'renovacao', name: 'Renovação', kind: 'open', color: '#F5A623' }, { key: 'encerrado', name: 'Encerrado', kind: 'done', color: '#22A447' },
  ],
  atividade: [
    { key: 'a_fazer', name: 'A fazer', kind: 'open', color: '#3885D3' }, { key: 'em_andamento', name: 'Em andamento', kind: 'open', color: '#F5A623' },
    { key: 'concluida', name: 'Concluída', kind: 'done', color: '#22A447' },
  ],
  conta: [
    { key: 'onboarding', name: 'Onboarding', kind: 'open', color: '#3885D3' }, { key: 'adocao', name: 'Adoção', kind: 'open', color: '#4FBBFF' },
    { key: 'expansao', name: 'Expansão', kind: 'open', color: '#22A447' }, { key: 'risco', name: 'Em risco', kind: 'open', color: '#FF5050' },
  ],
  chamado: [
    { key: 'novo', name: 'Novo', kind: 'open', color: '#3885D3' }, { key: 'em_atendimento', name: 'Em atendimento', kind: 'open', color: '#F5A623' },
    { key: 'resolvido', name: 'Resolvido', kind: 'done', color: '#22A447' },
  ],
};

async function journeyOr404(db: DbOrTx, tenantId: string, id: string) {
  const [j] = await db.select().from(s.objectJourneys).where(and(eq(s.objectJourneys.id, id), eq(s.objectJourneys.tenantId, tenantId))).limit(1);
  if (!j) throw notFound('Jornada não encontrada.');
  return j;
}
/** Quadro: precisa de acesso ao módulo do objeto (leads, contratos…). */
function assertObjectAccess(auth: AuthContext, object: string) {
  const m = JOURNEY_OBJECT_MODULE[object as JourneyObject];
  if (!m || !atLeast(auth.access[m] ?? 'nenhum', 'proprio')) throw forbidden('Você não tem acesso aos itens desta jornada.');
}

/** Nome, situação e link de vários objetos de uma vez (para o quadro e a busca). */
async function titlesOf(db: DbOrTx, tenantId: string, object: JourneyObject, ids: string[]) {
  const out = new Map<string, { title: string; sub: string | null; path: string; owner: string | null }>();
  if (!ids.length) return out;
  const arr = sql`${`{${ids.join(',')}}`}::uuid[]`;
  type Row = { id: string; title: string; sub: string | null; path: string; owner: string | null };
  const q = {
    lead: sql`select l.id, c.name as title, l.status as sub, '/leads' as path, u.name as owner from leads l join contacts c on c.id = l.contact_id left join users u on u.id = l.owner_id where l.tenant_id = ${tenantId} and l.id = any(${arr})`,
    contrato: sql`select k.id, 'Contrato ' || k.code || ' · ' || c.name as title, k.stage as sub, '/contracts/' || k.id as path, u.name as owner from contracts k join contacts c on c.id = k.contact_id left join users u on u.id = coalesce(k.commercial_owner_id, k.operational_owner_id) where k.tenant_id = ${tenantId} and k.id = any(${arr})`,
    atividade: sql`select a.id, a.title, case when a.completed_at is not null then 'concluída' when a.due_at < now() then 'atrasada' else 'aberta' end as sub, '/activities' as path, u.name as owner from activities a left join users u on u.id = a.owner_id where a.tenant_id = ${tenantId} and a.id = any(${arr})`,
    conta: sql`select c.id, c.name as title, c.segment as sub, '/customers/' || c.id as path, u.name as owner from contacts c left join users u on u.id = c.owner_id where c.tenant_id = ${tenantId} and c.id = any(${arr})`,
    chamado: sql`select t.id, '#' || t.glpi_id || ' ' || t.title as title, t.status_name as sub, '/dados-planejados' as path, t.glpi_user_names[1] as owner from glpi_queue_tickets t where t.tenant_id = ${tenantId} and t.id = any(${arr})`,
  }[object];
  for (const r of (await db.execute<Row>(q)).rows) out.set(r.id, { title: r.title, sub: r.sub, path: r.path, owner: r.owner });
  return out;
}

/** Busca objetos pelo nome para incluir à mão no quadro. */
async function searchObjects(db: DbOrTx, tenantId: string, object: JourneyObject, term: string) {
  const like = `%${term.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  const q = {
    lead: sql`select l.id from leads l join contacts c on c.id = l.contact_id where l.tenant_id = ${tenantId} and l.deleted_at is null and c.name ilike ${like} order by l.created_at desc limit 20`,
    contrato: sql`select k.id from contracts k join contacts c on c.id = k.contact_id where k.tenant_id = ${tenantId} and (c.name ilike ${like} or k.code::text = ${term}) order by k.created_at desc limit 20`,
    atividade: sql`select a.id from activities a where a.tenant_id = ${tenantId} and a.deleted_at is null and a.title ilike ${like} order by a.created_at desc limit 20`,
    conta: sql`select c.id from contacts c where c.tenant_id = ${tenantId} and c.deleted_at is null and c.name ilike ${like} order by c.name limit 20`,
    chamado: sql`select t.id from glpi_queue_tickets t where t.tenant_id = ${tenantId} and t.removed_at is null and (t.title ilike ${like} or t.glpi_id::text = ${term}) order by t.opened_at desc limit 20`,
  }[object];
  return (await db.execute<{ id: string }>(q)).rows.map((r) => r.id);
}

const StageBody = z.object({ stage: z.string().trim().min(2).max(40).optional().nullable() });

export const objectJourneyRoutes = [
  // ================================================================== configuração
  defineRoute({
    method: 'GET', url: '/admin/object-journeys', summary: 'Jornadas de leads, contratos, atividades, contas e chamados, com etapas, automações e contagens', tag: 'Jornadas', ...ADMIN,
    handler: async ({ app, auth }) => {
      const js = await app.db.select().from(s.objectJourneys).where(and(eq(s.objectJourneys.tenantId, auth.tenantId), eq(s.objectJourneys.active, true))).orderBy(asc(s.objectJourneys.object), asc(s.objectJourneys.position));
      const ids = js.map((j) => j.id);
      if (!ids.length) return { items: [] };
      const [stages, autos, counts, runs, ever] = await Promise.all([
        app.db.select().from(s.objectJourneyStages).where(and(inArray(s.objectJourneyStages.journeyId, ids), eq(s.objectJourneyStages.active, true))).orderBy(asc(s.objectJourneyStages.position)),
        app.db.select().from(s.objectJourneyAutomations).where(inArray(s.objectJourneyAutomations.journeyId, ids)).orderBy(asc(s.objectJourneyAutomations.position)),
        app.db.select({ journeyId: s.objectJourneyItems.journeyId, stage: s.objectJourneyItems.stageKey, n: sql<number>`count(*)::int` }).from(s.objectJourneyItems).where(and(inArray(s.objectJourneyItems.journeyId, ids), isNull(s.objectJourneyItems.removedAt))).groupBy(s.objectJourneyItems.journeyId, s.objectJourneyItems.stageKey),
        app.db.select({ automationId: s.objectJourneyRuns.automationId, n: sql<number>`count(*)::int`, errors: sql<number>`count(*) filter (where ${s.objectJourneyRuns.status} = 'erro')::int`, last: sql<string>`max(${s.objectJourneyRuns.createdAt})` }).from(s.objectJourneyRuns).where(eq(s.objectJourneyRuns.tenantId, auth.tenantId)).groupBy(s.objectJourneyRuns.automationId),
        app.db.select({ journeyId: s.objectJourneyItems.journeyId, n: sql<number>`count(*)::int` }).from(s.objectJourneyItems).where(inArray(s.objectJourneyItems.journeyId, ids)).groupBy(s.objectJourneyItems.journeyId),
      ]);
      return {
        items: js.map((j) => {
          const mine = autos.filter((a) => a.journeyId === j.id && a.active);
          const everItems = ever.find((x) => x.journeyId === j.id)?.n ?? 0;
          const ran = autos.filter((a) => a.journeyId === j.id).some((a) => runs.some((r) => r.automationId === a.id));
          return {
            id: j.id, key: j.key, object: j.object, name: j.name, description: j.description, autoEnter: j.autoEnter,
            stages: stages.filter((x) => x.journeyId === j.id).map((x) => ({ id: x.id, key: x.key, name: x.name, kind: x.kind, color: x.color, count: counts.find((c) => c.journeyId === j.id && c.stage === x.key)?.n ?? 0 })),
            automations: mine.map((a) => ({ id: a.id, nome: a.name, ativo: a.active, gatilho: a.trigger, acoes: a.actions, runs: runs.find((r) => r.automationId === a.id) ?? null })),
            items: counts.filter((c) => c.journeyId === j.id).reduce((n, c) => n + c.n, 0),
            /** só jornada sem nenhum item e sem nenhuma execução pode ser excluída */
            deletable: everItems === 0 && !ran,
          };
        }),
      };
    },
  }),

  defineRoute({
    method: 'POST', url: '/admin/object-journeys', summary: 'Cria jornada de leads, contratos, atividades, contas ou chamados (com etapas iniciais)', tag: 'Jornadas', ...ADMIN,
    body: ObjectJourneyUpsert,
    handler: async ({ app, auth, body, req, reply }) => {
      const id = await app.db.transaction(async (tx) => {
        const base = slugify(body.name);
        let key = base.length >= 2 ? base : `${base}_x`;
        for (let i = 2; (await tx.select({ id: s.objectJourneys.id }).from(s.objectJourneys).where(and(eq(s.objectJourneys.tenantId, auth.tenantId), eq(s.objectJourneys.key, key))).limit(1)).length; i++) key = `${base.slice(0, 36)}_${i}`;
        const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(s.objectJourneys).where(and(eq(s.objectJourneys.tenantId, auth.tenantId), eq(s.objectJourneys.object, body.object)));
        const [j] = await tx.insert(s.objectJourneys).values({ tenantId: auth.tenantId, object: body.object, key, name: body.name, description: body.description ?? null, autoEnter: body.autoEnter, position: n, createdBy: auth.userId }).returning({ id: s.objectJourneys.id });
        await tx.insert(s.objectJourneyStages).values(DEFAULT_STAGES[body.object].map((st, i) => ({ tenantId: auth.tenantId, journeyId: j!.id, key: st.key, name: st.name, kind: st.kind, color: st.color, position: i })));
        return j!.id;
      });
      await audit(app.db, req, { action: 'object_journey.create', entityType: 'object_journey', entityId: id, metadata: { name: body.name, object: body.object } });
      reply.code(201);
      return { id };
    },
  }),

  defineRoute({
    method: 'PATCH', url: '/admin/object-journeys/:id', summary: 'Altera nome, descrição ou entrada automática da jornada', tag: 'Jornadas', ...ADMIN,
    params: IdParams, body: ObjectJourneyUpsert.omit({ object: true }).partial(),
    handler: async ({ app, auth, params, body, req }) => {
      const j = await journeyOr404(app.db, auth.tenantId, params.id);
      await app.db.update(s.objectJourneys).set({ name: body.name, description: body.description, autoEnter: body.autoEnter, updatedAt: new Date() }).where(eq(s.objectJourneys.id, j.id));
      await audit(app.db, req, { action: 'object_journey.update', entityType: 'object_journey', entityId: j.id, metadata: { name: body.name ?? j.name } });
      return { ok: true };
    },
  }),

  defineRoute({
    method: 'DELETE', url: '/admin/object-journeys/:id', summary: 'Exclui a jornada de vez: só se nunca teve itens nem execuções de automação', tag: 'Jornadas', ...ADMIN,
    params: IdParams,
    handler: async ({ app, auth, params, req, reply }) => {
      const j = await journeyOr404(app.db, auth.tenantId, params.id);
      await app.db.transaction(async (tx) => {
        const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(s.objectJourneyItems).where(eq(s.objectJourneyItems.journeyId, j.id));
        if (n) throw unprocessable(`A jornada já teve ${n} item(ns). Só jornada vazia pode ser excluída; tire os itens e use “Desativar”.`);
        const [{ r } = { r: 0 }] = await tx.select({ r: sql<number>`count(*)::int` }).from(s.objectJourneyRuns).innerJoin(s.objectJourneyAutomations, eq(s.objectJourneyAutomations.id, s.objectJourneyRuns.automationId)).where(eq(s.objectJourneyAutomations.journeyId, j.id));
        if (r) throw unprocessable('As automações desta jornada já rodaram: o histórico fica guardado. Use “Desativar”.');
        await tx.delete(s.objectJourneys).where(eq(s.objectJourneys.id, j.id)); // etapas e automações saem em cascata
      });
      await audit(app.db, req, { action: 'object_journey.delete', entityType: 'object_journey', entityId: j.id, metadata: { name: j.name, object: j.object } });
      return reply.code(204).send();
    },
  }),

  defineRoute({
    method: 'POST', url: '/admin/object-journeys/:id/deactivate', summary: 'Desativa a jornada (some das telas; itens e histórico ficam)', tag: 'Jornadas', ...ADMIN,
    params: IdParams,
    handler: async ({ app, auth, params, req }) => {
      const j = await journeyOr404(app.db, auth.tenantId, params.id);
      await app.db.update(s.objectJourneys).set({ active: false, updatedAt: new Date() }).where(eq(s.objectJourneys.id, j.id));
      await audit(app.db, req, { action: 'object_journey.deactivate', entityType: 'object_journey', entityId: j.id, metadata: { name: j.name } });
      return { ok: true };
    },
  }),

  defineRoute({
    method: 'PUT', url: '/admin/object-journeys/:id/stages', summary: 'Define as etapas da jornada (ordem, nome, cor e tipo)', tag: 'Jornadas', ...ADMIN,
    params: IdParams, body: ObjectStagesPut,
    handler: async ({ app, auth, params, body, req }) => {
      const j = await journeyOr404(app.db, auth.tenantId, params.id);
      if (body.stages[0]!.kind !== 'open') throw unprocessable('A primeira etapa precisa ser “Em andamento”.');
      const taken = new Set<string>();
      const stages = body.stages.map((st) => {
        const base = st.key ?? slugify(st.name);
        let k = base;
        for (let i = 2; taken.has(k); i++) k = `${base.slice(0, 36)}_${i}`;
        taken.add(k);
        return { ...st, key: k };
      });
      const busy = await app.db.select({ stage: s.objectJourneyItems.stageKey, n: sql<number>`count(*)::int` }).from(s.objectJourneyItems)
        .where(and(eq(s.objectJourneyItems.journeyId, j.id), isNull(s.objectJourneyItems.removedAt))).groupBy(s.objectJourneyItems.stageKey);
      const orphan = busy.filter((b) => !taken.has(b.stage));
      if (orphan.length) throw unprocessable('Há itens em etapas removidas. Mova-os antes.', orphan.map((o) => ({ path: 'stages', message: `${o.n} item(ns) em “${o.stage}”` })));
      await app.db.transaction(async (tx) => {
        for (const [i, st] of stages.entries()) {
          const values = { name: st.name, kind: st.kind, color: st.color ?? null, position: i, active: true };
          await tx.insert(s.objectJourneyStages).values({ tenantId: auth.tenantId, journeyId: j.id, key: st.key, ...values }).onConflictDoUpdate({ target: [s.objectJourneyStages.journeyId, s.objectJourneyStages.key], set: values });
        }
        await tx.update(s.objectJourneyStages).set({ active: false }).where(and(eq(s.objectJourneyStages.journeyId, j.id), sql`${s.objectJourneyStages.key} <> all(${`{${stages.map((x) => x.key).join(',')}}`}::text[])`));
      });
      await audit(app.db, req, { action: 'object_journey.stages', entityType: 'object_journey', entityId: j.id, metadata: { name: j.name, stages: stages.length } });
      return { ok: true, keys: stages.map((x) => x.key) };
    },
  }),

  defineRoute({
    method: 'POST', url: '/admin/object-journeys/:id/automations', summary: 'Cria automação (gatilho + ações) na jornada', tag: 'Jornadas', ...ADMIN,
    params: IdParams, body: ObjectAutomationSchema,
    handler: async ({ app, auth, params, body, req, reply }) => {
      const j = await journeyOr404(app.db, auth.tenantId, params.id);
      const keys = (await app.db.select({ key: s.objectJourneyStages.key }).from(s.objectJourneyStages).where(and(eq(s.objectJourneyStages.journeyId, j.id), eq(s.objectJourneyStages.active, true)))).map((x) => x.key);
      const issues = checkObjectAutomation(body, j.object as JourneyObject, keys);
      if (issues.length) throw unprocessable(issues.join(' '), issues.map((m) => ({ path: 'automacao', message: m })));
      const [{ n } = { n: 0 }] = await app.db.select({ n: sql<number>`count(*)::int` }).from(s.objectJourneyAutomations).where(eq(s.objectJourneyAutomations.journeyId, j.id));
      const [row] = await app.db.insert(s.objectJourneyAutomations).values({ tenantId: auth.tenantId, journeyId: j.id, name: body.nome, active: body.ativo, trigger: body.gatilho as never, actions: body.acoes as never, position: n, createdBy: auth.userId }).returning({ id: s.objectJourneyAutomations.id });
      await audit(app.db, req, { action: 'object_automation.create', entityType: 'object_automation', entityId: row!.id, metadata: { name: body.nome, journey: j.name } });
      reply.code(201);
      return { id: row!.id };
    },
  }),

  defineRoute({
    method: 'PUT', url: '/admin/object-automations/:id', summary: 'Altera uma automação de jornada', tag: 'Jornadas', ...ADMIN,
    params: IdParams, body: ObjectAutomationSchema,
    handler: async ({ app, auth, params, body, req }) => {
      const [cur] = await app.db.select().from(s.objectJourneyAutomations).where(and(eq(s.objectJourneyAutomations.id, params.id), eq(s.objectJourneyAutomations.tenantId, auth.tenantId))).limit(1);
      if (!cur) throw notFound('Automação não encontrada.');
      const j = await journeyOr404(app.db, auth.tenantId, cur.journeyId);
      const keys = (await app.db.select({ key: s.objectJourneyStages.key }).from(s.objectJourneyStages).where(and(eq(s.objectJourneyStages.journeyId, j.id), eq(s.objectJourneyStages.active, true)))).map((x) => x.key);
      const issues = checkObjectAutomation(body, j.object as JourneyObject, keys);
      if (issues.length) throw unprocessable(issues.join(' '), issues.map((m) => ({ path: 'automacao', message: m })));
      await app.db.update(s.objectJourneyAutomations).set({ name: body.nome, active: body.ativo, trigger: body.gatilho as never, actions: body.acoes as never, updatedAt: new Date() }).where(eq(s.objectJourneyAutomations.id, cur.id));
      await audit(app.db, req, { action: 'object_automation.update', entityType: 'object_automation', entityId: cur.id, metadata: { name: body.nome } });
      return { ok: true };
    },
  }),

  defineRoute({
    method: 'DELETE', url: '/admin/object-automations/:id', summary: 'Remove a automação (de vez, se nunca rodou; senão desativa e guarda o histórico)', tag: 'Jornadas', ...ADMIN,
    params: IdParams,
    handler: async ({ app, auth, params, req, reply }) => {
      const [cur] = await app.db.select().from(s.objectJourneyAutomations).where(and(eq(s.objectJourneyAutomations.id, params.id), eq(s.objectJourneyAutomations.tenantId, auth.tenantId))).limit(1);
      if (!cur) throw notFound('Automação não encontrada.');
      const [ran] = await app.db.select({ id: s.objectJourneyRuns.id }).from(s.objectJourneyRuns).where(eq(s.objectJourneyRuns.automationId, cur.id)).limit(1);
      if (ran) await app.db.update(s.objectJourneyAutomations).set({ active: false, updatedAt: new Date() }).where(eq(s.objectJourneyAutomations.id, cur.id));
      else await app.db.delete(s.objectJourneyAutomations).where(eq(s.objectJourneyAutomations.id, cur.id));
      await audit(app.db, req, { action: 'object_automation.delete', entityType: 'object_automation', entityId: cur.id, metadata: { name: cur.name, kept: !!ran } });
      return reply.code(204).send();
    },
  }),

  defineRoute({
    method: 'GET', url: '/admin/object-journey-runs', summary: 'Últimas execuções das automações das jornadas de objetos', tag: 'Jornadas', ...ADMIN,
    handler: async ({ app, auth }) => {
      const rows = await app.db.select({ id: s.objectJourneyRuns.id, status: s.objectJourneyRuns.status, detail: s.objectJourneyRuns.detail, createdAt: s.objectJourneyRuns.createdAt, object: s.objectJourneyRuns.object, objectId: s.objectJourneyRuns.objectId, automation: s.objectJourneyAutomations.name, journey: s.objectJourneys.name })
        .from(s.objectJourneyRuns)
        .innerJoin(s.objectJourneyAutomations, eq(s.objectJourneyAutomations.id, s.objectJourneyRuns.automationId))
        .innerJoin(s.objectJourneys, eq(s.objectJourneys.id, s.objectJourneyAutomations.journeyId))
        .where(eq(s.objectJourneyRuns.tenantId, auth.tenantId)).orderBy(desc(s.objectJourneyRuns.createdAt)).limit(50);
      return { items: rows };
    },
  }),

  // ================================================================== quadro (quem tem acesso ao módulo do objeto)
  defineRoute({
    method: 'GET', url: '/object-journeys', summary: 'Jornadas ativas que a pessoa pode ver (pelo acesso ao módulo de cada objeto)', tag: 'Jornadas', anyAuthenticated: true,
    handler: async ({ app, auth }) => {
      const js = await app.db.select({ id: s.objectJourneys.id, object: s.objectJourneys.object, name: s.objectJourneys.name, description: s.objectJourneys.description })
        .from(s.objectJourneys).where(and(eq(s.objectJourneys.tenantId, auth.tenantId), eq(s.objectJourneys.active, true))).orderBy(asc(s.objectJourneys.object), asc(s.objectJourneys.position));
      return { items: js.filter((j) => atLeast(auth.access[JOURNEY_OBJECT_MODULE[j.object as JourneyObject]] ?? 'nenhum', 'proprio')) };
    },
  }),

  defineRoute({
    method: 'GET', url: '/object-journeys/:id/board', summary: 'Quadro da jornada: etapas e itens com nome, situação e responsável', tag: 'Jornadas', anyAuthenticated: true,
    params: IdParams,
    handler: async ({ app, auth, params }) => {
      const j = await journeyOr404(app.db, auth.tenantId, params.id);
      assertObjectAccess(auth, j.object);
      const stages = await app.db.select().from(s.objectJourneyStages).where(and(eq(s.objectJourneyStages.journeyId, j.id), eq(s.objectJourneyStages.active, true))).orderBy(asc(s.objectJourneyStages.position));
      const items = await app.db.select().from(s.objectJourneyItems).where(and(eq(s.objectJourneyItems.journeyId, j.id), isNull(s.objectJourneyItems.removedAt))).orderBy(desc(s.objectJourneyItems.stageChangedAt)).limit(1000);
      const titles = await titlesOf(app.db, auth.tenantId, j.object as JourneyObject, items.map((i) => i.objectId));
      return {
        journey: { id: j.id, name: j.name, object: j.object, description: j.description, autoEnter: j.autoEnter, active: j.active },
        stages: stages.map((x) => ({ key: x.key, name: x.name, kind: x.kind, color: x.color })),
        items: items.filter((i) => titles.has(i.objectId)).map((i) => ({ id: i.id, objectId: i.objectId, stage: i.stageKey, since: i.stageChangedAt, ...titles.get(i.objectId)! })),
      };
    },
  }),

  defineRoute({
    method: 'GET', url: '/object-journeys/:id/candidates', summary: 'Busca objetos pelo nome para incluir no quadro', tag: 'Jornadas', anyAuthenticated: true,
    params: IdParams, query: z.object({ q: z.string().trim().min(2).max(80) }),
    handler: async ({ app, auth, params, query }) => {
      const j = await journeyOr404(app.db, auth.tenantId, params.id);
      assertObjectAccess(auth, j.object);
      const ids = await searchObjects(app.db, auth.tenantId, j.object as JourneyObject, query.q);
      const inside = new Set((await app.db.select({ id: s.objectJourneyItems.objectId }).from(s.objectJourneyItems).where(and(eq(s.objectJourneyItems.journeyId, j.id), isNull(s.objectJourneyItems.removedAt)))).map((x) => x.id));
      const titles = await titlesOf(app.db, auth.tenantId, j.object as JourneyObject, ids);
      return { items: ids.filter((id) => titles.has(id)).map((id) => ({ objectId: id, inJourney: inside.has(id), ...titles.get(id)! })) };
    },
  }),

  defineRoute({
    method: 'POST', url: '/object-journeys/:id/items', summary: 'Inclui um objeto na jornada (na etapa escolhida ou na primeira)', tag: 'Jornadas', anyAuthenticated: true,
    params: IdParams, body: StageBody.extend({ objectId: z.string().uuid() }),
    handler: async ({ app, auth, params, body, req, reply }) => {
      const j = await journeyOr404(app.db, auth.tenantId, params.id);
      assertObjectAccess(auth, j.object);
      if (!j.active) throw unprocessable('Jornada desativada.');
      if (!(await titlesOf(app.db, auth.tenantId, j.object as JourneyObject, [body.objectId])).size) throw notFound('Item não encontrado nesta empresa.');
      let to: string | null;
      try { to = await moveItem(app.db, app.config, j, body.objectId, body.stage ?? null, auth.userId, 'Incluído no quadro'); } catch (e) { throw unprocessable((e as Error).message); }
      await audit(app.db, req, { action: 'object_journey.item_add', entityType: 'object_journey', entityId: j.id, metadata: { objectId: body.objectId, stage: to } });
      reply.code(201);
      return { stage: to };
    },
  }),

  defineRoute({
    method: 'PATCH', url: '/object-journey-items/:id', summary: 'Move o item para outra etapa (roda as automações de “entrou na etapa”)', tag: 'Jornadas', anyAuthenticated: true,
    params: IdParams, body: z.object({ stage: z.string().trim().min(2).max(40) }),
    handler: async ({ app, auth, params, body, req }) => {
      const [it] = await app.db.select().from(s.objectJourneyItems).where(and(eq(s.objectJourneyItems.id, params.id), eq(s.objectJourneyItems.tenantId, auth.tenantId), isNull(s.objectJourneyItems.removedAt))).limit(1);
      if (!it) throw notFound('Item não encontrado.');
      const j = await journeyOr404(app.db, auth.tenantId, it.journeyId);
      assertObjectAccess(auth, j.object);
      let to: string | null;
      try { to = await moveItem(app.db, app.config, j, it.objectId, body.stage, auth.userId, 'Movido no quadro'); } catch (e) { throw unprocessable((e as Error).message); }
      await audit(app.db, req, { action: 'object_journey.item_move', entityType: 'object_journey', entityId: j.id, metadata: { objectId: it.objectId, from: it.stageKey, to: body.stage } });
      return { stage: to ?? it.stageKey };
    },
  }),

  defineRoute({
    method: 'DELETE', url: '/object-journey-items/:id', summary: 'Tira o item da jornada (o histórico fica)', tag: 'Jornadas', anyAuthenticated: true,
    params: IdParams,
    handler: async ({ app, auth, params, req, reply }) => {
      const [it] = await app.db.select().from(s.objectJourneyItems).where(and(eq(s.objectJourneyItems.id, params.id), eq(s.objectJourneyItems.tenantId, auth.tenantId), isNull(s.objectJourneyItems.removedAt))).limit(1);
      if (!it) throw notFound('Item não encontrado.');
      const j = await journeyOr404(app.db, auth.tenantId, it.journeyId);
      assertObjectAccess(auth, j.object);
      await app.db.update(s.objectJourneyItems).set({ removedAt: new Date(), updatedAt: new Date() }).where(eq(s.objectJourneyItems.id, it.id));
      await app.db.insert(s.objectJourneyItemEvents).values({ tenantId: auth.tenantId, itemId: it.id, fromStage: it.stageKey, toStage: null, actorId: auth.userId, reason: 'Retirado do quadro' });
      await audit(app.db, req, { action: 'object_journey.item_remove', entityType: 'object_journey', entityId: j.id, metadata: { objectId: it.objectId } });
      return reply.code(204).send();
    },
  }),
];
