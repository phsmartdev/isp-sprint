import { MARKETING_PILLARS, MARKETING_OBJECTIVES, MARKETING_FORMATS, MARKETING_MATERIALS } from '@isp/domain';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import PizZip from 'pizzip';
import { BKT_BIO_LOGO_PNG } from './marketingBioBrand';
export const channels=['wordpress','ga4','search_console','instagram','facebook','linkedin','youtube','tiktok','spotify','newsletter','institucional'] as const;
export const metricNames=['seguidores','inscritos','visualizacoes','publicacoes','curtidas','comentarios','cliques','impressoes','sessoes','usuarios','alcance','ouvintes','episodios','compartilhamentos','salvamentos','mencoes'] as const;
const publicMetrics=new Set(['seguidores','inscritos','visualizacoes','publicacoes','curtidas','comentarios','episodios']);
const allowLinkHosts=['grupobkt.com.br','www.grupobkt.com.br','instagram.com','www.instagram.com','linkedin.com','www.linkedin.com','youtube.com','www.youtube.com','youtu.be','tiktok.com','www.tiktok.com','open.spotify.com','spotify.com','www.spotify.com'];
export function approvedLink(value:string){
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&allowLinkHosts.includes(u.hostname)&&!/(?:^|\/)(?:redirect|url|l\.php|login|oauth|auth)(?:\/|$)/i.test(u.pathname)&&[...u.searchParams.keys()].every(k=>['v','si','t','utm_source','utm_medium','utm_campaign','utm_content','utm_term'].includes(k))&&!/[\\\r\n]/.test(value);}catch{return false;}
}
const link=z.string().max(1500).refine(approvedLink,'Use um link HTTPS em um domínio autorizado.');
const classification=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('editorial'),pillar:z.enum(Object.keys(MARKETING_PILLARS) as [keyof typeof MARKETING_PILLARS,...(keyof typeof MARKETING_PILLARS)[]]),objective:z.enum(Object.keys(MARKETING_OBJECTIVES) as [keyof typeof MARKETING_OBJECTIVES,...(keyof typeof MARKETING_OBJECTIVES)[]]),format:z.enum(Object.keys(MARKETING_FORMATS) as [keyof typeof MARKETING_FORMATS,...(keyof typeof MARKETING_FORMATS)[]])}).strict(),
 z.object({kind:z.literal('material'),category:z.enum(Object.keys(MARKETING_MATERIALS) as [keyof typeof MARKETING_MATERIALS,...(keyof typeof MARKETING_MATERIALS)[]])}).strict()
]);
export const entryInput=z.object({
 classification:classification.nullable().optional(),
 bioDetails:z.object({block:z.enum(['apresentacao','destaque','links','ultimas_publicacoes','videos','podcast','redes_sociais','newsletter']),buttonLabel:z.string().trim().min(1).max(60)}).strict().nullable().default(null),
 kind:z.enum(['editorial','material','bio','trafego']),audience:z.enum(['interno','colaborador','externo']),
 title:z.string().trim().min(2).max(160),description:z.string().trim().max(3000).default(''),
 channel:z.enum(channels).default('institucional'),link:link.nullable().default(null),
 scheduledOn:z.string().date().nullable().default(null),taskId:z.string().uuid().nullable().default(null),
 position:z.number().int().min(0).max(9999).default(0),ownerId:z.string().uuid().nullable().default(null),supervisorId:z.string().uuid().nullable().default(null),managerId:z.string().uuid().nullable().default(null),
 traffic:z.object({platform:z.enum(['meta_ads','google_ads','linkedin_ads','tiktok_ads','outro']),objective:z.enum(['reconhecimento','trafego_site','engajamento','abm','outro']),plannedCents:z.number().int().min(0).max(1000000000),startOn:z.string().date(),endOn:z.string().date(),utmCampaign:z.string().trim().max(120).default(''),budgetLineId:z.string().uuid().nullable().default(null)}).nullable().default(null),
 file:z.object({name:z.string().max(100),mime:z.enum(['image/png','image/jpeg','image/webp','application/pdf']),data:z.string().max(2_800_000)}).nullable().default(null)
}).superRefine((v,ctx)=>{
 if(v.classification&&v.classification.kind!==v.kind)ctx.addIssue({code:'custom',message:'Classificação incompatível com o tipo de registro.',path:['classification']});
 if(v.kind==='bio'&&(v.audience!=='externo'||!v.link))ctx.addIssue({code:'custom',message:'Link na Bio exige destino externo autorizado.',path:['link']});
 if(v.kind==='material'&&(v.audience==='interno'||(!v.file&&!v.link)))ctx.addIssue({code:'custom',message:'Material precisa de audiência e arquivo ou link oficial.',path:['audience']});
 if(v.kind==='trafego'&&(!v.traffic||v.traffic.startOn>v.traffic.endOn||v.audience!=='interno'))ctx.addIssue({code:'custom',message:'Informe plataforma, objetivo, período e orçamento da campanha interna.',path:['traffic']});
 if(v.kind!=='trafego'&&v.traffic)ctx.addIssue({code:'custom',message:'Configuração de mídia exclusiva de tráfego pago.',path:['traffic']});
 if(v.kind==='editorial'&&v.audience!=='interno')ctx.addIssue({code:'custom',message:'A pauta editorial é interna.',path:['audience']});
 if(v.bioDetails&&v.kind!=='bio')ctx.addIssue({code:'custom',message:'Bloco exclusivo da Bio.',path:['bioDetails']});
 if(v.file&&v.kind!=='material'&&!(v.kind==='bio'&&['apresentacao','destaque'].includes(v.bioDetails?.block??'')&&v.file.mime.startsWith('image/')))ctx.addIssue({code:'custom',message:'Apenas materiais e imagens dos blocos de apresentação/destaque da Bio aceitam arquivos.',path:['file']});
 if(v.file&&!validFile(v.file))ctx.addIssue({code:'custom',message:'Arquivo não corresponde ao tipo permitido ou excede 2 MB.',path:['file']});
});
type FileInput={name:string;mime:string;data:string};
export function validFile(f:FileInput) {
 if(!/^[A-Za-z0-9_. -]{1,100}$/.test(f.name)||f.name.startsWith('.')||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(f.data))return false;
 const b=Buffer.from(f.data,'base64');if(!b.length||b.length>2*1024*1024)return false;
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
type ReleaseEntry={bioDetails?:{block:string;buttonLabel:string}|null;kind:string;audience:string;state:string;title:string;description:string;channel:string;link:string|null;position:number;revision:number;fileName:string|null;fileMime:string|null;fileData:string|null};
const css=`*{box-sizing:border-box}body{margin:0;background:#f4f6f7;color:#14283d;font:16px system-ui,sans-serif}main{max-width:1000px;margin:auto;padding:48px 20px}header{background:#132b42;color:white;border-radius:20px;padding:32px;margin-bottom:28px}header b{color:#d8fa55;letter-spacing:.12em}h1{font-size:clamp(30px,6vw,52px);margin:12px 0}p{line-height:1.6}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px}article{background:white;border:1px solid #dce2e7;border-radius:14px;padding:22px}a{color:#14283d;font-weight:bold;display:inline-block;margin-top:12px;text-decoration:none;background:#d8fa55;padding:12px 18px;border-radius:8px}small{color:#5d6a77}.bio{max-width:600px}.bio section{grid-template-columns:1fr}.bio article a{display:block;text-align:center}footer{margin:24px 0;color:#5d6a77;font-size:13px}`;
export function buildRelease(rows:ReleaseEntry[],audience:'externo'|'colaborador',surface:'material'|'bio'){
 const zip=new PizZip();const cards:string[]=[];let index=0;
 if(surface==='bio'&&audience!=='externo')throw new Error('Audiência inválida.');
 for(const row of rows.filter(r=>r.state==='liberado'&&r.audience===audience&&r.kind===surface).sort((a,b)=>a.position-b.position||a.title.localeCompare(b.title))){
   let href=row.link&&approvedLink(row.link)?row.link:null;let download=false;let image:string|null=null;
   if(row.fileName&&row.fileMime&&row.fileData&&validFile({name:row.fileName,mime:row.fileMime,data:row.fileData})){
     const ext=row.fileName.split('.').pop()!.toLowerCase();
     if(surface==='material'){href='assets/'+(++index)+'.'+ext;zip.file(href,Buffer.from(row.fileData,'base64'));download=true;}
     else if(href&&['apresentacao','destaque'].includes(row.bioDetails?.block??'')&&row.fileMime.startsWith('image/')){image='assets/'+(++index)+'.'+ext;zip.file(image,Buffer.from(row.fileData,'base64'));}
   }
   if(!href)continue;
   if(surface==='bio'){
     const dest=href,token=createHash('sha256').update(dest).digest('hex').slice(0,16);href='go/'+token+'.html';
     zip.file(href,'<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url='+escapeHtml(dest)+'"><title>Continuar para o canal oficial</title></head><body><a href="'+escapeHtml(dest)+'" rel="noreferrer">Continuar</a></body></html>');
   }
   if(surface==='bio'){
     const block=row.bioDetails?.block??'links',hero=['apresentacao','destaque'].includes(block),label=escapeHtml(row.bioDetails?.buttonLabel??'Acessar');
     cards.push('<article class="'+(hero?'bio-hero':'bio-link')+'"><div class="bio-copy">'+(hero?'<h2>'+escapeHtml(row.title)+'</h2><p>'+escapeHtml(row.description)+'</p>':'<h2>'+escapeHtml(row.title)+'</h2>'+(row.description?'<p>'+escapeHtml(row.description)+'</p>':''))+'<a target="_blank" rel="noopener noreferrer" href="'+escapeHtml(href)+'">'+label+'</a></div>'+(image?'<img src="'+escapeHtml(image)+'" alt="Imagem do destaque" loading="lazy">':'')+'</article>');
   }else{
     cards.push('<article><small>'+escapeHtml(row.channel)+' · v'+row.revision+'</small><h2>'+escapeHtml(row.title)+'</h2><p>'+escapeHtml(row.description)+'</p><a '+(download?'download':'target="_blank" rel="noopener noreferrer"')+' href="'+escapeHtml(href)+'">'+(download?'Baixar material':'Acessar')+'</a></article>');
   }
 }
 const title=surface==='bio'?'Conecte-se com a BKT':audience==='externo'?'Materiais da marca BKT':'Materiais para colaboradores';
 zip.file('assets/999.png',Buffer.from(BKT_BIO_LOGO_PNG,'base64'));
 zip.file('style.css',css+(surface==='bio'?'.bio{color:white;background:#061b30;max-width:460px;padding:24px 18px;min-height:100vh}.bio header{background:transparent;border:0;padding:8px 4px;margin:0 0 14px}.bio header b{color:white;font-size:30px;letter-spacing:.02em}.bio header img{display:block;width:108px;height:auto}.bio section{gap:10px}.bio article{background:#0b2a42;border:1px solid #28516b;padding:0;overflow:hidden}.bio .bio-hero{background:transparent;border:0}.bio .bio-copy{padding:12px}.bio .bio-hero h2{font-size:30px;line-height:1.08;margin:0 0 12px}.bio article p{font-size:14px;color:#bbd4e6;margin:8px 0}.bio article img{display:block;width:100%;max-height:240px;object-fit:cover}.bio article a{background:#24c9ee;color:#061b30;padding:10px;border-radius:6px}.bio .bio-link h2{font-size:16px;margin:0}.bio .bio-link a{background:#15374f;color:white;border:1px solid #547086}.bio footer{color:#a5c4d6;text-align:center}':''));
 zip.file('release.json',JSON.stringify({format:1,audience,surface}));
 if(surface==='material'&&audience==='externo'&&index>0){const kit=new PizZip();for(const n of Object.keys(zip.files))if(n.startsWith('assets/')&&n!=='assets/999.png'&&!zip.files[n]?.dir){const f=zip.file(n);if(f)kit.file(n,f.asUint8Array());}zip.file('kit-bkt.zip',kit.generate({type:'nodebuffer'}));}
 zip.file('index.html','<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'self\'; img-src \'self\'; base-uri \'none\'; form-action \'none\'"><meta name="referrer" content="no-referrer"><title>'+title+'</title><link rel="stylesheet" href="style.css"></head><body><main class="'+(surface==='bio'?'bio':'')+'"><header>'+(surface==='bio'?'<img src="assets/999.png" alt="BKT">':'<img src="assets/999.png" alt="BKT" width="110"><h1>'+title+'</h1><p>'+(audience==='externo'?'Apresentações, catálogos e materiais oficiais autorizados para o mercado.':'Materiais, diretrizes e conteúdos oficiais para uso interno.')+'</p>')+'</header>'+((surface==='material'&&audience==='externo'&&index>0)?'<p><a href="kit-bkt.zip" download>Baixar kit da marca</a></p>':'')+'<section>'+(cards.join('')||(surface==='bio'?'<p>Nenhum link publicado.</p>':'<p>Nenhum material publicado.</p>'))+'</section><footer>BKT · Comunicação oficial</footer></main></body></html>');
 return zip.generate({type:'nodebuffer',compression:'DEFLATE'});
}

/** Review routing follows the assigned people; a manager can handle their own content. */
export type ApprovalStage='operacao'|'supervisor'|'gestor'|'concluida';
export const isMarketingManager=(profiles:readonly string[])=>profiles.some(p=>['gerencia','gestor','administrador','diretoria'].includes(p));
export const isMarketingSupervisor=(profiles:readonly string[])=>profiles.includes('supervisor')||isMarketingManager(profiles);
export function initialApprovalStage(ownerId:string,supervisorId:string|null,managerId:string|null):ApprovalStage {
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
