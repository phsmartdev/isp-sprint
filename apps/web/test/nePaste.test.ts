import { expect, it } from 'vitest';
import { readNeRelationText } from '../src/features/contracts/NeRelationImport';
it('lê a tabela colada', () => {
  const t = ['\tRelação de Itens - Contrato nº 34/2025', '\tNº do Empenho\tItem do Empenho\tCódigo do Item do Empenho\tItem\tEspecificação\tUnidade de medida\tQtde\tValor Unit. Anual\tValor Total Anual\tSaldo',
    '\t2026NE002246\t1\t460233-1\t1\tOptical Line Terminal - OLT - Tipo 2\tUNIDADE\t1\tR$ 364.342,41\tR$ 364.342,41\t0',
    '\t2026NE002244\t1\t460270-6\t15\tProjeto executivo - por metro lançado de fibra óptica\tMETRO\t20.000\tR$ 7,82\tR$ 156.400,00\t5.000'].join('\n');
  const r = readNeRelationText(t);
  expect(r).toHaveLength(2);
  expect(r[0]).toMatchObject({ ne: '2026NE002246', code: '460233-1', item: '1', unit: 'UNIDADE', qty: 1, price: 364342.41 });
  expect(r[1]).toMatchObject({ ne: '2026NE002244', item: '15', qty: 20000, saldo: 5000 });
});
