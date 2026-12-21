import { collectInstagramPosts } from './marketingCompetitivePosts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB, DbOrTx } from '../db/client';
import { digitalEntities as e, digitalProfiles as p } from '../db/marketingRegistry';
import { socialConnections as c } from '../db/marketingSocial';
import { studioMetrics as m } from '../db/marketingStudio';
import { metricInput } from './marketingStudio';
import { collectStudioMetrics } from './marketingStudioCollectors';
import { decryptSecret } from './email';
import { usersWithModule } from './moduleAccess';
import { AppError, notFound, unprocessable } from '../http/errors';

export const publicChannels=['instagram','facebook','linkedin','youtube','spotify'] as const;
type Channel=typeof publicChannels[number];
type Profile=Pick<typeof p.$inferSelect,'id'|'channel'|'profileUrl'|'profileId'>;
type Credential={profileId:string;apiVersion:string;token:string};
type Metric=z.infer<typeof metricInput>;
const count=z.number().int().min(0).max(2147483647).optional();
const supported=(channel:string):channel is Channel=>publicChannels.some(x=>x===channel);
const day=()=>new Date().toISOString().slice(0,10);
function pathOf(profile:Profile,hosts:string[]){
 const u=new URL(profile.profileUrl);
 if(u.protocol!=='https:'||u.username||u.password||u.port||!hosts.includes(u.hostname))throw unprocessable('Informe a URL oficial do perfil.');
 return u.pathname.split('/').filter(Boolean);
}
function numeric(value:string|null|undefined){return value&&/^\d{1,24}$/.test(value)?value:null;}
function metricRows(profile:Profile,pairs:[Metric['metric'],number|undefined][]):Metric[]{
 const date=day();
 return pairs.flatMap(([metric,value])=>value===undefined?[]:[metricInput.parse({channel:profile.channel,profile:profile.profileId??profile.id,scope:'concorrente',startOn:date,endOn:date,metric,basis:['seguidores','inscritos'].includes(metric)?'estoque':'acumulado',value,source:profile.profileUrl})]);
}
async function request(url:URL,headers:Record<string,string>){
 const res=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!res.ok)throw unprocessable('A API oficial não autorizou a consulta. Confira os escopos, a aprovação do aplicativo e o perfil.');
 return res.json() as Promise<unknown>;
}
export async function publicSocialMetrics(profile:Profile,credential:Credential):Promise<Metric[]>{
 const {token,profileId,apiVersion}=credential;
 const headers:Record<string,string>={Authorization:'Bearer '+token,Accept:'application/json'};
 if(profile.channel==='instagram'){
  const [username,...extra]=pathOf(profile,['instagram.com','www.instagram.com']);
  if(!username||extra.length||! /^(?!.*\.\.)[A-Za-z0-9_.]{1,30}$/.test(username)||!numeric(profileId)||!/^v\d{1,2}\.\d$/.test(apiVersion))throw unprocessable('Informe o perfil profissional do Instagram e configure a conexão Meta.');
  const url=new URL('https://graph.facebook.com/'+apiVersion+'/'+profileId);
  url.searchParams.set('fields','business_discovery.username('+username+'){id,username,followers_count,media_count}');
  const result=z.object({business_discovery:z.object({id:z.string().optional(),username:z.string(),followers_count:count,media_count:count})}).parse(await request(url,headers)).business_discovery;
  if(result.username.toLowerCase()!==username.toLowerCase()||(profile.profileId&&result.id!==profile.profileId))throw unprocessable('A API retornou outro perfil.');
  return metricRows(profile,[['seguidores',result.followers_count],['publicacoes',result.media_count]]);
 }
 if(profile.channel==='facebook'){
  const [slug]=pathOf(profile,['facebook.com','www.facebook.com']);
  const id=numeric(profile.profileId??slug);
  if(!id||!/^v\d{1,2}\.\d$/.test(apiVersion))throw unprocessable('Informe o ID numérico da Página Facebook e uma conexão Meta com acesso público aprovado.');
  const url=new URL('https://graph.facebook.com/'+apiVersion+'/'+id);
  url.searchParams.set('fields','id,followers_count');
  const result=z.object({id:z.string(),followers_count:count}).parse(await request(url,headers));
  if(result.id!==id)throw unprocessable('A API retornou outra página.');
  return metricRows(profile,[['seguidores',result.followers_count]]);
 }
 if(profile.channel==='linkedin'){
  const [kind,slug,...extra]=pathOf(profile,['linkedin.com','www.linkedin.com']);
  if(!slug||extra.length||!['company','showcase'].includes(kind??'')||!/^20\d{2}(0[1-9]|1[0-2])$/.test(apiVersion))throw unprocessable('Informe o perfil corporativo do LinkedIn e uma versão autorizada.');
  headers['Linkedin-Version']=apiVersion;headers['X-Restli-Protocol-Version']='2.0.0';
  let id=numeric(profile.profileId??slug);
  if(!id){
   if(!/^[A-Za-z0-9_-]{1,100}$/.test(slug))throw unprocessable('Informe o endereço corporativo do LinkedIn.');
   const lookup=new URL('https://api.linkedin.com/rest/organization');
   lookup.search=new URLSearchParams({q:'vanityName',vanityName:slug}).toString();
   const result=z.object({elements:z.array(z.object({id:z.union([z.number().int().positive().safe(),z.string().regex(/^\d{1,24}$/)]),vanityName:z.string()}))}).parse(await request(lookup,headers));
   const found=result.elements.find(x=>x.vanityName.toLowerCase()===slug.toLowerCase());
   if(!found)throw unprocessable('Organização não encontrada. Informe o ID oficial.');
   id=String(found.id);
  }
  const url=new URL('https://api.linkedin.com/rest/networkSizes/urn:li:organization:'+id);
  url.searchParams.set('edgeType','COMPANY_FOLLOWED_BY_MEMBER');
  const result=z.object({firstDegreeSize:count}).parse(await request(url,headers));
  return metricRows(profile,[['seguidores',result.firstDegreeSize]]);
 }
 if(profile.channel==='spotify'){
  const [kind,id,...extra]=pathOf(profile,['open.spotify.com']);
  if(kind!=='show'||!id||extra.length||! /^[A-Za-z0-9]{22}$/.test(id)||(profile.profileId&&profile.profileId!==id))throw unprocessable('Informe a URL oficial do podcast (Spotify show).');
  const url=new URL('https://api.spotify.com/v1/shows/'+id);url.searchParams.set('market','BR');
  const result=z.object({id:z.string(),total_episodes:count}).parse(await request(url,headers));
  if(result.id!==id)throw unprocessable('A API retornou outro podcast.');
  return metricRows(profile,[['episodios',result.total_episodes]]);
 }
 throw unprocessable('Esta rede não oferece coleta pública por esta conexão.');
}
async function fetchMetrics(db:DbOrTx,tenantId:string,profile:Profile,allowed:Set<string>){
 if(profile.channel==='youtube'){
  const [kind,slug]=pathOf(profile,['youtube.com','www.youtube.com']);
  const channelId=profile.profileId??(kind==='channel'?slug:undefined);
  const handle=!channelId&&kind?.startsWith('@')?kind:undefined;
  const rows=await collectStudioMetrics(db,tenantId,{channel:'youtube',scope:'concorrente',channelId,handle});
  return rows.map(row=>({...row,profile:profile.profileId??profile.id,source:profile.profileUrl}));
 }
 if(!supported(profile.channel))throw unprocessable('O TikTok requer autorização do titular. Registre os dados públicos manualmente.');
 const channels=profile.channel==='facebook'?['facebook','instagram']:[profile.channel];
 const connections=await db.select().from(c).where(and(eq(c.tenantId,tenantId),inArray(c.channel,channels)));
 const credential=channels.flatMap(channel=>connections.filter(x=>x.channel===channel)).find(x=>x.configuredBy&&allowed.has(x.configuredBy));
 if(!credential)throw unprocessable('Conecte o canal oficial da BKT e autorize o acesso aos dados públicos.');
 const token=decryptSecret(credential.encryptedToken);
 if(!token)throw unprocessable('Renove a conexão oficial.');
 try{const metrics=await publicSocialMetrics(profile,{...credential,token});if(profile.channel==='instagram'){const [username]=pathOf(profile,['instagram.com','www.instagram.com']);if(username)await collectInstagramPosts(db,tenantId,profile.id,{...credential,token},username).catch(()=>0);}return metrics;}catch(err){if(err instanceof AppError)throw err;throw unprocessable('A API não retornou indicadores públicos válidos. Confira a conexão e permissões.');}
}
export async function collectCompetitor(db:DB,tenantId:string,actorId:string,id:string,allowed:Set<string>){
 return db.transaction(async tx=>{
  const lock=await tx.execute<{locked:boolean}>(sql`select pg_try_advisory_xact_lock(hashtext(${tenantId+':marketing-competitor:'+id})) as locked`);
  if(!lock.rows[0]?.locked)return {count:0,message:'Coleta já em andamento.'};
  const [profile]=await tx.select({id:p.id,channel:p.channel,profileId:p.profileId,profileUrl:p.profileUrl}).from(p).innerJoin(e,and(eq(e.id,p.entityId),eq(e.tenantId,p.tenantId))).where(and(eq(p.tenantId,tenantId),eq(p.id,id),eq(p.active,true),eq(e.active,true),eq(e.scope,'concorrente'))).for('update').limit(1);
  if(!profile)throw notFound('Perfil concorrente ativo não encontrado.');
  const [already]=await tx.select({id:m.id}).from(m).where(and(eq(m.tenantId,tenantId),eq(m.channel,profile.channel),eq(m.scope,'concorrente'),eq(m.method,'api'),eq(m.endOn,day()),inArray(m.profile,[profile.id,...(profile.profileId?[profile.profileId]:[])]))).limit(1);
  if(already)return {count:0,message:'Indicadores deste perfil já coletados hoje.'};
  const rows=await fetchMetrics(tx,tenantId,profile,allowed);
  for(const row of rows)await tx.insert(m).values({...row,tenantId,actorId,method:'api'}).onConflictDoUpdate({target:[m.tenantId,m.channel,m.profile,m.scope,m.startOn,m.endOn,m.metric,m.method,m.basis],set:{value:row.value,source:row.source,updatedAt:new Date(),actorId}});
  return {count:rows.length,message:rows.length?'Indicadores públicos recebidos.':'A fonte não retornou indicadores públicos.'};
 });
}
export async function collectCompetitorsDaily(db:DB,tenantId:string){
 const allowed=await usersWithModule(db,tenantId,'marketing','campanhas');
 const actorId=[...allowed].sort()[0];
 if(!actorId)return {attempted:0,received:0,failed:0};
 const profiles=await db.select({id:p.id}).from(p).innerJoin(e,and(eq(e.id,p.entityId),eq(e.tenantId,p.tenantId))).where(and(eq(p.tenantId,tenantId),eq(p.active,true),eq(e.active,true),eq(e.scope,'concorrente'),inArray(p.channel,[...publicChannels]),sql`not exists (select 1 from ${m} where ${m.tenantId}=${p.tenantId} and ${m.channel}=${p.channel} and ${m.scope}='concorrente' and ${m.method}='api' and ${m.endOn}=${day()} and (${m.profile}=${p.id}::text or ${m.profile}=${p.profileId}))`)).orderBy(sql`(select max(${m.endOn}) from ${m} where ${m.tenantId}=${p.tenantId} and ${m.channel}=${p.channel} and ${m.scope}='concorrente' and ${m.method}='api' and (${m.profile}=${p.id}::text or ${m.profile}=${p.profileId})) asc nulls first`,p.id).limit(32);
 let received=0,failed=0;
 for(let i=0;i<profiles.length;i+=4)await Promise.all(profiles.slice(i,i+4).map(async profile=>{try{const result=await collectCompetitor(db,tenantId,actorId,profile.id,allowed);received+=result.count;}catch{failed++;}}));
 return {attempted:profiles.length,received,failed};
}
