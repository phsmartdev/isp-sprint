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
