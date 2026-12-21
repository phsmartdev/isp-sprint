ALTER TABLE mkt_digital_profiles ADD COLUMN last_collect_at timestamptz, ADD COLUMN last_collect_status text CHECK (last_collect_status IN ('ok','erro')), ADD COLUMN last_collect_message text;
