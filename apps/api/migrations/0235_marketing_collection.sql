ALTER TABLE mkt_social_connections ADD COLUMN IF NOT EXISTS configured_by uuid REFERENCES users(id), ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz, ADD COLUMN IF NOT EXISTS last_success_at timestamptz, ADD COLUMN IF NOT EXISTS last_error text;
--> statement-breakpoint
ALTER TABLE mkt_studio_metrics DROP CONSTRAINT IF EXISTS mkt_studio_metrics_uq;
--> statement-breakpoint
DROP INDEX IF EXISTS mkt_studio_metrics_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX mkt_studio_metrics_uq ON mkt_studio_metrics(tenant_id,channel,profile,scope,start_on,end_on,metric,method);
