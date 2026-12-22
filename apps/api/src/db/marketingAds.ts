import { bigint, date, index, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { campaigns, tenants, users } from './schema';

const at = (n: string) => timestamp(n, { withTimezone: true }), num = (n: string) => bigint(n, { mode: 'number' });
/** Frequência e alcance não se somam por dia: vêm prontos da plataforma, por campanha, na última semana. */
export type AdSnapshot = Record<string, { frequency: number | null; reach: number | null; status: string | null }>;
export const adAccounts = pgTable('mkt_ad_accounts', {
  id: uuid('id').primaryKey().defaultRandom(), tenantId: uuid('tenant_id').notNull().references(() => tenants.id), platform: text('platform').notNull(), accountId: text('account_id').notNull(), name: text('name').notNull(),
  apiVersion: text('api_version').notNull(), encryptedToken: text('encrypted_token').notNull(), snapshot: jsonb('snapshot').$type<AdSnapshot>().notNull().default({}), configuredBy: uuid('configured_by').references(() => users.id),
  lastAttemptAt: at('last_attempt_at'), lastSuccessAt: at('last_success_at'), lastError: text('last_error'), createdAt: at('created_at').notNull().defaultNow(),
}, (t) => ({ uq: uniqueIndex('mkt_ad_accounts_uq').on(t.tenantId, t.platform, t.accountId) }));
export const adDaily = pgTable('mkt_ad_daily', {
  id: uuid('id').primaryKey().defaultRandom(), tenantId: uuid('tenant_id').notNull().references(() => tenants.id), platform: text('platform').notNull(), source: text('source').$type<'api' | 'planilha'>().notNull(), accountId: text('account_id').notNull().default(''),
  campaignKey: text('campaign_key').notNull(), campaign: text('campaign').notNull(), ad: text('ad').notNull().default(''), day: date('day', { mode: 'string' }).notNull(), resultType: text('result_type').notNull(),
  spendCents: num('spend_cents').notNull(), impressions: num('impressions').notNull(), clicks: num('clicks').notNull(), results: num('results').notNull(), createdAt: at('created_at').notNull().defaultNow(),
}, (t) => ({ idx: index('mkt_ad_daily_day_idx').on(t.tenantId, t.day, t.platform) }));
export const adLinks = pgTable('mkt_ad_links', { tenantId: uuid('tenant_id').notNull().references(() => tenants.id), platform: text('platform').notNull(), campaignKey: text('campaign_key').notNull(), campaignId: uuid('campaign_id').notNull().references(() => campaigns.id) }, (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.platform, t.campaignKey] }) }));
export const adSettings = pgTable('mkt_ad_settings', { tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id), monthlyBudgetCents: num('monthly_budget_cents'), targetCprCents: num('target_cpr_cents'), updatedBy: uuid('updated_by').references(() => users.id), updatedAt: at('updated_at').notNull().defaultNow() });
