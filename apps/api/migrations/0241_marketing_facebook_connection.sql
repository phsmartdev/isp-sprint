ALTER TABLE mkt_social_connections DROP CONSTRAINT IF EXISTS mkt_social_connections_channel_check;
--> statement-breakpoint
ALTER TABLE mkt_social_connections ADD CONSTRAINT mkt_social_connections_channel_check CHECK(channel IN ('instagram','facebook','linkedin','tiktok','spotify'));
