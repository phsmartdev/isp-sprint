DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_digital_profiles_tenant_id_uq') THEN ALTER TABLE mkt_digital_profiles ADD CONSTRAINT mkt_digital_profiles_tenant_id_uq UNIQUE(tenant_id,id); END IF; END $$;
--> statement-breakpoint
CREATE TABLE mkt_competitive_posts (
 tenant_id uuid NOT NULL REFERENCES tenants(id), profile_id uuid NOT NULL,
 external_id text NOT NULL, published_at timestamptz NOT NULL, caption text NOT NULL, format text NOT NULL, permalink text NOT NULL,
 likes integer CHECK(likes>=0), comments integer CHECK(comments>=0), collected_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,profile_id,external_id), FOREIGN KEY(tenant_id,profile_id) REFERENCES mkt_digital_profiles(tenant_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX mkt_competitive_posts_period_idx ON mkt_competitive_posts(tenant_id,published_at DESC);
