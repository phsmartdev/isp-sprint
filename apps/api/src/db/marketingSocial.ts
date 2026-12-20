import { pgTable, uuid, text, timestamp, primaryKey } from 'drizzle-orm/pg-core';
import { tenants } from './schema';
export const socialConnections=pgTable('mkt_social_connections',{
 tenantId:uuid('tenant_id').notNull().references(()=>tenants.id),channel:text('channel').notNull(),
 profileId:text('profile_id').notNull(),profileUrl:text('profile_url').notNull(),apiVersion:text('api_version').notNull(),
 encryptedToken:text('encrypted_token').notNull(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>({pk:primaryKey({columns:[t.tenantId,t.channel]})}));
