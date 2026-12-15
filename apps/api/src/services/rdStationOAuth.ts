import { createHash, randomBytes } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { importConnectors } from '../db/schema';
import { decryptSecret, encryptSecret } from './email';

export const RD_CALLBACK_ROUTE = '/admin/import/rdstation/oauth/callback';
const RD_TOKEN_URL = 'https://api.rd.services/oauth2/token';
const stateLifetime = 10 * 60_000;
type ConnectorRow = typeof importConnectors.$inferSelect;
type OAuthResult = { status: 'ok'; id: string } | { status: 'estado' | 'cancelada' | 'falhou' };
const tokensSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.coerce.number().int().positive().max(86_400).default(7200),
});
const pendingSchema = z.object({ digest: z.string(), sessionId: z.string(), expiresAt: z.number() });
const stateId = z.string().uuid();
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export function rdOAuthConfig() {
  const clientId = process.env.RD_STATION_CLIENT_ID?.trim();
  const clientSecret = process.env.RD_STATION_CLIENT_SECRET?.trim();
  const redirectUri = process.env.RD_STATION_REDIRECT_URI?.trim();
  const url = redirectUri && URL.canParse(redirectUri) ? new URL(redirectUri) : null;
  if (!clientId || !clientSecret || !redirectUri || !url || url.username || url.password || url.search || url.hash ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) || url.pathname !== `/api/v1${RD_CALLBACK_ROUTE}`) return null;
  return { clientId, clientSecret, redirectUri };
}
type OAuthConfig = NonNullable<ReturnType<typeof rdOAuthConfig>>;

export class RdOAuthError extends Error {
  constructor(message: string, readonly retryAfterMs?: number) { super(message); }
}

export const isRdOAuth = (row: ConnectorRow) => row.kind === 'rdstation_crm' && row.config.authMode === 'oauth';
export const rdOAuthConnected = (row: ConnectorRow) => !!row.secrets.rdRefreshToken;

function activeConnector(tenantId: string, id: string) {
  return and(eq(importConnectors.id, id), eq(importConnectors.tenantId, tenantId), isNull(importConnectors.archivedAt));
}

export function rdAuthorization(config: OAuthConfig, id: string, sessionId: string) {
  const state = `${id}.${randomBytes(32).toString('base64url')}`;
  const url = new URL('https://accounts.rdstation.com/oauth/authorize');
  url.search = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.redirectUri, response_type: 'code', state }).toString();
  return { url: url.toString(), pending: { digest: digest(state), sessionId, expiresAt: Date.now() + stateLifetime } };
}

export async function startRdOAuth(db: DB, config: OAuthConfig, tenantId: string, id: string, sessionId: string) {
  return db.transaction(async (tx) => {
    const scope = activeConnector(tenantId, id);
    const [row] = await tx.select().from(importConnectors).where(scope).for('update');
    if (!row || !isRdOAuth(row)) return null;
    const { url, pending } = rdAuthorization(config, id, sessionId);
    await tx.update(importConnectors).set({ config: { ...row.config, rdOAuthPending: pending } }).where(scope);
    return url;
  });
}

export async function requestRdTokens(config: OAuthConfig, grant: { code: string } | { refreshToken: string }, request = fetch) {
  const credentials = { client_id: config.clientId, client_secret: config.clientSecret };
  const body = new URLSearchParams('code' in grant
    ? { ...credentials, grant_type: 'authorization_code', code: grant.code, redirect_uri: config.redirectUri }
    : { ...credentials, grant_type: 'refresh_token', refresh_token: grant.refreshToken });
  const response = await request(RD_TOKEN_URL, {
    method: 'POST', body, headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(10_000),
  }).catch(() => { throw new RdOAuthError('O RD Station não respondeu à solicitação de autorização.', 5_000); });
  if (response.status === 429) throw new RdOAuthError('Limite de requisições do OAuth do RD Station.', 30_000);
  if (response.status >= 500) throw new RdOAuthError('O OAuth do RD Station está temporariamente indisponível.', 10_000);
  if (!response.ok) throw new RdOAuthError('O RD Station recusou a autorização. Confira as credenciais do app e reconecte.');
  const result = tokensSchema.safeParse(await response.json().catch(() => null));
  if (!result.success) throw new RdOAuthError('O RD Station devolveu uma resposta de autorização incompleta.');
  return result.data;
}

function tokenFields(row: ConnectorRow, tokens: z.infer<typeof tokensSchema>) {
  return {
    secrets: { ...row.secrets, rdAccessToken: encryptSecret(tokens.access_token), rdRefreshToken: encryptSecret(tokens.refresh_token) },
    config: { ...row.config, rdAccessExpiresAt: Date.now() + tokens.expires_in * 1000 },
    updatedAt: new Date(),
  };
}

export async function finishRdOAuth(db: DB, config: OAuthConfig, tenantId: string, sessionId: string, state: string, code?: string): Promise<OAuthResult> {
  const [id, nonce, extra] = state.split('.');
  if (!stateId.safeParse(id).success || !nonce || !/^[\w-]{43}$/.test(nonce) || extra !== undefined) return { status: 'estado' };
  return db.transaction(async (tx) => {
    const scope = activeConnector(tenantId, id!);
    const [row] = await tx.select().from(importConnectors).where(scope).for('update');
    if (!row || !isRdOAuth(row)) return { status: 'estado' };
    const pending = pendingSchema.safeParse(row.config.rdOAuthPending);
    if (!pending.success || pending.data.digest !== digest(state) || pending.data.sessionId !== sessionId || pending.data.expiresAt <= Date.now()) return { status: 'estado' };
    const consumed = { ...row.config };
    delete consumed.rdOAuthPending;
    await tx.update(importConnectors).set({ config: consumed }).where(scope);
    if (!code) return { status: 'cancelada' };
    const tokens = await requestRdTokens(config, { code }).catch((e: unknown) => {
      if (e instanceof RdOAuthError) return null;
      throw e;
    });
    if (!tokens) return { status: 'falhou' };
    await tx.update(importConnectors).set({
      ...tokenFields({ ...row, config: consumed }, tokens), status: 'nao_testado', lastTestAt: null, lastTestResult: null,
    }).where(scope);
    return { status: 'ok', id: row.id };
  });
}

export async function rdAccessToken(db: DB, tenantId: string, id: string, rejectedToken?: string) {
  const config = rdOAuthConfig();
  if (!config) throw new RdOAuthError('Configure as credenciais do app RD Station no servidor.');
  const scope = activeConnector(tenantId, id);
  const cached = (row: ConnectorRow | undefined) => {
    if (!row || !isRdOAuth(row) || Number(row.config.rdAccessExpiresAt) <= Date.now() + 60_000 || !row.config.rdAccessExpiresAt) return null;
    const token = decryptSecret(row.secrets.rdAccessToken ?? '');
    return token === rejectedToken ? null : token;
  };
  const [current] = await db.select().from(importConnectors).where(scope);
  const token = cached(current);
  if (token) return token;
  // O refresh token é rotativo. Cada consumidor confere novamente a validade com a linha bloqueada.
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(importConnectors).where(scope).for('update');
    if (!row || !isRdOAuth(row)) throw new RdOAuthError('Conector OAuth do RD Station indisponível.');
    const fresh = cached(row);
    if (fresh) return fresh;
    const refreshToken = decryptSecret(row.secrets.rdRefreshToken ?? '');
    if (!refreshToken) throw new RdOAuthError('Autorize a conta do RD Station em Conectores.');
    const tokens = await requestRdTokens(config, { refreshToken });
    await tx.update(importConnectors).set(tokenFields(row, tokens)).where(scope);
    return tokens.access_token;
  });
}
