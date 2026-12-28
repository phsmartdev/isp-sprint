-- ABM fase 3: play do trimestre (modelo da biblioteca executado nas contas-alvo de um plano), contas participantes
-- e o vínculo de cada execução por conta. Só cria tabelas e uma coluna opcional.
-- Reverter: ALTER TABLE abm_play_runs DROP COLUMN quarter_play_id; DROP TABLE abm_quarter_play_accounts, abm_quarter_plays;
CREATE TABLE IF NOT EXISTS "abm_quarter_plays" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "plan_id" uuid NOT NULL REFERENCES "abm_quarter_plans"("id"),
  "play_id" uuid NOT NULL REFERENCES "abm_plays"("id"),
  "play_version" integer NOT NULL,
  "title" text NOT NULL,
  "market" text DEFAULT 'ambos' NOT NULL,
  "cluster_id" uuid REFERENCES "abm_clusters"("id"),
  "owner_id" uuid REFERENCES "users"("id"),
  "validator_id" uuid REFERENCES "users"("id"),
  "start_on" date,
  "deadline_on" date,
  "status" text DEFAULT 'rascunho' NOT NULL,
  "status_reason" text,
  "measurement" jsonb NOT NULL,
  "approved_by" uuid REFERENCES "users"("id"),
  "approved_at" timestamp with time zone,
  "started_at" timestamp with time zone,
  "closed_at" timestamp with time zone,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "row_version" integer DEFAULT 1 NOT NULL,
  CONSTRAINT "abm_quarter_plays_status_ck" CHECK ("status" in ('rascunho','revisao','aprovado','agendado','em_execucao','pausado','concluido','cancelado')),
  CONSTRAINT "abm_quarter_plays_market_ck" CHECK ("market" in ('B2G','B2B','ambos'))
);
CREATE INDEX IF NOT EXISTS "abm_quarter_plays_idx" ON "abm_quarter_plays" ("tenant_id","plan_id","status");

CREATE TABLE IF NOT EXISTS "abm_quarter_play_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "quarter_play_id" uuid NOT NULL REFERENCES "abm_quarter_plays"("id"),
  "contact_id" uuid NOT NULL REFERENCES "contacts"("id"),
  "run_id" uuid REFERENCES "abm_play_runs"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "abm_quarter_play_accounts_uq" ON "abm_quarter_play_accounts" ("quarter_play_id","contact_id");
CREATE INDEX IF NOT EXISTS "abm_quarter_play_accounts_contact_idx" ON "abm_quarter_play_accounts" ("tenant_id","contact_id");

ALTER TABLE "abm_play_runs" ADD COLUMN IF NOT EXISTS "quarter_play_id" uuid REFERENCES "abm_quarter_plays"("id");
