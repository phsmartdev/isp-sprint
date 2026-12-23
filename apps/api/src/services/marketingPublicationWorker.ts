import { and, asc, desc, eq, gt, inArray, isNotNull, lte, or, isNull, sql } from 'drizzle-orm';
import { spawn } from 'node:child_process';
import type { DB, DbOrTx } from '../db/client';
import { studioEntries as e, studioMedia } from '../db/marketingStudio';
import { marketingPublications as q } from '../db/marketingPublications';
import { digitalEntities, digitalProfiles } from '../db/marketingRegistry';
import { buildRelease, type BioExtras } from './marketingStudio';
import { publicationTargets, targetParts, signPublication, type PublicationTarget, type PublicationKind } from './marketingPublicationProtocol';
const RETRY_MS=15_000, CLAIM_MS=90_000, RENEW_MS=120_000;
type Transport={tenantId:string;host:string;port:string;user:string;identity:string;knownHosts:string;keyFile:string};
export function publicationConfig():Transport|null{
 const tenantId=process.env.MARKETING_PUBLICATION_TENANT_ID,host=process.env.MARKETING_PUBLICATION_SSH_HOST,user=process.env.MARKETING_PUBLICATION_SSH_USER,identity=process.env.MARKETING_PUBLICATION_SSH_KEY_FILE,knownHosts=process.env.MARKETING_PUBLICATION_KNOWN_HOSTS_FILE,keyFile=process.env.MARKETING_PUBLICATION_KEY_FILE,port=process.env.MARKETING_PUBLICATION_SSH_PORT??'22';
 if(!tenantId||!host||!user||!identity||!knownHosts||!keyFile)return null;
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)||! /^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/.test(host)||! /^[a-z_][a-z0-9_-]{0,31}$/.test(user)||! /^\d{1,5}$/.test(port)||Number(port)<1||Number(port)>65535||![identity,knownHosts,keyFile].every(x=>x.startsWith('/')))return null;
 return {tenantId,host,user,identity,knownHosts,keyFile,port};
}
/** Called WITHIN the same transaction as the decision. Rollback cannot leave an inconsistent queue. */
export async function changePublication(db:DbOrTx,tenantId:string,target:PublicationTarget,withdraw:boolean){
 await db.update(q).set({generation:sql`${q.generation}+1`,withdrawPending:withdraw?true:sql`${q.withdrawPending}`,nextAttemptAt:null,updatedAt:new Date()}).where(and(eq(q.tenantId,tenantId),eq(q.target,target),eq(q.enabled,true)));
}
/** First publication is always explicit. Later approved changes reconcile automatically. */
export async function enablePublication(db:DbOrTx,tenantId:string,target:PublicationTarget){
 await db.insert(q).values({tenantId,target,enabled:true,generation:1}).onConflictDoUpdate({target:[q.tenantId,q.target],set:{enabled:true,generation:sql`${q.generation}+1`,nextAttemptAt:null,updatedAt:new Date()}});
}
export async function publicationStatus(db:DbOrTx,tenantId:string){
 return db.select({target:q.target,enabled:q.enabled,generation:q.generation,deliveredGeneration:q.deliveredGeneration,withdrawPending:q.withdrawPending,lastDeliveryAt:q.lastDeliveryAt,leaseExpiresAt:q.leaseExpiresAt,lastError:q.lastError}).from(q).where(eq(q.tenantId,tenantId));
}
/** Outbound only. No shell, forwarding, agent, password, TOFU or inherited SSH config. */
async function push(config:Transport,target:PublicationTarget,buffer:Buffer):Promise<void>{
 await new Promise<void>((resolve,reject)=>{
  const child=spawn('ssh',['-F','/dev/null','-T','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','UserKnownHostsFile='+config.knownHosts,'-o','GlobalKnownHostsFile=/dev/null','-o','ClearAllForwardings=yes','-o','ForwardAgent=no','-o','ConnectTimeout=5','-o','ServerAliveInterval=5','-o','ServerAliveCountMax=2','-i',config.identity,'-p',config.port,config.user+'@'+config.host,'publish',target],{stdio:['pipe','ignore','ignore']});
  const timer=setTimeout(()=>child.kill('SIGKILL'),65_000);
  child.on('error',()=>{clearTimeout(timer);reject(new Error('Transport unavailable'));});
  child.on('close',code=>{clearTimeout(timer);code===0?resolve():reject(new Error('Host rejected publication'));});
  child.stdin.on('error',()=>{});child.stdin.end(buffer);
 });
}
/** Monta o pacote do destino só com o que está liberado. Usado na publicação e na prévia do RevOps. */
export async function loadRelease(tx:DbOrTx,tenantId:string,target:PublicationTarget,now=new Date()){
 const {audience,surface}=targetParts(target);
 const cond=and(eq(e.tenantId,tenantId),eq(e.kind,surface),eq(e.audience,audience),eq(e.state,'liberado'),eq(e.approvalStage,'concluida'),eq(e.hidden,false));
 const [size]=await tx.select({count:sql<string>`count(*)::text`,bytes:sql<string>`coalesce(sum(length(${e.fileData})),0)::text`}).from(e).where(cond);
 if(Number(size?.count??0)>100||Number(size?.bytes??0)>32_000_000)throw new Error('Publication limit');
 const rows=await tx.select().from(e).where(cond).orderBy(asc(e.position)).limit(101);
 if(rows.length>100||rows.reduce((n,r)=>n+(r.fileData?.length??0),0)>32_000_000)throw new Error('Publication limit');
 if(surface==='bio')return buildRelease(rows,audience,surface,await bioExtras(tx,tenantId),now);
 const covers=await firstImages(tx,tenantId,rows.map(r=>r.id));
 return buildRelease(rows.map(r=>({...r,cover:covers.get(r.id)??null})),audience,surface,{},now);
}
async function firstImages(tx:DbOrTx,tenantId:string,ids:string[]){
 const list=ids.length?await tx.selectDistinctOn([studioMedia.entryId]).from(studioMedia).where(and(eq(studioMedia.tenantId,tenantId),inArray(studioMedia.entryId,ids))).orderBy(studioMedia.entryId,asc(studioMedia.position)):[];
 return new Map(list.map(x=>[x.entryId,{name:x.fileName,mime:x.fileMime,data:x.fileData}]));
}
/** O que a Bio mostra sozinha: últimas publicações com link e perfis oficiais. */
export async function bioExtras(tx:DbOrTx,tenantId:string):Promise<BioExtras>{
 const posts=await tx.select({id:e.id,title:e.title,link:e.link}).from(e).where(and(eq(e.tenantId,tenantId),eq(e.kind,'editorial'),eq(e.state,'publicado'),isNotNull(e.link))).orderBy(desc(e.publishedOn),desc(e.updatedAt)).limit(3),images=await firstImages(tx,tenantId,posts.map(p=>p.id));
 return {posts:posts.map(p=>({title:p.title,link:p.link!,image:images.get(p.id)??null})),profiles:await tx.select({channel:digitalProfiles.channel,link:digitalProfiles.profileUrl}).from(digitalProfiles).innerJoin(digitalEntities,eq(digitalEntities.id,digitalProfiles.entityId)).where(and(eq(digitalProfiles.tenantId,tenantId),eq(digitalEntities.scope,'proprio'),eq(digitalEntities.active,true),eq(digitalProfiles.active,true))).orderBy(asc(digitalProfiles.createdAt))};
}
/** Início ou fim de um agendamento desde a última entrega: a página muda sem ninguém clicar em publicar. */
async function scheduleCrossed(tx:DbOrTx,tenantId:string,since:Date|null,now:Date){
 if(!since)return false;
 const crossed=(c:typeof e.displayFrom|typeof e.displayUntil)=>and(gt(c,since),lte(c,now));
 const [row]=await tx.select({id:e.id}).from(e).where(and(eq(e.tenantId,tenantId),eq(e.kind,'bio'),eq(e.state,'liberado'),or(crossed(e.displayFrom),crossed(e.displayUntil)))).limit(1);
 return !!row;
}
type Claim={generation:number;sequence:number;kind:PublicationKind;buffer?:Buffer};
async function prepare(db:DB,tenantId:string,target:PublicationTarget):Promise<Claim|null>{
 return db.transaction(async tx=>{
  const [row]=await tx.select().from(q).where(and(eq(q.tenantId,tenantId),eq(q.target,target),eq(q.enabled,true),or(isNull(q.nextAttemptAt),lte(q.nextAttemptAt,new Date())))).for('update');
  if(!row)return null;
  const due=!row.withdrawPending&&row.deliveredGeneration===row.generation&&target==='bio-public'&&await scheduleCrossed(tx,tenantId,row.lastDeliveryAt,new Date());
  const kind:PublicationKind=row.withdrawPending?'withdraw':row.deliveredGeneration===row.generation&&!due?'renew':'publish';
  if(kind==='renew'&&row.lastDeliveryAt&&Date.now()-row.lastDeliveryAt.getTime()<RENEW_MS)return null;
  // Sequence is allocated under the same row lock that serializes content decisions.
  const sequence=row.sequence+1;
  if(!Number.isSafeInteger(sequence))throw new Error('Sequence exhausted');
  await tx.update(q).set({sequence,nextAttemptAt:new Date(Date.now()+CLAIM_MS)}).where(and(eq(q.tenantId,tenantId),eq(q.target,target)));
  let buffer:Buffer|undefined;
  if(kind==='publish')buffer=await loadRelease(tx,tenantId,target);
  return {generation:row.generation,sequence,kind,buffer};
 });
}
async function processTarget(db:DB,config:Transport,target:PublicationTarget,send=push){
 let claim:Claim|null=null;
 try{
  claim=await prepare(db,config.tenantId,target);if(!claim)return;
  const packet=signPublication({...claim,target,keyFile:config.keyFile});
  await send(config,target,packet.buffer);
  // If a newer decision was committed while transport was in flight, do not acknowledge it.
  await db.update(q).set({
   ...(claim.kind==='withdraw'?{withdrawPending:false,deliveredGeneration:-1,leaseExpiresAt:null,nextAttemptAt:null}:{deliveredGeneration:claim.generation,leaseExpiresAt:packet.expiresAt,nextAttemptAt:new Date(Date.now()+RENEW_MS)}),
   lastDeliveryAt:new Date(),lastError:null
  }).where(and(eq(q.tenantId,config.tenantId),eq(q.target,target),eq(q.generation,claim.generation),eq(q.sequence,claim.sequence)));
 }catch{
  const where=and(eq(q.tenantId,config.tenantId),eq(q.target,target),claim?eq(q.sequence,claim.sequence):undefined,claim?eq(q.generation,claim.generation):undefined);
  await db.update(q).set({lastError:'Falha de entrega ou validação. O portal expira automaticamente.',nextAttemptAt:new Date(Date.now()+RETRY_MS),...(claim?.kind==='renew'?{deliveredGeneration:-1}:{})}).where(where);
 }
}
export async function runPublicationQueue(db:DB,config=publicationConfig(),send=push){
 if(!config)return;
 await Promise.all(publicationTargets.map(target=>processTarget(db,config,target,send)));
}
/** Dedicated VM worker, no browser open and no external callbacks to RevOps. DB claims also serialize multiple instances. */
export function startPublicationWorker(db:DB,log:{error:(obj:object,msg:string)=>void}){
 if(!publicationConfig())return ()=>{};
 let running=false;
 const tick=async()=>{if(running)return;running=true;try{await runPublicationQueue(db);}catch{log.error({},'Marketing publication worker failed');}finally{running=false;}};
 const timer=setInterval(()=>void tick(),RETRY_MS);timer.unref();void tick();
 return ()=>clearInterval(timer);
}
