-- Chamados da cópia local que a integração atual do GLPI não enxerga mais (de outra instância ou de outro usuário
-- de integração): saem da lista e dos avisos, sem apagar. Só acrescenta colunas.
ALTER TABLE "glpi_queue_tickets" ADD COLUMN IF NOT EXISTS "removed_at" timestamptz;
ALTER TABLE "glpi_queue_tickets" ADD COLUMN IF NOT EXISTS "removed_reason" text;
