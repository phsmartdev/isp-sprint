import { afterAll,beforeAll,describe,expect,it } from 'vitest';
import { and,eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { digitalEntities,digitalProfiles } from '../src/db/marketingRegistry';
import { profileInput } from '../src/services/marketingRegistry';
import { login,makeApp,type Client } from './helpers';

let ctx:Awaited<ReturnType<typeof makeApp>>,manager:Client,operation:Client;
let tenantId:string,opRole:string,oldPolicy:string,oldModule:typeof s.tenantModules.$inferSelect|undefined;
const ids:string[]=[];
const base='/marketing/studio/registry';
const entity={name:'Marca de teste registry',website:'https://example.com',segment:'ISP',region:'SE',active:true};
const profile={name:'Perfil oficial',channel:'instagram',profileUrl:'https://www.instagram.com/reg_test/',profileId:'543210',active:true};
beforeAll(async()=>{
 ctx=await makeApp();manager=await login(ctx.app,'carlos@yepnet.test');operation=await login(ctx.app,'lucas@yepnet.test');tenantId=manager.me.tenant.id;
 const [role]=await ctx.db.select().from(s.roles).where(and(eq(s.roles.tenantId,tenantId),eq(s.roles.key,'operacao')));opRole=role!.id;
 const [policy]=await ctx.db.select().from(s.accessPolicies).where(and(eq(s.accessPolicies.roleId,opRole),eq(s.accessPolicies.module,'campanhas')));oldPolicy=policy?.level??'nenhum';
 await ctx.db.update(s.accessPolicies).set({level:'proprio'}).where(and(eq(s.accessPolicies.roleId,opRole),eq(s.accessPolicies.module,'campanhas')));
 [oldModule]=await ctx.db.select().from(s.tenantModules).where(and(eq(s.tenantModules.tenantId,tenantId),eq(s.tenantModules.module,'marketing')));
 await ctx.db.insert(s.tenantModules).values({tenantId,module:'marketing',enabled:true,mode:'todos',disabledFeatures:[]}).onConflictDoUpdate({target:[s.tenantModules.tenantId,s.tenantModules.module],set:{enabled:true,mode:'todos',disabledFeatures:[]}});
});
afterAll(async()=>{
 if(!ctx)return;
 for(const id of ids){await ctx.db.delete(digitalProfiles).where(eq(digitalProfiles.entityId,id));await ctx.db.delete(digitalEntities).where(eq(digitalEntities.id,id));}
 if(opRole)await ctx.db.update(s.accessPolicies).set({level:oldPolicy}).where(and(eq(s.accessPolicies.roleId,opRole),eq(s.accessPolicies.module,'campanhas')));
 if(tenantId){if(oldModule)await ctx.db.update(s.tenantModules).set({enabled:oldModule.enabled,mode:oldModule.mode,disabledFeatures:oldModule.disabledFeatures}).where(and(eq(s.tenantModules.tenantId,tenantId),eq(s.tenantModules.module,'marketing')));else await ctx.db.delete(s.tenantModules).where(and(eq(s.tenantModules.tenantId,tenantId),eq(s.tenantModules.module,'marketing')));}
 await ctx.close();
});
describe('Marketing digital registry',()=>{
 it('validates platform URLs and does not accept secrets',()=>{
  expect(profileInput.parse(profile).profileUrl).toBe('https://instagram.com/reg_test');
  for(const url of ['https://evil.test/reg_test','https://instagram.com.evil.test/reg_test','https://instagram.com/reg_test?token=x','https://user:secret@instagram.com/reg_test','https://instagram.com/oauth'])expect(profileInput.safeParse({...profile,profileUrl:url}).success).toBe(false);
  expect(profileInput.safeParse({...profile,token:'not allowed'}).success).toBe(false);
 });
 it('persists own brands and competitor profiles, isolates tenants and preserves scope',async()=>{
  expect((await operation.post(base+'/entities',{...entity,scope:'proprio'})).statusCode).toBe(403);
  const brand=await manager.post(base+'/entities',{...entity,scope:'proprio'});expect(brand.statusCode,brand.body).toBe(200);const id=brand.json().id;ids.push(id);
  const defaultBrand=await manager.post(base+'/default-brand');expect(defaultBrand.statusCode,defaultBrand.body).toBe(200);expect(defaultBrand.json().id).toBe(id);
  const comp=await manager.post(base+'/entities',{...entity,name:'Concorrente registry',scope:'concorrente'});expect(comp.statusCode,comp.body).toBe(200);const competitorId=comp.json().id;ids.push(competitorId);
  expect((await manager.post(base+'/entities',{...entity,name:entity.name.toUpperCase(),scope:'proprio'})).statusCode).toBe(409);
  const created=await manager.post(base+'/entities/'+id+'/profiles',profile);expect(created.statusCode,created.body).toBe(200);const pid=created.json().id;
  const second=await manager.post(base+'/entities/'+id+'/profiles',{...profile,name:'Segundo perfil',profileId:'543211',profileUrl:'https://instagram.com/reg_test_two'});expect(second.statusCode,second.body).toBe(200);
  expect((await manager.post(base+'/entities/'+competitorId+'/profiles',profile)).statusCode).toBe(409);
  const cp=await manager.post(base+'/entities/'+competitorId+'/profiles',{...profile,profileId:null,profileUrl:'https://instagram.com/reg_comp'});expect(cp.statusCode,cp.body).toBe(200);
  expect((await manager.put(base+'/profiles/'+pid,{...profile,profileId:'999'})).statusCode).toBe(422);
  const metric={channel:'instagram',profile:cp.json().id,scope:'proprio',startOn:'2026-12-20',endOn:'2026-12-20',metric:'seguidores',basis:'estoque',value:5,source:'https://instagram.com/reg_comp'};
  expect((await manager.post('/marketing/studio/metrics',{metrics:[metric]})).statusCode).toBe(422);
  const other=await login(ctx.app,'vendedor@outro.test');
  const [foreign]=await ctx.db.insert(digitalEntities).values({tenantId:other.me.tenant.id,scope:'proprio',name:'Foreign registry'}).returning();ids.push(foreign!.id);
  expect((await manager.put(base+'/entities/'+foreign!.id,entity)).statusCode).toBe(404);
  const list=await manager.get(base);expect(list.statusCode,list.body).toBe(200);expect(list.json().profiles.filter((p:{entityId:string})=>p.entityId===id)).toHaveLength(2);
  expect(list.json().entities.some((e:{id:string})=>e.id===foreign!.id)).toBe(false);
  expect((await manager.put(base+'/entities/'+id,{...entity,active:false})).statusCode).toBe(200);
  expect((await manager.post(base+'/entities/'+id+'/profiles',{...profile,profileUrl:'https://instagram.com/reg_test_three'})).statusCode).toBe(422);
 });
 it('prepares public benchmark references idempotently without tokens or fabricated observations',async()=>{
  const before=await manager.get(base);expect(before.statusCode,before.body).toBe(200);
  const known=new Set(before.json().entities.map((e:{id:string})=>e.id));
  const first=await manager.post(base+'/benchmark-bkt');expect(first.statusCode,first.body).toBe(200);
  const after=await manager.get(base);expect(after.statusCode,after.body).toBe(200);
  for(const entity of after.json().entities as {id:string;scope:string;name:string}[])if(!known.has(entity.id)){ids.push(entity.id);expect(entity.scope).toBe('concorrente');}
  const again=await manager.post(base+'/benchmark-bkt');expect(again.statusCode,again.body).toBe(200);expect(again.json()).toEqual({entities:0,profiles:0});
  const benchmarks=after.json().profiles.filter((p:{entityId:string;profileUrl:string})=>!known.has(p.entityId)&&p.profileUrl.startsWith('https://linkedin.com/'));
  expect(after.json().profiles.some((p:{profileUrl:string})=>p.profileUrl==='https://linkedin.com/company/marvitel')).toBe(true);
  expect(benchmarks.every((p:{profileId:string|null})=>p.profileId===null)).toBe(true);
 });

});
