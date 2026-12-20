CREATE TABLE mkt_social_connections (
 tenant_id uuid NOT NULL REFERENCES tenants(id), channel text NOT NULL CHECK(channel IN ('instagram','linkedin','tiktok','spotify')),
 profile_id text NOT NULL, profile_url text NOT NULL, api_version text NOT NULL, encrypted_token text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tenant_id,channel)
);
