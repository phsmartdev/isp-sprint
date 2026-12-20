import { afterAll,beforeAll,describe,expect,it } from 'vitest';
import { eq,and } from 'drizzle-orm';
import { mkdtempSync,writeFileSync,rmSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import PizZip from 'pizzip';
import { login,makeApp } from './helpers';
import { marketingPublications as q } from '../src/db/marketingPublications';
import { studioEntries as e } from '../src/db/marketingStudio';
import { changePublication,enablePublication,runPublicationQueue } from '../src/services/marketingPublicationWorker';
let ctx:Awaited<ReturnType<typeof makeApp>>,tenantId:string,ownerId:string,entryId:string,keyFile:string,temp:string;
let command:{kind:string;generation:number;sequence:number;html:string}[]=[];
const config=()=>({tenantId,host:'invalid.test',port:'22',user:'bkt-publish',identity:'/not-used',knownHosts:'/not-used',keyFile});
const receive=async (_config:ReturnType<typeof config>,_target:string,buffer:Buffer)=>{
 const zip=new PizZip(buffer),manifest=JSON.parse(zip.file('release.json')!.asText());
 command.push({...manifest,html:zip.file('index.html')?.asText()??''});
};
const state=async()=>{const [row]=await ctx.db.select().from(q).where(and(eq(q.tenantId,tenantId),eq(q.target,'bio-public')));return row!;};
beforeAll(async()=>{
 ctx=await makeApp();const user=await login(ctx.app,'carlos@yepnet.test');tenantId=user.me.tenant.id;ownerId=user.me.user.id;
 temp=mkdtempSync(join(tmpdir(),'bkt-queue-test-'));keyFile=join(temp,'private.pem');writeFileSync(keyFile,generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 const [entry]=await ctx.db.insert(e).values({tenantId,ownerId,kind:'bio',audience:'externo',state:'liberado',approvalStage:'concluida',title:'Conteúdo que será revogado',channel:'institucional',link:'https://grupobkt.com.br/'}).returning();entryId=entry!.id;
});
afterAll(async()=>{if(ctx){if(tenantId)await ctx.db.delete(q).where(eq(q.tenantId,tenantId));if(entryId)await ctx.db.delete(e).where(eq(e.id,entryId));await ctx.close();}if(temp)rmSync(temp,{recursive:true,force:true});});
describe('Transactional publication queue',()=>{
 it('publishes, withdraws, then republishes without revoked content, with monotonic sequence',async()=>{
  await enablePublication(ctx.db,tenantId,'bio-public');await runPublicationQueue(ctx.db,config(),receive);
  expect(command[0]).toMatchObject({kind:'publish',sequence:1});
  expect(command[0]!.html).toContain('Conteúdo que será revogado');
  expect((await state()).deliveredGeneration).toBe(1);
  await ctx.db.transaction(async tx=>{await tx.update(e).set({state:'revogado'}).where(eq(e.id,entryId));await changePublication(tx,tenantId,'bio-public',true);});
  expect((await state()).withdrawPending).toBe(true);
  await runPublicationQueue(ctx.db,config(),receive);
  expect(command[1]).toMatchObject({kind:'withdraw',sequence:2,html:''});
  expect((await state()).withdrawPending).toBe(false);
  await runPublicationQueue(ctx.db,config(),receive);
  expect(command[2]).toMatchObject({kind:'publish',sequence:3});
  expect(command[2]!.html).not.toContain('Conteúdo que será revogado');
 });
 it('retries failed delivery and never acknowledges a newer revocation',async()=>{
  await changePublication(ctx.db,tenantId,'bio-public',false);
  await runPublicationQueue(ctx.db,config(),async()=>{throw new Error('offline');});
  expect((await state()).lastError).toBeTruthy();
  expect((await state()).deliveredGeneration).not.toBe((await state()).generation);
  await ctx.db.update(q).set({nextAttemptAt:null}).where(and(eq(q.tenantId,tenantId),eq(q.target,'bio-public')));
  await runPublicationQueue(ctx.db,config(),async(c,t,b)=>{await receive(c,t,b);await changePublication(ctx.db,tenantId,'bio-public',true);});
  expect((await state()).withdrawPending).toBe(true);
  await runPublicationQueue(ctx.db,config(),receive);expect(command.at(-1)?.kind).toBe('withdraw');
  await runPublicationQueue(ctx.db,config(),receive);expect(command.at(-1)?.kind).toBe('publish');
  await ctx.db.update(q).set({lastDeliveryAt:new Date(Date.now()-180000),nextAttemptAt:null}).where(and(eq(q.tenantId,tenantId),eq(q.target,'bio-public')));
  await runPublicationQueue(ctx.db,config(),receive);expect(command.at(-1)?.kind).toBe('renew');
 });
});
