/**
 * MyMind (ADR-096) — memória privada de gestão de uma pessoa autorizada pela identidade.
 * Todas as rotas: ocultas do OpenAPI/manual, 404 para quem não é dono, só sessão de navegador,
 * e toda consulta filtra tenant + dono. Nada aqui notifica ninguém nem entra em busca global.
 */
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  MYMIND_CATEGORIES, MYMIND_CRITICALITY, MYMIND_LINK_KINDS, MYMIND_SPHERES, MYMIND_STATUS, MYMIND_UPDATE_KINDS,
  mymindCarried, mymindCycle, mymindLabel, mymindSimilar,
} from '@isp/domain';
import { defineRoute, IdParams, type RouteDef } from '../http/route';
import { notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { assertOwner, captureContext, diffSnapshot, isMyMindOwner, mmAudit, type Snapshot } from '../services/mymind';
import { todayIn } from '../services/vacations';

const keys = <T extends readonly (readonly [string, string])[]>(l: T) => l.map((x) => x[0]) as unknown as [T[number][0], ...T[number][0][]];
const Category = z.enum(keys(MYMIND_CATEGORIES));
const Sphere = z.enum(keys(MYMIND_SPHERES));
const Status = z.enum(keys(MYMIND_STATUS));
const Crit = z.enum(keys(MYMIND_CRITICALITY));
const UpdateKind = z.enum(keys(MYMIND_UPDATE_KINDS));
const LinkKind = z.enum(keys(MYMIND_LINK_KINDS));
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Cycle = z.string().regex(/^\d{4}-\d{2}$/);
const Tags = z.array(z.string().trim().min(1).max(60)).max(20);
/** fonte a capturar: endereço da tela em que a pessoa estava (o servidor lê e monta o snapshot) */
const SourceIn = z.object({ url: z.string().min(1).max(2000).refine((u) => u.startsWith('/'), 'Endereço interno do RevOps'), pageTitle: z.string().max(200).nullish() });
const EvidenceIn = z.object({ name: z.string().trim().min(1).max(200), mime: z.string().max(120).nullish(), data: z.string().max(5_600_000).nullish(), link: z.string().url().max(2000).nullish() })
  .refine((e) => !!e.data !== !!e.link, 'Envie um arquivo ou um link');

const EventFields = {
  title: z.string().trim().min(3).max(200),
  category: Category,
  extraCategories: z.array(Category).max(5).optional(),
  sphere: Sphere.optional(),
  criticality: Crit.optional(),
  occurredOn: Day.optional(),
  identifiedOn: Day.nullish(),
  summary: z.string().max(4000).nullish(),
  note: z.string().max(8000).nullish(),
  originArea: z.string().max(120).nullish(),
  impactedAreas: Tags.optional(),
  tags: Tags.optional(),
  watching: z.boolean().optional(),
  dueOn: Day.nullish(),
};

/** Monta a definição: dono obrigatório, oculta, sessão autenticada (o dono é checado no handler). */
function mm<B extends z.ZodTypeAny, Q extends z.ZodTypeAny, P extends z.ZodTypeAny>(def: Omit<RouteDef<B, Q, P>, 'tag' | 'hidden' | 'anyAuthenticated'>): RouteDef<B, Q, P> {
  return defineRoute<B, Q, P>({
    ...def, tag: 'MyMind', hidden: true, anyAuthenticated: true,
    handler: async (ctx) => { assertOwner(ctx.app, ctx.auth); return def.handler(ctx); },
  });
}

const own = (auth: AuthContext) => ({ tenantId: auth.tenantId, ownerId: auth.userId });
const ownEvent = (auth: AuthContext) => and(eq(s.mymindEvents.tenantId, auth.tenantId), eq(s.mymindEvents.ownerId, auth.userId));

async function eventOf(db: DbOrTx, auth: AuthContext, id: string) {
  const [e] = await db.select().from(s.mymindEvents).where(and(ownEvent(auth), eq(s.mymindEvents.id, id))).limit(1);
  if (!e) throw notFound('Acontecimento não encontrado.');
  return e;
}

async function addEvidence(db: DbOrTx, auth: AuthContext, eventId: string, updateId: string | null, ev: z.infer<typeof EvidenceIn>) {
  const data = ev.data ? Buffer.from(ev.data.replace(/^data:[^;]+;base64,/, ''), 'base64') : null;
  if (data && data.length > 4_000_000) throw unprocessable('Arquivo acima de 4 MB. Reduza o tamanho ou envie um link.');
  const [row] = await db.insert(s.mymindEvidences).values({ ...own(auth), eventId, updateId, name: ev.name, mime: ev.mime ?? null, data, link: ev.link ?? null }).returning({ id: s.mymindEvidences.id });
  return row!.id;
}

export const mymindRoutes = [
  mm({
    method: 'GET', url: '/mymind/access', summary: 'O MyMind está liberado para mim?',
    handler: async ({ app, auth }) => ({ enabled: isMyMindOwner(app, auth) }),
  }),
  mm({
    method: 'GET', url: '/mymind/context', summary: 'Pré-visualiza o contexto da tela atual (o que seria capturado) e sugere acontecimentos parecidos',
    query: z.object({ url: z.string().min(1).max(2000), title: z.string().max(200).optional() }),
    handler: async ({ app, req, auth, query }) => {
      const ctx = await captureContext(app, req, query.url, query.title);
      // possíveis duplicidades: mesmo registro já capturado, ou título parecido, ainda vivos
      const sameEntity = ctx.entityId
        ? await app.db.selectDistinct({ id: s.mymindSources.eventId }).from(s.mymindSources).where(and(eq(s.mymindSources.tenantId, auth.tenantId), eq(s.mymindSources.ownerId, auth.userId), eq(s.mymindSources.kind, ctx.kind), eq(s.mymindSources.entityId, ctx.entityId)))
        : [];
      const open = await app.db.select({ id: s.mymindEvents.id, title: s.mymindEvents.title, category: s.mymindEvents.category, status: s.mymindEvents.status, occurredOn: s.mymindEvents.occurredOn })
        .from(s.mymindEvents).where(and(ownEvent(auth), inArray(s.mymindEvents.status, ['aberto', 'acompanhando']))).orderBy(desc(s.mymindEvents.occurredOn)).limit(300);
      const ids = new Set(sameEntity.map((x) => x.id));
      const suggestions = open.filter((e) => ids.has(e.id) || mymindSimilar(e.title, ctx.title) >= 0.5).slice(0, 6).map((e) => ({ ...e, sameRecord: ids.has(e.id) }));
      return { context: ctx, suggestions };
    },
  }),
  mm({
    method: 'GET', url: '/mymind/review', summary: 'Revisão privada de gestão: prioridades atuais, memória recente e recorrências registradas',
    query: z.object({ period: z.enum(['day', 'week', 'month']).default('week') }),
    handler: async ({ app, auth, query, reply }) => {
      reply.header('cache-control', 'private, no-store');
      const today = todayIn(auth.timezone);
      const daysAgo = (n: number) => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
      const start = query.period === 'day' ? today : query.period === 'week' ? daysAgo(6) : today.slice(0, 7) + '-01';
      const e = s.mymindEvents;
      const open = inArray(e.status, ['aberto', 'acompanhando']);
      const pending = and(open, sql`${e.occurredOn} <= ${today}`);
      const inPeriod = sql`${e.occurredOn} between ${start} and ${today}`;
      const staleBefore = daysAgo(7);
      const cols = { id: e.id, title: e.title, category: e.category, status: e.status, criticality: e.criticality, occurredOn: e.occurredOn, dueOn: e.dueOn, watching: e.watching, summary: e.summary };
      // Uma revisão não inventa relações causais: prioriza por sinais registrados e só mostra recorrências vinculadas.
      const [counts, priorities, recent, recurring, updates] = await Promise.all([
        app.db.select({
          critical: sql<number>`count(*) filter (where ${pending} and ${e.criticality} in ('alta','critica'))::int`,
          commitments: sql<number>`count(*) filter (where ${pending} and ${e.category} = 'compromisso')::int`,
          overdue: sql<number>`count(*) filter (where ${pending} and ${e.dueOn} < ${today})::int`,
          gains: sql<number>`count(*) filter (where ${inPeriod} and ${e.category} = 'ganho')::int`,
          decisions: sql<number>`count(*) filter (where ${inPeriod} and ${e.category} = 'decisao')::int`,
          problems: sql<number>`count(*) filter (where ${inPeriod} and ${e.category} = 'problema')::int`,
          learnings: sql<number>`count(*) filter (where ${inPeriod} and ${e.category} = 'aprendizado')::int`,
        }).from(e).where(ownEvent(auth)),
        app.db.select({ ...cols, stale: sql<boolean>`date(${e.updatedAt}) <= ${staleBefore}::date` }).from(e).where(and(ownEvent(auth), pending,
          or(inArray(e.criticality, ['alta', 'critica']), eq(e.watching, true), eq(e.category, 'compromisso'), sql`${e.dueOn} <= ${today}`, sql`date(${e.updatedAt}) <= ${staleBefore}::date`)))
          .orderBy(desc(sql`case when ${e.dueOn} < ${today} then 1 else 0 end`), desc(sql`case ${e.criticality} when 'critica' then 3 when 'alta' then 2 else 0 end`), asc(e.dueOn), desc(e.watching), asc(e.updatedAt)).limit(8),
        app.db.select(cols).from(e).where(and(ownEvent(auth), inPeriod)).orderBy(desc(e.occurredOn), desc(e.createdAt)).limit(8),
        app.db.select({ id: e.id, title: e.title, n: sql<number>`count(*)::int` }).from(e)
          .innerJoin(s.mymindLinks, and(eq(s.mymindLinks.toId, e.id), eq(s.mymindLinks.kind, 'recorrencia'), eq(s.mymindLinks.tenantId, auth.tenantId), eq(s.mymindLinks.ownerId, auth.userId)))
          .where(ownEvent(auth)).groupBy(e.id, e.title).orderBy(desc(sql`count(*)`)).limit(5),
        app.db.select({ id: e.id, title: e.title, kind: s.mymindUpdates.kind, occurredOn: s.mymindUpdates.occurredOn, body: s.mymindUpdates.body })
          .from(s.mymindUpdates).innerJoin(e, eq(s.mymindUpdates.eventId, e.id))
          .where(and(ownEvent(auth), eq(s.mymindUpdates.tenantId, auth.tenantId), eq(s.mymindUpdates.ownerId, auth.userId),
            inArray(s.mymindUpdates.kind, ['decisao', 'aprendizado', 'acao', 'resolucao']), sql`${s.mymindUpdates.occurredOn} between ${start} and ${today}`))
          .orderBy(desc(s.mymindUpdates.occurredOn), desc(s.mymindUpdates.createdAt)).limit(8),
      ]);
      return { today, start, period: query.period, counts: counts[0]!, priorities, recent, recurring, updates };
    },
  }),
  mm({
    method: 'GET', url: '/mymind/events', summary: 'Timeline do ciclo mensal: acontecimentos do mês + os que seguem vivos de meses anteriores, com indicadores',
    query: z.object({ cycle: Cycle.optional(), q: z.string().max(200).optional(), category: Category.optional(), sphere: Sphere.optional(), status: Status.optional(), watching: z.enum(['1']).optional(), module: z.string().max(60).optional() }),
    handler: async ({ app, auth, query }) => {
      const today = todayIn(auth.timezone);
      const cycle = query.cycle ?? mymindCycle(today);
      const conds = [ownEvent(auth), or(eq(s.mymindEvents.cycle, cycle), and(sql`${s.mymindEvents.cycle} < ${cycle}`, inArray(s.mymindEvents.status, ['aberto', 'acompanhando'])))];
      if (query.category) conds.push(or(eq(s.mymindEvents.category, query.category), sql`${query.category} = any(${s.mymindEvents.extraCategories})`));
      if (query.sphere) conds.push(eq(s.mymindEvents.sphere, query.sphere));
      if (query.status) conds.push(eq(s.mymindEvents.status, query.status));
      if (query.watching) conds.push(eq(s.mymindEvents.watching, true));
      if (query.q) { const q = `%${query.q}%`; conds.push(or(ilike(s.mymindEvents.title, q), ilike(s.mymindEvents.summary, q), ilike(s.mymindEvents.note, q), sql`exists (select 1 from unnest(${s.mymindEvents.tags}) t where t ilike ${q})`)); }
      if (query.module) conds.push(sql`exists (select 1 from mymind_sources ms where ms.event_id = ${s.mymindEvents.id} and ms.module = ${query.module})`);
      const rows = await app.db.select({
        id: s.mymindEvents.id, title: s.mymindEvents.title, category: s.mymindEvents.category, extraCategories: s.mymindEvents.extraCategories, sphere: s.mymindEvents.sphere,
        status: s.mymindEvents.status, criticality: s.mymindEvents.criticality, occurredOn: s.mymindEvents.occurredOn, cycle: s.mymindEvents.cycle, summary: s.mymindEvents.summary,
        tags: s.mymindEvents.tags, watching: s.mymindEvents.watching, dueOn: s.mymindEvents.dueOn, resolvedOn: s.mymindEvents.resolvedOn, updatedAt: s.mymindEvents.updatedAt,
        updates: sql<number>`(select count(*)::int from mymind_updates u where u.event_id = "mymind_events"."id")`,
        evidences: sql<number>`(select count(*)::int from mymind_evidences v where v.event_id = ${s.mymindEvents.id})`,
        modules: sql<string[]>`coalesce((select array_agg(distinct ms.module) from mymind_sources ms where ms.event_id = ${s.mymindEvents.id}), '{}')`,
      }).from(s.mymindEvents).where(and(...conds)).orderBy(desc(s.mymindEvents.occurredOn), desc(s.mymindEvents.createdAt)).limit(1000);
      const items = rows.map((r) => ({ ...r, carried: mymindCarried(r, cycle), overdue: !!r.dueOn && r.dueOn < today && (r.status === 'aberto' || r.status === 'acompanhando') }));
      const ofCycle = items.filter((i) => !i.carried);
      const count = (f: (i: (typeof items)[number]) => boolean) => items.filter(f).length;
      const kpis = {
        total: ofCycle.length,
        problemas: count((i) => i.category === 'problema'), ganhos: count((i) => i.category === 'ganho'), riscos: count((i) => i.category === 'risco'),
        decisoes: count((i) => i.category === 'decisao'), emAberto: count((i) => i.status === 'aberto' || i.status === 'acompanhando'),
        resolvidos: count((i) => i.status === 'resolvido'), vindosDeAntes: count((i) => i.carried), acompanhando: count((i) => i.watching), atrasados: count((i) => i.overdue),
      };
      const cycles = await app.db.select({ cycle: s.mymindEvents.cycle, n: sql<number>`count(*)::int` }).from(s.mymindEvents).where(ownEvent(auth)).groupBy(s.mymindEvents.cycle).orderBy(desc(s.mymindEvents.cycle));
      const modules = await app.db.selectDistinct({ module: s.mymindSources.module }).from(s.mymindSources).where(and(eq(s.mymindSources.tenantId, auth.tenantId), eq(s.mymindSources.ownerId, auth.userId)));
      return { cycle, today, items, kpis, cycles, modules: modules.map((m) => m.module).sort() };
    },
  }),
  mm({
    method: 'GET', url: '/mymind/events/:id', summary: 'Acontecimento completo: linha do tempo interna, fontes (snapshots), evidências e vínculos', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const e = await eventOf(app.db, auth, params.id);
      const [updates, sources, evidences, linksOut, linksIn] = await Promise.all([
        app.db.select().from(s.mymindUpdates).where(eq(s.mymindUpdates.eventId, e.id)).orderBy(asc(s.mymindUpdates.occurredOn), asc(s.mymindUpdates.createdAt)),
        app.db.select().from(s.mymindSources).where(eq(s.mymindSources.eventId, e.id)).orderBy(asc(s.mymindSources.capturedAt)),
        app.db.select({ id: s.mymindEvidences.id, updateId: s.mymindEvidences.updateId, name: s.mymindEvidences.name, mime: s.mymindEvidences.mime, link: s.mymindEvidences.link, hasFile: sql<boolean>`${s.mymindEvidences.data} is not null`, size: sql<number | null>`octet_length(${s.mymindEvidences.data})`, createdAt: s.mymindEvidences.createdAt })
          .from(s.mymindEvidences).where(eq(s.mymindEvidences.eventId, e.id)).orderBy(asc(s.mymindEvidences.createdAt)),
        app.db.select({ id: s.mymindLinks.id, kind: s.mymindLinks.kind, otherId: s.mymindEvents.id, title: s.mymindEvents.title, status: s.mymindEvents.status, category: s.mymindEvents.category })
          .from(s.mymindLinks).innerJoin(s.mymindEvents, eq(s.mymindEvents.id, s.mymindLinks.toId)).where(eq(s.mymindLinks.fromId, e.id)),
        app.db.select({ id: s.mymindLinks.id, kind: s.mymindLinks.kind, otherId: s.mymindEvents.id, title: s.mymindEvents.title, status: s.mymindEvents.status, category: s.mymindEvents.category })
          .from(s.mymindLinks).innerJoin(s.mymindEvents, eq(s.mymindEvents.id, s.mymindLinks.fromId)).where(eq(s.mymindLinks.toId, e.id)),
      ]);
      return { ...e, updates, sources, evidences, links: [...linksOut.map((l) => ({ ...l, direction: 'saida' as const })), ...linksIn.map((l) => ({ ...l, direction: 'entrada' as const }))] };
    },
  }),
  mm({
    method: 'POST', url: '/mymind/events', summary: 'Registra um acontecimento (com captura do contexto da tela, evidência opcional)', bodyLimit: 6_000_000,
    body: z.object({ ...EventFields, source: SourceIn.nullish(), evidence: EvidenceIn.nullish() }),
    handler: async ({ app, req, auth, body }) => {
      const today = todayIn(auth.timezone);
      const ctx = body.source ? await captureContext(app, req, body.source.url, body.source.pageTitle) : null;
      return app.db.transaction(async (tx) => {
        const occurredOn = body.occurredOn ?? today;
        const [e] = await tx.insert(s.mymindEvents).values({
          ...own(auth), title: body.title, category: body.category, extraCategories: body.extraCategories ?? [], sphere: body.sphere ?? 'nao_identificada',
          criticality: body.criticality ?? 'media', occurredOn, identifiedOn: body.identifiedOn ?? today, cycle: mymindCycle(occurredOn), summary: body.summary ?? null,
          note: body.note ?? null, originArea: body.originArea ?? null, impactedAreas: body.impactedAreas ?? [], tags: body.tags ?? [], watching: body.watching ?? false,
          dueOn: body.dueOn ?? null, status: body.watching ? 'acompanhando' : 'aberto',
        }).returning();
        const [u] = await tx.insert(s.mymindUpdates).values({ ...own(auth), eventId: e!.id, kind: 'registro', body: body.summary ?? null, occurredOn }).returning({ id: s.mymindUpdates.id });
        if (ctx) await tx.insert(s.mymindSources).values({ ...own(auth), eventId: e!.id, updateId: u!.id, kind: ctx.kind, entityId: ctx.entityId, module: ctx.module, title: ctx.title, url: ctx.url, snapshot: ctx.snapshot });
        if (body.evidence) await addEvidence(tx, auth, e!.id, u!.id, body.evidence);
        await mmAudit(tx, auth, 'event.create', e!.id);
        return e;
      });
    },
  }),
  mm({
    method: 'PATCH', url: '/mymind/events/:id', summary: 'Edita o acontecimento; mudança de status entra na linha do tempo interna', params: IdParams,
    body: z.object({ ...EventFields, title: EventFields.title.optional(), category: Category.optional(), status: Status.optional(), statusNote: z.string().max(4000).nullish() }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const e = await eventOf(tx, auth, params.id);
      const today = todayIn(auth.timezone);
      const { statusNote, ...fields } = body;
      const patch: Partial<typeof s.mymindEvents.$inferInsert> = { ...fields, updatedAt: new Date() };
      if (fields.occurredOn) patch.cycle = mymindCycle(fields.occurredOn);
      if (fields.status && fields.status !== e.status) {
        patch.resolvedOn = fields.status === 'resolvido' ? today : fields.status === 'arquivado' ? e.resolvedOn : null;
        const kind = fields.status === 'resolvido' ? 'resolucao' : (e.status === 'resolvido' || e.status === 'arquivado') ? 'reabertura' : 'status';
        await tx.insert(s.mymindUpdates).values({ ...own(auth), eventId: e.id, kind, body: `${mymindLabel(MYMIND_STATUS, e.status)} → ${mymindLabel(MYMIND_STATUS, fields.status)}${statusNote ? `\n${statusNote}` : ''}`, occurredOn: today });
      }
      const [row] = await tx.update(s.mymindEvents).set(patch).where(eq(s.mymindEvents.id, e.id)).returning();
      await mmAudit(tx, auth, 'event.update', e.id);
      return row;
    }),
  }),
  mm({
    method: 'POST', url: '/mymind/events/:id/updates', summary: 'Novo esclarecimento/ação/retorno na linha do tempo interna (com captura e evidência opcionais)', params: IdParams, bodyLimit: 6_000_000,
    body: z.object({ kind: UpdateKind, body: z.string().max(8000).nullish(), occurredOn: Day.optional(), source: SourceIn.nullish(), evidence: EvidenceIn.nullish() }),
    handler: async ({ app, req, auth, params, body }) => {
      const ctx = body.source ? await captureContext(app, req, body.source.url, body.source.pageTitle) : null;
      if (!body.body?.trim() && !ctx && !body.evidence) throw unprocessable('Escreva o esclarecimento ou anexe uma fonte/evidência.');
      return app.db.transaction(async (tx) => {
        const e = await eventOf(tx, auth, params.id);
        const [u] = await tx.insert(s.mymindUpdates).values({ ...own(auth), eventId: e.id, kind: body.kind, body: body.body?.trim() || null, occurredOn: body.occurredOn ?? todayIn(auth.timezone) }).returning();
        if (ctx) await tx.insert(s.mymindSources).values({ ...own(auth), eventId: e.id, updateId: u!.id, kind: ctx.kind, entityId: ctx.entityId, module: ctx.module, title: ctx.title, url: ctx.url, snapshot: ctx.snapshot });
        if (body.evidence) await addEvidence(tx, auth, e.id, u!.id, body.evidence);
        await tx.update(s.mymindEvents).set({ updatedAt: new Date() }).where(eq(s.mymindEvents.id, e.id));
        await mmAudit(tx, auth, 'update.create', e.id);
        return u;
      });
    },
  }),
  mm({
    method: 'POST', url: '/mymind/events/:id/evidences', summary: 'Anexa evidência (arquivo até 4 MB ou link)', params: IdParams, bodyLimit: 6_000_000, body: EvidenceIn,
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const e = await eventOf(tx, auth, params.id);
      const [u] = await tx.insert(s.mymindUpdates).values({ ...own(auth), eventId: e.id, kind: 'evidencia', body: body.name, occurredOn: todayIn(auth.timezone) }).returning({ id: s.mymindUpdates.id });
      const id = await addEvidence(tx, auth, e.id, u!.id, body);
      await mmAudit(tx, auth, 'evidence.create', e.id);
      return { id };
    }),
  }),
  mm({
    method: 'GET', url: '/mymind/evidences/:id/file', summary: 'Baixa o arquivo da evidência', params: IdParams,
    handler: async ({ app, auth, params, reply }) => {
      const [v] = await app.db.select().from(s.mymindEvidences).where(and(eq(s.mymindEvidences.id, params.id), eq(s.mymindEvidences.tenantId, auth.tenantId), eq(s.mymindEvidences.ownerId, auth.userId))).limit(1);
      if (!v?.data) throw notFound('Evidência não encontrada.');
      return reply.header('content-type', v.mime || 'application/octet-stream').header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(v.name)}`)
        .header('x-content-type-options', 'nosniff').header('cache-control', 'private, no-store').send(v.data);
    },
  }),
  mm({
    method: 'POST', url: '/mymind/events/:id/links', summary: 'Relaciona dois acontecimentos (causa, consequência, recorrência…)', params: IdParams,
    body: z.object({ toId: z.string().uuid(), kind: LinkKind }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      if (body.toId === params.id) throw unprocessable('Escolha outro acontecimento.');
      const a = await eventOf(tx, auth, params.id);
      const b = await eventOf(tx, auth, body.toId);
      const [l] = await tx.insert(s.mymindLinks).values({ ...own(auth), fromId: a.id, toId: b.id, kind: body.kind }).onConflictDoNothing().returning();
      if (l) await tx.insert(s.mymindUpdates).values({ ...own(auth), eventId: a.id, kind: 'vinculo', body: `${mymindLabel(MYMIND_LINK_KINDS, body.kind)}: ${b.title}`, occurredOn: todayIn(auth.timezone) });
      await mmAudit(tx, auth, 'link.create', a.id);
      return l ?? { ok: true };
    }),
  }),
  mm({
    method: 'DELETE', url: '/mymind/links/:id', summary: 'Desfaz um vínculo', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const r = await app.db.delete(s.mymindLinks).where(and(eq(s.mymindLinks.id, params.id), eq(s.mymindLinks.tenantId, auth.tenantId), eq(s.mymindLinks.ownerId, auth.userId))).returning({ id: s.mymindLinks.id });
      if (!r.length) throw notFound('Vínculo não encontrado.');
      await mmAudit(app.db, auth, 'link.delete', params.id);
      return { ok: true };
    },
  }),
  mm({
    method: 'GET', url: '/mymind/sources/:id/current', summary: 'Snapshot guardado × estado atual da fonte (com a permissão de hoje)', params: IdParams,
    handler: async ({ app, req, auth, params }) => {
      const [src] = await app.db.select().from(s.mymindSources).where(and(eq(s.mymindSources.id, params.id), eq(s.mymindSources.tenantId, auth.tenantId), eq(s.mymindSources.ownerId, auth.userId))).limit(1);
      if (!src) throw notFound('Fonte não encontrada.');
      const now = await captureContext(app, req, src.url);
      return { snapshot: src.snapshot, capturedAt: src.capturedAt, current: now.available ? now.snapshot : null, available: now.available, changes: now.available ? diffSnapshot(src.snapshot as Snapshot, now.snapshot) : [] };
    },
  }),
  mm({
    method: 'GET', url: '/mymind/search', summary: 'Busca privada em toda a memória, inclusive atualizações e metadados de fontes e evidências', query: z.object({ q: z.string().max(200).default(''), except: z.string().uuid().optional() }),
    handler: async ({ app, auth, query, reply }) => {
      reply.header('cache-control', 'private, no-store');
      const e = s.mymindEvents;
      const conds = [ownEvent(auth)];
      const term = query.q.trim();
      const q = '%' + term.replace(/[\\%_]/g, (ch) => '\\' + ch) + '%';
      const sameOwner = (alias: 'u' | 'v' | 'ms') => sql`${sql.raw(alias + '.tenant_id')} = ${auth.tenantId} and ${sql.raw(alias + '.owner_id')} = ${auth.userId}`;
      if (term) conds.push(or(ilike(e.title, q), ilike(e.summary, q), ilike(e.note, q), ilike(e.originArea, q),
        sql`exists (select 1 from unnest(${e.tags}) t where t ilike ${q})`,
        sql`exists (select 1 from unnest(${e.impactedAreas}) t where t ilike ${q})`,
        sql`exists (select 1 from mymind_updates u where u.event_id = ${e.id} and ${sameOwner('u')} and u.body ilike ${q})`,
        sql`exists (select 1 from mymind_sources ms where ms.event_id = ${e.id} and ${sameOwner('ms')} and (ms.title ilike ${q} or ms.module ilike ${q} or ms.snapshot::text ilike ${q}))`,
        sql`exists (select 1 from mymind_evidences v where v.event_id = ${e.id} and ${sameOwner('v')} and v.name ilike ${q})`));
      if (query.except) conds.push(sql`${e.id} <> ${query.except}`);
      return { items: await app.db.select({ id: e.id, title: e.title, category: e.category, status: e.status, occurredOn: e.occurredOn, summary: e.summary,
        matchUpdate: term ? sql<string | null>`(select left(u.body, 300) from mymind_updates u where u.event_id = "mymind_events"."id" and ${sameOwner('u')} and u.body ilike ${q} order by u.occurred_on desc limit 1)` : sql<null>`null`,
      }).from(e).where(and(...conds)).orderBy(desc(e.occurredOn), desc(e.createdAt)).limit(30) };
    },
  }),
];
