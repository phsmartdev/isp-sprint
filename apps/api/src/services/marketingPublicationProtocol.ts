import { createHash, createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import PizZip from 'pizzip';
export const PUBLICATION_LEASE_MS=300_000;
export const publicationTargets=['brand-public','brand-staff','bio-public'] as const;
export type PublicationTarget=typeof publicationTargets[number];
export type PublicationKind='publish'|'withdraw'|'renew';
export const targetParts=(target:PublicationTarget)=>target==='bio-public'?{audience:'externo' as const,surface:'bio' as const}:target==='brand-staff'?{audience:'colaborador' as const,surface:'material' as const}:{audience:'externo' as const,surface:'material' as const};
export function publicationTarget(kind:string,audience:string):PublicationTarget|null{
 if(kind==='bio'&&audience==='externo')return 'bio-public';
 if(kind==='material'&&audience==='externo')return 'brand-public';
 if(kind==='material'&&audience==='colaborador')return 'brand-staff';
 return null;
}
/** v3 signed command: target, sequence, generation, lease and exact bytes cannot be changed. */
export function signPublication(input:{target:PublicationTarget;kind:PublicationKind;sequence:number;generation:number;buffer?:Buffer;keyFile:string;now?:number}){
 const {target,kind,sequence,generation,buffer,keyFile}=input;
 if(!Number.isSafeInteger(sequence)||sequence<1||!Number.isSafeInteger(generation)||generation<0||((kind==='publish')!==!!buffer))throw new Error('Invalid publication command');
 const key=createPrivateKey(readFileSync(keyFile));if(key.asymmetricKeyType!=='ed25519')throw new Error('Invalid signing key');
 const zip=buffer?new PizZip(buffer):new PizZip();
 zip.remove('release.json');zip.remove('release.sig');
 const files:Record<string,string>={};
 for(const n of Object.keys(zip.files).sort()){const f=zip.file(n);if(f&&!f.dir)files[n]=createHash('sha256').update(f.asNodeBuffer()).digest('hex');}
 const issuedAt=input.now??Date.now(),expiresAt=issuedAt+PUBLICATION_LEASE_MS;
 const manifest=JSON.stringify({format:3,target,...targetParts(target),kind,sequence,generation,issuedAt,expiresAt,files});
 zip.file('release.json',manifest);zip.file('release.sig',sign(null,Buffer.from(manifest),key).toString('base64'));
 return {buffer:zip.generate({type:'nodebuffer',compression:'DEFLATE'}),expiresAt:new Date(expiresAt)};
}
