-- Organograma: quem ocupa a unidade (nome e cargo), antes de virar stakeholder. Só acrescenta colunas.
ALTER TABLE "account_org_units" ADD COLUMN IF NOT EXISTS "holder_name" text;
ALTER TABLE "account_org_units" ADD COLUMN IF NOT EXISTS "holder_title" text;
