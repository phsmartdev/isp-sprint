/** Modelos de proposta (ADR-153): excluir modelo incorreto, dados da empresa/bancários e assinatura no modelo, cidade sempre Aracaju. */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { systemValues } from '../src/services/proposals';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, lucas: Client;
beforeAll(async () => { ctx = await makeApp(); [carlos, lucas] = await Promise.all([login(ctx.app, 'carlos@yepnet.test'), login(ctx.app, 'lucas@yepnet.test')]); });
afterAll(async () => ctx.close());
const PNG = `data:image/png;base64,${readFileSync('../../tests/e2e/fixtures/fundo-proposta.png').toString('base64')}`;
const BANK = { legalName: 'BKT Soluções e Tecnologia LTDA', cnpj: '18.929.415/0001-00', ie: '27.142614-4', address: 'R. Pedro Paes Mendonça, 89b - Suiça, Aracaju-SE', postalCode: '49.051-040', phone: '(79) 3021-1689', email: 'comercial@bktele.com.br', bankName: 'Banco Santander (033)', bankAgency: '4505', bankAccount: '13006722-5' };

it('dados da empresa e assinatura no modelo: salvam, sobrepõem a filial, ficam configurados nos modelos novos', async () => {
  const t = (await carlos.post('/admin/proposal-templates/standard', { name: `Dados ${Date.now()}` })).json();
  expect(t.signatureData).toBeUndefined();
  expect((await lucas.put(`/admin/proposal-templates/${t.id}/empresa`, BANK)).statusCode).toBe(403);
  expect((await carlos.put(`/admin/proposal-templates/${t.id}/empresa`, { ...BANK, ie: '  ' })).json().companyData).toEqual(Object.fromEntries(Object.entries(BANK).filter(([k]) => k !== 'ie'))); // vazio não salva
  ok(await carlos.put(`/admin/proposal-templates/${t.id}/empresa`, BANK));
  expect((await carlos.put(`/admin/proposal-templates/${t.id}/assinatura`, { data: 'data:image/png;base64,AAAA' })).statusCode).toBe(422);
  expect((await carlos.put(`/admin/proposal-templates/${t.id}/assinatura`, { data: PNG })).json()).toEqual({ hasSignature: true });
  const img = await carlos.get(`/admin/proposal-templates/${t.id}/assinatura`);
  expect(img.statusCode).toBe(200);
  expect(img.headers['content-type']).toBe('image/png');
  const listed = (await carlos.get('/admin/proposal-templates')).json().items.find((x: { id: string }) => x.id === t.id);
  expect(listed).toMatchObject({ hasSignature: true, companyData: BANK });
  expect(listed.signatureData).toBeUndefined();

  // modelo novo herda os dados e a assinatura do último configurado
  const t2 = (await carlos.post('/admin/proposal-templates/standard', { name: `Herda ${Date.now()}` })).json();
  expect(t2).toMatchObject({ hasSignature: true, companyData: BANK });

  // variáveis: o modelo sobrepõe a filial; a cidade é sempre Aracaju
  const plan = (await carlos.get('/meta/lookups')).json().plans[0];
  const o = (await lucas.post('/opportunities', { newContact: { name: 'Dados Banco LTDA', segment: 'empresarial' }, planId: plan.id })).json();
  const [row] = await ctx.app.db.select({ tenantId: s.opportunities.tenantId }).from(s.opportunities).where(eq(s.opportunities.id, o.id));
  const v = await systemValues(ctx.app.db, row!.tenantId, o.id, 'America/Maceio', BANK);
  expect(v).toMatchObject({ cidade: 'Aracaju', 'banco.nome': 'Banco Santander (033)', 'banco.agencia': '4505', 'banco.conta': '13006722-5', 'empresa.ie': '27.142614-4', 'empresa.cep': '49.051-040', 'empresa.cnpj': '18.929.415/0001-00' });
  expect(v.data_local).toMatch(/^Aracaju, /);

  // a proposta sai com a assinatura do modelo
  for (let i = 0; i < 2; i++) ok(await carlos.post(`/admin/proposal-templates/${t.id}/pages`, { data: PNG }));
  const gen = await lucas.post(`/opportunities/${o.id}/proposal`, { templateId: t.id, values: {} });
  expect(gen.statusCode, gen.body).toBeLessThan(300);

  // remover a assinatura volta para a do assinante da filial
  expect((await carlos.put(`/admin/proposal-templates/${t2.id}/assinatura`, { data: null })).json()).toEqual({ hasSignature: false });
  expect((await carlos.get(`/admin/proposal-templates/${t2.id}/assinatura`)).statusCode).toBe(404);
});

it('excluir modelo incorreto: só a administração; a filial que usava como padrão fica sem padrão; propostas geradas ficam', async () => {
  const t = (await carlos.post('/admin/proposal-templates/standard', { name: `Errado ${Date.now()}` })).json();
  const branches = (await carlos.get('/admin/proposal-templates')).json().branches as { id: string }[];
  if (branches.length) ok(await carlos.put(`/admin/proposal-templates/${t.id}/branches`, { branchIds: [branches[0]!.id] }));
  expect((await lucas.del(`/admin/proposal-templates/${t.id}`)).statusCode).toBe(403);
  expect((await carlos.del(`/admin/proposal-templates/${t.id}`)).json()).toEqual({ ok: true });
  expect((await carlos.get('/admin/proposal-templates')).json().items.some((x: { id: string }) => x.id === t.id)).toBe(false);
  expect((await carlos.del(`/admin/proposal-templates/${t.id}`)).statusCode).toBe(404);
  if (branches.length) {
    const [b] = await ctx.app.db.select({ d: s.salesBranches.defaultProposalTemplateId }).from(s.salesBranches).where(eq(s.salesBranches.id, branches[0]!.id));
    expect(b!.d).toBeNull();
  }
});

function ok<T extends { statusCode: number; body: string }>(r: T) { expect(r.statusCode, r.body).toBeLessThan(300); return r; }
