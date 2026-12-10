CREATE INDEX IF NOT EXISTS "contracts_opp_idx" ON "contracts" USING btree ("opportunity_id");
--> statement-breakpoint
DROP INDEX IF EXISTS "contracts_opp_uq";
