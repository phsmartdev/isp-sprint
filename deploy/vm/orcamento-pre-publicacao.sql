-- Relatório de pré-publicação da gestão orçamentária (fase 6). SÓ LEITURA: não altera nada.
-- Na VM:  sudo -u postgres psql -d <banco> -f /opt/revops/deploy/vm/orcamento-pre-publicacao.sql
-- (ou: psql "$DATABASE_URL" -f ...). Cada bloco mostra o que conferir antes e depois de atualizar.
\set ON_ERROR_STOP on
\pset pager off
BEGIN TRANSACTION READ ONLY;

\echo '== 1. Papéis do orçamento (regra ligada? quantas pessoas por papel) =='
SELECT t.name AS empresa, (s.enforced_at IS NOT NULL) AS regra_ligada,
       count(*) FILTER (WHERE a.role = 'diretoria') AS diretoria,
       count(*) FILTER (WHERE a.role = 'gestao') AS gestao,
       count(*) FILTER (WHERE a.role = 'lideranca') AS lideranca
FROM tenants t
LEFT JOIN budget_access_settings s ON s.tenant_id = t.id
LEFT JOIN budget_access a ON a.tenant_id = t.id
GROUP BY t.name, s.enforced_at ORDER BY 1;

\echo '== 2. Regra ligada sem exatamente uma Diretoria (deve ficar vazio) =='
SELECT t.name AS empresa, count(a.*) FILTER (WHERE a.role = 'diretoria') AS diretoria
FROM tenants t JOIN budget_access_settings s ON s.tenant_id = t.id AND s.enforced_at IS NOT NULL
LEFT JOIN budget_access a ON a.tenant_id = t.id
GROUP BY t.name HAVING count(a.*) FILTER (WHERE a.role = 'diretoria') <> 1;

\echo '== 3. Liderança com mais ou menos de um centro (deve ficar vazio) =='
SELECT u.name, u.email, coalesce(array_length(a.cost_center_ids, 1), 0) AS centros
FROM budget_access a JOIN users u ON u.id = a.user_id
WHERE a.role = 'lideranca' AND coalesce(array_length(a.cost_center_ids, 1), 0) <> 1;

\echo '== 4. Centros ativos sem ninguém da Gestão (com a regra ligada) =='
SELECT t.name AS empresa, c.code, c.name
FROM cost_centers c JOIN tenants t ON t.id = c.tenant_id
JOIN budget_access_settings s ON s.tenant_id = c.tenant_id AND s.enforced_at IS NOT NULL
WHERE NOT EXISTS (SELECT 1 FROM budget_access a WHERE a.tenant_id = c.tenant_id AND a.role = 'gestao' AND c.id = ANY (a.cost_center_ids))
ORDER BY 1, 2;

\echo '== 5. Pessoas com perfil Diretoria sem papel no orçamento (perdem o acesso se a regra estiver ligada) =='
SELECT t.name AS empresa, u.name, u.email
FROM users u JOIN tenants t ON t.id = u.tenant_id
JOIN budget_access_settings s ON s.tenant_id = u.tenant_id AND s.enforced_at IS NOT NULL
WHERE u.active AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.key = 'diretoria')
  AND NOT EXISTS (SELECT 1 FROM budget_access a WHERE a.user_id = u.id);

\echo '== 6. Despesas válidas sem documento validado nem exceção, por mês (últimos 12 meses) =='
SELECT to_char(e.occurred_on, 'YYYY-MM') AS mes, count(*) AS despesas,
       count(*) FILTER (WHERE d.id IS NULL) AS sem_documento,
       count(*) FILTER (WHERE d.status = 'enviada') AS aguardando_validacao,
       count(*) FILTER (WHERE d.status = 'recusada') AS recusadas
FROM budget_expenses e
LEFT JOIN LATERAL (SELECT id, status FROM budget_documents x WHERE x.entity = 'gasto' AND x.entity_id = e.id AND x.status <> 'substituida' AND x.deleted_at IS NULL ORDER BY x.version DESC LIMIT 1) d ON true
WHERE e.status = 'valido' AND e.occurred_on >= date_trunc('month', now()) - interval '11 months'
  AND (d.id IS NULL OR d.status NOT IN ('validada', 'excecao'))
GROUP BY 1 ORDER BY 1;

\echo '== 7. Despesas sem origem (sem lançamento planejado e sem compra), por mês =='
SELECT to_char(occurred_on, 'YYYY-MM') AS mes, count(*) AS despesas, sum(amount_cents) / 100.0 AS reais
FROM budget_expenses WHERE status = 'valido' AND line_id IS NULL AND purchase_id IS NULL
  AND occurred_on >= date_trunc('month', now()) - interval '11 months'
GROUP BY 1 ORDER BY 1;

\echo '== 8. Compras aprovadas ou compradas sem reserva de saldo =='
SELECT t.name AS empresa, p.status, count(*) AS compras
FROM purchase_requests p JOIN tenants t ON t.id = p.tenant_id
WHERE p.status IN ('aprovado', 'comprado') AND NOT EXISTS (SELECT 1 FROM budget_reservations r WHERE r.purchase_id = p.id)
GROUP BY 1, 2 ORDER BY 1, 2;

\echo '== 9. Mesma nota lançada mais de uma vez na mesma compra (impede o índice da migração 0267) =='
SELECT p.title AS compra, e.invoice_key AS nota, count(*) AS vezes
FROM budget_expenses e JOIN purchase_requests p ON p.id = e.purchase_id
WHERE e.status = 'valido' AND e.invoice_key IS NOT NULL
GROUP BY p.title, e.tenant_id, e.purchase_id, e.invoice_key HAVING count(*) > 1;

\echo '== 10. Possíveis despesas em dobro (mesmo centro, fornecedor, valor e dia) =='
SELECT c.code AS centro, e.occurred_on AS dia, e.amount_cents / 100.0 AS reais, count(*) AS vezes
FROM budget_expenses e JOIN cost_centers c ON c.id = e.cost_center_id
WHERE e.status = 'valido' AND e.supplier_id IS NOT NULL
GROUP BY c.code, e.cost_center_id, e.supplier_id, e.amount_cents, e.occurred_on HAVING count(*) > 1
ORDER BY dia DESC LIMIT 50;

\echo '== 11. Meses fechados sem versão gravada (depois da 0266 deve ficar vazio) =='
SELECT t.name AS empresa, c.month
FROM budget_closings c JOIN tenants t ON t.id = c.tenant_id
WHERE c.status = 'fechado'
  AND to_regclass('budget_closing_versions') IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM budget_closing_versions v WHERE v.closing_id = c.id);

\echo '== 12. Títulos vencidos sem pagamento =='
SELECT to_char(py.due_on, 'YYYY-MM') AS vencimento, count(*) AS titulos, sum(py.amount_cents) / 100.0 AS reais
FROM budget_payables py
WHERE py.status = 'aberto' AND py.due_on < current_date
  AND coalesce((SELECT sum(CASE WHEN pm.kind = 'estorno' THEN -pm.amount_cents ELSE pm.amount_cents END) FROM budget_payments pm WHERE pm.payable_id = py.id), 0) < py.amount_cents
GROUP BY 1 ORDER BY 1;

\echo '== 13. Volume (para comparar com a medição de desempenho) =='
SELECT (SELECT count(*) FROM cost_centers) AS centros, (SELECT count(*) FROM budget_lines) AS lancamentos,
       (SELECT count(*) FROM budget_expenses) AS despesas, (SELECT count(*) FROM budget_documents) AS documentos,
       (SELECT count(*) FROM budget_events) AS auditoria, pg_size_pretty(pg_database_size(current_database())) AS banco;

ROLLBACK;
