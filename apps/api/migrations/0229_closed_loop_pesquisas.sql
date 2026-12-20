ALTER TABLE "cs_surveys" ADD COLUMN "stakeholder_id" uuid;
--> statement-breakpoint
ALTER TABLE "cs_surveys" ADD CONSTRAINT "cs_surveys_stakeholder_id_account_stakeholders_id_fk" FOREIGN KEY ("stakeholder_id") REFERENCES "public"."account_stakeholders"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cs_surveys" ADD COLUMN "survey_response_id" uuid;
--> statement-breakpoint
ALTER TABLE "cs_surveys" ADD CONSTRAINT "cs_surveys_survey_response_id_survey_responses_id_fk" FOREIGN KEY ("survey_response_id") REFERENCES "public"."survey_responses"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cs_surveys" ADD COLUMN "followup_activity_id" uuid;
--> statement-breakpoint
ALTER TABLE "cs_surveys" ADD CONSTRAINT "cs_surveys_followup_activity_id_activities_id_fk" FOREIGN KEY ("followup_activity_id") REFERENCES "public"."activities"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "survey_invites" ADD COLUMN "delivery_status" text;
--> statement-breakpoint
ALTER TABLE "survey_invites" ADD COLUMN "last_send_attempt_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "survey_invites" ADD COLUMN "send_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "survey_responses" ADD COLUMN "followup_activity_id" uuid;
--> statement-breakpoint
ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_followup_activity_id_activities_id_fk" FOREIGN KEY ("followup_activity_id") REFERENCES "public"."activities"("id") ON DELETE no action ON UPDATE no action;
