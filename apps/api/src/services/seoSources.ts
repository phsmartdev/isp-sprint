import { and, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB, DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { seoPages, seoQueryPages, seoSearch, seoSites, seoSpeed, seoVisits } from '../db/seo';
import { ga4Property, getToken, searchProperty } from './digitalMarketing';
import { decryptSecret } from './email';
import { pathOf } from './siteCrawler';

export type Site = typeof seoSites.$inferSelect;
type Kind = 'config' | 'credencial' | 'quota' | 'fonte' | 'coleta';
/** Erro com causa: a tela diz o que fazer em vez de mostrar uma falha genérica. */
export class SourceError extends Error { constructor(public kind: Kind, message: string) { super(message); } }
const plus = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
export const utcToday = () => new Date().toISOString().slice(0, 10);
const integration = async (db: DbOrTx, tenantId: string, kind: 'ga4' | 'pagespeed') => { const [r] = await db.select().from(s.integrations).where(and(eq(s.integrations.tenantId, tenantId), eq(s.integrations.kind, kind), eq(s.integrations.enabled, true))).limit(1); return r ?? null; };
async function google(db: DbOrTx, tenantId: string, scope?: string) {
  const row = await integration(db, tenantId, 'ga4'); if (!row) throw new SourceError('config', 'Conecte a conta de serviço do Google em Configurações › Integrações.');
  try { return { row, token: await getToken(row, scope) }; } catch { throw new SourceError('credencial', 'O Google recusou a conta de serviço. Confira o e-mail e a chave em Configurações › Integrações.'); }
}
const propertyOf = async (db: DbOrTx, site: Site, g: { row: typeof s.integrations.$inferSelect; token: string }) => { const p = await searchProperty(g.row, g.token, site.host, site.scProperty); if (p !== site.scProperty) await db.update(seoSites).set({ scProperty: p }).where(eq(seoSites.id, site.id)); return p; };
async function post(url: string, token: string, body: unknown, name: string) {
  let res: Response; try { res = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000), headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw new SourceError('fonte', `${name} não respondeu. A coleta tenta de novo sozinha.`); }
  if (res.ok) return res.json() as Promise<unknown>;
  if (res.status === 401) throw new SourceError('credencial', `${name} recusou o acesso. Renove a chave em Configurações › Integrações.`);
  if (res.status === 403) { const t = await res.text().catch(() => ''); if (/quota|rateLimit/i.test(t)) throw new SourceError('quota', `O limite de consultas do ${name} acabou por agora.`); throw new SourceError('credencial', name === 'Search Console' ? 'A conta de serviço não tem acesso a este domínio, ou a Search Console API está desligada no Google Cloud. Adicione o e-mail da conta em Search Console › Configurações › Usuários.' : 'A conta de serviço não tem acesso à propriedade do Google Analytics.'); }
  if (res.status === 429) throw new SourceError('quota', `O limite de consultas do ${name} acabou por agora.`);
  throw new SourceError('fonte', `${name} respondeu com erro ${res.status}.`);
}
async function insertAll<T extends Record<string, unknown>>(tx: DbOrTx, table: typeof seoSearch | typeof seoVisits | typeof seoQueryPages, rows: T[]) { for (let i = 0; i < rows.length; i += 1000) await tx.insert(table).values(rows.slice(i, i + 1000) as never); }

// ------------------------------------------------------------------ Search Console
const Sc = z.object({ rows: z.array(z.object({ keys: z.array(z.string()), clicks: z.number(), impressions: z.number(), position: z.number() })).optional().default([]) });
const DEVICE: Record<string, string> = { MOBILE: 'celular', DESKTOP: 'computador', TABLET: 'tablet', mobile: 'celular', desktop: 'computador', tablet: 'tablet' };
type SearchRow = typeof seoSearch.$inferInsert;
export function foldSearch(site: Site, kind: 'total' | 'query' | 'page', rows: z.infer<typeof Sc>['rows']): SearchRow[] {
  const m = new Map<string, SearchRow>(), at = kind === 'total' ? 1 : 2;
  for (const r of rows) {
    const day = r.keys[0]!, key = kind === 'total' ? '' : kind === 'page' ? pathOf(r.keys[1]!, site.host) : r.keys[1]!.slice(0, 300), device = DEVICE[r.keys[at]!] ?? 'outro', country = r.keys[at + 1] === 'bra' ? 'bra' : 'outros'; if (key === null) continue;
    const id = [day, key, device, country].join('\u0000'), o = m.get(id); if (o) { o.clicks += r.clicks; o.impressions += r.impressions; o.positionSum += r.position * r.impressions; } else m.set(id, { siteId: site.id, kind, day, key, device, country, clicks: r.clicks, impressions: r.impressions, positionSum: r.position * r.impressions });
  }
  return [...m.values()];
}
/** Primeira vez: 16 meses, o máximo que o Google guarda. Depois, só os últimos dez dias, que ele ainda corrige. */
export async function collectSearch(db: DB, site: Site): Promise<string> {
  const g = await google(db, site.tenantId, 'https://www.googleapis.com/auth/webmasters.readonly'), { token } = g, url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(await propertyOf(db, site, g))}/searchAnalytics/query`, end = plus(utcToday(), -1);
  const ask = async (from: string, to: string, dimensions: string[], max = 8) => { const all: z.infer<typeof Sc>['rows'] = []; for (let i = 0; i < max; i++) { const { rows } = Sc.parse(await post(url, token, { startDate: from, endDate: to, dimensions, rowLimit: 25_000, startRow: i * 25_000, dataState: 'final' }, 'Search Console')); all.push(...rows); if (rows.length < 25_000) break; } return all; };
  // Meses antigos entram um a um: se a coleta parar no meio, continua do mais antigo que falta.
  const [{ first }] = (await db.select({ first: sql<string | null>`min(${seoSearch.day})` }).from(seoSearch).where(and(eq(seoSearch.siteId, site.id), eq(seoSearch.kind, 'total')))) as [{ first: string | null }];
  const windows: [string, string][] = [[plus(end, first ? -10 : -29), end]], floor = plus(end, -485); let back = first && first < windows[0]![0] ? first : windows[0]![0]; const [run] = await db.execute<{ d: string | null }>(sql`select detail as d from seo_runs where site_id = ${site.id} and source = 'busca'`).then((r) => r.rows); if (run?.d !== 'historico_completo') while (back > floor) { const from = plus(back, -30) < floor ? floor : plus(back, -30); windows.push([from, plus(back, -1)]); back = from; }
  for (const [from, to] of windows) {
    const total = foldSearch(site, 'total', await ask(from, to, ['date', 'device', 'country'])), query = foldSearch(site, 'query', await ask(from, to, ['date', 'query', 'device', 'country'])), page = foldSearch(site, 'page', await ask(from, to, ['date', 'page', 'device', 'country']));
    await db.transaction(async (tx) => { await tx.delete(seoSearch).where(and(eq(seoSearch.siteId, site.id), gte(seoSearch.day, from), lte(seoSearch.day, to))); await insertAll(tx, seoSearch, [...total, ...query, ...page]); });
  }
  const pairs = await ask(plus(end, -27), end, ['query', 'page'], 1), m = new Map<string, { q: string; p: string; c: number; i: number; s: number }>();
  for (const r of pairs) { const p = pathOf(r.keys[1]!, site.host); if (!p) continue; const q = r.keys[0]!.slice(0, 300), id = q + '\u0000' + p, o = m.get(id) ?? { q, p, c: 0, i: 0, s: 0 }; o.c += r.clicks; o.i += r.impressions; o.s += r.position * r.impressions; m.set(id, o); }
  await db.transaction(async (tx) => { await tx.delete(seoQueryPages).where(eq(seoQueryPages.siteId, site.id)); await insertAll(tx, seoQueryPages, [...m.values()].filter((x) => x.i).map((x) => ({ siteId: site.id, query: x.q, path: x.p, clicks: x.c, impressions: x.i, position: x.s / x.i }))); });
  // O detalhe por busca e página fica 17 meses, o bastante para comparar um ano com outro; os totais ficam para sempre.
  await db.delete(seoSearch).where(and(eq(seoSearch.siteId, site.id), inArray(seoSearch.kind, ['query', 'page']), lt(seoSearch.day, plus(end, -520))));
  return 'historico_completo';
}

// ------------------------------------------------------------------ Google Analytics: só visitas vindas da busca orgânica
const Ga = z.object({ rowCount: z.number().optional().default(0), rows: z.array(z.object({ dimensionValues: z.array(z.object({ value: z.string() })), metricValues: z.array(z.object({ value: z.coerce.number() })) })).optional().default([]) });
export async function collectVisits(db: DB, site: Site): Promise<string | null> {
  const { row, token } = await google(db, site.tenantId), end = plus(utcToday(), -1), bare = site.host.replace(/^www\./, ''); let property: string; try { property = ga4Property(row.config.propertyId ?? ''); } catch { throw new SourceError('config', 'Informe o ID da propriedade do Google Analytics em Configurações › Integrações.'); }
  const [{ n }] = (await db.select({ n: sql<number>`count(*)::int` }).from(seoVisits).where(eq(seoVisits.siteId, site.id))) as [{ n: number }], from = plus(end, n ? -4 : -400), rows: (typeof seoVisits.$inferInsert)[] = [];
  const dimensionFilter = { andGroup: { expressions: [{ filter: { fieldName: 'hostName', inListFilter: { values: [bare, 'www.' + bare], caseSensitive: false } } }, { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { value: 'Organic Search' } } }] } };
  for (const [kind, extra] of [['total', []], ['page', ['landingPage']], ['region', ['region']]] as const) {
    const m = new Map<string, typeof seoVisits.$inferInsert>();
    for (let offset = 0; offset < 500_000; offset += 100_000) {
      const d = Ga.parse(await post(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`, token, { dateRanges: [{ startDate: from, endDate: end }], metrics: [{ name: 'sessions' }, { name: 'keyEvents' }], dimensions: ['date', 'deviceCategory', ...extra].map((name) => ({ name })), dimensionFilter, limit: '100000', offset: String(offset) }, 'Google Analytics'));
      for (const r of d.rows) { const [day, dev, raw] = r.dimensionValues.map((v) => v.value), key = kind === 'total' ? '' : kind === 'page' ? pathOf(raw || '/', site.host, `https://${site.host}/`) ?? '(não identificada)' : !raw || raw === '(not set)' ? 'Não identificado' : raw.replace(/^State of /, '').slice(0, 100), iso = day!.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3'), device = DEVICE[dev!] ?? 'outro', id = iso + '\u0000' + key + '\u0000' + device, o = m.get(id), a = r.metricValues[0]?.value ?? 0, b = r.metricValues[1]?.value ?? 0; if (o) { o.sessions += a; o.conversions += b; } else m.set(id, { siteId: site.id, kind, day: iso, key, device, sessions: a, conversions: b }); }
      if (d.rows.length < 100_000) break;
    }
    rows.push(...m.values());
  }
  await db.transaction(async (tx) => { await tx.delete(seoVisits).where(and(eq(seoVisits.siteId, site.id), gte(seoVisits.day, from), lte(seoVisits.day, end))); await insertAll(tx, seoVisits, rows); }); return null;
}

// ------------------------------------------------------------------ inspeção de URL (indexação confirmada pelo Google)
const Inspect = z.object({ inspectionResult: z.object({ indexStatusResult: z.object({ verdict: z.string().optional(), coverageState: z.string().optional() }).optional() }) });
export async function collectIndex(db: DB, site: Site, max = 60): Promise<string> {
  const g = await google(db, site.tenantId, 'https://www.googleapis.com/auth/webmasters.readonly'), { token } = g, property = await propertyOf(db, site, g);
  const list = await db.select({ path: seoPages.path }).from(seoPages).where(and(eq(seoPages.siteId, site.id), sql`(${seoPages.facts}->>'status')::int = 200`, sql`(${seoPages.facts}->>'html')::boolean`)).orderBy(sql`(${seoPages.path} in (select unnest(important) from seo_sites where id = ${site.id})) and coalesce(${seoPages.inspectedAt} < now() - interval '1 day', true) desc, ${seoPages.inspectedAt} asc nulls first`).limit(max); let done = 0;
  for (const p of list) {
    try { const r = Inspect.parse(await post('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', token, { inspectionUrl: `https://${site.host}${encodeURI(p.path)}`, siteUrl: property, languageCode: 'pt-BR' }, 'Search Console')).inspectionResult.indexStatusResult; if (r?.verdict && r.verdict !== 'VERDICT_UNSPECIFIED') { await db.update(seoPages).set({ indexState: r.verdict === 'PASS' ? 'sim' : 'nao', indexDetail: r.coverageState?.slice(0, 200) ?? null, inspectedAt: new Date() }).where(and(eq(seoPages.siteId, site.id), eq(seoPages.path, p.path))); done++; } }
    catch (e) { if (done && e instanceof SourceError && e.kind === 'quota') break; throw e; }
  }
  return `${done} páginas conferidas`;
}

// ------------------------------------------------------------------ PageSpeed (laboratório) e CrUX (visitas reais)
const Num = z.object({ numericValue: z.number().optional(), score: z.number().nullable().optional(), title: z.string().optional(), displayValue: z.string().optional(), details: z.object({ type: z.string().optional(), overallSavingsMs: z.number().optional() }).passthrough().optional() }).passthrough();
const Field = z.object({ metrics: z.record(z.string(), z.object({ percentile: z.number() }).passthrough()).optional() }).passthrough();
const Psi = z.object({ lighthouseResult: z.object({ categories: z.object({ performance: z.object({ score: z.number().nullable() }).optional() }), audits: z.record(z.string(), Num) }), originLoadingExperience: Field.optional() });
async function psi(key: string, url: string, strategy: 'mobile' | 'desktop') {
  const u = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed'); u.search = new URLSearchParams({ url, strategy, category: 'performance', locale: 'pt-BR' }).toString(); let res: Response;
  // A chave vai no cabeçalho para não aparecer em registros de endereço.
  try { res = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(90_000), headers: { 'X-Goog-Api-Key': key } }); } catch { throw new SourceError('fonte', 'O PageSpeed não respondeu a tempo.'); }
  if (res.ok) return Psi.parse(await res.json()); if (res.status === 429) throw new SourceError('quota', 'O limite de consultas do PageSpeed acabou por agora.'); if (res.status === 400 || res.status === 403) { const t = await res.text().catch(() => ''); if (/API.?key|API_KEY|PERMISSION|SERVICE_DISABLED|has not been used/i.test(t)) throw new SourceError('credencial', 'O Google recusou a chave do PageSpeed. Confira se a PageSpeed Insights API está habilitada.'); }
  throw new SourceError('fonte', `O PageSpeed respondeu com erro ${res.status}.`);
}
export function readPsi(d: z.infer<typeof Psi>) {
  const a = d.lighthouseResult.audits, v = (k: string) => a[k]?.numericValue ?? null, f = d.originLoadingExperience?.metrics, p = (k: string, by = 1) => (f?.[k] ? f[k]!.percentile * by : null), score = d.lighthouseResult.categories.performance?.score;
  const tips = Object.values(a).filter((x) => (x.details?.overallSavingsMs ?? 0) >= 100 && (x.score ?? 1) < 0.9).sort((x, y) => (y.details!.overallSavingsMs ?? 0) - (x.details!.overallSavingsMs ?? 0)).slice(0, 5).map((x) => ({ title: (x.title ?? '').slice(0, 160), saving: `${((x.details!.overallSavingsMs ?? 0) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s` }));
  const weight = a['total-byte-weight']; if (weight?.numericValue && weight.numericValue > 2_500_000) tips.push({ title: 'A página é pesada', saving: `${(weight.numericValue / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB no total` });
  return { lab: { score: score == null ? null : Math.round(score * 100), lcp: v('largest-contentful-paint'), inp: null, cls: v('cumulative-layout-shift'), fcp: v('first-contentful-paint'), ttfb: v('server-response-time'), tips }, field: f && Object.keys(f).length ? { score: null, lcp: p('LARGEST_CONTENTFUL_PAINT_MS'), inp: p('INTERACTION_TO_NEXT_PAINT'), cls: p('CUMULATIVE_LAYOUT_SHIFT_SCORE', 0.01), fcp: p('FIRST_CONTENTFUL_PAINT_MS'), ttfb: p('EXPERIMENTAL_TIME_TO_FIRST_BYTE'), tips: [] } : null };
}
export async function collectSpeed(db: DB, site: Site, max = 12): Promise<string> {
  const row = await integration(db, site.tenantId, 'pagespeed'), key = row?.secrets.apiKey ? decryptSecret(row.secrets.apiKey) : null; if (!key) throw new SourceError('config', 'Cadastre a chave gratuita do PageSpeed em Configurações › Integrações para medir a velocidade.');
  const top = await db.select({ path: seoPages.path }).from(seoPages).leftJoin(seoVisits, and(eq(seoVisits.siteId, seoPages.siteId), eq(seoVisits.kind, 'page'), eq(seoVisits.key, seoPages.path), gte(seoVisits.day, plus(utcToday(), -30)))).where(and(eq(seoPages.siteId, site.id), sql`(${seoPages.facts}->>'status')::int = 200`)).groupBy(seoPages.path).orderBy(sql`coalesce(sum(${seoVisits.sessions}),0) desc`).limit(max);
  const paths = [...new Set(['/', ...site.important, ...top.map((t) => t.path)])].slice(0, max), day = utcToday(); let ok = 0, last: unknown = null;
  for (const path of paths) for (const device of ['celular', 'computador'] as const) try {
    const r = readPsi(await psi(key, `https://${site.host}${encodeURI(path)}`, device === 'celular' ? 'mobile' : 'desktop')), put = async (at: string, source: 'campo' | 'laboratorio', v: typeof r.lab) => { const set = { score: v.score, lcp: v.lcp, inp: v.inp, cls: v.cls, fcp: v.fcp, ttfb: v.ttfb, tips: v.tips }; await db.insert(seoSpeed).values({ siteId: site.id, path: at, device, source, day, ...set }).onConflictDoUpdate({ target: [seoSpeed.siteId, seoSpeed.path, seoSpeed.device, seoSpeed.source, seoSpeed.day], set }); };
    await put(path, 'laboratorio', r.lab); if (r.field) await put('', 'campo', r.field as typeof r.lab); ok++;
  } catch (e) { if (e instanceof SourceError && e.kind !== 'fonte') { if (!ok) throw e; last = e; break; } last = e; }
  if (!ok) throw last instanceof SourceError ? last : new SourceError('fonte', 'O PageSpeed não conseguiu medir as páginas.'); return `${ok} medições`;
}
export async function testPageSpeed(row: { enabled: boolean; secrets: Record<string, string | null | undefined> }) {
  const key = row.secrets.apiKey ? decryptSecret(row.secrets.apiKey) : null; if (!key) return { ok: false, message: 'Salve a chave antes de testar.' };
  try { const r = readPsi(await psi(key, 'https://grupobkt.com.br/', 'mobile')); return { ok: true, message: `Chave aceita. A página inicial tirou ${r.lab.score ?? '—'} no celular${r.field ? ', com dados de visitas reais' : '; o Google ainda não tem visitas reais suficientes'}.` }; } catch (e) { return { ok: false, message: e instanceof SourceError ? e.message : 'Não foi possível testar agora.' }; }
}
