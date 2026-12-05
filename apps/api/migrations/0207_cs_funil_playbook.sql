-- Funil do Sucesso do Cliente conforme o playbook de CS (05/12/2026):
-- 1) a etapa 4 passa a se chamar "Alinhamento CS" (a chave acompanhamento_inicial é mantida);
-- 2) toda empresa passa a ter o funil, mesmo sem nenhuma conta ainda (antes só nascia com a primeira conta).
UPDATE pipeline_stages st SET name = 'Alinhamento CS'
FROM pipelines p
WHERE p.id = st.pipeline_id AND p.key = 'sucesso_cliente' AND st.key = 'acompanhamento_inicial' AND st.name = 'Acompanhamento Inicial';
--> statement-breakpoint
INSERT INTO pipelines (tenant_id, key, name, description, segments, is_default, position)
SELECT t.id, 'sucesso_cliente', 'Sucesso do Cliente', 'Contas da carteira acompanhadas pelo Sucesso do Cliente (funil do módulo Sucesso do Cliente).', '{}'::text[], false,
       (SELECT count(*) FROM pipelines x WHERE x.tenant_id = t.id)
FROM tenants t
ON CONFLICT (tenant_id, key) DO NOTHING;
--> statement-breakpoint
INSERT INTO pipeline_stages (tenant_id, pipeline_id, key, name, kind, color, requirements, position, is_terminal)
SELECT p.tenant_id, p.id, v.key, v.name, v.kind, v.color, '{}'::jsonb, v.pos, v.kind <> 'open'
FROM pipelines p
CROSS JOIN (VALUES
  ('analise_demanda', 'Análise da Demanda', 'open', '#3B82F6', 0),
  ('planejamento', 'Planejamento', 'open', '#2F5986', 1),
  ('entrega', 'Entrega', 'open', '#6B7280', 2),
  ('acompanhamento_inicial', 'Alinhamento CS', 'open', '#1E3A5F', 3),
  ('adocao_engajamento', 'Adoção e Engajamento', 'open', '#06B6D4', 4),
  ('consolidacao_valor', 'Consolidação de Valor', 'open', '#16A34A', 5),
  ('expansao', 'Expansão', 'open', '#84CC16', 6),
  ('ganha', 'Cliente atendido', 'won', '#22C55E', 7),
  ('perdida', 'Não resolvido', 'lost', '#EF4444', 8)
) AS v(key, name, kind, color, pos)
WHERE p.key = 'sucesso_cliente'
  AND NOT EXISTS (SELECT 1 FROM pipeline_stages s2 WHERE s2.pipeline_id = p.id);
