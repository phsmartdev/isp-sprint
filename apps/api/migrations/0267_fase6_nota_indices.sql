-- Fase 6: a mesma nota não entra duas vezes na mesma compra, mesmo sem fornecedor definido.
-- Só acrescenta um índice. Se já houver repetição gravada, o índice não é criado (aviso no log) e a conferência do sistema continua valendo.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "budget_expenses"
    WHERE "status" = 'valido' AND "purchase_id" IS NOT NULL AND "invoice_key" IS NOT NULL
    GROUP BY "tenant_id", "purchase_id", "invoice_key" HAVING count(*) > 1
  ) THEN
    RAISE NOTICE 'budget_expenses: há notas repetidas na mesma compra; índice budget_expenses_purchase_invoice_uq não criado. Veja o relatório de pré-publicação.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "budget_expenses_purchase_invoice_uq" ON "budget_expenses" ("tenant_id", "purchase_id", "invoice_key")
      WHERE "status" = 'valido' AND "purchase_id" IS NOT NULL AND "invoice_key" IS NOT NULL;
  END IF;
END $$;

-- Situação do documento de cada despesa/pagamento (último documento válido): a consulta não informa o tenant,
-- então o índice (tenant_id, entity, entity_id) não servia. Medido com 138 mil despesas: de mais de 45 s para 0,15 s.
CREATE INDEX IF NOT EXISTS "budget_documents_entity_ver_idx" ON "budget_documents" ("entity", "entity_id", "version" DESC);

-- Medidos com volume representativo (20 centros, 3 anos, 138 mil despesas), ver docs/ORCAMENTO_DESEMPENHO.md:
-- pagamentos por título (checklist do fechamento: 9,2 s → 0,13 s)
CREATE INDEX IF NOT EXISTS "budget_payments_payable_idx" ON "budget_payments" ("payable_id");
-- despesas por lançamento (movimentações: 9,4 s → 0,08 s)
CREATE INDEX IF NOT EXISTS "budget_expenses_line_idx" ON "budget_expenses" ("line_id") WHERE "line_id" IS NOT NULL;
-- títulos por centro e vencimento (fechamento e governança)
CREATE INDEX IF NOT EXISTS "budget_payables_cc_due_idx" ON "budget_payables" ("tenant_id", "cost_center_id", "due_on");
