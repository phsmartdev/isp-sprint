-- Recorrentes no Controle de Empenhos: o contratado é o do período de vigência atual (franquia × prazo do período).
-- Desfaz a soma de períodos (renovação) feita antes de 12/12/2026; só quando a quantidade é múltipla exata da franquia.
update contract_lines cl set qty4 = cl.monthly_qty4 * v.term_months, updated_at = now()
from contracts c join contract_versions v on v.contract_id = c.id and v.version = c.current_version
where cl.contract_id = c.id and cl.classification = 'recorrente' and coalesce(cl.monthly_qty4, 0) > 0
  and coalesce(v.term_months, 0) > 0 and cl.qty4 > cl.monthly_qty4 * v.term_months and cl.qty4 % cl.monthly_qty4 = 0;
