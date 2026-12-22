import { afterEach,describe,expect,it,vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { normalizeMeta,parseMetaPage,metaInsightValues,metaGraph } from './marketingMetaContent';
import { verifyMetaSignature } from './marketingMetaWebhook';
afterEach(()=>vi.unstubAllGlobals());
describe('Meta official content',()=>{
 it('preserves zero and omits absent counts, rejects foreign links and invalid ids',()=>{
  expect(normalizeMeta({id:'1_2',like_count:0,permalink:'https://evil.example/p',comments:{summary:{total_count:4}}},'post')).toMatchObject({externalId:'1_2',metrics:{like_count:0,comments_count:4},permalink:undefined});
  expect(normalizeMeta({id:'https://evil.example'},'post')).toBeUndefined();
 });
 it('does not follow untrusted next URLs; only uses opaque cursor',()=>{
  expect(parseMetaPage({data:[{id:'1'}],paging:{next:'https://evil.example/',cursors:{after:'abc'}}})).toEqual({items:[{id:'1'}],cursor:'abc'});
  expect(()=>parseMetaPage({error:{message:'private'}})).toThrow('invalid_response');
 });
 it('decodes insight values and reaction breakdowns without treating missing as zero',()=>{
  expect(metaInsightValues([{name:'reach',total_value:{value:0}},{name:'reactions',values:[{value:{like:5,love:2}}]},{name:'views',values:[]}])).toEqual({reach:0,reactions_like:5,reactions_love:2});
 });
 it('uses fixed official host, bearer header, and blocks unsafe paths',async()=>{
  const mock=vi.fn(async(_url:unknown,_init:unknown)=>({ok:true,json:async()=>({data:[]})}));vi.stubGlobal('fetch',mock);
  const graph=metaGraph({profileId:'123',apiVersion:'v27.0'},'secret');
  await graph('123/media',{after:'https://evil.example'});expect(String(mock.mock.calls[0]?.[0])).toContain('https://graph.facebook.com/v27.0/123/media?');
  expect(mock.mock.calls[0]?.[1]).toMatchObject({headers:{Authorization:'Bearer secret'},redirect:'error'});
  await expect(graph('https://evil.example',{})).rejects.toThrow('invalid_path');
 });
 it('requires a valid signature on the exact webhook payload',()=>{
  const raw='{"entry":[]}',sig='sha256='+createHmac('sha256','secret').update(raw).digest('hex');
  expect(verifyMetaSignature(raw,sig,'secret')).toBe(true);expect(verifyMetaSignature(raw+' ',sig,'secret')).toBe(false);expect(verifyMetaSignature(raw,sig,undefined)).toBe(false);
 });
});
