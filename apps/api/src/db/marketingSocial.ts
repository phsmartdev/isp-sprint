import { pgTable, uuid, text, timestamp, primaryKey } from 'drizzle-orm/pg-core';
import { tenants, users } from './schema';
export const socialConnections=pgTable('mkt_social_connections',{
 tenantId:uuid('tenant_id').notNull().references(()=>tenants.id),channel:text('channel').notNull(),
 profileId:text('profile_id').notNull(),profileUrl:text('profile_url').notNull(),apiVersion:text('api_version').notNull(),
 encryptedToken:text('encrypted_token').notNull(),configuredBy:uuid('configured_by').references(()=>users.id),lastAttemptAt:timestamp('last_attempt_at',{withTimezone:true}),lastSuccessAt:timestamp('last_success_at',{withTimezone:true}),lastError:text('last_error'),// Precisão de milissegundos: este campo é comparado com Date do JavaScript para reivindicar a coleta.
 updatedAt:timestamp('updated_at',{withTimezone:true,precision:3}).notNull().defaultNow(),
},t=>({pk:primaryKey({columns:[t.tenantId,t.channel,t.profileId]})}));

import { jsonb, foreignKey, index } from 'drizzle-orm/pg-core';
export const metaContent=pgTable('mkt_meta_content',{
 tenantId:uuid('tenant_id').notNull(),channel:text('channel').notNull(),profileId:text('profile_id').notNull(),
 kind:text('kind').notNull(),externalId:text('external_id').notNull(),parentId:text('parent_id'),
 publishedAt:timestamp('published_at',{withTimezone:true}),text:text('text'),permalink:text('permalink'),format:text('format'),
 metrics:jsonb('metrics').$type<Record<string,number>>().notNull().default({}),collectedAt:timestamp('collected_at',{withTimezone:true}).notNull().defaultNow(),
 detailAt:timestamp('detail_at',{withTimezone:true}),
},t=>({pk:primaryKey({columns:[t.tenantId,t.channel,t.profileId,t.kind,t.externalId]}),connection:foreignKey({columns:[t.tenantId,t.channel,t.profileId],foreignColumns:[socialConnections.tenantId,socialConnections.channel,socialConnections.profileId]}).onDelete('cascade'),dateIdx:index('mkt_meta_content_date_idx').on(t.tenantId,t.channel,t.profileId,t.publishedAt)}));
export const metaCollectionState=pgTable('mkt_meta_collection_state',{
 tenantId:uuid('tenant_id').notNull(),channel:text('channel').notNull(),profileId:text('profile_id').notNull(),stream:text('stream').notNull(),
 cursor:text('cursor'),status:text('status').notNull(),attemptedAt:timestamp('attempted_at',{withTimezone:true}).notNull(),successAt:timestamp('success_at',{withTimezone:true}),
},t=>({pk:primaryKey({columns:[t.tenantId,t.channel,t.profileId,t.stream]}),connection:foreignKey({columns:[t.tenantId,t.channel,t.profileId],foreignColumns:[socialConnections.tenantId,socialConnections.channel,socialConnections.profileId]}).onDelete('cascade')}));
