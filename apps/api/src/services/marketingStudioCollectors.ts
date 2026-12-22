import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { decryptSecret } from './email';
import { getToken, searchProperty } from './digitalMarketing';
import { metricInput } from './marketingStudio';
import { unprocessable } from '../http/errors';

type Metric=z.infer<typeof metricInput>;
export function youtubeReference(input:string):{channelId?:string;handle?:string}|null{
 const value=input.trim();if(/^UC[A-Za-z0-9_-]{22}$/.test(value))return {channelId:value};if(/^@[\w.-]{3,100}$/.test(value))return {handle:value};
 try{const u=new URL(value);if(u.protocol!=='https:'||!['youtube.com','www.youtube.com','m.youtube.com'].includes(u.hostname)||u.username||u.password||u.port)return null;const parts=u.pathname.split('/').filter(Boolean);if(parts[0]==='channel'&&/^UC[A-Za-z0-9_-]{22}$/.test(parts[1]??''))return {channelId:parts[1]};if(/^@[\w.-]{3,100}$/.test(parts[0]??''))return {handle:parts[0]};}catch{}
 return null;
}
export function youtubeError(status:number,payload:unknown):string{
 const parsed=z.object({error:z.object({errors:z.array(z.object({reason:z.string()})).optional(),details:z.array(z.object({reason:z.string()})).optional()})}).safeParse(payload);
 const reasons=parsed.success?[...(parsed.data.error.errors??[]),...(parsed.data.error.details??[])].map(x=>x.reason):[];
 if(reasons.some(x=>['keyInvalid','API_KEY_INVALID'].includes(x)))return 'Chave da API inválida. Gere ou revise a chave no Google Cloud.';
 if(reasons.some(x=>['accessNotConfigured','SERVICE_DISABLED'].includes(x)))return 'YouTube Data API v3 não habilitada no projeto da chave. Ative-a no Google Cloud.';
 if(reasons.some(x=>['quotaExceeded','dailyLimitExceeded','rateLimitExceeded','userRateLimitExceeded','RESOURCE_EXHAUSTED'].includes(x))||status===429)return 'Limite de consultas do YouTube atingido. Confira a quota do projeto.';
 if(reasons.some(x=>x.startsWith('API_KEY_')||x==='ipRefererBlocked')||status===403)return 'A API recusou a chave. Confira restrições de API e IP de saída da VM no Google Cloud.';
 if(status>=500)return 'YouTube temporariamente indisponível. A coleta será tentada novamente.';
 return 'YouTube recusou a consulta. Confira a integração e o endereço do canal.';
}
const daysAgo=(n:number)=>new Date(Date.now()-n*86400000).toISOString().slice(0,10);
const safeInt=z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0).max(2147483647));
export async function collectStudioMetrics(db:DbOrTx,tenantId:string,opts:{channel:'youtube'|'search_console';channelId?:string;handle?:string;scope:'proprio'|'concorrente'}):Promise<Metric[]> {
 const kind=opts.channel==='youtube'?'youtube':'ga4';
 const [row]=await db.select().from(s.integrations).where(and(eq(s.integrations.tenantId,tenantId),eq(s.integrations.kind,kind),eq(s.integrations.enabled,true))).limit(1);
 if(!row)throw unprocessable('Habilite a integração '+kind+' em Configurações.');
 if(opts.channel==='youtube'){
   const key=row.secrets.apiKey?decryptSecret(row.secrets.apiKey):'';const reference=opts.channelId||opts.handle?opts:opts.scope==='proprio'?youtubeReference(row.config.channelRef??''):null;const id=reference?.channelId,handle=reference?.handle;
   if(!key||!(id&&/^UC[A-Za-z0-9_-]{22}$/.test(id)||!id&&handle&&/^@[\w.-]{3,100}$/.test(handle)))throw unprocessable('Informe o ID de canal YouTube e configure a chave da API.');
   const url=new URL('https://www.googleapis.com/youtube/v3/channels');url.search=new URLSearchParams({part:'statistics',...(id?{id}:{forHandle:handle!}),key}).toString();
   let res:Response;try{res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(8000)});}catch{throw unprocessable('Não foi possível alcançar a API do YouTube. Verifique a rede da VM.');}
   const payload:unknown=await res.json().catch(()=>null);if(!res.ok)throw unprocessable(youtubeError(res.status,payload));
   let data;try{data=z.object({items:z.array(z.object({id:z.string(),statistics:z.object({subscriberCount:safeInt.optional(),hiddenSubscriberCount:z.boolean().optional(),viewCount:safeInt.optional(),videoCount:safeInt.optional()})})).max(1)}).parse(payload);}catch{throw unprocessable('A API retornou indicadores em formato inesperado.');}
   const item=data.items[0];if(!item||(id&&item.id!==id)||!/^UC[A-Za-z0-9_-]{22}$/.test(item.id))throw unprocessable('Canal não localizado. Confira o @perfil ou endereço do YouTube.');
   const stats=item.statistics,date=daysAgo(0),base={channel:'youtube' as const,profile:item.id,scope:opts.scope,startOn:date,endOn:date,source:'https://www.youtube.com/channel/'+item.id};
   const pairs=[['inscritos',stats.hiddenSubscriberCount?undefined:stats.subscriberCount],['visualizacoes',stats.viewCount],['publicacoes',stats.videoCount]] as const;
   return pairs.flatMap(([metric,value])=>value===undefined?[]:[metricInput.parse({...base,metric,basis:metric==='inscritos'?'estoque':'acumulado',value})]);
 }
 if(opts.scope!=='proprio')throw unprocessable('O Search Console consulta somente a propriedade autorizada da BKT.');
 const startOn=daysAgo(32),endOn=daysAgo(3);let data;
 try{
  const token=await getToken(row,'https://www.googleapis.com/auth/webmasters.readonly');
  const url='https://www.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(await searchProperty(row,token,'grupobkt.com.br'))+'/searchAnalytics/query';
  const res=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({startDate:startOn,endDate:endOn,rowLimit:1,dataState:'final'})});
  if(!res.ok)throw Error();data=z.object({rows:z.array(z.object({clicks:z.number().int().nonnegative().max(2147483647),impressions:z.number().int().nonnegative().max(2147483647)})).optional()}).parse(await res.json());
 }catch{throw unprocessable('Search Console indisponível. Autorize a conta de serviço do GA4 no Search Console e habilite a API.');}
 const totals=data.rows?.[0];if(!totals)return [];
 return ([['cliques',totals.clicks],['impressoes',totals.impressions]] as const).map(([metric,value])=>metricInput.parse({channel:'search_console',profile:'grupobkt.com.br',scope:'proprio',startOn,endOn,metric,value,source:'https://search.google.com/search-console'}));
}
