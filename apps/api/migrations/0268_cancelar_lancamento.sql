-- Cancelar lançamento aprovado: sai das telas e dos saldos (deleted_at), com motivo e autor guardados.
-- Só acrescenta colunas.
ALTER TABLE "budget_lines" ADD COLUMN IF NOT EXISTS "cancelled_at" timestamptz;
ALTER TABLE "budget_lines" ADD COLUMN IF NOT EXISTS "cancelled_by" uuid REFERENCES "users"("id");
ALTER TABLE "budget_lines" ADD COLUMN IF NOT EXISTS "cancel_reason" text;
