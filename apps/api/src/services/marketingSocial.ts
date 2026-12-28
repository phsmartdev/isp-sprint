import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DbOrTx } from '../db/client';
import { socialConnections } from '../db/marketingSocial';
import { decryptSecret } from './email';
import { metricInput } from './marketingStudio';
import { AppError, unprocessable } from '../http/errors';
import { digitalProfiles } from '../db/marketingRegistry';
import { metaError } from './marketingCompetitivePosts';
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
/** Indicador que a rede não entregou, com o motivo em linguagem simples. Ausência nunca vira zero. */
export type SocialIssue={metrics:string[];reason:string};
type Report={rows:Metric[];issues:SocialIssue[]};
const NO_RESPONSE='A rede não respondeu a esta consulta. Tente coletar de novo.';
const NOT_RETURNED='A rede não devolveu este indicador para o período.';
/** Erro da Graph API com a permissão que falta, quando for o caso. */
async function graphReason(response:Response,permission:string){
 const body:unknown=await response.json().catch(()=>null);
 const code=z.object({error:z.object({code:z.number()})}).safeParse(body);
 const c=code.success?code.data.error.code:null;
 return c===10||c!==null&&c>=200&&c<300||c===null&&response.status===403?'Falta a permissão '+permission+' na conexão com a Meta. Gere um novo token com ela em Conexões.':metaError(body);
}
/** Por que a rede recusou a consulta principal, com o próximo passo. */
/** Motivo curto que o LinkedIn manda no corpo do erro (sem dados sensíveis; no máximo 160 caracteres). */
async function linkedinMessage(response:Response):Promise<string|null>{
 try{const b=z.object({message:z.string()}).partial().safeParse(await response.clone().json());const m=b.success?b.data.message?.replace(/Bearer\s+\S+/gi,'').replace(/\s+/g,' ').trim():'';return m?m.slice(0,160):null;}catch{return null;}
}
async function refused(channel:SocialChannel,response:Response){
 if(channel==='instagram'||channel==='facebook')return graphReason(response,channel==='facebook'?'pages_read_engagement':'instagram_basic');
 if(channel==='spotify'&&response.status===401)return 'O token do Spotify vale só uma hora e já venceu. A coleta contínua exige outro tipo de conexão.';
 const name=channel==='linkedin'?'LinkedIn':channel==='tiktok'?'TikTok':'Spotify';
 if(response.status===401)return 'A conexão com o '+name+' expirou: renove em Conexões.';
 if(response.status===403)return channel==='linkedin'?'O LinkedIn não autorizou a leitura da página. O aplicativo precisa da Community Management API e de um administrador da página.':'O '+name+' não autorizou esta leitura. Confira as permissões do token.';
 if(response.status===404)return 'O '+name+' não encontrou este perfil. Confira o ID em Conexões.';
 if(response.status===426&&channel==='linkedin')return 'A versão da API do LinkedIn não vale mais. Atualize em Conexões, no formato AAAAMM.';
 if(response.status===429)return 'Limite de consultas do '+name+' atingido. Tentamos de novo sozinhos.';
 if(response.status===400&&channel==='linkedin'){
  // O LinkedIn explica o 400 no corpo (message); mostramos o motivo dele, curto e sem o token, para saber o que corrigir.
  const why=await linkedinMessage(response);
  if(why&&/version/i.test(why))return 'O LinkedIn recusou a versão da API ('+why+'). Use em Conexões uma versão já lançada e ativa, no formato AAAAMM (ex.: o mês anterior ao atual).';
  if(why&&/urn|organization|entity/i.test(why))return 'O LinkedIn recusou o ID da página ('+why+'). Use o número que aparece em linkedin.com/company/NÚMERO/admin, não o nome da página.';
  return 'O LinkedIn respondeu com erro 400'+(why?': '+why:'')+'. Confira token, versão e ID em Conexões.';
 }
 return 'O '+name+' respondeu com erro '+response.status+'. Confira token, versão e ID em Conexões.';
}
/** Junta indicadores com o mesmo motivo numa linha só. */
function groupIssues(list:{metric:string;reason:string}[]):SocialIssue[]{
 const by=new Map<string,string[]>();
 for(const {metric,reason} of list)by.set(reason,[...(by.get(reason)??[]),metric]);
 return [...by].map(([reason,metrics])=>({metrics,reason}));
}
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
async function collectInstagramInsights(c:{apiVersion:string;profileId:string;profileUrl:string},headers:Record<string,string>,date:string,period?:InsightPeriod):Promise<Report>{
 const until=period?Date.parse(period.endOn+'T00:00:00Z')+86400000:Date.parse(date+'T00:00:00Z'),since=period?Date.parse(period.startOn+'T00:00:00Z'):until-30*86400000;
 const startOn=new Date(since).toISOString().slice(0,10),endOn=new Date(until-86400000).toISOString().slice(0,10);
 const request=async (metrics:readonly (typeof instagramInsightMetrics[number])[])=>{
  const url=new URL('https://graph.facebook.com/'+c.apiVersion+'/'+c.profileId+'/insights');
  url.search=new URLSearchParams({metric:metrics.map(([name])=>name).join(','),period:'day',metric_type:'total_value',since:String(since/1000),until:String(until/1000)}).toString();
  try{
   const response=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(8000)});
   if(!response.ok)return {retry:response.status===400,rows:[] as Metric[],reason:await graphReason(response,'instagram_manage_insights')};
   const payload=await response.json() as {data?:unknown};
   if(!Array.isArray(payload?.data))return {retry:false,rows:[] as Metric[],reason:NOT_RETURNED};
   const rows:Metric[]=[];
   for(const [name,metric] of metrics){
    const entry=payload.data.find((r)=>r&&typeof r==='object'&&r.name===name);
    const value=entry?.total_value?.value;
    if(typeof value!=='number'||!Number.isInteger(value)||value<0||value>2147483647)continue;
    rows.push(metricInput.parse({channel:'instagram',profile:c.profileId,scope:'proprio',startOn,endOn,metric,basis:'periodo',value,source:c.profileUrl}));
   }
   return {retry:false,rows,reason:NOT_RETURNED};
  }catch{return {retry:false,rows:[] as Metric[],reason:NO_RESPONSE};}
 };
 const result=await request(instagramInsightMetrics);
 // Some versions/accounts reject one metric in a combined query.
 const parts=result.retry?await Promise.all(instagramInsightMetrics.map(async m=>({metrics:[m],...await request([m])}))):[{metrics:[...instagramInsightMetrics],...result}];
 const rows=parts.flatMap(x=>x.rows),missing:{metric:string;reason:string}[]=[];
 for(const part of parts)for(const [,metric] of part.metrics)if(metric!=='cliques'&&!part.rows.some(r=>r.metric===metric))missing.push({metric,reason:part.reason});
 const mentions=await countInstagramMentions(c,headers,since,until);
 if(mentions!==null)rows.push(metricInput.parse({channel:'instagram',profile:c.profileId,scope:'proprio',startOn,endOn,metric:'mencoes',basis:'periodo',value:mentions,source:c.profileUrl}));
 else missing.push({metric:'mencoes',reason:'A Meta não liberou as marcações. Confira a permissão instagram_manage_comments em Conexões.'});
 return {rows,issues:groupIssues(missing)};
}
/** Menções = publicações de terceiros que marcaram a conta no período (aresta /tags). null quando a Meta não libera: nunca vira zero. */
export async function countInstagramMentions(c:{apiVersion:string;profileId:string},headers:Record<string,string>,since:number,until:number):Promise<number|null>{
 let url:URL|null=new URL('https://graph.facebook.com/'+c.apiVersion+'/'+c.profileId+'/tags');
 url.search=new URLSearchParams({fields:'timestamp',limit:'100'}).toString();
 let total=0;
 for(let page=0;url&&page<5;page++){
  try{
   const response:Response=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(8000)});
   if(!response.ok)return null;
   const body=z.object({data:z.array(z.object({timestamp:z.string().optional()})).max(100),paging:z.object({next:z.string().url().optional()}).optional()}).safeParse(await response.json());
   if(!body.success)return null;
   let older=false;
   for(const item of body.data.data){const t=Date.parse(item.timestamp??'');if(!Number.isFinite(t))continue;if(t<since){older=true;continue;}if(t<until)total++;}
   const next:string|undefined=body.data.paging?.next;
   url=!older&&next&&new URL(next).hostname==='graph.facebook.com'?new URL(next):null;
  }catch{return null;}
 }
 return url?null:total;
}

/** Últimos 30 dias completos (UTC), a mesma janela dos insights do Instagram. */
function lastMonth(date:string){
 const until=Date.parse(date+'T00:00:00Z'),since=until-30*86400000;
 return {since,until,startOn:new Date(since).toISOString().slice(0,10),endOn:new Date(until-86400000).toISOString().slice(0,10)};
}
/** Reações, comentários e compartilhamentos somados nas publicações da Página feitas no período. */
async function collectFacebookPosts(c:{apiVersion:string;profileId:string;profileUrl:string},headers:Record<string,string>,date:string):Promise<Report>{
 const {since,until,startOn,endOn}=lastMonth(date),names=['curtidas','comentarios','compartilhamentos'] as const;
 const fail=(reason:string):Report=>({rows:[],issues:[{metrics:[...names],reason}]});
 const total=z.object({summary:z.object({total_count:count})}).optional();
 const post=z.object({created_time:z.string(),reactions:total,comments:total,shares:z.object({count}).optional()});
 let url:URL|null=new URL('https://graph.facebook.com/'+c.apiVersion+'/'+c.profileId+'/published_posts');
 url.search=new URLSearchParams({fields:'created_time,shares,reactions.limit(0).summary(total_count),comments.limit(0).summary(total_count)',limit:'50'}).toString();
 const sum={curtidas:0,comentarios:0,compartilhamentos:0},absent=new Set<string>();
 try{
  for(let page=0;url;page++){
   // Uma soma parcial pareceria queda de desempenho: melhor informar que ficou incompleta.
   if(page>=10)return fail('Há publicações demais no período para somar com segurança.');
   const response:Response=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(8000)});
   if(!response.ok)return fail(await graphReason(response,'pages_read_engagement e pages_read_user_content'));
   const body=z.object({data:z.array(post).max(100),paging:z.object({next:z.string().url().optional()}).optional()}).safeParse(await response.json());
   if(!body.success)return fail('A Meta respondeu num formato inesperado.');
   let older=false;
   for(const item of body.data.data){
    const t=Date.parse(item.created_time);if(!Number.isFinite(t))continue;
    if(t<since){older=true;continue;}if(t>=until)continue;
    if(item.reactions)sum.curtidas+=item.reactions.summary.total_count;else absent.add('curtidas');
    if(item.comments)sum.comentarios+=item.comments.summary.total_count;else absent.add('comentarios');
    // A Meta omite "shares" quando a publicação não foi compartilhada.
    sum.compartilhamentos+=item.shares?.count??0;
   }
   const next:string|undefined=body.data.paging?.next;
   url=!older&&next&&new URL(next).hostname==='graph.facebook.com'?new URL(next):null;
  }
 }catch{return fail(NO_RESPONSE);}
 return {rows:names.filter(x=>!absent.has(x)).map(metric=>metricInput.parse({channel:'facebook',profile:c.profileId,scope:'proprio',startOn,endOn,metric,basis:'periodo',value:sum[metric],source:c.profileUrl})),
  issues:absent.size?[{metrics:[...absent],reason:'A Meta não devolveu este número nas publicações. Confira a permissão pages_read_user_content.'}]:[]};
}
/** Resultado orgânico da página do LinkedIn, somado dia a dia. */
async function collectLinkedinShares(c:{profileId:string;profileUrl:string},headers:Record<string,string>,date:string):Promise<Report>{
 const {since,until,startOn,endOn}=lastMonth(date);
 const fields=[['likeCount','curtidas'],['commentCount','comentarios'],['shareCount','compartilhamentos'],['impressionCount','impressoes']] as const;
 const fail=(reason:string):Report=>({rows:[],issues:[{metrics:fields.map(f=>f[1]),reason}]});
 // Rest.li exige os parênteses e dois-pontos literais na estrutura de timeIntervals.
 const url=new URL('https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=urn%3Ali%3Aorganization%3A'+c.profileId+'&timeIntervals=(timeRange:(start:'+since+',end:'+until+'),timeGranularityType:DAY)');
 try{
  const response=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(8000)});
  if(response.status===401)return fail('A conexão com o LinkedIn expirou: renove em Conexões.');
  if(response.status===403)return fail('Falta a permissão rw_organization_admin, autorizada por um administrador da página do LinkedIn.');
  if(!response.ok)return fail('O LinkedIn recusou a consulta. Confira se a versão da API em Conexões ainda está ativa.');
  // likeCount pode vir negativo num dia (descurtida de publicação patrocinada).
  const n=z.number().int();
  const body=z.object({elements:z.array(z.object({totalShareStatistics:z.object({likeCount:n,commentCount:n,shareCount:n,impressionCount:n}).partial()})),paging:z.object({total:n.optional()}).optional()}).safeParse(await response.json());
  if(!body.success)return fail('O LinkedIn respondeu num formato inesperado.');
  const days=body.data.elements;
  if(!days.length)return fail(NOT_RETURNED);
  if((body.data.paging?.total??0)>days.length)return fail('O LinkedIn devolveu só parte do período.');
  const rows:Metric[]=[],missing:{metric:string;reason:string}[]=[];
  for(const [field,metric] of fields){
   const values=days.map(d=>d.totalShareStatistics[field]),value=values.reduce<number>((a,v)=>a+(v??0),0);
   if(values.some(v=>v===undefined)||value<0)missing.push({metric,reason:NOT_RETURNED});
   else rows.push(metricInput.parse({channel:'linkedin',profile:c.profileId,scope:'proprio',startOn,endOn,metric,basis:'periodo',value,source:c.profileUrl}));
  }
  return {rows,issues:groupIssues(missing)};
 }catch{return fail(NO_RESPONSE);}
}
/** Guarda no perfil próprio o que faltou na última coleta (Saúde da coleta). */
export async function saveCollectIssues(db:DbOrTx,tenantId:string,channel:string,profileId:string,issues:SocialIssue[]){
 await db.update(digitalProfiles).set({lastCollectIssues:issues}).where(and(eq(digitalProfiles.tenantId,tenantId),eq(digitalProfiles.channel,channel),eq(digitalProfiles.profileId,profileId)));
}

export async function collectSocial(db:DbOrTx,tenantId:string,channel:SocialChannel,profileId?:string,period?:InsightPeriod):Promise<Metric[]>{
 return (await collectSocialReport(db,tenantId,channel,profileId,period)).rows;
}
export async function collectSocialReport(db:DbOrTx,tenantId:string,channel:SocialChannel,profileId?:string,period?:InsightPeriod):Promise<Report>{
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
  if(!response.ok)throw unprocessable(await refused(channel,response));
  const data:unknown=await response.json();
  if(channel==='instagram'){const x=z.object({id:z.string(),followers_count:count.optional(),media_count:count.optional()}).parse(data);if(x.id!==c.profileId)throw Error('identity');pairs=[['seguidores',x.followers_count],['publicacoes',x.media_count]];}
  if(channel==='facebook'){const x=z.object({id:z.string(),followers_count:count.optional(),fan_count:count.optional()}).parse(data);if(x.id!==c.profileId)throw Error('identity');pairs=[['seguidores',x.followers_count],['curtidas',x.fan_count]];}
  if(channel==='linkedin'){const x=z.object({firstDegreeSize:count}).parse(data);pairs=[['seguidores',x.firstDegreeSize]];}
  if(channel==='tiktok'){const x=z.object({error:z.object({code:z.literal('ok')}),data:z.object({user:z.object({open_id:z.string(),follower_count:count.optional(),likes_count:count.optional(),video_count:count.optional()})})}).parse(data).data.user;if(x.open_id!==c.profileId)throw Error('identity');pairs=[['seguidores',x.follower_count],['curtidas',x.likes_count],['publicacoes',x.video_count]];}
  if(channel==='spotify'){const x=z.object({id:z.string(),total_episodes:count}).parse(data);if(x.id!==c.profileId)throw Error('identity');pairs=[['episodios',x.total_episodes]];}
 }catch(err){if(err instanceof AppError)throw err;throw unprocessable('O canal não respondeu com dados autorizados. Confira token, versão, escopos e ID da conta.');}
 const snapshots=pairs.flatMap(([metric,value])=>value===undefined?[]:[metricInput.parse({channel,profile:c.profileId,scope:'proprio',startOn:date,endOn:date,metric,basis:['seguidores','inscritos'].includes(metric)?'estoque':'acumulado',value,source:c.profileUrl})]);
 const extra:Report=channel==='instagram'?await collectInstagramInsights(c,headers,date,period):channel==='facebook'?await collectFacebookPosts(c,headers,date):channel==='linkedin'?await collectLinkedinShares(c,headers,date):{rows:[],issues:[]};
 return {rows:[...snapshots,...extra.rows],issues:extra.issues};
}
