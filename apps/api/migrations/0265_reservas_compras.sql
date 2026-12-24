-- Fase 3 do orçamento: a compra aprovada reserva o saldo; a despesa nasce da compra; nota repetida é barrada.
CREATE TABLE IF NOT EXISTS "budget_reservations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "purchase_id" uuid NOT NULL REFERENCES "purchase_requests"("id"),
  "cost_center_id" uuid NOT NULL REFERENCES "cost_centers"("id"),
  "account_id" uuid NOT NULL REFERENCES "budget_accounts"("id"),
  "month" text NOT NULL,
  "amount_cents" bigint NOT NULL,
  "status" text NOT NULL DEFAULT 'ativa',
  "close_reason" text,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "closed_by" uuid REFERENCES "users"("id"),
  "closed_at" timestamptz,
  CONSTRAINT "budget_reservations_status_ck" CHECK ("status" IN ('ativa', 'encerrada', 'cancelada')),
  CONSTRAINT "budget_reservations_amount_ck" CHECK ("amount_cents" > 0),
  CONSTRAINT "budget_reservations_month_ck" CHECK ("month" ~ '^[0-9]{4}-[0-9]{2}$')
);
-- uma reserva por compra
CREATE UNIQUE INDEX IF NOT EXISTS "budget_reservations_purchase_uq" ON "budget_reservations" ("purchase_id");
CREATE INDEX IF NOT EXISTS "budget_reservations_idx" ON "budget_reservations" ("tenant_id", "cost_center_id", "month") WHERE "status" = 'ativa';

ALTER TABLE "budget_expenses" ADD COLUMN IF NOT EXISTS "invoice_number" text;
ALTER TABLE "budget_expenses" ADD COLUMN IF NOT EXISTS "invoice_key" text;
ALTER TABLE "budget_expenses" ADD COLUMN IF NOT EXISTS "idempotency_key" text;
-- o mesmo envio (clique duplo, nova tentativa) não vira duas despesas
CREATE UNIQUE INDEX IF NOT EXISTS "budget_expenses_idem_uq" ON "budget_expenses" ("tenant_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL;
-- a mesma nota do mesmo fornecedor só entra uma vez (despesas válidas)
CREATE UNIQUE INDEX IF NOT EXISTS "budget_expenses_invoice_uq" ON "budget_expenses" ("tenant_id", "supplier_id", "invoice_key") WHERE "status" = 'valido' AND "supplier_id" IS NOT NULL AND "invoice_key" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "budget_expenses_purchase_idx" ON "budget_expenses" ("purchase_id") WHERE "purchase_id" IS NOT NULL;
