import { and, eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';
import { importConnectors } from '../src/db/schema';
import { decryptSecret } from '../src/services/email';
import { RdStationV2Connector, setRdFetchForTests } from '../src/services/importConnectors';
import { RD_CALLBACK_ROUTE } from '../src/services/rdStationOAuth';
import { login, makeApp } from './helpers';

afterEach(() => {
  setRdFetchForTests(null);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('autoriza apenas na sessão que iniciou o fluxo, consome o estado e renova o token rotativo uma vez', async () => {
  const redirectUri = `https://revops.example.test/api/v1${RD_CALLBACK_ROUTE}`;
  vi.stubEnv('RD_STATION_CLIENT_ID', 'test-client');
  vi.stubEnv('RD_STATION_CLIENT_SECRET', 'test-secret');
  vi.stubEnv('RD_STATION_REDIRECT_URI', redirectUri);
  const exchanges: Record<string, string>[] = [];
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    expect(input).toBe('https://api.rd.services/oauth2/token');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    const form = Object.fromEntries(init.body as URLSearchParams);
    exchanges.push(form);
    return Response.json({ access_token: `access-${exchanges.length}`, refresh_token: `refresh-${exchanges.length}`, expires_in: 7200 });
  });
  const readTokens: string[] = [];
  setRdFetchForTests(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin + url.pathname).toBe('https://api.rd.services/crm/v2/users');
    expect(url.searchParams.get('token')).toBeNull();
    readTokens.push(new Headers(init?.headers).get('authorization')!);
    return Response.json({ data: [{ id: 'b'.repeat(24), name: 'Usuário de teste' }], links: {} });
  });
  const ctx = await makeApp();
  try {
    const manager = await login(ctx.app, 'carlos@yepnet.test');
    const email = 'diretoria-rd-oauth@yepnet.test';
    const user = await manager.post('/admin/users', { name: 'Diretoria OAuth', email, profile: 'diretoria', teamIds: [] });
    expect(user.statusCode, user.body).toBe(201);
    const { temporaryPassword } = user.json<{ temporaryPassword: string }>();
    const admin = await login(ctx.app, email, temporaryPassword);
    const otherSession = await login(ctx.app, email, temporaryPassword);
    const restricted = await manager.post('/admin/import/connectors', { kind: 'rdstation_crm', name: 'RD OAuth teste', authMode: 'oauth' });
    expect(restricted.statusCode).toBe(403);
    const create = await admin.post('/admin/import/connectors', { kind: 'rdstation_crm', name: 'RD OAuth teste', authMode: 'oauth' });
    expect(create.statusCode, create.body).toBe(201);
    const { id } = create.json<{ id: string }>();
    const start = await admin.post(`/admin/import/connectors/${id}/rdstation/oauth/start`);
    expect(start.statusCode, start.body).toBe(200);
    const url = new URL(start.json<{ url: string }>().url);
    expect(url.origin + url.pathname).toBe('https://accounts.rdstation.com/oauth/authorize');
    expect(url.searchParams.get('redirect_uri')).toBe(redirectUri);
    expect(url.searchParams.has('client_secret')).toBe(false);
    const state = url.searchParams.get('state');
    const callback = `${RD_CALLBACK_ROUTE}?${new URLSearchParams({ state: state!, code: 'valid-code' })}`;
    expect((await otherSession.get(callback)).headers.location).toMatch(/rdstation=estado$/);
    expect(exchanges).toHaveLength(0);
    const authorized = await admin.get(callback);
    expect(authorized.statusCode, authorized.body).toBe(303);
    expect(authorized.headers.location).toBe('/settings/importacao?aba=conectores&rdstation=ok');
    expect(authorized.headers['referrer-policy']).toBe('no-referrer');
    expect(exchanges).toEqual([{
      client_id: 'test-client', client_secret: 'test-secret', grant_type: 'authorization_code', code: 'valid-code', redirect_uri: redirectUri,
    }]);
    expect((await admin.get(callback)).headers.location).toMatch(/rdstation=estado$/);
    const visible = await admin.get('/admin/import/connectors');
    expect(visible.json().items).toContainEqual(expect.objectContaining({ id, authMode: 'oauth', oauthConnected: true }));
    expect(visible.body).not.toMatch(/test-secret|access-1|refresh-1|rdOAuthPending/);
    const scope = and(eq(importConnectors.tenantId, admin.me.tenant.id), eq(importConnectors.id, id));
    const [row] = await ctx.db.select().from(importConnectors).where(scope);
    expect(row?.secrets.rdRefreshToken).not.toBe('refresh-1');
    expect(decryptSecret(row!.secrets.rdRefreshToken!)).toBe('refresh-1');
    await ctx.db.update(importConnectors).set({ config: { ...row!.config, rdAccessExpiresAt: 1 } }).where(scope);
    const testUrl = `/admin/import/connectors/${id}/test`;
    const results = await Promise.all([admin.post(testUrl), admin.post(testUrl)]);
    for (const result of results) expect(result.json(), result.body).toMatchObject({ ok: true });
    expect(exchanges).toHaveLength(2);
    expect(exchanges[1]).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'refresh-1' });
    expect(readTokens).toEqual(['Bearer access-2', 'Bearer access-2']);
    const [updated] = await ctx.db.select().from(importConnectors).where(scope);
    expect(decryptSecret(updated!.secrets.rdRefreshToken!)).toBe('refresh-2');
  } finally {
    await ctx.close();
  }
});

it('lê negociações com filtros v2, paginação e dependências sem baixar contatos de outra negociação', async () => {
  const org = 'a'.repeat(24), deal = 'b'.repeat(24), contact = 'c'.repeat(24), task = 'd'.repeat(24), note = 'e'.repeat(24);
  setRdFetchForTests(async (input, init) => {
    const url = new URL(String(input));
    expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer access');
    expect(url.origin).toBe('https://api.rd.services');
    expect(url.searchParams.has('token')).toBe(false);
    switch (url.pathname) {
      case '/crm/v2/deals':
        expect(url.searchParams.get('filter')).toBe(`organization_id:${org}`);
        if (url.searchParams.get('page[number]') === '2') return Response.json({ data: [], links: {} });
        return Response.json({
          data: [{ id: deal, organization_id: org, status: 'won', total_price: 100, contact_ids: [contact] }],
          links: { next: 'https://example.test/nunca-seguir' },
        });
      case `/crm/v2/contacts/${contact}`: return Response.json({ data: { id: contact, name: 'Contato' } });
      case `/crm/v2/organizations/${org}`: return Response.json({ data: { id: org, name: 'Empresa' } });
      case '/crm/v2/tasks':
        expect(url.searchParams.get('filter')).toBe(`deal_id:${deal}`);
        return Response.json({ data: [{ id: task }], links: {} });
      case `/crm/v2/deals/${deal}/notes`: return Response.json({ data: [{ id: note }], links: {} });
      default: throw new Error(`Rota inesperada ${url.pathname}`);
    }
  });
  const connector = new RdStationV2Connector(async () => 'access');
  const jobs = connector.initialJobs({ mode: 'uma_conta', accountId: org });
  const output = await connector.run(jobs[1]!);
  expect(output.records[0]).toMatchObject({
    sourceId: deal, payload: { id: deal, status: 'won', win: true, total_price: 100, amount_total: 100, organization: { _id: org } },
  });
  const fetched = await Promise.all(output.next.map((job) => connector.run(job)));
  expect(fetched.flatMap((result) => result.records).map((record) => record.sourceId).sort()).toEqual([org, contact, task, note]);
  expect(fetched.flatMap((result) => result.records).find((record) => record.sourceId === contact)?.payload._ctx).toEqual({ deal_id: deal, organization_id: org });
  expect(fetched.flatMap((result) => result.next)).toEqual([]);
});
