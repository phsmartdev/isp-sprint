CREATE TABLE mkt_studio_entries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
 kind text NOT NULL CHECK (kind IN ('editorial','material','bio')), audience text NOT NULL CHECK (audience IN ('interno','colaborador','externo')),
 state text NOT NULL DEFAULT 'rascunho' CHECK (state IN ('rascunho','revisao','ajustes','aprovado','liberado','publicado','revogado')),
 title text NOT NULL, description text NOT NULL DEFAULT '', channel text NOT NULL,
 link text, scheduled_on date, published_on date, task_id uuid REFERENCES mkt_cards(id), owner_id uuid NOT NULL REFERENCES users(id),
 revision integer NOT NULL DEFAULT 1 CHECK(revision > 0), position integer NOT NULL DEFAULT 0,
 file_name text, file_mime text, file_data text, reviewed_by uuid REFERENCES users(id), review_note text,
 updated_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX mkt_studio_entries_tenant_idx ON mkt_studio_entries(tenant_id,kind,state);
--> statement-breakpoint
CREATE TABLE mkt_studio_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
 entry_id uuid NOT NULL REFERENCES mkt_studio_entries(id), revision integer NOT NULL, snapshot jsonb NOT NULL,
 actor_id uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT mkt_studio_versions_uq UNIQUE(tenant_id,entry_id,revision)
);
--> statement-breakpoint
CREATE TABLE mkt_studio_metrics (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
 channel text NOT NULL, profile text NOT NULL, scope text NOT NULL CHECK(scope IN ('proprio','concorrente')),
 start_on date NOT NULL, end_on date NOT NULL CHECK(end_on>=start_on),
 metric text NOT NULL, value integer NOT NULL CHECK(value>=0), source text NOT NULL,
 method text NOT NULL CHECK(method IN ('importado','api')), actor_id uuid NOT NULL REFERENCES users(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT mkt_studio_metrics_uq UNIQUE(tenant_id,channel,profile,scope,start_on,end_on,metric)
);
--> statement-breakpoint
CREATE INDEX mkt_studio_metrics_tenant_idx ON mkt_studio_metrics(tenant_id,channel,end_on);
