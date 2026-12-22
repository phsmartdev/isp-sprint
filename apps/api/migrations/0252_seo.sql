ALTER TABLE "integrations" DROP CONSTRAINT IF EXISTS "integrations_kind_ck";--> statement-breakpoint
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_kind_ck" CHECK ("kind" in ('ixc','zapi','zapsign','glpi','whatsapp','meta','site','youtube','zenith','openai','anthropic','wordpress','ga4','pagespeed'));--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "seo_sites" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "host" text NOT NULL,
  "brand" text NOT NULL,
  "sc_property" text NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "weights" jsonb,
  "important" text[] DEFAULT '{}'::text[] NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "seo_sites_uq" ON "seo_sites" ("tenant_id","host");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "seo_runs" (
  "site_id" uuid NOT NULL REFERENCES "seo_sites"("id") ON DELETE CASCADE,
  "source" text NOT NULL,
  "next_at" timestamp with time zone DEFAULT now() NOT NULL,
  "running_until" timestamp with time zone,
  "last_attempt_at" timestamp with time zone,
  "last_success_at" timestamp with time zone,
  "last_error" text,
  "error_kind" text,
  "failures" integer DEFAULT 0 NOT NULL,
  "detail" text,
  PRIMARY KEY ("site_id","source")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "seo_runs_due_idx" ON "seo_runs" ("next_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "seo_search" (
  "site_id" uuid NOT NULL REFERENCES "seo_sites"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "day" date NOT NULL,
  "key" text NOT NULL,
  "device" text NOT NULL,
  "country" text NOT NULL,
  "clicks" integer NOT NULL,
  "impressions" integer NOT NULL,
  "position_sum" double precision NOT NULL,
  PRIMARY KEY ("site_id","kind","day","key","device","country")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "seo_search_key_idx" ON "seo_search" ("site_id","kind","key","day");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "seo_query_pages" (
  "site_id" uuid NOT NULL REFERENCES "seo_sites"("id") ON DELETE CASCADE,
  "query" text NOT NULL,
  "path" text NOT NULL,
  "clicks" integer NOT NULL,
  "impressions" integer NOT NULL,
  "position" double precision NOT NULL,
  PRIMARY KEY ("site_id","query","path")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "seo_visits" (
  "site_id" uuid NOT NULL REFERENCES "seo_sites"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "day" date NOT NULL,
  "key" text NOT NULL,
  "device" text NOT NULL,
  "sessions" integer NOT NULL,
  "conversions" double precision NOT NULL,
  PRIMARY KEY ("site_id","kind","day","key","device")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "seo_keywords" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "site_id" uuid NOT NULL REFERENCES "seo_sites"("id") ON DELETE CASCADE,
  "term" text NOT NULL,
  "groups" text[] DEFAULT '{}'::text[] NOT NULL,
  "category" text,
  "solution" text,
  "intent" text DEFAULT 'indeterminada' NOT NULL,
  "location" text,
  "priority" text DEFAULT 'media' NOT NULL,
  "target_path" text,
  "active" boolean DEFAULT true NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "seo_keywords_uq" ON "seo_keywords" ("site_id","term");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "seo_pages" (
  "site_id" uuid NOT NULL REFERENCES "seo_sites"("id") ON DELETE CASCADE,
  "path" text NOT NULL,
  "facts" jsonb,
  "type" text,
  "published_on" date,
  "modified_on" date,
  "etag" text,
  "last_modified" text,
  "checked_at" timestamp with time zone,
  "index_state" text,
  "index_detail" text,
  "inspected_at" timestamp with time zone,
  "first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("site_id","path")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "seo_audits" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "site_id" uuid NOT NULL REFERENCES "seo_sites"("id") ON DELETE CASCADE,
  "score" integer,
  "areas" jsonb NOT NULL,
  "weights" jsonb NOT NULL,
  "pages_checked" integer NOT NULL,
  "pages_known" integer NOT NULL,
  "issues" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "seo_audits_idx" ON "seo_audits" ("site_id","created_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "seo_issues" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "site_id" uuid NOT NULL REFERENCES "seo_sites"("id") ON DELETE CASCADE,
  "code" text NOT NULL,
  "path" text NOT NULL,
  "evidence" text NOT NULL,
  "state" text DEFAULT 'aberto' NOT NULL,
  "first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "resolved_at" timestamp with time zone,
  "reopened" integer DEFAULT 0 NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "seo_issues_uq" ON "seo_issues" ("site_id","code","path");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "seo_speed" (
  "site_id" uuid NOT NULL REFERENCES "seo_sites"("id") ON DELETE CASCADE,
  "path" text NOT NULL,
  "device" text NOT NULL,
  "source" text NOT NULL,
  "day" date NOT NULL,
  "score" integer,
  "lcp" double precision,
  "inp" double precision,
  "cls" double precision,
  "fcp" double precision,
  "ttfb" double precision,
  "tips" jsonb DEFAULT '[]'::jsonb NOT NULL,
  PRIMARY KEY ("site_id","path","device","source","day")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mkt_action_links" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "origin" text NOT NULL,
  "origin_key" text NOT NULL,
  "card_id" uuid NOT NULL REFERENCES "mkt_cards"("id"),
  "baseline" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mkt_action_links_idx" ON "mkt_action_links" ("tenant_id","origin","origin_key","created_at");
