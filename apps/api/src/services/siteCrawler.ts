import { createHash } from 'node:crypto';
import { Parser } from 'htmlparser2';
import type { PageFacts } from '@isp/domain';
import { UnsafeUrl, type Getter } from './safeFetch';

/** Rastreador do próprio site: devagar, dentro do domínio cadastrado, respeitando o robots.txt e só com leitura. */
const FILE = /\.(pdf|jpe?g|png|gif|webp|svg|ico|css|js|mjs|zip|rar|docx?|xlsx?|pptx?|mp[34]|webm|woff2?|ttf|xml|json|txt)$/i, SKIP = /^\/(wp-admin|wp-json|wp-login|wp-content|wp-includes|feed|cdn-cgi|xmlrpc)(\/|$|\.)|\/feed\/?$/i;
export const sameSite = (host: string, h: string) => h.replace(/^www\./, '') === host.replace(/^www\./, '');
/** Mesmo endereço, uma chave só: sem www, sem barra no fim, sem parâmetros. */
export function pathOf(raw: string, host: string, base?: string): string | null {
  try { const u = new URL(raw, base); if (!/^https?:$/.test(u.protocol) || !sameSite(host, u.hostname)) return null; let p = u.pathname.replace(/\/{2,}/g, '/'); try { p = decodeURI(p); } catch { /* mantém como veio */ } return (p.length > 1 ? p.replace(/\/+$/, '') : p).slice(0, 500) || '/'; } catch { return null; }
}
const clean = (t: string, n = 400) => t.replace(/\s+/g, ' ').trim().slice(0, n);

export type Robots = { allow: (path: string) => boolean; sitemaps: string[]; delay: number };
export function parseRobots(text: string, agent = 'bkt-revops'): Robots {
  const groups: { agents: string[]; rules: [boolean, string][]; delay: number }[] = [], sitemaps: string[] = []; let cur: (typeof groups)[number] | null = null, open = false;
  for (const line of text.split(/\r?\n/).slice(0, 5000)) {
    const m = /^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*(?:#.*)?$/.exec(line); if (!m) continue; const k = m[1]!.toLowerCase(), v = m[2]!;
    if (k === 'sitemap') sitemaps.push(v); else if (k === 'user-agent') { if (!open || !cur) { cur = { agents: [], rules: [], delay: 0 }; groups.push(cur); } cur.agents.push(v.toLowerCase()); open = true; }
    else if (cur) { open = false; if (k === 'disallow' && v) cur.rules.push([false, v]); if (k === 'allow' && v) cur.rules.push([true, v]); if (k === 'crawl-delay') cur.delay = Math.min(5, Number(v) || 0); }
  }
  const pick = (a: string) => groups.filter((x) => x.agents.some((n) => (a === '*' ? n === '*' : n !== '*' && a.startsWith(n)))), g = pick(agent).length ? pick(agent) : pick('*'), rules = g.flatMap((x) => x.rules);
  const hit = (rule: string, path: string) => new RegExp('^' + rule.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\$$/, '§').replace(/\$/g, '\\$').replace('§', '$')).test(path);
  return { sitemaps, delay: Math.max(0, ...g.map((x) => x.delay)), allow: (path) => { let best: [boolean, string] | null = null; for (const r of rules) if (hit(r[1], path) && (!best || r[1].length > best[1].length || (r[1].length === best[1].length && r[0]))) best = r; return best ? best[0] : true; } };
}
export function parseSitemap(xml: string) {
  const out: { loc: string; lastmod: string | null }[] = []; let index = false, tag = '', loc = '', mod = '', depth = '';
  const p = new Parser({ onopentagname(n) { tag = n; if (n === 'sitemapindex') index = true; if (n === 'url' || n === 'sitemap') { depth = n; loc = ''; mod = ''; } }, ontext(t) { if (!depth) return; if (tag === 'loc') loc += t; if (tag === 'lastmod') mod += t; }, onclosetag(n) { if ((n === 'url' || n === 'sitemap') && loc.trim()) out.push({ loc: loc.trim(), lastmod: /^\d{4}-\d\d-\d\d/.exec(mod.trim())?.[0] ?? null }); if (n === depth) depth = ''; tag = ''; } }, { xmlMode: true, decodeEntities: true });
  p.end(xml); return { index, items: out.slice(0, 5000) };
}

type Parsed = Pick<PageFacts, 'title' | 'description' | 'h1' | 'headings' | 'canonical' | 'noindex' | 'lang' | 'words' | 'images' | 'imagesNoAlt' | 'internal' | 'external' | 'schema' | 'schemaInvalid' | 'mixed' | 'hash'> & { type: string | null; publishedOn: string | null; modifiedOn: string | null };
/** Lê o HTML como texto: nada é executado, e só trechos curtos e contagens são guardados. */
export function parsePage(html: string, url: string, host: string): Parsed {
  let title = '', inTitle = false, svg = 0, description: string | null = null, canonical: string | null = null, noindex = false, lang: string | null = null, images = 0, imagesNoAlt = 0, mixed = false, base = url, ld = '', inLd = false, invalid = false, mute = 0, head = '', headTag = '', type: string | null = null, publishedOn: string | null = null, modifiedOn: string | null = null;
  const text: string[] = [], headings: string[] = [], internal = new Set<string>(), external = new Set<string>(), schema = new Set<string>(); let h1 = 0; const https = url.startsWith('https:');
  const MUTE = new Set(['script', 'style', 'noscript', 'nav', 'header', 'footer', 'template', 'form']);
  const walk = (v: unknown, d = 0): void => { if (d > 6 || !v || typeof v !== 'object') return; if (Array.isArray(v)) return v.slice(0, 200).forEach((x) => walk(x, d + 1)); const o = v as Record<string, unknown>; for (const t of [o['@type']].flat()) if (typeof t === 'string') schema.add(t.replace(/^https?:\/\/schema\.org\//, '').slice(0, 60)); for (const x of Object.values(o)) walk(x, d + 1); };
  const p = new Parser({
    onopentag(n, a) {
      if (n === 'svg') svg++; if (MUTE.has(n)) mute++;
      if (n === 'html') lang = a.lang?.trim() || null; if (n === 'title' && !svg && !title) inTitle = true; if (n === 'base' && a.href) try { base = new URL(a.href, url).href; } catch { /* ignora */ }
      if (n === 'meta') { const k = (a.name ?? a.property ?? '').toLowerCase(), v = a.content ?? ''; if (k === 'description') description = clean(v) || null; if (k === 'robots' || k === 'googlebot') noindex ||= /\b(noindex|none)\b/i.test(v); if (k === 'og:type') type = clean(v, 40) || null; if (k === 'article:published_time') publishedOn = /^\d{4}-\d\d-\d\d/.exec(v)?.[0] ?? null; if (k === 'article:modified_time' || k === 'og:updated_time') modifiedOn = /^\d{4}-\d\d-\d\d/.exec(v)?.[0] ?? modifiedOn; }
      if (n === 'link' && /\bcanonical\b/i.test(a.rel ?? '') && a.href) canonical = pathOf(a.href, host, base) ?? clean(a.href, 500);
      if (n === 'img') { images++; if (a.alt === undefined) imagesNoAlt++; } if (https && ((['img', 'script', 'iframe', 'source', 'video', 'audio'].includes(n) && /^http:\/\//i.test(a.src ?? '')) || (n === 'link' && /stylesheet/i.test(a.rel ?? '') && /^http:\/\//i.test(a.href ?? '')))) mixed = true;
      if (n === 'a' && a.href && !/^(#|mailto:|tel:|javascript:|data:|whatsapp:)/i.test(a.href.trim())) { const path = pathOf(a.href, host, base); if (path) { if (!FILE.test(path) && !SKIP.test(path) && internal.size < 500) internal.add(path); } else try { const u = new URL(a.href, base); if (/^https?:$/.test(u.protocol) && external.size < 200) { u.hash = ''; external.add(u.href.slice(0, 500)); } } catch { /* link malformado */ } }
      if (n === 'script' && /ld\+json/i.test(a.type ?? '')) { inLd = true; ld = ''; } if (/^h[1-3]$/.test(n)) { headTag = n; head = ''; if (n === 'h1') h1++; }
    },
    ontext(t) { if (inTitle) title += t; if (inLd) ld += t; if (headTag) head += t; if (!mute && !inTitle && !svg) text.push(t); },
    onclosetag(n) { if (n === 'svg') svg--; if (MUTE.has(n)) mute = Math.max(0, mute - 1); if (n === 'title') inTitle = false; if (n === 'script' && inLd) { inLd = false; if (ld.trim()) try { walk(JSON.parse(ld)); } catch { invalid = true; } } if (n === headTag) { if (clean(head)) headings.length < 30 && headings.push(n.toUpperCase() + ' ' + clean(head, 120)); headTag = ''; } if (!/^(a|b|i|em|strong|span|u|small|sup|sub)$/.test(n) && !mute) text.push(' '); },
  }, { decodeEntities: true });
  p.end(html); const body = clean(text.join(''), 2_000_000);
  return { title: clean(title) || null, description, h1, headings, canonical, noindex, lang, words: body ? body.split(' ').length : 0, images, imagesNoAlt, internal: [...internal], external: [...external], schema: [...schema].slice(0, 30), schemaInvalid: invalid, mixed, hash: createHash('sha1').update(body.toLowerCase()).digest('hex'), type, publishedOn, modifiedOn };
}

export type Known = { facts: PageFacts | null; etag: string | null; lastModified: string | null; publishedOn: string | null; modifiedOn: string | null; type: string | null };
export type Crawled = { facts: PageFacts; type: string | null; publishedOn: string | null; modifiedOn: string | null; etag: string | null; lastModified: string | null };
export type CrawlResult = { pages: Crawled[]; known: number; hasSitemap: boolean | null; hasRobots: boolean | null; httpsRedirect: boolean | null; brokenExternal: { page: string; url: string; status: number }[]; limited: boolean };
const EMPTY: Omit<PageFacts, 'path' | 'status' | 'hops' | 'loop' | 'finalPath' | 'ms' | 'blocked' | 'inSitemap' | 'depth'> = { title: null, description: null, h1: 0, headings: [], canonical: null, noindex: false, lang: null, words: 0, images: 0, imagesNoAlt: 0, internal: [], external: [], schema: [], schemaInvalid: false, mixed: false, hash: '', html: false };

export async function crawlSite(o: { host: string; get: Getter; known?: Map<string, Known>; only?: string[]; limit?: number; pauseMs?: number; externals?: number; deadline?: number }): Promise<CrawlResult> {
  const { host, get } = o, root = `https://${host}`, limit = o.limit ?? 300, end = o.deadline ?? Date.now() + 25 * 60_000, known = o.known ?? new Map<string, Known>(); let pause = o.pauseMs ?? 400;
  const wait = () => (pause ? new Promise((r) => setTimeout(r, pause)) : Promise.resolve()), mine = (u: string) => { try { return sameSite(host, new URL(u).hostname); } catch { return false; } };
  /** Segue até cinco redirecionamentos, conferindo cada destino. */
  const open = async (url: string, headers?: Record<string, string>) => {
    let at = url, hops = 0, ms = 0; const seen = new Set<string>();
    for (;;) { if (seen.has(at)) return { url: at, hops, ms, loop: true, res: null, out: false }; seen.add(at); const res = await get(at, { headers: hops ? undefined : headers }); if (!hops) ms = res.ms; const to = res.headers.location; if (![301, 302, 303, 307, 308].includes(res.status) || !to) return { url: at, hops, ms, loop: false, res, out: false }; const next = new URL(to, at).href; hops++; if (!mine(next)) return { url: next, hops, ms, loop: false, res: null, out: true }; if (hops > 5) return { url: next, hops, ms, loop: true, res: null, out: false }; at = next; await wait(); }
  };
  // A primeira leitura diz se o site responde; sem ela não há auditoria a fazer.
  const rb = await open(root + '/robots.txt'), robotsOk = rb.res?.status === 200 && !/^\s*</.test(rb.res.body), robots = parseRobots(robotsOk ? rb.res!.body : ''), hasRobots = rb.res ? (rb.res.status === 200 ? robotsOk : rb.res.status === 404 ? false : null) : null; pause = pause ? Math.max(pause, robots.delay * 1000) : 0;
  const inSitemap = new Map<string, string | null>(); let hasSitemap: boolean | null = null;
  if (!o.only) {
    const queue = [...new Set([...robots.sitemaps.filter(mine), root + '/sitemap.xml', root + '/wp-sitemap.xml', root + '/sitemap_index.xml'])], done = new Set<string>(); hasSitemap = false; let read = 0;
    while (queue.length && read < 25) { const u = queue.shift()!; if (done.has(u) || (hasSitemap && !robots.sitemaps.includes(u) && /\/(sitemap|wp-sitemap|sitemap_index)\.xml$/.test(u))) continue; done.add(u); read++; await wait(); try { const r = await open(u); if (r.res?.status === 200 && /<(urlset|sitemapindex)\b/i.test(r.res.body)) { hasSitemap = true; const s = parseSitemap(r.res.body); if (s.index) queue.unshift(...s.items.map((x) => x.loc).filter(mine)); else for (const i of s.items) { const p = pathOf(i.loc, host); if (p && !FILE.test(p)) inSitemap.set(p, i.lastmod); } } else if (!r.res || r.res.status >= 500) hasSitemap = hasSitemap || null as never; } catch (e) { if (e instanceof UnsafeUrl) throw e; } }
  }
  const pages = new Map<string, Crawled>(), depth = new Map<string, number>([['/', 0]]), todo: string[] = o.only ? [...o.only] : ['/']; let tail = o.only ? [] : [...inSitemap.keys()], limited = false;
  while (todo.length || tail.length) {
    if (pages.size >= limit || Date.now() > end) { limited = true; break; }
    const path = todo.shift() ?? tail.shift()!; if (pages.has(path)) continue; const old = known.get(path), blocked = !robots.allow(path), at = { path, blocked, inSitemap: o.only ? old?.facts?.inSitemap ?? false : inSitemap.has(path), depth: o.only ? old?.facts?.depth ?? null : depth.get(path) ?? null };
    if (blocked) { pages.set(path, { facts: { ...EMPTY, ...at, status: 0, hops: 0, loop: false, finalPath: null, ms: 0, html: false }, type: null, publishedOn: null, modifiedOn: null, etag: null, lastModified: null }); continue; }
    await wait(); const headers: Record<string, string> = {}; if (old?.facts?.status === 200 && old.facts.hops === 0) { if (old.etag) headers['if-none-match'] = old.etag; else if (old.lastModified) headers['if-modified-since'] = old.lastModified; }
    let c: Crawled; const lastmod = inSitemap.get(path) ?? null, url = root + encodeURI(path);
    try {
      const r = await open(url, headers), base = { ...at, hops: r.hops, loop: r.loop, finalPath: r.hops ? pathOf(r.url, host) ?? r.url.slice(0, 300) : null, ms: r.ms };
      if (r.res?.status === 304 && old?.facts) c = { ...old, facts: { ...old.facts, ...at, ms: r.ms } };
      // Redirecionado: a página de destino é auditada no próprio endereço, sem contar duas vezes.
      else if (r.hops && (r.out || (r.res && pathOf(r.url, host) !== path))) { c = { facts: { ...EMPTY, ...base, status: r.res && r.res.status >= 400 ? r.res.status : 301 }, type: null, publishedOn: null, modifiedOn: null, etag: null, lastModified: null }; const t = r.out ? null : pathOf(r.url, host); if (t && !o.only && r.res && r.res.status < 400) { if (!depth.has(t) && depth.has(path)) depth.set(t, depth.get(path)!); todo.push(t); } }
      else if (!r.res) c = { facts: { ...EMPTY, ...base, status: r.loop ? 310 : 0 }, type: null, publishedOn: null, modifiedOn: null, etag: null, lastModified: null };
      else { const html = r.res.status === 200 && /html/i.test(r.res.headers['content-type'] ?? 'text/html'); if (html) { const { type, publishedOn, modifiedOn, ...d } = parsePage(r.res.body, r.url, host); c = { facts: { ...base, status: 200, html: true, ...d, noindex: d.noindex || /\b(noindex|none)\b/i.test(r.res.headers['x-robots-tag'] ?? '') }, type, publishedOn, modifiedOn: modifiedOn ?? lastmod, etag: r.res.headers.etag ?? null, lastModified: r.res.headers['last-modified'] ?? null }; } else c = { facts: { ...EMPTY, ...base, status: r.res.status }, type: null, publishedOn: null, modifiedOn: null, etag: null, lastModified: null }; }
    } catch (e) { if (e instanceof UnsafeUrl) throw e; if (path === '/' && !pages.size) throw e; c = { facts: { ...EMPTY, ...at, status: 0, hops: 0, loop: false, finalPath: null, ms: 0 }, type: null, publishedOn: null, modifiedOn: null, etag: null, lastModified: null }; }
    pages.set(path, c);
    if (!o.only && c.facts.html) { const d = (depth.get(path) ?? 0) + 1; for (const l of c.facts.internal) if (!pages.has(l) && !depth.has(l)) { if (depth.has(path)) depth.set(l, d); if (d <= 8) todo.push(l); } }
    if (!o.only && !todo.length) tail = tail.filter((x) => !pages.has(x));
  }
  let httpsRedirect: boolean | null = null; try { const r = await get(`http://${host}/`, { method: 'HEAD', timeoutMs: 8000 }); httpsRedirect = [301, 302, 307, 308].includes(r.status) ? /^https:/i.test(new URL(r.headers.location ?? '', `http://${host}/`).href) : r.status === 200 ? false : null; } catch { /* sem resposta em http: não dá para afirmar */ }
  const brokenExternal: CrawlResult['brokenExternal'] = [], links = new Map<string, string[]>(); if (o.externals) for (const p of pages.values()) for (const u of p.facts.external) links.set(u, [...(links.get(u) ?? []), p.facts.path]);
  for (const [u, where] of [...links].slice(0, o.externals ?? 0)) { if (Date.now() > end) break; await wait(); try { let r = await get(u, { method: 'HEAD', timeoutMs: 8000 }); if ([403, 405, 501].includes(r.status)) r = await get(u, { maxBytes: 2000, timeoutMs: 8000 }); if (r.status === 404 || r.status === 410) for (const page of where) brokenExternal.push({ page, url: u, status: r.status }); } catch { /* o outro site pode bloquear robôs: não é prova de link quebrado */ } }
  return { pages: [...pages.values()], known: o.only ? pages.size : new Set([...pages.keys(), ...inSitemap.keys(), ...depth.keys()]).size, hasSitemap, hasRobots, httpsRedirect, brokenExternal, limited };
}
