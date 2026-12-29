-- Modelo do pacto de compromisso da Sprint (e-mail do planejamento), por quadro. Cada salvamento é uma versão nova; vale a mais recente.
-- Reverter: DROP TABLE sprint_pact_templates;
CREATE TABLE IF NOT EXISTS "sprint_pact_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "board_key" text NOT NULL,
  "template" jsonb NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "sprint_pact_board_ck" CHECK ("board_key" in ('comercial','sucesso_cliente','produto','marketing'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sprint_pact_templates_idx" ON "sprint_pact_templates" ("tenant_id", "board_key", "created_at");
