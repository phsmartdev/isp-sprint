import { pgTable, uuid, text, integer, timestamp, jsonb, date, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { tenants, users, mktCards } from './schema';
export const studioEntries=pgTable('mkt_studio_entries',{
 id:uuid('id').primaryKey().defaultRandom(),tenantId:uuid('tenant_id').notNull().references(()=>tenants.id),
 kind:text('kind').notNull(),audience:text('audience').notNull(),state:text('state').notNull().default('rascunho'),
 title:text('title').notNull(),description:text('description').notNull().default(''),channel:text('channel').notNull(),
 link:text('link'),scheduledOn:date('scheduled_on',{mode:'string'}),publishedOn:date('published_on',{mode:'string'}),
 taskId:uuid('task_id').references(()=>mktCards.id),ownerId:uuid('owner_id').notNull().references(()=>users.id),
 revision:integer('revision').notNull().default(1),position:integer('position').notNull().default(0),
 fileName:text('file_name'),fileMime:text('file_mime'),fileData:text('file_data'),
 reviewedBy:uuid('reviewed_by').references(()=>users.id),reviewNote:text('review_note'),
 updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>({idx:index('mkt_studio_entries_tenant_idx').on(t.tenantId,t.kind,t.state)}));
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
 metric:text('metric').notNull(),value:integer('value').notNull(),source:text('source').notNull(),method:text('method').notNull(),
 actorId:uuid('actor_id').notNull().references(()=>users.id),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>({uq:uniqueIndex('mkt_studio_metrics_uq').on(t.tenantId,t.channel,t.profile,t.scope,t.startOn,t.endOn,t.metric),idx:index('mkt_studio_metrics_tenant_idx').on(t.tenantId,t.channel,t.endOn)}));
