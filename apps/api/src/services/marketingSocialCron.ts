import { and, eq, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { DB } from '../db/client';
import { socialConnections as c } from '../db/marketingSocial';
import { studioMetrics as m } from '../db/marketingStudio';
import { collectSocialReport, saveCollectIssues, socialChannels } from './marketingSocial';
import { usersWithModule } from './moduleAccess';
import { digitalEntities, digitalProfiles } from '../db/marketingRegistry';
import { integrations } from '../db/schema';
import { collectInstagramPosts } from './marketingCompetitivePosts';
import { AppError } from '../http/errors';
import { decryptSecret } from './email';
import { syncConfiguredYoutube } from './marketingYoutubeSync';
import { collectMetaDaily } from './marketingMetaContent';
import { collectStudioMetrics } from './marketingStudioCollectors';
const RETRY=3*3600_000;
/** Meia-noite de Brasília: uma coleta feita às 23h não pode valer pelo dia seguinte. */
export const dayStart=(now=Date.now())=>{const d=new Date(now-3*3600_000);d.setUTCHours(0,0,0,0);return new Date(d.getTime()+3*3600_000);};
/** Once per local day (failures retry after three hours) per authorized connection; claim before network requests, no overlapping collection. */
export async function collectMarketingDaily(db:DB,tenantId:string){
 const cutoff=dayStart(),due=or(isNull(c.lastAttemptAt),lt(c.lastAttemptAt,cutoff),and(isNotNull(c.lastError),lt(c.lastAttemptAt,new Date(Date.now()-RETRY))));
 const rows=await db.select({channel:c.channel,profileId:c.profileId,configuredBy:c.configuredBy,updatedAt:c.updatedAt}).from(c).where(and(eq(c.tenantId,tenantId),due)).limit(16);
 const allowed=await usersWithModule(db,tenantId,'marketing','campanhas');
 let attempted=0,received=0;
 for(const row of rows){
  const channel=socialChannels.find(x=>x===row.channel),actorId=row.configuredBy;
  if(!channel||!actorId||!allowed.has(actorId))continue;
  const [claim]=await db.update(c).set({lastAttemptAt:new Date()}).where(and(eq(c.tenantId,tenantId),eq(c.channel,channel),eq(c.profileId,row.profileId),eq(c.updatedAt,row.updatedAt),due)).returning({channel:c.channel});
  if(!claim)continue;attempted++;
  try{
   const {rows:data,issues}=await collectSocialReport(db,tenantId,channel,row.profileId);
   // Credential replacement or disconnect during collection invalidates the result.
   await db.transaction(async tx=>{
    const [live]=await tx.select({id:c.configuredBy}).from(c).where(and(eq(c.tenantId,tenantId),eq(c.channel,channel),eq(c.profileId,row.profileId),eq(c.updatedAt,row.updatedAt))).for('update');
    if(!live)return;
    for(const metric of data)await tx.insert(m).values({...metric,tenantId,actorId,method:'api'}).onConflictDoUpdate({target:[m.tenantId,m.channel,m.profile,m.scope,m.startOn,m.endOn,m.metric,m.method,m.basis],set:{value:metric.value,source:metric.source,updatedAt:new Date(),actorId}});
    await saveCollectIssues(tx,tenantId,channel,row.profileId,issues);
    if(channel!=='instagram')await tx.update(digitalProfiles).set({lastCollectAt:new Date(),lastCollectStatus:'ok',lastCollectMessage:'Coleta automática.'}).where(and(eq(digitalProfiles.tenantId,tenantId),eq(digitalProfiles.channel,channel),eq(digitalProfiles.profileId,row.profileId)));
    await tx.update(c).set({lastSuccessAt:data.length?new Date():undefined,lastError:data.length?null:'Nenhum indicador retornado'}).where(and(eq(c.tenantId,tenantId),eq(c.channel,channel),eq(c.profileId,row.profileId)));
    if(channel==='instagram'){const [profile]=await tx.select({id:digitalProfiles.id}).from(digitalProfiles).where(and(eq(digitalProfiles.tenantId,tenantId),eq(digitalProfiles.channel,'instagram'),eq(digitalProfiles.profileId,row.profileId),eq(digitalProfiles.active,true))).limit(1);const [credential]=await tx.select().from(c).where(and(eq(c.tenantId,tenantId),eq(c.channel,'instagram'),eq(c.profileId,row.profileId),eq(c.updatedAt,row.updatedAt))).limit(1);if(profile&&credential){const token=decryptSecret(credential.encryptedToken);if(token)await collectInstagramPosts(tx,tenantId,profile.id,{...credential,token}).catch(()=>0);}}
    received+=data.length;
   });
  }catch(err){await db.update(c).set({lastError:err instanceof AppError?err.message.slice(0,300):'A rede não respondeu. Tentamos de novo sozinhos.'}).where(and(eq(c.tenantId,tenantId),eq(c.channel,channel),eq(c.profileId,row.profileId),eq(c.updatedAt,row.updatedAt)));}
 }
 const meta=attempted?await collectMetaDaily(db,tenantId):0;
 const configured=await syncConfiguredYoutube(db,tenantId);
 const youtube=await collectYoutubeDaily(db,tenantId,[...allowed].sort()[0]);
 return {attempted:attempted+youtube.attempted,received:received+youtube.received+configured.count+meta};
}

/** Own YouTube channels use the key in Settings; do not copy it into the social token table. */
async function collectYoutubeDaily(db:DB,tenantId:string,actorId:string|undefined){
 if(!actorId)return {attempted:0,received:0};
 const [connection]=await db.select({enabled:integrations.enabled}).from(integrations).where(and(eq(integrations.tenantId,tenantId),eq(integrations.kind,'youtube'),eq(integrations.enabled,true))).limit(1);
 if(!connection)return {attempted:0,received:0};
 const today=new Date().toISOString().slice(0,10);
 const profiles=await db.select({id:digitalProfiles.id,profileId:digitalProfiles.profileId}).from(digitalProfiles).innerJoin(digitalEntities,and(eq(digitalEntities.id,digitalProfiles.entityId),eq(digitalEntities.tenantId,digitalProfiles.tenantId))).where(and(eq(digitalProfiles.tenantId,tenantId),eq(digitalProfiles.channel,'youtube'),eq(digitalProfiles.active,true),eq(digitalEntities.scope,'proprio'),eq(digitalEntities.active,true),sql`not exists (select 1 from ${m} where ${m.tenantId}=${digitalProfiles.tenantId} and ${m.channel}='youtube' and ${m.scope}='proprio' and ${m.method}='api' and ${m.endOn}=${today} and ${m.profile}=${digitalProfiles.profileId})`)).limit(8);
 let attempted=0,received=0;
 for(const profile of profiles){
  if(!profile.profileId||!/^UC[A-Za-z0-9_-]{22}$/.test(profile.profileId))continue;
  try{
   await db.transaction(async tx=>{
    const lock=await tx.execute<{locked:boolean}>(sql`select pg_try_advisory_xact_lock(hashtext(${tenantId+':marketing-youtube:'+profile.id})) as locked`);
    if(!lock.rows[0]?.locked)return;
    const [existing]=await tx.select({id:m.id}).from(m).where(and(eq(m.tenantId,tenantId),eq(m.channel,'youtube'),eq(m.scope,'proprio'),eq(m.method,'api'),eq(m.endOn,today),eq(m.profile,profile.profileId!))).limit(1);
    if(existing)return;
    attempted++;
    const data=await collectStudioMetrics(tx,tenantId,{channel:'youtube',channelId:profile.profileId!,scope:'proprio'});
    for(const metric of data)await tx.insert(m).values({...metric,tenantId,actorId,method:'api'}).onConflictDoUpdate({target:[m.tenantId,m.channel,m.profile,m.scope,m.startOn,m.endOn,m.metric,m.method,m.basis],set:{value:metric.value,source:metric.source,updatedAt:new Date(),actorId}});
    received+=data.length;
   });
  }catch{/* preserve last valid observation; do not expose credentials/provider responses */}
 }
 return {attempted,received};
}

/** Coleta sozinha dentro do servidor: a rotina das 7h depende de um agendamento externo e de tudo que roda antes dela. */
export function startSocialWorker(db:DB,log:{error:(o:object,m:string)=>void}){
 let busy=false;
 const tick=async()=>{if(busy)return;busy=true;try{
  const tenants=await db.execute<{id:string}>(sql`select tenant_id as id from mkt_social_connections union select tenant_id from integrations where kind='youtube' and enabled`);
  for(const {id} of tenants.rows){try{await collectMarketingDaily(db,id);}catch{log.error({tenantId:id},'social collection failed');}}
 }catch{log.error({},'social worker failed');}finally{busy=false;}};
 const timer=setInterval(()=>void tick(),30*60_000);timer.unref();const first=setTimeout(()=>void tick(),20_000);first.unref();
 return ()=>{clearInterval(timer);clearTimeout(first);};
}
