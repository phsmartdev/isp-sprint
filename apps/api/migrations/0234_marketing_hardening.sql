ALTER TABLE mkt_studio_entries ADD COLUMN IF NOT EXISTS supervisor_id uuid REFERENCES users(id), ADD COLUMN IF NOT EXISTS manager_id uuid REFERENCES users(id);
--> statement-breakpoint
ALTER TABLE mkt_traffic_daily ADD COLUMN IF NOT EXISTS expense_id uuid REFERENCES budget_expenses(id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS mkt_traffic_expense_uq ON mkt_traffic_daily(tenant_id, expense_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS mkt_studio_owner_idx ON mkt_studio_entries(tenant_id, owner_id, updated_at DESC);
