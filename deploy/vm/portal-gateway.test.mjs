import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { allowed, createGateway } from './portal-gateway.mjs';
const t='A'.repeat(32), origin='https://clientes.example.test', secret='a'.repeat(64);
test('lista fechada de rotas, métodos e caracteres',()=>{
 for(const p of ['survey','journey','notices','kickoff','apresentacao','open','mail-open']) assert.equal(allowed('GET','/api/v1/public/'+p+'/'+t),true);
 assert.equal(allowed('GET','/api/v1/public/files/'+t+'.'+t),true);
 assert.equal(allowed('POST','/api/v1/public/journey/'+t+'/unlock'),true);
 for(const p of ['/','/api/v1/auth/login','/api/v1/me','/api/v1/budget','/api/mcp','/health/live','/api/v1/openapi.json','/api/v1/public/brand/logo','/api/v1/public/survey/'+t+'/../../me','/api/v1/public/survey/%2F'+t,'//evil.example/api/v1/public/survey/'+t,'/api/v1/public/survey/'+t+'?redirect=https://evil.example']) assert.equal(allowed('GET',p),false,p);
 for(const m of ['DELETE','PUT','PATCH','OPTIONS','HEAD']) assert.equal(allowed(m,'/api/v1/public/survey/'+t),false);
 // link universal da pesquisa (ADR-146): só /survey-link/<slug> e /survey-link/<slug>/<conta>
 assert.equal(allowed('GET','/api/v1/public/survey-link/'+t),true); assert.equal(allowed('GET','/api/v1/public/survey-link/'+t+'/AbCdEf123456'),true); assert.equal(allowed('POST','/api/v1/public/survey-link/'+t+'/AbCdEf123456'),true);
 assert.equal(allowed('GET','/api/v1/public/survey-link/'+t+'/curta'),false); assert.equal(allowed('GET','/api/v1/public/survey-link/'+t+'/AbCdEf123456/x'),false); assert.equal(allowed('PUT','/api/v1/public/survey-link/'+t),false);
});
test('gateway não transmite credenciais, não segue redirecionamentos e bloqueia origens',async()=>{
 let seen;
 const upstream=http.createServer((req,res)=>{seen=req.headers;if(req.url.includes('journey')){res.writeHead(302,{location:'https://example.test'});res.end();return;}res.setHeader('Set-Cookie','session=secret');res.setHeader('Access-Control-Allow-Origin','*');res.end('ok');});
 await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
 const gateway=createGateway({origin,secret,upstreamPort:upstream.address().port});
 await new Promise(r=>gateway.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+gateway.address().port;
 try{
  let r=await fetch(base+'/api/v1/public/survey/'+t,{headers:{cookie:'abc',authorization:'Bearer abc',origin,'x-revops-external-gateway':'forged'}});
  assert.equal(r.status,200);assert.equal(await r.text(),'ok');assert.equal(seen.cookie,undefined);assert.equal(seen.authorization,undefined);assert.equal(seen.origin,undefined);assert.equal(seen['x-revops-external-gateway'],secret);assert.equal(r.headers.get('set-cookie'),null);assert.equal(r.headers.get('access-control-allow-origin'),null);
  r=await fetch(base+'/api/v1/public/survey/'+t,{method:'POST',headers:{origin:'https://evil.test','content-type':'application/json'},body:'{}'});assert.equal(r.status,403);
  r=await fetch(base+'/api/v1/auth/login');assert.equal(r.status,404);
  r=await fetch(base+'/api/v1/public/journey/'+t,{redirect:'manual'});assert.equal(r.status,502);assert.equal(r.headers.get('location'),null);
 }finally{gateway.closeAllConnections();upstream.closeAllConnections();await Promise.all([new Promise(r=>gateway.close(r)),new Promise(r=>upstream.close(r))]);}
});
test('newsletter e formulário do site: rotas próprias, formulário de outro domínio, clique redireciona só para https',async()=>{
 const n='B'.repeat(32), u='0'.repeat(8)+'-0000-0000-0000-'+'0'.repeat(12);
 for(const p of ['o','ver','confirmar','sair','inscrever','convite']) assert.equal(allowed('GET','/api/v1/public/news/'+p+'/'+n),true);
 assert.equal(allowed('GET','/api/v1/public/news/c/'+n+'/3'),true); assert.equal(allowed('GET','/api/v1/public/news/img/'+u+'/'+u),true);
 for(const p of ['confirmar','sair','site','inscrever','convite']) assert.equal(allowed('POST','/api/v1/hooks/news/'+p+'/'+n),true);
 assert.equal(allowed('POST','/api/v1/hooks/site/'+'x'.repeat(40)),true);
 for(const p of ['/api/v1/hooks/zapi/'+'x'.repeat(40),'/api/v1/hooks/glpi/'+'x'.repeat(40),'/api/v1/public/news/c/'+n+'/9999','/api/v1/hooks/news/apagar/'+n,'/api/v1/public/news/o/'+n+'/../x']) assert.equal(allowed('POST',p)||allowed('GET',p),false);
 let seen;
 const upstream=http.createServer((req,res)=>{let b='';req.on('data',c=>b+=c);req.on('end',()=>{seen={h:req.headers,b};
  if(req.url.includes('/news/c/')){res.writeHead(302,{location:req.url.endsWith('/1')?'https://grupobkt.com.br/post/':'javascript:alert(1)'});res.end();return;}
  res.writeHead(202,{'content-type':'application/json','content-security-policy':"default-src 'none'; form-action 'self'"});res.end('{"ok":true}');});});
 await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
 const gateway=createGateway({origin,secret,upstreamPort:upstream.address().port});
 await new Promise(r=>gateway.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+gateway.address().port;
 try{
  let r=await fetch(base+'/api/v1/hooks/site/'+'x'.repeat(40),{method:'POST',headers:{origin:'https://grupobkt.com.br','content-type':'application/x-www-form-urlencoded'},body:'nome=Ana&email=ana%40x.test'});
  assert.equal(r.status,202);assert.equal(seen.h['content-type'],'application/x-www-form-urlencoded');assert.equal(seen.b,'nome=Ana&email=ana%40x.test');assert.equal(seen.h['x-revops-external-gateway'],secret);assert.equal(seen.h.origin,undefined);
  assert.equal(r.headers.get('content-security-policy'),"default-src 'none'; form-action 'self'");
  r=await fetch(base+'/api/v1/hooks/news/site/'+n,{method:'POST',headers:{'content-type':'image/png'},body:'x'});assert.equal(r.status,415);
  r=await fetch(base+'/api/v1/public/news/c/'+n+'/1',{redirect:'manual'});assert.equal(r.status,302);assert.equal(r.headers.get('location'),'https://grupobkt.com.br/post/');
  r=await fetch(base+'/api/v1/public/news/c/'+n+'/2',{redirect:'manual'});assert.equal(r.status,502);assert.equal(r.headers.get('location'),null);
 }finally{gateway.closeAllConnections();upstream.closeAllConnections();await Promise.all([new Promise(r=>gateway.close(r)),new Promise(r=>upstream.close(r))]);}
});
