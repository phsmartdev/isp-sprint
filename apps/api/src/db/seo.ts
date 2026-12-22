import { boolean, date, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { PageFacts, SeoArea, SeoWeights } from '@isp/domain';
import { mktCards, tenants, users } from './schema';

const at = (n: string) => timestamp(n, { withTimezone: true }), now = (n: string) => at(n).notNull().defaultNow(), day = (n: string) => date(n, { mode: 'string' });
export const seoSites = pgTable('seo_sites', {
  id: uuid('id').primaryKey().defaultRandom(), tenantId: uuid('tenant_id').notNull().references(() => tenants.id), host: text('host').notNull(), brand: text('brand').notNull(), scProperty: text('sc_property').notNull(), active: boolean('active').notNull().default(true),
  weights: jsonb('weights').$type<SeoWeights>(), important: text('important').array().notNull().default(sql`'{}'::text[]`), createdBy: uuid('created_by').references(() => users.id), createdAt: now('created_at'),
}, (t) => ({ uq: uniqueIndex('seo_sites_uq').on(t.tenantId, t.host) }));
const site = () => uuid('site_id').notNull().references(() => seoSites.id, { onDelete: 'cascade' });
/** Fila das coletas: uma linha por domínio e fonte. `running_until` impede duas execuções juntas. */
export const seoRuns = pgTable('seo_runs', {
  siteId: site(), source: text('source').notNull(), nextAt: now('next_at'), runningUntil: at('running_until'), lastAttemptAt: at('last_attempt_at'), lastSuccessAt: at('last_success_at'), lastError: text('last_error'), errorKind: text('error_kind').$type<'config' | 'credencial' | 'quota' | 'fonte' | 'coleta'>(), failures: integer('failures').notNull().default(0), detail: text('detail'),
}, (t) => ({ pk: primaryKey({ columns: [t.siteId, t.source] }), due: index('seo_runs_due_idx').on(t.nextAt) }));
/** `position_sum` = posição × impressões: a média sai ponderada, nunca média de médias. */
export const seoSearch = pgTable('seo_search', {
  siteId: site(), kind: text('kind').$type<'total' | 'query' | 'page'>().notNull(), day: day('day').notNull(), key: text('key').notNull(), device: text('device').notNull(), country: text('country').notNull(), clicks: integer('clicks').notNull(), impressions: integer('impressions').notNull(), positionSum: doublePrecision('position_sum').notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.siteId, t.kind, t.day, t.key, t.device, t.country] }), key: index('seo_search_key_idx').on(t.siteId, t.kind, t.key, t.day) }));
export const seoQueryPages = pgTable('seo_query_pages', { siteId: site(), query: text('query').notNull(), path: text('path').notNull(), clicks: integer('clicks').notNull(), impressions: integer('impressions').notNull(), position: doublePrecision('position').notNull() }, (t) => ({ pk: primaryKey({ columns: [t.siteId, t.query, t.path] }) }));
export const seoVisits = pgTable('seo_visits', { siteId: site(), kind: text('kind').$type<'total' | 'page' | 'region'>().notNull(), day: day('day').notNull(), key: text('key').notNull(), device: text('device').notNull(), sessions: integer('sessions').notNull(), conversions: doublePrecision('conversions').notNull() }, (t) => ({ pk: primaryKey({ columns: [t.siteId, t.kind, t.day, t.key, t.device] }) }));
export const seoKeywords = pgTable('seo_keywords', {
  id: uuid('id').primaryKey().defaultRandom(), tenantId: uuid('tenant_id').notNull().references(() => tenants.id), siteId: site(), term: text('term').notNull(), groups: text('groups').array().notNull().default(sql`'{}'::text[]`), category: text('category'), solution: text('solution'), intent: text('intent').notNull().default('indeterminada'), location: text('location'),
  priority: text('priority').notNull().default('media'), targetPath: text('target_path'), active: boolean('active').notNull().default(true), createdBy: uuid('created_by').references(() => users.id), createdAt: now('created_at'), updatedAt: now('updated_at'),
}, (t) => ({ uq: uniqueIndex('seo_keywords_uq').on(t.siteId, t.term) }));
export const seoPages = pgTable('seo_pages', {
  siteId: site(), path: text('path').notNull(), facts: jsonb('facts').$type<PageFacts>(), type: text('type'), publishedOn: day('published_on'), modifiedOn: day('modified_on'), etag: text('etag'), lastModified: text('last_modified'), checkedAt: at('checked_at'),
  indexState: text('index_state').$type<'sim' | 'nao'>(), indexDetail: text('index_detail'), inspectedAt: at('inspected_at'), firstSeenAt: now('first_seen_at'),
}, (t) => ({ pk: primaryKey({ columns: [t.siteId, t.path] }) }));
export const seoAudits = pgTable('seo_audits', { id: uuid('id').primaryKey().defaultRandom(), siteId: site(), score: integer('score'), areas: jsonb('areas').$type<Record<SeoArea, number | null>>().notNull(), weights: jsonb('weights').$type<SeoWeights>().notNull(), pagesChecked: integer('pages_checked').notNull(), pagesKnown: integer('pages_known').notNull(), issues: jsonb('issues').$type<Record<string, number>>().notNull(), createdAt: now('created_at') }, (t) => ({ idx: index('seo_audits_idx').on(t.siteId, t.createdAt) }));
export const seoIssues = pgTable('seo_issues', { id: uuid('id').primaryKey().defaultRandom(), siteId: site(), code: text('code').notNull(), path: text('path').notNull(), evidence: text('evidence').notNull(), state: text('state').$type<'aberto' | 'resolvido' | 'ignorado'>().notNull().default('aberto'), firstSeenAt: now('first_seen_at'), lastSeenAt: now('last_seen_at'), resolvedAt: at('resolved_at'), reopened: integer('reopened').notNull().default(0) }, (t) => ({ uq: uniqueIndex('seo_issues_uq').on(t.siteId, t.code, t.path) }));
/** `campo` = visitas reais (CrUX); `laboratorio` = teste do PageSpeed. Nunca se misturam. */
export const seoSpeed = pgTable('seo_speed', { siteId: site(), path: text('path').notNull(), device: text('device').$type<'celular' | 'computador'>().notNull(), source: text('source').$type<'campo' | 'laboratorio'>().notNull(), day: day('day').notNull(), score: integer('score'), lcp: doublePrecision('lcp'), inp: doublePrecision('inp'), cls: doublePrecision('cls'), fcp: doublePrecision('fcp'), ttfb: doublePrecision('ttfb'), tips: jsonb('tips').$type<{ title: string; saving: string }[]>().notNull().default([]) }, (t) => ({ pk: primaryKey({ columns: [t.siteId, t.path, t.device, t.source, t.day] }) }));
/** Liga um problema ou oportunidade à tarefa do Quadro do Marketing. Não existe lista paralela de tarefas. */
export const actionLinks = pgTable('mkt_action_links', { id: uuid('id').primaryKey().defaultRandom(), tenantId: uuid('tenant_id').notNull().references(() => tenants.id), origin: text('origin').notNull(), originKey: text('origin_key').notNull(), cardId: uuid('card_id').notNull().references(() => mktCards.id), baseline: jsonb('baseline').$type<Record<string, unknown>>().notNull().default({}), createdBy: uuid('created_by').references(() => users.id), createdAt: now('created_at') }, (t) => ({ idx: index('mkt_action_links_idx').on(t.tenantId, t.origin, t.originKey, t.createdAt) }));
