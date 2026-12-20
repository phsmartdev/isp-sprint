ALTER TABLE mkt_studio_metrics ADD COLUMN IF NOT EXISTS basis text NOT NULL DEFAULT 'periodo' CHECK (basis IN ('estoque','acumulado','periodo'));
--> statement-breakpoint
UPDATE mkt_studio_metrics SET basis='estoque' WHERE metric IN ('seguidores','inscritos') AND start_on=end_on;
--> statement-breakpoint
UPDATE mkt_studio_metrics SET basis='acumulado' WHERE method='api' AND channel IN ('instagram','linkedin','youtube','tiktok','spotify') AND metric NOT IN ('seguidores','inscritos') AND start_on=end_on;
--> statement-breakpoint
DROP INDEX IF EXISTS mkt_studio_metrics_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX mkt_studio_metrics_uq ON mkt_studio_metrics(tenant_id,channel,profile,scope,start_on,end_on,metric,method,basis);
