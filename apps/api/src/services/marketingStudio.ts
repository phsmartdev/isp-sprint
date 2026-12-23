import { MARKETING_PILLARS, MARKETING_OBJECTIVES, MARKETING_FORMATS, MARKETING_MATERIALS } from '@isp/domain';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import PizZip from 'pizzip';
import { renderBioPage,renderBrandPortal,portalFiles,type BioItem,type PortalItem } from './marketingPortalPage';
export const channels=['wordpress','ga4','search_console','instagram','facebook','linkedin','youtube','tiktok','spotify','newsletter','institucional'] as const;
export const metricNames=['seguidores','inscritos','visualizacoes','publicacoes','curtidas','comentarios','cliques','impressoes','sessoes','usuarios','alcance','ouvintes','episodios','compartilhamentos','salvamentos','mencoes','envios','aberturas'] as const;
const publicMetrics=new Set(['seguidores','inscritos','visualizacoes','publicacoes','curtidas','comentarios','episodios']);
const allowLinkHosts=['bktele.com.br','www.bktele.com.br','facebook.com','www.facebook.com','wa.me','grupobkt.com.br','www.grupobkt.com.br','instagram.com','www.instagram.com','linkedin.com','www.linkedin.com','youtube.com','www.youtube.com','youtu.be','tiktok.com','www.tiktok.com','open.spotify.com','spotify.com','www.spotify.com'];
/** Única página do RevOps aceita na Bio: a inscrição pública na newsletter. */
const NEWS_JOIN=/^https:\/\/[a-z0-9-]+\.bktele\.com\.br\/api\/v1\/public\/news\/inscrever\/[A-Za-z0-9_-]{32}$/;
export function approvedLink(value:string){
 if(NEWS_JOIN.test(value))return true;
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&allowLinkHosts.includes(u.hostname)&&(u.hostname!=='wa.me'||/^\/\d{10,15}$/.test(u.pathname))&&!/(?:^|\/)(?:redirect|url|l\.php|login|oauth|auth)(?:\/|$)/i.test(u.pathname)&&[...u.searchParams.keys()].every(k=>(k==='text'&&u.hostname==='wa.me')||['v','si','t','utm_source','utm_medium','utm_campaign','utm_content','utm_term'].includes(k))&&!/[\\\r\n]/.test(value);}catch{return false;}
}
const link=z.string().max(1500).refine(approvedLink,'Use um link HTTPS em um domínio autorizado.');
const classification=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('editorial'),pillar:z.enum(Object.keys(MARKETING_PILLARS) as [keyof typeof MARKETING_PILLARS,...(keyof typeof MARKETING_PILLARS)[]]),objective:z.enum(Object.keys(MARKETING_OBJECTIVES) as [keyof typeof MARKETING_OBJECTIVES,...(keyof typeof MARKETING_OBJECTIVES)[]]),format:z.enum(Object.keys(MARKETING_FORMATS) as [keyof typeof MARKETING_FORMATS,...(keyof typeof MARKETING_FORMATS)[]])}).strict(),
 z.object({kind:z.literal('material'),category:z.enum(Object.keys(MARKETING_MATERIALS) as [keyof typeof MARKETING_MATERIALS,...(keyof typeof MARKETING_MATERIALS)[]])}).strict()
]);
const entryShape=z.object({
 classification:classification.nullable().optional(),
 bioDetails:z.object({block:z.enum(['apresentacao','destaque','links','ultimas_publicacoes','videos','podcast','redes_sociais','newsletter']),buttonLabel:z.string().trim().min(1).max(60)}).strict().nullable().default(null),
 kind:z.enum(['editorial','material','bio','trafego']),audience:z.enum(['interno','colaborador','externo']),
 title:z.string().trim().min(2).max(160),description:z.string().trim().max(3000).default(''),
 channel:z.enum(channels).default('institucional'),link:link.nullable().default(null),
 scheduledOn:z.string().date().nullable().default(null),taskId:z.string().uuid().nullable().default(null),
 position:z.number().int().min(0).max(9999).default(0),ownerId:z.string().uuid().nullable().default(null),supervisorId:z.string().uuid().nullable().default(null),managerId:z.string().uuid().nullable().default(null),
 traffic:z.object({platform:z.enum(['meta_ads','google_ads','linkedin_ads','tiktok_ads','outro']),objective:z.enum(['reconhecimento','trafego_site','engajamento','abm','outro']),plannedCents:z.number().int().min(0).max(1000000000),startOn:z.string().date(),endOn:z.string().date(),utmCampaign:z.string().trim().max(120).default(''),budgetLineId:z.string().uuid().nullable().default(null)}).nullable().default(null),
 campaignId:z.string().uuid().nullable().default(null),abmAccountId:z.string().uuid().nullable().default(null),displayFrom:z.string().datetime({offset:true}).nullable().default(null),displayUntil:z.string().datetime({offset:true}).nullable().default(null),
 file:z.object({name:z.string().max(100),mime:z.enum(['image/png','image/jpeg','image/webp','application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.presentationml.presentation']),data:z.string().max(9_800_000)}).nullable().default(null)
});
/** keepFile: a edição preserva o arquivo já verificado da revisão anterior. */
function checkEntry(v:z.infer<typeof entryShape>,ctx:z.RefinementCtx,keepFile=false){
 if(v.displayFrom&&v.displayUntil&&v.displayFrom>=v.displayUntil)ctx.addIssue({code:'custom',message:'O fim da exibição precisa ser depois do início.',path:['displayUntil']});
 if((v.displayFrom||v.displayUntil)&&v.kind!=='bio')ctx.addIssue({code:'custom',message:'Agendamento exclusivo da Bio.',path:['displayFrom']});
 if(v.classification&&v.classification.kind!==v.kind)ctx.addIssue({code:'custom',message:'Classificação incompatível com o tipo de registro.',path:['classification']});
 if(v.kind==='bio'&&(v.audience!=='externo'||!v.link))ctx.addIssue({code:'custom',message:'Link na Bio exige destino externo autorizado.',path:['link']});
 if(v.kind==='material'&&(v.audience==='interno'||(!v.file&&!v.link&&!keepFile)))ctx.addIssue({code:'custom',message:'Material precisa de audiência e arquivo ou link oficial.',path:['audience']});
 if(v.kind==='trafego'&&(!v.traffic||v.traffic.startOn>v.traffic.endOn||v.audience!=='interno'))ctx.addIssue({code:'custom',message:'Informe plataforma, objetivo, período e orçamento da campanha interna.',path:['traffic']});
 if(v.kind!=='trafego'&&v.traffic)ctx.addIssue({code:'custom',message:'Configuração de mídia exclusiva de tráfego pago.',path:['traffic']});
 if(v.kind==='editorial'&&v.audience!=='interno')ctx.addIssue({code:'custom',message:'A pauta editorial é interna.',path:['audience']});
 if(v.bioDetails&&v.kind!=='bio')ctx.addIssue({code:'custom',message:'Bloco exclusivo da Bio.',path:['bioDetails']});
 if(v.file&&v.kind!=='material'&&!(v.kind==='bio'&&['apresentacao','destaque'].includes(v.bioDetails?.block??'')&&v.file.mime.startsWith('image/')))ctx.addIssue({code:'custom',message:'Apenas materiais e imagens dos blocos de apresentação/destaque da Bio aceitam arquivos.',path:['file']});
 if(v.file&&!validFile(v.file,v.kind==='material'))ctx.addIssue({code:'custom',message:v.kind==='material'?'Arquivo não corresponde ao tipo permitido ou excede 7 MB.':'Arquivo não corresponde ao tipo permitido ou excede 2 MB.',path:['file']});
}
export const entryInput=entryShape.superRefine((v,ctx)=>checkEntry(v,ctx));
export const entryUpdate=z.object({revision:z.number().int().min(1),keepFile:z.boolean().default(false),content:entryShape}).superRefine((v,ctx)=>checkEntry(v.content,ctx,v.keepFile));
export const mediaInput=z.object({name:z.string().max(100),mime:z.enum(['image/png','image/jpeg','image/webp']),data:z.string().max(2_800_000)});
type FileInput={name:string;mime:string;data:string};
const OFFICE:Record<string,[RegExp,string]>={'application/vnd.openxmlformats-officedocument.wordprocessingml.document':[/\.docx$/i,'word/document.xml'],'application/vnd.openxmlformats-officedocument.presentationml.presentation':[/\.pptx$/i,'ppt/presentation.xml']};
/** Word e PowerPoint de verdade e sem macro (o papel timbrado precisa chegar editável). */
function validOffice(f:FileInput,b:Buffer){
 const rule=OFFICE[f.mime];if(!rule||b.length<8||!rule[0].test(f.name)||b.readUInt32BE(0)!==0x504b0304)return false;
 try{const names=Object.keys(new PizZip(b).files);return names.includes(rule[1])&&names.includes('[Content_Types].xml')&&!names.some(n=>/vbaProject|\.\.\//i.test(n));}catch{return false;}
}
export function validFile(f:FileInput,material=false) {
 if(!/^[A-Za-z0-9_. -]{1,100}$/.test(f.name)||f.name.startsWith('.')||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(f.data))return false;
 const b=Buffer.from(f.data,'base64');if(!b.length||!b.length||b.length>(material?7:2)*1024*1024)return false;
 if(material&&f.mime in OFFICE)return validOffice(f,b);
 return (f.mime==='image/png'&&/\.png$/i.test(f.name)&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))||
 (f.mime==='image/jpeg'&&/\.jpe?g$/i.test(f.name)&&b[0]===255&&b[1]===216&&b[2]===255)||
 (f.mime==='image/webp'&&/\.webp$/i.test(f.name)&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')||
 (f.mime==='application/pdf'&&/\.pdf$/i.test(f.name)&&b.toString('ascii',0,5)==='%PDF-');
}
export const metricBasis=['estoque','acumulado','periodo'] as const;
export const metricInput=z.object({
 basis:z.enum(metricBasis).optional(),
 channel:z.enum(channels),profile:z.string().trim().min(1).max(100),scope:z.enum(['proprio','concorrente']),
 startOn:z.string().date(),endOn:z.string().date(),metric:z.enum(metricNames),value:z.number().int().min(0).max(2147483647),
 source:z.string().url().max(1000).refine(x=>{try{const u=new URL(x);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash;}catch{return false;}})
}).superRefine((v,ctx)=>{
 const basis=v.basis??(['seguidores','inscritos'].includes(v.metric)?'estoque':'periodo');
 if(basis!=='periodo'&&v.startOn!==v.endOn)ctx.addIssue({code:'custom',path:['endOn'],message:'Indicadores de estoque e acumulados são fotografias de uma data.'});
 if(['seguidores','inscritos'].includes(v.metric)&&basis!=='estoque')ctx.addIssue({code:'custom',path:['basis'],message:'Seguidores e inscritos são indicadores de estoque.'});
 if(v.startOn>v.endOn)ctx.addIssue({code:'custom',path:['endOn'],message:'Período inválido.'});
 if(v.scope==='concorrente'&&!publicMetrics.has(v.metric))ctx.addIssue({code:'custom',path:['metric'],message:'Somente indicadores públicos verificáveis de concorrentes.'});

}).transform(v=>({...v,basis:v.basis??(['seguidores','inscritos'].includes(v.metric)?'estoque' as const:'periodo' as const)}));
export const transitions:Record<string,Record<string,string>>={
 rascunho:{enviar:'revisao'},ajustes:{},revisao:{devolver:'ajustes'},aprovado:{liberar:'liberado',devolver:'ajustes'},liberado:{registrar:'publicado',revogar:'revogado'},publicado:{revogar:'revogado'},revogado:{reabrir:'rascunho'}
};
export function nextState(state:string,action:string,isLeader:boolean,sameOwner:boolean,confirmed:boolean){
 if(action!=='enviar'&&!isLeader)return null;
 if(action==='enviar'&&!sameOwner&&!isLeader)return null;
 if((action==='aprovar'||action==='liberar'||action==='registrar')&&!confirmed)return null;
 return transitions[state]?.[action]??null;
}
export const escapeHtml=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
type Image={name:string;mime:string;data:string};
type ReleaseEntry={classification?:unknown;bioDetails?:{block:string;buttonLabel:string}|null;kind:string;audience:string;state:string;title:string;description:string;channel:string;link:string|null;position:number;revision:number;fileName:string|null;fileMime:string|null;fileData:string|null;hidden?:boolean;displayFrom?:Date|null;displayUntil?:Date|null;cover?:Image|null};
/** Publicações já no ar (com link) e perfis oficiais que a Bio mostra. */
export type BioExtras={posts?:{title:string;link:string;image:Image|null}[];profiles?:{channel:string;link:string}[]};
export const visibleAt=(r:{hidden?:boolean;displayFrom?:Date|null;displayUntil?:Date|null},now:Date)=>!r.hidden&&(!r.displayFrom||r.displayFrom<=now)&&(!r.displayUntil||r.displayUntil>now);
export function buildRelease(rows:ReleaseEntry[],audience:'externo'|'colaborador',surface:'material'|'bio',extras:BioExtras={},now=new Date()){
 if(surface==='bio'&&audience!=='externo')throw new Error('Audiência inválida.');
 const zip=new PizZip();let index=0;
 const asset=(f:Image)=>{const path='assets/'+(++index)+'.'+f.name.split('.').pop()!.toLowerCase();zip.file(path,Buffer.from(f.data,'base64'));return path;};
 const imageOf=(f:Image|null|undefined)=>f&&f.mime.startsWith('image/')&&validFile(f)?asset(f):null;
 const redirect=(dest:string)=>{const path='go/'+createHash('sha256').update(dest).digest('hex').slice(0,16)+'.html';
  if(!zip.file(path))zip.file(path,'<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url='+escapeHtml(dest)+'"><title>Continuar para o canal oficial</title></head><body><a href="'+escapeHtml(dest)+'" rel="noreferrer">Continuar</a></body></html>');return path;};
 const selected=rows.filter(r=>r.state==='liberado'&&r.audience===audience&&r.kind===surface&&visibleAt(r,now)).sort((a,b)=>a.position-b.position||a.title.localeCompare(b.title));
 let body:{title:string;html:string};
 if(surface==='bio'){
  const items:BioItem[]=[];
  for(const r of selected){
   if(!r.link||!approvedLink(r.link))continue;
   const block=r.bioDetails?.block??'links',hero=['apresentacao','destaque'].includes(block);
   const file=r.fileName&&r.fileMime&&r.fileData?{name:r.fileName,mime:r.fileMime,data:r.fileData}:null;
   items.push({block,title:r.title,description:r.description,button:r.bioDetails?.buttonLabel??'Acessar',href:redirect(r.link),image:hero?imageOf(file):null});
  }
  const has=(b:string)=>items.some(i=>i.block===b);
  const posts=has('ultimas_publicacoes')?(extras.posts??[]).filter(p=>approvedLink(p.link)).slice(0,3).map(p=>({title:p.title,href:redirect(p.link),image:imageOf(p.image)})):[];
  const profiles=has('redes_sociais')?(extras.profiles??[]).filter(p=>approvedLink(p.link)).map(p=>({channel:p.channel,href:redirect(p.link)})):[];
  body=renderBioPage(items,posts,profiles);
 }else{
  const items:PortalItem[]=[];const kit:string[]=[];
  for(const r of selected){
   const file=r.fileName&&r.fileMime&&r.fileData?{name:r.fileName,mime:r.fileMime,data:r.fileData}:null;
   let href=r.link&&approvedLink(r.link)?r.link:null,type:string|null=null,bytes:number|null=null,image:string|null=null;
   if(file&&validFile(file,true)){href=asset(file);kit.push(href);type=(href.split('.').pop()??'').toUpperCase().replace('JPEG','JPG');bytes=Buffer.byteLength(file.data,'base64');if(file.mime.startsWith('image/'))image=href;}
   if(!href)continue;
   image=imageOf(r.cover)??image;
   const category=(r.classification as {kind?:string;category?:string}|null|undefined);
   items.push({title:r.title,description:r.description,category:category?.kind==='material'?category.category??'outros':'outros',revision:r.revision,href,type,bytes,image});
  }
  if(audience==='externo'&&kit.length){const pack=new PizZip();for(const n of kit)pack.file(n,zip.file(n)!.asUint8Array());zip.file('kit-bkt.zip',pack.generate({type:'nodebuffer'}));}
  body=renderBrandPortal(items,audience,audience==='externo'&&kit.length>0);
 }
 for(const [name,data] of Object.entries(portalFiles(surface)))zip.file(name,data);
 zip.file('release.json',JSON.stringify({format:1,audience,surface}));
 zip.file('index.html','<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'self\'; img-src \'self\'; font-src \'self\'; base-uri \'none\'; form-action \'none\'"><meta name="referrer" content="no-referrer"><title>'+escapeHtml(body.title)+'</title><link rel="stylesheet" href="style.css"></head><body class="'+surface+'">'+body.html+'</body></html>');
 return zip.generate({type:'nodebuffer',compression:'DEFLATE'});
}
/** A mesma página publicada, num arquivo só, para conferir dentro do RevOps. Links ficam inertes. */
export function previewRelease(buffer:Buffer){
 const zip=new PizZip(buffer),mimes:Record<string,string>={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',woff2:'font/woff2'};
 const inline=(path:string)=>{const f=zip.file(path),mime=mimes[path.split('.').pop()??''];return f&&mime?'data:'+mime+';base64,'+f.asNodeBuffer().toString('base64'):'';};
 const css=zip.file('style.css')!.asText().replace(/url\(([^)]+)\)/g,(_,p:string)=>'url('+inline(p)+')');
 return zip.file('index.html')!.asText()
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/,'<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:">')
  .replace('<link rel="stylesheet" href="style.css">',()=>'<style>'+css+'</style>')
  .replace(/src="(assets\/[^"]+)"/g,(_,p:string)=>'src="'+inline(p)+'"')
  .replace(/<a\b[^>]*>/g,tag=>tag.replace(/ (?:href="(?!#)[^"]*"|target="_blank"|download)(?=[ >])/g,''));
}

/** Review routing follows the assigned people; a manager can handle their own content. */
export type ApprovalStage='operacao'|'supervisor'|'gestor'|'concluida';
export const isMarketingManager=(profiles:readonly string[])=>profiles.some(p=>['gerencia','gestor','administrador','diretoria'].includes(p));
export const isMarketingSupervisor=(profiles:readonly string[])=>profiles.includes('supervisor')||isMarketingManager(profiles);
/** Quem produz e envia já conferiu a própria peça: ela vai direto para quem aprova. A etapa de operação só existe quando outra pessoa envia no lugar do responsável. */
export function initialApprovalStage(ownerId:string,supervisorId:string|null,managerId:string|null,senderId?:string):ApprovalStage {
 if(senderId===ownerId)return supervisorId?'supervisor':'gestor';
 return !supervisorId&&ownerId===managerId?'gestor':'operacao';
}
export function approvalStageFor(stage:string,profiles:readonly string[],alreadyApproved:boolean,confirmed:boolean,hasSupervisor=true):ApprovalStage|null {
 if(alreadyApproved||!confirmed)return null;
 if(stage==='operacao'&&profiles.length>0)return hasSupervisor?'supervisor':'gestor';
 if(stage==='supervisor'&&isMarketingSupervisor(profiles))return 'gestor';
 if(stage==='gestor'&&isMarketingManager(profiles))return 'concluida';
 return null;
}
export const trafficInput=z.object({day:z.string().date(),spendCents:z.number().int().min(0).max(1000000000),impressions:z.number().int().min(0).max(2147483647),clicks:z.number().int().min(0).max(2147483647),results:z.number().int().min(0).max(2147483647).nullable(),source:z.string().trim().min(2).max(200),expenseId:z.string().uuid().nullable().default(null),correctionNote:z.string().trim().max(500).default('')});
