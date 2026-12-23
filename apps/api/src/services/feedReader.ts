import { Parser } from 'htmlparser2';
import { canonicalUrl, realUrl } from '@isp/domain';
import { UnsafeUrl, type Getter, type Got } from './safeFetch';
import { parseRobots, type Robots } from './siteCrawler';

export const READER = 'BKT-RevOps/1.0 (monitoramento de mencoes; +https://grupobkt.com.br)';
export type FeedItem = { url: string; key: string; title: string; text: string; publishedAt: Date | null };
const squash = (t: string) => t.replace(/[\u200b-\u200d\ufeff]/g, '').replace(/[^\S\n]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
const BLOCK = /^(p|div|br|li|h[1-6]|blockquote|section|article|td|tr|figcaption)$/;
/** HTML para texto. Nada é executado; menus, rodapés e blocos de "leia também" ficam de fora. */
export function plainText(html: string, onlyArticle = false): string {
  const all: string[] = [], art: string[] = []; let mute = 0, inside = 0; const MUTE = new Set(['script', 'style', 'noscript', 'nav', 'header', 'footer', 'aside', 'form', 'template', 'svg', 'iframe', 'button']), stack: boolean[] = [];
  const p = new Parser({
    onopentag(n, a) { const off = MUTE.has(n) || /\b(related|relacionad|leia-?tamb|sidebar|share|breadcrumb|comments?|newsletter|widget|menu|tags?-)/i.test(`${a.class ?? ''} ${a.id ?? ''}`); if (!/^(br|img|hr|input|meta|link|source|wbr)$/.test(n)) { stack.push(off); if (off) mute++; } if (n === 'article' || n === 'main' || a.itemprop === 'articleBody' || /\b(entry-content|post-content|article-body|materia|single-content)\b/i.test(a.class ?? '')) inside++; if (BLOCK.test(n) && !mute) { all.push('\n'); art.push('\n'); } },
    ontext(t) { if (mute) return; all.push(t); if (inside) art.push(t); },
    onclosetag(n) { if (!/^(br|img|hr|input|meta|link|source|wbr)$/.test(n) && stack.pop()) mute--; if (BLOCK.test(n) && !mute) { all.push('\n'); art.push('\n'); } },
  }, { decodeEntities: true }); p.end(html); const a = squash(art.join('')); return onlyArticle && a.length > 200 ? a : squash(all.join(''));
}
/** Título e data que a página informa a buscadores e redes. */
export function pageMeta(html: string): { title: string | null; publishedAt: Date | null } {
  let og = '', head = '', date = '', time = '', inTitle = false; const p = new Parser({ onopentag(n, a) { const k = (a.property ?? a.name ?? a.itemprop ?? '').toLowerCase(); if (n === 'meta' && k === 'og:title') og ||= a.content ?? ''; if (n === 'meta' && ['article:published_time', 'datepublished', 'date', 'dc.date', 'pubdate'].includes(k)) date ||= a.content ?? ''; if (n === 'time' && a.datetime) time ||= a.datetime; if (n === 'title' && !head) inTitle = true; }, ontext(t) { if (inTitle) head += t; }, onclosetag(n) { if (n === 'title') inTitle = false; } }, { decodeEntities: true }); p.end(html);
  const ld = /"datePublished"\s*:\s*"([^"]{8,40})"/.exec(html)?.[1] ?? ''; return { title: squash(og || head).replace(/\n/g, ' ').slice(0, 400) || null, publishedAt: when(date) ?? when(ld) ?? when(time) };
}
const when = (v: string) => { const d = new Date(v.trim()); return v.trim() && Number.isFinite(d.getTime()) && d.getTime() < Date.now() + 86400000 && d.getTime() > 946684800000 ? d : null; };
/** RSS 2.0, RDF, Atom e sitemap de notícias. */
export function parseFeed(xml: string, base: string): { items: FeedItem[]; kind: 'rss' | 'sitemap' | null } {
  type Raw = { title: string; link: string; alt: string; date: string; body: string; full: string }; const raw: Raw[] = []; let cur: Raw | null = null, field = '', kind: 'rss' | 'sitemap' | null = null; const depth: string[] = [];
  const p = new Parser({
    onopentag(name, a) { const n = name.toLowerCase(); depth.push(n); if (['rss', 'feed', 'rdf:rdf'].includes(n)) kind = 'rss'; if (n === 'urlset') kind = 'sitemap'; if (n === 'item' || n === 'entry' || (n === 'url' && kind === 'sitemap')) cur = { title: '', link: '', alt: '', date: '', body: '', full: '' }; if (!cur) return; if (n === 'link' && a.href) { if (!a.rel || a.rel === 'alternate') cur.link ||= a.href; } const parent = depth.at(-2); field = n === 'title' && (parent === 'item' || parent === 'entry') ? 'title' : n === 'news:title' ? 'title' : n === 'link' || n === 'loc' ? 'link' : n === 'guid' || n === 'id' ? 'alt' : ['pubdate', 'published', 'updated', 'dc:date', 'news:publication_date', 'lastmod'].includes(n) ? (cur.date && n !== 'published' && n !== 'news:publication_date' ? '' : (cur.date = '', 'date')) : n === 'content:encoded' || n === 'content' ? 'full' : n === 'description' || n === 'summary' ? 'body' : ''; },
    ontext(t) { if (cur && field) cur[field as keyof Raw] += t; }, onclosetag(name) { const n = name.toLowerCase(); depth.pop(); field = ''; if (cur && (n === 'item' || n === 'entry' || (n === 'url' && kind === 'sitemap'))) { raw.push(cur); cur = null; } },
  }, { xmlMode: true, decodeEntities: true }); p.end(xml);
  const items = raw.slice(0, 200).flatMap((r): FeedItem[] => { let url: string | null = null, key: string | null = null; for (const c of [r.link, r.alt]) if (c.trim() && !key) try { const x = new URL(c.trim(), base).href; key = canonicalUrl(x); url = realUrl(x)?.href ?? null; } catch { /* guid que não é endereço */ } const title = plainText(r.title).replace(/\n/g, ' ').slice(0, 400); if (!url || !key || !title) return []; return [{ url, key, title, text: plainText(r.full || r.body).slice(0, 20_000), publishedAt: when(r.date) }]; });
  return { items: [...new Map(items.map((i) => [i.key, i])).values()], kind };
}
export class FeedError extends Error { constructor(public kind: 'config' | 'fonte', message: string) { super(message); } }
export type Reader = { open: (url: string, headers?: Record<string, string>) => Promise<Got & { url: string }>; allowed: (url: string) => Promise<boolean>; wait: () => Promise<void> };
/** Cada redirecionamento é conferido de novo contra rede interna, e o robots.txt de cada site é lido uma vez por coleta. */
export function reader(get: Getter, pauseMs = 600): Reader {
  const robots = new Map<string, Promise<Robots>>(); const wait = () => (pauseMs ? new Promise<void>((r) => setTimeout(r, pauseMs)) : Promise.resolve());
  const open: Reader['open'] = async (url, headers) => { let at = url; for (let i = 0; i < 5; i++) { const r = await get(at, { headers: { 'user-agent': READER, ...headers }, maxBytes: 3_000_000 }), to = r.headers.location; if (![301, 302, 303, 307, 308].includes(r.status) || !to) return { ...r, url: at }; at = new URL(to, at).href; } throw new FeedError('fonte', 'O site redireciona sem parar.'); };
  return { open, wait, allowed: async (url) => { const u = new URL(url); let r = robots.get(u.origin); if (!r) robots.set(u.origin, (r = open(u.origin + '/robots.txt').then((x) => parseRobots(x.status === 200 && !/^\s*</.test(x.body) ? x.body : ''), (e) => { if (e instanceof UnsafeUrl) throw e; return parseRobots(''); }))); return (await r).allow(u.pathname + u.search); } };
}
/** Procura o RSS que o site anuncia; sem ele, tenta os endereços comuns e o sitemap de notícias. */
export async function discoverFeed(r: Reader, site: string): Promise<{ url: string; method: 'rss' | 'sitemap' }> {
  const home = await r.open(site); if (home.status >= 400) throw new FeedError('fonte', `O site respondeu com erro ${home.status}.`); const direct = parseFeed(home.body, home.url); if (direct.kind && direct.items.length) return { url: home.url, method: direct.kind };
  const found: string[] = [], p = new Parser({ onopentag(n, a) { if (n === 'link' && /alternate/i.test(a.rel ?? '') && /(rss|atom)\+xml/i.test(a.type ?? '') && a.href && !/comments?\b/i.test(a.href + (a.title ?? ''))) try { found.push(new URL(a.href, home.url).href); } catch { /* endereço malformado */ } } }); p.end(home.body); const root = new URL(home.url).origin;
  for (const url of [...new Set([...found.slice(0, 3), ...['/feed/', '/rss', '/rss.xml', '/feed.xml', '/atom.xml', '/index.php?format=feed&type=rss', '/news-sitemap.xml', '/sitemap-news.xml'].map((x) => root + x)])]) { await r.wait(); try { if (!(await r.allowed(url))) continue; const x = await r.open(url); if (x.status !== 200) continue; const f = parseFeed(x.body, x.url); if (f.kind && f.items.length) return { url: x.url, method: f.kind }; } catch (e) { if (e instanceof UnsafeUrl) throw e; } }
  throw new FeedError('config', 'Este site não oferece leitura automática. Se a busca na web achar algo nele, a menção entra do mesmo jeito. Para garantir, cole aqui um Google Alertas em RSS.');
}
