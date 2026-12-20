ALTER TABLE "integrations" DROP CONSTRAINT "integrations_kind_ck";
--> statement-breakpoint
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_kind_ck" CHECK ("kind" IN ('ixc','zapi','zapsign','glpi','whatsapp','meta','site','youtube','zenith','openai','anthropic','wordpress','ga4'));
