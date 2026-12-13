/**
 * IXC somente leitura contra um IXC SIMULADO com o formato da documentação oficial:
 * POST /webservice/v1/<tabela>, Basic usuário:token, cabeçalho ixcsoft: listar → { page, total, registros }.
 * O simulado registra TODA requisição: nenhuma pode sair sem `listar` ou para tabela fora da lista.
 */
import { createServer, request as httpRequest, type Server } from 'node:http';
import { connect as netConnect, type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, lucas: Client;
let server: Server, proxy: Server, url = '', proxyUrl = '';
let blockIp = false;
const viaProxy: string[] = [];
const seen: { path: string; ixcsoft: string | undefined; method: string; auth: string | undefined; body: Record<string, string> }[] = [];
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const DOC = '12.345.678/0001-90';
const TABLES: Record<string, Record<string, unknown>[]> = {
  cliente: [{ id: '77', razao: 'Órgão IXC Fictício', cnpj_cpf: DOC }],
  fn_areceber: [
    { id: '1', id_cliente: '77', status: 'A', valor: '1500.00', data_vencimento: '2026-01-10', documento: 'B-1' },
    { id: '2', id_cliente: '77', status: 'R', valor: '1500.00', valor_recebido: '1500.00', data_vencimento: '2025-12-10', pagamento_data: '2025-12-09' },
    { id: '3', id_cliente: '77', status: 'A', valor: '1500.00', data_vencimento: '2099-01-10' },
  ],
  su_oss_chamado: [{ id: '9', id_cliente: '77', status: 'AG', prioridade: 'A', id_assunto: '4', data_abertura: '2026-10-01 08:00:00', protocolo: '2026100001' }],
  su_oss_assunto: [{ id: '4', assunto: 'Sem conexão' }],
  su_oss_chamado_mensagem: [{ id: '50', id_chamado: '9', data: '2026-10-01 09:10:00', mensagem: 'Técnico a caminho', id_operador: '3' }, { id: '51', id_chamado: '9', data: '2026-10-01 11:00:00', mensagem: 'Fibra emendada, cliente ok', id_operador: '3' }],
  su_ticket: [{ id: '21', id_cliente: '77', titulo: 'Lentidão', menssagem: 'Internet lenta no prédio B', data_criacao: '2026-10-02 10:00:00', su_status: 'EP', id_assunto: '4' }],
  su_mensagens: [{ id: '70', id_ticket: '21', data: '2026-10-02 10:30:00', mensagem: 'Verificando a OLT', id_operador: '3' }],
  funcionarios: [{ id: '3', funcionario: 'Ana Técnica' }],
};

beforeAll(async () => {
  server = createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      const body = b ? JSON.parse(b) as Record<string, string> : {};
      if (req.url === '/ip') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ip: '203.0.113.7' })); }
      seen.push({ path: req.url ?? '', ixcsoft: req.headers.ixcsoft as string | undefined, method: req.method ?? '', auth: req.headers.authorization, body });
      // como o IXC real: texto UTF-8 que chega reinterpretado como Latin-1
      if (blockIp) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ type: 'error', message: Buffer.from('Seu IP não está liberado para efetuar login!', 'utf8').toString('latin1') })); }
      if (req.headers.authorization !== `Basic ${Buffer.from('6:token-ixc').toString('base64')}`) { res.writeHead(401, { 'www-authenticate': 'Basic realm="Acesso restrito"' }); return res.end(); }
      const table = (req.url ?? '').replace('/webservice/v1/', '');
      const field = (body.qtype ?? '').split('.')[1]!;
      const rows = (TABLES[table] ?? []).filter((r) => (body.oper === '>' ? Number(r[field]) > Number(body.query) : String(r[field]) === body.query));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ page: body.page, total: String(rows.length), registros: rows }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/app/login`;
  process.env.IXC_IP_ECHO_URL = url.replace('/app/login', '/ip');
  // proxy HTTP simples (encaminha a URL absoluta), para conferir que a consulta sai por ele
  proxy = createServer((req, res) => {
    viaProxy.push(req.url ?? '');
    const up = httpRequest(req.url!, { method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
    req.pipe(up);
  });
  // túnel CONNECT (é como o undici fala com proxy, inclusive para http)
  proxy.on('connect', (req, client, head) => {
    viaProxy.push(req.url ?? '');
    const [host, port] = (req.url ?? '').split(':');
    const up = netConnect(Number(port), host, () => { client.write('HTTP/1.1 200 Connection Established\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
    up.on('error', () => client.end());
  });
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
  proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  ctx = await makeApp();
  [carlos, lucas] = await Promise.all([login(ctx.app, 'carlos@yepnet.test'), login(ctx.app, 'lucas@yepnet.test')]);
});
afterAll(async () => { delete process.env.IXC_IP_ECHO_URL; await ctx.db.execute(sql`update integrations set enabled = false where kind = 'ixc'`); server.close(); proxy.close(); await ctx.close(); });

describe('IXC somente leitura', () => {
  it('teste de conexão, faturas e OS da conta pelo CNPJ; nada além de listar', async () => {
    const plan = (await lucas.get('/meta/lookups')).json().plans[0];
    const o = ok(await lucas.post('/opportunities', { newContact: { name: `Órgão IXC ${Date.now()}`, segment: 'governamental', document: '12345678000190' }, planId: plan.id }), 201).json();
    // desligada: a ficha diz que não há integração (sem chamar o IXC)
    expect(ok(await carlos.get(`/contacts/${o.contactId}/ixc/financeiro`)).json()).toEqual({ enabled: false });

    ok(await carlos.put('/admin/integrations/ixc', { enabled: true, config: { baseUrl: url, user: '6' }, secrets: { token: 'errado' } }));
    expect(ok(await carlos.post('/admin/integrations/ixc/test')).json()).toMatchObject({ ok: false, message: expect.stringMatching(/401/) });
    ok(await carlos.put('/admin/integrations/ixc', { enabled: true, config: { baseUrl: url, user: '6' }, secrets: { token: 'token-ixc' } }));
    expect(ok(await carlos.post('/admin/integrations/ixc/test')).json()).toMatchObject({ ok: true, ip: '203.0.113.7', message: expect.stringMatching(/1 cliente.*IP de saída neste teste: 203\.0\.113\.7.*pode mudar/) });

    const fin = ok(await carlos.get(`/contacts/${o.contactId}/ixc/financeiro`)).json();
    expect(fin.client).toMatchObject({ id: '77', via: 'documento' });
    expect(fin.invoices).toHaveLength(3);
    expect(fin.summary).toMatchObject({ abertas: 2, vencidas: 1, vencidoCents: 150_000, recebidoCents: 150_000 });

    const os = ok(await carlos.get(`/contacts/${o.contactId}/ixc/atendimentos`)).json();
    expect(os.orders[0]).toMatchObject({ statusLabel: 'Agendada', prioridade: 'Alta', assunto: 'Sem conexão', aberta: true });
    // texto e interações da OS e do atendimento, com o nome de quem escreveu
    const th = ok(await carlos.get(`/contacts/${o.contactId}/ixc/os/9/mensagens`)).json();
    expect(th.messages.map((m: { text: string; author: string }) => [m.text, m.author])).toEqual([['Técnico a caminho', 'Ana Técnica'], ['Fibra emendada, cliente ok', 'Ana Técnica']]);
    const tk = ok(await carlos.get(`/contacts/${o.contactId}/ixc/tickets`)).json();
    expect(tk.tickets[0]).toMatchObject({ titulo: 'Lentidão', mensagem: 'Internet lenta no prédio B', status: 'Em progresso', assunto: 'Sem conexão', aberto: true });
    const tt = ok(await carlos.get(`/contacts/${o.contactId}/ixc/atendimento/21/mensagens`)).json();
    expect(tt).toMatchObject({ text: 'Internet lenta no prédio B', messages: [expect.objectContaining({ text: 'Verificando a OLT', author: 'Ana Técnica' })] });
    ok(await carlos.get(`/contacts/${o.contactId}/ixc/os/999/mensagens`), 404);

    // trava: toda requisição foi POST com ixcsoft: listar, só em tabelas liberadas
    expect(seen.length).toBeGreaterThan(4);
    for (const r of seen) {
      expect(r.method).toBe('POST');
      expect(r.ixcsoft).toBe('listar');
      expect(['cliente', 'fn_areceber', 'su_oss_chamado', 'su_oss_assunto', 'su_oss_chamado_mensagem', 'su_ticket', 'su_mensagens', 'funcionarios']).toContain(r.path.replace('/webservice/v1/', ''));
    }
  });

  it('conta sem CPF/CNPJ no cadastro usa o campo personalizado "CPF/CNPJ"', async () => {
    ok(await carlos.put('/admin/customer-fields', { fields: [{ rotulo: 'CPF/CNPJ', tipo: 'texto' }] }));
    const c = ok(await carlos.post('/contacts', { name: 'Conta Sem Documento Fictícia', phone: '79 98888-2222', segment: 'governamental' }), 201).json();
    expect(ok(await carlos.get(`/contacts/${c.id}/ixc/financeiro`)).json()).toMatchObject({ enabled: true, client: null });
    ok(await carlos.patch(`/contacts/${c.id}/custom`, { custom: { cpf_cnpj: '12345678000190' } }));
    const fin = ok(await carlos.get(`/contacts/${c.id}/ixc/financeiro`)).json();
    expect(fin.client).toMatchObject({ id: '77', via: 'documento' });
    expect(fin.invoices).toHaveLength(3);
    ok(await carlos.put('/admin/customer-fields', { fields: [] }));
  });

  it('CNPJ/CPF editado na ficha da conta: valida, recusa duplicado e passa a achar o cliente no IXC', async () => {
    const c = ok(await carlos.post('/contacts', { name: 'Conta CNPJ Ficha Fictícia', phone: '79 98888-3333', segment: 'empresarial' }), 201).json();
    ok(await carlos.patch(`/contacts/${c.id}/document`, { document: '123' }), 422);
    expect((await carlos.patch(`/contacts/${c.id}/document`, { document: '12.345.678/0001-90' })).json().detail).toMatch(/já pertence/); // a conta do 1º teste
    ok(await carlos.patch(`/contacts/${c.id}/document`, { document: '98.765.432/0001-10' }));
    expect(ok(await carlos.get(`/contacts/${c.id}`)).json().document).toBe('98.765.432/0001-10');
    TABLES.cliente!.push({ id: '88', razao: 'Outra Fictícia', cnpj_cpf: '98.765.432/0001-10' });
    expect(ok(await carlos.get(`/contacts/${c.id}/ixc/financeiro`)).json().client).toMatchObject({ id: '88', via: 'documento' });
    ok(await carlos.patch(`/contacts/${c.id}/document`, { document: null }));
  });

  it('IP recusado pelo IXC: mensagem legível com o caminho; com proxy de saída a consulta sai por ele', async () => {
    blockIp = true;
    const r = ok(await carlos.post('/admin/integrations/ixc/test')).json();
    expect(r.ok).toBe(false);
    expect(r.message).toContain('Seu IP não está liberado para efetuar login!');
    expect(r.message).toMatch(/proxy de saída/);
    blockIp = false;
    ok(await carlos.put('/admin/integrations/ixc', { enabled: true, config: { baseUrl: url, user: '' }, secrets: { token: '6:token-ixc', proxyUrl } }));
    const p = ok(await carlos.post('/admin/integrations/ixc/test')).json();
    expect(p).toMatchObject({ ok: true, message: expect.stringMatching(/proxy de IP fixo/) });
    expect(viaProxy.some((u) => u === new URL(url).host || u.endsWith('/webservice/v1/cliente'))).toBe(true);
    ok(await carlos.put('/admin/integrations/ixc', { enabled: true, config: { baseUrl: url, user: '6' }, secrets: { token: 'token-ixc', proxyUrl: '' } }));
  });

  it('faturas exigem ver valores financeiros; conta fora da carteira não aparece', async () => {
    const other = (await ctx.db.execute<{ id: string }>(sql`select id from contacts where owner_id <> ${lucas.me.user.id} and deleted_at is null limit 1`)).rows[0]!.id;
    expect((await lucas.get(`/contacts/${other}/ixc/financeiro`)).statusCode).toBe(404);
  });
});
