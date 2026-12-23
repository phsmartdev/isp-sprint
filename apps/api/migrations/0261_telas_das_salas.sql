-- Perfil Relatórios: o que cada usuário mostra na TV da sala. Só cria tabela nova.
CREATE TABLE "report_rooms" (
	"user_id" uuid PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
	"screens" text[] NOT NULL DEFAULT '{}',
	"alerts" text[] NOT NULL DEFAULT '{}',
	"message" text,
	"seconds" integer NOT NULL DEFAULT 45,
	"team_ids" uuid[] NOT NULL DEFAULT '{}',
	"show_money" boolean NOT NULL DEFAULT false,
	"updated_at" timestamptz NOT NULL DEFAULT now(),
	"updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	CONSTRAINT "report_rooms_seconds_ck" CHECK ("seconds" BETWEEN 15 AND 600)
);
