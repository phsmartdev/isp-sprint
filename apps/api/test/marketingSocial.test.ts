import { afterAll,afterEach,beforeAll,describe,expect,it,vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { makeApp,login } from './helpers';
import { collectSocial,socialConfig } from '../src/services/marketingSocial';
import { socialConnections } from '../src/db/marketingSocial';
import { encryptSecret } from '../src/services/email';
let ctx:Awaited<ReturnType<typeof makeApp>>,tenantId:string;
beforeAll(async()=>{ctx=await makeApp();tenantId=(await login(ctx.app,'carlos@yepnet.test')).me.tenant.id;});
afterEach(()=>vi.unstubAllGlobals());
afterAll(async()=>{if(ctx){if(tenantId)await ctx.db.delete(socialConnections).where(eq(socialConnections.tenantId,tenantId));await ctx.close();}});
describe('Authorized social connector fixtures (no real credentials)',()=>{
 const examples=[
  {channel:'instagram',profileId:'12345',profileUrl:'https://www.instagram.com/bkt-test/',apiVersion:'v27.0',payload:{id:'12345',followers_count:10,media_count:12},host:'graph.facebook.com',expected:[['seguidores','estoque',10],['publicacoes','acumulado',12]]},
  {channel:'linkedin',profileId:'12345',profileUrl:'https://www.linkedin.com/company/bkt-test/',apiVersion:'202612',payload:{firstDegreeSize:42},host:'api.linkedin.com',expected:[['seguidores','estoque',42]]},
  {channel:'tiktok',profileId:'test_open_id',profileUrl:'https://www.tiktok.com/@bkt-test',apiVersion:'',payload:{error:{code:'ok'},data:{user:{open_id:'test_open_id',follower_count:5,likes_count:7,video_count:3}}},host:'open.tiktokapis.com',expected:[['seguidores','estoque',5],['curtidas','acumulado',7],['publicacoes','acumulado',3]]},
  {channel:'spotify',profileId:'show_test',profileUrl:'https://open.spotify.com/show/show_test',apiVersion:'',payload:{id:'show_test',total_episodes:6},host:'api.spotify.com',expected:[['episodios','acumulado',6]]},
 ] as const;
 it.each(examples)('validates and parses $channel without leaking the token',async x=>{
  const token='fixture-read-only-token';
  const config=socialConfig.parse({channel:x.channel,profileId:x.profileId,profileUrl:x.profileUrl,apiVersion:x.apiVersion,token});
  const {token:raw,...fields}=config;await ctx.db.insert(socialConnections).values({...fields,tenantId,encryptedToken:encryptSecret(raw)}).onConflictDoUpdate({target:[socialConnections.tenantId,socialConnections.channel,socialConnections.profileId],set:{...fields,encryptedToken:encryptSecret(raw)}});
  vi.stubGlobal('fetch',vi.fn(async (url:URL,init:RequestInit)=>{expect(url.hostname).toBe(x.host);expect(init.redirect).toBe('error');expect((init.headers as Record<string,string>).Authorization).toBe('Bearer '+token);return new Response(JSON.stringify(x.payload),{status:200});}));
  const values=await collectSocial(ctx.db,tenantId,x.channel);
  expect(values.map(v=>[v.metric,v.basis,v.value])).toEqual(x.expected);expect(JSON.stringify(values)).not.toContain(token);
 });
 it('LinkedIn 400 mostra o motivo que o LinkedIn mandou, sem o token',async()=>{
  const token='fixture-read-only-token';
  const reply=(message:string)=>vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({status:400,message}),{status:400})));
  reply('Invalid value for param: urn:li:organization:12345 Bearer '+token);
  await expect(collectSocial(ctx.db,tenantId,'linkedin','12345')).rejects.toThrow(/recusou o ID da página .*linkedin\.com\/company\/NÚMERO\/admin/);
  reply('Requested version 202612 is not active');
  await expect(collectSocial(ctx.db,tenantId,'linkedin','12345')).rejects.toThrow(/recusou a versão da API/);
  vi.stubGlobal('fetch',vi.fn(async()=>new Response('not json',{status:400})));
  await expect(collectSocial(ctx.db,tenantId,'linkedin','12345')).rejects.toThrow(/erro 400\. Confira token, versão e ID/);
  reply('Something else');
  const err=await collectSocial(ctx.db,tenantId,'linkedin','12345').catch((e:Error)=>e);
  expect(String((err as Error & {detail?:string}).detail??(err as Error).message)).not.toContain(token);
 });
 it('collects Instagram period insights without replacing unavailable metrics with zero',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(url:URL,init:RequestInit)=>{
   expect(init.redirect).toBe('error');
   if(!url.pathname.endsWith('/insights'))return new Response(JSON.stringify({id:'12345',followers_count:10,media_count:12}));
   expect(url.searchParams.get('metric_type')).toBe('total_value');
   expect(Number(url.searchParams.get('until'))-Number(url.searchParams.get('since'))).toBe(30*86400);
   return new Response(JSON.stringify({data:[{name:'reach',total_value:{value:500}},{name:'likes',total_value:{value:20}},{name:'comments',total_value:{value:0}},{name:'views',total_value:{value:1200}}]}));
  }));
  const rows=await collectSocial(ctx.db,tenantId,'instagram','12345');
  expect(rows.filter(r=>r.basis==='periodo').map(r=>[r.metric,r.value])).toEqual([['alcance',500],['curtidas',20],['comentarios',0],['visualizacoes',1200]]);
  expect(rows.some(r=>r.metric==='cliques')).toBe(false);
  expect(rows.find(r=>r.metric==='seguidores')?.value).toBe(10);
 });
 it('preserves Instagram snapshots when insights are denied',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(url:URL)=>url.pathname.endsWith('/insights')?new Response('{}',{status:403}):new Response(JSON.stringify({id:'12345',followers_count:10}))));
  expect((await collectSocial(ctx.db,tenantId,'instagram','12345')).map(r=>[r.metric,r.value])).toEqual([['seguidores',10]]);
 });
 it('requests the exact inclusive selected Instagram date range',async()=>{
  const midnight=Date.parse(new Date().toISOString().slice(0,10)+'T00:00:00Z');
  const startOn=new Date(midnight-7*86400000).toISOString().slice(0,10),endOn=new Date(midnight-86400000).toISOString().slice(0,10);
  vi.stubGlobal('fetch',vi.fn(async(url:URL)=>{
   if(!url.pathname.endsWith('/insights'))return new Response(JSON.stringify({id:'12345',followers_count:10}));
   expect(url.searchParams.get('since')).toBe(String((midnight-7*86400000)/1000));
   expect(url.searchParams.get('until')).toBe(String(midnight/1000));
   return new Response(JSON.stringify({data:[{name:'reach',total_value:{value:42}}]}));
  }));
  const values=await collectSocial(ctx.db,tenantId,'instagram','12345',{startOn,endOn});
  expect(values.find(r=>r.metric==='alcance')).toMatchObject({startOn,endOn,basis:'periodo',value:42});
  await expect(collectSocial(ctx.db,tenantId,'instagram','12345',{startOn:endOn,endOn:startOn})).rejects.toThrow();
 });
 it('does not turn failed or mismatching identity into zero',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({id:'unexpected',followers_count:0}),{status:200})));
  await expect(collectSocial(ctx.db,tenantId,'instagram')).rejects.toThrow();
  vi.stubGlobal('fetch',vi.fn(async()=>new Response('{}',{status:401})));
  await expect(collectSocial(ctx.db,tenantId,'instagram')).rejects.toThrow();
  expect(socialConfig.safeParse({channel:'instagram',profileId:'123',profileUrl:'https://evil.test/',apiVersion:'v27.0',token:'fixture-read-only-token'}).success).toBe(false);
 });
 it('selects multiple profiles independently and rejects ambiguous legacy collection',async()=>{
  const config=socialConfig.parse({channel:'instagram',profileId:'56789',profileUrl:'https://instagram.com/second-profile',apiVersion:'v27.0',token:'fixture-second-profile'});
  const {token,...fields}=config;await ctx.db.insert(socialConnections).values({...fields,tenantId,encryptedToken:encryptSecret(token)});
  await expect(collectSocial(ctx.db,tenantId,'instagram')).rejects.toThrow('Selecione o perfil');
  vi.stubGlobal('fetch',vi.fn(async(url:URL,init:RequestInit)=>{expect(url.pathname).toContain('56789');expect((init.headers as Record<string,string>).Authorization).toBe('Bearer '+token);return new Response(JSON.stringify({id:'56789',followers_count:20}));}));
  const values=await collectSocial(ctx.db,tenantId,'instagram','56789');expect(values.map(v=>[v.profile,v.value])).toEqual([['56789',20]]);
 });

});
