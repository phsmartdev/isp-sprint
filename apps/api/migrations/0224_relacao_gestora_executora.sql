-- Relações entre contas da cadeia de contratação sem contrato: quem paga › quem gerencia (gestora) › quem executa (executora).
ALTER TABLE "account_relations" DROP CONSTRAINT IF EXISTS "account_relations_kind_ck";
--> statement-breakpoint
ALTER TABLE "account_relations" ADD CONSTRAINT "account_relations_kind_ck" CHECK (kind in ('matriz','orgao_superior','gestora','executora','membro','parceira','fornecedora','concorrente','influencia','outro'));
