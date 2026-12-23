
/** Read-only site content and GA4 reporting. Fixed outbound hosts, bounded caches, no browser credentials. */
import { createPrivateKey, sign } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { decryptSecret } from './email';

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

const postsSchema = z.array(z.object({id:z.number(),date:z.string(),link:z.string(),title:z.object({rendered:z.string()})})).max(20);
async function readCollection(origin: string, collection: 'posts'|'bkt_case', request: typeof fetch) {
  const url = new URL('/wp-json/wp/v2/'+collection,origin);
  url.search = new URLSearchParams({per_page:'20',status:'publish',orderby:'date',order:'desc',_fields:'id,date,link,title'}).toString();
  const res = await request(url, {redirect:'error',signal:AbortSignal.timeout(8000),headers:{Accept:'application/json'}});
  if (!res.ok) throw new Error('A API REST pública do WordPress não respondeu.');
  const rawTotal = res.headers.get('x-wp-total');
  const total = rawTotal !== null && /^\d+$/.test(rawTotal) && Number.isSafeInteger(Number(rawTotal)) ? Number(rawTotal) : null;
  const posts = postsSchema.parse(await res.json()).flatMap(p => {
    try { const link = new URL(p.link); if (link.protocol !== 'https:' || !BKT_HOSTS.includes(link.hostname) || link.username || link.password || link.port) return []; } catch { return []; }
    return [{id:p.id,title:p.title.rendered.replace(/<[^>]*>/g,'').slice(0,250),date:p.date.slice(0,10),link:p.link}];
  });
  return {total,posts};
}
export async function readWordpressCollections(site: string, request: typeof fetch = fetch) {
  const origin = wordpressOrigin(site);
  const [articles,cases] = await Promise.allSettled([readCollection(origin,'posts',request),readCollection(origin,'bkt_case',request)]);
  if (articles.status==='rejected' && cases.status==='rejected') throw new Error('WordPress indisponível.');
  return {
    status:'ready' as const,
    total:articles.status==='fulfilled'?articles.value.total:null,
    posts:articles.status==='fulfilled'?articles.value.posts:[],
    articlesStatus:articles.status==='fulfilled'?'ready' as const:'error' as const,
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
    const data=await readWordpress(row);return {ok:true,message:`WordPress respondeu. Artigos: ${data.articlesStatus==='error'?'indisponíveis':data.total??`${data.posts.length} recentes`}; cases: ${data.casesStatus==='error'?'indisponíveis':data.caseTotal??`${data.cases.length} recentes`}.`};
  } catch { return {ok:false,message:kind==='ga4'?'Não foi possível consultar a propriedade. Confira ID, chave, leitor na propriedade e Data API habilitada.':'Não foi possível consultar a REST API pública; confira o endereço e o acesso a /wp-json/wp/v2/posts.'}; }
}
