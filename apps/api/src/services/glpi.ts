/**
 * GLPI 11 — API de alto nível (/api.php) com OAuth 2.0 (concessão por senha de um usuário de integração).
 *
 * Rotas conferidas no código-fonte do GLPI 11.0 (src/Glpi/Api/HL/Controller):
 *   POST /api.php/token                                      → access_token (escopo "api")
 *   GET  /api.php/Administration/Entity | /Group              → entidades e grupos (filtro RSQL em `filter`)
 *   GET  /api.php/Dropdowns/ITILCategory                      → categorias
 *   POST /api.php/Assistance/Ticket                           → { id, href } (201)
 *   GET  /api.php/Assistance/Ticket/{id}                      → chamado (status = { id, name })
 *   GET  /api.php/Assistance/Ticket/{id}/Timeline             → [{ type, item }] (Followup, Task, Solution, Document, Validation)
 *   POST /api.php/Assistance/Ticket/{id}/Timeline/Followup    → acompanhamento
 *   POST /api.php/Assistance/Ticket/{id}/TeamMember           → { type: 'Group', id, role: 'assigned' }
 * Entidade do chamado: cabeçalho GLPI-Entity (o campo `entity` do Ticket é somente leitura na API). Toda chamada sobre
 * um chamado (ler, linha do tempo, responder) também leva GLPI-Entity: sem ele vale a entidade padrão do usuário de
 * integração, e o GLPI responde 404 para chamados de outras entidades (visto na validação real de 23/10).
 * Versão pedida pelo cabeçalho GLPI-API-Version: 2 (o GLPI usa a 2.x mais nova que tiver).
 * Webhook nativo: cabeçalhos X-GLPI-signature = HMAC-SHA256(corpo + X-GLPI-timestamp, segredo) e X-GLPI-timestamp;
 * na validação do endereço o GLPI faz GET ?crc_token=… e espera HMAC-SHA256(crc_token, segredo) no corpo.
 *
 * Validação real pendente: exige uma instância GLPI 11 alcançável pela internet, um cliente OAuth e um usuário de integração.
 */
import { enqueueAutomation } from './automationQueue';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { and, eq, isNull, like as sqlLike, lt, notInArray, or, sql } from 'drizzle-orm';
import { glpiBody, glpiReplyHeader, glpiStatusLabel, glpiTicketHeader, parseTimeline } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { decryptSecret } from './email';
import { integrationRow, logEvent } from './integrations';
import { unprocessable } from '../http/errors';

export type GlpiCfg = { tenantId: string; baseUrl: string; clientId: string; clientSecret: string; username: string; password: string; webhookSecret: string | null;
  /** entidade da própria empresa no GLPI: chamado sem entidade de cliente é aberto nela (padrão 0 = entidade raiz) */
  internalEntityId?: number;
  /** App-Token da API REST v1 (só para anexos, quando o GLPI exige) */
  appToken?: string | null };
export class GlpiError extends Error {
  /** glpiStatus: o código que o GLPI devolveu (403, 404...), quando houve resposta */
  constructor(message: string, public readonly status = 502, public readonly glpiStatus: number | null = null) { super(message); }
}

const isProd = () => process.env.NODE_ENV === 'production';

/** Endereço do GLPI: em produção, só https e nunca rede interna/local (o servidor não pode ser usado para sondar a rede). */
export function assertGlpiUrl(raw: string): string {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw unprocessable('Endereço do GLPI inválido.', [{ path: 'baseUrl', message: 'Use o endereço completo, ex.: https://glpi.suaempresa.com.br' }]); }
  const host = u.hostname.toLowerCase();
  if (isProd()) {
    const privateHost = host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')
      || (isIP(host) === 4 && /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host))
      || (isIP(host) === 6);
    if (u.protocol !== 'https:') throw unprocessable('O GLPI precisa estar em https.', [{ path: 'baseUrl', message: 'Endereço sem https' }]);
    if (privateHost) throw unprocessable('O GLPI precisa estar acessível pela internet.', [{ path: 'baseUrl', message: 'Endereço interno não é alcançável pelo servidor' }]);
  } else if (!/^https?:$/.test(u.protocol)) throw unprocessable('Endereço do GLPI inválido.');
  return `${u.origin}${u.pathname.replace(/\/+$/, '').replace(/\/api\.php.*$/, '')}`;
}

export async function glpiConfig(db: DbOrTx, tenantId: string, opts: { requireEnabled?: boolean } = {}): Promise<GlpiCfg> {
  const r = await integrationRow(db, tenantId, 'glpi');
  const sec = (k: string) => (r.secrets[k] ? decryptSecret(r.secrets[k]!) : null);
  const clientSecret = sec('clientSecret');
  const password = sec('password');
  if ((opts.requireEnabled ?? true) && !r.enabled) throw unprocessable('A integração com o GLPI está desligada. Ligue em Configurações → Integrações.');
  if (!r.config.baseUrl || !r.config.clientId || !clientSecret || !r.config.username || !password) throw unprocessable('Integração com o GLPI incompleta: informe endereço, cliente OAuth, usuário e senha em Configurações → Integrações.');
  const ie = Number(r.config.internalEntityId ?? '0');
  return { tenantId, baseUrl: assertGlpiUrl(r.config.baseUrl), clientId: r.config.clientId, clientSecret, username: r.config.username, password, webhookSecret: sec('webhookSecret'), internalEntityId: Number.isInteger(ie) && ie >= 0 ? ie : 0, appToken: sec('appToken') };
}

// ------------------------------------------------------------------ chamadas

const tokens = new Map<string, { token: string; exp: number }>();
const cacheKey = (c: GlpiCfg) => createHash('sha256').update(`${c.tenantId}|${c.baseUrl}|${c.clientId}|${c.username}|${c.password}|${c.clientSecret}`).digest('hex');

async function hfetch(url: string, init: RequestInit) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20_000);
  try { return await fetch(url, { ...init, redirect: 'manual', signal: ctl.signal }); }
  catch (e) { throw new GlpiError((e as Error).name === 'AbortError' ? 'O GLPI não respondeu a tempo.' : 'Não foi possível falar com o GLPI (endereço fora do ar ou inacessível).'); }
  finally { clearTimeout(t); }
}

async function accessToken(c: GlpiCfg, fresh = false): Promise<string> {
  const k = cacheKey(c);
  const hit = tokens.get(k);
  if (!fresh && hit && hit.exp > Date.now() + 30_000) return hit.token;
  const r = await hfetch(`${c.baseUrl}/api.php/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'password', client_id: c.clientId, client_secret: c.clientSecret, username: c.username, password: c.password, scope: 'api' }),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!r.ok || !j.access_token) {
    throw new GlpiError(j.error === 'invalid_client' ? 'O GLPI recusou o cliente OAuth (ID ou segredo).' : j.error === 'invalid_grant' ? 'O GLPI recusou o usuário ou a senha de integração.' : `O GLPI recusou a autenticação (${j.error ?? r.status}).`, 502);
  }
  tokens.set(k, { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 });
  return j.access_token;
}

export async function glpiCall<T>(c: GlpiCfg, method: 'GET' | 'POST' | 'PATCH', path: string, opts: { body?: unknown; query?: Record<string, string | number | undefined>; entityId?: number; recursive?: boolean } = {}): Promise<T> {
  const q = opts.query ? `?${new URLSearchParams(Object.entries(opts.query).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString()}` : '';
  const go = async (fresh: boolean) => hfetch(`${c.baseUrl}/api.php${path}${q}`, {
    method,
    headers: { authorization: `Bearer ${await accessToken(c, fresh)}`, accept: 'application/json', 'GLPI-API-Version': '2', ...(opts.entityId !== undefined ? { 'GLPI-Entity': String(opts.entityId) } : {}), ...(opts.recursive ? { 'GLPI-Entity-Recursive': 'true' } : {}), ...(opts.body ? { 'content-type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let r = await go(false);
  if (r.status === 401) r = await go(true);
  const text = await r.text();
  let j: unknown = null;
  try { j = text ? JSON.parse(text) : null; } catch { /* não-JSON */ }
  if (!r.ok) {
    const b = (j ?? {}) as { title?: string; detail?: unknown };
    const detail = typeof b.detail === 'string' ? b.detail : b.title ?? text.slice(0, 200);
    if (r.status === 403) throw new GlpiError(`O usuário de integração não tem permissão no GLPI para isso (${detail}).`, 502, 403);
    if (r.status === 404) throw new GlpiError('Não encontrado no GLPI.', 404, 404);
    throw new GlpiError(`O GLPI respondeu ${r.status}: ${detail}`, 502, r.status);
  }
  return j as T;
}

type Named = { id: number; name: string; completename?: string | null };
const like = (q?: string) => (q && q.trim() ? `name=ilike="*${q.trim().replace(/["\\]/g, '')}*"` : undefined);

export const glpiEntities = (c: GlpiCfg, q?: string) => glpiCall<Named[]>(c, 'GET', '/Administration/Entity', { query: { limit: 50, filter: like(q), sort: 'name' } });
export const glpiCategories = (c: GlpiCfg, q?: string) => glpiCall<Named[]>(c, 'GET', '/Dropdowns/ITILCategory', { query: { limit: 100, filter: like(q), sort: 'name' } });
export const glpiGroups = (c: GlpiCfg, q?: string) => glpiCall<Named[]>(c, 'GET', '/Administration/Group', { query: { limit: 100, filter: like(q), sort: 'name' } });

/** Usuários do GLPI (busca pelo login ou pelo nome), para ligar cada pessoa do RevOps ao seu usuário no GLPI. */
type GlpiUserRow = { id: number; username?: string; name?: string; realname?: string | null; firstname?: string | null };
const userLabel = (u: GlpiUserRow) => { const login = u.username ?? u.name ?? String(u.id), full = [u.firstname, u.realname].filter(Boolean).join(' ').trim(); return { id: Number(u.id), name: full ? `${full} (${login})` : login }; };
/**
 * Usuários do GLPI para ligar ao cadastro. O GLPI só lista quem tem autorização na entidade ativa da sessão: busca na raiz
 * com as filhas e, sem resultado, em cada entidade visível. Número = busca direta pelo id. Recusa de permissão vira mensagem clara.
 */
export async function glpiUsers(c: GlpiCfg, q?: string, rootEntityId = 0) {
  const term = q?.trim().replace(/["\\]/g, '') ?? '';
  if (/^\d+$/.test(term)) {
    try { const u = await glpiCall<GlpiUserRow>(c, 'GET', `/Administration/User/${term}`, { entityId: rootEntityId, recursive: true }); return u?.id ? [userLabel(u)] : []; }
    catch (e) { if (e instanceof GlpiError && e.glpiStatus === 404) return []; throw permissionHint(e); }
  }
  const query = { limit: 50, sort: 'username', filter: term ? `username=ilike="*${term}*",realname=ilike="*${term}*",firstname=ilike="*${term}*"` : undefined };
  const found = new Map<number, { id: number; name: string }>();
  let refused: unknown = null;
  const take = async (scope: { entityId: number; recursive?: boolean }) => {
    try { for (const u of (await glpiCall<GlpiUserRow[]>(c, 'GET', '/Administration/User', { query, ...scope })) ?? []) if (u?.id != null) found.set(Number(u.id), userLabel(u)); }
    catch (e) { refused ??= e; }
  };
  await take({ entityId: rootEntityId, recursive: true });
  if (!found.size) {
    let entities: { id: number }[] = [];
    try { entities = ((await glpiCall<{ id: number }[]>(c, 'GET', '/Administration/Entity', { query: { limit: 200 }, entityId: rootEntityId, recursive: true })) ?? []).filter((e) => Number(e.id) !== rootEntityId).slice(0, 30); } catch { /* fica só a raiz */ }
    for (const e of entities) { await take({ entityId: Number(e.id) }); if (found.size >= 50) break; }
  }
  if (!found.size && refused) throw permissionHint(refused);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')).slice(0, 50);
}
function permissionHint(e: unknown) {
  if (e instanceof GlpiError && e.glpiStatus === 403) return new GlpiError('O usuário da integração não pode listar usuários no GLPI. No perfil dele, libere Administração › Usuários: Ler (nas entidades e subentidades). Enquanto isso, busque pelo número (id) do usuário no GLPI ou por alguém que já aparece nos chamados.', 502, 403);
  return e;
}

export async function glpiCreateTicket(c: GlpiCfg, t: { title: string; content: string; author: string; type: number; urgency: number; entityId: number; categoryId?: number | null; groupId?: number | null }) {
  const r = await glpiCall<{ id: number }>(c, 'POST', '/Assistance/Ticket', {
    // no GLPI 11 a entidade do chamado é somente leitura no corpo: vale a entidade ativa da sessão, escolhida pelo cabeçalho GLPI-Entity (Router::handleAuth)
    body: { name: t.title, content: glpiBody(glpiTicketHeader(t.author), t.content), type: t.type, urgency: t.urgency, impact: t.urgency, ...(t.categoryId ? { category: t.categoryId } : {}) },
    entityId: t.entityId,
  });
  if (!r?.id) throw new GlpiError('O GLPI não devolveu o número do chamado.');
  let groupWarning: string | null = null;
  if (t.groupId) {
    try { await glpiCall(c, 'POST', `/Assistance/Ticket/${r.id}/TeamMember`, { body: { type: 'Group', id: t.groupId, role: 'assigned' }, entityId: t.entityId }); }
    catch (e) { groupWarning = (e as Error).message; }
  }
  return { id: r.id, groupWarning };
}

/** Acompanhamento: público (o solicitante vê) ou privado (só a equipe do GLPI vê), como o "olho" do próprio GLPI. */
export const glpiFollowup = (c: GlpiCfg, ticketId: number, entityId: number, author: string, text: string, isPrivate = false) =>
  glpiCall<{ id: number }>(c, 'POST', `/Assistance/Ticket/${ticketId}/Timeline/Followup`, { body: { content: glpiBody(glpiReplyHeader(author), text), is_private: isPrivate }, entityId });

/**
 * Responde uma validação (aprovação) do GLPI: PATCH /Assistance/Ticket/{id}/Timeline/Validation/{vid} com status 3 (aceita)
 * ou 4 (recusada) e approval_comment, e depois RELÊ a validação para confirmar.
 * Motivo (CommonITILValidation::prepareInputForUpdate no GLPI 11): se o usuário de integração pode criar validações mas não é
 * o aprovador indicado, o GLPI descarta a situação em silêncio e ainda responde 200. Sem a releitura, a ferramenta diria
 * "aprovado" sem o GLPI ter registrado (visto na validação real de 23/10).
 */
export async function glpiAnswerValidation(c: GlpiCfg, ticketId: number, entityId: number, validationId: number, approve: boolean, comment: string) {
  const path = `/Assistance/Ticket/${ticketId}/Timeline/Validation/${validationId}`;
  const notTarget = 'O GLPI não registrou a resposta: esta aprovação não foi pedida ao usuário de integração (nem a um grupo do qual ele faça parte). Peça a aprovação a ele no GLPI ou responda direto no GLPI.';
  try {
    await glpiCall(c, 'PATCH', path, { body: { status: approve ? 3 : 4, approval_comment: comment }, entityId });
  } catch (e) {
    if (e instanceof GlpiError && /permissão/.test(e.message)) throw new GlpiError(notTarget, 502);
    throw e;
  }
  const v = await glpiCall<{ status?: number | { id?: number } }>(c, 'GET', path, { entityId });
  const st = typeof v?.status === 'object' ? v.status?.id : v?.status;
  if (st !== (approve ? 3 : 4)) throw new GlpiError(notTarget, 502);
}

// ------------------------------------------------------------------ assinatura do webhook

const hmac = (data: string, secret: string) => createHmac('sha256', secret).update(data).digest('hex');
export const crcAnswer = (crcToken: string, secret: string) => hmac(crcToken, secret);
/** Confere X-GLPI-signature (HMAC-SHA256 de corpo + timestamp) e recusa entregas com mais de 15 minutos. */
export function validWebhookSignature(rawBody: string, timestamp: string | undefined, signature: string | undefined, secret: string, now = Date.now()) {
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > 15 * 60) return false;
  const exp = Buffer.from(hmac(rawBody + timestamp, secret));
  const got = Buffer.from(signature.trim().toLowerCase());
  return exp.length === got.length && timingSafeEqual(exp, got);
}

// ------------------------------------------------------------------ sincronização

type TicketRow = typeof s.glpiTickets.$inferSelect;
type GlpiTicket = { id: number; status?: { id: number; name?: string } | number; date_mod?: string; date_solve?: string | null; date_close?: string | null };

/**
 * Datas do GLPI vêm como "AAAA-MM-DD HH:MM:SS" no fuso do próprio GLPI (sem indicação de fuso).
 * Lemos no fuso da empresa, que é o mesmo do GLPI dela; datas com fuso explícito (RFC 3339) são respeitadas.
 */
export function glpiDate(v: string | null | undefined, tz = 'America/Sao_Paulo'): Date | null {
  if (!v) return null;
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(v) && /T/.test(v)) { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; }
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const asUtc = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0));
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(asUtc)).map((p) => [p.type, p.value]));
  const shown = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
  return new Date(asUtc - (shown - asUtc));
}

/**
 * Lê o chamado e a linha do tempo no GLPI e grava o que for novo (sem duplicar, append-only).
 * Solução ou fechamento geram uma tarefa para o dono da oportunidade dar o retorno ao cliente.
 */
export async function syncTicket(db: DbOrTx, c: GlpiCfg, row: TicketRow): Promise<{ added: number; status: number | null }> {
  try {
    const [tn] = await db.select({ tz: s.tenants.timezone }).from(s.tenants).where(eq(s.tenants.id, row.tenantId)).limit(1);
    const tz = tn?.tz ?? 'America/Sao_Paulo';
    const t = await glpiCall<GlpiTicket>(c, 'GET', `/Assistance/Ticket/${row.glpiId}`, { entityId: row.entityId });
    const timeline = parseTimeline(await glpiCall<unknown>(c, 'GET', `/Assistance/Ticket/${row.glpiId}/Timeline`, { entityId: row.entityId }));
    const status = typeof t.status === 'object' ? t.status?.id ?? null : typeof t.status === 'number' ? t.status : null;
    const statusName = typeof t.status === 'object' && t.status?.name ? t.status.name : glpiStatusLabel(status);
    const entries = timeline.map((e) => ({
      tenantId: row.tenantId, ticketId: row.id, kind: e.kind, externalId: e.externalId, direction: 'entrada', author: e.author, text: e.text, isPrivate: e.isPrivate,
      occurredAt: glpiDate(e.occurredAt, tz) ?? new Date(), validationId: e.validationId ?? null, validationStatus: e.validationStatus ?? null,
    }));
    if (status && status !== row.status) {
      entries.push({ tenantId: row.tenantId, ticketId: row.id, kind: 'Status', externalId: `Status:${status}:${t.date_mod ?? Date.now()}`, direction: 'entrada', author: null, text: statusName, isPrivate: false, occurredAt: glpiDate(t.date_mod, tz) ?? new Date(), validationId: null, validationStatus: null });
    }
    const added = entries.length ? await db.insert(s.glpiTicketEvents).values(entries).onConflictDoNothing().returning({ id: s.glpiTicketEvents.id, kind: s.glpiTicketEvents.kind, direction: s.glpiTicketEvents.direction }) : [];
    // o que nós mesmos enviamos (acompanhamento do CRM) volta pelo GLPI com o mesmo id: não conta como novo
    const fresh = added.filter((a) => a.direction === 'entrada').length;
    await db.update(s.glpiTickets).set({
      status, statusName, solvedAt: glpiDate(t.date_solve, tz), closedAt: glpiDate(t.date_close, tz), glpiUpdatedAt: t.date_mod ?? null,
      lastSyncAt: new Date(), syncError: null, unseen: sql`${s.glpiTickets.unseen} + ${fresh}`, updatedAt: new Date(),
    }).where(eq(s.glpiTickets.id, row.id));
    // retorno do chamado (acompanhamento, solução ou mudança de situação vindos do GLPI) → automações da jornada
    if (fresh > 0 && row.opportunityId) {
      const first = added.find((a) => a.direction === 'entrada')!;
      await enqueueAutomation(db, row.tenantId, row.opportunityId, { type: 'chamado_retorno', origem: 'glpi', detail: `Chamado GLPI #${row.glpiId}: ${statusName ?? 'novo retorno'}` }, `glpi:${first.id}`);
    }
    const solvedNow = status && (status === 5 || status === 6) && (row.status ?? 0) < 5;
    if (solvedNow) await taskForOwner(db, row, status!);
    return { added: fresh, status };
  } catch (e) {
    await db.update(s.glpiTickets).set({ lastSyncAt: new Date(), syncError: (e as Error).message.slice(0, 300) }).where(eq(s.glpiTickets.id, row.id));
    throw e;
  }
}

/** SLA da tarefa aberta junto com o chamado pela negociação. */
export const GLPI_SLA_HOURS = 48;
export const glpiSlaTaskTitle = (glpiId: number, title: string) => `Acompanhar chamado GLPI #${glpiId}: ${title}`.slice(0, 200);

async function taskForOwner(db: DbOrTx, row: TicketRow, status: number) {
  // chamado solucionado: a tarefa de SLA (48h) aberta junto com ele está cumprida (o número do chamado é único na empresa)
  await db.update(s.activities).set({ status: 'concluida', completedAt: new Date(), updatedAt: new Date() }).where(and(
    eq(s.activities.tenantId, row.tenantId), sqlLike(s.activities.title, `Acompanhar chamado GLPI #${row.glpiId}:%`),
    notInArray(s.activities.status, ['concluida', 'cancelada']),
  ));
  const word = status === 6 ? 'fechado' : 'solucionado';
  if (row.opportunityId) {
    const [o] = await db.select({ ownerId: s.opportunities.ownerId, code: s.opportunities.code, contactId: s.opportunities.contactId }).from(s.opportunities).where(eq(s.opportunities.id, row.opportunityId)).limit(1);
    if (!o) return;
    await db.insert(s.activities).values({
      tenantId: row.tenantId, type: 'tarefa', title: `Dar retorno ao cliente: chamado GLPI #${row.glpiId} ${word}`,
      notes: `“${row.title}”. Veja a solução na aba Chamados GLPI da OP-${o.code}.`, priority: 'media', ownerId: o.ownerId, dueAt: new Date(),
      opportunityId: row.opportunityId, contactId: o.contactId, createdBy: row.openedBy,
    });
    return;
  }
  // chamado de conta, de orçamento (pagamento) ou interno: quem abriu confere a solução
  await db.insert(s.activities).values({
    tenantId: row.tenantId, type: 'tarefa', title: `${row.contactId ? 'Dar retorno ao cliente' : 'Conferir a solução'}: chamado GLPI #${row.glpiId} ${word}`.slice(0, 200),
    notes: `“${row.title}”. ${row.origin === 'orcamento' ? 'Chamado de pagamento aberto pelo Orçamento.' : row.contactId ? 'Veja a solução na aba Atendimento/OS da conta.' : 'Chamado interno.'}`, priority: 'media', ownerId: row.openedBy, dueAt: new Date(),
    contactId: row.contactId, createdBy: row.openedBy,
  });
}

/** Rotina: relê os chamados ainda abertos (rede de segurança caso algum webhook se perca). */
export async function syncOpenTickets(db: DbOrTx, tenantId: string, max = 40) {
  const r = await integrationRow(db, tenantId, 'glpi');
  if (!r.enabled) return { skipped: 'desligado' };
  let cfg: GlpiCfg;
  try { cfg = await glpiConfig(db, tenantId); } catch (e) { return { skipped: (e as Error).message }; }
  const rows = await db.select().from(s.glpiTickets).where(and(eq(s.glpiTickets.tenantId, tenantId), or(isNull(s.glpiTickets.status), lt(s.glpiTickets.status, 6)))).orderBy(s.glpiTickets.lastSyncAt).limit(max);
  let ok = 0, failed = 0;
  for (const row of rows) {
    try { await syncTicket(db, cfg, row); ok++; } catch { failed++; }
  }
  if (failed) await logEvent(db, tenantId, 'glpi', 'erro', `Releitura dos chamados: ${failed} com erro, ${ok} atualizados.`);
  return { ok, failed };
}


// ------------------------------------------------------------------ API REST v1 (anexos e catálogo de serviços)
/**
 * A API de alto nível (v2) do GLPI 11 não tem envio de arquivo nem os formulários do catálogo de serviços. Os dois saem pela
 * API REST v1 (/apirest.php), que trata qualquer tipo de item do GLPI (inclusive Glpi\Form\Form, \Section, \Question):
 *   GET  /initSession (Authorization: Basic usuário:senha; App-Token quando configurado) → session_token
 *   POST /changeActiveEntities · POST /Document (multipart) · GET /{itemtype}?range=a-b · GET /killSession
 * Exige, no GLPI: Configuração → Geral → API → "Habilitar API REST" e "Habilitar login com credenciais".
 */
export class GlpiV1Error extends Error {}
export async function withV1Session<T>(c: GlpiCfg, fn: (call: (method: 'GET' | 'POST', path: string, init?: { body?: BodyInit; json?: unknown; timeoutMs?: number }) => Promise<Response>) => Promise<T>): Promise<T> {
  const base = `${c.baseUrl}/apirest.php`;
  const auth = { ...(c.appToken ? { 'App-Token': c.appToken } : {}) };
  const init = await hfetch(`${base}/initSession`, { method: 'GET', headers: { ...auth, authorization: `Basic ${Buffer.from(`${c.username}:${c.password}`).toString('base64')}`, accept: 'application/json' } });
  const ij = (await init.json().catch(() => ({}))) as { session_token?: string } | string[];
  const session = !Array.isArray(ij) ? ij.session_token : undefined;
  if (!init.ok || !session) {
    const why = Array.isArray(ij) ? ij.join(' ') : `HTTP ${init.status}`;
    throw new GlpiV1Error(`O GLPI não abriu a sessão da API REST (${why}). Ligue "Habilitar API REST" e "Habilitar login com credenciais" no GLPI${c.appToken ? '' : ' ou informe o App-Token na integração'}.`);
  }
  const h = { ...auth, 'Session-Token': session, accept: 'application/json' };
  const call = async (method: 'GET' | 'POST', path: string, o: { body?: BodyInit; json?: unknown; timeoutMs?: number } = {}) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), o.timeoutMs ?? 20_000);
    try {
      return await fetch(`${base}${path}`, { method, redirect: 'manual', signal: ctl.signal, headers: { ...h, ...(o.json !== undefined ? { 'content-type': 'application/json' } : {}) }, body: o.json !== undefined ? JSON.stringify(o.json) : o.body });
    } catch (e) { throw new GlpiV1Error((e as Error).name === 'AbortError' ? 'O GLPI não respondeu a tempo.' : 'Não foi possível falar com o GLPI.'); }
    finally { clearTimeout(t); }
  };
  try { return await fn(call); }
  finally { await hfetch(`${base}/killSession`, { method: 'GET', headers: h }).catch(() => null); }
}

/** Um arquivo para o GLPI: em memória (documento do orçamento) ou num arquivo local (envio em partes pela tela). */
export type GlpiUploadFile = { name: string; mime: string; data?: Buffer; path?: string; size: number };

/**
 * Anexos do chamado (POST /Document multipart, ligado ao chamado por itemtype/items_id, na entidade do chamado).
 * Arquivo grande vai do disco direto para o GLPI (sem carregar tudo na memória); o limite final é o do servidor do GLPI.
 */
export async function glpiUploadDocuments(c: GlpiCfg, ticketId: number, entityId: number, files: GlpiUploadFile[]) {
  const out: { name: string; id: number | null; error: string | null }[] = [];
  if (!files.length) return out;
  try {
    await withV1Session(c, async (call) => {
      await call('POST', '/changeActiveEntities', { json: { entities_id: entityId, is_recursive: true } }).catch(() => null);
      for (const f of files) {
        try {
          const { openAsBlob } = await import('node:fs');
          const blob = f.path ? await openAsBlob(f.path, { type: f.mime || 'application/octet-stream' }) : new Blob([new Uint8Array(f.data!)], { type: f.mime || 'application/octet-stream' });
          const fd = new FormData();
          fd.append('uploadManifest', JSON.stringify({ input: { name: f.name, _filename: [f.name], itemtype: 'Ticket', items_id: ticketId, entities_id: entityId } }));
          fd.append('filename[0]', blob, f.name);
          // ~1 minuto por 20 MB, no mínimo 2 minutos
          const r = await call('POST', '/Document', { body: fd, timeoutMs: Math.max(120_000, Math.ceil(f.size / (20 * 1024 * 1024)) * 60_000) });
          const j = (await r.json().catch(() => null)) as { id?: number } | string[] | null;
          if (r.ok && j && !Array.isArray(j) && j.id) out.push({ name: f.name, id: j.id, error: null });
          else out.push({ name: f.name, id: null, error: r.status === 413 ? 'O servidor do GLPI recusou pelo tamanho (aumente upload_max_filesize/post_max_size do PHP e o tamanho máximo de documento no GLPI).' : `O GLPI recusou o arquivo (${Array.isArray(j) ? j.join(' ') : `HTTP ${r.status}`}).` });
        } catch (e) { out.push({ name: f.name, id: null, error: (e as Error).message }); }
      }
    });
  } catch (e) {
    return files.map((f) => ({ name: f.name, id: null, error: (e as Error).message }));
  }
  return out;
}

// ------------------------------------------------------------------ catálogo de serviços (formulários do GLPI 11)
type V1Row = Record<string, unknown>;
/** Lê todos os itens de um tipo pela API v1 (paginado pelo cabeçalho Content-Range). */
async function v1All(call: Parameters<Parameters<typeof withV1Session>[1]>[0], itemtype: string, max = 5000) {
  const out: V1Row[] = [];
  for (let start = 0; start < max; start += 500) {
    const r = await call('GET', `/${encodeURIComponent(itemtype)}?range=${start}-${start + 499}`);
    if (r.status === 404 || r.status === 400) {
      const j = await r.json().catch(() => null) as string[] | null;
      throw new GlpiV1Error(Array.isArray(j) ? j.join(' ') : `HTTP ${r.status}`);
    }
    if (!r.ok && r.status !== 206) throw new GlpiV1Error(`HTTP ${r.status}`);
    const rows = (await r.json().catch(() => [])) as V1Row[];
    if (!Array.isArray(rows)) break;
    out.push(...rows);
    const total = Number((r.headers.get('content-range') ?? '').split('/')[1]);
    if (rows.length < 500 || (Number.isFinite(total) && out.length >= total)) break;
  }
  return out;
}
export const CATALOG_ITEMTYPES = { categorias: 'Glpi\\Form\\Category', formularios: 'Glpi\\Form\\Form', secoes: 'Glpi\\Form\\Section', perguntas: 'Glpi\\Form\\Question', destinos: 'Glpi\\Form\\Destination\\FormDestination' } as const;

/**
 * Coleta o catálogo de serviços: categorias, formulários (ativos ou não), seções, perguntas e destinos (o chamado que cada
 * formulário gera). Cada tipo é lido à parte: se um falhar (perfil sem direito, versão diferente), os outros continuam e o
 * erro volta junto, para o diagnóstico.
 */
export async function glpiReadCatalog(c: GlpiCfg) {
  return withV1Session(c, async (call) => {
    const data: Record<keyof typeof CATALOG_ITEMTYPES, V1Row[]> = { categorias: [], formularios: [], secoes: [], perguntas: [], destinos: [] };
    const errors: { kind: string; itemtype: string; message: string }[] = [];
    await call('POST', '/changeActiveEntities', { json: { entities_id: c.internalEntityId ?? 0, is_recursive: true } }).catch(() => null);
    for (const [k, it] of Object.entries(CATALOG_ITEMTYPES) as [keyof typeof CATALOG_ITEMTYPES, string][]) {
      try { data[k] = await v1All(call, it); } catch (e) { errors.push({ kind: k, itemtype: it, message: (e as Error).message }); }
    }
    return { data, errors };
  });
}
