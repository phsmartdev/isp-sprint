-- Pesquisa como página (landing) com vídeo opcional, link universal com contas vinculadas e envio por WhatsApp (ADR-146).
ALTER TABLE "surveys" ADD COLUMN IF NOT EXISTS "landing" jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS "survey_links" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "survey_id" uuid NOT NULL REFERENCES "surveys"("id"),
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "active" boolean NOT NULL DEFAULT true,
  "allow_unidentified" boolean NOT NULL DEFAULT true,
  "expires_at" timestamptz,
  "opened_count" integer NOT NULL DEFAULT 0,
  "created_by" uuid NOT NULL REFERENCES "users"("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "survey_links_slug_uq" ON "survey_links" ("slug");
CREATE INDEX IF NOT EXISTS "survey_links_survey_idx" ON "survey_links" ("tenant_id", "survey_id");

CREATE TABLE IF NOT EXISTS "survey_link_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "link_id" uuid NOT NULL REFERENCES "survey_links"("id") ON DELETE CASCADE,
  "contact_id" uuid NOT NULL REFERENCES "contacts"("id"),
  "key" text NOT NULL,
  "opened_at" timestamptz,
  "opened_count" integer NOT NULL DEFAULT 0,
  "added_by" uuid REFERENCES "users"("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "removed_at" timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS "survey_link_accounts_key_uq" ON "survey_link_accounts" ("link_id", "key");
CREATE UNIQUE INDEX IF NOT EXISTS "survey_link_accounts_active_uq" ON "survey_link_accounts" ("link_id", "contact_id") WHERE "removed_at" IS NULL;
CREATE INDEX IF NOT EXISTS "survey_link_accounts_contact_idx" ON "survey_link_accounts" ("tenant_id", "contact_id");

-- quem respondeu pelo link universal sem conta reconhecida: fica aqui até alguém vincular a uma conta
CREATE TABLE IF NOT EXISTS "survey_link_unmatched" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "link_id" uuid NOT NULL REFERENCES "survey_links"("id") ON DELETE CASCADE,
  "version" integer NOT NULL,
  "respondent_name" text,
  "respondent_email" text,
  "company" text,
  "document" text,
  "answers" jsonb NOT NULL,
  "nps_score" integer,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "resolved_contact_id" uuid REFERENCES "contacts"("id"),
  "resolved_invite_id" uuid REFERENCES "survey_invites"("id"),
  "resolved_by" uuid REFERENCES "users"("id"),
  "resolved_at" timestamptz,
  "discarded_reason" text
);
CREATE INDEX IF NOT EXISTS "survey_link_unmatched_idx" ON "survey_link_unmatched" ("tenant_id", "link_id") WHERE "resolved_at" IS NULL;

ALTER TABLE "survey_invites" ADD COLUMN IF NOT EXISTS "link_id" uuid REFERENCES "survey_links"("id");
ALTER TABLE "survey_invites" ADD COLUMN IF NOT EXISTS "respondent_phone" text;
ALTER TABLE "survey_invites" ADD COLUMN IF NOT EXISTS "whatsapp_status" text;
ALTER TABLE "survey_invites" ADD COLUMN IF NOT EXISTS "whatsapped_at" timestamptz;
CREATE INDEX IF NOT EXISTS "survey_invites_link_idx" ON "survey_invites" ("link_id") WHERE "link_id" IS NOT NULL;
