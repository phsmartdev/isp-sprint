CREATE TABLE IF NOT EXISTS "rep_sources" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "name" text NOT NULL,
  "kind" text NOT NULL,
  "site_url" text,
  "feed_url" text,
  "method" text,
  "every_hours" integer DEFAULT 4 NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "etag" text,
  "last_modified" text,
  "next_at" timestamp with time zone DEFAULT now() NOT NULL,
  "running_until" timestamp with time zone,
  "last_attempt_at" timestamp with time zone,
  "last_success_at" timestamp with time zone,
  "last_error" text,
  "error_kind" text,
  "failures" integer DEFAULT 0 NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rep_sources_due_idx" ON "rep_sources" ("next_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rep_sources_tenant_idx" ON "rep_sources" ("tenant_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rep_groups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "name" text NOT NULL,
  "brand" text NOT NULL,
  "scope" text NOT NULL,
  "entity_id" uuid REFERENCES "mkt_digital_entities"("id") ON DELETE SET NULL,
  "main" text NOT NULL,
  "variations" text[] DEFAULT '{}'::text[] NOT NULL,
  "context" text[] DEFAULT '{}'::text[] NOT NULL,
  "excluded" text[] DEFAULT '{}'::text[] NOT NULL,
  "strict" boolean DEFAULT false NOT NULL,
  "category" text,
  "priority" text DEFAULT 'media' NOT NULL,
  "source_kinds" text[] DEFAULT '{}'::text[] NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rep_groups_tenant_idx" ON "rep_groups" ("tenant_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rep_seen" (
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "url_key" text NOT NULL,
  "source_id" uuid REFERENCES "rep_sources"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "text" text,
  "kind" text NOT NULL,
  "published_at" timestamp with time zone,
  "seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "dropped" jsonb DEFAULT '[]'::jsonb NOT NULL,
  PRIMARY KEY ("tenant_id","url_key")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rep_seen_at_idx" ON "rep_seen" ("tenant_id","seen_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rep_mentions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "source_id" uuid REFERENCES "rep_sources"("id") ON DELETE SET NULL,
  "source_name" text NOT NULL,
  "kind" text NOT NULL,
  "url_key" text NOT NULL,
  "url" text,
  "title" text NOT NULL,
  "title_key" text[] DEFAULT '{}'::text[] NOT NULL,
  "cluster_id" uuid NOT NULL,
  "day" date NOT NULL,
  "published_at" timestamp with time zone,
  "found_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "rep_mentions_uq" ON "rep_mentions" ("tenant_id","url_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rep_mentions_day_idx" ON "rep_mentions" ("tenant_id","day");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rep_mentions_cluster_idx" ON "rep_mentions" ("cluster_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rep_hits" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "mention_id" uuid NOT NULL REFERENCES "rep_mentions"("id") ON DELETE CASCADE,
  "brand" text NOT NULL,
  "scope" text NOT NULL,
  "group_name" text NOT NULL,
  "terms" text[] DEFAULT '{}'::text[] NOT NULL,
  "excerpt" text NOT NULL,
  "lead" boolean DEFAULT true NOT NULL,
  "sentiment" text NOT NULL,
  "relevance" text NOT NULL,
  "category" text NOT NULL,
  "risk" text NOT NULL,
  "reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "state" text DEFAULT 'nova' NOT NULL,
  "owner_id" uuid REFERENCES "users"("id"),
  "note" text,
  "topic" text,
  "reviewed_by" uuid REFERENCES "users"("id"),
  "reviewed_at" timestamp with time zone,
  "closed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "rep_hits_uq" ON "rep_hits" ("mention_id","brand");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rep_hits_brand_idx" ON "rep_hits" ("tenant_id","brand");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rep_hits_state_idx" ON "rep_hits" ("tenant_id","state");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rep_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "hit_id" uuid NOT NULL REFERENCES "rep_hits"("id") ON DELETE CASCADE,
  "actor_id" uuid REFERENCES "users"("id"),
  "text" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rep_events_idx" ON "rep_events" ("hit_id","created_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rep_settings" (
  "tenant_id" uuid PRIMARY KEY NOT NULL REFERENCES "tenants"("id"),
  "ignored_domains" text[] DEFAULT '{}'::text[] NOT NULL,
  "positive" text[] DEFAULT '{}'::text[] NOT NULL,
  "negative" text[] DEFAULT '{}'::text[] NOT NULL,
  "risk" text[] DEFAULT '{}'::text[] NOT NULL,
  "rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "last_email_at" timestamp with time zone,
  "alerts_at" timestamp with time zone,
  "summary_week" text,
  "social_at" timestamp with time zone,
  "seeded_at" timestamp with time zone
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mkt_alerts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "rule" text NOT NULL,
  "origin" text NOT NULL,
  "key" text NOT NULL,
  "severity" text NOT NULL,
  "title" text NOT NULL,
  "detail" text,
  "link" text NOT NULL,
  "occurrences" integer DEFAULT 1 NOT NULL,
  "state" text DEFAULT 'aberto' NOT NULL,
  "owner_id" uuid REFERENCES "users"("id"),
  "first_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_at" timestamp with time zone DEFAULT now() NOT NULL,
  "emailed_at" timestamp with time zone,
  "closed_at" timestamp with time zone
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mkt_alerts_open_uq" ON "mkt_alerts" ("tenant_id","rule","key") WHERE state <> 'tratado';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mkt_alerts_idx" ON "mkt_alerts" ("tenant_id","state","last_at");
