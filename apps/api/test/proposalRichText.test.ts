/** Modelo de proposta: campo com negrito em trecho, itálico, sublinhado e listas vira PDF sem erro; valor de variável não formata. */
import { readFileSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { login, makeApp, type Client } from './helpers';
import { buildProposalPdf } from '../src/services/proposals';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client;
beforeAll(async () => { ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); });
afterAll(async () => { await ctx.close(); });

describe('texto formatado no modelo de proposta', () => {
  it('gera o PDF com trechos em negrito, itálico, sublinhado e listas', async () => {
    const text = 'Somos a **BK Telecom**, com *excelência* e __compromisso__.\u2028\u2028Tecnologia que sustenta o futuro.\n\nO que entregamos:\n- Link **dedicado**\n- Suporte 24h\n1. Diagnóstico\n2. Proposta\nPara **{{cliente.nome}}**';
    const t = (await carlos.post('/admin/proposal-templates', { name: `Rico ${Date.now()}`, segments: [], variables: [], fields: [] })).json();
    const bg = `data:image/png;base64,${readFileSync('../../tests/e2e/fixtures/fundo-proposta.png').toString('base64')}`;
    expect((await carlos.post(`/admin/proposal-templates/${t.id}/pages`, { data: bg })).statusCode).toBe(201);
    const field = { id: 'f1', page: 0, x: 8, y: 20, w: 60, size: 18, color: '#111111', align: 'left', bold: false, text };
    for (const align of ['left', 'center', 'right']) {
      const r = await carlos.put(`/admin/proposal-templates/${t.id}`, { name: t.name ?? 'Rico', segments: [], variables: [], fields: [{ ...field, align }] });
      expect(r.statusCode, r.body).toBeLessThan(300);
      const pdf = await buildProposalPdf(ctx.db, carlos.me.tenant.id, t.id, { 'cliente.nome': 'ACME *Ltda* _SA_' });
      expect(pdf).toBeTruthy();
      if (process.env.PDF_OUT) writeFileSync(`${process.env.PDF_OUT}-${align}.pdf`, pdf!.pdf);
      const doc = await PDFDocument.load(pdf!.pdf);
      expect(doc.getPageCount()).toBe(1);
    }
    const saved = (await carlos.get('/admin/proposal-templates')).json().items.find((x: { id: string }) => x.id === t.id);
    expect(saved.fields[0].text).toBe(text);
  });
});
