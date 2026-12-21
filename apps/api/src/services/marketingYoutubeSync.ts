import {and,eq,or,sql} from 'drizzle-orm';
import type {DB} from '../db/client';
import {integrations,tenants} from '../db/schema';
import {digitalEntities as e,digitalProfiles as p} from '../db/marketingRegistry';
import {studioMetrics as m} from '../db/marketingStudio';
import {collectStudioMetrics,youtubeReference} from './marketingStudioCollectors';
import {usersWithModule} from './moduleAccess';
import {AppError,unprocessable} from '../http/errors';
/** A single configured channel, read only. Existing registered channels remain monitored. */
export async function syncConfiguredYoutube(db:DB,tenantId:string,force=false){
 const [connection]=await db.select().from(integrations).where(and(eq(integrations.tenantId,tenantId),eq(integrations.kind,'youtube'),eq(integrations.enabled,true))).limit(1);
 if(!connection?.config.channelRef)return {ok:false,message:'Informe a URL ou @perfil do canal em Integrações.',count:0};
 const ref=youtubeReference(connection.config.channelRef);
 if(!ref)return {ok:false,message:'Endereço do canal inválido.',count:0};
 const actorId=[...await usersWithModule(db,tenantId,'marketing','campanhas')].sort()[0];
 if(!actorId)return {ok:false,message:'Marketing não possui usuário autorizado para coleta.',count:0};
 try{return await db.transaction(async tx=>{
  const lock=await tx.execute<{locked:boolean}>(sql`select pg_try_advisory_xact_lock(hashtext(${tenantId+':youtube-integration'})) as locked`);
  if(!lock.rows[0]?.locked)return {ok:true,message:'Sincronização em andamento.',count:0};
  const today=new Date().toISOString().slice(0,10);
  const existingRef=ref.channelId??(await tx.select({profileId:p.profileId}).from(p).where(and(eq(p.tenantId,tenantId),eq(p.channel,'youtube'),eq(p.profileUrl,'https://youtube.com/'+ref.handle))).limit(1))[0]?.profileId;
  if(!force&&existingRef){const [already]=await tx.select({id:m.id}).from(m).where(and(eq(m.tenantId,tenantId),eq(m.channel,'youtube'),eq(m.scope,'proprio'),eq(m.method,'api'),eq(m.endOn,today),eq(m.profile,existingRef))).limit(1);if(already)return {ok:true,message:'Canal atualizado hoje.',count:0};}
  const data=await collectStudioMetrics(tx,tenantId,{channel:'youtube',scope:'proprio',...ref});
  const id=data[0]?.profile;if(!id)throw unprocessable('Nenhum indicador foi retornado.');
  const url=ref.handle?'https://youtube.com/'+ref.handle:'https://youtube.com/channel/'+id;
  const [tenant]=await tx.select({name:tenants.name}).from(tenants).where(eq(tenants.id,tenantId)).for('update');
  if(!tenant)throw unprocessable('Organização não encontrada.');
  const profiles=await tx.select({id:p.id,profileId:p.profileId,profileUrl:p.profileUrl,scope:e.scope,active:p.active,brandActive:e.active}).from(p).innerJoin(e,and(eq(e.id,p.entityId),eq(e.tenantId,p.tenantId))).where(and(eq(p.tenantId,tenantId),eq(p.channel,'youtube'),or(eq(p.profileId,id),eq(p.profileUrl,url)))).for('update');
  if(profiles.length>1||profiles.some(x=>x.scope!=='proprio'||!x.active||!x.brandActive||(x.profileId&&x.profileId!==id)))throw unprocessable('O canal já está cadastrado em outro perfil ou está inativo.');
  if(profiles.length){if(!profiles[0]!.profileId)await tx.update(p).set({profileId:id,updatedAt:new Date()}).where(and(eq(p.tenantId,tenantId),eq(p.id,profiles[0]!.id)));}
  else{
   const brands=await tx.select().from(e).where(and(eq(e.tenantId,tenantId),eq(e.scope,'proprio'),eq(e.active,true))).for('update');
   if(brands.length>1)throw unprocessable('Existem várias marcas próprias. Cadastre o canal na marca correta em Canais antes de sincronizar.');
   let brand=brands[0];if(!brand){const [created]=await tx.insert(e).values({tenantId,name:tenant.name.trim().slice(0,120),scope:'proprio'}).onConflictDoNothing().returning();if(!created)throw unprocessable('Reative a marca própria antes de conectar.');brand=created;}
   await tx.insert(p).values({tenantId,entityId:brand.id,channel:'youtube',name:'YouTube',profileId:id,profileUrl:url});
  }
  const [live]=await tx.select({updatedAt:integrations.updatedAt}).from(integrations).where(and(eq(integrations.tenantId,tenantId),eq(integrations.kind,'youtube'),eq(integrations.enabled,true),eq(integrations.updatedAt,connection.updatedAt))).for('update');if(!live)throw unprocessable('A integração mudou durante a coleta. Tente novamente.');
  await tx.update(integrations).set({config:{...connection.config,channelRef:'https://youtube.com/channel/'+id}}).where(and(eq(integrations.tenantId,tenantId),eq(integrations.kind,'youtube'),eq(integrations.updatedAt,connection.updatedAt)));
  for(const metric of data)await tx.insert(m).values({...metric,tenantId,actorId,method:'api'}).onConflictDoUpdate({target:[m.tenantId,m.channel,m.profile,m.scope,m.startOn,m.endOn,m.metric,m.method,m.basis],set:{value:metric.value,source:metric.source,updatedAt:new Date(),actorId}});
  return {ok:true,message:'Canal conectado. Indicadores atualizados automaticamente.',count:data.length};
 });}catch(err){return {ok:false,message:err instanceof AppError?err.message:'Não foi possível concluir a sincronização do YouTube.',count:0};}
}
