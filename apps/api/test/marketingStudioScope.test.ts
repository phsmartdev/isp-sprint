import { afterAll,beforeAll,describe,expect,it } from 'vitest';
import { and,eq,like } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { studioEntries as e,studioVersions as v,studioDecisions as d } from '../src/db/marketingStudio';
import { login,makeApp,type Client } from './helpers';
let ctx:Awaited<ReturnType<typeof makeApp>>,manager:Client,supervisor:Client,operation:Client,other:Client;
let tenantId:string,opRole:string,teamId:string,foreignId:string,entryId:string;
let oldPolicy:string='nenhum',oldLead=false,oldModule:typeof s.tenantModules.$inferSelect|undefined;
const ok=(r:{statusCode:number;body:string})=>expect(r.statusCode,r.body).toBe(200);
beforeAll(async()=>{
 ctx=await makeApp();
 manager=await login(ctx.app,'carlos@yepnet.test');supervisor=await login(ctx.app,'ana@yepnet.test');
 operation=await login(ctx.app,'lucas@yepnet.test');other=await login(ctx.app,'rafael@yepnet.test');tenantId=manager.me.tenant.id;
 const [role]=await ctx.db.select().from(s.roles).where(and(eq(s.roles.tenantId,tenantId),eq(s.roles.key,'operacao')));opRole=role!.id;
 const [policy]=await ctx.db.select().from(s.accessPolicies).where(and(eq(s.accessPolicies.roleId,opRole),eq(s.accessPolicies.module,'campanhas')));oldPolicy=policy?.level??'nenhum';
 await ctx.db.update(s.accessPolicies).set({level:'proprio'}).where(and(eq(s.accessPolicies.roleId,opRole),eq(s.accessPolicies.module,'campanhas')));
 const [tm]=await ctx.db.select().from(s.tenantModules).where(and(eq(s.tenantModules.tenantId,tenantId),eq(s.tenantModules.module,'marketing')));oldModule=tm;
 await ctx.db.insert(s.tenantModules).values({tenantId,module:'marketing',enabled:true,mode:'todos',disabledFeatures:[]}).onConflictDoUpdate({target:[s.tenantModules.tenantId,s.tenantModules.module],set:{enabled:true,mode:'todos',disabledFeatures:[]}});
 const [team]=await ctx.db.select({id:s.teams.id}).from(s.teams).innerJoin(s.teamMemberships,eq(s.teams.id,s.teamMemberships.teamId)).where(and(eq(s.teams.tenantId,tenantId),eq(s.teamMemberships.userId,other.me.user.id)));teamId=team!.id;
 const [membership]=await ctx.db.select().from(s.teamMemberships).where(and(eq(s.teamMemberships.userId,supervisor.me.user.id),eq(s.teamMemberships.teamId,teamId)));oldLead=membership?.isLead??false;
 await ctx.db.update(s.teamMemberships).set({isLead:false}).where(and(eq(s.teamMemberships.userId,supervisor.me.user.id),eq(s.teamMemberships.teamId,teamId)));
 const [foreign]=await ctx.db.insert(e).values({tenantId,ownerId:other.me.user.id,kind:'editorial',audience:'interno',title:'Outro time não visível',channel:'institucional'}).returning();foreignId=foreign!.id;
});
afterAll(async()=>{
 if(!ctx)return;
 if(entryId){await ctx.db.delete(s.userNotifications).where(and(eq(s.userNotifications.tenantId,tenantId),like(s.userNotifications.dedupeKey,'mkt:'+entryId+':%')));await ctx.db.delete(d).where(eq(d.entryId,entryId));await ctx.db.delete(v).where(eq(v.entryId,entryId));await ctx.db.delete(e).where(eq(e.id,entryId));}
 if(foreignId)await ctx.db.delete(e).where(eq(e.id,foreignId));
 if(opRole)await ctx.db.update(s.accessPolicies).set({level:oldPolicy}).where(and(eq(s.accessPolicies.roleId,opRole),eq(s.accessPolicies.module,'campanhas')));
 if(teamId)await ctx.db.update(s.teamMemberships).set({isLead:oldLead}).where(and(eq(s.teamMemberships.userId,supervisor.me.user.id),eq(s.teamMemberships.teamId,teamId)));
 if(tenantId){if(oldModule)await ctx.db.update(s.tenantModules).set({enabled:oldModule.enabled,mode:oldModule.mode,disabledFeatures:oldModule.disabledFeatures}).where(and(eq(s.tenantModules.tenantId,tenantId),eq(s.tenantModules.module,'marketing')));else await ctx.db.delete(s.tenantModules).where(and(eq(s.tenantModules.tenantId,tenantId),eq(s.tenantModules.module,'marketing')));}
 await ctx.close();
});
describe('Marketing studio tenant/team and three approvals',()=>{
 it('does not expose records, version history or decisions across teams',async()=>{
  const own=await operation.get('/marketing/studio/entries');ok(own);expect(own.json().some((r:{id:string})=>r.id===foreignId)).toBe(false);
  const list=await supervisor.get('/marketing/studio/entries');ok(list);expect(list.json().some((r:{id:string})=>r.id===foreignId)).toBe(false);
  expect((await supervisor.get('/marketing/studio/entries/'+foreignId+'/versions')).statusCode).toBe(404);
  expect((await supervisor.get('/marketing/studio/entries/'+foreignId+'/decisions')).statusCode).toBe(404);
 });
 it('requires distinct assigned identities, in order, with recorded history',async()=>{
  const draft={kind:'editorial',audience:'interno',title:'Pauta teste de aprovação',channel:'institucional',ownerId:operation.me.user.id,supervisorId:supervisor.me.user.id,managerId:manager.me.user.id};
  const bad=await operation.post('/marketing/studio/entries',{...draft,managerId:supervisor.me.user.id});expect(bad.statusCode).toBe(422);
  const created=await operation.post('/marketing/studio/entries',draft);ok(created);entryId=created.json().id;
  const action=(c:Client,action:string)=>c.post('/marketing/studio/entries/'+entryId+'/decision',{revision:1,action,confirmed:true});
  ok(await action(operation,'enviar'));
  expect((await action(supervisor,'aprovar')).statusCode).toBe(403);
  ok(await action(operation,'aprovar'));
  expect((await action(operation,'aprovar')).statusCode).toBe(403);
  ok(await action(supervisor,'aprovar'));
  ok(await action(manager,'aprovar'));
  ok(await action(manager,'liberar'));
  const history=await manager.get('/marketing/studio/entries/'+entryId+'/decisions');ok(history);
  expect(new Set(history.json().filter((x:{action:string})=>x.action==='aprovar').map((x:{actorId:string})=>x.actorId)).size).toBe(3);
 });
});
