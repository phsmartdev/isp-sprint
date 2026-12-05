CREATE TABLE IF NOT EXISTS "zenith_syncs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"version_id" uuid,
	"status" text NOT NULL,
	"action" text,
	"zenith_cliente_id" integer,
	"zenith_contrato_id" integer,
	"message" text NOT NULL,
	"payload" jsonb,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "zenith_syncs_status_ck" CHECK ("zenith_syncs"."status" in ('ok','erro'))
);
--> statement-breakpoint
ALTER TABLE "integrations" DROP CONSTRAINT "integrations_kind_ck";--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "zenith_syncs" ADD CONSTRAINT "zenith_syncs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "zenith_syncs" ADD CONSTRAINT "zenith_syncs_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "zenith_syncs" ADD CONSTRAINT "zenith_syncs_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "zenith_syncs_contract_idx" ON "zenith_syncs" USING btree ("contract_id","created_at");--> statement-breakpoint
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_kind_ck" CHECK (kind in ('ixc','zapi','zapsign','glpi','whatsapp','meta','site','youtube','zenith'));