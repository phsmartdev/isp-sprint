CREATE TABLE IF NOT EXISTS "mkt_access_links" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "token" text NOT NULL,
  "label" text NOT NULL,
  "audience" text NOT NULL,
  "mode" text NOT NULL,
  "email_domain" text,
  "entry_ids" uuid[],
  "is_main" boolean DEFAULT false NOT NULL,
  "expires_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "created_by" uuid NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mkt_access_links_token_uq" ON "mkt_access_links" ("token");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mkt_access_links_tenant_idx" ON "mkt_access_links" ("tenant_id","created_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mkt_access_visitors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "link_id" uuid NOT NULL REFERENCES "mkt_access_links"("id") ON DELETE CASCADE,
  "identity" text NOT NULL,
  "name" text NOT NULL,
  "email" text,
  "org" text NOT NULL,
  "sessions" text[] DEFAULT '{}'::text[] NOT NULL,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mkt_access_visitors_identity_uq" ON "mkt_access_visitors" ("link_id","identity");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mkt_access_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "link_id" uuid NOT NULL REFERENCES "mkt_access_links"("id") ON DELETE CASCADE,
  "visitor_id" uuid REFERENCES "mkt_access_visitors"("id") ON DELETE CASCADE,
  "entry_id" uuid REFERENCES "mkt_studio_entries"("id") ON DELETE CASCADE,
  "revision" integer,
  "kind" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mkt_access_events_link_idx" ON "mkt_access_events" ("tenant_id","link_id","created_at");
