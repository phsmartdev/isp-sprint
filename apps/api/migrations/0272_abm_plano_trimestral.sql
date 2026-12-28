-- ABM: plano trimestral, contas-alvo do trimestre e trilha. Só cria tabelas novas; nada existente muda.
-- Reverter: DROP TABLE abm_quarter_events, abm_quarter_accounts, abm_quarter_plans;
CREATE TABLE IF NOT EXISTS "abm_quarter_plans" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "year" integer NOT NULL,
  "quarter" integer NOT NULL,
  "starts_on" date NOT NULL,
  "ends_on" date NOT NULL,
  "status" text DEFAULT 'rascunho' NOT NULL,
  "objective" text,
  "owner_id" uuid NOT NULL REFERENCES "users"("id"),
  "capacity" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "bands" jsonb,
  "approved_by" uuid REFERENCES "users"("id"),
  "approved_at" timestamp with time zone,
  "closed_by" uuid REFERENCES "users"("id"),
  "closed_at" timestamp with time zone,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "row_version" integer DEFAULT 1 NOT NULL,
  CONSTRAINT "abm_quarter_plans_q_ck" CHECK ("quarter" between 1 and 4),
  CONSTRAINT "abm_quarter_plans_status_ck" CHECK ("status" in ('rascunho','aprovado','em_execucao','encerrado'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "abm_quarter_plans_uq" ON "abm_quarter_plans" ("tenant_id","year","quarter");

CREATE TABLE IF NOT EXISTS "abm_quarter_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "plan_id" uuid NOT NULL REFERENCES "abm_quarter_plans"("id"),
  "contact_id" uuid NOT NULL REFERENCES "contacts"("id"),
  "justification" text,
  "selected_by" uuid REFERENCES "users"("id"),
  "selected_at" timestamp with time zone DEFAULT now() NOT NULL,
  "tier_override" integer,
  "tier_override_reason" text,
  "frozen" jsonb,
  "removed_at" timestamp with time zone,
  "removed_by" uuid REFERENCES "users"("id"),
  "removed_reason" text,
  CONSTRAINT "abm_quarter_accounts_tier_ck" CHECK ("tier_override" is null or "tier_override" between 1 and 3)
);
CREATE UNIQUE INDEX IF NOT EXISTS "abm_quarter_accounts_uq" ON "abm_quarter_accounts" ("plan_id","contact_id") WHERE "removed_at" IS NULL;
CREATE INDEX IF NOT EXISTS "abm_quarter_accounts_idx" ON "abm_quarter_accounts" ("tenant_id","contact_id");

CREATE TABLE IF NOT EXISTS "abm_quarter_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "plan_id" uuid NOT NULL REFERENCES "abm_quarter_plans"("id"),
  "contact_id" uuid REFERENCES "contacts"("id"),
  "type" text NOT NULL,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "actor_id" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "abm_quarter_events_idx" ON "abm_quarter_events" ("tenant_id","plan_id","created_at");
