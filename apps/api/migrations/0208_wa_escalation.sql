CREATE TABLE IF NOT EXISTS "wa_escalation_sends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"event" text NOT NULL,
	"subject_id" text NOT NULL,
	"subject_label" text,
	"level" text NOT NULL,
	"user_id" uuid NOT NULL,
	"phone" text,
	"status" text DEFAULT 'reservado' NOT NULL,
	"error" text,
	"message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wa_escalation_sends_status_ck" CHECK (status in ('reservado','enviado','falhou','sem_contato','nao_configurado')),
	CONSTRAINT "wa_escalation_sends_level_ck" CHECK (level in ('operador','lideranca','gestao','diretoria'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "wa_templates" (
	"tenant_id" uuid NOT NULL,
	"event" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wa_templates_tenant_id_event_pk" PRIMARY KEY("tenant_id","event"),
	CONSTRAINT "wa_templates_event_ck" CHECK (event in ('glpi_chamado','contrato_alerta','contrato_atividade','aprovacao'))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wa_escalation_sends" ADD CONSTRAINT "wa_escalation_sends_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wa_escalation_sends" ADD CONSTRAINT "wa_escalation_sends_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wa_templates" ADD CONSTRAINT "wa_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wa_templates" ADD CONSTRAINT "wa_templates_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "wa_escalation_sends_uq" ON "wa_escalation_sends" USING btree ("tenant_id","event","subject_id","level","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wa_escalation_sends_recent_idx" ON "wa_escalation_sends" USING btree ("tenant_id","created_at");