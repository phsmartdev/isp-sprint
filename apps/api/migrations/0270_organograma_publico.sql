-- Organograma do setor público: cargos políticos, blocos que agrupam unidades, gabinete, secretaria especial e órgão.
-- E a ordem das unidades (a do cadastro), para o organograma não ficar em ordem alfabética. Só acrescenta.
ALTER TABLE "account_org_units" DROP CONSTRAINT IF EXISTS "account_org_units_kind_ck";
ALTER TABLE "account_org_units" ADD CONSTRAINT "account_org_units_kind_ck" CHECK ("kind" IN ('cargo_politico', 'bloco', 'gabinete', 'secretaria', 'secretaria_especial', 'orgao', 'unidade', 'filial', 'diretoria', 'departamento', 'setor', 'equipe', 'orgao_relacionado'));
ALTER TABLE "account_org_units" ADD COLUMN IF NOT EXISTS "position" integer NOT NULL DEFAULT 0;
-- o que já existe fica na ordem alfabética de hoje
UPDATE "account_org_units" u SET "position" = r.n
FROM (SELECT id, row_number() OVER (PARTITION BY contact_id, parent_id ORDER BY name) AS n FROM "account_org_units") r
WHERE r.id = u.id;
