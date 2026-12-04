ALTER TABLE "opportunities" ADD COLUMN "reference_pricing" boolean;
--> statement-breakpoint
ALTER TABLE "opportunity_items" ADD COLUMN "basket_kind" text;
--> statement-breakpoint
ALTER TABLE "opportunity_items" ADD COLUMN "reference_unit_cents" bigint;
