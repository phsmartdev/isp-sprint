-- Fase 5 do orçamento: cada fechamento vira uma versão; reabrir não apaga a anterior.
CREATE TABLE IF NOT EXISTS "budget_closing_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "closing_id" uuid NOT NULL REFERENCES "budget_closings"("id"),
  "month" text NOT NULL,
  "version" integer NOT NULL,
  "snapshot" jsonb NOT NULL,
  "checklist" jsonb,
  "closed_by" uuid REFERENCES "users"("id"),
  "closed_at" timestamptz NOT NULL DEFAULT now(),
  "reopened_by" uuid REFERENCES "users"("id"),
  "reopened_at" timestamptz,
  "reopen_reason" text
);
CREATE UNIQUE INDEX IF NOT EXISTS "budget_closing_versions_uq" ON "budget_closing_versions" ("closing_id", "version");
-- fechamentos já gravados viram a versão 1 (com quem e quando fechou; reabertura, se houve)
INSERT INTO "budget_closing_versions" ("tenant_id", "closing_id", "month", "version", "snapshot", "closed_by", "closed_at", "reopened_by", "reopened_at", "reopen_reason")
SELECT c."tenant_id", c."id", c."month", 1, c."snapshot", c."closed_by", coalesce(c."closed_at", c."updated_at"),
       CASE WHEN c."status" = 'reaberto' THEN c."reopened_by" END, CASE WHEN c."status" = 'reaberto' THEN c."reopened_at" END, CASE WHEN c."status" = 'reaberto' THEN c."reopen_reason" END
FROM "budget_closings" c WHERE c."snapshot" IS NOT NULL
ON CONFLICT DO NOTHING;
-- versão gravada não muda (só a reabertura é anotada nela)
CREATE OR REPLACE FUNCTION budget_closing_versions_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Versão de fechamento não pode ser apagada.'; END IF;
  IF NEW.snapshot IS DISTINCT FROM OLD.snapshot OR NEW.checklist IS DISTINCT FROM OLD.checklist OR NEW.version <> OLD.version OR NEW.closed_by IS DISTINCT FROM OLD.closed_by OR NEW.closed_at <> OLD.closed_at OR NEW.month <> OLD.month THEN
    RAISE EXCEPTION 'Versão de fechamento não pode ser alterada.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS budget_closing_versions_guard ON "budget_closing_versions";
CREATE TRIGGER budget_closing_versions_guard BEFORE UPDATE OR DELETE ON "budget_closing_versions" FOR EACH ROW EXECUTE FUNCTION budget_closing_versions_guard();
