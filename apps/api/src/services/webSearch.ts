import { canonicalUrl, needsContext, realUrl, type SourceKind, type TermGroup } from '@isp/domain';
import { FeedError, READER, type FeedItem } from './feedReader';
import type { Getter } from './safeFetch';

/** Índice aberto de notícias, sem chave e com uso comercial permitido, desde que citado. Pede no máximo uma consulta a cada 5 segundos. */
const API = 'https://api.gdeltproject.org/api/v2/doc/doc', PLATFORMS = ['google.com', 'youtube.com', 'youtu.be', 'facebook.com', 'instagram.com', 'linkedin.com', 'twitter.com', 'x.com', 'tiktok.com', 'whatsapp.com', 'reddit.com', 'wikipedia.org', 'msn.com', 'yahoo.com', 'pinterest.com'];
export const hostOf = (url: string | null) => { try { return url ? new URL(url).hostname.toLowerCase().replace(/^(www|m|amp)\./, '') : null; } catch { return null; } };
export const isPlatform = (h: string) => PLATFORMS.some((p) => h === p || h.endsWith('.' + p));
export const kindOf = (h: string): SourceKind => (/\.(gov|leg|jus|mp|tc|def|mil)\.br$/.test(h) ? 'governo' : 'imprensa');
/** Todos os nomes cadastrados no grupo, do jeito que foram escritos. */
export const searchTerms = (g: Pick<TermGroup, 'main' | 'variations'>) => [...new Set([g.main, ...g.variations].map((t) => t.replace(/["()]/g, ' ').replace(/\s+/g, ' ').trim()).filter((t) => t.length > 1))];
type Named = Pick<TermGroup, 'main' | 'variations' | 'scope' | 'context'>;
/** Uma consulta para cada seis nomes. Nome curto, como BKT, vai à parte e junto do contexto: sozinho traria a internet inteira. */
export const webQueries = (groups: Named[]) => groups.filter((g) => g.scope !== 'mercado').flatMap((g) => {
  const any = (l: string[]) => (l.length > 1 ? `(${l.map((x) => `"${x}"`).join(' OR ')})` : `"${l[0]}"`), all = searchTerms(g), long = all.filter((t) => !needsContext(t)), short = all.filter(needsContext), near = searchTerms({ main: '', variations: g.context }).filter((t) => t.length > 3).slice(0, 6), out: string[] = [];
  for (let k = 0; k < long.length; k += 6) out.push(any(long.slice(k, k + 6))); if (near.length) for (const t of short) out.push(`"${t}" ${any(near)}`); return out.map((q) => q + ' sourcelang:portuguese');
}).slice(0, 40);
export function parseWeb(body: string): FeedItem[] {
  let data: { articles?: unknown }; try { data = JSON.parse(body); } catch { throw new FeedError('config', 'A busca na web não aceitou estes termos.'); }
  return (Array.isArray(data?.articles) ? data.articles : []).flatMap((a: { url?: unknown; title?: unknown; seendate?: unknown }): FeedItem[] => { if (typeof a?.url !== 'string' || typeof a.title !== 'string') return []; const key = canonicalUrl(a.url), url = realUrl(a.url)?.href, d = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)/.exec(String(a.seendate ?? '')); return key && url && a.title.trim() ? [{ key, url, title: a.title.replace(/\s+([,.:;!?])/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 400), text: '', publishedAt: d ? new Date(`${d[1]}-${d[2]}-${d[3]}T${d[4]}:${d[5]}:00Z`) : null }] : []; });
}
export type Span = string | { from: Date; to: Date };
const stamp = (d: Date) => d.toISOString().replace(/\D/g, '').slice(0, 14);
export async function askWeb(get: Getter, query: string, span: Span): Promise<FeedItem[]> {
  const res = await get(`${API}?${new URLSearchParams({ query, mode: 'artlist', format: 'json', maxrecords: '250', sort: 'datedesc', ...(typeof span === 'string' ? { timespan: span } : { startdatetime: stamp(span.from), enddatetime: stamp(span.to) }) })}`, { headers: { 'user-agent': READER }, maxBytes: 2_000_000, timeoutMs: 30_000 }); if (res.status === 429) throw new FeedError('fonte', 'A busca na web está ocupada. Tentamos de novo sozinhos.'); if (res.status >= 400) throw new FeedError('fonte', `A busca na web respondeu com erro ${res.status}.`); return res.body.trim() ? parseWeb(res.body) : [];
}
