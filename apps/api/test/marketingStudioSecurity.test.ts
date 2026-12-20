import { describe,it,expect } from 'vitest';
import { generateKeyPairSync, verify, createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import PizZip from 'pizzip';
import { signStudioRelease } from '../src/services/marketingStudioSecurity';
describe('Marketing publication boundary',()=>{
 it('fails closed without signing configuration',()=>{
  const old=process.env.MARKETING_PUBLICATION_KEY_FILE;
  delete process.env.MARKETING_PUBLICATION_KEY_FILE;
  try{expect(()=>signStudioRelease(Buffer.alloc(0),'externo','bio')).toThrow();}
  finally{if(old!==undefined)process.env.MARKETING_PUBLICATION_KEY_FILE=old;}
 });
 it('signs exact bytes, destination and expiration; rejects changed manifest',()=>{
  const keys=generateKeyPairSync('ed25519'),dir=mkdtempSync(join(tmpdir(),'bkt-sign-test-')),old=process.env.MARKETING_PUBLICATION_KEY_FILE;
  try{
   const file=join(dir,'key');writeFileSync(file,keys.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});process.env.MARKETING_PUBLICATION_KEY_FILE=file;
   const input=new PizZip();input.file('index.html','safe');
   const zip=new PizZip(signStudioRelease(input.generate({type:'nodebuffer'}),'externo','bio'));
   const raw=zip.file('release.json')!.asNodeBuffer(),sig=Buffer.from(zip.file('release.sig')!.asText(),'base64'),manifest=JSON.parse(raw.toString());
   expect(verify(null,raw,keys.publicKey,sig)).toBe(true);
   expect(verify(null,Buffer.from(raw.toString().replace('externo','colaborador')),keys.publicKey,sig)).toBe(false);
   expect(manifest.files['index.html']).toBe(createHash('sha256').update('safe').digest('hex'));
   expect(manifest.expiresAt-manifest.issuedAt).toBe(86400000);
  }finally{if(old===undefined)delete process.env.MARKETING_PUBLICATION_KEY_FILE;else process.env.MARKETING_PUBLICATION_KEY_FILE=old;rmSync(dir,{recursive:true,force:true});}
 });
});
