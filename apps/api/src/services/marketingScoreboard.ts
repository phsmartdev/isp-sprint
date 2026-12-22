import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { competitivePosts as cp } from '../db/marketingCompetitivePosts';
import { digitalEntities as e, digitalProfiles as p } from '../db/marketingRegistry';
import { studioMetrics as m } from '../db/marketingStudio';
import { instagramHandle } from './marketingCollect';

/** Indicadores das nossas redes (só da marca própria: compartilhamentos, salvamentos e menções não são públicos nos concorrentes). */
export const OWN_STATS = ['curtidas', 'comentarios', 'compartilhamentos', 'salvamentos', 'mencoes', 'alcance', 'visualizacoes', 'impressoes'] as const;
const DAY = 86400000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

type Row = { profile: string; metric: string; startOn: string; endOn: string; value: number; basis: string; channel: string };

/** Nosso perfil × concorrentes numa rede e período: seguidores, crescimento, posts e médias por post; mais as estatísticas das nossas redes. */
export async function buildScoreboard(db: DbOrTx, tenantId: string, channel: string, from: string, to: string) {
  const profiles = await db.select({ id: p.id, name: p.name, profileUrl: p.profileUrl, profileId: p.profileId, channel: p.channel, scope: e.scope, brand: e.name, lastCollectAt: p.lastCollectAt, lastCollectStatus: p.lastCollectStatus, lastCollectMessage: p.lastCollectMessage, lastCollectIssues: p.lastCollectIssues })
    .from(p).innerJoin(e, and(eq(e.id, p.entityId), eq(e.tenantId, p.tenantId)))
    .where(and(eq(p.tenantId, tenantId), eq(p.active, true), eq(e.active, true)));
  const keys = (x: { id: string; profileId: string | null }) => [x.id, ...(x.profileId ? [x.profileId] : [])];
  const inChannel = profiles.filter((x) => x.channel === channel);
  const ownAll = profiles.filter((x) => x.scope === 'proprio');
  const metricKeys = [...new Set([...inChannel, ...ownAll].flatMap(keys))];
  const rows: Row[] = metricKeys.length ? await db.select({ profile: m.profile, metric: m.metric, startOn: m.startOn, endOn: m.endOn, value: m.value, basis: m.basis, channel: m.channel })
    .from(m).where(and(eq(m.tenantId, tenantId), eq(m.method, 'api'), inArray(m.profile, metricKeys), lte(m.endOn, to))) : [];
  const fromT = Date.parse(from + 'T00:00:00-03:00'), toT = Date.parse(to + 'T23:59:59.999-03:00');
  const posts = inChannel.length && channel === 'instagram' ? await db.select({ profileId: cp.profileId, likes: cp.likes, comments: cp.comments, collectedAt: cp.collectedAt })
    .from(cp).where(and(eq(cp.tenantId, tenantId), inArray(cp.profileId, inChannel.map((x) => x.id)), gte(cp.publishedAt, new Date(fromT)), lte(cp.publishedAt, new Date(toT)))) : [];
  const anyPosts = channel === 'instagram' && inChannel.length ? await db.select({ profileId: cp.profileId }).from(cp).where(and(eq(cp.tenantId, tenantId), inArray(cp.profileId, inChannel.map((x) => x.id)))).groupBy(cp.profileId) : [];
  const weeks = Math.max(1, (Date.parse(to) - Date.parse(from)) / DAY + 1) / 7;
  const audience = channel === 'youtube' ? 'inscritos' : 'seguidores';

  const list = inChannel.map((x) => {
    const k = new Set(keys(x));
    const aud = rows.filter((r) => r.channel === channel && k.has(r.profile) && r.metric === audience && r.basis === 'estoque').sort((a, b) => a.endOn.localeCompare(b.endOn));
    const current = aud.at(-1) ?? null;
    const start = aud.filter((r) => r.endOn <= from).at(-1) ?? aud.find((r) => r.endOn >= from && r.endOn < (current?.endOn ?? '')) ?? null;
    const growthPct = current && start && start.value > 0 && start.endOn < current.endOn ? (current.value / start.value - 1) * 100 : null;
    const mine = posts.filter((r) => r.profileId === x.id);
    const likes = mine.filter((r) => r.likes !== null), comments = mine.filter((r) => r.comments !== null), both = mine.filter((r) => r.likes !== null && r.comments !== null);
    const avg = (arr: typeof mine, f: (r: (typeof mine)[number]) => number) => (arr.length ? arr.reduce((s, r) => s + f(r), 0) / arr.length : null);
    const interactionsPerPost = avg(both, (r) => r.likes! + r.comments!);
    const followers = current?.value ?? null;
    return {
      profileId: x.id, scope: x.scope as 'proprio' | 'concorrente', brand: x.brand, name: x.name, handle: channel === 'instagram' ? instagramHandle(x.profileUrl) : null, url: x.profileUrl,
      followers, followersOn: current?.endOn ?? null, growthPct,
      posts: mine.length, postsPerWeek: channel === 'instagram' && anyPosts.some((r) => r.profileId === x.id) ? mine.length / weeks : null,
      likesPerPost: avg(likes, (r) => r.likes!), commentsPerPost: avg(comments, (r) => r.comments!), interactionsPerPost,
      engagementPct: interactionsPerPost !== null && followers ? (interactionsPerPost / followers) * 100 : null,
      lastCollectAt: x.lastCollectAt?.toISOString() ?? null, lastCollectStatus: x.lastCollectStatus, lastCollectMessage: x.lastCollectMessage, issues: x.lastCollectIssues,
      lastPostsAt: mine.reduce<Date | null>((a, r) => (!a || r.collectedAt > a ? r.collectedAt : a), null)?.toISOString() ?? null,
      postsCollected: anyPosts.some((r) => r.profileId === x.id),
    };
  });

  // Nossas redes: a janela exata pedida, senão a mais recente até "to"; comparada com a janela de mesmo tamanho logo antes.
  const own = ownAll.map((x) => {
    const k = new Set(keys(x));
    const mineRows = rows.filter((r) => r.channel === x.channel && k.has(r.profile) && r.basis === 'periodo' && (OWN_STATS as readonly string[]).includes(r.metric));
    const exact = mineRows.find((r) => r.startOn === from && r.endOn === to);
    const window = exact ?? mineRows.slice().sort((a, b) => b.endOn.localeCompare(a.endOn) || a.startOn.localeCompare(b.startOn))[0];
    if (!window) return { profileId: x.id, channel: x.channel, brand: x.brand, name: x.name, startOn: null, endOn: null, stats: [] };
    const span = Date.parse(window.endOn) - Date.parse(window.startOn);
    const prevEnd = iso(Date.parse(window.startOn) - DAY), prevStart = iso(Date.parse(prevEnd) - span);
    const stats = OWN_STATS.map((metric) => {
      const cur = mineRows.find((r) => r.metric === metric && r.startOn === window.startOn && r.endOn === window.endOn);
      const prev = mineRows.find((r) => r.metric === metric && r.startOn === prevStart && r.endOn === prevEnd);
      return { metric, value: cur?.value ?? null, previous: prev?.value ?? null };
    }).filter((s) => s.value !== null);
    return { profileId: x.id, channel: x.channel, brand: x.brand, name: x.name, startOn: window.startOn, endOn: window.endOn, stats };
  }).filter((o) => o.stats.length);

  return { channel, from, to, profiles: list, own };
}
