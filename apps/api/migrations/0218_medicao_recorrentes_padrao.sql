ALTER TABLE "measurement_report_settings" ALTER COLUMN "include_recurring" SET DEFAULT true;--> statement-breakpoint
-- relatório de medição: mensalidades entram por padrão (11/12/2026)
UPDATE "measurement_report_settings" SET "include_recurring" = true;
