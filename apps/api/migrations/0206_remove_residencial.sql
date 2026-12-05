-- Segmento "residencial" saiu do sistema (05/12/2026): dados residenciais sem uso são apagados; o que estiver em uso
-- vira corporativo (contatos) ou fica desativado (planos e jornadas com histórico).
ALTER TABLE "contacts" DROP CONSTRAINT "contacts_segment_ck";--> statement-breakpoint
UPDATE contacts SET segment = 'empresarial' WHERE segment = 'residencial';--> statement-breakpoint
-- planos residenciais: apaga os nunca usados; os usados ficam desativados como corporativos
DELETE FROM plans p WHERE p.segment = 'residencial'
  AND NOT EXISTS (SELECT 1 FROM opportunities o WHERE o.plan_id = p.id)
  AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.plan_id = p.id);--> statement-breakpoint
UPDATE plans SET segment = 'empresarial', active = false WHERE segment = 'residencial';--> statement-breakpoint
-- jornada padrão: onde era a Residencial, passa para a Corporativa (ou a primeira outra ativa)
UPDATE pipelines np SET is_default = true
FROM pipelines rp
WHERE rp.key = 'residencial' AND rp.is_default AND np.tenant_id = rp.tenant_id
  AND np.id = (SELECT x.id FROM pipelines x WHERE x.tenant_id = rp.tenant_id AND x.active AND x.key <> 'residencial'
               ORDER BY (x.key = 'empresarial') DESC, x.position LIMIT 1);--> statement-breakpoint
UPDATE pipelines SET is_default = false WHERE key = 'residencial';--> statement-breakpoint
-- jornada Residencial: apagada se nunca teve oportunidades nem automações executadas; senão, desativada
CREATE TEMP TABLE residencial_vazia AS
  SELECT p.id FROM pipelines p WHERE p.key = 'residencial'
    AND NOT EXISTS (SELECT 1 FROM opportunities o WHERE o.pipeline_id = p.id)
    AND NOT EXISTS (SELECT 1 FROM automation_runs r JOIN pipeline_automations a ON a.id = r.automation_id WHERE a.pipeline_id = p.id);--> statement-breakpoint
DELETE FROM pipeline_automations WHERE pipeline_id IN (SELECT id FROM residencial_vazia);--> statement-breakpoint
DELETE FROM pipeline_fields WHERE pipeline_id IN (SELECT id FROM residencial_vazia);--> statement-breakpoint
DELETE FROM pipeline_members WHERE pipeline_id IN (SELECT id FROM residencial_vazia);--> statement-breakpoint
DELETE FROM pipeline_stages WHERE pipeline_id IN (SELECT id FROM residencial_vazia);--> statement-breakpoint
DELETE FROM pipelines WHERE id IN (SELECT id FROM residencial_vazia);--> statement-breakpoint
DROP TABLE residencial_vazia;--> statement-breakpoint
UPDATE pipelines SET active = false WHERE key = 'residencial';--> statement-breakpoint
-- automações de outras jornadas que duplicavam para a Residencial perdem essa ação
UPDATE pipeline_automations SET actions = (SELECT coalesce(jsonb_agg(a), '[]'::jsonb) FROM jsonb_array_elements(actions) a WHERE NOT (a->>'tipo' = 'duplicar' AND a->>'jornada' = 'residencial'))
WHERE actions @> '[{"tipo":"duplicar","jornada":"residencial"}]';--> statement-breakpoint
DELETE FROM pipeline_automations a WHERE a.actions = '[]'::jsonb AND NOT EXISTS (SELECT 1 FROM automation_runs r WHERE r.automation_id = a.id);--> statement-breakpoint
UPDATE pipeline_automations SET active = false WHERE actions = '[]'::jsonb;--> statement-breakpoint
UPDATE pipelines SET segments = array_remove(segments, 'residencial') WHERE 'residencial' = ANY(segments);--> statement-breakpoint
UPDATE proposal_templates SET segments = array_remove(segments, 'residencial') WHERE 'residencial' = ANY(segments);--> statement-breakpoint
UPDATE gift_compliance_rules SET segments = array_remove(segments, 'residencial') WHERE 'residencial' = ANY(segments);--> statement-breakpoint
-- instrução de negócio salva: tira a jornada Residencial e o segmento (senão ela deixaria de ser lida)
UPDATE business_instructions bi SET content = jsonb_set(bi.content, '{jornadas}', (
  SELECT coalesce(jsonb_agg(
    jsonb_set(j, '{segmentos}', coalesce((SELECT jsonb_agg(sg) FROM jsonb_array_elements(j->'segmentos') sg WHERE sg <> '"residencial"'), '[]'::jsonb))
    || CASE WHEN j->>'chave' = 'empresarial' AND EXISTS (SELECT 1 FROM jsonb_array_elements(bi.content->'jornadas') r WHERE r->>'chave' = 'residencial' AND (r->>'padrao')::boolean) THEN '{"padrao":true}'::jsonb ELSE '{}'::jsonb END
    || CASE WHEN j ? 'automacoes' THEN jsonb_build_object('automacoes', coalesce((SELECT jsonb_agg(x) FROM (
         SELECT au || jsonb_build_object('acoes', coalesce((SELECT jsonb_agg(ac) FROM jsonb_array_elements(au->'acoes') ac WHERE NOT (ac->>'tipo' = 'duplicar' AND ac->>'jornada' = 'residencial')), '[]'::jsonb)) AS x
         FROM jsonb_array_elements(j->'automacoes') au) q WHERE jsonb_array_length(x->'acoes') > 0), '[]'::jsonb)) ELSE '{}'::jsonb END
  ), '[]'::jsonb)
  FROM jsonb_array_elements(bi.content->'jornadas') j WHERE j->>'chave' <> 'residencial'))
WHERE bi.content ? 'jornadas' AND bi.content::text LIKE '%residencial%';--> statement-breakpoint
ALTER TABLE "contacts" ALTER COLUMN "segment" SET DEFAULT 'empresarial';--> statement-breakpoint
ALTER TABLE "plans" ALTER COLUMN "segment" SET DEFAULT 'empresarial';--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_segment_ck" CHECK (segment in ('empresarial','governamental','institucional'));
