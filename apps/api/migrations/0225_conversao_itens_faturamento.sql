-- Execução do contrato: chamado do GLPI marcado "Para faturamento" e conversão de itens (De/Para) com aprovação da diretoria.
CREATE TABLE IF NOT EXISTS "contract_line_conversions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"from_line_id" uuid NOT NULL,
	"to_line_id" uuid NOT NULL,
	"commitment_id" uuid,
	"from_qty4" bigint NOT NULL,
	"to_qty4" bigint NOT NULL,
	"value4" bigint NOT NULL,
	"from_price4" bigint NOT NULL,
	"to_price4" bigint NOT NULL,
	"reason" text NOT NULL,
	"ticket_id" uuid,
	"status" text DEFAULT 'pendente' NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_line_conversions_status_ck" CHECK (status in ('pendente','aplicada','recusada','cancelada')),
	CONSTRAINT "contract_line_conversions_qty_ck" CHECK (from_qty4 > 0 and to_qty4 > 0 and value4 > 0 and from_line_id <> to_line_id)
);
--> statement-breakpoint
ALTER TABLE "glpi_tickets" ADD COLUMN "billable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "glpi_tickets" ADD COLUMN "billable_by" uuid;--> statement-breakpoint
ALTER TABLE "glpi_tickets" ADD COLUMN "billable_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "contract_line_conversions" ADD CONSTRAINT "contract_line_conversions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "contract_line_conversions" ADD CONSTRAINT "contract_line_conversions_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "contract_line_conversions" ADD CONSTRAINT "contract_line_conversions_from_line_id_contract_lines_id_fk" FOREIGN KEY ("from_line_id") REFERENCES "public"."contract_lines"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "contract_line_conversions" ADD CONSTRAINT "contract_line_conversions_to_line_id_contract_lines_id_fk" FOREIGN KEY ("to_line_id") REFERENCES "public"."contract_lines"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "contract_line_conversions" ADD CONSTRAINT "contract_line_conversions_commitment_id_contract_commitments_id_fk" FOREIGN KEY ("commitment_id") REFERENCES "public"."contract_commitments"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "contract_line_conversions" ADD CONSTRAINT "contract_line_conversions_ticket_id_glpi_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."glpi_tickets"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "contract_line_conversions" ADD CONSTRAINT "contract_line_conversions_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "contract_line_conversions" ADD CONSTRAINT "contract_line_conversions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "contract_line_conversions_uq" ON "contract_line_conversions" USING btree ("contract_id","number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contract_line_conversions_ct_idx" ON "contract_line_conversions" USING btree ("contract_id","status");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "glpi_tickets" ADD CONSTRAINT "glpi_tickets_billable_by_users_id_fk" FOREIGN KEY ("billable_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
