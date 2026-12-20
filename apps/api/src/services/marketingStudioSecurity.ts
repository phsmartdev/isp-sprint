import { createHash, createPrivateKey, sign } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import PizZip from 'pizzip';
import { unprocessable } from '../http/errors';
const exec=promisify(execFile);
let scanning=0;
/** Fail closed: scanner missing, timeout, queue saturation and detected malware all reject the file. */
export async function scanStudioFile(data:string){
 if(scanning>=2)throw unprocessable('Verificação de arquivos ocupada. Tente novamente.');
 scanning++;
 let dir:string|undefined;
 try{
  dir=await mkdtemp(join(tmpdir(),'bkt-material-'));
  const path=join(dir,'upload');await writeFile(path,Buffer.from(data,'base64'),{mode:0o600});
  await exec('clamscan',['--no-summary','--infected','--max-filesize=2M','--max-scansize=16M',path],{timeout:30000,maxBuffer:4096});
 }catch{throw unprocessable('Arquivo rejeitado ou serviço de verificação indisponível.');}
 finally{scanning--;if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});}
}
/** Only the internal service can sign. The isolated static host receives only the public key. */
export function signStudioRelease(buffer:Buffer,audience:string,surface:string){
 const path=process.env.MARKETING_PUBLICATION_KEY_FILE;
 if(!path)throw unprocessable('Publicação desativada até configurar a chave de assinatura.');
 const key=createPrivateKey(readFileSync(path));if(key.asymmetricKeyType!=='ed25519')throw unprocessable('Chave de assinatura inválida.');
 const zip=new PizZip(buffer),files:Record<string,string>={};
 for(const n of Object.keys(zip.files).sort()){const f=zip.file(n);if(n!=='release.json'&&f&&!f.dir)files[n]=createHash('sha256').update(f.asNodeBuffer()).digest('hex');}
 const now=Date.now(),manifest=JSON.stringify({format:2,audience,surface,issuedAt:now,expiresAt:now+24*60*60*1000,files});
 zip.file('release.json',manifest);zip.file('release.sig',sign(null,Buffer.from(manifest),key).toString('base64'));
 return zip.generate({type:'nodebuffer',compression:'DEFLATE'});
}
