import { pgTable,uuid,text,integer,bigint,boolean,timestamp,primaryKey } from 'drizzle-orm/pg-core';
import { tenants } from './schema';
/** Transactional desired state + monotonic sequence per isolated destination. No private key or publication bytes in DB. */
export const marketingPublications=pgTable('mkt_publications',{
 tenantId:uuid('tenant_id').notNull().references(()=>tenants.id),target:text('target').notNull(),
 enabled:boolean('enabled').notNull().default(false),generation:integer('generation').notNull().default(0),
 deliveredGeneration:integer('delivered_generation').notNull().default(-1),
 sequence:bigint('sequence',{mode:'number'}).notNull().default(0),
 withdrawPending:boolean('withdraw_pending').notNull().default(false),
 nextAttemptAt:timestamp('next_attempt_at',{withTimezone:true}),
 lastDeliveryAt:timestamp('last_delivery_at',{withTimezone:true}),
 leaseExpiresAt:timestamp('lease_expires_at',{withTimezone:true}),
 lastError:text('last_error'),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()
},t=>({pk:primaryKey({columns:[t.tenantId,t.target]})}));
