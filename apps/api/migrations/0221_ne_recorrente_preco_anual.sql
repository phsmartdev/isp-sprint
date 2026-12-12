-- NEs de itens recorrentes lançadas com o valor unitário ANUAL (planilha do órgão: mensal × 12): o item do contrato conta
-- unidade × mês pelo preço mensal. Converte para o mesmo padrão (quantidade × 12, preço mensal); o valor da NE não muda.
-- Só itens de NE sem consumo nem movimentação (reforço/anulação).
update contract_commitment_items ci set qty4 = ci.qty4 * 12, price4 = cl.price4
from contract_lines cl
where cl.id = ci.line_id and cl.classification = 'recorrente' and cl.price4 > 0 and ci.price4 is not null
  and abs(ci.price4 - cl.price4 * 12) <= greatest(1200, cl.price4 * 12 * 0.005)
  and not exists (select 1 from contract_commitment_moves mv where mv.commitment_item_id = ci.id)
  and not exists (select 1 from contract_measurement_items mi cross join lateral jsonb_array_elements(coalesce(mi.allocations, '[]'::jsonb)) a where a->>'commitmentItemId' = ci.id::text);
