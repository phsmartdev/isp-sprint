import {pgTable,uuid,text,timestamp,integer,primaryKey} from 'drizzle-orm/pg-core';
import {tenants} from './schema';
import {digitalProfiles} from './marketingRegistry';
export const competitivePosts=pgTable('mkt_competitive_posts',{
 tenantId:uuid('tenant_id').notNull().references(()=>tenants.id),profileId:uuid('profile_id').notNull().references(()=>digitalProfiles.id,{onDelete:'cascade'}),externalId:text('external_id').notNull(),
 publishedAt:timestamp('published_at',{withTimezone:true}).notNull(),caption:text('caption').notNull(),format:text('format').notNull(),permalink:text('permalink').notNull(),
 likes:integer('likes'),comments:integer('comments'),coverUrl:text('cover_url'),collectedAt:timestamp('collected_at',{withTimezone:true}).notNull().defaultNow()
},t=>({pk:primaryKey({columns:[t.tenantId,t.profileId,t.externalId]})}));
