-- Tipo Híbrido: contrato com mensalidade (itens recorrentes) e medição/venda no mesmo instrumento.
ALTER TABLE "contracts" DROP CONSTRAINT IF EXISTS "contracts_billing_ck";
--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_billing_ck" CHECK (billing_type in ('recorrente','frequente','medicao','hibrido'));
--> statement-breakpoint
-- contratos que já têm os dois tipos de item passam a Híbrido
UPDATE contracts c SET billing_type = 'hibrido', updated_at = now()
WHERE c.billing_type in ('medicao','recorrente')
  AND EXISTS (select 1 from contract_lines l where l.contract_id = c.id and l.classification = 'recorrente')
  AND EXISTS (select 1 from contract_lines l where l.contract_id = c.id and l.classification <> 'recorrente');
