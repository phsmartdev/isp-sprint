-- Corpo da proposta em blocos: dados da filial para a proposta (IE, endereço, contato e banco) e, no item da
-- oportunidade, o número do item (contrato/ata) e a unidade original (EVENTO, FOLHA, UST). Só acrescenta colunas.
-- Reverter: ALTER TABLE sales_branches DROP COLUMN proposal_data; ALTER TABLE opportunity_items DROP COLUMN item_code, DROP COLUMN unit_label;
ALTER TABLE "sales_branches" ADD COLUMN IF NOT EXISTS "proposal_data" jsonb DEFAULT '{}'::jsonb NOT NULL;
ALTER TABLE "opportunity_items" ADD COLUMN IF NOT EXISTS "item_code" text;
ALTER TABLE "opportunity_items" ADD COLUMN IF NOT EXISTS "unit_label" text;
