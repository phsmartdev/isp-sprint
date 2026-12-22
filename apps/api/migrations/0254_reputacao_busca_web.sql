ALTER TABLE "rep_sources" ADD COLUMN IF NOT EXISTS "auto" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "rep_sources" ADD COLUMN IF NOT EXISTS "searched" text;
--> statement-breakpoint
ALTER TABLE "rep_settings" ADD COLUMN IF NOT EXISTS "removed_hosts" text[] DEFAULT '{}'::text[] NOT NULL;
--> statement-breakpoint
INSERT INTO "rep_sources" ("tenant_id","name","kind","method") SELECT t."tenant_id", 'Busca na web', 'busca', 'web' FROM "rep_settings" t WHERE t."seeded_at" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "rep_sources" s WHERE s."tenant_id" = t."tenant_id" AND s."method" = 'web');
--> statement-breakpoint
UPDATE "rep_groups" SET "variations" = array_append("variations", 'Grupo BK'), "excluded" = "excluded" || ARRAY['Burger King','Zamp'] WHERE "scope" = 'proprio' AND "main" = 'BKT' AND NOT ('Grupo BK' = ANY("variations"));
--> statement-breakpoint
UPDATE "rep_groups" SET "variations" = array_append("variations", 'UPNET Soluções') WHERE "scope" = 'proprio' AND "main" = 'UPNET' AND NOT ('UPNET Soluções' = ANY("variations"));
