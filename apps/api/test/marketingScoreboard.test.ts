import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { digitalEntities, digitalProfiles } from '../src/db/marketingRegistry';
import { competitivePosts } from '../src/db/marketingCompetitivePosts';
import { studioMetrics } from '../src/db/marketingStudio';
import { buildScoreboard } from '../src/services/marketingScoreboard';
import { login, makeApp } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>, tenantId: string, actorId: string;
const entities: string[] = [];
beforeAll(async () => {
  ctx = await makeApp();
  const c = await login(ctx.app, 'carlos@yepnet.test'); tenantId = c.me.tenant.id; actorId = c.me.user.id;
});
afterAll(async () => {
  if (!ctx) return;
  const profs = entities.length ? await ctx.db.select({ id: digitalProfiles.id }).from(digitalProfiles).where(inArray(digitalProfiles.entityId, entities)) : [];
  if (profs.length) await ctx.db.delete(competitivePosts).where(inArray(competitivePosts.profileId, profs.map((p) => p.id)));
  await ctx.db.delete(studioMetrics).where(inArray(studioMetrics.profile, ['sb-own', 'sb-rival']));
  for (const id of entities) { await ctx.db.delete(digitalProfiles).where(eq(digitalProfiles.entityId, id)); await ctx.db.delete(digitalEntities).where(eq(digitalEntities.id, id)); }
  await ctx.close();
});

describe('placar de concorrentes', () => {
  it('junta seguidores, crescimento e médias por post; nossas redes com o período anterior', async () => {
    const [own] = await ctx.db.insert(digitalEntities).values({ tenantId, scope: 'proprio', name: 'BKT placar teste' }).returning();
    const [rival] = await ctx.db.insert(digitalEntities).values({ tenantId, scope: 'concorrente', name: 'Rival placar teste' }).returning();
    entities.push(own!.id, rival!.id);
    const [po] = await ctx.db.insert(digitalProfiles).values({ tenantId, entityId: own!.id, channel: 'instagram', name: 'Instagram', profileUrl: 'https://instagram.com/somosbkt_teste', profileId: 'sb-own' }).returning();
    const [pr] = await ctx.db.insert(digitalProfiles).values({ tenantId, entityId: rival!.id, channel: 'instagram', name: 'Instagram', profileUrl: 'https://instagram.com/rival_teste', profileId: 'sb-rival' }).returning();
    const met = (profile: string, scope: string, startOn: string, endOn: string, metric: string, basis: string, value: number) => ({ tenantId, actorId, channel: 'instagram', profile, scope, startOn, endOn, metric, basis, value, source: 'teste', method: 'api' });
    await ctx.db.insert(studioMetrics).values([
      met('sb-own', 'proprio', '2026-11-01', '2026-11-01', 'seguidores', 'estoque', 1000), met('sb-own', 'proprio', '2026-11-30', '2026-11-30', 'seguidores', 'estoque', 1100),
      met('sb-rival', 'concorrente', '2026-11-30', '2026-11-30', 'seguidores', 'estoque', 2000),
      met('sb-own', 'proprio', '2026-11-01', '2026-11-30', 'compartilhamentos', 'periodo', 30), met('sb-own', 'proprio', '2026-10-02', '2026-10-31', 'compartilhamentos', 'periodo', 20),
      met('sb-own', 'proprio', '2026-11-01', '2026-11-30', 'mencoes', 'periodo', 4),
    ]);
    const post = (profileId: string, i: number, likes: number | null, comments: number | null) => ({ tenantId, profileId, externalId: 'sb' + profileId.slice(0, 4) + i, publishedAt: new Date(`2026-11-1${i}T12:00:00Z`), caption: '', format: 'IMAGE', permalink: 'https://instagram.com/p/x' + i, likes, comments });
    await ctx.db.insert(competitivePosts).values([post(po!.id, 1, 20, 2), post(po!.id, 2, 30, 4), post(pr!.id, 1, 10, 0), post(pr!.id, 2, null, 1)]);

    const sb = await buildScoreboard(ctx.db, tenantId, 'instagram', '2026-11-01', '2026-11-30');
    const o = sb.profiles.find((x) => x.profileId === po!.id)!, r = sb.profiles.find((x) => x.profileId === pr!.id)!;
    expect([o.followers, o.growthPct, o.posts, o.interactionsPerPost, o.handle]).toEqual([1100, 10.000000000000009, 2, 28, 'somosbkt_teste']);
    expect(o.engagementPct).toBeCloseTo(2.545, 2);
    expect([r.followers, r.growthPct, r.likesPerPost, r.commentsPerPost, r.interactionsPerPost]).toEqual([2000, null, 10, 0.5, 10]);
    const ours = sb.own.find((x) => x.profileId === po!.id)!;
    expect([ours.startOn, ours.endOn]).toEqual(['2026-11-01', '2026-11-30']);
    expect(ours.stats).toEqual([{ metric: 'compartilhamentos', value: 30, previous: 20 }, { metric: 'mencoes', value: 4, previous: null }]);
  });
});
