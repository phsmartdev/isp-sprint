/**
 * ADR-150: motivos de perda cadastráveis, exclusão de canal de entrada, medidas próprias (UST), tipos de venda novos
 * e etapas por tipo de venda (Licitação só em licitação; Sucesso do Cliente fora de manutenção da base). Dados fictícios.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { defaultStageSaleKinds, fieldsForSaleKind, stageAppliesTo } from '@isp/shared';
import { login, makeApp, type Client } from './helpers';
import * as s from '../src/db/schema';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, lucas: Client;
let tenantId = '', contactId = '', pipelineId = '';
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const created: string[] = [];

beforeAll(async () => {
  ctx = await makeApp();
  [carlos, lucas] = (await Promise.all(['carlos', 'lucas'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client];
  tenantId = (await ctx.db.select({ t: s.users.tenantId }).from(s.users).where(eq(s.users.id, lucas.me.user.id)).limit(1))[0]!.t;
  contactId = (await ctx.db.execute<{ id: string }>(sql`select id from contacts where tenant_id = ${tenantId} and deleted_at is null and owner_id = ${lucas.me.user.id} limit 1`)).rows[0]!.id;
  pipelineId = (await ctx.db.execute<{ id: string }>(sql`select id from pipelines where tenant_id = ${tenantId} and key = 'empresarial'`)).rows[0]!.id;
});
afterAll(async () => {
  await ctx.db.execute(sql`update pipeline_stages set sale_kinds = '{}' where pipeline_id = ${pipelineId}`);
  if (created.length) await ctx.db.execute(sql`update opportunities set deleted_at = now() where id in (${sql.join(created.map((x) => sql`${x}::uuid`), sql`, `)})`);
  await ctx.close();
});

const newOpp = async (saleKind: string, stage?: string) => {
  const r = ok(await lucas.post('/opportunities', { contactId, pipelineId, saleKind, reasons: ['nova_instalacao'], title: `Teste ${saleKind} ${Date.now()}`, ...(saleKind === 'licitacao' ? { custom: { tipo_disputa: 'Aberta' } } : {}), ...(stage ? { stage } : {}) }), 201).json();
  created.push(r.id);
  return r as { id: string; rowVersion: number; stage: string };
};

it('regras puras: campos por tipo (consumo sem formulário) e etapas sugeridas', () => {
  const fields = [{ key: 'a', saleKinds: [] }, { key: 'b', saleKinds: ['consumo_contrato'] }, { key: 'c', saleKinds: ['licitacao'] }];
  expect(fieldsForSaleKind(fields, 'consumo_contrato')).toEqual([]);
  expect(fieldsForSaleKind(fields, 'licitacao').map((f) => f.key)).toEqual(['a', 'c']);
  expect(defaultStageSaleKinds({ key: 'licitacao', name: 'Licitação' })).toEqual(['licitacao']);
  const cs = defaultStageSaleKinds({ key: 'sucesso', name: 'Sucesso do cliente' });
  expect(cs).toEqual(expect.arrayContaining(['licitacao', 'adesao_ata', 'venda_consultiva']));
  for (const k of ['consumo_contrato', 'upgrade', 'downgrade', 'permuta', 'cortesia']) expect(cs).not.toContain(k);
  expect(stageAppliesTo({ saleKinds: [] }, null)).toBe(true);
  expect(stageAppliesTo({ saleKinds: ['licitacao'] }, 'venda_consultiva')).toBe(false);
});

it('tipos de venda novos e etapa só para o tipo marcado', async () => {
  // a Visita técnica vale só para licitação neste teste (como a etapa Licitação da empresa)
  await ctx.db.execute(sql`update pipeline_stages set sale_kinds = '{licitacao}' where pipeline_id = ${pipelineId} and key = 'visita_tecnica'`);
  const lk = ok(await lucas.get('/meta/lookups')).json();
  expect(lk.pipelines.find((p: { id: string }) => p.id === pipelineId).stages.find((x: { key: string }) => x.key === 'visita_tecnica').saleKinds).toEqual(['licitacao']);
  const up = await newOpp('upgrade');
  expect((await lucas.post('/opportunities', { contactId, pipelineId, saleKind: 'permuta', reasons: ['nova_instalacao'], stage: 'visita_tecnica' })).statusCode).toBe(422);
  const r = await lucas.post(`/opportunities/${up.id}/transition`, { toStage: 'visita_tecnica', rowVersion: up.rowVersion, confirm: true });
  expect(r.statusCode).toBe(422);
  expect(r.json().detail).toMatch(/não vale para Upgrade/);
  const lic = await newOpp('licitacao');
  const cur = ok(await lucas.get(`/opportunities/${lic.id}`)).json();
  const t = await lucas.post(`/opportunities/${lic.id}/transition`, { toStage: 'visita_tecnica', rowVersion: cur.rowVersion, confirm: true });
  expect(t.statusCode, t.body).toBe(200);
});

it('motivos de perda: cadastrar, usar na perda, em uso só desativa; motivo fora da lista é recusado', async () => {
  const list = ok(await carlos.get('/admin/loss-reasons')).json().items as { key: string; label: string }[];
  expect(list.map((x) => x.key)).toEqual(expect.arrayContaining(['preco', 'outro']));
  expect((await lucas.get('/admin/loss-reasons')).statusCode).toBe(403);
  const after = ok(await carlos.post('/admin/loss-reasons', { label: 'Prazo de instalação' }), 201).json().items as { id: string; key: string; label: string }[];
  const mine = after.find((x) => x.label === 'Prazo de instalação')!;
  expect(mine.key).toBe('prazo_de_instalacao');
  expect((await carlos.post('/admin/loss-reasons', { label: 'prazo de instalação' })).statusCode).toBe(422);
  const o = await newOpp('venda_consultiva');
  expect((await lucas.post(`/opportunities/${o.id}/transition`, { toStage: 'perdida', lossReason: 'inventado', rowVersion: o.rowVersion, confirm: true })).statusCode).toBe(422);
  ok(await lucas.post(`/opportunities/${o.id}/transition`, { toStage: 'perdida', lossReason: mine.key, rowVersion: o.rowVersion, confirm: true }));
  const del = ok(await carlos.del(`/admin/loss-reasons/${mine.id}`)).json();
  expect(del.deactivated).toBe(true);
  expect(del.items.find((x: { id: string }) => x.id === mine.id).active).toBe(false);
  const lk = ok(await lucas.get('/meta/lookups')).json();
  expect(lk.lossReasons.find((x: { key: string }) => x.key === mine.key)).toMatchObject({ label: 'Prazo de instalação', active: false });
  // desativado não serve para uma perda nova
  const o2 = await newOpp('venda_consultiva');
  expect((await lucas.post(`/opportunities/${o2.id}/transition`, { toStage: 'perdida', lossReason: mine.key, rowVersion: o2.rowVersion, confirm: true })).statusCode).toBe(422);
  await ctx.db.delete(s.lossReasons).where(and(eq(s.lossReasons.tenantId, tenantId), eq(s.lossReasons.key, mine.key)));
});

it('canal de entrada: excluir some das listas e volta ao cadastrar de novo; medida UST', async () => {
  const src = ok(await carlos.post('/admin/sources', { name: `Feira ${Date.now()}` }), 201).json();
  ok(await carlos.del(`/admin/sources/${src.id}`));
  expect(ok(await carlos.get('/admin/sources')).json().items.some((x: { id: string }) => x.id === src.id)).toBe(false);
  expect(ok(await lucas.get('/meta/lookups')).json().sources.some((x: { id: string }) => x.id === src.id)).toBe(false);
  const again = ok(await carlos.post('/admin/sources', { name: src.name }), 201).json();
  expect(again.id).toBe(src.id);

  const u = ok(await lucas.post('/item-units', { label: 'UST', description: 'Unidade de Serviço Técnico' }), 201).json();
  expect(ok(await lucas.post('/item-units', { label: 'ust' })).json().id).toBe(u.id);
  expect((await lucas.post('/item-units', { label: 'Km' })).statusCode).toBe(422);
  expect(ok(await lucas.get('/meta/lookups')).json().itemUnits.map((x: { label: string }) => x.label)).toContain('UST');
  ok(await carlos.del(`/admin/item-units/${u.id}`));
  expect(ok(await lucas.get('/meta/lookups')).json().itemUnits.map((x: { label: string }) => x.label)).not.toContain('UST');
});
