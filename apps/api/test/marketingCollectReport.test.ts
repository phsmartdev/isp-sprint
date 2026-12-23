import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { socialConnections } from '../src/db/marketingSocial';
import { digitalEntities, digitalProfiles } from '../src/db/marketingRegistry';
import { competitivePosts } from '../src/db/marketingCompetitivePosts';
import { studioMetrics } from '../src/db/marketingStudio';
import { encryptSecret } from '../src/services/email';
import { collectSocialReport } from '../src/services/marketingSocial';
import { collectMarketingDaily, dayStart } from '../src/services/marketingSocialCron';
import { collectChannel } from '../src/services/marketingCollect';
import { coverAddress, fetchCover } from '../src/services/marketingCompetitivePosts';
import { login, makeApp } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>, tenantId: string, actorId: string, entityId: string, profileId: string;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const today = Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
const at = (days: number) => new Date(today - days * 86400000 + 3600000).toISOString();
beforeAll(async () => {
  ctx = await makeApp();
  const c = await login(ctx.app, 'carlos@yepnet.test'); tenantId = c.me.tenant.id; actorId = c.me.user.id;
  for (const [channel, id, url, v] of [['facebook', '90001', 'https://www.facebook.com/bkt', 'v27.0'], ['linkedin', '90002', 'https://www.linkedin.com/company/bkt', '202611'], ['instagram', '90003', 'https://www.instagram.com/bkt_rel', 'v27.0']] as const)
    await ctx.db.insert(socialConnections).values({ tenantId, channel, profileId: id, profileUrl: url, apiVersion: v, encryptedToken: encryptSecret('fixture-token-not-real'), configuredBy: actorId });
  const [e] = await ctx.db.insert(digitalEntities).values({ tenantId, scope: 'proprio', name: 'BKT relatório teste' }).returning(); entityId = e!.id;
  const [p] = await ctx.db.insert(digitalProfiles).values({ tenantId, entityId, channel: 'instagram', name: 'Instagram', profileUrl: 'https://instagram.com/bkt_rel', profileId: '90003' }).returning(); profileId = p!.id;
});
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  if (!ctx) return;
  await ctx.db.delete(competitivePosts).where(eq(competitivePosts.profileId, profileId));
  for (const id of ['90001', '90002', '90003']) await ctx.db.delete(studioMetrics).where(eq(studioMetrics.profile, id));
  await ctx.db.delete(digitalProfiles).where(eq(digitalProfiles.entityId, entityId)); await ctx.db.delete(digitalEntities).where(eq(digitalEntities.id, entityId));
  for (const id of ['90001', '90002', '90003']) await ctx.db.delete(socialConnections).where(and(eq(socialConnections.tenantId, tenantId), eq(socialConnections.profileId, id)));
  await ctx.close();
});
const periodo = (rows: { basis: string; metric: string; value: number }[]) => rows.filter((r) => r.basis === 'periodo').map((r) => [r.metric, r.value]);

describe('Facebook', () => {
  const total = (n: number) => ({ summary: { total_count: n } });
  it('soma as publicações do período e para ao passar do início', async () => {
    let page = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => {
      if (!url.pathname.endsWith('/published_posts')) return json({ id: '90001', followers_count: 500 });
      page++;
      if (page === 1) return json({ data: [{ created_time: at(0), reactions: total(99), comments: total(99) }, { created_time: at(2), reactions: total(10), comments: total(2), shares: { count: 3 } }], paging: { next: 'https://graph.facebook.com/v27.0/90001/published_posts?after=x' } });
      return json({ data: [{ created_time: at(20), reactions: total(5), comments: total(1) }, { created_time: at(45), reactions: total(70), comments: total(70) }], paging: { next: 'https://graph.facebook.com/v27.0/90001/published_posts?after=y' } });
    }));
    const r = await collectSocialReport(ctx.db, tenantId, 'facebook', '90001');
    expect(periodo(r.rows)).toEqual([['curtidas', 15], ['comentarios', 3], ['compartilhamentos', 3]]);
    expect(r.issues).toEqual([]); expect(page).toBe(2);
  });
  it('sem permissão guarda seguidores e diz o que falta', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => url.pathname.endsWith('/published_posts') ? json({ error: { code: 10, message: 'x' } }, 403) : json({ id: '90001', followers_count: 500 })));
    const r = await collectSocialReport(ctx.db, tenantId, 'facebook', '90001');
    expect(r.rows.map((x) => x.metric)).toEqual(['seguidores']);
    expect(r.issues[0]!.metrics).toEqual(['curtidas', 'comentarios', 'compartilhamentos']);
    expect(r.issues[0]!.reason).toMatch(/pages_read_user_content/);
  });
});
describe('LinkedIn', () => {
  const day = (likeCount: number) => ({ totalShareStatistics: { likeCount, commentCount: 1, shareCount: 2, impressionCount: 100 } });
  it('soma os dias, aceita descurtida e mantém o formato Rest.li', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => {
      if (url.pathname.includes('networkSizes')) return json({ firstDegreeSize: 42 });
      expect(url.href).toContain('timeIntervals=(timeRange:(start:' + (today - 30 * 86400000) + ',end:' + today + '),timeGranularityType:DAY)');
      return json({ elements: [day(5), day(-1)] });
    }));
    const r = await collectSocialReport(ctx.db, tenantId, 'linkedin', '90002');
    expect(periodo(r.rows)).toEqual([['curtidas', 4], ['comentarios', 2], ['compartilhamentos', 4], ['impressoes', 200]]);
  });
  it('resposta cortada não vira total menor', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => url.pathname.includes('networkSizes') ? json({ firstDegreeSize: 42 }) : json({ elements: [day(5)], paging: { total: 30 } })));
    const r = await collectSocialReport(ctx.db, tenantId, 'linkedin', '90002');
    expect(periodo(r.rows)).toEqual([]); expect(r.issues[0]!.reason).toMatch(/só parte/);
  });
});
describe('coleta diária', () => {
  it('coleta a conexão salva uma única vez (updated_at do banco em milissegundos)', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => {
      const parts = url.pathname.split('/').slice(2);
      if (url.hostname === 'api.linkedin.com') return url.pathname.includes('networkSizes') ? json({ firstDegreeSize: 1 }) : json({ elements: [] });
      return parts.length === 1 ? json({ id: parts[0], followers_count: 10 }) : json({ data: [] });
    }));
    const first = await collectMarketingDaily(ctx.db, tenantId);
    expect(first.attempted).toBeGreaterThanOrEqual(3);
    const rows = await ctx.db.select({ id: socialConnections.profileId, ok: socialConnections.lastSuccessAt }).from(socialConnections).where(eq(socialConnections.tenantId, tenantId));
    for (const id of ['90001', '90002', '90003']) expect(rows.find((r) => r.id === id)!.ok).not.toBeNull();
  });
});
describe('dia da coleta e motivo da falha', () => {
  it('o dia vira à meia-noite de Brasília, não às 21h', () => { expect(dayStart(Date.parse('2026-12-22T02:14:00Z')).toISOString()).toBe('2026-12-21T03:00:00.000Z'); expect(dayStart(Date.parse('2026-12-22T10:00:00Z')).toISOString()).toBe('2026-12-22T03:00:00.000Z'); });
  it('guarda o motivo real, tenta de novo depois de três horas e a tela recebe o texto', async () => {
    const at = and(eq(socialConnections.tenantId, tenantId), eq(socialConnections.profileId, '90002')), row = async () => (await ctx.db.select().from(socialConnections).where(at))[0]!, age = (h: number) => ctx.db.update(socialConnections).set({ lastAttemptAt: new Date(Date.now() - h * 3600_000), lastError: 'x' }).where(at); let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => { if (new URL(url).hostname === 'api.linkedin.com') calls++; return json({}, 403); }));
    await age(1); await collectMarketingDaily(ctx.db, tenantId); expect(calls).toBe(0); await age(4); await collectMarketingDaily(ctx.db, tenantId); expect(calls).toBe(1); expect((await row()).lastError).toMatch(/Community Management API/);
    const c = await login(ctx.app, 'carlos@yepnet.test'), list = (await c.get('/marketing/studio/channel-status')).json() as { channel: string; status: string; reason: string | null }[]; expect(list.find((x) => x.channel === 'linkedin')).toMatchObject({ status: 'error', reason: expect.stringContaining('Community Management API') }); expect(['ready', 'waiting']).toContain(list.find((x) => x.channel === 'newsletter')!.status);
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { code: 190 } }, 400))); await expect(collectSocialReport(ctx.db, tenantId, 'facebook', '90001')).rejects.toThrow('expirou');
  });
});
describe('Instagram: motivo e capas', () => {
  it('mostra a permissão que falta, guarda a capa e serve pela API', async () => {
    const cover = 'https://scontent.cdninstagram.com/v/capa.jpg?sig=1';
    const media = (id: string, x: object) => ({ id, media_type: 'IMAGE', timestamp: at(3), permalink: 'https://www.instagram.com/p/' + id + '/', like_count: 4, comments_count: 1, ...x });
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => {
      if (url.hostname.endsWith('cdninstagram.com')) return new Response(Buffer.from([255, 216, 255]), { headers: { 'content-type': 'image/jpeg' } });
      if (url.pathname.endsWith('/insights')) return json({ error: { code: 10, message: 'permission' } }, 400);
      if (url.pathname.endsWith('/tags')) return json({}, 403);
      if (url.pathname.endsWith('/media')) return json({ data: [media('c1', { media_url: cover }), media('c2', { media_type: 'VIDEO', media_url: 'https://scontent.cdninstagram.com/v.mp4' }), media('c3', { media_url: 'https://evil.test/x.jpg' })] });
      return json({ id: '90003', followers_count: 10 });
    }));
    const [result] = await collectChannel(ctx.db, tenantId, actorId, 'instagram', new Set([actorId])).then((x) => x.filter((r) => r.profileId === profileId));
    expect(result).toMatchObject({ status: 'ok', posts: 3 });
    const [p] = await ctx.db.select().from(digitalProfiles).where(eq(digitalProfiles.id, profileId));
    expect(p!.lastCollectIssues[0]).toMatchObject({ metrics: ['alcance', 'curtidas', 'comentarios', 'visualizacoes', 'compartilhamentos', 'salvamentos'] });
    expect(p!.lastCollectIssues[0]!.reason).toMatch(/instagram_manage_insights/);
    expect(p!.lastCollectIssues[1]).toMatchObject({ metrics: ['mencoes'] });
    const saved = await ctx.db.select({ id: competitivePosts.externalId, cover: competitivePosts.coverUrl }).from(competitivePosts).where(eq(competitivePosts.profileId, profileId));
    expect(Object.fromEntries(saved.map((x) => [x.id, x.cover]))).toEqual({ c1: cover, c2: null, c3: null });
    const c = await login(ctx.app, 'carlos@yepnet.test');
    const base = '/marketing/studio/registry/competitive-posts/' + profileId;
    const ok = await c.get(base + '/c1/cover'); expect(ok.statusCode).toBe(200); expect(ok.headers['content-type']).toContain('image/jpeg');
    expect((await c.get(base + '/c2/cover')).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1' + base + '/c1/cover' })).statusCode).toBe(401);
  });
  it('só abre endereços de imagem da Meta', async () => {
    expect(coverAddress('https://x.fbcdn.net/a.jpg')).not.toBeNull();
    for (const bad of ['http://x.fbcdn.net/a', 'https://fbcdn.net.evil.test/a', 'https://evilfbcdn.net/a', 'https://127.0.0.1/a', 'https://u:p@x.fbcdn.net/a']) expect(coverAddress(bad)).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { headers: { 'content-type': 'text/html' } })));
    expect(await fetchCover('https://x.fbcdn.net/a.jpg')).toBeNull();
  });
});
