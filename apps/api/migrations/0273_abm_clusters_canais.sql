-- ABM fase 2: clusters, ficha ABM da conta, evidências, catálogo de canais e trilha. Só tabelas novas.
-- Reverter: DROP TABLE abm_change_log, abm_channels, abm_evidences, abm_account_profiles, abm_account_clusters, abm_clusters;
CREATE TABLE IF NOT EXISTS "abm_clusters" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "name" text NOT NULL,
  "problem" text,
  "active" boolean DEFAULT true NOT NULL,
  "sort" integer DEFAULT 0 NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "abm_clusters_uq" ON "abm_clusters" ("tenant_id", lower("name"));

CREATE TABLE IF NOT EXISTS "abm_account_clusters" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "contact_id" uuid NOT NULL REFERENCES "contacts"("id"),
  "cluster_id" uuid NOT NULL REFERENCES "abm_clusters"("id"),
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "abm_account_clusters_uq" ON "abm_account_clusters" ("contact_id", "cluster_id");
CREATE INDEX IF NOT EXISTS "abm_account_clusters_idx" ON "abm_account_clusters" ("tenant_id", "cluster_id");

CREATE TABLE IF NOT EXISTS "abm_account_profiles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "contact_id" uuid NOT NULL REFERENCES "contacts"("id"),
  "hypothesis" text,
  "potential_revenue_cents" bigint,
  "portfolio" text,
  "next_action" text,
  "next_action_on" date,
  "updated_by" uuid REFERENCES "users"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "row_version" integer DEFAULT 1 NOT NULL,
  CONSTRAINT "abm_account_profiles_rev_ck" CHECK ("potential_revenue_cents" is null or "potential_revenue_cents" >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "abm_account_profiles_uq" ON "abm_account_profiles" ("tenant_id", "contact_id");

CREATE TABLE IF NOT EXISTS "abm_evidences" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "contact_id" uuid NOT NULL REFERENCES "contacts"("id"),
  "origin" text NOT NULL,
  "url" text,
  "observed_on" date NOT NULL,
  "note" text NOT NULL,
  "validation" text DEFAULT 'hipotese' NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "archived_at" timestamp with time zone,
  "archived_by" uuid REFERENCES "users"("id"),
  CONSTRAINT "abm_evidences_val_ck" CHECK ("validation" in ('hipotese','em_validacao','validada')),
  CONSTRAINT "abm_evidences_url_ck" CHECK ("url" is null or "url" ~ '^https?://')
);
CREATE INDEX IF NOT EXISTS "abm_evidences_idx" ON "abm_evidences" ("tenant_id", "contact_id");

CREATE TABLE IF NOT EXISTS "abm_channels" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "group" text NOT NULL,
  "name" text NOT NULL,
  "status" text DEFAULT 'em_avaliacao' NOT NULL,
  "owner_id" uuid REFERENCES "users"("id"),
  "audience" text,
  "format" text,
  "frequency" text,
  "kpi" text,
  "planned_cost_cents" bigint,
  "rules" text,
  "integration" text,
  "sort" integer DEFAULT 0 NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "row_version" integer DEFAULT 1 NOT NULL,
  CONSTRAINT "abm_channels_group_ck" CHECK ("group" in ('proprios','relacionamento','experiencia','pagos','conquistados')),
  CONSTRAINT "abm_channels_status_ck" CHECK ("status" in ('ativo','em_avaliacao','inativo')),
  CONSTRAINT "abm_channels_owner_ck" CHECK ("status" <> 'ativo' or "owner_id" is not null),
  CONSTRAINT "abm_channels_cost_ck" CHECK ("planned_cost_cents" is null or "planned_cost_cents" >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "abm_channels_uq" ON "abm_channels" ("tenant_id", lower("name"));

CREATE TABLE IF NOT EXISTS "abm_change_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "entity" text NOT NULL,
  "entity_id" uuid,
  "contact_id" uuid REFERENCES "contacts"("id"),
  "type" text NOT NULL,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "actor_id" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "abm_change_log_idx" ON "abm_change_log" ("tenant_id", "contact_id", "created_at");
CREATE INDEX IF NOT EXISTS "abm_change_log_entity_idx" ON "abm_change_log" ("tenant_id", "entity", "entity_id");
