import {describe,it,expect} from 'vitest';
import {socialConfig} from './marketingSocial';
const config={channel:'facebook',profileId:'123456',profileUrl:'https://www.facebook.com/bkt',apiVersion:'v27.0',token:'test_token_not_a_real_secret'};
describe('Facebook social connection',()=>{
 it('accepts a numeric page ID with Graph API version',()=>expect(socialConfig.safeParse(config).success).toBe(true));
 it('rejects wrong domain, nonnumeric ID and missing Graph API version',()=>{
  expect(socialConfig.safeParse({...config,profileUrl:'https://example.com/bkt'}).success).toBe(false);
  expect(socialConfig.safeParse({...config,profileId:'bkt'}).success).toBe(false);
  expect(socialConfig.safeParse({...config,apiVersion:''}).success).toBe(false);
 });
});
