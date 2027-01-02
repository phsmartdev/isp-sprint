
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
      return new Response(JSON.stringify(items),{headers:{'x-wp-total':String(items.length),'content-type':'application/json; charset=UTF-8'}});
    }) as typeof fetch;
    const data=await readWordpressCollections('grupobkt.com.br',request);
    expect(data).toMatchObject({status:'ready',total:0,posts:[],articlesStatus:'ready',caseTotal:2,casesStatus:'ready',cases:[{id:1,title:'RIMA'}]});
  });
  it('distinguishes unavailable content collections from zero',async()=>{
    const request = (async (url: URL) => url.pathname.endsWith('/posts') ? new Response('[]',{headers:{'x-wp-total':'0','content-type':'application/json'}}) : new Response('',{status:503})) as typeof fetch;
    expect(await readWordpressCollections('grupobkt.com.br',request)).toMatchObject({total:0,articlesStatus:'ready',caseTotal:null,casesStatus:'error'});
  });
  it('segue o redirecionamento para o www, decodifica os títulos e acha o endereço REST dos cases', async()=>{
    const J = (v: unknown, h: Record<string,string> = {}) => new Response(JSON.stringify(v),{headers:{'content-type':'application/json',...h}});
    const seen: string[] = [];
    const request = (async (url: URL, init?: RequestInit) => {
      seen.push(`${url.hostname}${url.pathname}`);
      expect(init?.redirect).toBe('manual');
      expect((init?.headers as Record<string,string>)['User-Agent']).toMatch(/BKT-RevOps/);
      if (url.hostname === 'grupobkt.com.br') return new Response(null,{status:301,headers:{location:`https://www.grupobkt.com.br${url.pathname}${url.search}`}});
      if (url.pathname.endsWith('/types')) return J({post:{slug:'post',rest_base:'posts'},bkt_case:{slug:'bkt_case',rest_base:'cases'}});
      if (url.pathname.endsWith('/posts')) return J([{id:7,date:'2026-12-30T18:20:00',link:'https://www.grupobkt.com.br/conectividade-em-laranjeiras/',title:{rendered:'Wi-Fi p&uacute;blico &#8211; Laranjeiras &amp; BKT <em>2027</em>'}}],{'x-wp-total':'31'});
      if (url.pathname.endsWith('/cases')) return J([{id:9,date:'2026-11-02T10:00:00',link:'https://www.grupobkt.com.br/case/seplan/',title:{rendered:'Case SEPLAN'}}],{'x-wp-total':'4'});
      return new Response('',{status:404});
    }) as typeof fetch;
    const d = await readWordpressCollections('grupobkt.com.br',request);
    expect(d).toMatchObject({total:31,posts:[{id:7,title:'Wi-Fi público – Laranjeiras & BKT 2027',date:'2026-12-30',link:'https://www.grupobkt.com.br/conectividade-em-laranjeiras/'}],caseTotal:4,casesStatus:'ready',cases:[{title:'Case SEPLAN'}]});
    expect(seen).toContain('www.grupobkt.com.br/wp-json/wp/v2/cases');
  });
  it('sem /wp-json/ usa ?rest_route=; redirecionamento para fora é recusado; bloqueio explica o motivo', async()=>{
    const J = (v: unknown) => new Response(JSON.stringify(v),{headers:{'content-type':'application/json'}});
    const plain = (async (url: URL) => url.pathname.startsWith('/wp-json') ? new Response('<html>não encontrado</html>',{status:404,headers:{'content-type':'text/html'}}) : url.searchParams.get('rest_route') === '/wp/v2/posts' ? J([{id:1,date:'2026-12-01T00:00:00',link:'https://grupobkt.com.br/a/',title:{rendered:'A'}}]) : new Response('',{status:404})) as typeof fetch;
    expect((await readWordpressCollections('grupobkt.com.br',plain)).posts).toEqual([{id:1,title:'A',date:'2026-12-01',link:'https://grupobkt.com.br/a/'}]);
    const away = (async () => new Response(null,{status:302,headers:{location:'https://evil.example/wp-json/wp/v2/posts'}})) as typeof fetch;
    await expect(readWordpressCollections('grupobkt.com.br',away)).rejects.toThrow(/evil\.example, fora dos endereços da BKT/);
    const blocked = (async () => new Response('Forbidden',{status:403,headers:{'content-type':'text/html'}})) as typeof fetch;
    await expect(readWordpressCollections('grupobkt.com.br',blocked)).rejects.toThrow(/acesso negado \(403\)/);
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
