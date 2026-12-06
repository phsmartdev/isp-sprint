/** Zenith: envio real pela API (contra o Zenith simulado com os formatos da OpenAPI 2.16.0). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { zenithContractNumber, zenithContractPayload, matchZenithCompany } from '@isp/domain';
import { login, makeApp, type Client } from './helpers';
import { startFakeZenith, ZENITH_CREDS } from './fakeZenith';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, lucas: Client;
let zen: Awaited<ReturnType<typeof startFakeZenith>>;
const ok = <R extends { statusCode: number; body: string }>(r: R, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
beforeAll(async () => {
  ctx = await makeApp();
  [carlos, lucas] = (await Promise.all(['carlos', 'lucas'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client];
  zen = await startFakeZenith();
  ok(await carlos.put('/admin/integrations/zenith', { enabled: false, config: { baseUrl: '', username: '' }, secrets: {} }));
});
afterAll(async () => { await carlos.put('/admin/integrations/zenith', { enabled: false, config: { baseUrl: '', username: '' }, secrets: {} }); await zen.close(); await ctx.close(); });

/** CNPJ válido (com dígitos verificadores) a partir de 12 dígitos. */
function cnpj(base12: string) {
  const d = base12.split('').map(Number);
  const dv = (n: number[]) => { const w = n.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const s = n.reduce((a, x, i) => a + x * w[i]!, 0) % 11; return s < 2 ? 0 : 11 - s; };
  d.push(dv(d)); d.push(dv(d));
  return d.join('');
}

const zenith = { modality: 'convencional', holderCompany: 'BKT Soluções', alias: 'Rede da secretaria', managedNetwork: true, publicIp: true, unlimitedBalance: false, cdiUnits: 12, cdmUnits: 3, slaType: 'Nenhum SLA definido', techContact: { name: 'Técnico', email: null, phone: null }, adminContact: { name: 'Administrativo', email: null, phone: null } };

describe('Zenith · regras do envio', () => {
  it('número no formato Número/Ano, P2P sem saldo e empresa pelo CNPJ ou nome', () => {
    expect(zenithContractNumber('1017/2025', null)).toBe('1017/2025');
    expect(zenithContractNumber('045-2026', null)).toBe('45/2026');
    expect(zenithContractNumber('CT 88', '2026-03-01')).toBe('88/2026');
    const p2p = zenithContractPayload({ ...zenith, modality: 'pseudowire_p2p' } as never, { number: '1/2026', clienteId: 5, empresaId: 1 });
    expect(p2p).toMatchObject({ saldo_ilimitado: true, balances: [], possui_ip_publico: false, is_rede_gerenciada: false, ano: 2026 });
    const conv = zenithContractPayload(zenith as never, { number: '1/2026', clienteId: 5, empresaId: 1 });
    expect(conv.balances).toEqual([{ service_type: 'CDI', quantity: '12' }, { service_type: 'CDM', quantity: '3' }]);
    expect(conv).toMatchObject({ tipo_contrato: 'CIRCUITOS', tipo_sla: 'NENHUM', sla_disponibilidade_minima_pct: null, contato_tecnico_nome: 'Técnico', contato_tecnico_telefone: '', contato_administrativo_nome: 'Administrativo' });
    expect('contato_tecnico_email' in conv).toBe(false);
    expect(p2p).toMatchObject({ tipo_contrato: 'P2P' });
    const timed = zenithContractPayload({ ...zenith, slaType: 'SLA por tempo', availabilityPct: 99.6, packetLossPct: 2 } as never, { number: '1/2026', clienteId: 5, empresaId: 1 });
    expect(timed).toMatchObject({ tipo_sla: 'TEMPO', sla_disponibilidade_minima_pct: '99.60', sla_perda_pacote_max_pct: 2 });
    expect('tipo_sla' in zenithContractPayload({ ...zenith, slaType: 'Ouro', availabilityPct: 99, packetLossPct: 1 } as never, { number: '1/2026', clienteId: 5, empresaId: 1 })).toBe(false);
    const list = [{ id: 1, nome: 'BKT Soluções Ltda', cnpj: '11.111.111/0001-11' }, { id: 2, nome: 'UPNET', cnpj: null }];
    expect(matchZenithCompany(list, { name: 'Outra', document: '11111111000111' })?.id).toBe(1);
    expect(matchZenithCompany(list, { name: 'upnet', document: null })?.id).toBe(2);
    expect(matchZenithCompany(list, { name: 'Nenhuma', document: null })).toBeNull();
  });
});

describe('Zenith · envio pela API', () => {
  let id: string;
  it('prepara um contrato de telecom completo (CNPJ e IPC na conta)', async () => {
    const stamp = Date.now().toString(36);
    const today = new Date().toISOString().slice(0, 10);
    const doc = cnpj(`${String(Date.now()).slice(-8)}0001`);
    const c = ok(await lucas.post('/contacts', { name: `Secretaria Zenith ${stamp}`, segment: 'empresarial', phone: '79999990004' }), 201).json();
    ok(await carlos.patch(`/contacts/${c.id}/document`, { document: doc }));
    await ctx.db.execute(sql`insert into cs_assessments (tenant_id, contact_id, kind, data, score, level) select tenant_id, id, 'ipc', '{}'::jsonb, 80, 'completa' from contacts where id = ${c.id}`);
    const lk = (await carlos.get('/meta/lookups')).json();
    const won = ok(await lucas.post('/opportunities', { contactId: c.id, planId: lk.plans[0].id, cableMeters: 30, saleType: 'ativa', customerSuccess: false, branchId: lk.branches[0].id }), 201).json().id;
    ok(await carlos.post(`/opportunities/${won}/transition`, { toStage: 'ganha', confirm: true, rowVersion: (await carlos.get(`/opportunities/${won}`)).json().rowVersion }));
    const version = { number: `${Number(String(Date.now()).slice(-5))}/2026`, object: 'Conectividade', signedAt: today, startAt: today, termMonths: 12, monthlyCents: 100_000, items: [{ planId: null, description: 'Link', qty: 1, unitCents: 100_000 }], serviceType: 'telecom', zenith };
    id = ok(await carlos.post('/contracts', { opportunityId: won, billingType: 'recorrente', commercialOwnerId: lucas.me.user.id, version }), 201).json().id;
    const m = ok(await carlos.get(`/contracts/${id}/zenith`)).json();
    expect(m).toMatchObject({ ready: true, sending: 'desligado', link: null });
    expect(m.notSent).toEqual([]); // tipo, metas e contatos agora vão ao Zenith
    // sem integração configurada: o envio explica o que falta
    expect((await carlos.post(`/contracts/${id}/zenith/send`)).statusCode).toBe(422);
  });

  it('teste de conexão: senha errada é recusada; certa lista as empresas', async () => {
    ok(await carlos.put('/admin/integrations/zenith', { enabled: true, config: { baseUrl: zen.url, username: ZENITH_CREDS.username }, secrets: { password: 'errada' } }));
    expect(ok(await carlos.post('/admin/integrations/zenith/test')).json()).toMatchObject({ ok: false, message: expect.stringMatching(/usuário ou a senha/) });
    ok(await carlos.put('/admin/integrations/zenith', { enabled: true, config: { baseUrl: zen.url, username: ZENITH_CREDS.username }, secrets: { password: ZENITH_CREDS.password } }));
    expect(ok(await carlos.post('/admin/integrations/zenith/test')).json()).toMatchObject({ ok: true, message: expect.stringContaining('BKT Soluções') });
    expect((await lucas.post('/admin/integrations/zenith/test')).statusCode).toBe(403);
    // com a integração ligada, os tipos de SLA do contrato vêm do Zenith
    const l = ok(await lucas.get('/contracts/zenith-lists?fresh=1')).json();
    expect(l).toMatchObject({ slaSource: 'zenith', slaTypes: [{ value: 'NENHUM', label: 'Nenhum SLA' }, { value: 'REGIAO', label: 'Por Região' }, { value: 'TEMPO', label: 'Tempo Único' }, { value: 'CRITICIDADE', label: 'Por Criticidade' }] });
  });

  it('primeiro envio cria cliente e contrato; o segundo só atualiza (sem duplicar)', async () => {
    // a empresa detentora do contrato precisa existir no Zenith
    ok(await carlos.put(`/contracts/${id}`, { version: { zenith: { ...zenith, holderCompany: 'Filial Inexistente' } } }));
    const fail = ok(await carlos.post(`/contracts/${id}/zenith/send`)).json();
    expect(fail).toMatchObject({ ok: false, message: expect.stringContaining('Filial Inexistente') });
    ok(await carlos.put(`/contracts/${id}`, { version: { zenith } }));
    const r1 = ok(await carlos.post(`/contracts/${id}/zenith/send`)).json();
    expect(r1).toMatchObject({ ok: true, action: 'criado' });
    expect(zen.clientes.size).toBe(1);
    const [cli] = [...zen.clientes.values()];
    expect(cli).toMatchObject({ icp: 80, cnpj: expect.stringMatching(/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/) });
    const ct = zen.contratos.get(r1.zenithContratoId)!;
    expect(ct).toMatchObject({ alias: 'Rede da secretaria', empresa_grupo: 1, is_rede_gerenciada: true, possui_ip_publico: true, saldo_ilimitado: false, cliente: cli!.id });
    expect(ct.balances).toEqual([{ service_type: 'CDI', quantity: '12' }, { service_type: 'CDM', quantity: '3' }]);
    // mudança no RevOps → novo envio atualiza o mesmo contrato
    ok(await carlos.put(`/contracts/${id}`, { version: { zenith: { ...zenith, cdiUnits: 20 } } }));
    const r2 = ok(await carlos.post(`/contracts/${id}/zenith/send`)).json();
    expect(r2).toMatchObject({ ok: true, action: 'atualizado', zenithContratoId: r1.zenithContratoId });
    expect(zen.contratos.size).toBe(1);
    expect(zen.contratos.get(r1.zenithContratoId)!.balances[0]).toEqual({ service_type: 'CDI', quantity: '20' });
    const m = ok(await carlos.get(`/contracts/${id}/zenith`)).json();
    expect(m.sending).toBe('pronto');
    expect(m.link).toMatchObject({ status: 'ok', zenithContratoId: r1.zenithContratoId });
    // a edição já foi reenviada sozinha (automático) antes do envio manual
    expect(m.history.map((h: { status: string }) => h.status)).toEqual(['ok', 'ok', 'ok', 'erro']);
    const tl = ok(await carlos.get(`/contracts/${id}/timeline`)).json();
    expect(JSON.stringify(tl)).toContain('no Zenith');
  });

  it('mudanças no contrato ou na conta são reenviadas sozinhas; sem mudança, não reenvia', async () => {
    const before = zen.calls.filter((c) => c.method === 'PATCH' && c.path.startsWith('/api/contratos/')).length;
    ok(await carlos.put(`/contracts/${id}`, { version: { zenith: { ...zenith, cdiUnits: 25 } } }));
    const ct = [...zen.contratos.values()][0]!;
    expect(ct.balances[0]).toEqual({ service_type: 'CDI', quantity: '25' });
    let m = ok(await carlos.get(`/contracts/${id}/zenith`)).json();
    expect(m.outdated).toBe(false);
    expect(m.history[0].message).toMatch(/^Atualização automática/);
    // nome da conta muda → cliente atualizado no Zenith
    const contactId = (await carlos.get(`/contracts/${id}`)).json().contactId;
    ok(await carlos.patch(`/contacts/${contactId}`, { name: 'Secretaria Renomeada' }));
    expect([...zen.clientes.values()][0]!.nome).toBe('Secretaria Renomeada');
    // rotina diária sem mudança: nada é reenviado
    const n = zen.calls.length;
    const { zenithDailySweep } = await import('../src/services/zenithSync');
    const tenantId = (await ctx.db.execute(sql`select tenant_id from contracts where id = ${id}`) as unknown as { rows: { tenant_id: string }[] }).rows[0]!.tenant_id;
    expect(await zenithDailySweep(ctx.db, tenantId)).toMatchObject({ sent: 0 });
    expect(zen.calls.length).toBe(n);
    // ICP muda por fora (Sucesso do Cliente) → a rotina diária reenvia
    await ctx.db.execute(sql`insert into cs_assessments (tenant_id, contact_id, kind, data, score, level) values (${tenantId}, ${contactId}, 'ipc', '{}'::jsonb, 65, 'completa')`);
    m = ok(await carlos.get(`/contracts/${id}/zenith`)).json();
    expect(m.outdated).toBe(true);
    expect(await zenithDailySweep(ctx.db, tenantId)).toMatchObject({ sent: 1 });
    expect([...zen.clientes.values()][0]!.icp).toBe(65);
    expect(zen.calls.filter((c) => c.method === 'PATCH' && c.path.startsWith('/api/contratos/')).length).toBeGreaterThan(before);
  });

  it('erro do Zenith fora do JSON aparece com o texto; número de outro cliente é avisado', async () => {
    zen.contratos.clear();
    zen.failNextContractPlain('numero_original inválido para o ano');
    const r = ok(await carlos.post(`/contracts/${id}/zenith/send`)).json();
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining('numero_original inválido para o ano') });
    const num = (ok(await carlos.get(`/contracts/${id}/zenith`)).json()).number;
    zen.addContrato({ id: 999, numero_original: num, ano: 2026, alias: null, cliente: 4242, empresa_grupo: 1, saldo_ilimitado: true, is_rede_gerenciada: false, possui_ip_publico: false, balances: [] });
    const r2 = ok(await carlos.post(`/contracts/${id}/zenith/send`)).json();
    expect(r2).toMatchObject({ ok: false, message: expect.stringContaining('outro cliente') });
    zen.contratos.clear();
  });

  it('contrato apagado no Zenith: o próximo envio encontra pelo número ou recria', async () => {
    const [only] = [...zen.contratos.keys()];
    zen.contratos.delete(only!);
    const r = ok(await carlos.post(`/contracts/${id}/zenith/send`)).json();
    expect(r).toMatchObject({ ok: true, action: 'criado' });
    expect(zen.contratos.size).toBe(1);
  });
});
