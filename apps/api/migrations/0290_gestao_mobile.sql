-- RevOps Gestão no celular (ADR-148): trava de duplo envio das respostas aos chamados do GLPI feitas pelo celular.
-- Não guarda o texto da resposta (o GLPI é a fonte; o texto fica só no próprio chamado).
CREATE TABLE IF NOT EXISTS "mobile_glpi_actions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "idempotency_key" uuid NOT NULL,
  "queue_ticket_id" uuid NOT NULL REFERENCES "glpi_queue_tickets"("id"),
  "glpi_id" integer NOT NULL,
  "kind" text NOT NULL,
  "is_private" boolean NOT NULL DEFAULT false,
  "status" text NOT NULL DEFAULT 'enviando',
  "external_id" text,
  "error" text,
  "created_by" uuid NOT NULL REFERENCES "users"("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "mobile_glpi_actions_status_ck" CHECK ("status" IN ('enviando', 'confirmado', 'falhou', 'incerto')),
  CONSTRAINT "mobile_glpi_actions_kind_ck" CHECK ("kind" IN ('followup'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "mobile_glpi_actions_key_uq" ON "mobile_glpi_actions" ("tenant_id", "idempotency_key");
