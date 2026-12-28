-- ABM fase 5: investimento e retorno da play do trimestre. A play é dimensão analítica do orçamento: estima, aloca dentro
-- de lançamentos existentes (sem reserva nem aumento de verba), vincula fatos financeiros por parcela e atribui retorno com evidência.
-- Reverter: DROP TABLE abm_qplay_attributions, abm_qplay_cost_links, abm_qplay_allocations, abm_qplay_estimates; ALTER TABLE abm_quarter_plays DROP COLUMN zero_cost_validated_by, DROP COLUMN zero_cost_validated_at;
ALTER TABLE "abm_quarter_plays" ADD COLUMN IF NOT EXISTS "zero_cost_validated_by" uuid REFERENCES "users"("id");
ALTER TABLE "abm_quarter_plays" ADD COLUMN IF NOT EXISTS "zero_cost_validated_at" timestamp with time zone;

CREATE TABLE IF NOT EXISTS "abm_qplay_estimates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "quarter_play_id" uuid NOT NULL REFERENCES "abm_quarter_plays"("id"),
  "description" text NOT NULL,
  "competence" text NOT NULL,
  "qty" integer DEFAULT 1 NOT NULL,
  "unit_cents" bigint NOT NULL,
  "cost_center_id" uuid NOT NULL REFERENCES "cost_centers"("id"),
  "account_id" uuid NOT NULL REFERENCES "budget_accounts"("id"),
  "line_id" uuid REFERENCES "budget_lines"("id"),
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone,
  CONSTRAINT "abm_qplay_estimates_ck" CHECK ("qty" > 0 and "unit_cents" >= 0 and "competence" ~ '^\d{4}-\d{2}$')
);
CREATE INDEX IF NOT EXISTS "abm_qplay_estimates_idx" ON "abm_qplay_estimates" ("tenant_id","quarter_play_id");

CREATE TABLE IF NOT EXISTS "abm_qplay_allocations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "quarter_play_id" uuid NOT NULL REFERENCES "abm_quarter_plays"("id"),
  "line_id" uuid NOT NULL REFERENCES "budget_lines"("id"),
  "cap_cents" bigint NOT NULL,
  "status" text DEFAULT 'proposta' NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "note" text,
  "requested_by" uuid REFERENCES "users"("id"),
  "requested_at" timestamp with time zone DEFAULT now() NOT NULL,
  "decided_by" uuid REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "decision_note" text,
  CONSTRAINT "abm_qplay_allocations_ck" CHECK ("cap_cents" >= 0 and "status" in ('proposta','aprovada','cancelada'))
);
CREATE INDEX IF NOT EXISTS "abm_qplay_allocations_idx" ON "abm_qplay_allocations" ("tenant_id","line_id","status");

CREATE TABLE IF NOT EXISTS "abm_qplay_cost_links" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "quarter_play_id" uuid NOT NULL REFERENCES "abm_quarter_plays"("id"),
  "fact_type" text NOT NULL,
  "fact_id" uuid NOT NULL,
  "share_cents" bigint NOT NULL,
  "criterion" text NOT NULL,
  "status" text DEFAULT 'ativo' NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "reverted_by" uuid REFERENCES "users"("id"),
  "reverted_at" timestamp with time zone,
  "revert_reason" text,
  CONSTRAINT "abm_qplay_cost_links_ck" CHECK ("share_cents" > 0 and "fact_type" in ('reserva','despesa','pagamento') and "status" in ('ativo','revertido'))
);
CREATE INDEX IF NOT EXISTS "abm_qplay_cost_links_fact_idx" ON "abm_qplay_cost_links" ("tenant_id","fact_type","fact_id","status");
CREATE INDEX IF NOT EXISTS "abm_qplay_cost_links_play_idx" ON "abm_qplay_cost_links" ("tenant_id","quarter_play_id");

CREATE TABLE IF NOT EXISTS "abm_qplay_attributions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "quarter_play_id" uuid NOT NULL REFERENCES "abm_quarter_plays"("id"),
  "opportunity_id" uuid NOT NULL REFERENCES "opportunities"("id"),
  "kind" text NOT NULL,
  "share_pct" integer NOT NULL,
  "event_on" date NOT NULL,
  "evidence" text NOT NULL,
  "revenue_cents" bigint,
  "variable_cost_cents" bigint,
  "revenue_period" text,
  "status" text DEFAULT 'informado' NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "reviewed_by" uuid REFERENCES "users"("id"),
  "reviewed_at" timestamp with time zone,
  "review_note" text,
  CONSTRAINT "abm_qplay_attributions_ck" CHECK ("share_pct" between 1 and 100 and "kind" in ('originada','influenciada') and "status" in ('informado','validado','devolvido','cancelado')
    and ("revenue_cents" is null or "revenue_cents" >= 0) and ("variable_cost_cents" is null or "variable_cost_cents" >= 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS "abm_qplay_attributions_uq" ON "abm_qplay_attributions" ("quarter_play_id","opportunity_id") WHERE "status" <> 'cancelado';
CREATE INDEX IF NOT EXISTS "abm_qplay_attributions_opp_idx" ON "abm_qplay_attributions" ("tenant_id","opportunity_id");
