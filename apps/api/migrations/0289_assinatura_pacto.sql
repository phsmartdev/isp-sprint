-- Imagem da assinatura no rodapé do e-mail do pacto de compromisso, por quadro (ADR-147).
CREATE TABLE IF NOT EXISTS "sprint_pact_signatures" (
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "board_key" text NOT NULL,
  "mime" text NOT NULL,
  "data" bytea NOT NULL,
  "width" integer NOT NULL DEFAULT 400,
  "updated_by" uuid REFERENCES "users"("id"),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("tenant_id", "board_key"),
  CONSTRAINT "sprint_pact_signatures_mime_ck" CHECK ("mime" IN ('image/png', 'image/jpeg')),
  CONSTRAINT "sprint_pact_signatures_width_ck" CHECK ("width" BETWEEN 80 AND 600)
);

-- Unificação do Marketing no Quadro de Tarefas (ADR-147): evidências, vínculos e setores marcados do cartão passam para a tarefa
-- (o checklist já é sincronizado entre cartão e tarefa pelos gatilhos da 0283).
UPDATE "card_links" l SET "card_type" = 'tarefa', "card_id" = m."activity_id"
  FROM "mkt_cards" m
 WHERE l."card_type" = 'mkt' AND l."card_id" = m."id" AND m."activity_id" IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM "card_links" x WHERE x."card_type" = 'tarefa' AND x."card_id" = m."activity_id" AND x."kind" = l."kind" AND x."target_id" = l."target_id" AND x."removed_at" IS NULL AND l."removed_at" IS NULL);
UPDATE "card_sector_marks" k SET "card_type" = 'tarefa', "card_id" = m."activity_id"
  FROM "mkt_cards" m
 WHERE k."card_type" = 'mkt' AND k."card_id" = m."id" AND m."activity_id" IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM "card_sector_marks" x WHERE x."card_type" = 'tarefa' AND x."card_id" = m."activity_id" AND x."board" = k."board" AND x."removed_at" IS NULL AND k."removed_at" IS NULL);
