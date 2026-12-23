import { afterAll,beforeAll,describe,expect,it } from 'vitest';
import { and,eq,like } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { studioEntries as e,studioVersions as v,studioDecisions as d } from '../src/db/marketingStudio';
import { login,makeApp,type Client } from './helpers';
let ctx:Awaited<ReturnType<typeof makeApp>>,manager:Client,supervisor:Client,operation:Client,other:Client;
let tenantId:string,opRole:string,teamId:string,foreignId:string,entryId:string;
let soloId:string,backId:string;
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
 for(const id of [entryId,soloId,backId].filter(Boolean)){await ctx.db.delete(s.userNotifications).where(and(eq(s.userNotifications.tenantId,tenantId),like(s.userNotifications.dedupeKey,'mkt:'+id+':%')));await ctx.db.delete(d).where(eq(d.entryId,id));await ctx.db.delete(v).where(eq(v.entryId,id));await ctx.db.delete(e).where(eq(e.id,id));}
 if(foreignId)await ctx.db.delete(e).where(eq(e.id,foreignId));
 if(opRole)await ctx.db.update(s.accessPolicies).set({level:oldPolicy}).where(and(eq(s.accessPolicies.roleId,opRole),eq(s.accessPolicies.module,'campanhas')));
 if(teamId)await ctx.db.update(s.teamMemberships).set({isLead:oldLead}).where(and(eq(s.teamMemberships.userId,supervisor.me.user.id),eq(s.teamMemberships.teamId,teamId)));
 if(tenantId){if(oldModule)await ctx.db.update(s.tenantModules).set({enabled:oldModule.enabled,mode:oldModule.mode,disabledFeatures:oldModule.disabledFeatures}).where(and(eq(s.tenantModules.tenantId,tenantId),eq(s.tenantModules.module,'marketing')));else await ctx.db.delete(s.tenantModules).where(and(eq(s.tenantModules.tenantId,tenantId),eq(s.tenantModules.module,'marketing')));}
 await ctx.close();
});
describe('Marketing studio tenant/team and flexible approvals',()=>{
 it('does not expose records, version history or decisions across teams',async()=>{
  const own=await operation.get('/marketing/studio/entries');ok(own);expect(own.json().some((r:{id:string})=>r.id===foreignId)).toBe(false);
  const list=await supervisor.get('/marketing/studio/entries');ok(list);expect(list.json().some((r:{id:string})=>r.id===foreignId)).toBe(false);
  expect((await supervisor.get('/marketing/studio/entries/'+foreignId+'/versions')).statusCode).toBe(404);
  expect((await supervisor.get('/marketing/studio/entries/'+foreignId+'/decisions')).statusCode).toBe(404);
 });
 it('preserves assigned multi-person review in order when configured',async()=>{
  const draft={kind:'editorial',audience:'interno',title:'Pauta teste de aprovação',channel:'institucional',ownerId:operation.me.user.id,supervisorId:supervisor.me.user.id,managerId:manager.me.user.id};
  const bad=await operation.post('/marketing/studio/entries',{...draft,managerId:supervisor.me.user.id});expect(bad.statusCode).toBe(422);
  const created=await operation.post('/marketing/studio/entries',draft);ok(created);entryId=created.json().id;
  const action=(c:Client,action:string)=>c.post('/marketing/studio/entries/'+entryId+'/decision',{revision:1,action,confirmed:true});
  type Item={kind:string;title:string;body:string;source:string;contactName:string;unread:boolean};
  const bell=async(c:Client)=>((await c.get('/me/mentions?scope=sino')).json().items as Item[]).filter(x=>x.contactName==='/marketing/studio?tab=review&entry='+entryId),pending=async(c:Client)=>(await c.get('/marketing/studio/pending')).json() as {approve:number;adjust:number};
  const before={sup:(await pending(supervisor)).approve,op:(await pending(operation)).adjust};
  const sent=await action(operation,'enviar');ok(sent);expect(sent.json().approvalStage).toBe('supervisor');
  expect(await bell(supervisor)).toMatchObject([{kind:'aviso',source:'marketing_marketing.studio.aprovacao',title:'Pedido de aprovação: Pauta teste de aprovação',unread:true}]);expect(await bell(manager)).toEqual([]);expect((await pending(supervisor)).approve).toBe(before.sup+1);
  expect((await action(operation,'aprovar')).statusCode).toBe(403);expect((await action(manager,'aprovar')).statusCode).toBe(403);
  ok(await action(supervisor,'aprovar'));expect((await bell(supervisor))[0]!.unread).toBe(false);expect((await bell(manager))[0]).toMatchObject({unread:true});
  ok(await action(manager,'aprovar'));expect((await bell(operation))[0]).toMatchObject({title:'Aprovado: Pauta teste de aprovação',unread:true});expect((await pending(operation)).adjust).toBe(before.op);
  ok(await action(manager,'liberar'));
  const history=await manager.get('/marketing/studio/entries/'+entryId+'/decisions');ok(history);
  expect(new Set(history.json().filter((x:{action:string})=>x.action==='aprovar').map((x:{actorId:string})=>x.actorId)).size).toBe(2);
 });
 it('avisa quem produziu quando a peça volta e mantém a conferência do responsável quando outra pessoa envia',async()=>{
  const made=await manager.post('/marketing/studio/entries',{kind:'editorial',audience:'interno',title:'Pauta enviada por outra pessoa',channel:'instagram',ownerId:operation.me.user.id,supervisorId:null,managerId:manager.me.user.id});ok(made);backId=made.json().id;
  const act=(c:Client,action:string,note='')=>c.post('/marketing/studio/entries/'+backId+'/decision',{revision:1,action,note,confirmed:true});
  const sent=await act(manager,'enviar');ok(sent);expect(sent.json().approvalStage).toBe('operacao');ok(await act(operation,'aprovar'));ok(await act(manager,'devolver','Trocar a foto'));
  const items=(await operation.get('/me/mentions?scope=sino')).json().items as {title:string;body:string;contactName:string}[];expect(items.find(x=>x.title==='Ajustes pedidos: Pauta enviada por outra pessoa')?.body).toContain('Trocar a foto');expect((await operation.get('/marketing/studio/pending')).json().adjust).toBeGreaterThan(0);
 });
 it('permits a manager to create, review and release their own content without a supervisor',async()=>{
  const candidates=await manager.get('/marketing/studio/approvers');ok(candidates);
  expect(candidates.json().operation.some((u:{id:string})=>u.id===manager.me.user.id)).toBe(true);
  expect(candidates.json().managers.some((u:{id:string})=>u.id===manager.me.user.id)).toBe(true);
  const created=await manager.post('/marketing/studio/entries',{kind:'editorial',audience:'interno',title:'Pauta gestor individual',channel:'institucional',ownerId:manager.me.user.id,supervisorId:null,managerId:null});ok(created);soloId=created.json().id;
  const action=(c:Client,action:string,confirmed=true)=>c.post('/marketing/studio/entries/'+soloId+'/decision',{revision:1,action,confirmed});
  expect((await action(manager,'liberar')).statusCode).toBe(403);
  const submitted=await action(manager,'enviar');ok(submitted);expect(submitted.json().approvalStage).toBe('gestor');
  expect((await action(operation,'aprovar')).statusCode).toBe(404);
  expect((await action(manager,'aprovar',false)).statusCode).toBe(403);
  const approved=await action(manager,'aprovar');ok(approved);expect(approved.json().approvalStage).toBe('concluida');
  ok(await action(manager,'liberar'));
 });

});
