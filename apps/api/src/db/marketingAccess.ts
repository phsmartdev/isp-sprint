import { boolean, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { tenants, users } from './schema';
import { studioEntries } from './marketingStudio';

const at = (n: string) => timestamp(n, { withTimezone: true });
/** Link do Brand Hub: para quem é, se pede cadastro e quais materiais mostra (nulo = todos os liberados do público). */
export const accessLinks = pgTable('mkt_access_links', {
  id: uuid('id').primaryKey().defaultRandom(), tenantId: uuid('tenant_id').notNull().references(() => tenants.id), token: text('token').notNull(), label: text('label').notNull(),
  audience: text('audience').$type<'colaborador' | 'externo'>().notNull(), mode: text('mode').$type<'direto' | 'restrito'>().notNull(), emailDomain: text('email_domain'), entryIds: uuid('entry_ids').array(),
  isMain: boolean('is_main').notNull().default(false), expiresAt: at('expires_at'), revokedAt: at('revoked_at'), createdBy: uuid('created_by').notNull().references(() => users.id), createdAt: at('created_at').notNull().defaultNow(),
}, (t) => ({ uq: uniqueIndex('mkt_access_links_token_uq').on(t.token), idx: index('mkt_access_links_tenant_idx').on(t.tenantId, t.createdAt) }));
/** Quem se identificou num link restrito. Os dados são declarados pela pessoa; `sessions` guarda só o hash do cookie. */
export const accessVisitors = pgTable('mkt_access_visitors', {
  id: uuid('id').primaryKey().defaultRandom(), tenantId: uuid('tenant_id').notNull().references(() => tenants.id), linkId: uuid('link_id').notNull().references(() => accessLinks.id, { onDelete: 'cascade' }),
  identity: text('identity').notNull(), name: text('name').notNull(), email: text('email'), org: text('org').notNull(), sessions: text('sessions').array().notNull().default([]),
  revokedAt: at('revoked_at'), createdAt: at('created_at').notNull().defaultNow(), lastSeenAt: at('last_seen_at').notNull().defaultNow(),
}, (t) => ({ uq: uniqueIndex('mkt_access_visitors_identity_uq').on(t.linkId, t.identity) }));
export const accessEvents = pgTable('mkt_access_events', {
  id: uuid('id').primaryKey().defaultRandom(), tenantId: uuid('tenant_id').notNull().references(() => tenants.id), linkId: uuid('link_id').notNull().references(() => accessLinks.id, { onDelete: 'cascade' }),
  visitorId: uuid('visitor_id').references(() => accessVisitors.id, { onDelete: 'cascade' }), entryId: uuid('entry_id').references(() => studioEntries.id, { onDelete: 'cascade' }), revision: integer('revision'),
  kind: text('kind').$type<'acesso' | 'download'>().notNull(), createdAt: at('created_at').notNull().defaultNow(),
}, (t) => ({ idx: index('mkt_access_events_link_idx').on(t.tenantId, t.linkId, t.createdAt) }));
