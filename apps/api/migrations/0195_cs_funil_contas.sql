-- Funil do Sucesso do Cliente (30/11/2026): etapas da jornada do playbook, cards = contas.
-- Análise da Demanda → Planejamento → Entrega → Acompanhamento Inicial → Adoção e Engajamento → Consolidação de Valor → Expansão.
-- As etapas antigas (Acionado, Diagnóstico, Plano de ação, Acompanhamento) saem do quadro; os cards abertos vão para a etapa equivalente.
INSERT INTO pipeline_stages (tenant_id, pipeline_id, key, name, kind, color, requirements, position, is_terminal)
SELECT p.tenant_id, p.id, v.key, v.name, 'open', v.color, '{}'::jsonb, v.pos, false
FROM pipelines p
CROSS JOIN (VALUES
  ('analise_demanda', 'Análise da Demanda', '#3B82F6', 0),
  ('planejamento', 'Planejamento', '#2F5986', 1),
  ('entrega', 'Entrega', '#6B7280', 2),
  ('acompanhamento_inicial', 'Acompanhamento Inicial', '#1E3A5F', 3),
  ('adocao_engajamento', 'Adoção e Engajamento', '#06B6D4', 4),
  ('consolidacao_valor', 'Consolidação de Valor', '#16A34A', 5),
  ('expansao', 'Expansão', '#84CC16', 6)
) AS v(key, name, color, pos)
WHERE p.key = 'sucesso_cliente'
ON CONFLICT (pipeline_id, key) DO UPDATE SET name = EXCLUDED.name, color = EXCLUDED.color, position = EXCLUDED.position, active = true, kind = 'open', is_terminal = false;
--> statement-breakpoint
-- cards abertos: etapa antiga → nova
UPDATE opportunities o SET stage = CASE o.stage
    WHEN 'acionado' THEN 'analise_demanda'
    WHEN 'diagnostico' THEN 'analise_demanda'
    WHEN 'plano_acao' THEN 'planejamento'
    WHEN 'acompanhamento' THEN 'acompanhamento_inicial'
    ELSE o.stage END,
  stage_changed_at = now(), updated_at = now()
FROM pipelines p
WHERE p.id = o.pipeline_id AND p.key = 'sucesso_cliente' AND o.stage IN ('acionado', 'diagnostico', 'plano_acao', 'acompanhamento');
--> statement-breakpoint
UPDATE pipeline_stages st SET active = false
FROM pipelines p
WHERE p.id = st.pipeline_id AND p.key = 'sucesso_cliente' AND st.key IN ('acionado', 'diagnostico', 'plano_acao', 'acompanhamento');
--> statement-breakpoint
UPDATE pipeline_stages st SET position = 7 + (CASE st.key WHEN 'ganha' THEN 0 ELSE 1 END)
FROM pipelines p
WHERE p.id = st.pipeline_id AND p.key = 'sucesso_cliente' AND st.key IN ('ganha', 'perdida');
--> statement-breakpoint
-- o funil saiu do Comercial: deixa de ser opção de funil nas Oportunidades e mora no módulo Sucesso do Cliente
UPDATE pipelines SET description = 'Contas da carteira acompanhadas pelo Sucesso do Cliente (funil do módulo Sucesso do Cliente).' WHERE key = 'sucesso_cliente';
--> statement-breakpoint
-- Quadro de Tarefas do Sucesso do Cliente passa a vir ligado (era opcional)
UPDATE tenant_modules SET disabled_features = array_remove(disabled_features, 'crm.quadro_sucesso') WHERE module = 'crm';
