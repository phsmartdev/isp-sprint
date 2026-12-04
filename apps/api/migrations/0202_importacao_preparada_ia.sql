CREATE TABLE IF NOT EXISTS "import_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"target" text NOT NULL,
	"document_name" text,
	"source" text DEFAULT 'ia_mcp' NOT NULL,
	"rows" jsonb NOT NULL,
	"notes" text,
	"status" text DEFAULT 'pendente' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"result" jsonb,
	CONSTRAINT "import_drafts_status_chk" CHECK ("import_drafts"."status" in ('pendente','confirmado','descartado')),
	CONSTRAINT "import_drafts_target_chk" CHECK ("import_drafts"."target" in ('itens_contrato','notas_empenho'))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "import_drafts" ADD CONSTRAINT "import_drafts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "import_drafts" ADD CONSTRAINT "import_drafts_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "import_drafts" ADD CONSTRAINT "import_drafts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "import_drafts" ADD CONSTRAINT "import_drafts_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "import_drafts_contract_idx" ON "import_drafts" USING btree ("contract_id","status");