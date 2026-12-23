CREATE TABLE "mkt_news_settings" (
  "tenant_id" uuid PRIMARY KEY REFERENCES "tenants"("id"),
  "site_token" text NOT NULL UNIQUE,
  "daily_limit" integer NOT NULL DEFAULT 1500 CHECK ("daily_limit" BETWEEN 50 AND 20000),
  "confirm" boolean NOT NULL DEFAULT true,
  "auto_tasks" boolean NOT NULL DEFAULT true,
  "updated_by" uuid REFERENCES "users"("id"),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE TABLE "mkt_news_subscribers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "email" text NOT NULL,
  "name" text,
  "company" text,
  "role" text,
  "audience" text NOT NULL CHECK ("audience" IN ('publico','empresas','parceiros','outros')),
  "source" text NOT NULL CHECK ("source" IN ('site','bio','convite','evento','equipe','importacao')),
  "status" text NOT NULL CHECK ("status" IN ('pendente','ativo','saiu','devolvido')),
  "token" text NOT NULL UNIQUE,
  "invited_by" uuid REFERENCES "mkt_news_subscribers"("id") ON DELETE SET NULL,
  "contact_id" uuid REFERENCES "contacts"("id") ON DELETE SET NULL,
  "consent_note" text NOT NULL,
  "confirm_sent_at" timestamptz,
  "joined_at" timestamptz,
  "left_at" timestamptz,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX "mkt_news_subscribers_email_uq" ON "mkt_news_subscribers" ("tenant_id","email");--> statement-breakpoint
CREATE INDEX "mkt_news_subscribers_contact_idx" ON "mkt_news_subscribers" ("tenant_id","contact_id");--> statement-breakpoint
CREATE TABLE "mkt_news_issues" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "number" integer NOT NULL,
  "subject" text NOT NULL DEFAULT '',
  "subject_b" text,
  "preheader" text NOT NULL DEFAULT '',
  "audience" text CHECK ("audience" IS NULL OR "audience" IN ('publico','empresas','parceiros','outros','abm')),
  "not_opened_of" uuid REFERENCES "mkt_news_issues"("id") ON DELETE SET NULL,
  "blocks" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "links" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "state" text NOT NULL DEFAULT 'rascunho' CHECK ("state" IN ('rascunho','aprovacao','agendada','enviando','enviada','cancelada')),
  "version" integer NOT NULL DEFAULT 1,
  "send_at" timestamptz,
  "test_until" timestamptz,
  "winner" text CHECK ("winner" IS NULL OR "winner" IN ('a','b')),
  "started_at" timestamptz,
  "sent_at" timestamptz,
  "retry_at" timestamptz,
  "last_error" text,
  "created_by" uuid REFERENCES "users"("id"),
  "approved_by" uuid REFERENCES "users"("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX "mkt_news_issues_number_uq" ON "mkt_news_issues" ("tenant_id","number");--> statement-breakpoint
CREATE TABLE "mkt_news_deliveries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "issue_id" uuid NOT NULL REFERENCES "mkt_news_issues"("id") ON DELETE CASCADE,
  "subscriber_id" uuid NOT NULL REFERENCES "mkt_news_subscribers"("id") ON DELETE CASCADE,
  "token" text NOT NULL UNIQUE,
  "variant" text CHECK ("variant" IS NULL OR "variant" IN ('a','b')),
  "tested" boolean NOT NULL DEFAULT false,
  "state" text NOT NULL DEFAULT 'fila' CHECK ("state" IN ('fila','enviando','enviado','falhou','ignorado')),
  "attempts" integer NOT NULL DEFAULT 0,
  "claimed_at" timestamptz,
  "sent_at" timestamptz,
  "opened_at" timestamptz,
  "clicked_at" timestamptz,
  "answer" integer,
  "answered_at" timestamptz,
  "left_at" timestamptz,
  "error" text
);--> statement-breakpoint
CREATE UNIQUE INDEX "mkt_news_deliveries_uq" ON "mkt_news_deliveries" ("issue_id","subscriber_id");--> statement-breakpoint
CREATE INDEX "mkt_news_deliveries_queue_idx" ON "mkt_news_deliveries" ("issue_id","state");--> statement-breakpoint
CREATE INDEX "mkt_news_deliveries_sent_idx" ON "mkt_news_deliveries" ("tenant_id","sent_at");--> statement-breakpoint
CREATE INDEX "mkt_news_deliveries_person_idx" ON "mkt_news_deliveries" ("subscriber_id","sent_at");--> statement-breakpoint
CREATE TABLE "mkt_news_clicks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "delivery_id" uuid NOT NULL REFERENCES "mkt_news_deliveries"("id") ON DELETE CASCADE,
  "link" integer NOT NULL,
  "topic" text NOT NULL,
  "at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX "mkt_news_clicks_delivery_idx" ON "mkt_news_clicks" ("delivery_id");--> statement-breakpoint
CREATE INDEX "mkt_news_clicks_at_idx" ON "mkt_news_clicks" ("tenant_id","at");
