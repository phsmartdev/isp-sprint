-- Papéis do orçamento. A regra nasce desligada: enquanto não for ativada, nada muda para ninguém.
CREATE TABLE "budget_access" (
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "role" text NOT NULL,
  "cost_center_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  "can_configure" boolean DEFAULT false NOT NULL,
  "granted_by" uuid REFERENCES "users"("id"),
  "granted_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "budget_access_pk" PRIMARY KEY ("tenant_id", "user_id"),
  CONSTRAINT "budget_access_role_ck" CHECK ("role" in ('diretoria', 'gestao', 'lideranca')),
  CONSTRAINT "budget_access_centers_ck" CHECK (case "role" when 'diretoria' then cardinality("cost_center_ids") = 0 when 'gestao' then cardinality("cost_center_ids") >= 1 else cardinality("cost_center_ids") = 1 and not "can_configure" end)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "budget_access_director_uq" ON "budget_access" ("tenant_id") WHERE "role" = 'diretoria';
--> statement-breakpoint
CREATE TABLE "budget_access_settings" (
  "tenant_id" uuid PRIMARY KEY REFERENCES "tenants"("id"),
  "enforced_at" timestamp with time zone,
  "enforced_by" uuid REFERENCES "users"("id"),
  "version" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
