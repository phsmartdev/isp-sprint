import { and, desc, eq, gte, isNotNull, lte, or } from 'drizzle-orm';
import { z } from 'zod';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { digitalEntities, digitalProfiles } from '../db/marketingRegistry';
import { studioEntries as e, studioMetrics as m } from '../db/marketingStudio';
import { ga4Property, getToken, marketingDigital, searchProperty } from './digitalMarketing';

/**
 * Relatório de um canal com os indicadores que existem naquele canal. Cada número diz de que janela é;
 * o que a fonte não informa fica vazio, com o motivo, em vez de virar zero.
 */
export type Kpi = { key: string; label: string; value: number | null; previous: number | null; format: 'int' | 'pct' | 'pos' | 'dec' | 'dur'; lowerIsBetter?: boolean; note: string };
export type ChannelReport = { channel: string; from: string; to: string; status: 'ready' | 'empty' | 'not_configured' | 'error'; message: string | null; kpis: Kpi[]; series: { label: string; format: Kpi['format']; points: { date: string; value: number }[] }[]; tables: { title: string; note?: string; columns: { label: string; format?: Kpi['format'] }[]; rows: (string | number | null)[][]; links?: (string | null)[] }[] };
export type Range = { from: string; to: string };
export const plus = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const span = (r: Range) => Math.round((Date.parse(r.to) - Date.parse(r.from)) / 86400000) + 1;
export const prior = (r: Range): Range => ({ from: plus(r.from, -span(r)), to: plus(r.from, -1) });
const br = (d: string) => d.split('-').reverse().slice(0, 2).join('/');
const ratio = (a: number | null, b: number | null, k = 100) => (a === null || !b ? null : (k * a) / b);
const blank = (channel: string, r: Range, status: ChannelReport['status'], message: string): ChannelReport => ({ channel, ...r, status, message, kpis: [], series: [], tables: [] });
const cache = new Map<string, { until: number; value: Promise<ChannelReport> }>();
/** Consultas ao Google ficam 15 minutos em memória; falha não fica. */
function cached(key: string, load: () => Promise<ChannelReport>) {
  const now = Date.now(), hit = cache.get(key); if (hit && hit.until > now) return hit.value;
  for (const [k, v] of cache) if (v.until <= now || cache.size > 200) cache.delete(k);
  const value = load(); cache.set(key, { until: now + 15 * 60_000, value }); value.then((v) => v.status === 'error' && cache.delete(key), () => cache.delete(key)); return value;
}

// ------------------------------------------------------------------ Search Console
const Sc = z.object({ rows: z.array(z.object({ keys: z.array(z.string()).optional(), clicks: z.number(), impressions: z.number(), ctr: z.number(), position: z.number() })).optional() });
/** Quem já procura pela BKT: medida direta da força da marca. */
export const isBrandQuery = (q: string) => /\b(bkt|bktele|bk\s*tele(com)?|grupo\s*bk\w*)\b/i.test(q.normalize('NFD').replace(/\p{M}/gu, ''));
async function searchConsole(row: typeof s.integrations.$inferSelect, r: Range): Promise<ChannelReport> {
  const before = prior(r), token = await getToken(row, 'https://www.googleapis.com/auth/webmasters.readonly');
  const property = await searchProperty(row, token, 'grupobkt.com.br'), ask = async (x: Range, dimensions: string[], rowLimit = 1) => {
    const res = await fetch('https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(property) + '/searchAnalytics/query', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ startDate: x.from, endDate: x.to, dimensions, rowLimit, dataState: 'final' }) });
    if (!res.ok) throw new Error('sc'); return Sc.parse(await res.json()).rows ?? [];
  };
  const [[now], [old], daily, queries, oldQueries, pages] = await Promise.all([ask(r, []), ask(before, []), ask(r, ['date'], 400), ask(r, ['query'], 1000), ask(before, ['query'], 1000), ask(r, ['page'], 10)]);
  if (!now) return blank('search_console', r, 'empty', 'O Google ainda não tem dados de busca para este período.');
  const note = `${br(r.from)} a ${br(r.to)}`, brand = (l: typeof queries) => l.filter((q) => isBrandQuery(q.keys?.[0] ?? '')).reduce((n, q) => n + q.clicks, 0), k = (key: string, label: string, value: number | null, previous: number | null, format: Kpi['format'], x: Partial<Kpi> = {}): Kpi => ({ key, label, value, previous, format, note, ...x });
  const table = (l: typeof queries) => l.slice(0, 10).map((q) => [q.keys?.[0] ?? '', q.clicks, q.impressions, 100 * q.ctr, q.position]), columns = (first: string) => [{ label: first }, { label: 'Cliques', format: 'int' as const }, { label: 'Impressões', format: 'int' as const }, { label: 'CTR', format: 'pct' as const }, { label: 'Posição', format: 'pos' as const }];
  // Perto da primeira página e com procura: é onde melhorar uma página rende mais rápido.
  const chances = queries.filter((q) => q.position > 5 && q.position <= 20 && q.impressions >= 10 && !isBrandQuery(q.keys?.[0] ?? '')).sort((a, b) => b.impressions - a.impressions);
  return { channel: 'search_console', ...r, status: 'ready', message: null,
    kpis: [k('cliques', 'Cliques na busca', now.clicks, old?.clicks ?? null, 'int'), k('impressoes', 'Impressões na busca', now.impressions, old?.impressions ?? null, 'int'), k('ctr', 'CTR', 100 * now.ctr, old ? 100 * old.ctr : null, 'pct'), k('posicao', 'Posição média', now.position, old?.position ?? null, 'pos', { lowerIsBetter: true, note: 'Quanto menor, melhor' }), k('marca', 'Cliques buscando a BKT', brand(queries), oldQueries.length ? brand(oldQueries) : null, 'int', { note: 'Força da marca' })],
    series: [{ label: 'Cliques na busca', format: 'int', points: daily.map((x) => ({ date: x.keys![0]!, value: x.clicks })) }, { label: 'Impressões na busca', format: 'int', points: daily.map((x) => ({ date: x.keys![0]!, value: x.impressions })) }],
    tables: [{ title: 'O que as pessoas buscam', columns: columns('Busca'), rows: table(queries) }, { title: 'Páginas que recebem as visitas', columns: columns('Página'), rows: table(pages).map((x) => [String(x[0]).replace(/^https?:\/\/(www\.)?/, ''), ...x.slice(1)]) }, { title: 'Oportunidades perto do topo', note: 'Buscas sem o nome BKT, entre a 5ª e a 20ª posição. Melhorar a página costuma render mais rápido aqui.', columns: columns('Busca'), rows: table(chances) }] };
}

// ------------------------------------------------------------------ GA4
const Ga = z.object({ reports: z.array(z.object({ rows: z.array(z.object({ dimensionValues: z.array(z.object({ value: z.string() })).optional().default([]), metricValues: z.array(z.object({ value: z.coerce.number() })) })).optional().default([]) })) });
async function analytics(row: typeof s.integrations.$inferSelect, r: Range): Promise<ChannelReport> {
  const before = prior(r), property = ga4Property(row.config.propertyId ?? ''), token = await getToken(row), dimensionFilter = { filter: { fieldName: 'hostName', inListFilter: { values: ['grupobkt.com.br', 'www.grupobkt.com.br'], caseSensitive: false } } };
  const range = [{ startDate: r.from, endDate: r.to }], metrics = (...n: string[]) => n.map((name) => ({ name })), dims = (...n: string[]) => n.map((name) => ({ name })), by = (metricName: string) => [{ metric: { metricName }, desc: true }], kpi = metrics('sessions', 'activeUsers', 'newUsers', 'engagementRate', 'averageSessionDuration', 'keyEvents');
  const requests = [{ dateRanges: range, metrics: kpi, dimensionFilter }, { dateRanges: [{ startDate: before.from, endDate: before.to }], metrics: kpi, dimensionFilter }, { dateRanges: range, metrics: metrics('sessions'), dimensions: dims('date'), orderBys: [{ dimension: { dimensionName: 'date' } }], dimensionFilter, limit: '400' }, { dateRanges: range, metrics: metrics('sessions', 'engagementRate', 'keyEvents'), dimensions: dims('sessionDefaultChannelGroup'), orderBys: by('sessions'), dimensionFilter, limit: '10' }, { dateRanges: range, metrics: metrics('screenPageViews', 'activeUsers', 'averageSessionDuration'), dimensions: dims('pagePath'), orderBys: by('screenPageViews'), dimensionFilter, limit: '10' }];
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:batchRunReports`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12_000), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ requests }) });
  if (!res.ok) throw new Error('ga4'); const [now, old, daily, sources, pages] = Ga.parse(await res.json()).reports, a = now?.rows[0]?.metricValues, b = old?.rows[0]?.metricValues, note = `${br(r.from)} a ${br(r.to)}`;
  if (!a) return blank('ga4', r, 'empty', 'O Google Analytics não registrou visitas neste período.');
  const k = (i: number, key: string, label: string, format: Kpi['format'], by = 1): Kpi => ({ key, label, value: a[i] ? a[i]!.value * by : null, previous: b?.[i] ? b[i]!.value * by : null, format, note });
  return { channel: 'ga4', ...r, status: 'ready', message: null, kpis: [k(0, 'sessoes', 'Sessões', 'int'), k(1, 'usuarios', 'Usuários ativos', 'int'), k(2, 'novos', 'Usuários novos', 'int'), k(3, 'engajamento', 'Sessões engajadas', 'pct', 100), k(4, 'duracao', 'Tempo médio', 'dur'), k(5, 'eventos', 'Eventos principais', 'int')],
    series: [{ label: 'Sessões por dia', format: 'int', points: (daily?.rows ?? []).map((x) => ({ date: x.dimensionValues[0]!.value.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'), value: x.metricValues[0]!.value })) }],
    tables: [{ title: 'De onde vêm as visitas', columns: [{ label: 'Origem' }, { label: 'Sessões', format: 'int' }, { label: 'Engajadas', format: 'pct' }, { label: 'Eventos principais', format: 'int' }], rows: (sources?.rows ?? []).map((x) => [GROUPS[x.dimensionValues[0]!.value] ?? x.dimensionValues[0]!.value, x.metricValues[0]!.value, 100 * (x.metricValues[1]?.value ?? 0), x.metricValues[2]?.value ?? null]) }, { title: 'Páginas mais vistas', columns: [{ label: 'Página' }, { label: 'Visualizações', format: 'int' }, { label: 'Usuários', format: 'int' }, { label: 'Tempo médio', format: 'dur' }], rows: (pages?.rows ?? []).map((x) => [x.dimensionValues[0]!.value, x.metricValues[0]!.value, x.metricValues[1]?.value ?? null, x.metricValues[2]?.value ?? null]) }] };
}

/** Cliques de interesse no site: botões marcados, links que saem do site (WhatsApp, redes, portais) e arquivos baixados. */
const INTEREST = { cta_click: 'Botões do site', click: 'Links que saem do site', file_download: 'Arquivos baixados' } as Record<string, string>;
export async function siteInterest(db: DbOrTx, tenantId: string, r: Range) {
  const [row] = await db.select().from(s.integrations).where(and(eq(s.integrations.tenantId, tenantId), eq(s.integrations.kind, 'ga4'), eq(s.integrations.enabled, true))).limit(1); if (!row) return null;
  const hit = interestCache.get(tenantId), key = r.to + row.updatedAt.toISOString(); if (hit && hit.key === key && hit.until > Date.now()) return hit.parts;
  const token = await getToken(row), names = Object.keys(INTEREST), dimensionFilter = { andGroup: { expressions: [{ filter: { fieldName: 'hostName', inListFilter: { values: ['grupobkt.com.br', 'www.grupobkt.com.br'], caseSensitive: false } } }, { filter: { fieldName: 'eventName', inListFilter: { values: names } } }] } };
  const requests = [r, prior(r)].map((x) => ({ dateRanges: [{ startDate: x.from, endDate: x.to }], metrics: [{ name: 'eventCount' }], dimensions: [{ name: 'eventName' }], dimensionFilter, limit: '10' }));
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${ga4Property(row.config.propertyId ?? '')}:batchRunReports`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12_000), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ requests }) });
  if (!res.ok) throw new Error('ga4'); const [now, old] = Ga.parse(await res.json()).reports, of = (x: typeof now, n: string) => x?.rows.find((v) => v.dimensionValues[0]?.value === n)?.metricValues[0]?.value ?? 0;
  const parts = names.filter((n) => of(now, n) || of(old, n)).map((n) => ({ channel: 'ga4', label: INTEREST[n]!, value: of(now, n), previous: of(old, n), note: 'Google Analytics' })); interestCache.set(tenantId, { key, until: Date.now() + 15 * 60_000, parts }); return parts;
}
const interestCache = new Map<string, { key: string; until: number; parts: { channel: string; label: string; value: number; previous: number; note: string }[] }>();
const GROUPS: Record<string, string> = { 'Organic Search': 'Busca orgânica', Direct: 'Direto', 'Organic Social': 'Redes sociais', 'Paid Social': 'Social pago', 'Paid Search': 'Busca paga', Referral: 'Outros sites', Email: 'E-mail', 'Organic Video': 'Vídeo', Display: 'Display', Unassigned: 'Não identificado', 'Cross-network': 'Google multicanal' };

// ------------------------------------------------------------------ redes sociais e newsletter (indicadores guardados)
type Row = typeof m.$inferSelect;
type Def = { key: string; label: string; metric?: string[]; mode?: 'estoque' | 'novos' | 'periodo' | 'acumulado'; of?: [string[], string]; format?: Kpi['format']; primary?: boolean };
const INTERACT = ['curtidas', 'comentarios', 'compartilhamentos', 'salvamentos'];
/** `of`: soma dos primeiros dividida pelo segundo, na mesma janela. */
export const SOCIAL_KPIS: Record<string, Def[]> = {
  instagram: [{ key: 'seguidores', label: 'Seguidores', metric: ['seguidores'], mode: 'estoque', primary: true }, { key: 'novos', label: 'Seguidores ganhos', metric: ['seguidores'], mode: 'novos' }, { key: 'alcance', label: 'Contas alcançadas', metric: ['alcance'], primary: true }, { key: 'visualizacoes', label: 'Visualizações', metric: ['visualizacoes'] }, { key: 'interacoes', label: 'Interações', metric: INTERACT }, { key: 'engajamento', label: 'Engajamento por alcance', of: [INTERACT, 'alcance'], format: 'pct' }, { key: 'salvos', label: 'Salvos e compartilhados', metric: ['salvamentos', 'compartilhamentos'] }, { key: 'cliques', label: 'Cliques no perfil', metric: ['cliques'] }],
  facebook: [{ key: 'seguidores', label: 'Seguidores', metric: ['seguidores'], mode: 'estoque', primary: true }, { key: 'novos', label: 'Seguidores ganhos', metric: ['seguidores'], mode: 'novos' }, { key: 'visualizacoes', label: 'Visualizações', metric: ['visualizacoes'], primary: true }, { key: 'posts', label: 'Publicações', metric: ['publicacoes'] }, { key: 'curtidas', label: 'Reações', metric: ['curtidas'], primary: true }, { key: 'comentarios', label: 'Comentários', metric: ['comentarios'] }, { key: 'compartilhamentos', label: 'Compartilhamentos', metric: ['compartilhamentos'] }],
  linkedin: [{ key: 'seguidores', label: 'Seguidores da página', metric: ['seguidores'], mode: 'estoque', primary: true }, { key: 'novos', label: 'Seguidores ganhos', metric: ['seguidores'], mode: 'novos' }, { key: 'impressoes', label: 'Impressões', metric: ['impressoes'], primary: true }, { key: 'cliques', label: 'Cliques', metric: ['cliques'] }, { key: 'ctr', label: 'CTR', of: [['cliques'], 'impressoes'], format: 'pct' }, { key: 'engajamento', label: 'Engajamento por impressão', of: [['curtidas', 'comentarios', 'compartilhamentos', 'cliques'], 'impressoes'], format: 'pct' }],
  youtube: [{ key: 'inscritos', label: 'Inscritos', metric: ['inscritos'], mode: 'estoque', primary: true }, { key: 'novos', label: 'Inscritos ganhos', metric: ['inscritos'], mode: 'novos' }, { key: 'visualizacoes', label: 'Visualizações no período', metric: ['visualizacoes'], mode: 'acumulado', primary: true }, { key: 'videos', label: 'Vídeos publicados', metric: ['publicacoes'], mode: 'acumulado' }, { key: 'total', label: 'Visualizações do canal', metric: ['visualizacoes'], mode: 'estoque' }],
  tiktok: [{ key: 'seguidores', label: 'Seguidores', metric: ['seguidores'], mode: 'estoque', primary: true }, { key: 'novos', label: 'Seguidores ganhos', metric: ['seguidores'], mode: 'novos' }, { key: 'visualizacoes', label: 'Visualizações', metric: ['visualizacoes'], mode: 'acumulado', primary: true }, { key: 'curtidas', label: 'Curtidas', metric: ['curtidas'], mode: 'acumulado' }, { key: 'videos', label: 'Vídeos publicados', metric: ['publicacoes'], mode: 'acumulado' }],
  spotify: [{ key: 'episodios', label: 'Episódios no ar', metric: ['episodios'], mode: 'estoque', primary: true }, { key: 'novos', label: 'Episódios novos', metric: ['episodios'], mode: 'novos' }, { key: 'ouvintes', label: 'Ouvintes', metric: ['ouvintes'], primary: true }, { key: 'visualizacoes', label: 'Reproduções', metric: ['visualizacoes'] }, { key: 'seguidores', label: 'Seguidores do programa', metric: ['seguidores'], mode: 'estoque' }],
  newsletter: [{ key: 'inscritos', label: 'Assinantes', metric: ['inscritos'], mode: 'estoque', primary: true }, { key: 'novos', label: 'Assinantes ganhos', metric: ['inscritos'], mode: 'novos' }, { key: 'envios', label: 'E-mails entregues', metric: ['envios'] }, { key: 'aberturas', label: 'Taxa de abertura', of: [['aberturas'], 'envios'], format: 'pct', primary: true }, { key: 'cliques', label: 'Taxa de clique', of: [['cliques'], 'envios'], format: 'pct' }],
};
const single = (l: Row[]) => l.sort((a, b) => b.endOn.localeCompare(a.endOn) || Number(b.method === 'api') - Number(a.method === 'api'))[0] ?? null;
/** O Facebook informa dia a dia: os dias do período viram uma janela só, para valer o total e não o último dia. */
function joinDays(rows: Row[], r: Range): Row[] {
  const out: Row[] = [];
  for (const x of [r, prior(r)]) {
    const by = new Map<string, Row[]>(); for (const v of rows) if (v.basis === 'periodo' && v.startOn === v.endOn && v.endOn >= x.from && v.endOn <= x.to) by.set(`${v.metric}|${v.method}`, [...(by.get(`${v.metric}|${v.method}`) ?? []), v]);
    for (const l of by.values()) { const days = l.map((v) => v.endOn).sort(), first = days[0]!, last = days.at(-1)!; if (l.length > 1 && !rows.some((v) => v.metric === l[0]!.metric && v.basis === 'periodo' && v.startOn === x.from && v.endOn === x.to)) out.push({ ...l[0]!, startOn: first, endOn: last, value: l.reduce((n, v) => n + v.value, 0) }); }
  }
  return out;
}
/** Conta o que existe: janela igual à pedida ou, na falta dela, a mais recente dentro do período, sempre dizendo qual é. */
export function socialKpis(channel: string, all: Row[], r: Range): Kpi[] {
  const rows = [...joinDays(all, r), ...all];
  const level = (metric: string, until: string, after = '0000') => single(rows.filter((x) => x.metric === metric && x.basis !== 'periodo' && x.endOn <= until && x.endOn >= after));
  const windowOf = (metrics: string[], x: Range, exact = false) => { const l = rows.filter((v) => metrics.includes(v.metric) && v.basis === 'periodo' && v.startOn <= v.endOn); const same = l.find((v) => v.startOn === x.from && v.endOn === x.to); return same ?? (exact ? null : single(l.filter((v) => v.endOn >= x.from && v.endOn <= x.to))); };
  const sum = (metrics: string[], w: Range, method: string) => { const got = metrics.flatMap((k) => rows.find((v) => v.metric === k && v.basis === 'periodo' && v.startOn === w.from && v.endOn === w.to && v.method === method) ?? []); return got.length ? got.reduce((n, v) => n + v.value, 0) : null; };
  const period = (metrics: string[], x: Range, base?: string) => { const w = windowOf(base ? [base] : metrics, x); if (!w) return null; const at = { from: w.startOn, to: w.endOn }, before = prior(at); return { at, now: sum(metrics, at, w.method), old: sum(metrics, before, w.method), nowBase: base ? sum([base], at, w.method) : null, oldBase: base ? sum([base], before, w.method) : null }; };
  /** Quanto cresceu: do último dado antes do período (ou o primeiro dentro dele) até o mais recente. */
  const gain = (metric: string, x: Range) => {
    const end = level(metric, x.to, x.from); if (!end) return null;
    const inside = rows.filter((v) => v.metric === metric && v.basis !== 'periodo' && v.method === end.method && v.endOn >= x.from && v.endOn < end.endOn).sort((p, q) => p.endOn.localeCompare(q.endOn))[0], old = single(rows.filter((v) => v.metric === metric && v.basis !== 'periodo' && v.method === end.method && v.endOn < x.from && v.endOn >= plus(x.from, -7))), first = old ?? inside;
    return first ? { value: end.value - first.value, since: first.endOn, until: end.endOn } : null;
  };
  return (SOCIAL_KPIS[channel] ?? []).map((d): Kpi => {
    const out = (value: number | null, previous: number | null, note: string): Kpi => ({ key: d.key, label: d.label, value, previous, format: d.format ?? 'int', note }), none = out(null, null, 'Ainda sem dado');
    if (d.mode === 'estoque') { const now = level(d.metric![0]!, r.to), old = level(d.metric![0]!, plus(r.from, -1)); return now ? out(now.value, old && old.method === now.method ? old.value : null, `Em ${br(now.endOn)}`) : none; }
    if (d.mode === 'novos' || d.mode === 'acumulado') { const own = d.mode === 'acumulado' ? period(d.metric!, r) : null; if (own?.now != null) return out(own.now, own.old, `${br(own.at.from)} a ${br(own.at.to)}`); const g = gain(d.metric![0]!, r), before = gain(d.metric![0]!, prior(r)); return g ? out(g.value, before?.value ?? null, `${br(g.since)} a ${br(g.until)}`) : out(null, null, 'Precisa de duas coletas'); }
    const p = d.of ? period(d.of[0], r, d.of[1]) : period(d.metric!, r); if (!p) return none;
    return d.of ? out(ratio(p.now, p.nowBase), ratio(p.old, p.oldBase), `${br(p.at.from)} a ${br(p.at.to)}`) : out(p.now, p.old, `${br(p.at.from)} a ${br(p.at.to)}`);
  });
}
export function socialSeries(channel: string, rows: Row[], r: Range): ChannelReport['series'] {
  return (SOCIAL_KPIS[channel] ?? []).filter((d) => d.primary && d.metric).flatMap((d) => {
    const stock = d.mode === 'estoque' || d.mode === 'acumulado', byDay = new Map<string, Row>();
    for (const x of rows.filter((v) => v.metric === d.metric![0] && (stock ? v.basis !== 'periodo' : v.basis === 'periodo') && v.endOn >= r.from && v.endOn <= r.to)) { const old = byDay.get(x.endOn); if (!old || x.method === 'api') byDay.set(x.endOn, x); }
    // Janelas de tamanhos diferentes não formam uma linha comparável.
    const list = [...byDay.values()].sort((a, b) => a.endOn.localeCompare(b.endOn)), days = (x: Row) => span({ from: x.startOn, to: x.endOn }), size = list.at(-1) ? days(list.at(-1)!) : 0, points = list.filter((x) => stock || days(x) === size).map((x) => ({ date: x.endOn, value: x.value }));
    return points.length > 1 ? [{ label: stock || size === 1 ? (d.mode === 'acumulado' ? d.label.replace(' no período', '') + ' (acumulado)' : d.label) : `${d.label} (janela de ${size} dias)`, format: 'int' as const, points }] : [];
  });
}

export async function channelReport(db: DbOrTx, tenantId: string, channel: string, range: Range, profile?: string): Promise<ChannelReport> {
  if (channel === 'search_console' || channel === 'ga4') {
    const [row] = await db.select().from(s.integrations).where(and(eq(s.integrations.tenantId, tenantId), eq(s.integrations.kind, 'ga4'), eq(s.integrations.enabled, true))).limit(1);
    if (!row) return blank(channel, range, 'not_configured', 'Conecte a conta de serviço do Google em Configurações › Integrações.');
    // O Google fecha os números de busca com cerca de três dias de atraso.
    const limit = plus(new Date().toISOString().slice(0, 10), -3), late = channel === 'search_console' && range.to > limit, r = late ? { from: range.from > limit ? plus(limit, -span(range) + 1) : range.from, to: limit } : range;
    return cached([tenantId, channel, r.from, r.to, row.updatedAt.toISOString()].join(':'), () => (channel === 'ga4' ? analytics(row, r) : searchConsole(row, r)).catch(() => blank(channel, r, 'error', channel === 'ga4' ? 'O Google Analytics não respondeu. Confira o acesso da conta de serviço à propriedade.' : 'O Search Console não respondeu. Autorize a conta de serviço na propriedade grupobkt.com.br.')));
  }
  if (channel === 'wordpress') {
    const { wordpress: w } = await marketingDigital(db, tenantId); if (w.status !== 'ready') return blank(channel, range, w.status, w.status === 'error' ? 'O site não respondeu à consulta pública do WordPress.' : 'Informe o endereço do site em Configurações › Integrações.');
    const before = prior(range), inside = (l: { date: string }[], r: Range) => l.filter((p) => p.date >= r.from && p.date <= r.to).length, full = (l: { date: string }[], total: number | null, r: Range) => (total !== null && l.length < total && (l.at(-1)?.date ?? '9') > r.from ? null : inside(l, r)), last = [...w.posts, ...w.cases].map((p) => p.date).sort().at(-1), note = `${br(range.from)} a ${br(range.to)}`;
    return { channel, ...range, status: 'ready', message: null, series: [], kpis: [{ key: 'artigos', label: 'Artigos no ar', value: w.total, previous: null, format: 'int', note: 'Hoje' }, { key: 'cases', label: 'Cases no ar', value: w.caseTotal, previous: null, format: 'int', note: 'Hoje' }, { key: 'novos', label: 'Artigos novos', value: full(w.posts, w.total, range), previous: full(w.posts, w.total, before), format: 'int', note }, { key: 'novos_cases', label: 'Cases novos', value: full(w.cases, w.caseTotal, range), previous: full(w.cases, w.caseTotal, before), format: 'int', note }, { key: 'dias', label: 'Dias sem publicar', value: last ? Math.max(0, span({ from: last, to: new Date().toISOString().slice(0, 10) }) - 1) : null, previous: null, format: 'int', lowerIsBetter: true, note: last ? `Última em ${br(last)}` : 'Sem data' }],
      tables: [{ title: 'Últimos artigos', posts: w.posts }, { title: 'Últimos cases', posts: w.cases }].map((t) => ({ title: t.title, columns: [{ label: 'Título' }, { label: 'Publicado em' }], rows: t.posts.slice(0, 8).map((p) => [p.title, p.date.split('-').reverse().join('/')]), links: t.posts.slice(0, 8).map((p) => p.link) })) };
  }
  if (!SOCIAL_KPIS[channel]) return blank(channel, range, 'empty', 'Este canal não tem indicadores.');
  const own = await db.select({ id: digitalProfiles.id, profileId: digitalProfiles.profileId }).from(digitalProfiles).innerJoin(digitalEntities, eq(digitalEntities.id, digitalProfiles.entityId)).where(and(eq(digitalProfiles.tenantId, tenantId), eq(digitalProfiles.channel, channel), eq(digitalProfiles.active, true), eq(digitalEntities.scope, 'proprio')));
  const chosen = own.find((p) => p.id === profile) ?? own[0], names = chosen ? [chosen.id, chosen.profileId].filter((x): x is string => !!x) : [];
  const rows = await db.select().from(m).where(and(eq(m.tenantId, tenantId), eq(m.channel, channel), eq(m.scope, 'proprio'), names.length ? or(...names.map((n) => eq(m.profile, n))) : undefined, gte(m.endOn, prior(prior(range)).from), lte(m.endOn, range.to))).limit(5000);
  if (!names.length && new Set(rows.map((x) => x.profile)).size > 1) return blank(channel, range, 'empty', 'Há mais de um perfil com dados. Cadastre o perfil oficial da marca para escolher qual mostrar.');
  const posts = await db.select({ title: e.title, on: e.publishedOn, link: e.link, classification: e.classification }).from(e).where(and(eq(e.tenantId, tenantId), eq(e.kind, 'editorial'), eq(e.state, 'publicado'), eq(e.channel, channel), isNotNull(e.publishedOn), gte(e.publishedOn, range.from), lte(e.publishedOn, range.to))).orderBy(desc(e.publishedOn)).limit(50);
  const kpis = socialKpis(channel, rows, range), any = kpis.some((k) => k.value !== null);
  return { channel, ...range, status: any ? 'ready' : 'empty', message: any ? null : chosen ? 'Nenhum indicador recebido neste período. Conecte a conta oficial ou registre os números do relatório da rede.' : 'Cadastre o perfil oficial da marca neste canal para começar.', kpis, series: socialSeries(channel, rows, range), tables: posts.length ? [{ title: 'Publicado no período pelo calendário', columns: [{ label: 'Conteúdo' }, { label: 'Data' }], rows: posts.map((p) => [p.title, p.on!.split('-').reverse().join('/')]), links: posts.map((p) => p.link) }] : [] };
}
