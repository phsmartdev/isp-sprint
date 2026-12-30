-- Duração da Sprint configurável por quadro (7, 15 ou 30 dias). Sem mudança, tudo continua semanal (7 dias).
-- Reverter: ALTER TABLE task_boards DROP COLUMN sprint_days, DROP COLUMN sprint_anchor; ALTER TABLE work_sprints DROP COLUMN period_days;
ALTER TABLE "task_boards" ADD COLUMN IF NOT EXISTS "sprint_days" integer DEFAULT 7 NOT NULL;
--> statement-breakpoint
ALTER TABLE "task_boards" ADD COLUMN IF NOT EXISTS "sprint_anchor" date;
--> statement-breakpoint
ALTER TABLE "task_boards" DROP CONSTRAINT IF EXISTS "task_boards_sprint_days_ck";
--> statement-breakpoint
ALTER TABLE "task_boards" ADD CONSTRAINT "task_boards_sprint_days_ck" CHECK ("sprint_days" in (7, 15, 30));
--> statement-breakpoint
ALTER TABLE "work_sprints" ADD COLUMN IF NOT EXISTS "period_days" integer DEFAULT 7 NOT NULL;
--> statement-breakpoint
ALTER TABLE "work_sprints" DROP CONSTRAINT IF EXISTS "work_sprints_period_days_ck";
--> statement-breakpoint
ALTER TABLE "work_sprints" ADD CONSTRAINT "work_sprints_period_days_ck" CHECK ("period_days" in (7, 15, 30));
--> statement-breakpoint
-- o Marketing já trabalhava em quinzenas: mantém 15 dias
UPDATE "task_boards" SET "sprint_days" = 15 WHERE "key" = 'marketing';
