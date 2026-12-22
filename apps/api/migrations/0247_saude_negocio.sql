CREATE TABLE IF NOT EXISTS "business_contract_estimates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_version_id" uuid NOT NULL,
	"cost_cents" bigint NOT NULL,
	"from_month" text NOT NULL,
	"to_month" text NOT NULL,
	"source" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_contract_estimates_cost_ck" CHECK ("business_contract_estimates"."cost_cents" >= 0),
	CONSTRAINT "business_contract_estimates_period_ck" CHECK ("business_contract_estimates"."from_month" <= "business_contract_estimates"."to_month")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "business_contract_estimates" ADD CONSTRAINT "business_contract_estimates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "business_contract_estimates" ADD CONSTRAINT "business_contract_estimates_contract_version_id_contract_versions_id_fk" FOREIGN KEY ("contract_version_id") REFERENCES "public"."contract_versions"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "business_contract_estimates" ADD CONSTRAINT "business_contract_estimates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "business_contract_estimates_version_idx" ON "business_contract_estimates" USING btree ("tenant_id","contract_version_id","created_at");