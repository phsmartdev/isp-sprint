import { describe, it, expect } from 'vitest';
import { externalRoute, externalRouteTemplate, portalSecretMatches, customerLink } from './externalPortal';
import { loadConfig } from '../config';
const origin='https://clientes.example.test', secret='a'.repeat(64), t='A'.repeat(32);
const config=loadConfig({DATABASE_URL:'postgres://test:test@localhost/test',EXTERNAL_PUBLIC_URL:origin,EXTERNAL_GATEWAY_SECRET:secret});
describe('fronteira externa do servidor',()=>{
 it('não autoriza operações internas nem caminhos codificados',()=>{
  expect(externalRoute('GET','/api/v1/public/survey/'+t)).toBe(true);
  expect(externalRoute('GET','/api/v1/public/files/'+t+'.'+t)).toBe(true);
  expect(externalRoute('POST','/api/v1/public/journey/'+t+'/unlock')).toBe(true);
  expect(externalRoute('GET','/api/v1/budget')).toBe(false);
  expect(externalRoute('GET','/api/v1/public/survey/%2F'+t)).toBe(false);
  expect(externalRouteTemplate('GET','/api/v1/public/brand/:slot')).toBe(false);
  expect(externalRouteTemplate('GET','/api/v1/public/files/:token')).toBe(true);
  expect(externalRouteTemplate('HEAD','/api/v1/public/survey/:token')).toBe(true);
 });
 it('segredo deve ser exato e a origem dedicada',()=>{
  expect(portalSecretMatches(config,secret)).toBe(true);
  expect(portalSecretMatches(config,'é'.repeat(64))).toBe(false);
  expect(portalSecretMatches(config,undefined)).toBe(false);
  expect(customerLink(config,'/p/'+t)).toBe(origin+'/p/'+t);
  expect(()=>loadConfig({DATABASE_URL:'postgres://test:test@localhost/test',EXTERNAL_PUBLIC_URL:origin,EXTERNAL_GATEWAY_SECRET:secret,WEB_ORIGIN:origin})).toThrow();
 });
});
