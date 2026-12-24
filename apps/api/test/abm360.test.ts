/** ABM Fase 3 — Conta 360: objetivos, estrutura organizacional, dados da organização e histórico unificado. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let lucas: Client, rafael: Client;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
let abmId: string;
const stamp = Date.now().toString(36);

beforeAll(async () => {
  ctx = await makeApp();
  [lucas, rafael] = (await Promise.all(['lucas', 'rafael'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client];
  abmId = ok(await lucas.post('/abm/new-account', { name: `Secretaria Fictícia de Saúde ${stamp}`, nature: 'publica', segment: 'governamental', city: 'Aracaju', reason: 'Edital previsto de conectividade das unidades' }), 201).json().id;
});
afterAll(async () => ctx.close());

describe('Conta 360 ABM', () => {
  it('cabeçalho estratégico com dados reais e escopo do responsável', async () => {
    const d = ok(await lucas.get(`/abm/${abmId}/360`)).json();
    expect(d.abm).toMatchObject({ id: abmId, status: 'candidata' });
    expect(d.organization).toMatchObject({ nature: 'publica', segment: 'governamental' });
    expect(d.objectives).toEqual([]);
    expect(d.history.some((h: { source: string; type: string }) => h.source === 'abm' && h.type === 'criada')).toBe(true);
    expect((await rafael.get(`/abm/${abmId}/360`)).statusCode).toBe(404);
  });

  it('objetivos: cria, acompanha e só encerra com resultado; tudo no histórico', async () => {
    const o = ok(await lucas.post(`/abm/${abmId}/objectives`, { kind: 'identificar_decisores', title: 'Mapear quem decide a contratação de conectividade', dueOn: '2026-12-15', successCriteria: 'Secretário e diretor de TI identificados' }), 201).json();
    ok(await lucas.patch(`/abm/objectives/${o.id}`, { rowVersion: o.rowVersion, status: 'em_andamento' }));
    expect((await lucas.patch(`/abm/objectives/${o.id}`, { rowVersion: o.rowVersion + 1, status: 'atingido', result: 'ok' })).statusCode).toBe(422);
    ok(await lucas.patch(`/abm/objectives/${o.id}`, { rowVersion: o.rowVersion + 1, status: 'atingido', result: 'Reunião com o secretário e o diretor de TI realizada' }));
    expect((await lucas.patch(`/abm/objectives/${o.id}`, { rowVersion: o.rowVersion + 2, status: 'planejado' })).statusCode).toBe(422);
    const d = ok(await lucas.get(`/abm/${abmId}/360`)).json();
    expect(d.objectives[0]).toMatchObject({ status: 'atingido', result: 'Reunião com o secretário e o diretor de TI realizada' });
    expect(d.history.map((h: { type: string }) => h.type)).toEqual(expect.arrayContaining(['objetivo_criado', 'objetivo_situacao']));
  });

  it('estrutura organizacional: hierarquia explícita, sem ciclos, desativar sem apagar', async () => {
    const sec = ok(await lucas.post(`/abm/${abmId}/units`, { name: 'Gabinete do Secretário', kind: 'diretoria' }), 201).json();
    const ti = ok(await lucas.post(`/abm/${abmId}/units`, { name: 'Coordenação de TI', kind: 'departamento', parentId: sec.id }), 201).json();
    expect((await lucas.patch(`/abm/units/${sec.id}`, { abmId, rowVersion: sec.rowVersion, parentId: ti.id })).statusCode).toBe(422);
    ok(await lucas.patch(`/abm/units/${ti.id}`, { abmId, rowVersion: ti.rowVersion, active: false }));
    const d = ok(await lucas.get(`/abm/${abmId}/360`)).json();
    expect(d.units.map((u: { name: string; depth: number; active: boolean }) => `${u.depth}:${u.name}:${u.active}`)).toEqual(['0:Gabinete do Secretário:true', '1:Coordenação de TI:false']);
  });

  it('dados da organização completados aos poucos; CNPJ duplicado recusado; histórico', async () => {
    let d = ok(await lucas.get(`/abm/${abmId}/360`)).json();
    ok(await lucas.patch(`/abm/${abmId}/organization`, { rowVersion: d.organization.rowVersion, document: '13.012.345/0001-07', email: 'contato@ficticia.gov.example' }));
    d = ok(await lucas.get(`/abm/${abmId}/360`)).json();
    expect(d.organization.document).toBe('13.012.345/0001-07');
    const other = ok(await lucas.post('/abm/new-account', { name: `Outra entidade ${stamp}`, reason: 'Teste de duplicidade de CNPJ' }), 201).json();
    const od = ok(await lucas.get(`/abm/${other.id}/360`)).json();
    expect((await lucas.patch(`/abm/${other.id}/organization`, { rowVersion: od.organization.rowVersion, document: '13012345000107' })).statusCode).toBe(422);
    expect((await lucas.patch(`/abm/${abmId}/organization`, { rowVersion: d.organization.rowVersion - 1, city: 'Lagarto' })).statusCode).toBe(409);
    expect(d.history.some((h: { type: string }) => h.type === 'organizacao')).toBe(true);
  });

  it('organograma público: modelo de prefeitura, cargos políticos primeiro, várias unidades na ordem digitada e quem ocupa cada uma', async () => {
    const id = ok(await lucas.post('/abm/new-account', { name: `Prefeitura Fictícia ${stamp}`, nature: 'publica', segment: 'governamental', city: 'Aracaju', reason: 'Mapear a estrutura da prefeitura' }), 201).json().id as string;
    ok(await lucas.post(`/abm/${id}/units/template`), 201);
    expect((await lucas.post(`/abm/${id}/units/template`)).statusCode).toBe(422); // só com a estrutura vazia
    let d = ok(await lucas.get(`/abm/${id}/360`)).json();
    const top = d.units.filter((u: { depth: number }) => u.depth === 0).map((u: { name: string }) => u.name);
    expect(top.slice(0, 2)).toEqual(['Prefeito', 'Vice-Prefeito']);
    const block = d.units.find((u: { name: string }) => u.name === 'Secretarias finalísticas');
    const bulk = ok(await lucas.post(`/abm/${id}/units/bulk`, { names: ['Secretaria Municipal de Saúde (SMS)', 'Secretaria Municipal de Educação (SEMED)', 'Secretaria Municipal de Saúde (SMS)'], kind: 'secretaria', parentId: block.id }), 201).json();
    expect(bulk).toEqual({ created: 2, skipped: 1 });
    expect(ok(await lucas.post(`/abm/${id}/units/bulk`, { names: ['secretaria municipal de saúde (sms)'], kind: 'secretaria', parentId: block.id }), 201).json()).toEqual({ created: 0, skipped: 1 });
    d = ok(await lucas.get(`/abm/${id}/360`)).json();
    expect(d.units.filter((u: { parentId: string | null }) => u.parentId === block.id).map((u: { name: string }) => u.name)).toEqual(['Secretaria Municipal de Saúde (SMS)', 'Secretaria Municipal de Educação (SEMED)']);
    const prefeito = d.units.find((u: { name: string }) => u.name === 'Prefeito');
    const contactId = d.abm.contactId as string;
    const st = ok(await lucas.post(`/accounts/${contactId}/stakeholders`, { person: { name: 'Prefeita Fictícia' } }), 201).json();
    const row = (await ctx.db.execute(`select row_version from account_stakeholders where id='${st.id}'`)).rows[0] as { row_version: number };
    ok(await lucas.patch(`/stakeholders/${st.id}`, { rowVersion: row.row_version, unitId: prefeito.id }));
    d = ok(await lucas.get(`/abm/${id}/360`)).json();
    expect(d.units.find((u: { name: string }) => u.name === 'Prefeito').holders).toEqual([{ id: st.id, name: 'Prefeita Fictícia', title: null, roles: [], stance: 'desconhecido', interest: 'desconhecido', notes: null, history: null, resistance: null, sources: 0 }]);
    // ocupante antes de virar stakeholder, e o que o marketing mapeou sobre a unidade
    const vice = d.units.find((u: { name: string }) => u.name === 'Vice-Prefeito');
    ok(await lucas.patch(`/abm/units/${vice.id}`, { abmId: id, rowVersion: vice.rowVersion, holderName: 'Vice Fictício', holderTitle: 'Vice-prefeito', notes: 'Coordena a articulação com a Câmara' }));
    const sec = ok(await lucas.post(`/abm/${id}/units`, { name: 'Secretaria Municipal de Cultura', kind: 'secretaria', parentId: block.id, holderName: 'Secretária Fictícia', holderTitle: 'Secretária' }), 201).json();
    d = ok(await lucas.get(`/abm/${id}/360`)).json();
    expect(d.units.find((u: { id: string }) => u.id === vice.id)).toMatchObject({ holderName: 'Vice Fictício', holderTitle: 'Vice-prefeito', notes: 'Coordena a articulação com a Câmara', holders: [] });
    expect(d.units.find((u: { id: string }) => u.id === sec.id)).toMatchObject({ holderName: 'Secretária Fictícia', holderTitle: 'Secretária' });
    // organização privada não usa o modelo de prefeitura
    const priv = ok(await lucas.post('/abm/new-account', { name: `Empresa Fictícia ${stamp}`, nature: 'privada', segment: 'governamental', city: 'Aracaju', reason: 'Mapear a estrutura da empresa' }), 201).json().id as string;
    expect((await lucas.post(`/abm/${priv}/units/template`)).statusCode).toBe(422);
  });
});

