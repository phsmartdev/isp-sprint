-- Orçamento hierárquico: área (consolida) › setor › centro do time; gestores da área e liderança do setor descem.
ALTER TABLE "cost_centers" ADD COLUMN "kind" text DEFAULT 'centro' NOT NULL;--> statement-breakpoint
ALTER TABLE "cost_centers" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cost_centers" ADD CONSTRAINT "cost_centers_parent_id_cost_centers_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."cost_centers"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cost_centers_parent_idx" ON "cost_centers" USING btree ("parent_id");--> statement-breakpoint
ALTER TABLE "cost_centers" ADD CONSTRAINT "cost_centers_kind_ck" CHECK (kind in ('area','setor','centro'));