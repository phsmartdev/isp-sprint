ALTER TABLE "contracts" DROP CONSTRAINT "contracts_regime_ck";--> statement-breakpoint
ALTER TABLE "contract_commitments" ADD COLUMN "budget_line" text;--> statement-breakpoint
ALTER TABLE "contract_opportunity_lines" ADD COLUMN "commitment_item_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_regime_ck" CHECK (legal_regime in ('privado','lei_8666','lei_14133','lei_13303','outro'));--> statement-breakpoint
-- contas sem natureza: governamental = pública; demais = privada (o cadastro passa a pedir a natureza)
UPDATE "contacts" SET "nature" = CASE WHEN "segment" = 'governamental' THEN 'publica' ELSE 'privada' END WHERE "nature" IS NULL;
