import { afterEach,describe,expect,it,vi } from 'vitest';
import { publicSocialMetrics } from '../src/services/marketingCompetitors';
const id='11111111-1111-4111-8111-111111111111';
const token='fixture-token-not-real';
const meta={profileId:'12345',apiVersion:'v27.0',token};
const profile=(channel:string,profileUrl:string,profileId:string|null=null)=>({id,channel,profileUrl,profileId});
afterEach(()=>vi.unstubAllGlobals());
function mock(payload:unknown,check:(url:URL)=>void){
 vi.stubGlobal('fetch',vi.fn(async(url:URL,init:RequestInit)=>{
  expect(init.redirect).toBe('error');expect((init.headers as Record<string,string>).Authorization).toBe('Bearer '+token);
  expect(url.href).not.toContain(token);check(url);return new Response(JSON.stringify(payload));
 }));
}
describe('Public competitor APIs',()=>{
 it('uses the authorized Instagram connection with the competitor username',async()=>{
  mock({business_discovery:{id:'6789',username:'rival',followers_count:42,media_count:3}},u=>{expect(u.hostname).toBe('graph.facebook.com');expect(u.pathname).toBe('/v27.0/12345');expect(u.searchParams.get('fields')).toContain('business_discovery.username(rival)');});
  const rows=await publicSocialMetrics(profile('instagram','https://instagram.com/rival'),meta);
  expect(rows.map(r=>[r.scope,r.profile,r.metric,r.value])).toEqual([['concorrente',id,'seguidores',42],['concorrente',id,'publicacoes',3]]);
 });
 it('uses the Meta permission for the public Facebook page',async()=>{
  mock({id:'999',followers_count:7},u=>expect(u.pathname).toBe('/v27.0/999'));
  expect((await publicSocialMetrics(profile('facebook','https://facebook.com/rival','999'),meta))[0]?.value).toBe(7);
 });
 it('uses the LinkedIn organization network size',async()=>{
  mock({firstDegreeSize:11},u=>expect(u.pathname).toContain('organization:999'));
  expect((await publicSocialMetrics(profile('linkedin','https://linkedin.com/company/rival','999'),{...meta,apiVersion:'202612'}))[0]?.value).toBe(11);
 });
 it('uses Spotify public podcast catalog only',async()=>{
  const show='1234567890123456789012';
  mock({id:show,total_episodes:12},u=>expect(u.pathname).toBe('/v1/shows/'+show));
  const rows=await publicSocialMetrics(profile('spotify','https://open.spotify.com/show/'+show),meta);
  expect(rows.map(r=>[r.metric,r.value])).toEqual([['episodios',12]]);
 });
 it('rejects identity mismatch and untrusted URLs, and never fabricates zero',async()=>{
  mock({business_discovery:{username:'other',followers_count:0}},()=>{});
  await expect(publicSocialMetrics(profile('instagram','https://instagram.com/rival'),meta)).rejects.toThrow();
  await expect(publicSocialMetrics(profile('instagram','https://example.com/rival'),meta)).rejects.toThrow();
  await expect(publicSocialMetrics(profile('tiktok','https://tiktok.com/@rival'),meta)).rejects.toThrow();
  mock({business_discovery:{username:'rival'}},()=>{});
  expect(await publicSocialMetrics(profile('instagram','https://instagram.com/rival'),meta)).toEqual([]);
 });
});
