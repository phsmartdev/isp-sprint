CREATE TABLE IF NOT EXISTS "mkt_ad_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "platform" text NOT NULL,
  "account_id" text NOT NULL,
  "name" text NOT NULL,
  "api_version" text NOT NULL,
  "encrypted_token" text NOT NULL,
  "snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "configured_by" uuid REFERENCES "users"("id"),
  "last_attempt_at" timestamp with time zone,
  "last_success_at" timestamp with time zone,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mkt_ad_accounts_uq" ON "mkt_ad_accounts" ("tenant_id","platform","account_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mkt_ad_daily" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "platform" text NOT NULL,
  "source" text NOT NULL,
  "account_id" text DEFAULT '' NOT NULL,
  "campaign_key" text NOT NULL,
  "campaign" text NOT NULL,
  "ad" text DEFAULT '' NOT NULL,
  "day" date NOT NULL,
  "result_type" text NOT NULL,
  "spend_cents" bigint NOT NULL,
  "impressions" bigint NOT NULL,
  "clicks" bigint NOT NULL,
  "results" bigint NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mkt_ad_daily_day_idx" ON "mkt_ad_daily" ("tenant_id","day","platform");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mkt_ad_links" (
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "platform" text NOT NULL,
  "campaign_key" text NOT NULL,
  "campaign_id" uuid NOT NULL REFERENCES "campaigns"("id"),
  PRIMARY KEY ("tenant_id","platform","campaign_key")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mkt_ad_settings" (
  "tenant_id" uuid PRIMARY KEY NOT NULL REFERENCES "tenants"("id"),
  "monthly_budget_cents" bigint,
  "target_cpr_cents" bigint,
  "updated_by" uuid REFERENCES "users"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "mkt_studio_entries" ADD COLUMN IF NOT EXISTS "abm_account_id" uuid REFERENCES "abm_accounts"("id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mkt_studio_entries_abm_idx" ON "mkt_studio_entries" ("tenant_id","abm_account_id");
