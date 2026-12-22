import { pgTable, uuid, text, integer, boolean, timestamp, jsonb, date, index, uniqueIndex } from 'drizzle-orm/pg-core';
import type { MarketingClassification } from '@isp/domain';
import { tenants, users, mktCards, budgetExpenses, campaigns, abmAccounts } from './schema';
export const studioEntries=pgTable('mkt_studio_entries',{
 id:uuid('id').primaryKey().defaultRandom(),tenantId:uuid('tenant_id').notNull().references(()=>tenants.id),
 approvalStage:text('approval_stage').notNull().default('operacao'),traffic:jsonb('traffic').$type<{platform:string;objective:string;plannedCents:number;startOn:string;endOn:string;utmCampaign:string;budgetLineId:string|null}>(),
 bioDetails:jsonb('bio_details').$type<{block:string;buttonLabel:string}>(),
 classification:jsonb('classification').$type<MarketingClassification>(),
 kind:text('kind').notNull(),audience:text('audience').notNull(),state:text('state').notNull().default('rascunho'),
 title:text('title').notNull(),description:text('description').notNull().default(''),channel:text('channel').notNull(),
 link:text('link'),scheduledOn:date('scheduled_on',{mode:'string'}),publishedOn:date('published_on',{mode:'string'}),
 taskId:uuid('task_id').references(()=>mktCards.id),ownerId:uuid('owner_id').notNull().references(()=>users.id),
 supervisorId:uuid('supervisor_id').references(()=>users.id),managerId:uuid('manager_id').references(()=>users.id),
 revision:integer('revision').notNull().default(1),position:integer('position').notNull().default(0),
 campaignId:uuid('campaign_id').references(()=>campaigns.id),abmAccountId:uuid('abm_account_id').references(()=>abmAccounts.id),hidden:boolean('hidden').notNull().default(false),
 displayFrom:timestamp('display_from',{withTimezone:true}),displayUntil:timestamp('display_until',{withTimezone:true}),
 fileName:text('file_name'),fileMime:text('file_mime'),fileData:text('file_data'),
 reviewedBy:uuid('reviewed_by').references(()=>users.id),reviewNote:text('review_note'),
 updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>({idx:index('mkt_studio_entries_tenant_idx').on(t.tenantId,t.kind,t.state)}));
/** Imagens da pauta (carrossel) e capa do material. Só mudam enquanto a revisão é rascunho. */
export const studioMedia=pgTable('mkt_studio_media',{
 id:uuid('id').primaryKey().defaultRandom(),tenantId:uuid('tenant_id').notNull().references(()=>tenants.id),entryId:uuid('entry_id').notNull().references(()=>studioEntries.id,{onDelete:'cascade'}),
 position:integer('position').notNull().default(0),fileName:text('file_name').notNull(),fileMime:text('file_mime').notNull(),fileData:text('file_data').notNull(),
 actorId:uuid('actor_id').notNull().references(()=>users.id),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>({idx:index('mkt_studio_media_entry_idx').on(t.tenantId,t.entryId,t.position)}));
export const studioVersions=pgTable('mkt_studio_versions',{
 id:uuid('id').primaryKey().defaultRandom(),tenantId:uuid('tenant_id').notNull().references(()=>tenants.id),
 entryId:uuid('entry_id').notNull().references(()=>studioEntries.id),
 revision:integer('revision').notNull(),snapshot:jsonb('snapshot').notNull(),actorId:uuid('actor_id').notNull().references(()=>users.id),
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>({uq:uniqueIndex('mkt_studio_versions_uq').on(t.tenantId,t.entryId,t.revision)}));
export const studioMetrics=pgTable('mkt_studio_metrics',{
 id:uuid('id').primaryKey().defaultRandom(),tenantId:uuid('tenant_id').notNull().references(()=>tenants.id),
 channel:text('channel').notNull(),profile:text('profile').notNull(),scope:text('scope').notNull(),
 startOn:date('start_on',{mode:'string'}).notNull(),endOn:date('end_on',{mode:'string'}).notNull(),
 metric:text('metric').notNull(),basis:text('basis').notNull().default('periodo'),value:integer('value').notNull(),source:text('source').notNull(),method:text('method').notNull(),
 actorId:uuid('actor_id').notNull().references(()=>users.id),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>({uq:uniqueIndex('mkt_studio_metrics_uq').on(t.tenantId,t.channel,t.profile,t.scope,t.startOn,t.endOn,t.metric,t.method,t.basis),idx:index('mkt_studio_metrics_tenant_idx').on(t.tenantId,t.channel,t.endOn)}));

export const studioDecisions=pgTable('mkt_studio_decisions',{
 id:uuid('id').primaryKey().defaultRandom(),tenantId:uuid('tenant_id').notNull().references(()=>tenants.id),entryId:uuid('entry_id').notNull().references(()=>studioEntries.id),
 revision:integer('revision').notNull(),stage:text('stage').notNull(),action:text('action').notNull(),fromState:text('from_state').notNull(),toState:text('to_state').notNull(),
 actorId:uuid('actor_id').notNull().references(()=>users.id),actorName:text('actor_name').notNull(),note:text('note').notNull().default(''),
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>({idx:index('mkt_studio_decisions_entry_idx').on(t.tenantId,t.entryId,t.revision,t.createdAt)}));
export const trafficDaily=pgTable('mkt_traffic_daily',{
 id:uuid('id').primaryKey().defaultRandom(),tenantId:uuid('tenant_id').notNull().references(()=>tenants.id),entryId:uuid('entry_id').notNull().references(()=>studioEntries.id),
 expenseId:uuid('expense_id').references(()=>budgetExpenses.id),day:date('day',{mode:'string'}).notNull(),spendCents:integer('spend_cents').notNull(),impressions:integer('impressions').notNull(),clicks:integer('clicks').notNull(),results:integer('results'),source:text('source').notNull(),
 actorId:uuid('actor_id').notNull().references(()=>users.id),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>({uq:uniqueIndex('mkt_traffic_daily_uq').on(t.tenantId,t.entryId,t.day),expenseUq:uniqueIndex('mkt_traffic_expense_uq').on(t.tenantId,t.expenseId)}));
