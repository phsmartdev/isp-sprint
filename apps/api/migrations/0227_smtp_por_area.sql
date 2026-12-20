-- Preserve o SMTP atual exclusivamente no canal Sistema.
ALTER TABLE "smtp_settings" ADD COLUMN "channel" text DEFAULT 'sistema' NOT NULL;
--> statement-breakpoint
ALTER TABLE "smtp_settings" DROP CONSTRAINT "smtp_settings_pkey";
--> statement-breakpoint
ALTER TABLE "smtp_settings" ADD CONSTRAINT "smtp_settings_tenant_channel_pk" PRIMARY KEY ("tenant_id","channel");
--> statement-breakpoint
ALTER TABLE "smtp_settings" ADD CONSTRAINT "smtp_settings_channel_ck" CHECK (channel in ('sistema','comercial','marketing','sucesso'));
--> statement-breakpoint
-- Histórico existente permanece imutável; null indica envio anterior à separação.
ALTER TABLE "email_messages" ADD COLUMN "smtp_channel" text;
--> statement-breakpoint
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_smtp_channel_ck" CHECK (smtp_channel in ('sistema','comercial','marketing','sucesso'));
