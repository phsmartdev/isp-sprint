import { and, asc, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { auditSite, SEO_WEIGHTS, type LabScore } from '@isp/domain';
import type { DB, DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { seoAudits, seoIssues, seoPages, seoRuns, seoSites, seoSpeed } from '../db/seo';
import { collectIndex, collectSearch, collectSpeed, collectVisits, SourceError, type Site } from './seoSources';
import { crawlSite, type CrawlResult, type Known } from './siteCrawler';
import { certificateDays, safeGet, UnsafeUrl, type Getter } from './safeFetch';

export const SEO_SOURCES = { busca: 'Search Console', visitas: 'Google Analytics', auditoria: 'Auditoria do site', prioritarias: 'Páginas importantes', indexacao: 'Indexação no Google', velocidade: 'PageSpeed e CrUX' } as const;
export type SeoSource = keyof typeof SEO_SOURCES;
/** Horário de Brasília: coletas diárias de madrugada; auditoria e velocidade uma vez por semana, no domingo. */
const PLAN: Record<SeoSource, { hour: number; weekday?: number }> = { busca: { hour: 5 }, visitas: { hour: 5 }, prioritarias: { hour: 6 }, indexacao: { hour: 6 }, auditoria: { hour: 3, weekday: 0 }, velocidade: { hour: 4, weekday: 0 } };
export function nextRun(source: SeoSource, from = new Date()) { const p = PLAN[source], d = new Date(from); d.setUTCMinutes(0, 0, 0); do d.setUTCHours(d.getUTCHours() + 1); while (d.getUTCHours() !== (p.hour + 3) % 24 || (p.weekday !== undefined && new Date(d.getTime() - 3 * 3600_000).getUTCDay() !== p.weekday)); return d; }
const HOLD = 40 * 60_000;

/** O domínio já ligado no Google ou no WordPress vira o primeiro domínio de SEO, sem novo cadastro. */
export async function ensureSites(db: DbOrTx, tenantId: string) {
  let sites = await db.select().from(seoSites).where(eq(seoSites.tenantId, tenantId)).orderBy(asc(seoSites.createdAt));
  if (!sites.length) { const [has] = await db.select({ id: s.integrations.kind }).from(s.integrations).where(and(eq(s.integrations.tenantId, tenantId), eq(s.integrations.enabled, true), inArray(s.integrations.kind, ['ga4', 'wordpress']))).limit(1); if (has) { await db.insert(seoSites).values({ tenantId, host: 'grupobkt.com.br', brand: 'BKT', scProperty: 'sc-domain:grupobkt.com.br', important: ['/'] }).onConflictDoNothing(); sites = await db.select().from(seoSites).where(eq(seoSites.tenantId, tenantId)).orderBy(asc(seoSites.createdAt)); } }
  for (const x of sites) if (x.active) await queueAll(db, x.id); return sites;
}
/** Primeira vez: a auditoria vem antes de indexação e velocidade, que dependem da lista de páginas. */
export async function queueAll(db: DbOrTx, siteId: string) { const now = Date.now(); await db.insert(seoRuns).values((Object.keys(SEO_SOURCES) as SeoSource[]).map((source) => ({ siteId, source, nextAt: source === 'prioritarias' ? nextRun(source) : new Date(now + (['indexacao', 'velocidade'].includes(source) ? 60_000 : 0)) }))).onConflictDoNothing(); }
export async function requestRun(db: DbOrTx, siteId: string, sources: SeoSource[]) { await queueAll(db, siteId); await db.update(seoRuns).set({ nextAt: new Date() }).where(and(eq(seoRuns.siteId, siteId), inArray(seoRuns.source, sources))); }

const pageRow = (siteId: string, p: CrawlResult['pages'][number]) => ({ siteId, path: p.facts.path, facts: p.facts, type: p.type, publishedOn: p.publishedOn, modifiedOn: p.modifiedOn, etag: p.etag, lastModified: p.lastModified, checkedAt: new Date() });
async function savePages(tx: DbOrTx, siteId: string, pages: CrawlResult['pages']) { for (let i = 0; i < pages.length; i += 200) await tx.insert(seoPages).values(pages.slice(i, i + 200).map((p) => pageRow(siteId, p))).onConflictDoUpdate({ target: [seoPages.siteId, seoPages.path], set: { facts: sql`excluded.facts`, type: sql`excluded.type`, publishedOn: sql`coalesce(excluded.published_on, ${seoPages.publishedOn})`, modifiedOn: sql`coalesce(excluded.modified_on, ${seoPages.modifiedOn})`, etag: sql`excluded.etag`, lastModified: sql`excluded.last_modified`, checkedAt: sql`excluded.checked_at` } }); }
const knownOf = async (db: DB, siteId: string) => new Map<string, Known>((await db.select().from(seoPages).where(eq(seoPages.siteId, siteId))).map((p) => [p.path, p]));
/** Última medição de laboratório de cada página nos últimos 45 dias. */
async function labScores(db: DbOrTx, siteId: string): Promise<LabScore[]> {
  const rows = await db.selectDistinctOn([seoSpeed.path, seoSpeed.device], { path: seoSpeed.path, device: seoSpeed.device, score: seoSpeed.score }).from(seoSpeed).where(and(eq(seoSpeed.siteId, siteId), eq(seoSpeed.source, 'laboratorio'), sql`${seoSpeed.day} >= current_date - 45`)).orderBy(seoSpeed.path, seoSpeed.device, sql`${seoSpeed.day} desc`), m = new Map<string, LabScore>();
  for (const r of rows) { const l = m.get(r.path) ?? { path: r.path, mobile: null, desktop: null }; if (r.device === 'celular') l.mobile = r.score; else l.desktop = r.score; m.set(r.path, l); } return [...m.values()];
}
/** Problema visto de novo mantém a data em que apareceu; o que sumiu numa página verificada vira resolvido. */
async function syncIssues(tx: DbOrTx, siteId: string, findings: { code: string; path: string; evidence: string }[], checked: Set<string> | null) {
  const old = await tx.select().from(seoIssues).where(eq(seoIssues.siteId, siteId)), key = (x: { code: string; path: string }) => x.code + '\u0000' + x.path, was = new Map(old.map((o) => [key(o), o])), now = new Set(findings.map(key)), at = new Date();
  for (const f of findings) { const o = was.get(key(f)); if (!o) await tx.insert(seoIssues).values({ siteId, ...f }); else await tx.update(seoIssues).set({ evidence: f.evidence, lastSeenAt: at, ...(o.state === 'resolvido' ? { state: 'aberto' as const, resolvedAt: null, reopened: o.reopened + 1 } : {}) }).where(eq(seoIssues.id, o.id)); }
  const gone = old.filter((o) => o.state === 'aberto' && !now.has(key(o)) && (!checked || checked.has(o.path))).map((o) => o.id); if (gone.length) await tx.update(seoIssues).set({ state: 'resolvido', resolvedAt: at }).where(inArray(seoIssues.id, gone));
}
export type Net = { get: Getter; cert: (host: string) => Promise<number | null>; pauseMs?: number };
const NET: Net = { get: safeGet, cert: certificateDays };
export async function auditNow(db: DB, site: Site, net: Net = NET): Promise<string> {
  const r = await crawlSite({ host: site.host, get: net.get, pauseMs: net.pauseMs, known: await knownOf(db, site.id), externals: 60 }), home = r.pages.find((p) => p.facts.path === '/'); if (!home || (home.facts.status === 0 && r.pages.length === 1)) throw new SourceError('fonte', 'O site não respondeu ao rastreador.');
  const states = await db.select({ path: seoPages.path, state: seoPages.indexState }).from(seoPages).where(and(eq(seoPages.siteId, site.id), sql`${seoPages.indexState} is not null and ${seoPages.inspectedAt} > now() - interval '30 days'`)), weights = site.weights ?? SEO_WEIGHTS, checked = r.pages.filter((p) => !p.facts.blocked);
  const { findings, score } = auditSite(r.pages.map((p) => p.facts), { hasSitemap: r.hasSitemap, hasRobots: r.hasRobots, httpsRedirect: r.httpsRedirect, certificateDays: await net.cert(site.host), brokenExternal: r.brokenExternal, indexed: new Map(states.map((x) => [x.path, x.state === 'sim'])), important: new Set(['/', ...site.important]), known: r.known }, await labScores(db, site.id), weights);
  await db.transaction(async (tx) => {
    await savePages(tx, site.id, r.pages); const seen = r.pages.map((p) => p.facts.path);
    // Só numa varredura completa dá para dizer que uma página deixou de existir no site.
    if (!r.limited && seen.length) await tx.delete(seoPages).where(and(eq(seoPages.siteId, site.id), sql`not (${seoPages.path} = any(${sql.param(seen)}::text[]))`));
    await syncIssues(tx, site.id, findings, r.limited ? new Set([...seen, '']) : null);
    const issues: Record<string, number> = {}; for (const f of findings) issues[f.code] = (issues[f.code] ?? 0) + 1; await tx.insert(seoAudits).values({ siteId: site.id, score: score.total, areas: score.areas, weights, pagesChecked: checked.length, pagesKnown: Math.max(r.known, checked.length), issues });
  }); return `${checked.length} de ${Math.max(r.known, checked.length)} páginas`;
}
/** Conferência diária das páginas importantes: só o que dá para afirmar olhando a página sozinha. */
const ALONE = ['fora_do_ar', 'nao_encontrada', 'noindex', 'laco', 'titulo_ausente', 'misto'];
export async function checkImportant(db: DB, site: Site, net: Net = NET): Promise<string> {
  const paths = [...new Set(['/', ...site.important])].slice(0, 30), r = await crawlSite({ host: site.host, get: net.get, pauseMs: net.pauseMs, only: paths, known: await knownOf(db, site.id) }), { findings } = auditSite(r.pages.map((p) => p.facts), { hasSitemap: null, hasRobots: null, httpsRedirect: null, certificateDays: null, brokenExternal: null, indexed: new Map(), important: new Set(paths), known: paths.length }, []);
  await db.transaction(async (tx) => { await savePages(tx, site.id, r.pages); const old = await tx.select().from(seoIssues).where(and(eq(seoIssues.siteId, site.id), inArray(seoIssues.code, ALONE), inArray(seoIssues.path, paths))), at = new Date(); for (const f of findings.filter((x) => ALONE.includes(x.code))) { const o = old.find((x) => x.code === f.code && x.path === f.path); if (!o) await tx.insert(seoIssues).values({ siteId: site.id, ...f }); else await tx.update(seoIssues).set({ evidence: f.evidence, lastSeenAt: at, ...(o.state === 'resolvido' ? { state: 'aberto' as const, resolvedAt: null, reopened: o.reopened + 1 } : {}) }).where(eq(seoIssues.id, o.id)); } const gone = old.filter((o) => o.state === 'aberto' && !findings.some((f) => f.code === o.code && f.path === o.path)).map((o) => o.id); if (gone.length) await tx.update(seoIssues).set({ state: 'resolvido', resolvedAt: at }).where(inArray(seoIssues.id, gone)); });
  return `${r.pages.length} páginas`;
}

/** Reserva uma coleta vencida. Com `running_until`, duas instâncias ou dois cliques nunca rodam a mesma juntos. */
async function claim(db: DB, tenantId?: string) {
  const now = new Date(), [row] = await db.select({ siteId: seoRuns.siteId, source: seoRuns.source, site: seoSites }).from(seoRuns).innerJoin(seoSites, eq(seoSites.id, seoRuns.siteId)).where(and(eq(seoSites.active, true), lte(seoRuns.nextAt, now), or(isNull(seoRuns.runningUntil), lt(seoRuns.runningUntil, now)), tenantId ? eq(seoSites.tenantId, tenantId) : undefined, sql`not exists (select 1 from tenant_modules m where m.tenant_id = ${seoSites.tenantId} and m.module = 'marketing' and (not m.enabled or m.disabled_features && array['marketing.digital','marketing.seo'])) and exists (select 1 from tenant_modules m where m.tenant_id = ${seoSites.tenantId} and m.module = 'marketing')`)).orderBy(asc(seoRuns.nextAt), sql`array_position(array['busca','visitas','auditoria','prioritarias','indexacao','velocidade'], ${seoRuns.source})`).limit(1);
  if (!row) return null; const [ok] = await db.update(seoRuns).set({ runningUntil: new Date(now.getTime() + HOLD), lastAttemptAt: now }).where(and(eq(seoRuns.siteId, row.siteId), eq(seoRuns.source, row.source), or(isNull(seoRuns.runningUntil), lt(seoRuns.runningUntil, now)))).returning({ f: seoRuns.failures }); return ok ? { ...row, source: row.source as SeoSource, failures: ok.f } : null;
}
const JOBS: Record<SeoSource, (db: DB, site: Site, net?: Net) => Promise<string | null>> = { busca: (db, x) => collectSearch(db, x), visitas: (db, x) => collectVisits(db, x), indexacao: (db, x) => collectIndex(db, x), velocidade: (db, x) => collectSpeed(db, x), auditoria: auditNow, prioritarias: checkImportant };
/** Uma coleta por vez. A falha de uma fonte só adia a própria fonte, e o último dado bom continua na tela. */
export async function runSeoOnce(db: DB, tenantId?: string, net?: Net): Promise<SeoSource | null> {
  const job = await claim(db, tenantId); if (!job) return null; const at = and(eq(seoRuns.siteId, job.siteId), eq(seoRuns.source, job.source));
  try { const detail = await JOBS[job.source](db, job.site, net); await db.update(seoRuns).set({ runningUntil: null, lastSuccessAt: new Date(), lastError: null, errorKind: null, failures: 0, detail, nextAt: nextRun(job.source) }).where(at); }
  catch (e) { const known = e instanceof SourceError ? e : e instanceof UnsafeUrl ? new SourceError('config', 'O endereço do site leva a uma rede interna do servidor. O rastreador só lê o site pela internet.') : job.source === 'auditoria' || job.source === 'prioritarias' ? new SourceError('fonte', 'O site não respondeu ao rastreador.') : new SourceError('coleta', 'A coleta falhou. O último dado bom foi mantido.'), failures = job.failures + 1, daily = nextRun(job.source); const wait = ['config', 'credencial'].includes(known.kind) ? daily : new Date(Math.min(daily.getTime(), Date.now() + Math.min(12, 0.5 * 2 ** (failures - 1)) * 3600_000)); await db.update(seoRuns).set({ runningUntil: null, lastError: known.message, errorKind: known.kind, failures, nextAt: wait }).where(at); if (!(e instanceof SourceError || e instanceof UnsafeUrl)) console.error('seo', job.source, e instanceof Error ? e.message.slice(0, 300) : 'erro'); }
  return job.source;
}
export function startSeoWorker(db: DB, log: { error: (o: object, m: string) => void }) {
  let busy = false; const tick = async () => { if (busy) return; busy = true; try { for (const t of await db.selectDistinct({ id: s.integrations.tenantId }).from(s.integrations).where(and(eq(s.integrations.enabled, true), inArray(s.integrations.kind, ['ga4', 'wordpress'])))) await ensureSites(db, t.id); for (let i = 0; i < 12 && (await runSeoOnce(db)); i++); } catch { log.error({}, 'seo worker failed'); } finally { busy = false; } };
  const timer = setInterval(() => void tick(), 30_000); timer.unref(); void tick(); return () => clearInterval(timer);
}


