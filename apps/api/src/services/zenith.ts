/**
 * Zenith — Gestão Inteligente de Infraestrutura (OpenAPI 2.16.0, enviada pelo Paulo em 05/12/2026).
 *
 * Rotas usadas (todas com barra no fim, padrão Django REST):
 *   POST  /api/auth/token/            { username, password } → { access, refresh }   (JWT, cabeçalho Authorization: Bearer)
 *   POST  /api/auth/token/refresh/    { refresh } → { access }
 *   GET   /api/clientes/              lista (Cliente: id, nome, cnpj, icp, criado_no_crm, cliente_pai, subclientes)
 *   POST  /api/clientes/   PATCH /api/clientes/{id}/
 *   GET   /api/empresas-grupo/        empresas detentoras (id, nome, cnpj)
 *   GET   /api/contratos/             lista (Contrato: numero_original "Número/Ano", alias, cliente, empresa_grupo, balances…)
 *   POST  /api/contratos/  PATCH /api/contratos/{id}/
 * Listas: o esquema declara array; se o servidor paginar ({ results, next }), as páginas são seguidas.
 * Contrato: a API também recebe tipo_contrato (CIRCUITOS/P2P), tipo_sla, metas e contatos técnico e administrativo.
 * Sem tipo_contrato, tipo_sla e contatos o Zenith responde 400, e o proxy dele troca o motivo por uma página genérica do Apache.
 */
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import type { DbOrTx } from '../db/client';
import { unprocessable } from '../http/errors';
import { decryptSecret } from './email';
import { integrationRow } from './integrations';

export type ZenithCfg = { tenantId: string; baseUrl: string; username: string; password: string };
export class ZenithError extends Error {
  constructor(message: string, public readonly status = 502, public readonly httpStatus = 0) { super(message); }
}
export type ZCliente = { id: number; nome: string; cnpj: string; icp?: number | null };
export type ZEmpresa = { id: number; nome: string; cnpj?: string | null };
export type ZContrato = { id: number; numero_original?: string; numero?: string; cliente: number; cliente_nome?: string; alias?: string | null };

const isProd = () => process.env.NODE_ENV === 'production';

/** Em produção: só https e nunca rede interna (o servidor não pode ser usado para sondar a rede). */
export function assertZenithUrl(raw: string): string {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw unprocessable('Endereço do Zenith inválido.', [{ path: 'baseUrl', message: 'Use o endereço completo, ex.: https://api.zenith.bktele.com.br' }]); }
  const host = u.hostname.toLowerCase();
  if (isProd()) {
    const priv = host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || isIP(host) === 6
      || (isIP(host) === 4 && /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host));
    if (u.protocol !== 'https:') throw unprocessable('O Zenith precisa estar em https.');
    if (priv) throw unprocessable('O Zenith precisa estar acessível pela internet.');
  } else if (!/^https?:$/.test(u.protocol)) throw unprocessable('Endereço do Zenith inválido.');
  return `${u.origin}${u.pathname.replace(/\/+$/, '').replace(/\/api(\/docs)?$/, '')}`;
}

export async function zenithConfig(db: DbOrTx, tenantId: string, opts: { requireEnabled?: boolean } = {}): Promise<ZenithCfg> {
  const r = await integrationRow(db, tenantId, 'zenith');
  const password = r.secrets.password ? decryptSecret(r.secrets.password) : null;
  if ((opts.requireEnabled ?? true) && !r.enabled) throw unprocessable('A integração com o Zenith está desligada. Ligue em Configurações → Integrações.');
  if (!r.config.baseUrl || !r.config.username || !password) throw unprocessable('Integração com o Zenith incompleta: informe endereço, usuário e senha em Configurações → Integrações.');
  return { tenantId, baseUrl: assertZenithUrl(r.config.baseUrl), username: r.config.username, password };
}

// ------------------------------------------------------------------ chamadas

const tokens = new Map<string, { access: string; exp: number }>();
const key = (c: ZenithCfg) => `${c.tenantId}|${c.baseUrl}|${c.username}|${c.password}`;

/** Validade do JWT pelo campo exp (sem conferir assinatura: só para saber quando renovar). */
function jwtExp(t: string) {
  try { const p = JSON.parse(Buffer.from(t.split('.')[1]!, 'base64url').toString()) as { exp?: number }; return p.exp ? p.exp * 1000 : Date.now() + 240_000; }
  catch { return Date.now() + 240_000; }
}

type ZResponse = { status: number; ok: boolean; text: () => Promise<string> };
/**
 * Pedido de servidor para servidor, com os mesmos cabeçalhos do documento do Zenith. O `fetch` do Node acrescenta sozinho
 * cabeçalhos de navegador (sec-fetch-mode, accept-language), e o Zenith recusa a conta de serviço em login de navegador.
 */
function zfetch(url: string, init: { method: string; headers: Record<string, string>; body?: string }) {
  return new Promise<ZResponse>((resolve, reject) => {
    const down = () => reject(new ZenithError('Não foi possível falar com o Zenith (endereço fora do ar ou inacessível pelo servidor).')), late = () => { req.destroy(); reject(new ZenithError('O Zenith não respondeu a tempo.')); };
    const limit = setTimeout(late, 20_000);
    const req = (url.startsWith('https:') ? httpsRequest : httpRequest)(url, { method: init.method, headers: { 'user-agent': 'RevOps-BKT (servidor)', ...init.headers, ...(init.body !== undefined ? { 'content-length': String(Buffer.byteLength(init.body)) } : {}) } }, (res) => {
      const parts: Buffer[] = [], status = res.statusCode ?? 0;
      res.on('data', (c: Buffer) => parts.push(c)); res.on('error', () => { clearTimeout(limit); down(); });
      res.on('end', () => { clearTimeout(limit); const raw = Buffer.concat(parts).toString('utf8'); resolve({ status, ok: status >= 200 && status < 300, text: async () => raw }); });
    });
    req.on('error', () => { clearTimeout(limit); down(); }); req.end(init.body);
  });
}

/** Por que o login não trouxe o token, em palavras de quem configura. Só os nomes dos campos aparecem, nunca os valores. */
export function authProblem(status: number, body: Record<string, unknown> | null) {
  const detail = typeof body?.detail === 'string' ? ` Resposta do Zenith: ${body.detail.slice(0, 200)}` : '';
  if (status >= 300 && status < 400) return 'O endereço do Zenith redireciona para outro. Use https://api.zenith.bktele.com.br em Configurações → Integrações.';
  if (!body) return `O endereço respondeu uma página, não a API do Zenith (código ${status}). Use https://api.zenith.bktele.com.br em Configurações → Integrações. Se já estiver assim, o time do Zenith precisa conferir o bloqueio por IP do servidor.`;
  const keys = Object.keys(body);
  if (keys.some((k) => /2fa|mfa|otp|totp|two_factor/i.test(k)) || /2fa|dois fatores|two.factor|otp/i.test(detail)) return `O Zenith pediu a verificação em duas etapas para este usuário. A conta de integração precisa estar liberada dela para o IP do servidor.${detail}`;
  if (/interativo|interface web/i.test(detail)) return `O Zenith tratou o pedido como login de navegador. O RevOps chama /api/auth/token/ de servidor para servidor, como no documento: peça ao time do Zenith para conferir no log por que esta conta de serviço caiu nessa regra.${detail}`;
  if (status === 403) return `O Zenith bloqueou o acesso. Confira com o time do Zenith se o IP de saída do servidor está liberado.${detail}`;
  if (status === 400 || status === 401) return `O Zenith recusou o usuário ou a senha de integração.${detail}`;
  return status < 300 ? `O Zenith aceitou o pedido, mas não devolveu o token de acesso (campos recebidos: ${keys.slice(0, 8).join(', ') || 'nenhum'}).${detail}` : `O Zenith recusou a autenticação (código ${status}).${detail}`;
}

async function token(c: ZenithCfg, fresh = false) {
  const k = key(c);
  const hit = tokens.get(k);
  if (!fresh && hit && hit.exp > Date.now() + 30_000) return hit.access;
  const r = await zfetch(`${c.baseUrl}/api/auth/token/`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ username: c.username, password: c.password }) });
  const raw = await r.text().catch(() => '');
  let j: { access?: string; detail?: string } | null = null;
  try { const v: unknown = JSON.parse(raw); if (v && typeof v === 'object') j = v; } catch { /* página, não a API */ }
  if (!r.ok || !j?.access) throw new ZenithError(authProblem(r.status, j as Record<string, unknown> | null));
  tokens.set(k, { access: j.access, exp: jwtExp(j.access) });
  return j.access;
}

/** Mensagem legível a partir do erro de validação do Django REST ({ campo: ["msg"] } ou { detail }). */
export function zenithErrorText(body: unknown, status: number, raw = '') {
  if (typeof body === 'string' && body.trim()) return body.trim().slice(0, 600);
  if (Array.isArray(body) && body.length) return body.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' · ').slice(0, 600);
  if (body && typeof body === 'object') {
    const o = body as Record<string, unknown>;
    if (typeof o.detail === 'string') return o.detail;
    const parts = Object.entries(o).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') : typeof v === 'string' ? v : JSON.stringify(v)}`);
    if (parts.length) return parts.join(' · ').slice(0, 600);
  }
  // resposta fora do JSON (HTML de erro, texto puro): mostra o texto sem marcação
  const text = raw.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? `erro ${status}: ${text.slice(0, 400)}` : `erro ${status} (o Zenith não explicou o motivo)`;
}

async function call<T>(c: ZenithCfg, method: string, path: string, body?: unknown, retried = false): Promise<T> {
  const r = await zfetch(`${c.baseUrl}${path}`, {
    method, headers: { authorization: `Bearer ${await token(c, retried)}`, accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401 && !retried) return call<T>(c, method, path, body, true);
  const raw = await r.text().catch(() => '');
  let j: unknown = null;
  try { j = raw ? JSON.parse(raw) : null; } catch { j = null; }
  if (!r.ok) throw new ZenithError(`Zenith ${method} ${path.split('?')[0]}: ${zenithErrorText(j, r.status, raw)}`, r.status >= 500 ? 502 : 422, r.status);
  return j as T;
}

/** Lista completa: aceita array ou paginação { results, next } (segue até 50 páginas). */
async function list<T>(c: ZenithCfg, path: string): Promise<T[]> {
  const out: T[] = [];
  let next: string | null = path;
  for (let i = 0; next && i < 50; i++) {
    const page: T[] | { results?: T[]; next?: string | null } = await call(c, 'GET', next);
    if (Array.isArray(page)) return [...out, ...page];
    out.push(...(page.results ?? []));
    next = page.next ? page.next.replace(c.baseUrl, '') : null;
  }
  return out;
}

const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '');

export const zenithApi = {
  ping: (c: ZenithCfg) => list<ZEmpresa>(c, '/api/empresas-grupo/'),
  empresas: (c: ZenithCfg) => list<ZEmpresa>(c, '/api/empresas-grupo/'),
  async findCliente(c: ZenithCfg, cnpj: string) {
    const d = digits(cnpj);
    const rows = await list<ZCliente>(c, `/api/clientes/?search=${d}&cnpj=${encodeURIComponent(cnpj)}`);
    return rows.find((x) => digits(x.cnpj) === d) ?? null;
  },
  createCliente: (c: ZenithCfg, b: Record<string, unknown>) => call<ZCliente>(c, 'POST', '/api/clientes/', b),
  updateCliente: (c: ZenithCfg, id: number, b: Record<string, unknown>) => call<ZCliente>(c, 'PATCH', `/api/clientes/${id}/`, b),
  /** Contrato com o mesmo número no Zenith (de qualquer cliente: o número é único lá). */
  async findContrato(c: ZenithCfg, numero: string) {
    const rows = await list<ZContrato & { cliente_nome?: string }>(c, `/api/contratos/?search=${encodeURIComponent(numero)}`);
    const n = numero.replace(/\s/g, '');
    return rows.find((x) => (x.numero_original ?? x.numero ?? '').replace(/\s/g, '') === n) ?? null;
  },
  /** Tipos de SLA aceitos pelo Zenith: choices de tipo_sla na descrição do POST /api/contratos/ (OPTIONS do Django REST). */
  async slaTypes(c: ZenithCfg): Promise<{ value: string; label: string }[]> {
    const meta = await call<{ actions?: { POST?: { tipo_sla?: { choices?: { value: unknown; display_name?: unknown }[] } } } }>(c, 'OPTIONS', '/api/contratos/');
    return (meta?.actions?.POST?.tipo_sla?.choices ?? [])
      .filter((x) => typeof x.value === 'string' && x.value)
      .map((x) => ({ value: String(x.value), label: typeof x.display_name === 'string' && x.display_name.trim() ? x.display_name.trim() : String(x.value) }));
  },
  getContrato: (c: ZenithCfg, id: number) => call<ZContrato>(c, 'GET', `/api/contratos/${id}/`),
  createContrato: (c: ZenithCfg, b: Record<string, unknown>) => call<ZContrato>(c, 'POST', '/api/contratos/', b),
  updateContrato: (c: ZenithCfg, id: number, b: Record<string, unknown>) => call<ZContrato>(c, 'PATCH', `/api/contratos/${id}/`, b),
};
