import { describe,it,expect } from 'vitest';
import PizZip from 'pizzip';
import { approvedLink,buildRelease,entryInput,metricInput,nextState,validFile } from '../src/services/marketingStudio';
describe('Marketing Studio',()=>{
 it('does not permit redirect to arbitrary hosts or active URLs',()=>{
  expect(approvedLink('https://www.instagram.com/somosbkt/')).toBe(true);
  expect(approvedLink('https://www.youtube.com/redirect?q=https://evil.test')).toBe(false);
  for(const url of ['http://grupobkt.com.br','https://grupobkt.com.br.evil.test','javascript:alert(1)','https://user@grupobkt.com.br','https://revops.bktele.com.br/'])expect(approvedLink(url)).toBe(false);
 });
 it('requires confirmed leadership approval and publication in order',()=>{
  expect(nextState('rascunho','enviar',false,true,false)).toBe('revisao');
  expect(nextState('rascunho','liberar',true,true,true)).toBeNull();
  expect(nextState('revisao','aprovar',false,true,true)).toBeNull();
  expect(nextState('revisao','aprovar',true,false,false)).toBeNull();
  expect(nextState('revisao','aprovar',true,false,true)).toBe('aprovado');
  expect(nextState('aprovado','liberar',true,false,true)).toBe('liberado');
  expect(nextState('liberado','registrar',true,false,true)).toBe('publicado');
  expect(nextState('liberado','revogar',true,false,false)).toBe('revogado');
 });
 it('disallows private competitor metrics and invalid date ranges',()=>{
  const base={channel:'instagram',profile:'Teste',scope:'concorrente',startOn:'2026-12-01',endOn:'2026-12-07',source:'https://www.instagram.com/teste/',metric:'seguidores',value:0};
  expect(metricInput.safeParse(base).success).toBe(true);
  expect(metricInput.safeParse({...base,metric:'alcance'}).success).toBe(false);
  expect(metricInput.safeParse({...base,endOn:'2026-11-01'}).success).toBe(false);
  expect(metricInput.safeParse({...base,source:'err'}).success).toBe(false);
 });
 it('rejects spoofed files',()=>{
  expect(validFile({name:'test.pdf',mime:'application/pdf',data:Buffer.from('<html>').toString('base64')})).toBe(false);
  expect(validFile({name:'../file.pdf',mime:'application/pdf',data:Buffer.from('%PDF-1.7').toString('base64')})).toBe(false);
  expect(entryInput.safeParse({kind:'bio',audience:'colaborador',title:'Link',link:'https://grupobkt.com.br'}).success).toBe(false);
 });
 it('creates static Bio redirects only for approved live links',()=>{
  const item={kind:'bio',audience:'externo',state:'liberado',title:'Instagram',description:'',channel:'instagram',link:'https://www.instagram.com/somosbkt/',position:0,revision:1,fileName:null,fileMime:null,fileData:null};
  const zip=new PizZip(buildRelease([item],'externo','bio'));
  const name=Object.keys(zip.files).find(x=>/^go\/[a-f0-9]{16}\.html$/.test(x));
  expect(name).toBeDefined();expect(zip.file(name!)!.asText()).toContain(item.link);
  expect(zip.file('index.html')!.asText()).toContain(name);
 });
 it('exports only released records from the exact audience and escapes content',()=>{
  const base={kind:'material',audience:'externo',state:'liberado',title:'<script>unsafe</script>',description:'Aprovado',channel:'institucional',link:'https://grupobkt.com.br',position:0,revision:1,fileName:null,fileMime:null,fileData:null};
  const zip=new PizZip(buildRelease([base,{...base,audience:'colaborador',title:'SIGILO'},{...base,state:'rascunho',title:'RASCUNHO'},{...base,state:'revogado',title:'REVOGADO'}],'externo','material'));
  const html=zip.file('index.html')!.asText();expect(html).toContain('&lt;script&gt;');expect(html).not.toContain('<script>');for(const s of ['SIGILO','RASCUNHO','REVOGADO','/api/v1','revops.bktele.com.br'])expect(html).not.toContain(s);
 });
});
