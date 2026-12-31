-- Vínculo de chamado do GLPI (fila dos Dados Planejados) com oportunidades (ADR-149): mostra quanto o chamado vale para a BK.
-- A chave é o número do chamado no GLPI (estável), não a linha da fila (que pode sair e voltar na sincronização).
CREATE TABLE IF NOT EXISTS "glpi_ticket_opportunities" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "glpi_id" integer NOT NULL,
  "opportunity_id" uuid NOT NULL REFERENCES "opportunities"("id"),
  "note" text,
  "created_by" uuid NOT NULL REFERENCES "users"("id"),
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "glpi_ticket_opportunities_uq" ON "glpi_ticket_opportunities" ("tenant_id", "glpi_id", "opportunity_id");
CREATE INDEX IF NOT EXISTS "glpi_ticket_opportunities_opp_idx" ON "glpi_ticket_opportunities" ("opportunity_id");
