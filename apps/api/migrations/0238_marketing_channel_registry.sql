CREATE TABLE mkt_digital_entities (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
 scope text NOT NULL CHECK(scope IN ('proprio','concorrente')), name text NOT NULL,
 website text, segment text NOT NULL DEFAULT '', region text NOT NULL DEFAULT '',
 active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX mkt_digital_entities_name_uq ON mkt_digital_entities(tenant_id,scope,lower(name));
--> statement-breakpoint
CREATE TABLE mkt_digital_profiles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
 entity_id uuid NOT NULL, channel text NOT NULL CHECK(channel IN ('instagram','facebook','linkedin','youtube','tiktok','spotify')),
 name text NOT NULL, profile_url text NOT NULL, profile_id text,
 active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,entity_id) REFERENCES mkt_digital_entities(tenant_id,id),
 UNIQUE(tenant_id,channel,profile_url), UNIQUE(tenant_id,channel,profile_id)
);
--> statement-breakpoint
CREATE INDEX mkt_digital_profiles_entity_idx ON mkt_digital_profiles(tenant_id,entity_id);
--> statement-breakpoint
ALTER TABLE mkt_social_connections DROP CONSTRAINT mkt_social_connections_pkey;
--> statement-breakpoint
ALTER TABLE mkt_social_connections ADD PRIMARY KEY(tenant_id,channel,profile_id);
