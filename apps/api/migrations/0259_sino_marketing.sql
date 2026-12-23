-- O sino passa a mostrar o Marketing e os quadros. O que é antigo e já foi resolvido entra como lido, para não virar uma enxurrada.
UPDATE "user_notifications" n SET "read_at" = now() WHERE n."read_at" IS NULL AND n."module" IN ('marketing','campanhas','quadro')
  AND NOT (n."event" = 'marketing.studio.aprovacao' AND EXISTS (SELECT 1 FROM "mkt_studio_entries" e WHERE e."tenant_id" = n."tenant_id" AND e."state" = 'revisao' AND n."dedupe_key" = 'mkt:' || e."id" || ':' || e."revision" || ':' || e."approval_stage"))
  AND NOT (n."event" <> 'marketing.studio.aprovacao' AND n."created_at" > now() - interval '3 days');
--> statement-breakpoint
UPDATE "user_notifications" n SET "title" = left('Pedido de aprovação: ' || e."title", 200), "body" = NULL, "link" = '/marketing/studio?tab=review&entry=' || e."id"
  FROM "mkt_studio_entries" e WHERE n."event" = 'marketing.studio.aprovacao' AND n."read_at" IS NULL AND e."tenant_id" = n."tenant_id" AND e."state" = 'revisao' AND n."dedupe_key" = 'mkt:' || e."id" || ':' || e."revision" || ':' || e."approval_stage";
