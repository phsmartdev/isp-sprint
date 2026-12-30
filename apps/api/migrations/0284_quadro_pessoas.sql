-- Pessoas de cada quadro escolhidas na configuração, entre quem está liberado no módulo do quadro (30/12/2026).
-- NULL = automático (Marketing: todos os liberados no módulo; departamentos: as equipes configuradas).
-- Reverter: ALTER TABLE task_boards DROP COLUMN member_ids;
ALTER TABLE "task_boards" ADD COLUMN IF NOT EXISTS "member_ids" uuid[];
