CREATE TABLE IF NOT EXISTS "glpi_ticket_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"name" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"budget_document_id" uuid,
	"glpi_document_id" integer,
	"error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "glpi_ticket_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"purpose" text DEFAULT 'geral' NOT NULL,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"category_id" integer,
	"category_name" text,
	"group_id" integer,
	"group_name" text,
	"type" integer DEFAULT 2 NOT NULL,
	"urgency" integer DEFAULT 3 NOT NULL,
	"entity_mode" text DEFAULT 'interno' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "glpi_ticket_templates_purpose_ck" CHECK (purpose in ('pagamento','geral')),
	CONSTRAINT "glpi_ticket_templates_entity_ck" CHECK (entity_mode in ('interno','cliente','escolher'))
);
--> statement-breakpoint
ALTER TABLE "glpi_tickets" ALTER COLUMN "opportunity_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "glpi_tickets" ADD COLUMN "contact_id" uuid;--> statement-breakpoint
ALTER TABLE "glpi_tickets" ADD COLUMN "origin" text DEFAULT 'oportunidade' NOT NULL;--> statement-breakpoint
ALTER TABLE "glpi_tickets" ADD COLUMN "budget_line_id" uuid;--> statement-breakpoint
ALTER TABLE "glpi_tickets" ADD COLUMN "budget_payable_id" uuid;--> statement-breakpoint
ALTER TABLE "glpi_tickets" ADD COLUMN "template_id" uuid;--> statement-breakpoint
ALTER TABLE "glpi_tickets" ADD COLUMN "internal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "glpi_ticket_attachments" ADD CONSTRAINT "glpi_ticket_attachments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "glpi_ticket_attachments" ADD CONSTRAINT "glpi_ticket_attachments_ticket_id_glpi_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."glpi_tickets"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "glpi_ticket_attachments" ADD CONSTRAINT "glpi_ticket_attachments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "glpi_ticket_templates" ADD CONSTRAINT "glpi_ticket_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "glpi_ticket_templates" ADD CONSTRAINT "glpi_ticket_templates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "glpi_ticket_attachments_idx" ON "glpi_ticket_attachments" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "glpi_ticket_templates_idx" ON "glpi_ticket_templates" USING btree ("tenant_id","purpose");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "glpi_tickets" ADD CONSTRAINT "glpi_tickets_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "glpi_tickets" ADD CONSTRAINT "glpi_tickets_budget_line_id_budget_lines_id_fk" FOREIGN KEY ("budget_line_id") REFERENCES "public"."budget_lines"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "glpi_tickets" ADD CONSTRAINT "glpi_tickets_budget_payable_id_budget_payables_id_fk" FOREIGN KEY ("budget_payable_id") REFERENCES "public"."budget_payables"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "glpi_tickets_contact_idx" ON "glpi_tickets" USING btree ("tenant_id","contact_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "glpi_tickets_budget_idx" ON "glpi_tickets" USING btree ("tenant_id","budget_line_id");--> statement-breakpoint
ALTER TABLE "glpi_tickets" ADD CONSTRAINT "glpi_tickets_origin_ck" CHECK (origin in ('oportunidade','conta','orcamento','interno'));--> statement-breakpoint
UPDATE "glpi_tickets" t SET "contact_id" = o."contact_id" FROM "opportunities" o WHERE o."id" = t."opportunity_id" AND t."contact_id" IS NULL;
