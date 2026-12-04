CREATE TABLE IF NOT EXISTS "mymind_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"action" text NOT NULL,
	"target_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mymind_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"category" text DEFAULT 'observacao' NOT NULL,
	"extra_categories" text[] DEFAULT '{}'::text[] NOT NULL,
	"sphere" text DEFAULT 'nao_identificada' NOT NULL,
	"status" text DEFAULT 'aberto' NOT NULL,
	"criticality" text DEFAULT 'media' NOT NULL,
	"occurred_on" date NOT NULL,
	"identified_on" date,
	"cycle" text NOT NULL,
	"summary" text,
	"note" text,
	"origin_area" text,
	"impacted_areas" text[] DEFAULT '{}'::text[] NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"watching" boolean DEFAULT false NOT NULL,
	"due_on" date,
	"resolved_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mymind_events_status_chk" CHECK ("mymind_events"."status" in ('aberto','acompanhando','resolvido','arquivado'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mymind_evidences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"update_id" uuid,
	"name" text NOT NULL,
	"mime" text,
	"data" "bytea",
	"link" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mymind_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"from_id" uuid NOT NULL,
	"to_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mymind_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"update_id" uuid,
	"kind" text NOT NULL,
	"entity_id" text,
	"module" text NOT NULL,
	"title" text NOT NULL,
	"url" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mymind_updates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"body" text,
	"occurred_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_audit" ADD CONSTRAINT "mymind_audit_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_audit" ADD CONSTRAINT "mymind_audit_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_events" ADD CONSTRAINT "mymind_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_events" ADD CONSTRAINT "mymind_events_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_evidences" ADD CONSTRAINT "mymind_evidences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_evidences" ADD CONSTRAINT "mymind_evidences_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_evidences" ADD CONSTRAINT "mymind_evidences_event_id_mymind_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."mymind_events"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_evidences" ADD CONSTRAINT "mymind_evidences_update_id_mymind_updates_id_fk" FOREIGN KEY ("update_id") REFERENCES "public"."mymind_updates"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_links" ADD CONSTRAINT "mymind_links_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_links" ADD CONSTRAINT "mymind_links_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_links" ADD CONSTRAINT "mymind_links_from_id_mymind_events_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."mymind_events"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_links" ADD CONSTRAINT "mymind_links_to_id_mymind_events_id_fk" FOREIGN KEY ("to_id") REFERENCES "public"."mymind_events"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_sources" ADD CONSTRAINT "mymind_sources_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_sources" ADD CONSTRAINT "mymind_sources_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_sources" ADD CONSTRAINT "mymind_sources_event_id_mymind_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."mymind_events"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_sources" ADD CONSTRAINT "mymind_sources_update_id_mymind_updates_id_fk" FOREIGN KEY ("update_id") REFERENCES "public"."mymind_updates"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_updates" ADD CONSTRAINT "mymind_updates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_updates" ADD CONSTRAINT "mymind_updates_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mymind_updates" ADD CONSTRAINT "mymind_updates_event_id_mymind_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."mymind_events"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mymind_events_owner_idx" ON "mymind_events" USING btree ("tenant_id","owner_id","cycle");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mymind_evidences_event_idx" ON "mymind_evidences" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mymind_links_uq" ON "mymind_links" USING btree ("from_id","to_id","kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mymind_sources_event_idx" ON "mymind_sources" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mymind_sources_entity_idx" ON "mymind_sources" USING btree ("owner_id","kind","entity_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mymind_updates_event_idx" ON "mymind_updates" USING btree ("event_id");