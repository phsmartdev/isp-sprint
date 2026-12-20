import PizZip from 'pizzip';
import { DESIGN_KIT_FILES } from './designKit.generated';
export const DESIGN_KIT_VERSION='2.0.0';
export const DESIGN_KIT_CONTEXTS=['sistema:guia_design','sistema:manual:design'];
export function isDesignKit(meta:Record<string,unknown>|null|undefined){
  return Array.isArray(meta?.contexts) && meta.contexts.some(c=>DESIGN_KIT_CONTEXTS.includes(String(c)));
}
export function designKitInstructions(){
  return ['AGENTS.md','DESIGN_SYSTEM.md','patterns/SCREEN_PATTERNS.md','tokens.json'].map(name=>DESIGN_KIT_FILES[name as keyof typeof DESIGN_KIT_FILES]).join('\n\n---\n\n');
}
let cached:Buffer|undefined;
export function designKitZip(){
  if(!cached){const zip=new PizZip();for(const [name,content] of Object.entries(DESIGN_KIT_FILES))zip.file(name,content);cached=zip.generate({type:'nodebuffer',compression:'DEFLATE'});}
  return cached;
}
export function designKitVitrine(){return DESIGN_KIT_FILES['vitrine.html'];}
