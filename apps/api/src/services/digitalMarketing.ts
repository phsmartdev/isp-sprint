
/** Read-only site content and GA4 reporting. Fixed outbound hosts, bounded caches, no browser credentials. */
import { createPrivateKey, sign } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { decryptSecret } from './email';
import { plainText } from './feedReader';

type Row = typeof s.integrations.$inferSelect;
type DigitalKind = 'wordpress' | 'ga4';
const BKT_HOSTS = ['grupobkt.com.br', 'www.grupobkt.com.br'];
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const READ_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';

export function wordpressOrigin(input: string) {
  const url = new URL(input.includes('://') ? input : `https://${input}`);
  if (url.protocol !== 'https:' || !BKT_HOSTS.includes(url.hostname) || url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Informe a origem HTTPS do site: https://grupobkt.com.br ou https://www.grupobkt.com.br.');
  return url.origin;
}
export function ga4Property(input: string) {
  if (!/^\d{1,20}$/.test(input)) throw new Error('Informe o ID numérico da propriedade GA4, não a tag G-.');
  return input;
}
export function serviceEmail(input: string) {
  if (!/^[a-z0-9._+-]+@[a-z0-9.-]+\.iam\.gserviceaccount\.com$/i.test(input)) throw new Error('Informe o e-mail da conta de serviço do Google Cloud.');
  return input;
}
export function privateKey(input: string) {
  const key = createPrivateKey(input.replace(/\\n/g, '\n').trim());
  if (key.asymmetricKeyType !== 'rsa') throw new Error('A chave privada precisa ser RSA.');
  return key;
}

export function ga4Reports() {
  const filter = { filter: { fieldName: 'hostName', inListFilter: { values: BKT_HOSTS, caseSensitive: false } } };
  const current = [{ startDate: '30daysAgo', endDate: 'yesterday' }];
  const previous = [{ startDate: '60daysAgo', endDate: '31daysAgo' }];
  const metrics = [{ name: 'sessions' }, { name: 'activeUsers' }, { name: 'screenPageViews' }, { name: 'engagedSessions' }];
  return { requests: [
    { dateRanges: current, metrics, dimensionFilter: filter, limit: '1' },
    { dateRanges: previous, metrics: [{ name: 'sessions' }], dimensionFilter: filter, limit: '1' },
    { dateRanges: current, metrics: [{ name: 'sessions' }], dimensions: [{ name: 'date' }], orderBys: [{ dimension: { dimensionName: 'date' } }], dimensionFilter: filter, limit: '30' },
    { dateRanges: current, metrics: [{ name: 'sessions' }], dimensions: [{ name: 'sessionDefaultChannelGroup' }], orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], dimensionFilter: filter, limit: '8' },
  ] };
}
const metric = z.object({ value: z.string().regex(/^\d+$/).transform(Number).refine(Number.isSafeInteger) });
const report = z.object({
  rows: z.array(z.object({ dimensionValues: z.array(z.object({ value: z.string() })).optional(), metricValues: z.array(metric) })).optional(),
  metadata: z.object({ subjectToThresholding: z.boolean().optional(), dataLossFromOtherRow: z.boolean().optional() }).optional(),
});
const batch = z.object({ reports: z.array(report).length(4) });
export function summarizeGa4(payload: unknown) {
  const { reports } = batch.parse(payload);
  const [current, previous, daily, channels] = reports;
  const values = current?.rows?.[0]?.metricValues;
  const sessions = values?.[0]?.value ?? null;
  const prior = previous?.rows?.[0]?.metricValues[0]?.value ?? null;
  const engaged = values?.[3]?.value ?? null;
  return {
    status: sessions === null ? 'waiting' as const : 'ready' as const, sessions, users: values?.[1]?.value ?? null, pageViews: values?.[2]?.value ?? null,
    engagementRate: sessions && engaged !== null ? Math.round(1000 * engaged / sessions) / 10 : null,
    delta: sessions !== null && prior !== null && prior > 0 ? Math.round(1000 * (sessions - prior) / prior) / 10 : null,
    daily: (daily?.rows ?? []).flatMap(row => {
      const date = row.dimensionValues?.[0]?.value, count = row.metricValues[0]?.value;
      return date && /^\d{8}$/.test(date) && count !== undefined ? [{ date: `${date.slice(0,4)}-${date.slice(4,6)}-${date.slice(6)}`, sessions: count }] : [];
    }),
    channels: (channels?.rows ?? []).flatMap(row => row.dimensionValues?.[0]?.value && row.metricValues[0] ? [{ name: row.dimensionValues[0].value.slice(0,100), sessions: row.metricValues[0].value }] : []),
    partial: reports.some(r => r.metadata?.subjectToThresholding || r.metadata?.dataLossFromOtherRow), updatedAt: new Date().toISOString(),
  };
}

export async function getToken(row: Row, scope: string = READ_SCOPE) {
  const email = serviceEmail(row.config.serviceAccountEmail ?? '');
  const key = privateKey(decryptSecret(row.secrets.privateKey ?? '') ?? '');
  const now = Math.floor(Date.now()/1000);
  const enc = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${enc({alg:'RS256',typ:'JWT'})}.${enc({iss:email,scope,aud:TOKEN_URL,iat:now,exp:now+3600})}`;
  const jwt = `${unsigned}.${sign('RSA-SHA256',Buffer.from(unsigned),key).toString('base64url')}`;
  const res = await fetch(TOKEN_URL, { method:'POST', redirect:'error', signal:AbortSignal.timeout(8000), headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:jwt}) });
  if (!res.ok) throw new Error('Não foi possível autenticar a conta de serviço.');
  return z.object({access_token:z.string().min(1)}).parse(await res.json()).access_token;
}

/** Propriedade do Search Console que a conta de serviço enxerga. Vale a de Domínio ou a de endereço (https://): quem não mexe no DNS usa a segunda. */
export async function searchProperty(row: Row, token: string, host: string, preferred?: string): Promise<string> {
  const bare = host.replace(/^www\./, ''), url = 'https://www.googleapis.com/webmasters/v3/sites', options = [...new Set([...(preferred ? [preferred] : []), `sc-domain:${bare}`, `https://${bare}/`, `https://www.${bare}/`])];
  const mine = async () => { const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bearer ${token}` } }); if (!res.ok) return null; const { siteEntry } = z.object({ siteEntry: z.array(z.object({ siteUrl: z.string(), permissionLevel: z.string() })).default([]) }).parse(await res.json()), ok = new Set(siteEntry.filter((x) => x.permissionLevel !== 'siteUnverifiedUser').map((x) => x.siteUrl)); return { found: options.find((o) => ok.has(o)) }; };
  try {
    const first = await mine(); if (!first) return options[0]!; if (first.found) return first.found;
    // Conta incluída como proprietária pela API de verificação só enxerga o site depois de colocá-lo na própria lista. Isso não dá acesso a ninguém: sem autorização, o Google mantém como não verificado.
    const write = await getToken(row, 'https://www.googleapis.com/auth/webmasters'); for (const o of options) await fetch(`${url}/${encodeURIComponent(o)}`, { method: 'PUT', redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bearer ${write}` } });
    return (await mine())?.found ?? options[0]!;
  } catch { return options[0]!; }
}

async function readGa4(row: Row) {
  const property = ga4Property(row.config.propertyId ?? '');
  if (!row.secrets.privateKey) throw new Error('Chave privada não configurada.');
  const token = await getToken(row);
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:batchRunReports`, {method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(ga4Reports())});
  if (!res.ok) throw new Error(res.status === 403 ? 'Data API indisponível ou sem autorização de leitura na propriedade.' : 'O Google Analytics não respondeu ao relatório.');
  return summarizeGa4(await res.json());
}

const postsSchema = z.array(z.object({id:z.number(),date:z.string(),link:z.string(),title:z.object({rendered:z.string()}).optional()}).passthrough()).max(50);
/** Hosts que podem responder pelo site: o WordPress pode redirecionar entre eles (sem www → www, domínio antigo → grupobkt). */
const REDIRECT_HOSTS = [...BKT_HOSTS, 'bktele.com.br', 'www.bktele.com.br'];
const WP_UA = 'BKT-RevOps/1.0 (leitura do site; +https://grupobkt.com.br)';
/** Título do WordPress vem em HTML (&#8211;, &amp;, <em>): texto limpo, igual ao que aparece no site. */
export function wpText(html: string) { return plainText(html).replace(/\s+/g, ' ').trim(); }
class WpError extends Error {}
/**
 * GET na REST API pública. Segue redirecionamentos só entre os hosts da BKT e, se /wp-json/ não existir
 * (links permanentes "simples" ou bloqueio do caminho), tenta o formato ?rest_route=. Erro diz exatamente o que aconteceu.
 */
async function wpGet(origin: string, route: string, params: Record<string,string>, request: typeof fetch) {
  const urls = [new URL('/wp-json'+route, origin), new URL('/', origin)];
  urls[0]!.search = new URLSearchParams(params).toString();
  urls[1]!.search = new URLSearchParams({rest_route: route, ...params}).toString();
  let last = '';
  for (const first of urls) {
    let url = first;
    for (let hop = 0; hop < 5; hop++) {
      let res: Response;
      try { res = await request(url, {redirect:'manual',signal:AbortSignal.timeout(10000),headers:{Accept:'application/json','User-Agent':WP_UA}}); }
      catch (e) { const m = e instanceof Error ? `${e.name === 'TimeoutError' ? 'tempo esgotado (10 s)' : e.message}${(e as {cause?:{code?:string}}).cause?.code ? ` (${(e as {cause:{code:string}}).cause.code})` : ''}` : 'falha de rede'; throw new WpError(`Sem conexão com ${url.hostname}: ${m}.`); }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location'); if (!loc) { last = `redirecionamento ${res.status} sem destino`; break; }
        const next = new URL(loc, url);
        if (next.protocol !== 'https:' || !REDIRECT_HOSTS.includes(next.hostname)) throw new WpError(`O site redirecionou para ${next.host}, fora dos endereços da BKT.`);
        url = next; continue;
      }
      const type = res.headers.get('content-type') ?? '';
      if (res.ok && type.includes('json')) return res;
      last = res.ok ? `respondeu ${type.split(';')[0] || 'sem tipo'} em vez de JSON (API REST desligada ou bloqueada por plugin de segurança)` : res.status === 401 || res.status === 403 ? `acesso negado (${res.status}): a API REST pública está bloqueada para visitantes (plugin de segurança ou firewall)` : res.status === 404 ? 'a API REST não foi encontrada (404)' : `erro ${res.status}`;
      break;
    }
  }
  throw new WpError(`O WordPress não entregou ${route}: ${last}.`);
}
/** Tipo de conteúdo dos cases: o endereço REST pode não ser "bkt_case" (rest_base próprio). */
async function caseBase(origin: string, request: typeof fetch) {
  try {
    const res = await wpGet(origin, '/wp/v2/types', {}, request);
    const types = z.record(z.string(), z.object({slug:z.string(),rest_base:z.string().optional()}).passthrough()).parse(await res.json());
    const t = Object.values(types).find((x) => x.slug === 'bkt_case') ?? Object.values(types).find((x) => /case/i.test(x.slug));
    return t ? (t.rest_base || t.slug) : 'bkt_case';
  } catch { return 'bkt_case'; }
}
async function readCollection(origin: string, collection: string, request: typeof fetch) {
  const res = await wpGet(origin, '/wp/v2/'+collection, {per_page:'20',orderby:'date',order:'desc',_fields:'id,date,link,title'}, request);
  const rawTotal = res.headers.get('x-wp-total');
  const total = rawTotal !== null && /^\d+$/.test(rawTotal) && Number.isSafeInteger(Number(rawTotal)) ? Number(rawTotal) : null;
  let body: unknown; try { body = await res.json(); } catch { throw new WpError(`O WordPress respondeu ${collection} com um JSON inválido.`); }
  const parsed = postsSchema.safeParse(body); if (!parsed.success) throw new WpError(`O WordPress respondeu ${collection} num formato inesperado.`);
  const posts = parsed.data.flatMap(p => {
    try { const link = new URL(p.link); if (link.protocol !== 'https:' || !BKT_HOSTS.includes(link.hostname) || link.username || link.password || link.port) return []; } catch { return []; }
    const title = wpText(p.title?.rendered ?? '').slice(0,250);
    return /^\d{4}-\d{2}-\d{2}/.test(p.date) ? [{id:p.id,title:title || '(sem título)',date:p.date.slice(0,10),link:p.link}] : [];
  });
  return {total,posts};
}
export async function readWordpressCollections(site: string, request: typeof fetch = fetch) {
  const origin = wordpressOrigin(site);
  const [articles,cases] = await Promise.allSettled([readCollection(origin,'posts',request),caseBase(origin,request).then(b=>readCollection(origin,b,request))]);
  if (articles.status==='rejected' && cases.status==='rejected') throw articles.reason instanceof WpError ? articles.reason : new Error('WordPress indisponível.');
  return {
    status:'ready' as const,
    total:articles.status==='fulfilled'?articles.value.total:null,
    posts:articles.status==='fulfilled'?articles.value.posts:[],
    articlesStatus:articles.status==='fulfilled'?'ready' as const:'error' as const,
    articlesError:articles.status==='rejected'?String((articles.reason as Error).message):null,
    caseTotal:cases.status==='fulfilled'?cases.value.total:null,
    cases:cases.status==='fulfilled'?cases.value.posts:[],
    casesStatus:cases.status==='fulfilled'?'ready' as const:'error' as const,
    updatedAt:new Date().toISOString()
  };
}
async function readWordpress(row: Row) { return readWordpressCollections(row.config.siteUrl ?? ''); }

type Traffic = Awaited<ReturnType<typeof readGa4>>;
type Wordpress = Awaited<ReturnType<typeof readWordpress>>;
type Unavailable = {status:'not_configured'|'error';updatedAt?:string};
const cache = new Map<string,{until:number;value:Promise<Traffic|Wordpress|Unavailable>}>();
function prune(now:number) {
  for (const [key,value] of cache) if (value.until <= now) cache.delete(key);
  while (cache.size >= 128) cache.delete(cache.keys().next().value!);
}
async function readCached(row: Row | undefined, kind: DigitalKind): Promise<Traffic|Wordpress|Unavailable> {
  if (!row?.enabled) return {status:'not_configured'};
  const now=Date.now(), key=`${row.tenantId}:${kind}:${row.updatedAt.toISOString()}`;
  const existing=cache.get(key);
  if (existing && existing.until > now) return existing.value;
  prune(now);
  const value = (kind==='ga4'?readGa4(row):readWordpress(row)).catch(():Unavailable=>{const cached=cache.get(key);if(cached)cached.until=Date.now()+60_000;return {status:'error',updatedAt:new Date().toISOString()};});
  cache.set(key,{until:now+15*60_000,value});
  return value;
}
export async function marketingDigital(db: DbOrTx, tenantId: string) {
  const rows = await db.select().from(s.integrations).where(and(eq(s.integrations.tenantId,tenantId), eq(s.integrations.enabled,true),inArray(s.integrations.kind,['ga4','wordpress'])));
  const [traffic,wordpress]=await Promise.all([readCached(rows.find(r=>r.kind==='ga4'),'ga4'),readCached(rows.find(r=>r.kind==='wordpress'),'wordpress')]);
  return { traffic:traffic as Traffic|Unavailable, wordpress:wordpress as Wordpress|Unavailable };
}
export async function testDigital(row: Row, kind: DigitalKind) {
  try {
    if(kind==='ga4'){const data=await readGa4(row);return {ok:true,message:data.status==='waiting'?'Propriedade autorizada. Aguardando coleta de dados do site.':'Propriedade autorizada; métricas recebidas.'};}
    const data=await readWordpress(row);const last=data.posts[0];return {ok:data.articlesStatus==='ready',message:`WordPress respondeu. Artigos: ${data.articlesStatus==='error'?`indisponíveis (${data.articlesError})`:`${data.total??data.posts.length}${last?`; o mais recente: "${last.title}" (${last.date.split('-').reverse().join('/')})`:''}`}; cases: ${data.casesStatus==='error'?'indisponíveis':data.caseTotal??`${data.cases.length} recentes`}.`};
  } catch (e) { return {ok:false,message:kind==='ga4'?'Não foi possível consultar a propriedade. Confira ID, chave, leitor na propriedade e Data API habilitada.':e instanceof WpError?e.message:'Não foi possível consultar a REST API pública; confira o endereço e o acesso a /wp-json/wp/v2/posts.'}; }
}
