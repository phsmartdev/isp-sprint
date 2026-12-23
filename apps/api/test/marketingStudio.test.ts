import { describe,it,expect } from 'vitest';
import PizZip from 'pizzip';
import { approvedLink,buildRelease,entryInput,metricInput,nextState,validFile,approvalStageFor,initialApprovalStage,trafficInput } from '../src/services/marketingStudio';
describe('Marketing Studio',()=>{
 it('does not permit redirect to arbitrary hosts or active URLs',()=>{
  expect(approvedLink('https://www.instagram.com/somosbkt/')).toBe(true);
  const join='https://revops.bktele.com.br/api/v1/public/news/inscrever/'+'a'.repeat(32);expect(approvedLink(join)).toBe(true);for(const url of [join+'/x',join+'?u=https://evil.test',join.replace('bktele.com.br','bktele.com.br.evil.test'),join.replace('inscrever','sair')])expect(approvedLink(url)).toBe(false);
  expect(approvedLink('https://www.youtube.com/redirect?q=https://evil.test')).toBe(false);
  for(const url of ['http://grupobkt.com.br','https://grupobkt.com.br.evil.test','javascript:alert(1)','https://user@grupobkt.com.br','https://revops.bktele.com.br/'])expect(approvedLink(url)).toBe(false);
 });
 it('requires confirmed leadership approval and publication in order',()=>{
  expect(nextState('rascunho','enviar',false,true,false)).toBe('revisao');
  expect(nextState('rascunho','liberar',true,true,true)).toBeNull();
  expect(nextState('revisao','aprovar',false,true,true)).toBeNull();
  expect(nextState('revisao','aprovar',true,false,false)).toBeNull();
  expect(nextState('revisao','aprovar',true,false,true)).toBeNull();
  expect(approvalStageFor('operacao',['operacao'],false,true)).toBe('supervisor');
  expect(approvalStageFor('supervisor',['operacao'],false,true)).toBeNull();
  expect(approvalStageFor('supervisor',['supervisor'],true,true)).toBeNull();
  expect(approvalStageFor('supervisor',['supervisor'],false,true)).toBe('gestor');
  expect(approvalStageFor('gestor',['supervisor'],false,true)).toBeNull();
  expect(approvalStageFor('gestor',['gerencia'],false,true)).toBe('concluida');
  expect(approvalStageFor('operacao',['gerencia'],false,true,false)).toBe('gestor');
  expect(approvalStageFor('operacao',['operacao'],false,true,false)).toBe('gestor');
  expect(initialApprovalStage('manager',null,'manager')).toBe('gestor');
  expect(initialApprovalStage('operator',null,'manager')).toBe('operacao');
  expect(initialApprovalStage('manager','supervisor','manager')).toBe('operacao');
  expect(initialApprovalStage('operator',null,'manager','operator')).toBe('gestor');expect(initialApprovalStage('operator','supervisor','manager','operator')).toBe('supervisor');expect(initialApprovalStage('operator',null,'manager','manager')).toBe('operacao');
  expect(approvalStageFor('gestor',['administrador'],false,true)).toBe('concluida');
  expect(approvalStageFor('gestor',['operacao'],false,true)).toBeNull();
  expect(approvalStageFor('gestor',['gerencia'],false,false)).toBeNull();
  expect(nextState('aprovado','liberar',true,false,true)).toBe('liberado');
  expect(nextState('liberado','registrar',true,false,true)).toBe('publicado');
  expect(nextState('liberado','revogar',true,false,false)).toBe('revogado');
 });
 it('disallows private competitor metrics and invalid date ranges',()=>{
  const base={channel:'instagram',profile:'Teste',scope:'concorrente',startOn:'2026-12-01',endOn:'2026-12-01',source:'https://www.instagram.com/teste/',metric:'seguidores',value:0};
  expect(metricInput.safeParse(base).success).toBe(true);
  expect(metricInput.safeParse({...base,endOn:'2026-12-07'}).success).toBe(false);
  expect(metricInput.safeParse({...base,basis:'periodo'}).success).toBe(false);
  expect(metricInput.safeParse({...base,metric:'visualizacoes',basis:'acumulado'}).success).toBe(true);
  expect(metricInput.safeParse({...base,metric:'visualizacoes',basis:'periodo',endOn:'2026-12-07'}).success).toBe(true);
  expect(metricInput.safeParse({...base,metric:'alcance'}).success).toBe(false);
  expect(metricInput.safeParse({...base,endOn:'2026-11-01'}).success).toBe(false);
  expect(metricInput.safeParse({...base,source:'err'}).success).toBe(false);
 });
 it('validates paid traffic planning and real daily spend',()=>{
  const base={kind:'trafego',audience:'interno',title:'Campanha ABM',traffic:{platform:'meta_ads',objective:'abm',plannedCents:100000,startOn:'2026-12-01',endOn:'2026-12-10',utmCampaign:'abm'}};
  expect(entryInput.safeParse(base).success).toBe(true);
  expect(entryInput.safeParse({...base,traffic:{...base.traffic,endOn:'2026-11-01'}}).success).toBe(false);
  expect(trafficInput.safeParse({day:'2026-12-01',spendCents:-1,impressions:100,clicks:10,results:null,source:'Meta Ads'}).success).toBe(false);
 });
 it('validates CMO classification by record type without classifying older records',()=>{
  const base={kind:'editorial',audience:'interno',title:'Pauta de infraestrutura'};
  const classification={kind:'editorial',pillar:'autoridade',objective:'demanda',format:'carrossel'};
  expect(entryInput.parse({...base,classification}).classification).toEqual(classification);
  expect(entryInput.parse(base).classification).toBeUndefined();
  expect(entryInput.safeParse({...base,classification:{...classification,pillar:'invalid'}}).success).toBe(false);
  expect(entryInput.safeParse({...base,classification:{kind:'material',category:'case'}}).success).toBe(false);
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
 it('accepts Bio highlight images only and releases approved assets without replacing the destination',()=>{
  const base={kind:'bio',audience:'externo',title:'Destaque',link:'https://www.grupobkt.com.br/',bioDetails:{block:'destaque',buttonLabel:'Conheça a BKT'}};
  const file={name:'cidade.jpg',mime:'image/jpeg',data:Buffer.from([255,216,255,224,0,0]).toString('base64')};
  expect(entryInput.safeParse({...base,file}).success).toBe(true);
  expect(entryInput.safeParse({...base,file:{...file,name:'x.pdf',mime:'application/pdf',data:Buffer.from('%PDF-1.7').toString('base64')}}).success).toBe(false);
  expect(entryInput.safeParse({...base,file,bioDetails:{block:'links',buttonLabel:'Acessar'}}).success).toBe(false);
  expect(entryInput.safeParse({...base,file:{...file,data:Buffer.from('<svg>').toString('base64')}}).success).toBe(false);
  const row={...base,state:'liberado',description:'Destaque',channel:'institucional',position:0,revision:1,fileName:file.name,fileMime:file.mime,fileData:file.data};
  const zip=new PizZip(buildRelease([row,{...row,state:'rascunho',title:'Privado'},{...row,audience:'colaborador',title:'Sigilo'}],'externo','bio'));
  const html=zip.file('index.html')!.asText();expect(html).toContain('assets/1.jpg');expect(html).toContain('Conheça a BKT');expect(html).not.toContain('Privado');expect(html).not.toContain('Sigilo');expect(zip.file('assets/2.jpg')).toBeNull();
  const dest=Object.keys(zip.files).find(x=>x.startsWith('go/')&&x.endsWith('.html'))!;
  expect(zip.file(dest)!.asText()).toContain(base.link);
 });
 it('exports only released records from the exact audience and escapes content',()=>{
  const base={kind:'material',audience:'externo',state:'liberado',title:'<script>unsafe</script>',description:'Aprovado',channel:'institucional',link:'https://grupobkt.com.br',position:0,revision:1,fileName:null,fileMime:null,fileData:null};
  const zip=new PizZip(buildRelease([base,{...base,audience:'colaborador',title:'SIGILO'},{...base,state:'rascunho',title:'RASCUNHO'},{...base,state:'revogado',title:'REVOGADO'}],'externo','material'));
  const html=zip.file('index.html')!.asText();expect(html).toContain('&lt;script&gt;');expect(html).not.toContain('<script>');for(const s of ['SIGILO','RASCUNHO','REVOGADO','/api/v1','revops.bktele.com.br'])expect(html).not.toContain(s);
 });
});
