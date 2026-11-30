/** Liberação por usuário (subitens e Painel), parametrização da comunicação de contratos e exclusão de usuário. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { DEFAULT_CONTRACT_COMM, DEFAULT_DASHBOARD } from '@isp/domain';
import * as s from '../src/db/schema';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, lucas: Client, rafael: Client;
const ok = <R extends { statusCode: number; body: string }>(r: R, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
beforeAll(async () => {
  ctx = await makeApp();
  [carlos, lucas, rafael] = (await Promise.all(['carlos', 'lucas', 'rafael'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client, Client];
});
afterAll(async () => { await ctx.close(); });

describe('liberação por usuário na Gestão de Contratos', () => {
  it('relatórios e comunicações não são mais abas: viraram seções do Painel', async () => {
    const v = ok(await lucas.get('/contracts/view')).json();
    expect(v.tabs).not.toContain('relatorios');
    expect(v.tabs).not.toContain('comunicacoes');
    expect(v.dashboard.order).toEqual(expect.arrayContaining(['comunicacoes', 'relatorio', 'vencem_mes', 'indicadores_link']));
    ok(await lucas.get('/contracts/reports/expiring')); // o relatório segue a permissão do Painel
  });

  it('subitens e painel próprios valem só para a pessoa; null volta ao padrão', async () => {
    const uid = lucas.me.user.id;
    ok(await lucas.put(`/admin/contract-view/users/${uid}`, { tabs: ['lista'], dashboard: null }), 403);
    const order = ['comunicacoes', ...DEFAULT_DASHBOARD.order.filter((k) => k !== 'comunicacoes')];
    const r = ok(await carlos.put(`/admin/contract-view/users/${uid}`, { tabs: ['lista', 'funil'], dashboard: { order, hidden: ['executivo', 'relatorio'] } })).json();
    expect(r.userTabs[uid]).toEqual(['lista', 'funil']);

    const v = ok(await lucas.get('/contracts/view')).json();
    expect(v.tabs).toEqual(['lista', 'funil']);
    expect(v.dashboard.order[0]).toBe('comunicacoes');
    expect(v.dashboard.hidden).toEqual(['executivo', 'relatorio']);
    expect(v.ownDashboard).toBe(true);
    ok(await lucas.get('/contracts/dashboard'), 403); // Painel retirado: a API também recusa
    ok(await lucas.get('/contracts/reports/expiring'), 403);
    ok(await lucas.get('/contracts/attention'), 403);

    // os demais seguem o perfil e o painel da empresa
    const other = ok(await rafael.get('/contracts/view')).json();
    expect(other.tabs).toContain('painel');
    expect(other.dashboard).toEqual(DEFAULT_DASHBOARD);

    // regra por perfil salva depois não apaga a liberação por usuário
    ok(await carlos.put('/admin/contract-view', { tabAccess: { operacao: ['funil'] }, dashboard: DEFAULT_DASHBOARD }));
    expect(ok(await lucas.get('/contracts/view')).json().tabs).toEqual(['lista', 'funil']);
    expect(ok(await rafael.get('/contracts/view')).json().tabs).not.toContain('funil');

    ok(await carlos.put(`/admin/contract-view/users/${uid}`, { tabs: null, dashboard: null }));
    const back = ok(await lucas.get('/contracts/view')).json();
    expect(back.tabs).toContain('painel');
    expect(back.tabs).not.toContain('funil');
    expect(back.ownDashboard).toBe(false);
    ok(await carlos.put('/admin/contract-view', { tabAccess: {}, dashboard: DEFAULT_DASHBOARD }));
    expect(ok(await carlos.get('/admin/contract-view')).json().userTabs[uid]).toBeUndefined();
  });
});

describe('parametrização da comunicação de contratos', () => {
  it('padrão repete o comportamento anterior; salva por tipo e canal e sincroniza o resumo diário', async () => {
    ok(await lucas.get('/admin/contract-comm'), 403);
    const g = ok(await carlos.get('/admin/contract-comm')).json();
    expect(g.channels).toEqual(DEFAULT_CONTRACT_COMM);
    expect(g.available.sistema).toBe(true);

    const r = ok(await carlos.put('/admin/contract-comm', { channels: { garantia: ['sistema', 'whatsapp'], tarefa_vencida: ['sistema', 'tarefa'], resumo_diario: [] } })).json();
    expect(r.channels.garantia).toEqual(['sistema', 'whatsapp']);
    expect(r.channels.tarefa_vencida).toEqual(['sistema']); // tarefa não se aplica a aviso de atividade
    expect(r.channels.renovacao).toEqual(DEFAULT_CONTRACT_COMM.renovacao);
    expect(ok(await carlos.get('/admin/contract-settings')).json().dailyDigest).toBe(false);
    ok(await carlos.put('/admin/contract-comm', { channels: { xpto: ['email'] } }), 422);
    ok(await carlos.put('/admin/contract-comm', { channels: DEFAULT_CONTRACT_COMM }));
  });
});

describe('exclusão de usuário', () => {
  it('sem histórico sai do banco; com histórico perde o acesso e some da lista; e-mail fica livre', async () => {
    ok(await carlos.del(`/admin/users/${carlos.me.user.id}`), 422); // não exclui a si mesmo
    ok(await lucas.del(`/admin/users/${rafael.me.user.id}`), 403);

    const novo = ok(await carlos.post('/admin/users', { name: 'Temporário Teste', email: 'temp.excluir@yepnet.test', profile: 'operacao', teamIds: [], leadTeamIds: [], sectors: [], playbookRoles: [] }), 201).json();
    const r1 = ok(await carlos.del(`/admin/users/${novo.id}`)).json();
    expect(r1.mode).toBe('definitiva');
    expect(await ctx.db.select().from(s.users).where(eq(s.users.id, novo.id))).toHaveLength(0);

    // quem já entrou no sistema tem histórico (auditoria, sessões): fica só nos registros antigos
    const b = ok(await carlos.post('/admin/users', { name: 'Usuária Com Histórico', email: 'temp.historico@yepnet.test', profile: 'operacao', teamIds: [], leadTeamIds: [], sectors: [], playbookRoles: [] }), 201).json();
    const bc = await login(ctx.app, 'temp.historico@yepnet.test', b.temporaryPassword);
    ok(await bc.get('/contracts/view'));
    const r2 = ok(await carlos.del(`/admin/users/${b.id}`)).json();
    expect(r2.mode).toBe('historico');
    const [u] = await ctx.db.select().from(s.users).where(and(eq(s.users.id, b.id)));
    expect(u!.active).toBe(false);
    expect(u!.name).toBe('Usuária Com Histórico');
    expect(u!.email).not.toBe('temp.historico@yepnet.test');
    ok(await bc.get('/contracts/view'), 401);
    const list = ok(await carlos.get('/admin/users')).json().users as { id: string }[];
    expect(list.some((x) => x.id === b.id)).toBe(false);
    // o e-mail original pode ser cadastrado de novo
    ok(await carlos.post('/admin/users', { name: 'Usuária Nova', email: 'temp.historico@yepnet.test', profile: 'operacao', teamIds: [], leadTeamIds: [], sectors: [], playbookRoles: [] }), 201);
  });
});
