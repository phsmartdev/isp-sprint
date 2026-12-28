-- ABM fase 5 (complemento): pedido de compra aberto a partir da play do trimestre leva o vínculo com a play.
-- Reverter: ALTER TABLE purchase_requests DROP COLUMN quarter_play_id;
ALTER TABLE "purchase_requests" ADD COLUMN IF NOT EXISTS "quarter_play_id" uuid REFERENCES "abm_quarter_plays"("id");
CREATE INDEX IF NOT EXISTS "purchase_requests_qplay_idx" ON "purchase_requests" ("tenant_id","quarter_play_id") WHERE "quarter_play_id" IS NOT NULL;
