import { integer, jsonb, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tenants, users } from './schema';

export type BioBlockKind = 'apresentacao' | 'destaque' | 'links' | 'ultimas_publicacoes' | 'videos' | 'podcast' | 'redes_sociais' | 'newsletter';
export type BioImage = { name: string; mime: string; data: string };
export type BioPageBlock = { key: string; block: BioBlockKind; title: string; description: string; link: string; button: string; hidden: boolean; from: string | null; until: string | null; image: BioImage | null };
/** Rascunho único da página da Bio. Editar não mexe no que está no ar; publicar grava tudo de uma vez em mkt_studio_entries. */
export const bioPages = pgTable('mkt_bio_pages', { tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id), blocks: jsonb('blocks').$type<BioPageBlock[]>().notNull().default([]), version: integer('version').notNull().default(1), updatedBy: uuid('updated_by').references(() => users.id), updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), publishedVersion: integer('published_version'), publishedAt: timestamp('published_at', { withTimezone: true }), publishedBy: uuid('published_by').references(() => users.id) });
