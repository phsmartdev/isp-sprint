-- ADR-150 (pedidos do Paulo, 01/01/2027): etapas por tipo de venda, motivos de perda cadastráveis, exclusão de canal de
-- entrada, medidas próprias nos itens (ex.: UST) e livros lidos junto dos certificados. Nada existente é apagado.

-- etapas por tipo de venda (vazio = todos). Licitação só para licitação; Sucesso do Cliente fora de manutenção da base.
ALTER TABLE "pipeline_stages" ADD COLUMN IF NOT EXISTS "sale_kinds" text[] NOT NULL DEFAULT '{}'::text[];
UPDATE "pipeline_stages" SET "sale_kinds" = '{licitacao}'
 WHERE "kind" = 'open' AND cardinality("sale_kinds") = 0 AND translate(lower("key" || ' ' || "name"), 'áàãâéêíóôõúç', 'aaaaeeiooouc') ~ 'licitac';
UPDATE "pipeline_stages" SET "sale_kinds" = '{licitacao,adesao_ata,venda_consultiva}'
 WHERE "kind" = 'open' AND cardinality("sale_kinds") = 0 AND translate(lower("key" || ' ' || "name"), 'áàãâéêíóôõúç', 'aaaaeeiooouc') ~ 'sucesso';

-- motivos de perda da empresa (os sete de antes viram a lista inicial, com as mesmas chaves)
CREATE TABLE IF NOT EXISTS "loss_reasons" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "key" text NOT NULL,
  "label" text NOT NULL,
  "position" integer NOT NULL DEFAULT 0,
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "loss_reasons_tenant_key_uq" ON "loss_reasons" ("tenant_id", "key");
INSERT INTO "loss_reasons" ("tenant_id", "key", "label", "position")
SELECT t.id, v.key, v.label, v.pos FROM "tenants" t CROSS JOIN (VALUES
  ('sem_cobertura', 'Sem cobertura', 1), ('preco', 'Preço', 2), ('fidelidade_atual', 'Fidelidade com provedor atual', 3),
  ('satisfeito_atual', 'Satisfeito com o atual', 4), ('sem_resposta', 'Sem resposta', 5), ('nao_quer_trocar', 'Não quer trocar', 6), ('outro', 'Outro', 99)
) AS v(key, label, pos)
ON CONFLICT DO NOTHING;

-- canal de entrada excluído: some da tela e dos formulários; oportunidades antigas guardam a origem
ALTER TABLE "lead_sources" ADD COLUMN IF NOT EXISTS "deleted_at" timestamptz;

-- medidas próprias da empresa para os itens (além de Un, Km, R$ e H)
CREATE TABLE IF NOT EXISTS "item_units" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "label" text NOT NULL,
  "description" text,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "deleted_at" timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS "item_units_tenant_label_uq" ON "item_units" ("tenant_id", lower("label")) WHERE "deleted_at" IS NULL;

-- livros lidos ao lado dos certificados; relevância para a função obrigatória nos novos envios (o arquivo é opcional no livro)
ALTER TABLE "gamification_certificates" ADD COLUMN IF NOT EXISTS "kind" text NOT NULL DEFAULT 'curso';
ALTER TABLE "gamification_certificates" ADD COLUMN IF NOT EXISTS "author" text;
ALTER TABLE "gamification_certificates" ADD COLUMN IF NOT EXISTS "pages" integer;
ALTER TABLE "gamification_certificates" ADD COLUMN IF NOT EXISTS "relevance" text;
ALTER TABLE "gamification_certificates" ALTER COLUMN "file_name" DROP NOT NULL;
ALTER TABLE "gamification_certificates" ALTER COLUMN "mime" DROP NOT NULL;
ALTER TABLE "gamification_certificates" ALTER COLUMN "data" DROP NOT NULL;
DO $$ BEGIN
  ALTER TABLE "gamification_certificates" ADD CONSTRAINT "gamification_certificates_kind_ck" CHECK ("kind" IN ('curso', 'livro'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
