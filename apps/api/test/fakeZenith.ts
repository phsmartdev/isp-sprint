/**
 * Zenith SIMULADO (testes): mesmas rotas e formatos da OpenAPI 2.16.0 — JWT em /api/auth/token/, Django REST com barra
 * no fim, erros de validação { campo: ["mensagem"] }. Nunca use em produção.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export const ZENITH_CREDS = { username: 'integracao', password: 'senha-zenith' };
type Cliente = { id: number; nome: string; cnpj: string; icp: number | null; criado_no_crm: string | null };
export type Contrato = { id: number; numero_original: string; ano: number | null; alias: string | null; cliente: number; empresa_grupo: number | null; saldo_ilimitado: boolean; is_rede_gerenciada: boolean; possui_ip_publico: boolean; balances: { service_type: string; quantity: string }[] };

const body = (req: IncomingMessage) => new Promise<string>((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)); });
const json = (res: ServerResponse, code: number, v: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(v === undefined ? '' : JSON.stringify(v)); };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

export async function startFakeZenith(port = 0) {
  const clientes = new Map<number, Cliente>();
  const contratos = new Map<number, Contrato>();
  const empresas = [{ id: 1, nome: 'BKT Soluções', cnpj: '11.111.111/0001-11' }, { id: 2, nome: 'UPNET', cnpj: null }];
  let seq = 10;
  let failPlain: string | null = null;
  const issued = new Set<string>();
  const calls: { method: string; path: string; body: unknown }[] = [];

  const server: Server = createServer(async (req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    const p = u.pathname;
    const raw = await body(req);
    const b = raw ? JSON.parse(raw) : undefined;
    calls.push({ method: req.method!, path: p, body: b });
    if (p === '/api/auth/token/' && req.method === 'POST') {
      if (b?.username !== ZENITH_CREDS.username || b?.password !== ZENITH_CREDS.password) return json(res, 401, { detail: 'Nenhuma conta ativa encontrada com as credenciais fornecidas' });
      const t = `${b64({ alg: 'HS256' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 300, n: seq++ })}.sig`;
      issued.add(t);
      return json(res, 200, { access: t, refresh: 'r' });
    }
    const auth = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    if (!issued.has(auth)) return json(res, 401, { detail: 'As credenciais de autenticação não foram fornecidas.' });
    if (p === '/api/empresas-grupo/' && req.method === 'GET') return json(res, 200, empresas);
    // clientes
    if (p === '/api/clientes/' && req.method === 'GET') return json(res, 200, { count: clientes.size, next: null, previous: null, results: [...clientes.values()] }); // paginado
    if (p === '/api/clientes/' && req.method === 'POST') {
      if (!b?.nome || !b?.cnpj) return json(res, 400, { cnpj: ['Este campo é obrigatório.'] });
      if ([...clientes.values()].some((c) => c.cnpj.replace(/\D/g, '') === String(b.cnpj).replace(/\D/g, ''))) return json(res, 400, { cnpj: ['cliente com este cnpj já existe.'] });
      const c = { id: seq++, nome: b.nome, cnpj: b.cnpj, icp: b.icp ?? null, criado_no_crm: b.criado_no_crm ?? null };
      clientes.set(c.id, c);
      return json(res, 201, c);
    }
    let m = /^\/api\/clientes\/(\d+)\/$/.exec(p);
    if (m && req.method === 'PATCH') { const c = clientes.get(Number(m[1])); if (!c) return json(res, 404, { detail: 'Não encontrado.' }); Object.assign(c, b); return json(res, 200, c); }
    // contratos
    if (p === '/api/contratos/' && req.method === 'OPTIONS') return json(res, 200, { name: 'Contrato List', actions: { POST: { tipo_sla: { type: 'choice', required: false, read_only: false, choices: [{ value: 'NENHUM', display_name: 'Nenhum SLA' }, { value: 'REGIAO', display_name: 'Por Região' }, { value: 'TEMPO', display_name: 'Tempo Único' }, { value: 'CRITICIDADE', display_name: 'Por Criticidade' }] } } } });
    if (p === '/api/contratos/' && req.method === 'GET') return json(res, 200, [...contratos.values()]);
    if (p === '/api/contratos/' && req.method === 'POST') {
      if (failPlain) { const m = failPlain; failPlain = null; res.writeHead(400, { 'content-type': 'text/html' }); return res.end(`<html><body><h1>Bad Request</h1><p>${m}</p></body></html>`); }
      if ([...contratos.values()].some((c) => c.numero_original === b?.numero_original)) return json(res, 400, 'Já existe um contrato com este número.');
      if (!/^\d+\/\d{4}$/.test(b?.numero_original ?? '')) return json(res, 400, { numero_original: ["Use o formato 'Número/Ano'."] });
      if (!clientes.has(b.cliente)) return json(res, 400, { cliente: ['Pk inválido.'] });
      // como o Zenith dev (06/12/2026): sem tipos e contatos, 400 (lá o motivo é escondido pelo proxy)
      if (!b.tipo_contrato || !b.tipo_sla || !b.contato_tecnico_nome || !b.contato_administrativo_nome) return json(res, 400, { non_field_errors: ['Informe tipo de contrato, tipo de SLA e contatos.'] });
      const c = { ...b, id: seq++ } as Contrato;
      contratos.set(c.id, c);
      return json(res, 201, c);
    }
    m = /^\/api\/contratos\/(\d+)\/$/.exec(p);
    if (m && req.method === 'PATCH') { const c = contratos.get(Number(m[1])); if (!c) return json(res, 404, { detail: 'Não encontrado.' }); Object.assign(c, b); return json(res, 200, c); }
    if (m && req.method === 'GET') { const c = contratos.get(Number(m[1])); return c ? json(res, 200, c) : json(res, 404, { detail: 'Não encontrado.' }); }
    return json(res, 404, { detail: 'Não encontrado.' });
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { url, failNextContractPlain: (m: string) => { failPlain = m; }, addContrato: (c: Contrato) => contratos.set(c.id, c), clientes, contratos, empresas, calls, close: () => new Promise<void>((r) => server.close(() => r())) };
}
