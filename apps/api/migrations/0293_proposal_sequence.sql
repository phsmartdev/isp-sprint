-- ADR-151: numeração sequencial da proposta pelo modelo. A administração informa a última proposta gerada; o sistema
-- reserva a próxima ao gerar. Só vale (confirmada) quando a proposta é aprovada; reprovada ou perdida volta para a fila.
ALTER TABLE "proposal_templates" ADD COLUMN IF NOT EXISTS "seq_last" integer;
ALTER TABLE "proposal_templates" ADD COLUMN IF NOT EXISTS "seq_prefix" text;
ALTER TABLE "proposal_templates" ADD COLUMN IF NOT EXISTS "seq_digits" integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS "proposal_number_reservations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "template_id" uuid NOT NULL REFERENCES "proposal_templates"("id") ON DELETE CASCADE,
  "seq" integer NOT NULL,
  "number" text NOT NULL,
  "opportunity_id" uuid REFERENCES "opportunities"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'reservada',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "proposal_number_reservations_status_ck" CHECK ("status" IN ('reservada', 'confirmada', 'liberada'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "proposal_number_reservations_uq" ON "proposal_number_reservations" ("template_id", "seq");
CREATE INDEX IF NOT EXISTS "proposal_number_reservations_opp_idx" ON "proposal_number_reservations" ("opportunity_id");
