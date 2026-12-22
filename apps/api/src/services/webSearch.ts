import { canonicalUrl, needsContext, realUrl, type SourceKind, type TermGroup } from '@isp/domain';
import { FeedError, READER, type FeedItem } from './feedReader';
import type { Getter } from './safeFetch';

/** Índice aberto de notícias, sem chave e com uso comercial permitido, desde que citado. Pede no máximo uma consulta a cada 5 segundos. */
const API = 'https://api.gdeltproject.org/api/v2/doc/doc', PLATFORMS = ['google.com', 'youtube.com', 'youtu.be', 'facebook.com', 'instagram.com', 'linkedin.com', 'twitter.com', 'x.com', 'tiktok.com', 'whatsapp.com', 'reddit.com', 'wikipedia.org', 'msn.com', 'yahoo.com', 'pinterest.com'];
export const hostOf = (url: string | null) => { try { return url ? new URL(url).hostname.toLowerCase().replace(/^(www|m|amp)\./, '') : null; } catch { return null; } };
export const isPlatform = (h: string) => PLATFORMS.some((p) => h === p || h.endsWith('.' + p));
export const kindOf = (h: string): SourceKind => (/\.(gov|leg|jus|mp|tc|def|mil)\.br$/.test(h) ? 'governo' : 'imprensa');
/** Termo curto e solto traria a internet inteira; ele continua valendo na leitura das matérias encontradas. */
export const searchTerms = (g: Pick<TermGroup, 'main' | 'variations'>) => [...new Set([g.main, ...g.variations].map((t) => t.replace(/["()]/g, ' ').replace(/\s+/g, ' ').trim()).filter((t) => t.length > 3 && !needsContext(t)))];
export const webQueries = (groups: (Pick<TermGroup, 'main' | 'variations' | 'scope'> & { sourceKinds?: SourceKind[] })[]) => groups.filter((g) => g.scope !== 'mercado').flatMap((g) => { const t = searchTerms(g).slice(0, 6).map((x) => `"${x}"`); return t.length ? [`${t.length > 1 ? `(${t.join(' OR ')})` : t[0]} sourcecountry:brazil`] : []; }).slice(0, 20);
export function parseWeb(body: string): FeedItem[] {
  let data: { articles?: unknown }; try { data = JSON.parse(body); } catch { throw new FeedError('fonte', 'A busca na web não aceitou a consulta agora. Tentamos de novo sozinhos.'); }
  return (Array.isArray(data?.articles) ? data.articles : []).flatMap((a: { url?: unknown; title?: unknown; seendate?: unknown }): FeedItem[] => { if (typeof a?.url !== 'string' || typeof a.title !== 'string') return []; const key = canonicalUrl(a.url), url = realUrl(a.url)?.href, d = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)/.exec(String(a.seendate ?? '')); return key && url && a.title.trim() ? [{ key, url, title: a.title.replace(/\s+([,.:;!?])/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 400), text: '', publishedAt: d ? new Date(`${d[1]}-${d[2]}-${d[3]}T${d[4]}:${d[5]}:00Z`) : null }] : []; });
}
export async function askWeb(get: Getter, query: string, timespan: string): Promise<FeedItem[]> {
  const res = await get(`${API}?${new URLSearchParams({ query, mode: 'artlist', format: 'json', maxrecords: '100', sort: 'datedesc', timespan })}`, { headers: { 'user-agent': READER }, maxBytes: 2_000_000, timeoutMs: 30_000 }); if (res.status === 429) throw new FeedError('fonte', 'A busca na web está ocupada. Tentamos de novo sozinhos.'); if (res.status >= 400) throw new FeedError('fonte', `A busca na web respondeu com erro ${res.status}.`); return res.body.trim() ? parseWeb(res.body) : [];
}
