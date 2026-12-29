-- Cartões dos quadros: checklist completo também no Marketing, evidências (arquivos e vínculos) e setores marcados.
-- Reverter: DROP TABLE card_sector_marks, card_links; ALTER TABLE work_files DROP COLUMN mkt_card_id; ALTER TABLE mkt_cards DROP COLUMN checklist;
ALTER TABLE "mkt_cards" ADD COLUMN IF NOT EXISTS "checklist" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "work_files" ADD COLUMN IF NOT EXISTS "mkt_card_id" uuid REFERENCES "mkt_cards"("id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_files_mkt_idx" ON "work_files" ("tenant_id", "mkt_card_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "card_links" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "card_type" text NOT NULL,
  "card_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "url" text,
  "target_id" uuid,
  "label" text NOT NULL,
  "note" text,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "removed_by" uuid REFERENCES "users"("id"),
  "removed_at" timestamptz,
  CONSTRAINT "card_links_type_ck" CHECK ("card_type" in ('tarefa','mkt')),
  CONSTRAINT "card_links_kind_ck" CHECK ("kind" in ('url','oportunidade','tarefa','mkt')),
  CONSTRAINT "card_links_target_ck" CHECK (("kind" = 'url' and "url" is not null) or ("kind" <> 'url' and "target_id" is not null))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "card_links_card_idx" ON "card_links" ("tenant_id", "card_type", "card_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "card_links_target_uq" ON "card_links" ("card_type", "card_id", "kind", "target_id") WHERE "removed_at" IS NULL AND "target_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "card_sector_marks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "card_type" text NOT NULL,
  "card_id" uuid NOT NULL,
  "board" text NOT NULL,
  "reason" text,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "removed_by" uuid REFERENCES "users"("id"),
  "removed_at" timestamptz,
  CONSTRAINT "card_sector_marks_type_ck" CHECK ("card_type" in ('tarefa','mkt')),
  CONSTRAINT "card_sector_marks_board_ck" CHECK ("board" in ('comercial','sucesso_cliente','produto','marketing'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "card_sector_marks_uq" ON "card_sector_marks" ("card_type", "card_id", "board") WHERE "removed_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "card_sector_marks_board_idx" ON "card_sector_marks" ("tenant_id", "board") WHERE "removed_at" IS NULL;
