ALTER TABLE mkt_studio_entries ADD COLUMN approval_stage text NOT NULL DEFAULT 'operacao' CHECK(approval_stage IN ('operacao','supervisor','gestor','concluida'));
--> statement-breakpoint
ALTER TABLE mkt_studio_entries ADD COLUMN traffic jsonb;
--> statement-breakpoint
ALTER TABLE mkt_studio_entries DROP CONSTRAINT mkt_studio_entries_kind_check;
--> statement-breakpoint
ALTER TABLE mkt_studio_entries ADD CONSTRAINT mkt_studio_entries_kind_check CHECK(kind IN ('editorial','material','bio','trafego'));
--> statement-breakpoint
-- Esta branch ainda não foi publicada. Registros de revisão antiga, se existirem, voltam para revisão nova sem autorização implícita.
UPDATE mkt_studio_entries SET state='rascunho',approval_stage='operacao',reviewed_by=NULL,review_note=NULL WHERE state IN ('revisao','aprovado','liberado');
--> statement-breakpoint
CREATE TABLE mkt_studio_decisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), entry_id uuid NOT NULL REFERENCES mkt_studio_entries(id),
 revision integer NOT NULL, stage text NOT NULL, action text NOT NULL, from_state text NOT NULL, to_state text NOT NULL,
 actor_id uuid NOT NULL REFERENCES users(id), actor_name text NOT NULL, note text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX mkt_studio_decisions_entry_idx ON mkt_studio_decisions(tenant_id,entry_id,revision,created_at);
--> statement-breakpoint
CREATE TABLE mkt_traffic_daily (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), entry_id uuid NOT NULL REFERENCES mkt_studio_entries(id),
 day date NOT NULL, spend_cents integer NOT NULL CHECK(spend_cents>=0), impressions integer NOT NULL CHECK(impressions>=0), clicks integer NOT NULL CHECK(clicks>=0), results integer CHECK(results>=0),
 source text NOT NULL, actor_id uuid NOT NULL REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT mkt_traffic_daily_uq UNIQUE(tenant_id,entry_id,day)
);
