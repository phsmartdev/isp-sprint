CREATE TABLE IF NOT EXISTS "mkt_studio_media" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "entry_id" uuid NOT NULL REFERENCES "mkt_studio_entries"("id") ON DELETE CASCADE,
  "position" integer DEFAULT 0 NOT NULL,
  "file_name" text NOT NULL,
  "file_mime" text NOT NULL,
  "file_data" text NOT NULL,
  "actor_id" uuid NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mkt_studio_media_entry_idx" ON "mkt_studio_media" ("tenant_id","entry_id","position");--> statement-breakpoint
ALTER TABLE "mkt_studio_entries" ADD COLUMN IF NOT EXISTS "campaign_id" uuid REFERENCES "campaigns"("id");--> statement-breakpoint
ALTER TABLE "mkt_studio_entries" ADD COLUMN IF NOT EXISTS "hidden" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mkt_studio_entries" ADD COLUMN IF NOT EXISTS "display_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mkt_studio_entries" ADD COLUMN IF NOT EXISTS "display_until" timestamp with time zone;
