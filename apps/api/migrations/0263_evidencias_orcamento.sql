-- Evidências do orçamento: hash, versão, situação e validação. Amplia budget_documents; nenhum arquivo é movido, copiado ou apagado.
ALTER TABLE "budget_documents" ALTER COLUMN "line_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "budget_documents" ALTER COLUMN "data" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "budget_documents"
	ADD COLUMN "cost_center_id" uuid REFERENCES "cost_centers"("id"),
	ADD COLUMN "entity" text NOT NULL DEFAULT 'item',
	ADD COLUMN "entity_id" uuid,
	ADD COLUMN "sha256" text,
	ADD COLUMN "version" integer NOT NULL DEFAULT 1,
	ADD COLUMN "replaces_id" uuid REFERENCES "budget_documents"("id"),
	ADD COLUMN "status" text NOT NULL DEFAULT 'enviada',
	ADD COLUMN "decided_by" uuid REFERENCES "users"("id"),
	ADD COLUMN "decided_at" timestamptz,
	ADD COLUMN "decision_note" text;--> statement-breakpoint
UPDATE "budget_documents" d SET "cost_center_id" = l."cost_center_id", "entity_id" = d."line_id", "sha256" = encode(sha256(d."data"), 'hex') FROM "budget_lines" l WHERE l."id" = d."line_id";--> statement-breakpoint
UPDATE "budget_documents" d SET "entity" = 'pagamento', "entity_id" = p."id" FROM "budget_payments" p WHERE p."proof_id" = d."id";--> statement-breakpoint
-- comprovante que já estava na despesa: ganha registro e hash; o arquivo continua onde está (data nulo aponta para a despesa)
INSERT INTO "budget_documents" ("tenant_id", "line_id", "cost_center_id", "entity", "entity_id", "kind", "name", "mime", "size", "sha256", "created_by", "created_at")
	SELECT e."tenant_id", e."line_id", e."cost_center_id", 'gasto', e."id", 'nota_fiscal', coalesce(e."doc_name", 'comprovante'), coalesce(e."doc_mime", 'application/octet-stream'), coalesce(e."doc_size", length(e."doc_data")), encode(sha256(e."doc_data"), 'hex'), e."created_by", e."created_at"
	FROM "budget_expenses" e WHERE e."doc_data" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "budget_documents"
	ADD CONSTRAINT "budget_documents_status_ck" CHECK ("status" IN ('enviada','validada','recusada','substituida','excecao')),
	ADD CONSTRAINT "budget_documents_entity_ck" CHECK ("entity" IN ('item','gasto','pagamento','compra'));--> statement-breakpoint
CREATE INDEX "budget_documents_ent_idx" ON "budget_documents" ("tenant_id", "entity", "entity_id");--> statement-breakpoint
CREATE INDEX "budget_documents_hash_idx" ON "budget_documents" ("tenant_id", "cost_center_id", "sha256");--> statement-breakpoint
-- o arquivo enviado não muda nem some: corrigir é mandar nova versão
CREATE FUNCTION isp_budget_document_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Evidência do orçamento não pode ser apagada' USING ERRCODE = 'check_violation'; END IF;
  IF (NEW."data", NEW."sha256", NEW."name", NEW."size", NEW."entity", NEW."entity_id", NEW."version", NEW."created_by", NEW."created_at") IS DISTINCT FROM (OLD."data", OLD."sha256", OLD."name", OLD."size", OLD."entity", OLD."entity_id", OLD."version", OLD."created_by", OLD."created_at")
    THEN RAISE EXCEPTION 'O conteúdo da evidência não pode ser alterado: envie nova versão' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER budget_documents_guard BEFORE UPDATE OR DELETE ON "budget_documents" FOR EACH ROW EXECUTE FUNCTION isp_budget_document_guard();--> statement-breakpoint
CREATE TABLE "purchase_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
	"purchase_id" uuid NOT NULL REFERENCES "purchase_requests"("id"),
	"kind" text NOT NULL,
	"decision" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"note" text,
	"role" text,
	"actor_id" uuid REFERENCES "users"("id"),
	"created_at" timestamptz NOT NULL DEFAULT clock_timestamp(),
	CONSTRAINT "purchase_checks_kind_ck" CHECK ("kind" IN ('financeiro','juridico','diretoria','liberacao')),
	CONSTRAINT "purchase_checks_decision_ck" CHECK ("decision" IN ('registrada','desfeita'))
);--> statement-breakpoint
CREATE INDEX "purchase_checks_idx" ON "purchase_checks" ("purchase_id", "created_at");--> statement-breakpoint
CREATE TRIGGER purchase_checks_append_only BEFORE UPDATE OR DELETE ON "purchase_checks" FOR EACH ROW EXECUTE FUNCTION isp_forbid_mutation();--> statement-breakpoint
ALTER TABLE "budget_events" ADD COLUMN "actor_role" text, ADD COLUMN "request_id" text;
