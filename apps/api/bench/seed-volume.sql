-- Volume representativo para medir o orçamento (fase 6). Rodar SOMENTE numa cópia do banco de testes.
-- Parâmetros (psql -v): tenant, dir (usuário da Diretoria), centers, years_from, years_to, per_line (despesas por lançamento).
-- Tudo marcado com o prefixo BENCH para ser reconhecível.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL synchronous_commit = off;

INSERT INTO budget_accounts (tenant_id, code, name)
SELECT :'tenant', 'BENCH-' || a, 'Conta de volume ' || a FROM generate_series(1, 6) a
ON CONFLICT DO NOTHING;

INSERT INTO cost_centers (tenant_id, code, name, owner_ids)
SELECT :'tenant', 'BENCH' || lpad(c::text, 2, '0'), 'Centro de volume ' || c, ARRAY[:'dir']::uuid[] FROM generate_series(1, :centers) c
ON CONFLICT DO NOTHING;

CREATE TEMP TABLE bc AS SELECT id FROM cost_centers WHERE tenant_id = :'tenant' AND code LIKE 'BENCH%';
CREATE TEMP TABLE ba AS SELECT id FROM budget_accounts WHERE tenant_id = :'tenant' AND code LIKE 'BENCH-%';

INSERT INTO budget_plans (tenant_id, cost_center_id, year, quarter, status)
SELECT :'tenant', bc.id, y, q, 'aprovado' FROM bc, generate_series(:years_from, :years_to) y, generate_series(1, 4) q
ON CONFLICT DO NOTHING;

-- 4 lançamentos por centro × conta × mês
INSERT INTO budget_lines (tenant_id, plan_id, cost_center_id, account_id, what, month, amount_cents, unit_cents, approved_cents, first_approved_cents, status, approval_state, created_by)
SELECT :'tenant', p.id, p.cost_center_id, ba.id, 'BENCH item ' || i, p.year || '-' || lpad(m::text, 2, '0'), 500000, 500000, 500000, 500000, 'aprovado', 'aprovado', :'dir'
FROM budget_plans p JOIN bc ON bc.id = p.cost_center_id CROSS JOIN ba
CROSS JOIN LATERAL generate_series((p.quarter - 1) * 3 + 1, p.quarter * 3) m CROSS JOIN generate_series(1, 4) i
WHERE p.tenant_id = :'tenant' AND p.year BETWEEN :years_from AND :years_to;

CREATE TEMP TABLE bl AS SELECT id, cost_center_id, account_id, month FROM budget_lines WHERE tenant_id = :'tenant' AND what LIKE 'BENCH item %';

INSERT INTO budget_expenses (tenant_id, cost_center_id, account_id, line_id, occurred_on, description, amount_cents, created_by, status)
SELECT :'tenant', bl.cost_center_id, bl.account_id, bl.id, (bl.month || '-' || lpad((1 + (n % 27))::text, 2, '0'))::date, 'BENCH despesa ' || n, 1000 + (n * 37) % 9000, :'dir', 'valido'
FROM bl CROSS JOIN generate_series(1, :per_line) n;

-- metade das despesas com documento (só metadados: o volume é de linhas, não de bytes)
INSERT INTO budget_documents (tenant_id, cost_center_id, entity, entity_id, kind, name, mime, size, sha256, status, created_by)
SELECT :'tenant', e.cost_center_id, 'gasto', e.id, 'nota_fiscal', 'nota.pdf', 'application/pdf', 1024, md5(e.id::text) || md5(e.id::text), CASE WHEN random() < 0.8 THEN 'validada' ELSE 'enviada' END, :'dir'
FROM budget_expenses e WHERE e.tenant_id = :'tenant' AND e.description LIKE 'BENCH despesa %' AND random() < 0.5;

INSERT INTO budget_payables (tenant_id, cost_center_id, line_id, competence, due_on, amount_cents, external_id)
SELECT :'tenant', bl.cost_center_id, bl.id, bl.month, (bl.month || '-15')::date, 500000, 'BENCH-' || bl.id FROM bl;

INSERT INTO budget_payments (tenant_id, payable_id, line_id, paid_on, amount_cents, idempotency_key)
SELECT :'tenant', py.id, py.line_id, py.due_on, py.amount_cents, 'BENCH-' || py.id FROM budget_payables py WHERE py.tenant_id = :'tenant' AND py.external_id LIKE 'BENCH-%' AND random() < 0.9;

-- histórico: um registro de auditoria por despesa
INSERT INTO budget_events (tenant_id, cost_center_id, entity, entity_id, action, summary, actor_id)
SELECT :'tenant', e.cost_center_id, 'gasto', e.id, 'criado', 'BENCH gasto lançado', :'dir' FROM budget_expenses e WHERE e.tenant_id = :'tenant' AND e.description LIKE 'BENCH despesa %';

COMMIT;
ANALYZE;
