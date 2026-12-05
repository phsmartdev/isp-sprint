CREATE TABLE IF NOT EXISTS "object_journey_automations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"journey_id" uuid NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"trigger" jsonb NOT NULL,
	"actions" jsonb NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "object_journey_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"object" text NOT NULL,
	"object_id" uuid NOT NULL,
	"type" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"error" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "object_journey_item_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"from_stage" text,
	"to_stage" text,
	"actor_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "object_journey_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"journey_id" uuid NOT NULL,
	"object" text NOT NULL,
	"object_id" uuid NOT NULL,
	"stage_key" text NOT NULL,
	"stage_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "object_journey_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"automation_id" uuid NOT NULL,
	"object" text NOT NULL,
	"object_id" uuid NOT NULL,
	"status" text NOT NULL,
	"dedupe_key" text,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "object_journey_runs_status_ck" CHECK (status in ('ok','erro','ignorado'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "object_journey_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"journey_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'open' NOT NULL,
	"color" text,
	"position" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "object_journey_stages_kind_ck" CHECK (kind in ('open','done','canceled'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "object_journeys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"object" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"auto_enter" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "object_journeys_object_ck" CHECK (object in ('lead','contrato','atividade','conta','chamado'))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_automations" ADD CONSTRAINT "object_journey_automations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_automations" ADD CONSTRAINT "object_journey_automations_journey_id_object_journeys_id_fk" FOREIGN KEY ("journey_id") REFERENCES "public"."object_journeys"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_automations" ADD CONSTRAINT "object_journey_automations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_events" ADD CONSTRAINT "object_journey_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_events" ADD CONSTRAINT "object_journey_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_item_events" ADD CONSTRAINT "object_journey_item_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_item_events" ADD CONSTRAINT "object_journey_item_events_item_id_object_journey_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."object_journey_items"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_item_events" ADD CONSTRAINT "object_journey_item_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_items" ADD CONSTRAINT "object_journey_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_items" ADD CONSTRAINT "object_journey_items_journey_id_object_journeys_id_fk" FOREIGN KEY ("journey_id") REFERENCES "public"."object_journeys"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_items" ADD CONSTRAINT "object_journey_items_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_runs" ADD CONSTRAINT "object_journey_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_runs" ADD CONSTRAINT "object_journey_runs_automation_id_object_journey_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."object_journey_automations"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_stages" ADD CONSTRAINT "object_journey_stages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journey_stages" ADD CONSTRAINT "object_journey_stages_journey_id_object_journeys_id_fk" FOREIGN KEY ("journey_id") REFERENCES "public"."object_journeys"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journeys" ADD CONSTRAINT "object_journeys_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "object_journeys" ADD CONSTRAINT "object_journeys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "object_journey_automations_journey_idx" ON "object_journey_automations" USING btree ("journey_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "object_journey_events_pending_idx" ON "object_journey_events" USING btree ("tenant_id","processed_at","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "object_journey_item_events_item_idx" ON "object_journey_item_events" USING btree ("item_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "object_journey_items_uq" ON "object_journey_items" USING btree ("journey_id","object_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "object_journey_items_obj_idx" ON "object_journey_items" USING btree ("tenant_id","object","object_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "object_journey_runs_auto_idx" ON "object_journey_runs" USING btree ("automation_id","object_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "object_journey_runs_dedupe_uq" ON "object_journey_runs" USING btree ("automation_id","object_id","dedupe_key");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "object_journey_stages_uq" ON "object_journey_stages" USING btree ("journey_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "object_journeys_uq" ON "object_journeys" USING btree ("tenant_id","key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "object_journeys_object_idx" ON "object_journeys" USING btree ("tenant_id","object");--> statement-breakpoint
-- Jornadas de objetos: os eventos entram na fila pelo próprio banco, na mesma transação da mudança, qualquer que seja
-- o caminho (tela, importação, integração, sincronização do GLPI). Só grava se a empresa tem jornada ativa do objeto.
-- Tarefas criadas pelas automações das jornadas (isp.oj_skip = '1' na transação) não geram evento: evita repetição.
CREATE OR REPLACE FUNCTION isp_object_journey_event() RETURNS trigger AS $$
DECLARE
  obj text := TG_ARGV[0];
  oid uuid;
  typ text;
  dat jsonb := '{}'::jsonb;
BEGIN
  IF coalesce(current_setting('isp.oj_skip', true), '') = '1' THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM object_journeys j WHERE j.tenant_id = NEW.tenant_id AND j.object = obj AND j.active) THEN RETURN NEW; END IF;
  oid := NEW.id;
  IF TG_TABLE_NAME = 'leads' THEN
    IF TG_OP = 'INSERT' THEN typ := 'criado'; dat := jsonb_build_object('to', NEW.status);
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN typ := 'status_mudou'; dat := jsonb_build_object('from', OLD.status, 'to', NEW.status);
    END IF;
    IF NEW.deleted_at IS NOT NULL THEN typ := NULL; END IF;
  ELSIF TG_TABLE_NAME = 'contracts' THEN
    IF TG_OP = 'INSERT' THEN typ := 'criado'; dat := jsonb_build_object('to', NEW.stage);
    ELSIF NEW.stage IS DISTINCT FROM OLD.stage THEN typ := 'fase_mudou'; dat := jsonb_build_object('from', OLD.stage, 'to', NEW.stage);
    END IF;
  ELSIF TG_TABLE_NAME = 'activities' THEN
    IF TG_OP = 'INSERT' THEN typ := 'criado';
    ELSIF NEW.completed_at IS NOT NULL AND OLD.completed_at IS NULL THEN typ := 'concluida';
    END IF;
    IF NEW.deleted_at IS NOT NULL THEN typ := NULL; END IF;
  ELSIF TG_TABLE_NAME = 'survey_responses' THEN
    IF NEW.contact_id IS NULL THEN RETURN NEW; END IF;
    oid := NEW.contact_id; typ := 'pesquisa_respondida'; dat := jsonb_build_object('nps', NEW.nps_score, 'responseId', NEW.id);
  ELSIF TG_TABLE_NAME = 'glpi_queue_tickets' THEN
    IF TG_OP = 'INSERT' THEN typ := 'criado';
    ELSIF (NEW.solved_at IS NOT NULL AND OLD.solved_at IS NULL) OR (NEW.closed_at IS NOT NULL AND OLD.closed_at IS NULL AND OLD.solved_at IS NULL) THEN typ := 'solucionado';
    END IF;
  END IF;
  IF typ IS NOT NULL THEN
    INSERT INTO object_journey_events (tenant_id, object, object_id, type, data) VALUES (NEW.tenant_id, obj, oid, typ, dat);
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER leads_object_journey AFTER INSERT OR UPDATE OF status, deleted_at ON leads FOR EACH ROW EXECUTE FUNCTION isp_object_journey_event('lead');
--> statement-breakpoint
CREATE TRIGGER contracts_object_journey AFTER INSERT OR UPDATE OF stage ON contracts FOR EACH ROW EXECUTE FUNCTION isp_object_journey_event('contrato');
--> statement-breakpoint
CREATE TRIGGER activities_object_journey AFTER INSERT OR UPDATE OF completed_at ON activities FOR EACH ROW EXECUTE FUNCTION isp_object_journey_event('atividade');
--> statement-breakpoint
CREATE TRIGGER survey_responses_object_journey AFTER INSERT ON survey_responses FOR EACH ROW EXECUTE FUNCTION isp_object_journey_event('conta');
--> statement-breakpoint
CREATE TRIGGER glpi_queue_tickets_object_journey AFTER INSERT OR UPDATE OF solved_at, closed_at ON glpi_queue_tickets FOR EACH ROW EXECUTE FUNCTION isp_object_journey_event('chamado');
