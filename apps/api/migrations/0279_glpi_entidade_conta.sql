-- Entidade do GLPI na conta e no contrato, e os chamados lidos por entidade (para a conta, o contrato e o Sucesso do Cliente).
-- Reverter: DROP TABLE glpi_entity_sync, glpi_entity_tickets, glpi_entity_links;
CREATE TABLE IF NOT EXISTS "glpi_entity_links" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "contact_id" uuid NOT NULL REFERENCES "contacts"("id"),
  "contract_id" uuid REFERENCES "contracts"("id"),
  "entity_id" integer NOT NULL,
  "entity_name" text,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "removed_by" uuid REFERENCES "users"("id"),
  "removed_at" timestamp with time zone
);
-- uma vez por conta (vínculo da conta) e uma entidade por contrato
CREATE UNIQUE INDEX IF NOT EXISTS "glpi_entity_links_account_uq" ON "glpi_entity_links" ("tenant_id","contact_id","entity_id") WHERE "contract_id" IS NULL AND "removed_at" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "glpi_entity_links_contract_uq" ON "glpi_entity_links" ("tenant_id","contract_id") WHERE "contract_id" IS NOT NULL AND "removed_at" IS NULL;
CREATE INDEX IF NOT EXISTS "glpi_entity_links_entity_idx" ON "glpi_entity_links" ("tenant_id","entity_id") WHERE "removed_at" IS NULL;

CREATE TABLE IF NOT EXISTS "glpi_entity_tickets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "glpi_id" integer NOT NULL,
  "entity_id" integer NOT NULL,
  "entity_name" text,
  "title" text NOT NULL,
  "category_name" text,
  "status" integer,
  "priority" integer,
  "opened_at" timestamp with time zone NOT NULL,
  "due_solve_at" timestamp with time zone,
  "solved_at" timestamp with time zone,
  "closed_at" timestamp with time zone,
  "glpi_updated_at" text,
  "last_sync_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "glpi_entity_tickets_uq" ON "glpi_entity_tickets" ("tenant_id","glpi_id");
CREATE INDEX IF NOT EXISTS "glpi_entity_tickets_entity_idx" ON "glpi_entity_tickets" ("tenant_id","entity_id","opened_at");

CREATE TABLE IF NOT EXISTS "glpi_entity_sync" (
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "entity_id" integer NOT NULL,
  "last_sync_at" timestamp with time zone,
  "last_error" text,
  PRIMARY KEY ("tenant_id","entity_id")
);

-- a entidade que a conta já usou ao abrir chamado passa a ser a entidade da conta
INSERT INTO "glpi_entity_links" ("tenant_id","contact_id","entity_id")
SELECT x."tenant_id", c."contact_id", x."external_id"::int
FROM "customer_external_ids" x JOIN "customers" c ON c."id" = x."customer_id"
WHERE x."system" = 'glpi_entidade' AND x."external_id" ~ '^[0-9]{1,9}$' AND c."contact_id" IS NOT NULL
ON CONFLICT DO NOTHING;
