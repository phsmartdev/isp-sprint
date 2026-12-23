INSERT INTO "rep_sources" ("tenant_id","name","kind","site_url")
SELECT t."tenant_id", p.name, 'imprensa', p.url FROM "rep_settings" t CROSS JOIN (VALUES
  ('SE Notícias','https://senoticias.com.br/','senoticias.com.br'),
  ('NE Notícias','https://www.nenoticias.com.br/','nenoticias.com.br'),
  ('Fan F1','https://fanf1.com.br/','fanf1.com.br'),
  ('A8 Sergipe','https://a8se.com/','a8se.com'),
  ('93 Notícias','https://93noticias.com.br/','93noticias.com.br'),
  ('Faxaju','https://www.faxaju.com.br/','faxaju.com.br'),
  ('Destaque Notícias','https://www.destaquenoticias.com.br/','destaquenoticias.com.br'),
  ('Hora News','https://horanews.net/','horanews.net'),
  ('RO Acontece','https://roacontece.com.br/','roacontece.com.br'),
  ('Portal Jornal SE','https://portaljornalse.com.br/','portaljornalse.com.br'),
  ('SE Por Dentro','https://sepordentro.com.br/','sepordentro.com.br'),
  ('Observatório Sergipe','https://observatoriosergipe.com.br/','observatoriosergipe.com.br'),
  ('Fausto Leite','https://faustoleite.com.br/','faustoleite.com.br'),
  ('Política de Fato','http://politicadefato.com.br/','politicadefato.com.br'),
  ('Portal Lagartense','https://lagartense.com.br/','lagartense.com.br')
) AS p(name, url, host)
WHERE t."seeded_at" IS NOT NULL AND NOT (p.host = ANY(t."removed_hosts"))
  AND NOT EXISTS (SELECT 1 FROM "rep_sources" s WHERE s."tenant_id" = t."tenant_id" AND s."kind" <> 'busca' AND regexp_replace(lower(coalesce(s."site_url", s."feed_url")), '^https?://(www[.]|m[.])?([^/]+).*$', '\2') = p.host)
  AND (SELECT count(*) FROM "rep_sources" s WHERE s."tenant_id" = t."tenant_id") <= 85;
--> statement-breakpoint
UPDATE "rep_sources" SET "next_at" = now() WHERE "active" AND "searched" IS NOT NULL;
