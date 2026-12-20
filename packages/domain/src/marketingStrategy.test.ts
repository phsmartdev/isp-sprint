import { describe,expect,it } from 'vitest';
import { MARKETING_CHANNEL_PLAN,MARKETING_FORMATS,MARKETING_PILLARS,MARKETING_OBJECTIVES,marketingEditorialDefault } from './marketingStrategy';
describe('CMO marketing defaults',()=>{
 it('uses channel-appropriate formats',()=>{
  expect(marketingEditorialDefault('youtube').format).toBe('video');
  expect(marketingEditorialDefault('spotify').format).toBe('podcast');
  expect(marketingEditorialDefault('wordpress').format).toBe('artigo');
  expect(marketingEditorialDefault('linkedin').format).toBe('carrossel');
 });
 it('defines unique channel plans with valid classifications',()=>{
  expect(new Set(MARKETING_CHANNEL_PLAN.map(p=>p.channel)).size).toBe(MARKETING_CHANNEL_PLAN.length);
  for(const p of MARKETING_CHANNEL_PLAN){expect(MARKETING_PILLARS[p.pillar]).toBeTruthy();expect(MARKETING_OBJECTIVES[p.objective]).toBeTruthy();expect(MARKETING_FORMATS[p.format]).toBeTruthy();}
 });
});
