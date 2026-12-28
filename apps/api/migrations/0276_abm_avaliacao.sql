-- ABM fase 4: resultado por conta (com evidência; informado × validado) e avaliação versionada da play do trimestre.
-- Reverter: DROP TABLE abm_qplay_evaluations, abm_qplay_results;
CREATE TABLE IF NOT EXISTS "abm_qplay_results" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "quarter_play_id" uuid NOT NULL REFERENCES "abm_quarter_plays"("id"),
  "contact_id" uuid NOT NULL REFERENCES "contacts"("id"),
  "value" numeric(18,2),
  "event" boolean,
  "engaged" boolean DEFAULT false NOT NULL,
  "engagement_kind" text,
  "evidence_source" text,
  "evidence_ref" text,
  "evidence_url" text,
  "observed_on" date,
  "note" text,
  "status" text DEFAULT 'informado' NOT NULL,
  "informed_by" uuid REFERENCES "users"("id"),
  "informed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "validated_by" uuid REFERENCES "users"("id"),
  "validated_at" timestamp with time zone,
  "return_reason" text,
  "row_version" integer DEFAULT 1 NOT NULL,
  CONSTRAINT "abm_qplay_results_status_ck" CHECK ("status" in ('informado','validado','devolvido')),
  CONSTRAINT "abm_qplay_results_url_ck" CHECK ("evidence_url" is null or "evidence_url" ~ '^https?://')
);
CREATE UNIQUE INDEX IF NOT EXISTS "abm_qplay_results_uq" ON "abm_qplay_results" ("quarter_play_id","contact_id");

CREATE TABLE IF NOT EXISTS "abm_qplay_evaluations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "quarter_play_id" uuid NOT NULL REFERENCES "abm_quarter_plays"("id"),
  "version" integer NOT NULL,
  "status" text DEFAULT 'rascunho' NOT NULL,
  "result" text,
  "early" boolean DEFAULT false NOT NULL,
  "snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "learnings" text,
  "reason" text,
  "recommendation" text,
  "next_action" text,
  "submitted_by" uuid REFERENCES "users"("id"),
  "submitted_at" timestamp with time zone,
  "validated_by" uuid REFERENCES "users"("id"),
  "validated_at" timestamp with time zone,
  "return_reason" text,
  "reopen_reason" text,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "row_version" integer DEFAULT 1 NOT NULL,
  CONSTRAINT "abm_qplay_evaluations_status_ck" CHECK ("status" in ('rascunho','enviada','validada','devolvida')),
  CONSTRAINT "abm_qplay_evaluations_result_ck" CHECK ("result" is null or "result" in ('bem_sucedida','parcial','sem_sucesso','em_avaliacao','cancelada')),
  CONSTRAINT "abm_qplay_evaluations_rec_ck" CHECK ("recommendation" is null or "recommendation" in ('repetir','aprimorar','descontinuar'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "abm_qplay_evaluations_uq" ON "abm_qplay_evaluations" ("quarter_play_id","version");
