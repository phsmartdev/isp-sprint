import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DbOrTx } from '../db/client';
import { socialConnections } from '../db/marketingSocial';
import { decryptSecret } from './email';
import { metricInput } from './marketingStudio';
import { unprocessable } from '../http/errors';
export const socialChannels=['instagram','facebook','linkedin','tiktok','spotify'] as const;
type SocialChannel=typeof socialChannels[number];
const domains:Record<SocialChannel,string[]>={instagram:['instagram.com','www.instagram.com'],facebook:['facebook.com','www.facebook.com'],linkedin:['linkedin.com','www.linkedin.com'],tiktok:['tiktok.com','www.tiktok.com'],spotify:['open.spotify.com']};
export const socialConfig=z.object({channel:z.enum(socialChannels),profileId:z.string().trim().min(1).max(100),profileUrl:z.string().url().max(250),apiVersion:z.string().trim().max(16).default(''),token:z.string().trim().min(10).max(4096),brandId:z.string().uuid().optional()}).superRefine((data,ctx)=>{
 const bad=(path:string,message:string)=>ctx.addIssue({code:'custom',path:[path],message});
 try{const u=new URL(data.profileUrl);if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||!domains[data.channel].includes(u.hostname))bad('profileUrl','Informe a URL oficial do perfil, sem parâmetros.');}catch{bad('profileUrl','URL inválida.');}
 if(!/^[A-Za-z0-9_-]+$/.test(data.profileId))bad('profileId','ID inválido.');
 if(['instagram','facebook','linkedin'].includes(data.channel)&&!/^\d{1,24}$/.test(data.profileId))bad('profileId','Informe o ID numérico da conta.');
 if(['instagram','facebook'].includes(data.channel)&&!/^v\d{1,2}\.\d$/.test(data.apiVersion))bad('apiVersion','Informe uma versão Graph API autorizada, ex. v27.0.');
 if(data.channel==='linkedin'&&!/^20\d{2}(0[1-9]|1[0-2])$/.test(data.apiVersion))bad('apiVersion','Informe a versão ativa no padrão AAAAMM.');
});
const count=z.number().int().nonnegative().max(2147483647);
type Metric=z.infer<typeof metricInput>;
export async function resolveSocialConnection(db:DbOrTx,tenantId:string,channel:SocialChannel,profileId?:string){
 const rows=await db.select().from(socialConnections).where(and(eq(socialConnections.tenantId,tenantId),eq(socialConnections.channel,channel),profileId?eq(socialConnections.profileId,profileId):undefined)).limit(2);
 if(!rows.length)throw unprocessable('Configure a conexão oficial deste canal com um token de leitura.');
 if(rows.length!==1)throw unprocessable('Selecione o perfil específico desta plataforma.');
 return rows[0]!;
}

// Account insights are period totals, not lifetime counters. A missing/denied
// metric remains absent; never manufacture a zero or discard a valid snapshot.
const instagramInsightMetrics=[
 ['reach','alcance'],['likes','curtidas'],['comments','comentarios'],
 ['profile_links_taps','cliques'],['views','visualizacoes'],['shares','compartilhamentos'],['saves','salvamentos'],
] as const;
export const instagramInsightPeriod=z.object({startOn:z.string().date(),endOn:z.string().date()}).refine(p=>p.startOn<=p.endOn&&p.endOn<new Date().toISOString().slice(0,10)&&Date.parse(p.endOn)-Date.parse(p.startOn)<30*86400000,'Escolha até 30 dias completos, encerrados antes de hoje.');
type InsightPeriod=z.infer<typeof instagramInsightPeriod>;
async function collectInstagramInsights(c:{apiVersion:string;profileId:string;profileUrl:string},headers:Record<string,string>,date:string,period?:InsightPeriod):Promise<Metric[]>{
 const until=period?Date.parse(period.endOn+'T00:00:00Z')+86400000:Date.parse(date+'T00:00:00Z'),since=period?Date.parse(period.startOn+'T00:00:00Z'):until-30*86400000;
 const startOn=new Date(since).toISOString().slice(0,10),endOn=new Date(until-86400000).toISOString().slice(0,10);
 const request=async (metrics:readonly (typeof instagramInsightMetrics[number])[])=>{
  const url=new URL('https://graph.facebook.com/'+c.apiVersion+'/'+c.profileId+'/insights');
  url.search=new URLSearchParams({metric:metrics.map(([name])=>name).join(','),period:'day',metric_type:'total_value',since:String(since/1000),until:String(until/1000)}).toString();
  try{
   const response=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(8000)});
   if(!response.ok)return {retry:response.status===400,rows:[] as Metric[]};
   const payload=await response.json() as {data?:unknown};
   if(!Array.isArray(payload?.data))return {retry:false,rows:[] as Metric[]};
   const rows:Metric[]=[];
   for(const [name,metric] of metrics){
    const entry=payload.data.find((r)=>r&&typeof r==='object'&&r.name===name);
    const value=entry?.total_value?.value;
    if(typeof value!=='number'||!Number.isInteger(value)||value<0||value>2147483647)continue;
    rows.push(metricInput.parse({channel:'instagram',profile:c.profileId,scope:'proprio',startOn,endOn,metric,basis:'periodo',value,source:c.profileUrl}));
   }
   return {retry:false,rows};
  }catch{return {retry:false,rows:[] as Metric[]};}
 };
 const result=await request(instagramInsightMetrics);
 // Some versions/accounts reject one metric in a combined query.
 const rows=result.retry?(await Promise.all(instagramInsightMetrics.map(metric=>request([metric])))).flatMap(x=>x.rows):result.rows;
 const mentions=await countInstagramMentions(c,headers,since,until);
 if(mentions!==null)rows.push(metricInput.parse({channel:'instagram',profile:c.profileId,scope:'proprio',startOn,endOn,metric:'mencoes',basis:'periodo',value:mentions,source:c.profileUrl}));
 return rows;
}
/** Menções = publicações de terceiros que marcaram a conta no período (aresta /tags). null quando a Meta não libera: nunca vira zero. */
export async function countInstagramMentions(c:{apiVersion:string;profileId:string},headers:Record<string,string>,since:number,until:number):Promise<number|null>{
 let url:URL|null=new URL('https://graph.facebook.com/'+c.apiVersion+'/'+c.profileId+'/tags');
 url.search=new URLSearchParams({fields:'timestamp',limit:'100'}).toString();
 let total=0;
 for(let page=0;url&&page<5;page++){
  try{
   const response:Response=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(8000)});
   if(!response.ok)return page?total:null;
   const body=z.object({data:z.array(z.object({timestamp:z.string().optional()})).max(100),paging:z.object({next:z.string().url().optional()}).optional()}).safeParse(await response.json());
   if(!body.success)return page?total:null;
   let older=false;
   for(const item of body.data.data){const t=Date.parse(item.timestamp??'');if(!Number.isFinite(t))continue;if(t<since){older=true;continue;}if(t<until)total++;}
   const next:string|undefined=body.data.paging?.next;
   url=!older&&next&&new URL(next).hostname==='graph.facebook.com'?new URL(next):null;
  }catch{return page?total:null;}
 }
 return total;
}

export async function collectSocial(db:DbOrTx,tenantId:string,channel:SocialChannel,profileId?:string,period?:InsightPeriod):Promise<Metric[]>{
 if(period&&(channel!=='instagram'||!instagramInsightPeriod.safeParse(period).success))throw unprocessable('Período inválido para consulta de insights.');
 const c=await resolveSocialConnection(db,tenantId,channel,profileId);
 const token=decryptSecret(c.encryptedToken);if(!token)throw unprocessable('Token indisponível. Reconfigure a conexão.');
 const checked=socialConfig.safeParse({...c,token});if(!checked.success)throw unprocessable('Revise os parâmetros da conexão.');
 const headers:Record<string,string>={Authorization:'Bearer '+token,Accept:'application/json'};const date=new Date().toISOString().slice(0,10);
 let url:URL;let pairs:[Metric['metric'],number|undefined][]=[];
 try{
  switch(channel){
   case 'instagram':url=new URL('https://graph.facebook.com/'+c.apiVersion+'/'+c.profileId);url.search=new URLSearchParams({fields:'id,followers_count,media_count'}).toString();break;
   case 'facebook':url=new URL('https://graph.facebook.com/'+c.apiVersion+'/'+c.profileId);url.searchParams.set('fields','id,followers_count,fan_count');break;
   case 'linkedin':url=new URL('https://api.linkedin.com/rest/networkSizes/urn:li:organization:'+c.profileId);url.searchParams.set('edgeType','COMPANY_FOLLOWED_BY_MEMBER');headers['Linkedin-Version']=c.apiVersion;headers['X-Restli-Protocol-Version']='2.0.0';break;
   case 'tiktok':url=new URL('https://open.tiktokapis.com/v2/user/info/');url.searchParams.set('fields','open_id,follower_count,likes_count,video_count');break;
   case 'spotify':url=new URL('https://api.spotify.com/v1/shows/'+c.profileId);url.searchParams.set('market','BR');break;
  }
  const response=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error('provider');
  const data:unknown=await response.json();
  if(channel==='instagram'){const x=z.object({id:z.string(),followers_count:count.optional(),media_count:count.optional()}).parse(data);if(x.id!==c.profileId)throw Error('identity');pairs=[['seguidores',x.followers_count],['publicacoes',x.media_count]];}
  if(channel==='facebook'){const x=z.object({id:z.string(),followers_count:count.optional(),fan_count:count.optional()}).parse(data);if(x.id!==c.profileId)throw Error('identity');pairs=[['seguidores',x.followers_count],['curtidas',x.fan_count]];}
  if(channel==='linkedin'){const x=z.object({firstDegreeSize:count}).parse(data);pairs=[['seguidores',x.firstDegreeSize]];}
  if(channel==='tiktok'){const x=z.object({error:z.object({code:z.literal('ok')}),data:z.object({user:z.object({open_id:z.string(),follower_count:count.optional(),likes_count:count.optional(),video_count:count.optional()})})}).parse(data).data.user;if(x.open_id!==c.profileId)throw Error('identity');pairs=[['seguidores',x.follower_count],['curtidas',x.likes_count],['publicacoes',x.video_count]];}
  if(channel==='spotify'){const x=z.object({id:z.string(),total_episodes:count}).parse(data);if(x.id!==c.profileId)throw Error('identity');pairs=[['episodios',x.total_episodes]];}
 }catch{throw unprocessable('O canal não respondeu com dados autorizados. Confira token, versão, escopos e ID da conta.');}
 const snapshots=pairs.flatMap(([metric,value])=>value===undefined?[]:[metricInput.parse({channel,profile:c.profileId,scope:'proprio',startOn:date,endOn:date,metric,basis:['seguidores','inscritos'].includes(metric)?'estoque':'acumulado',value,source:c.profileUrl})]);
 return channel==='instagram'?[...snapshots,...await collectInstagramInsights(c,headers,date,period)]:snapshots;
}
