/** Corpo da proposta em blocos: modelo pronto, tabela em grade com número do item e unidade original, dados da filial, assinatura. */
import { readFileSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { login, makeApp, type Client } from './helpers';
import { buildProposalPdf } from '../src/services/proposals';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client;
beforeAll(async () => { ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); });
afterAll(async () => { await ctx.close(); });
const img = (f: string | undefined, fallback: string) => `data:image/${(f ?? fallback).endsWith('.png') ? 'png' : 'jpeg'};base64,${readFileSync(f ?? fallback).toString('base64')}`;

describe('corpo da proposta em blocos', () => {
  it('modelo pronto com capa editável e corpo numerado; blocos sobrevivem ao salvar', async () => {
    const r = await carlos.post('/admin/proposal-templates/standard', { name: `Proposta Comercial ${Date.now()}` });
    expect(r.statusCode, r.body).toBe(201);
    const t = r.json();
    expect(t.sections.blocks.map((b: { kind: string }) => b.kind)).toEqual(['texto', 'quebra', 'servicos', 'investimento', 'texto', 'colunas', 'espaco', 'texto', 'assinatura']);
    const fx = '../../tests/e2e/fixtures/fundo-proposta.png';
    for (const f of [process.env.CAPA, process.env.TIMBRADO]) expect((await carlos.post(`/admin/proposal-templates/${t.id}/pages`, { data: img(f, fx) })).statusCode).toBe(201);
    // salvar pelo PUT mantém os blocos (e descarta bloco inválido)
    const blocks = [...t.sections.blocks, { kind: 'invalido' }];
    const put = await carlos.put(`/admin/proposal-templates/${t.id}`, { name: t.name, segments: [], variables: t.variables, fields: t.fields, sections: { ...t.sections, blocks } });
    expect(put.statusCode, put.body).toBeLessThan(300);
    const saved = (await carlos.get('/admin/proposal-templates')).json().items.find((x: { id: string }) => x.id === t.id);
    expect(saved.sections.blocks).toHaveLength(9);

    const vars = {
      'cliente.nome_maiusculo': 'SECRETARIA ESPECIAL DE PLANEJAMENTO, ORÇAMENTO E INOVAÇÃO - SEPLAN', 'oportunidade.titulo_maiusculo': 'NOVO PONTO RIGES PARA O CORPO DE BOMBEIROS NA UNIDADE MARIA FELICIANA NO 5° ANDAR',
      'proposta.numero': '261221', versao: '1.0', cidade: 'Aracaju', data_extenso: '22 de Dezembro de 2026', 'proposta.validade_dias': '60', 'proposta.validade_extenso': 'sessenta',
      'empresa.razao_social': 'BKT Soluções e Tecnologia LTDA', 'empresa.cidade_uf': 'Aracaju/SE', 'empresa.cnpj': '18.929.415/0001-00', 'empresa.ie': '27.142614-4',
      'empresa.endereco': 'R. Pedro Paes Mendonça, 89b - Suiça, Aracaju-SE', 'empresa.cep': '49.051-040', 'empresa.telefone': '(79) 3021-1689', 'empresa.email': 'comercial@bktele.com.br',
      'banco.nome': 'Banco Santander (033)', 'banco.agencia': '4505', 'banco.conta': '1300672',
    };
    const it = (itemCode: string, description: string, unitLabel: string, qty: number, unitCents: number) => ({ itemCode, description, unit: 'un', unitLabel, qtyMilli: qty * 1000, unitCents, discountCents: 0, surchargeCents: 0 });
    const items = [
      it('13', 'Instalação e Configuração de ONU', 'EVENTO', 1, 38349), it('14', 'Instalação e Configuração de Equipamento Roteador', 'EVENTO', 1, 119379),
      it('21', 'Atualização de As-Built ou As-Is', 'FOLHA', 1, 113750), it('32', 'Instalação de Cabo de Acesso do tipo Drop Externo até 500 metros com fornecimento de material', 'UNIDADE', 1, 305000),
      it('54', 'Instalação de Cordão óptico SM ou MM duplex, SC ou LC - 2,5m com fornecimento de material', 'UNIDADE', 1, 10920), it('76', 'Fornecimento de Mão-de Obra Especializada para Prestação de Serviço de Assessoria Técnica', 'UST', 3, 46063),
    ];
    const sig = process.env.ASSINATURA ? { data: readFileSync(process.env.ASSINATURA), mime: 'image/png' } : null;
    const pdf = await buildProposalPdf(ctx.db, carlos.me.tenant.id, t.id, vars, {
      servicesText: 'Serviço de instalação de novo ponto RIGES para o Corpo de Bombeiros na Unidade Maria Feliciana - 5º Andar.\n\n**OBS.: os ativos serão fornecidos pelo cliente.**',
      photos: [], items, signer: { image: sig, name: 'José Welliton Sá da Silva', role: 'Diretor Executivo', legalName: 'BKT Soluções e Tecnologia LTDA' },
    });
    if (process.env.PDF_OUT) writeFileSync(process.env.PDF_OUT, pdf!.pdf);
    const doc = await PDFDocument.load(pdf!.pdf);
    // capa, apresentação e corpo (o timbrado só entra como fundo); com a arte real do A4 são exatamente 3
    if (process.env.CAPA) expect(doc.getPageCount()).toBe(3); else expect(doc.getPageCount()).toBeGreaterThanOrEqual(3);
  });
});
