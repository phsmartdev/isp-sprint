import {jsonb, boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './schema';

export const digitalEntities=pgTable('mkt_digital_entities',{
 id:uuid('id').primaryKey().defaultRandom(),tenantId:uuid('tenant_id').notNull().references(()=>tenants.id),
 scope:text('scope').notNull(),name:text('name').notNull(),website:text('website'),segment:text('segment').notNull().default(''),region:text('region').notNull().default(''),
 active:boolean('active').notNull().default(true),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
});
export const digitalProfiles=pgTable('mkt_digital_profiles',{
 id:uuid('id').primaryKey().defaultRandom(),tenantId:uuid('tenant_id').notNull().references(()=>tenants.id),
 entityId:uuid('entity_id').notNull().references(()=>digitalEntities.id),channel:text('channel').notNull(),name:text('name').notNull(),profileUrl:text('profile_url').notNull(),profileId:text('profile_id'),
 active:boolean('active').notNull().default(true),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
 lastCollectAt:timestamp('last_collect_at',{withTimezone:true}),lastCollectStatus:text('last_collect_status'),lastCollectMessage:text('last_collect_message'),lastCollectIssues:jsonb('last_collect_issues').$type<{metrics:string[];reason:string}[]>().notNull().default([]),
});
