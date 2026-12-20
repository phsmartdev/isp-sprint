CREATE TABLE IF NOT EXISTS mkt_publications (
 tenant_id uuid NOT NULL REFERENCES tenants(id), target text NOT NULL CHECK (target IN ('brand-public','brand-staff','bio-public')),
 enabled boolean NOT NULL DEFAULT false, generation integer NOT NULL DEFAULT 0 CHECK(generation>=0),
 delivered_generation integer NOT NULL DEFAULT -1, sequence bigint NOT NULL DEFAULT 0 CHECK(sequence>=0),
 withdraw_pending boolean NOT NULL DEFAULT false, next_attempt_at timestamptz, last_delivery_at timestamptz,
 lease_expires_at timestamptz, last_error text, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,target)
);
