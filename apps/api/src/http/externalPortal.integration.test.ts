import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import type { DB } from '../db/client';

const origin='https://clientes.example.test', secret='a'.repeat(64), token='A'.repeat(32);
describe('isolamento de verdade no roteador Fastify',()=>{
 let app: Awaited<ReturnType<typeof buildApp>>;
 let dbCalls=0;
 beforeAll(async()=>{
  const fail = () => { dbCalls++; throw new Error('banco indisponível no teste de fronteira'); };
  const db = { select: fail, update: fail, insert: fail, execute: fail, transaction: fail } as unknown as DB;
  app=await buildApp({db,logger:false,config:loadConfig({DATABASE_URL:'postgres://test:test@localhost/test',EXTERNAL_PUBLIC_URL:origin,EXTERNAL_GATEWAY_SECRET:secret})});
 });
 afterAll(async()=>{await app?.close();});
 it('nega mesmo com segredo legítimo se a rota não está na lista',async()=>{
  for(const url of ['/health/live','/api/v1/openapi.json','/api/v1/home','/api/mcp','/api/v1/public/brand/logo']) {
   expect((await app.inject({method:'GET',url,headers:{'x-revops-external-gateway':secret}})).statusCode,url).toBe(404);
  }
  expect((await app.inject({method:'POST',url:'/api/v1/auth/login',headers:{origin},payload:{}})).statusCode).toBe(404);
  expect(dbCalls).toBe(0);
 });
 it('nega acesso direto e caminho codificado, sem consultar banco',async()=>{
  const path='/api/v1/public/survey/'+token;
  expect((await app.inject({method:'GET',url:path})).statusCode).toBe(404);
  expect((await app.inject({method:'GET',url:path,headers:{'x-revops-external-gateway':'forjado'}})).statusCode).toBe(404);
  expect((await app.inject({method:'GET',url:'/api/v1/public/survey/%41'+token,headers:{'x-revops-external-gateway':secret}})).statusCode).toBe(404);
  expect(dbCalls).toBe(0);
 });
 it('encaminhamento válido chega só ao handler público, sem resolver sessão',async()=>{
  const r=await app.inject({method:'GET',url:'/api/v1/public/open/'+token,headers:{'x-revops-external-gateway':secret,cookie:'isp_session=forjado',authorization:'Bearer forjado'}});
  expect(r.statusCode).toBe(200);expect(r.headers['content-type']).toContain('image/gif');
  expect(dbCalls).toBe(1); // handler do pixel tenta marcar abertura; autenticação não consulta o banco
 });
 it('newsletter e formulário do site: chegam pelo portal e pela rede interna; secreto forjado não passa',async()=>{
  const reached = async (url: string, headers: Record<string,string>) => { const before=dbCalls; const r=await app.inject({method:'POST',url,headers:{'content-type':'application/json',...headers},payload:{email:'a@b.test'}}); return {status:r.statusCode, db:dbCalls>before}; };
  // chega ao handler (que consulta o banco, indisponível neste teste) = não foi barrado na fronteira
  expect((await reached('/api/v1/hooks/news/site/'+token,{'x-revops-external-gateway':secret,origin:'https://grupobkt.com.br'})).db).toBe(true);
  expect((await reached('/api/v1/hooks/news/site/'+token,{})).db).toBe(true);
  expect((await reached('/api/v1/hooks/site/'+token,{'x-revops-external-gateway':secret})).db).toBe(true);
  expect(await reached('/api/v1/hooks/news/site/'+token,{'x-revops-external-gateway':'forjado'})).toEqual({status:404,db:false});
  expect(await reached('/api/v1/hooks/zapi/'+token,{'x-revops-external-gateway':secret})).toEqual({status:404,db:false});
 });
});
