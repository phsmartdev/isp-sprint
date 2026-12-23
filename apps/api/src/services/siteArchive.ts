import { canonicalUrl, foldText, realUrl } from '@isp/domain';
import { parseFeed, plainText, type FeedItem, type Reader } from './feedReader';

const PAGE = 20, PAGES = 3;
/** A busca dos sites acha o termo no meio do texto: "BKT" já traz "Grupo BKT" e "BK Telecom" já traz "BK Telecomunicações". */
export const archiveTerms = (terms: string[]) => { const l = [...new Map(terms.map((t) => [foldText(t), t])).entries()]; return l.filter(([k]) => !l.some(([o]) => o !== k && k.includes(o))).map(([, t]) => t).slice(0, 30); };
export function parsePosts(body: string): FeedItem[] | null {
  let data: unknown; try { data = JSON.parse(body); } catch { return null; } if (!Array.isArray(data)) return null;
  return data.flatMap((p: { link?: unknown; date_gmt?: unknown; title?: { rendered?: unknown }; content?: { rendered?: unknown } }): FeedItem[] => { if (typeof p?.link !== 'string') return []; const key = canonicalUrl(p.link), url = realUrl(p.link)?.href, title = plainText(String(p.title?.rendered ?? '')).replace(/\n/g, ' ').slice(0, 400), d = new Date(String(p.date_gmt ?? '') + 'Z'); return key && url && title ? [{ key, url, title, text: plainText(String(p.content?.rendered ?? '')).slice(0, 60_000), publishedAt: Number.isFinite(d.getTime()) ? d : null }] : []; });
}
/**
 * Procura os termos no arquivo do próprio site, desde a data pedida. Usa a consulta pública do WordPress e, sem ela, a busca do site em RSS.
 * `complete` fica falso quando o site falhou no meio: a próxima rodada tenta de novo. Site sem busca legível devolve vazio.
 */
export async function searchArchive(r: Reader, origin: string, terms: string[], since: Date): Promise<{ items: FeedItem[]; complete: boolean }> {
  const found = new Map<string, FeedItem>(); let mode: 'json' | 'rss' = 'json';
  const ask = async (url: string) => { if (!(await r.allowed(url))) return null; await r.wait(); const x = await r.open(url); if (x.status === 429 || x.status >= 500) throw new Error('ocupado'); return x.status === 200 ? x : null; };
  try { for (const t of terms) {
    const q = encodeURIComponent(/\s/.test(t) ? `"${t}"` : t);
    if (mode === 'json') for (let n = 1; n <= PAGES; n++) { const x = await ask(`${origin}/wp-json/wp/v2/posts?search=${q}&after=${since.toISOString().slice(0, 19)}&per_page=${PAGE}&page=${n}&_fields=link,date_gmt,title,content`), l = x && parsePosts(x.body); if (!l) { if (n === 1) mode = 'rss'; break; } for (const i of l) found.set(i.key, i); if (l.length < PAGE) break; }
    if (mode === 'rss') { const x = await ask(`${origin}/?s=${q}&feed=rss2`), f = x && parseFeed(x.body, x.url); if (f?.kind !== 'rss') break; for (const i of f.items) if (!i.publishedAt || i.publishedAt >= since) found.set(i.key, i); }
  } } catch { return { items: [...found.values()], complete: false }; }
  return { items: [...found.values()].sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0)), complete: true };
}
