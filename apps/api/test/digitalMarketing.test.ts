
import { describe, expect, it } from 'vitest';
import { wordpressOrigin, ga4Property, serviceEmail, ga4Reports, summarizeGa4, readWordpressCollections } from '../src/services/digitalMarketing';
const row = (...values:string[]) => ({metricValues:values.map(value=>({value}))});
describe('Digital marketing integrations',()=>{
  it('accepts only the official HTTPS WordPress origins',()=>{
    expect(wordpressOrigin('grupobkt.com.br')).toBe('https://grupobkt.com.br');
    expect(wordpressOrigin('https://www.grupobkt.com.br/')).toBe('https://www.grupobkt.com.br');
    for(const url of ['http://grupobkt.com.br','https://grupobkt.com.br.evil.example','https://127.0.0.1','https://grupobkt.com.br:8080','https://user@grupobkt.com.br','https://grupobkt.com.br/admin','https://grupobkt.com.br/?url=http://localhost']) expect(()=>wordpressOrigin(url)).toThrow();
  });
  it('reads cases independently from blog posts, rejecting foreign links', async()=>{
    const request = (async (url: URL) => {
      const items = url.pathname.endsWith('/posts') ? [] : [
        {id:1,date:'2026-12-01T00:00:00',link:'https://grupobkt.com.br/case/rima',title:{rendered:'RIMA'}},
        {id:2,date:'2026-12-01T00:00:00',link:'https://evil.example/case',title:{rendered:'Invalid'}},
      ];
      return new Response(JSON.stringify(items),{headers:{'x-wp-total':String(items.length)}});
    }) as typeof fetch;
    const data=await readWordpressCollections('grupobkt.com.br',request);
    expect(data).toMatchObject({status:'ready',total:0,posts:[],articlesStatus:'ready',caseTotal:2,casesStatus:'ready',cases:[{id:1,title:'RIMA'}]});
  });
  it('distinguishes unavailable content collections from zero',async()=>{
    const request = (async (url: URL) => url.pathname.endsWith('/posts') ? new Response('[]',{headers:{'x-wp-total':'0'}}) : new Response('',{status:503})) as typeof fetch;
    expect(await readWordpressCollections('grupobkt.com.br',request)).toMatchObject({total:0,articlesStatus:'ready',caseTotal:null,casesStatus:'error'});
  });
  it('requires a numeric property ID and service account email',()=>{
    expect(ga4Property('123456789')).toBe('123456789');
    expect(()=>ga4Property('G-ABCDE')).toThrow();
    expect(serviceEmail('revops@project.iam.gserviceaccount.com')).toBe('revops@project.iam.gserviceaccount.com');
    expect(()=>serviceEmail('user@gmail.com')).toThrow();
  });
  it('isolates the official hostname and compares two complete periods',()=>{
    const requests=ga4Reports().requests;
    expect(requests).toHaveLength(4);
    expect(requests[0]?.dateRanges).toEqual([{startDate:'30daysAgo',endDate:'yesterday'}]);
    expect(requests[1]?.dateRanges).toEqual([{startDate:'60daysAgo',endDate:'31daysAgo'}]);
    for(const request of requests) expect(request.dimensionFilter.filter.inListFilter.values).toEqual(['grupobkt.com.br','www.grupobkt.com.br']);
  });
  it('distinguishes no data from a real zero and never divides by zero',()=>{
    const empty=summarizeGa4({reports:[{},{},{},{}]});
    expect(empty.status).toBe('waiting');expect(empty.sessions).toBeNull();
    const full=summarizeGa4({reports:[{rows:[row('20','10','50','12')]},{rows:[row('10')]},{rows:[{dimensionValues:[{value:'20261201'}],...row('20')}]},{rows:[]}]});
    expect(full).toMatchObject({status:'ready',sessions:20,users:10,pageViews:50,engagementRate:60,delta:100,daily:[{date:'2026-12-01',sessions:20}]});
    expect(summarizeGa4({reports:[{rows:[row('0','0','0','0')]},{rows:[row('0')]},{},{}]})).toMatchObject({status:'ready',sessions:0,engagementRate:null,delta:null});
  });
});
