-- Itens do Controle de Empenhos que perderam a numeração do órgão (recriados a partir dos produtos, sem nº, viraram 76, 77…)
-- voltam ao número que as NEs trazem; e item duplicado só por grafia ("As- Is" × "As-Is") com o mesmo preço é unificado.
DO $$
DECLARE r record;
BEGIN
  -- 1) duplicados: mesma especificação (só letras e números), mesmo preço; o mais novo sem medição, reserva, aditivo ou
  --    reajuste passa as NEs para o mais antigo e sai
  FOR r IN
    select n.id as newer, o.id as older from contract_lines n
    join contract_lines o on o.contract_id = n.contract_id and o.id <> n.id and o.price4 = n.price4
      and regexp_replace(lower(o.description), '[^a-z0-9]', '', 'g') = regexp_replace(lower(n.description), '[^a-z0-9]', '', 'g')
      and (o.created_at, o.id::text) < (n.created_at, n.id::text)
    where not exists (select 1 from contract_measurement_items x where x.line_id = n.id)
      and not exists (select 1 from contract_opportunity_lines x where x.line_id = n.id)
      and not exists (select 1 from contract_line_moves x where x.line_id = n.id)
      and not exists (select 1 from contract_line_prices x where x.line_id = n.id)
      and not exists (select 1 from contract_commitment_items a join contract_commitment_items b on b.commitment_id = a.commitment_id and b.line_id = o.id where a.line_id = n.id)
  LOOP
    IF EXISTS (select 1 from contract_lines where id = r.newer) AND EXISTS (select 1 from contract_lines where id = r.older) THEN
      update contract_commitment_items set line_id = r.older where line_id = r.newer;
      delete from contract_lines where id = r.newer;
    END IF;
  END LOOP;

  -- 2) número do item pelas NEs: todas as NEs do item trazem o mesmo nº, diferente do atual, e nenhum outro item usa
  create temp table _ren on commit drop as
    select cl.id, cl.contract_id, min(ci.item_number) as target from contract_lines cl
    join contract_commitment_items ci on ci.line_id = cl.id and nullif(trim(ci.item_number), '') is not null
    group by cl.id, cl.contract_id, cl.item_number
    having count(distinct trim(ci.item_number)) = 1 and min(trim(ci.item_number)) <> cl.item_number;
  -- não renumera se o destino é de um item que fica (não está sendo renumerado) ou se dois itens querem o mesmo nº
  delete from _ren x where exists (select 1 from contract_lines l where l.contract_id = x.contract_id and l.item_number = trim(x.target) and coalesce(l.arp_item_number, '') = '' and l.id not in (select id from _ren));
  delete from _ren x where (select count(*) from _ren y where y.contract_id = x.contract_id and trim(y.target) = trim(x.target)) > 1;
  update contract_lines l set item_number = '~' || l.id::text from _ren x where x.id = l.id;
  update contract_lines l set item_number = trim(x.target), updated_at = now() from _ren x where x.id = l.id;
END $$;
