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
 * SLA e contatos não existem na API do Zenith: ficam no RevOps.
 */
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
export type ZContrato = { id: number; numero_original?: string; numero?: string; cliente: number; alias?: string | null };

const isProd = () => process.env.NODE_ENV === 'production';

/** Em produção: só https e nunca rede interna (o servidor não pode ser usado para sondar a rede). */
export function assertZenithUrl(raw: string): string {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw unprocessable('Endereço do Zenith inválido.', [{ path: 'baseUrl', message: 'Use o endereço completo, ex.: https://zenith.bktele.com.br' }]); }
  const host = u.hostname.toLowerCase();
  if (isProd()) {
    const priv = host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || isIP(host) === 6
      || (isIP(host) === 4 && /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host));
    if (u.protocol !== 'https:') throw unprocessable('O Zenith precisa estar em https.');
    if (priv) throw unprocessable('O Zenith precisa estar acessível pela internet.');
  } else if (!/^https?:$/.test(u.protocol)) throw unprocessable('Endereço do Zenith inválido.');
  return `${u.origin}${u.pathname.replace(/\/+$/, '').replace(/\/api$/, '')}`;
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

async function zfetch(url: string, init: RequestInit) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20_000);
  try { return await fetch(url, { ...init, redirect: 'manual', signal: ctl.signal }); }
  catch (e) { throw new ZenithError((e as Error).name === 'AbortError' ? 'O Zenith não respondeu a tempo.' : 'Não foi possível falar com o Zenith (endereço fora do ar ou inacessível pelo servidor).'); }
  finally { clearTimeout(t); }
}

async function token(c: ZenithCfg, fresh = false) {
  const k = key(c);
  const hit = tokens.get(k);
  if (!fresh && hit && hit.exp > Date.now() + 30_000) return hit.access;
  const r = await zfetch(`${c.baseUrl}/api/auth/token/`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ username: c.username, password: c.password }) });
  const j = (await r.json().catch(() => ({}))) as { access?: string; detail?: string };
  if (!r.ok || !j.access) throw new ZenithError(r.status === 401 || r.status === 400 ? 'O Zenith recusou o usuário ou a senha de integração.' : `O Zenith recusou a autenticação (${j.detail ?? r.status}).`);
  tokens.set(k, { access: j.access, exp: jwtExp(j.access) });
  return j.access;
}

/** Mensagem legível a partir do erro de validação do Django REST ({ campo: ["msg"] } ou { detail }). */
export function zenithErrorText(body: unknown, status: number) {
  if (body && typeof body === 'object') {
    const o = body as Record<string, unknown>;
    if (typeof o.detail === 'string') return o.detail;
    const parts = Object.entries(o).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') : typeof v === 'string' ? v : JSON.stringify(v)}`);
    if (parts.length) return parts.join(' · ').slice(0, 600);
  }
  return `erro ${status}`;
}

async function call<T>(c: ZenithCfg, method: string, path: string, body?: unknown, retried = false): Promise<T> {
  const r = await zfetch(`${c.baseUrl}${path}`, {
    method, headers: { authorization: `Bearer ${await token(c, retried)}`, accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401 && !retried) return call<T>(c, method, path, body, true);
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new ZenithError(`Zenith ${method} ${path.split('?')[0]}: ${zenithErrorText(j, r.status)}`, r.status >= 500 ? 502 : 422, r.status);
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
  async findContrato(c: ZenithCfg, numero: string, clienteId: number) {
    const rows = await list<ZContrato>(c, `/api/contratos/?search=${encodeURIComponent(numero)}&cliente=${clienteId}`);
    const n = numero.replace(/\s/g, '');
    return rows.find((x) => (x.numero_original ?? x.numero ?? '').replace(/\s/g, '') === n && x.cliente === clienteId) ?? null;
  },
  getContrato: (c: ZenithCfg, id: number) => call<ZContrato>(c, 'GET', `/api/contratos/${id}/`),
  createContrato: (c: ZenithCfg, b: Record<string, unknown>) => call<ZContrato>(c, 'POST', '/api/contratos/', b),
  updateContrato: (c: ZenithCfg, id: number, b: Record<string, unknown>) => call<ZContrato>(c, 'PATCH', `/api/contratos/${id}/`, b),
};
