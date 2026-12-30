-- Exclusão definitiva de contrato (30/12/2026): apaga o contrato e o que pertence a ele, seguindo as chaves estrangeiras.
-- Regra de cada ligação:
--  * autorreferência (ex.: contrato renovado de outro): só solta o vínculo;
--  * livro imutável (isp_forbid_mutation): apaga junto (só dentro da exclusão, com isp.allow_purge);
--  * tabela do próprio contrato (contract_*) ou coluna obrigatória: apaga junto, descendo pelas filhas;
--  * coluna opcional de outra área: só solta o vínculo (o registro de outra área fica).
-- Reverter: DROP FUNCTION isp_purge_where(regclass, text, int);
CREATE OR REPLACE FUNCTION isp_purge_where(tbl regclass, cond text, depth int DEFAULT 0) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  IF depth > 10 THEN RAISE EXCEPTION 'Ligações profundas demais a partir de %', tbl; END IF;
  FOR r IN
    SELECT c.conrelid::regclass AS child, a.attname AS col, pa.attname AS pcol, NOT a.attnotnull AS nullable,
      EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.conrelid AND NOT t.tgisinternal AND t.tgfoid = 'isp_forbid_mutation'::regproc) AS append_only,
      c.conrelid::regclass::text LIKE 'contract\_%' AS owned
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND c.confrelid = tbl AND array_length(c.conkey, 1) = 1 AND c.confdeltype IN ('a', 'r')
  LOOP
    IF r.child = tbl THEN
      EXECUTE format('UPDATE %s SET %I = NULL WHERE %I IN (SELECT %I FROM %s WHERE %s)', r.child, r.col, r.col, r.pcol, tbl, cond);
    ELSIF r.nullable AND NOT r.append_only AND NOT r.owned THEN
      EXECUTE format('UPDATE %s SET %I = NULL WHERE %I IN (SELECT %I FROM %s WHERE %s)', r.child, r.col, r.col, r.pcol, tbl, cond);
    ELSE
      PERFORM isp_purge_where(r.child, format('%I IN (SELECT %I FROM %s WHERE %s)', r.col, r.pcol, tbl, cond), depth + 1);
    END IF;
  END LOOP;
  EXECUTE format('DELETE FROM %s WHERE %s', tbl, cond);
END $$;
