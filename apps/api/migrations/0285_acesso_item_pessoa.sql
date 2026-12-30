-- Ajuste de acesso por pessoa, item por item (30/12/2026): liberar uma funcionalidade com um nível, ou fechá-la, só para a pessoa.
-- Vale acima do perfil; a chave da empresa (funcionalidade desligada) continua mandando. Motivo obrigatório e validade opcional.
-- Reverter: DROP TABLE user_feature_access;
CREATE TABLE IF NOT EXISTS "user_feature_access" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "feature" text NOT NULL,
  "effect" text NOT NULL CHECK ("effect" IN ('liberar', 'fechar')),
  "level" text CHECK ("level" IN ('proprio', 'equipe', 'total')),
  "reason" text NOT NULL,
  "valid_until" date,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "user_feature_access_uq" UNIQUE ("tenant_id", "user_id", "feature")
);
