CREATE TABLE IF NOT EXISTS mkt_meta_content (
 tenant_id uuid NOT NULL, channel text NOT NULL, profile_id text NOT NULL,
 kind text NOT NULL, external_id text NOT NULL, parent_id text, published_at timestamptz,
 text text, permalink text, format text, metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
 collected_at timestamptz NOT NULL DEFAULT now(), detail_at timestamptz,
 PRIMARY KEY (tenant_id,channel,profile_id,kind,external_id),
 FOREIGN KEY (tenant_id,channel,profile_id) REFERENCES mkt_social_connections(tenant_id,channel,profile_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS mkt_meta_content_date_idx ON mkt_meta_content(tenant_id,channel,profile_id,published_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS mkt_meta_collection_state (
 tenant_id uuid NOT NULL, channel text NOT NULL, profile_id text NOT NULL,
 stream text NOT NULL, cursor text, status text NOT NULL, attempted_at timestamptz NOT NULL, success_at timestamptz,
 PRIMARY KEY (tenant_id,channel,profile_id,stream),
 FOREIGN KEY (tenant_id,channel,profile_id) REFERENCES mkt_social_connections(tenant_id,channel,profile_id) ON DELETE CASCADE
);
