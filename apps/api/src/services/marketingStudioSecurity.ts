import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  await exec('clamscan',['--no-summary','--infected','--max-filesize=2M','--max-scansize=16M','--alert-exceeds-max=yes',path],{timeout:30000,maxBuffer:4096});
 }catch{throw unprocessable('Arquivo rejeitado ou serviço de verificação indisponível.');}
 finally{scanning--;if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});}
}
