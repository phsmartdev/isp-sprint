-- Itens recorrentes do controle sem franquia mensal: a franquia é a quantidade do produto recorrente na versão vigente
-- do contrato (mesmo nº do item; senão a mesma descrição). Sem ela o relatório mensal deixava a mensalidade de fora.
with cand as (
  select distinct on (cl.id) cl.id, round((it->>'qty')::numeric * 10000)::bigint as m
  from contract_lines cl
  join contracts c on c.id = cl.contract_id
  join contract_versions v on v.contract_id = c.id and v.version = c.current_version
  cross join lateral jsonb_array_elements(coalesce(v.items, '[]'::jsonb)) it
  where cl.classification = 'recorrente' and coalesce(cl.monthly_qty4, 0) = 0
    and (it->>'kind' = 'recorrente' or it->>'recurring' = 'true')
    and coalesce((it->>'qty')::numeric, 0) > 0
    and (nullif(trim(it->>'itemNumber'), '') = cl.item_number or lower(trim(it->>'description')) = lower(trim(cl.description)))
  order by cl.id, (nullif(trim(it->>'itemNumber'), '') = cl.item_number) desc
)
update contract_lines cl set monthly_qty4 = cand.m, updated_at = now() from cand where cl.id = cand.id;
--> statement-breakpoint
-- quantidade na vigência dos recorrentes acompanha o prazo atual (franquia × meses), sem diminuir o que já existe
update contract_lines cl set qty4 = cl.monthly_qty4 * v.term_months, updated_at = now()
from contracts c join contract_versions v on v.contract_id = c.id and v.version = c.current_version
where cl.contract_id = c.id and cl.classification = 'recorrente' and coalesce(cl.monthly_qty4, 0) > 0
  and coalesce(v.term_months, 0) > 0 and cl.qty4 < cl.monthly_qty4 * v.term_months;
