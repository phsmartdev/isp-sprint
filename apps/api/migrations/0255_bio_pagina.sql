CREATE TABLE IF NOT EXISTS "mkt_bio_pages" (
  "tenant_id" uuid PRIMARY KEY NOT NULL REFERENCES "tenants"("id"),
  "blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "updated_by" uuid REFERENCES "users"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "published_version" integer,
  "published_at" timestamp with time zone,
  "published_by" uuid REFERENCES "users"("id")
);
