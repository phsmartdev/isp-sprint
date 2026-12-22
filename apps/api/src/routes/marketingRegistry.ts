import { competitivePosts } from '../db/marketingCompetitivePosts';
import { and, asc, desc, eq, gte, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineRoute, IdParams } from '../http/route';
import { AppError, forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import { tenants } from '../db/schema';
import { digitalEntities as e, digitalProfiles as p } from '../db/marketingRegistry';
import { socialConnections as c } from '../db/marketingSocial';
import { entityCreate, entityUpdate, profileInput } from '../services/marketingRegistry';
import { collectCompetitor } from '../services/marketingCompetitors';
import { fetchCover } from '../services/marketingCompetitivePosts';
import { collectChannel } from '../services/marketingCollect';
import { buildScoreboard } from '../services/marketingScoreboard';
import { usersWithModule } from '../services/moduleAccess';
import { audit } from '../services/audit';

const conflict=(message:string)=>new AppError(409,'Conflito',message);
const access={tag:'Marketing Studio',module:'campanhas' as const};
const human=(a:AuthContext)=>{if(a.sessionId.startsWith('api:')||a.sessionId.startsWith('mcp:'))throw forbidden('Esta ação exige sessão humana.');};
async function entity(db:DbOrTx,tenantId:string,id:string,lock=false){
 const q=db.select().from(e).where(and(eq(e.tenantId,tenantId),eq(e.id,id)));
 const [row]=await (lock?q.for('update'):q);
 if(!row)throw notFound('Marca ou concorrente não encontrado.');
 return row;
}
async function profile(db:DbOrTx,tenantId:string,id:string,lock=false){
 const q=db.select().from(p).where(and(eq(p.tenantId,tenantId),eq(p.id,id)));
 const [row]=await (lock?q.for('update'):q);
 if(!row)throw notFound('Canal não encontrado.');
 return row;
}
function duplicate(err:unknown):never{
 const cause=err as {code?:string;cause?:{code?:string}}|null;
 if(cause?.code==='23505'||cause?.cause?.code==='23505')throw conflict('Já existe um cadastro com este nome, URL ou ID.');
 throw err;
}
async function connected(db:DbOrTx,tenantId:string,channel:string,profileId:string|null,profileUrl:string){
 const [row]=await db.select({profileId:c.profileId}).from(c).where(and(eq(c.tenantId,tenantId),eq(c.channel,channel),or(profileId?eq(c.profileId,profileId):undefined,sql`regexp_replace(regexp_replace(${c.profileUrl}, '^https://www\\.', 'https://'), '/+$', '') = ${profileUrl}`)));
 return !!row;
}

// Public positioning references. No credentials or metric observations are inferred from these links.
const bktBenchmark=[
 {name:'Marvitel',region:'Sergipe',segment:'Conectividade e infraestrutura B2B · referência local',website:null,profileUrl:'https://linkedin.com/company/marvitel'},
 {name:'Infonet',region:'Sergipe',segment:'Telecom e datacenter · referência local',website:'https://infonet.com.br',profileUrl:'https://linkedin.com/company/infonetse'},
 {name:'ITS Brasil',region:'Nordeste',segment:'Telecom B2B/B2G · referência regional',website:'https://www.itsbrasil.net',profileUrl:'https://linkedin.com/company/itsbrasil'},
 {name:'Claro empresas Brasil',region:'Brasil',segment:'Grandes empresas e governo · benchmark nacional, não comparação direta de escala',website:'https://www.claro.com.br/empresas/grandes-empresas-e-governo',profileUrl:'https://linkedin.com/showcase/claro-empresas-brasil'},
] as const;
async function setupBenchmark(db:DbOrTx,tenantId:string){
 let entities=0,profiles=0;
 for(const item of bktBenchmark){
  const {profileUrl,...data}=item;
  const [created]=await db.insert(e).values({...data,tenantId,scope:'concorrente'}).onConflictDoNothing().returning();
  if(created)entities++;
  const [existing]=created?[created]:await db.select().from(e).where(and(eq(e.tenantId,tenantId),eq(e.scope,'concorrente'),sql`lower(${e.name})=lower(${item.name})`)).limit(1);
  if(!existing?.active||await connected(db,tenantId,'linkedin',null,profileUrl))continue;
  const [row]=await db.insert(p).values({tenantId,entityId:existing.id,channel:'linkedin',name:item.name+' · LinkedIn',profileUrl}).onConflictDoNothing().returning();
  if(row)profiles++;
 }
 return {entities,profiles};
}

export const marketingRegistryRoutes=[
 defineRoute({method:'GET',url:'/marketing/studio/registry/scoreboard',summary:'Placar da marca própria contra os concorrentes numa rede',...access,query:z.object({channel:z.string().max(20).default('instagram'),from:z.string().date(),to:z.string().date()}),handler:async({app,auth,query})=>{
  if(query.from>query.to||Date.parse(query.to)-Date.parse(query.from)>93*86400000)throw unprocessable('Selecione um intervalo de até 93 dias.');
  return buildScoreboard(app.db,auth.tenantId,query.channel,query.from,query.to);
 }}),
 defineRoute({method:'POST',url:'/marketing/studio/registry/collect',summary:'Coletar agora todos os perfis ativos de uma rede (nossos e concorrentes)',...access,min:'equipe',query:z.object({channel:z.string().max(20).default('instagram')}),rateLimit:()=>({max:3,timeWindow:'1 minute'}),handler:async({app,auth,query})=>{
  human(auth);return {results:await collectChannel(app.db,auth.tenantId,auth.userId,query.channel,await usersWithModule(app.db,auth.tenantId,'marketing','campanhas'))};
 }}),
 defineRoute({method:'GET',url:'/marketing/studio/registry/competitive-posts',summary:'Publicações públicas coletadas de marcas e concorrentes',...access,query:z.object({from:z.string().date(),to:z.string().date(),channel:z.enum(['instagram']).default('instagram')}),handler:async({app,auth,query})=>{
  const from=new Date(query.from+'T00:00:00-03:00'),to=new Date(query.to+'T23:59:59.999-03:00');
  if(from>to||to.getTime()-from.getTime()>93*86400000)throw unprocessable('Selecione um intervalo de até 93 dias.');
  const rows=await app.db.select({id:competitivePosts.externalId,profileId:p.id,entityId:e.id,scope:e.scope,brand:e.name,profile:p.name,publishedAt:competitivePosts.publishedAt,caption:competitivePosts.caption,format:competitivePosts.format,permalink:competitivePosts.permalink,likes:competitivePosts.likes,comments:competitivePosts.comments,collectedAt:competitivePosts.collectedAt,hasCover:sql<boolean>`${competitivePosts.coverUrl} is not null`}).from(competitivePosts).innerJoin(p,and(eq(p.tenantId,competitivePosts.tenantId),eq(p.id,competitivePosts.profileId))).innerJoin(e,and(eq(e.tenantId,p.tenantId),eq(e.id,p.entityId))).where(and(eq(competitivePosts.tenantId,auth.tenantId),eq(p.channel,query.channel),eq(p.active,true),eq(e.active,true),gte(competitivePosts.publishedAt,from),lte(competitivePosts.publishedAt,to))).orderBy(desc(competitivePosts.publishedAt),competitivePosts.externalId).limit(2001);
  return {rows:rows.slice(0,2000),truncated:rows.length>2000,coverage:'sample'};
 }}),

 defineRoute({method:'GET',url:'/marketing/studio/registry/competitive-posts/:profileId/:postId/cover',summary:'Capa de uma publicação coletada',...access,params:z.object({profileId:z.string().uuid(),postId:z.string().regex(/^[A-Za-z0-9_]{1,100}$/)}),handler:async({app,auth,params,reply})=>{
  const [row]=await app.db.select({coverUrl:competitivePosts.coverUrl}).from(competitivePosts).where(and(eq(competitivePosts.tenantId,auth.tenantId),eq(competitivePosts.profileId,params.profileId),eq(competitivePosts.externalId,params.postId))).limit(1);
  const cover=await fetchCover(row?.coverUrl??null);if(!cover)throw notFound('Capa indisponível.');
  return reply.header('Cache-Control','private, max-age=86400').header('X-Content-Type-Options','nosniff').type(cover.type).send(cover.data);
 }}),
 defineRoute({method:'GET',url:'/marketing/studio/registry',summary:'Cadastro de marcas, concorrentes e canais',...access,handler:async({app,auth})=>{
  const [entities,profiles]=await Promise.all([
   app.db.select().from(e).where(eq(e.tenantId,auth.tenantId)).orderBy(asc(e.name)),
   app.db.select().from(p).where(eq(p.tenantId,auth.tenantId)).orderBy(asc(p.name)),
  ]);
  return {entities,profiles};
 }}),
 defineRoute({method:'POST',url:'/marketing/studio/registry/default-brand',summary:'Preparar marca própria a partir do nome do tenant',...access,min:'equipe',handler:async({app,auth,req})=>{
  human(auth);return app.db.transaction(async tx=>{
   const [tenant]=await tx.select({name:tenants.name,slug:tenants.slug}).from(tenants).where(eq(tenants.id,auth.tenantId)).for('update');
   if(!tenant)throw notFound('Organização não encontrada.');
   if(/(?:^|[^a-z0-9])(?:bkt|bk[- ]?telecom|bktele)(?:[^a-z0-9]|$)/i.test(tenant.name+' '+tenant.slug)){
    const [prior]=await tx.select({id:e.id}).from(e).where(and(eq(e.tenantId,auth.tenantId),eq(e.scope,'concorrente'))).limit(1);
    if(!prior){const seeded=await setupBenchmark(tx,auth.tenantId);await audit(tx,req,{action:'marketing.registry.preparar_benchmark',metadata:seeded});}
   }

   const [current]=await tx.select().from(e).where(and(eq(e.tenantId,auth.tenantId),eq(e.scope,'proprio'),eq(e.active,true))).orderBy(asc(e.createdAt)).limit(1);
   if(current)return current;
   const name=tenant.name.trim().slice(0,120);
   const [row]=await tx.insert(e).values({tenantId:auth.tenantId,name,scope:'proprio'}).onConflictDoNothing().returning();
   if(!row)throw conflict('Existe uma marca inativa. Reative-a no cadastro.');
   await audit(tx,req,{action:'marketing.registry.criar_marca',entityType:'marketing_digital_entity',entityId:row.id,metadata:{scope:row.scope,default:true}});
   return row;
  });
 }}),
 defineRoute({method:'POST',url:'/marketing/studio/registry/profiles/:id/collect',summary:'Coletar perfil público concorrente',...access,min:'equipe',params:IdParams,rateLimit:()=>({max:10,timeWindow:'1 minute'}),handler:async({app,auth,params})=>{
  human(auth);return collectCompetitor(app.db,auth.tenantId,auth.userId,params.id,await usersWithModule(app.db,auth.tenantId,'marketing','campanhas'));
 }}),
 defineRoute({method:'POST',url:'/marketing/studio/registry/benchmark-bkt',summary:'Preparar referências públicas BKT sem substituir cadastros',...access,min:'equipe',handler:async({app,auth,req})=>{
  human(auth);return app.db.transaction(async tx=>{const result=await setupBenchmark(tx,auth.tenantId);await audit(tx,req,{action:'marketing.registry.preparar_benchmark',metadata:result});return result;});
 }}),
 defineRoute({method:'POST',url:'/marketing/studio/registry/entities',summary:'Cadastrar marca própria ou concorrente',...access,min:'equipe',body:entityCreate,handler:async({app,auth,req,body})=>{
  human(auth);return app.db.transaction(async tx=>{
   const [row]=await tx.insert(e).values({...body,tenantId:auth.tenantId}).onConflictDoNothing().returning();
   if(!row)throw conflict('Já existe uma marca ou concorrente com este nome.');
   await audit(tx,req,{action:'marketing.registry.criar_marca',entityType:'marketing_digital_entity',entityId:row.id,metadata:{scope:row.scope}});
   return row;
  });
 }}),
 defineRoute({method:'PUT',url:'/marketing/studio/registry/entities/:id',summary:'Editar ou inativar marca ou concorrente',...access,min:'equipe',params:IdParams,body:entityUpdate,handler:async({app,auth,req,params,body})=>{
  human(auth);return app.db.transaction(async tx=>{
   const old=await entity(tx,auth.tenantId,params.id,true);
   if(!body.active&&old.scope==='proprio'){
    const channels=await tx.select().from(p).where(and(eq(p.tenantId,auth.tenantId),eq(p.entityId,old.id)));
    for(const item of channels)if(await connected(tx,auth.tenantId,item.channel,item.profileId,item.profileUrl))throw conflict('Desconecte as integrações oficiais desta marca antes de inativá-la.');
   }
   const [row]=await tx.update(e).set({...body,updatedAt:new Date()}).where(and(eq(e.tenantId,auth.tenantId),eq(e.id,old.id))).returning().catch(duplicate);
   await audit(tx,req,{action:'marketing.registry.editar_marca',entityType:'marketing_digital_entity',entityId:old.id,metadata:{active:body.active}});
   return row;
  });
 }}),
 defineRoute({method:'POST',url:'/marketing/studio/registry/entities/:id/profiles',summary:'Cadastrar perfil digital sem exigir credenciais',...access,min:'equipe',params:IdParams,body:profileInput,handler:async({app,auth,req,params,body})=>{
  human(auth);return app.db.transaction(async tx=>{
   const parent=await entity(tx,auth.tenantId,params.id,true);
   if(!parent.active)throw unprocessable('Reative a marca ou concorrente antes de cadastrar canais.');
   if(parent.scope==='concorrente'&&await connected(tx,auth.tenantId,body.channel,body.profileId,body.profileUrl))throw conflict('Este ID pertence a uma conexão própria existente.');
   const [row]=await tx.insert(p).values({...body,tenantId:auth.tenantId,entityId:parent.id}).onConflictDoNothing().returning();
   if(!row)throw conflict('Este perfil ou ID já está cadastrado.');
   await audit(tx,req,{action:'marketing.registry.criar_perfil',entityType:'marketing_digital_profile',entityId:row.id,metadata:{entityId:parent.id,channel:row.channel}});
   return row;
  });
 }}),
 defineRoute({method:'PUT',url:'/marketing/studio/registry/profiles/:id',summary:'Editar, ativar ou inativar um perfil',...access,min:'equipe',params:IdParams,body:profileInput,handler:async({app,auth,req,params,body})=>{
  human(auth);return app.db.transaction(async tx=>{
   const old=await profile(tx,auth.tenantId,params.id,true);
   const parent=await entity(tx,auth.tenantId,old.entityId);
   if(body.active&&!parent.active)throw unprocessable('Reative a marca ou concorrente primeiro.');
   if(old.channel!==body.channel||(old.profileId&&old.profileId!==body.profileId))throw unprocessable('A plataforma e o ID oficial já definido são imutáveis para preservar o histórico. Cadastre outro perfil se necessário.');
   if((!body.active||parent.scope==='concorrente')&&await connected(tx,auth.tenantId,body.channel,body.profileId,body.profileUrl))throw conflict('Desconecte a integração oficial deste perfil antes de inativá-lo.');
   const [row]=await tx.update(p).set({...body,updatedAt:new Date()}).where(and(eq(p.tenantId,auth.tenantId),eq(p.id,old.id))).returning().catch(duplicate);
   await audit(tx,req,{action:'marketing.registry.editar_perfil',entityType:'marketing_digital_profile',entityId:old.id,metadata:{active:body.active}});
   return row;
  });
 }}),
];
