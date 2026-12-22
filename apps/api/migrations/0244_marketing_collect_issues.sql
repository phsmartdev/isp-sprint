ALTER TABLE mkt_digital_profiles ADD COLUMN last_collect_issues jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE mkt_competitive_posts ADD COLUMN cover_url text;
