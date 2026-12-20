import { and, eq, isNull, lt, or } from 'drizzle-orm';
import type { DB } from '../db/client';
import { socialConnections as c } from '../db/marketingSocial';
import { studioMetrics as m } from '../db/marketingStudio';
import { collectSocial, socialChannels } from './marketingSocial';
import { usersWithModule } from './moduleAccess';
/** Once per UTC day per authorized connection; claim before network requests, no overlapping collection. */
export async function collectMarketingDaily(db:DB,tenantId:string){
 const cutoff=new Date();cutoff.setUTCHours(0,0,0,0);
 const rows=await db.select({channel:c.channel,profileId:c.profileId,configuredBy:c.configuredBy,updatedAt:c.updatedAt}).from(c).where(and(eq(c.tenantId,tenantId),or(isNull(c.lastAttemptAt),lt(c.lastAttemptAt,cutoff)))).limit(16);
 if(!rows.length)return {attempted:0,received:0};
 const allowed=await usersWithModule(db,tenantId,'marketing','campanhas');
 let attempted=0,received=0;
 for(const row of rows){
  const channel=socialChannels.find(x=>x===row.channel),actorId=row.configuredBy;
  if(!channel||!actorId||!allowed.has(actorId))continue;
  const [claim]=await db.update(c).set({lastAttemptAt:new Date()}).where(and(eq(c.tenantId,tenantId),eq(c.channel,channel),eq(c.profileId,row.profileId),eq(c.updatedAt,row.updatedAt),or(isNull(c.lastAttemptAt),lt(c.lastAttemptAt,cutoff)))).returning({channel:c.channel});
  if(!claim)continue;attempted++;
  try{
   const data=await collectSocial(db,tenantId,channel,row.profileId);
   // Credential replacement or disconnect during collection invalidates the result.
   await db.transaction(async tx=>{
    const [live]=await tx.select({id:c.configuredBy}).from(c).where(and(eq(c.tenantId,tenantId),eq(c.channel,channel),eq(c.profileId,row.profileId),eq(c.updatedAt,row.updatedAt))).for('update');
    if(!live)return;
    for(const metric of data)await tx.insert(m).values({...metric,tenantId,actorId,method:'api'}).onConflictDoUpdate({target:[m.tenantId,m.channel,m.profile,m.scope,m.startOn,m.endOn,m.metric,m.method,m.basis],set:{value:metric.value,source:metric.source,updatedAt:new Date(),actorId}});
    await tx.update(c).set({lastSuccessAt:data.length?new Date():undefined,lastError:data.length?null:'Nenhum indicador retornado'}).where(and(eq(c.tenantId,tenantId),eq(c.channel,channel),eq(c.profileId,row.profileId)));
    received+=data.length;
   });
  }catch{await db.update(c).set({lastError:'Falha na consulta oficial'}).where(and(eq(c.tenantId,tenantId),eq(c.channel,channel),eq(c.profileId,row.profileId),eq(c.updatedAt,row.updatedAt)));}
 }
 return {attempted,received};
}
