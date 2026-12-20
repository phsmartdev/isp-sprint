import { describe,it,expect } from 'vitest';
import { generateKeyPairSync, verify, createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import PizZip from 'pizzip';
import { signPublication,publicationTarget,PUBLICATION_LEASE_MS } from '../src/services/marketingPublicationProtocol';
describe('Marketing publication protocol',()=>{
 it('separates the three audiences',()=>{
  expect(publicationTarget('material','externo')).toBe('brand-public');
  expect(publicationTarget('material','colaborador')).toBe('brand-staff');
  expect(publicationTarget('bio','externo')).toBe('bio-public');
  expect(publicationTarget('bio','colaborador')).toBeNull();
  expect(publicationTarget('editorial','interno')).toBeNull();
 });
 it('signs bytes, sequence, generation, destination, command and lease',()=>{
  const keys=generateKeyPairSync('ed25519'),dir=mkdtempSync(join(tmpdir(),'bkt-sign-test-'));
  try{
   const keyFile=join(dir,'key');writeFileSync(keyFile,keys.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
   const input=new PizZip();input.file('index.html','safe');input.file('style.css','');
   const packet=signPublication({target:'bio-public',kind:'publish',sequence:1,generation:2,buffer:input.generate({type:'nodebuffer'}),keyFile});
   const zip=new PizZip(packet.buffer),raw=zip.file('release.json')!.asNodeBuffer(),sig=Buffer.from(zip.file('release.sig')!.asText(),'base64'),manifest=JSON.parse(raw.toString());
   expect(verify(null,raw,keys.publicKey,sig)).toBe(true);
   expect(verify(null,Buffer.from(raw.toString().replace('bio-public','brand-public')),keys.publicKey,sig)).toBe(false);
   expect(manifest).toMatchObject({format:3,kind:'publish',target:'bio-public',sequence:1,generation:2,files:{'index.html':createHash('sha256').update('safe').digest('hex')}});
   expect(manifest.expiresAt-manifest.issuedAt).toBe(PUBLICATION_LEASE_MS);
   for(const kind of ['withdraw','renew'] as const){
    const control=new PizZip(signPublication({target:'bio-public',kind,sequence:2,generation:3,keyFile}).buffer);
    expect(JSON.parse(control.file('release.json')!.asText())).toMatchObject({kind,files:{}});
    expect(control.file('index.html')).toBeNull();
   }
   expect(()=>signPublication({target:'bio-public',kind:'withdraw',sequence:0,generation:3,keyFile})).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
});
