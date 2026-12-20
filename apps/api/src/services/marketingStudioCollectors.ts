import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { decryptSecret } from './email';
import { getToken } from './digitalMarketing';
import { metricInput } from './marketingStudio';
import { unprocessable } from '../http/errors';

type Metric=z.infer<typeof metricInput>;
const daysAgo=(n:number)=>new Date(Date.now()-n*86400000).toISOString().slice(0,10);
const safeInt=z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0).max(2147483647));
export async function collectStudioMetrics(db:DbOrTx,tenantId:string,opts:{channel:'youtube'|'search_console';channelId?:string;handle?:string;scope:'proprio'|'concorrente'}):Promise<Metric[]> {
 const kind=opts.channel==='youtube'?'youtube':'ga4';
 const [row]=await db.select().from(s.integrations).where(and(eq(s.integrations.tenantId,tenantId),eq(s.integrations.kind,kind),eq(s.integrations.enabled,true))).limit(1);
 if(!row)throw unprocessable('Habilite a integração '+kind+' em Configurações.');
 if(opts.channel==='youtube'){
   const key=decryptSecret(row.secrets.apiKey??'');const id=opts.channelId;
   if(!key||!(id&&/^UC[A-Za-z0-9_-]{22}$/.test(id)||!id&&opts.handle&&/^@[\w.-]{3,100}$/.test(opts.handle)))throw unprocessable('Informe o ID de canal YouTube e configure a chave da API.');
   const url=new URL('https://www.googleapis.com/youtube/v3/channels');url.search=new URLSearchParams({part:'statistics',...(id?{id}:{forHandle:opts.handle!}),key}).toString();
   let data;try{const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(8000)});if(!res.ok)throw Error();data=z.object({items:z.array(z.object({id:z.string(),statistics:z.object({subscriberCount:safeInt.optional(),hiddenSubscriberCount:z.boolean().optional(),viewCount:safeInt.optional(),videoCount:safeInt.optional()})})).max(1)}).parse(await res.json());}catch{throw unprocessable('YouTube não respondeu. Confira a chave, a quota e o ID do canal.');}
   const item=data.items[0];if(!item||(id&&item.id!==id)||!/^UC[A-Za-z0-9_-]{22}$/.test(item.id))return [];
   const stats=item.statistics,date=daysAgo(0),base={channel:'youtube' as const,profile:item.id,scope:opts.scope,startOn:date,endOn:date,source:'https://www.youtube.com/channel/'+item.id};
   const pairs=[['inscritos',stats.hiddenSubscriberCount?undefined:stats.subscriberCount],['visualizacoes',stats.viewCount],['publicacoes',stats.videoCount]] as const;
   return pairs.flatMap(([metric,value])=>value===undefined?[]:[metricInput.parse({...base,metric,basis:metric==='inscritos'?'estoque':'acumulado',value})]);
 }
 if(opts.scope!=='proprio')throw unprocessable('O Search Console consulta somente a propriedade autorizada da BKT.');
 const startOn=daysAgo(32),endOn=daysAgo(3);let data;
 try{
  const token=await getToken(row,'https://www.googleapis.com/auth/webmasters.readonly');
  const url='https://www.googleapis.com/webmasters/v3/sites/'+encodeURIComponent('sc-domain:grupobkt.com.br')+'/searchAnalytics/query';
  const res=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({startDate:startOn,endDate:endOn,rowLimit:1,dataState:'final'})});
  if(!res.ok)throw Error();data=z.object({rows:z.array(z.object({clicks:z.number().int().nonnegative().max(2147483647),impressions:z.number().int().nonnegative().max(2147483647)})).optional()}).parse(await res.json());
 }catch{throw unprocessable('Search Console indisponível. Autorize a conta de serviço do GA4 na propriedade de domínio e habilite a API.');}
 const totals=data.rows?.[0];if(!totals)return [];
 return ([['cliques',totals.clicks],['impressoes',totals.impressions]] as const).map(([metric,value])=>metricInput.parse({channel:'search_console',profile:'grupobkt.com.br',scope:'proprio',startOn,endOn,metric,value,source:'https://search.google.com/search-console'}));
}
