/** Acesso por IA (MCP): liberação do administrador, OAuth com PKCE, servidor MCP, leitura x escrita, renovação e revogação. */
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, lucas: Client;
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const form = (o: Record<string, string>) => new URLSearchParams(o).toString();

beforeAll(async () => { ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); lucas = await login(ctx.app, 'lucas@yepnet.test'); });
afterAll(async () => ctx.close());

async function register(uri = REDIRECT) {
  return ctx.app.inject({ method: 'POST', url: '/api/oauth/register', payload: { client_name: 'Claude', redirect_uris: [uri] } });
}
async function authorize(clientId: string, who: Client) {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const r = await ctx.app.inject({ method: 'GET', url: `/api/oauth/authorize?${form({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz' })}` });
  expect(r.statusCode).toBe(302);
  const pedido = new URL(r.headers.location as string, 'http://x').searchParams.get('pedido')!;
  const consent = await who.get(`/mcp/consent/${pedido}`);
  return { verifier, pedido, consent };
}
const mcp = (token: string, body: unknown) => ctx.app.inject({ method: 'POST', url: '/api/mcp', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, payload: JSON.stringify(body) });

describe('acesso por IA (MCP)', () => {
  let clientId = '';
  let tokens: { access_token: string; refresh_token: string };

  it('descoberta e registro: só endereços do Claude, ChatGPT ou localhost', async () => {
    const meta = await ctx.app.inject({ method: 'GET', url: '/api/oauth/.well-known/openid-configuration' });
    expect(meta.json().issuer).toMatch(/\/api\/oauth$/);
    expect(meta.json()).toMatchObject({ code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
    expect((await ctx.app.inject({ method: 'GET', url: '/api/oauth/protected-resource' })).json()).toMatchObject({ resource: expect.stringMatching(/\/api\/mcp$/), authorization_servers: [expect.stringMatching(/\/api\/oauth$/)] });
    expect((await register('https://evil.example.com/cb')).statusCode).toBe(400);
    expect((await register('https://chatgpt.com/connector_platform_oauth_redirect')).statusCode).toBe(201);
    const r = await register();
    expect(r.statusCode).toBe(201);
    clientId = r.json().client_id;
    // sem token: 401 com o endereço da descoberta
    const u = await ctx.app.inject({ method: 'POST', url: '/api/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    expect(u.statusCode).toBe(401);
    expect(u.headers['www-authenticate']).toContain('/api/oauth/protected-resource');
  });

  it('sem liberação do administrador a pessoa não autoriza', async () => {
    const { pedido, consent } = await authorize(clientId, lucas);
    expect(consent.json()).toMatchObject({ allowed: false });
    expect((await lucas.post(`/mcp/consent/${pedido}`, { approve: true })).statusCode).toBe(403);
    expect((await lucas.get('/admin/mcp')).statusCode).toBe(403); // só administrador libera
  });

  it('liberado só leitura: autoriza, troca o código com PKCE e usa as ferramentas de consulta', async () => {
    const me = (await carlos.get('/me')).json();
    const uid = me.user?.id ?? me.id;
    expect((await carlos.put(`/admin/mcp/users/${uid}`, { scope: 'leitura', clients: ['claude'] })).statusCode).toBe(200);
    const { verifier, pedido, consent } = await authorize(clientId, carlos);
    expect(consent.json()).toMatchObject({ allowed: true, grant: { scope: 'leitura' } });
    const ok = (await carlos.post(`/mcp/consent/${pedido}`, { approve: true })).json();
    const back = new URL(ok.redirectTo);
    expect(back.origin + back.pathname).toBe(REDIRECT);
    expect(back.searchParams.get('state')).toBe('xyz');
    const code = back.searchParams.get('code')!;
    // verifier errado: recusa e queima o código
    const bad = await ctx.app.inject({ method: 'POST', url: '/api/oauth/token', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: form({ grant_type: 'authorization_code', code, code_verifier: 'x'.repeat(43), client_id: clientId, redirect_uri: REDIRECT }) });
    expect(bad.statusCode).toBe(400);
    const again = await authorize(clientId, carlos);
    const ok2 = (await carlos.post(`/mcp/consent/${again.pedido}`, { approve: true })).json();
    const code2 = new URL(ok2.redirectTo).searchParams.get('code')!;
    const t = await ctx.app.inject({ method: 'POST', url: '/api/oauth/token', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: form({ grant_type: 'authorization_code', code: code2, code_verifier: again.verifier, client_id: clientId, redirect_uri: REDIRECT }) });
    expect(t.statusCode, t.body).toBe(200);
    tokens = t.json();
    // código não vale duas vezes
    const reuse = await ctx.app.inject({ method: 'POST', url: '/api/oauth/token', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: form({ grant_type: 'authorization_code', code: code2, code_verifier: again.verifier, client_id: clientId }) });
    expect(reuse.statusCode).toBe(400);
    void verifier;

    const init = (await mcp(tokens.access_token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).json();
    expect(init.result.serverInfo.name).toBe('revops');
    const list = (await mcp(tokens.access_token, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
    const names = list.result.tools.map((x: { name: string }) => x.name);
    expect(names).toContain('buscar_contas');
    expect(names).not.toContain('criar_tarefa');
    const call = (await mcp(tokens.access_token, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'buscar_contas', arguments: { texto: 'ia' } } })).json();
    expect(call.result.isError, JSON.stringify(call)).toBeUndefined();
    expect(call.result.content[0].text).toContain('items');
    for (const [name, args] of [['search', { query: 'ia' }], ['listar_oportunidades', { situacao: 'todas' }], ['listar_contratos', {}], ['minhas_tarefas', {}], ['funil_sucesso_cliente', {}]] as const) {
      const r = (await mcp(tokens.access_token, { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name, arguments: args } })).json();
      expect(r.result.isError, `${name}: ${JSON.stringify(r).slice(0, 300)}`).toBeUndefined();
    }
    const w = (await mcp(tokens.access_token, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'criar_tarefa', arguments: { titulo: 'via IA' } } })).json();
    expect(w.result.isError).toBe(true);
    // importar documento: a IA lê do lado dela e prepara; nada grava até a pessoa conferir (vale na liberação de leitura)
    const acc = (await carlos.post('/contacts', { name: `Órgão IA ${Date.now().toString(36)}`, segment: 'governamental' })).json();
    const y = new Date().getFullYear();
    const ct = (await carlos.post('/contracts', { contactId: acc.id, billingType: 'medicao', kind: 'publico', legalRegime: 'lei_14133', commercialOwnerId: uid, initialBalanceCents: 1_000_000,
      version: { number: `CT-IA-${Date.now().toString(36)}`, object: 'Edital (teste)', signedAt: `${y}-01-10`, startAt: `${y}-01-10`, endAt: `${y + 1}-01-09`, termMonths: 12, monthlyCents: 0, totalCents: 1_000_000, items: [], serviceType: 'outro' } })).json();
    const prep = (await mcp(tokens.access_token, { jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'preparar_itens_contrato', arguments: { contrato_id: ct.id, documento: 'Edital 12/2026.pdf', observacao: 'Página 7 ilegível', itens: [{ item: '30', arp: '5', especificacao: 'Serviço de Manutenção ONU', unidade: 'UNIDADE', quantidade: 3.78, valor_unitario: 344.07, tipo: 'consumo', pagina: 4 }] } } })).json();
    expect(prep.result.isError, JSON.stringify(prep).slice(0, 300)).toBeUndefined();
    expect(prep.result.structuredContent).toMatchObject({ linhas: 1, conferir: expect.stringContaining(`/contracts/${ct.id}?aba=resumo&importacao=`) });
    const nes = (await mcp(tokens.access_token, { jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'preparar_notas_empenho', arguments: { contrato_id: ct.id, itens: [{ numero_ne: `${y}NE017384`, codigo_item: '460319-2', item: '30', quantidade: 2, saldo: 1, valor_unitario: 344.07 }] } } })).json();
    expect(nes.result.isError, JSON.stringify(nes).slice(0, 300)).toBeUndefined();
    const itens = (await mcp(tokens.access_token, { jsonrpc: '2.0', id: 22, method: 'tools/call', params: { name: 'itens_do_contrato', arguments: { contrato_id: ct.id } } })).json();
    expect(itens.result.structuredContent.itens).toEqual([]);
    const drafts = (await carlos.get(`/contracts/${ct.id}/import-drafts`)).json().drafts;
    expect(drafts.map((d: { target: string; source: string; rows: unknown[] }) => [d.target, d.source, d.rows.length]).sort()).toEqual([['itens_contrato', 'ia_mcp', 1], ['notas_empenho', 'ia_mcp', 1]]);
    expect((await carlos.get(`/contracts/${ct.id}`)).json().current.items).toEqual([]);
    expect((await carlos.post(`/contracts/${ct.id}/import-drafts/${drafts[0].id}/resolve`, { status: 'descartado' })).statusCode).toBe(200);
    expect((await carlos.post(`/contracts/${ct.id}/import-drafts/${drafts[0].id}/resolve`, { status: 'descartado' })).statusCode).toBe(404);
    // linha do tempo do contrato: importação preparada pela IA aparece em "Itens, empenhos e medições", marcada como via IA
    const tl = (await carlos.get(`/contracts/${ct.id}/timeline`)).json();
    const ev = tl.items.find((x: { title: string }) => x.title.startsWith('Importação preparada pela IA'));
    expect(ev).toMatchObject({ category: 'empenhos', sub: expect.stringContaining('via IA') });
    expect(tl.counts.empenhos).toBeGreaterThanOrEqual(3);
    const cat = (await carlos.get('/mcp/tools')).json();
    expect(cat.tools.find((t: { name: string }) => t.name === 'preparar_itens_contrato').kind).toBe('conferencia');
    // o token da IA não abre a API direto (só o servidor MCP usa)
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/contacts', headers: { authorization: `Bearer ${tokens.access_token}` } })).statusCode).toBe(401);
  });

  it('escrita cria tarefa; renovação gira e renovação reutilizada derruba a conexão; retirar a liberação corta na hora', async () => {
    const me = (await carlos.get('/me')).json();
    const uid = me.user?.id ?? me.id;
    await carlos.put(`/admin/mcp/users/${uid}`, { scope: 'escrita', clients: ['claude'] });
    const w = (await mcp(tokens.access_token, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'criar_tarefa', arguments: { titulo: 'Tarefa criada pela IA' } } })).json();
    expect(w.result.isError, JSON.stringify(w)).toBeUndefined();
    const r1 = await ctx.app.inject({ method: 'POST', url: '/api/oauth/token', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId }) });
    expect(r1.statusCode).toBe(200);
    const fresh = r1.json();
    expect((await mcp(tokens.access_token, { jsonrpc: '2.0', id: 6, method: 'ping' })).statusCode).toBe(401); // o antigo caiu
    expect((await mcp(fresh.access_token, { jsonrpc: '2.0', id: 7, method: 'ping' })).statusCode).toBe(200);
    const replay = await ctx.app.inject({ method: 'POST', url: '/api/oauth/token', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }) });
    expect(replay.statusCode).toBe(400);
    expect((await mcp(fresh.access_token, { jsonrpc: '2.0', id: 8, method: 'ping' })).statusCode).toBe(401); // família derrubada
    // nova conexão e retirada da liberação
    const a = await authorize(clientId, carlos);
    const code = new URL((await carlos.post(`/mcp/consent/${a.pedido}`, { approve: true })).json().redirectTo).searchParams.get('code')!;
    const t = (await ctx.app.inject({ method: 'POST', url: '/api/oauth/token', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: form({ grant_type: 'authorization_code', code, code_verifier: a.verifier, client_id: clientId, redirect_uri: REDIRECT }) })).json();
    const admin = (await carlos.get('/admin/mcp')).json();
    expect(admin.users.find((u: { id: string }) => u.id === uid).connections.length).toBeGreaterThanOrEqual(1);
    expect((await carlos.del(`/admin/mcp/users/${uid}`)).statusCode).toBe(200);
    expect((await mcp(t.access_token, { jsonrpc: '2.0', id: 9, method: 'ping' })).statusCode).toBe(401);
  });
});
