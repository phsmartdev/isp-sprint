import { and, count, eq, gte, lt, lte } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { digitalEntities, digitalProfiles } from '../db/marketingRegistry';
import { metaContent } from '../db/marketingSocial';
import { studioEntries as e, studioMetrics as m } from '../db/marketingStudio';
import { newsActive, newsTotals } from './newsletter';
import { channelReport, plus, prior, siteInterest, socialKpis, type Kpi } from './channelReport';

/**
 * Os seis indicadores da Visão geral, somando todas as redes. Cada total abre em parcelas por canal,
 * e o canal ligado que ainda não informou o número aparece em `missing`, para ninguém ler falta como zero.
 */
export type Part = { channel: string; label?: string; value: number; previous: number | null; note: string };
export type OverviewCard = { value: number | null; previous: number | null; parts: Part[]; missing: string[] };
export type DigitalOverview = { from: string; to: string; cards: Record<'audiencia' | 'impressoes' | 'engajamento' | 'sessoes' | 'publicacoes' | 'cliques', OverviewCard> };

const NETWORKS = ['instagram', 'facebook', 'linkedin', 'youtube', 'tiktok', 'spotify'], AUDIENCE = [...NETWORKS, 'newsletter'];
/** Onde cada canal guarda o indicador, com a chave usada no relatório do próprio canal. */
const KEYS = {
  audiencia: { instagram: 'seguidores', facebook: 'seguidores', linkedin: 'seguidores', youtube: 'inscritos', tiktok: 'seguidores', spotify: 'seguidores', newsletter: 'inscritos' },
  impressoes: { instagram: 'visualizacoes', facebook: 'visualizacoes', linkedin: 'impressoes', youtube: 'visualizacoes', tiktok: 'visualizacoes', spotify: 'visualizacoes' },
  publicacoes: { linkedin: 'posts', youtube: 'videos', tiktok: 'videos', spotify: 'novos' },
  cliques: { instagram: 'cliques', linkedin: 'cliques' },
} as Record<string, Record<string, string>>;

/** O anterior só entra quando todas as parcelas têm anterior: somar bases diferentes daria uma variação falsa. */
export function total(parts: Part[], missing: string[] = []): OverviewCard {
  return { value: parts.length ? parts.reduce((n, p) => n + p.value, 0) : null, previous: parts.length && parts.every((p) => p.previous !== null) ? parts.reduce((n, p) => n + p.previous!, 0) : null, parts: [...parts].sort((a, b) => b.value - a.value), missing };
}

export async function digitalOverview(db: DbOrTx, tenantId: string, today = new Date().toISOString().slice(0, 10)): Promise<DigitalOverview> {
  const range = { from: plus(today, -30), to: plus(today, -1) }, before = prior(range), at = (d: string, n = 0) => new Date(plus(d, n) + 'T00:00:00-03:00');
  const [profiles, rows, posts, calendar, ga4, wordpress, interest, news] = await Promise.all([
    db.select({ id: digitalProfiles.id, profileId: digitalProfiles.profileId, channel: digitalProfiles.channel, active: digitalProfiles.active, on: digitalEntities.active }).from(digitalProfiles).innerJoin(digitalEntities, eq(digitalEntities.id, digitalProfiles.entityId)).where(and(eq(digitalProfiles.tenantId, tenantId), eq(digitalEntities.scope, 'proprio'))),
    // Audiência aceita a coleta de hoje; as janelas de período terminam ontem.
    db.select().from(m).where(and(eq(m.tenantId, tenantId), eq(m.scope, 'proprio'), gte(m.endOn, plus(before.from, -7)), lte(m.endOn, today))).limit(20000),
    Promise.all([range, before].map((r) => db.select({ channel: metaContent.channel, n: count() }).from(metaContent).where(and(eq(metaContent.tenantId, tenantId), eq(metaContent.kind, 'post'), gte(metaContent.publishedAt, at(r.from)), lt(metaContent.publishedAt, at(r.to, 1)))).groupBy(metaContent.channel))),
    Promise.all([range, before].map((r) => db.select({ channel: e.channel, n: count() }).from(e).where(and(eq(e.tenantId, tenantId), eq(e.kind, 'editorial'), eq(e.state, 'publicado'), gte(e.publishedOn, r.from), lte(e.publishedOn, r.to))).groupBy(e.channel))),
    channelReport(db, tenantId, 'ga4', range), channelReport(db, tenantId, 'wordpress', range), siteInterest(db, tenantId, range).catch(() => null),
    Promise.all([newsActive(db, tenantId, today), newsActive(db, tenantId, before.to), newsTotals(db, tenantId, range), newsTotals(db, tenantId, before)]),
  ]);
  // A newsletter é do próprio RevOps: entra direto das tabelas dela, sem coleta.
  const [active, wasActive, sent, wasSent] = news, mail = (value: number, previous: number, note: string): Part[] => (active || wasActive || value ? [{ channel: 'newsletter', value, previous, note }] : []);
  const live = profiles.filter((p) => p.active && p.on), groups = new Map<string, { channel: string; rows: typeof rows }>();
  for (const x of rows) {
    const known = profiles.find((p) => p.channel === x.channel && (p.id === x.profile || p.profileId === x.profile)); if (known && !live.includes(known)) continue;
    const key = `${x.channel}|${known?.id ?? x.profile}`, g = groups.get(key) ?? { channel: x.channel, rows: [] }; g.rows.push(x); groups.set(key, g);
  }
  const reports = [...groups.values()].map((g) => ({ channel: g.channel, stock: socialKpis(g.channel, g.rows, { from: range.from, to: today }), period: socialKpis(g.channel, g.rows, range) }));
  const pick = (card: string, channel: string): Part[] => {
    const key = KEYS[card]?.[channel]; if (!key) return [];
    const found = reports.filter((r) => r.channel === channel).map((r) => (card === 'audiencia' ? r.stock : r.period).find((k) => k.key === key)).filter((k): k is Kpi => !!k && k.value !== null);
    return found.length ? [{ channel, value: found.reduce((n, k) => n + k.value!, 0), previous: found.every((k) => k.previous !== null) ? found.reduce((n, k) => n + k.previous!, 0) : null, note: found[0]!.note }] : [];
  };
  const linked = (channels: string[]) => channels.filter((c) => live.some((p) => p.channel === c) || reports.some((r) => r.channel === c));
  const card = (name: string, channels: string[], extra: Part[] = []) => { const parts = [...channels.flatMap((c) => pick(name, c)), ...extra]; return total(parts, linked(channels).filter((c) => KEYS[name]?.[c] && !parts.some((p) => p.channel === c))); };
  const site = (key: string): OverviewCard => { const k = ga4.kpis.find((x) => x.key === key); return k && k.value !== null ? { value: k.value, previous: k.previous, parts: [], missing: [] } : { value: null, previous: null, parts: [], missing: ['ga4'] }; };

  const amount = (l: { channel: string; n: number }[], c: string) => l.find((x) => x.channel === c)?.n ?? 0, note = 'Contadas pela data de publicação';
  const published = [...NETWORKS, 'newsletter'].flatMap((c): Part[] => {
    // Instagram e Facebook trazem a lista de publicações: se já houve coleta, nenhuma no período é zero de verdade.
    if (c === 'instagram' || c === 'facebook') { const collected = amount(posts[0]!, c) || amount(posts[1]!, c); if (collected) return [{ channel: c, value: amount(posts[0]!, c), previous: amount(posts[1]!, c), note }]; }
    const own = pick('publicacoes', c); if (own.length) return own;
    const planned = amount(calendar[0]!, c); return planned ? [{ channel: c, value: planned, previous: amount(calendar[1]!, c), note: 'Pelo calendário editorial' }] : [];
  });
  if (sent.issues || wasSent.issues) { const slot = published.findIndex((x) => x.channel === 'newsletter'); if (slot >= 0) published.splice(slot, 1); published.push({ channel: 'newsletter', value: sent.issues, previous: wasSent.issues, note: 'Edições enviadas' }); }
  const wp = ['novos', 'novos_cases'].map((k) => wordpress.kpis.find((x) => x.key === k)).filter((k): k is Kpi => !!k && k.value !== null);
  if (wp.length) published.push({ channel: 'wordpress', value: wp.reduce((n, k) => n + k.value!, 0), previous: wp.every((k) => k.previous !== null) ? wp.reduce((n, k) => n + k.previous!, 0) : null, note: 'Artigos e cases novos no site' });
  return { ...range, cards: {
    audiencia: card('audiencia', active ? NETWORKS : AUDIENCE, active ? mail(active, wasActive, 'Inscritos ativos') : []), impressoes: card('impressoes', NETWORKS), engajamento: site('engajamento'), sessoes: site('sessoes'),
    publicacoes: total(published, linked(NETWORKS).filter((c) => !published.some((p) => p.channel === c))),
    cliques: card('cliques', NETWORKS, [...(interest ?? []), ...mail(sent.clicks, wasSent.clicks, 'Cliques nas edições')]),
  } };
}
