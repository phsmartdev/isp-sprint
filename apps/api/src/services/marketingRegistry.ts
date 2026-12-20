import { z } from 'zod';

export const registryChannels=['instagram','facebook','linkedin','youtube','tiktok','spotify'] as const;
const hosts:Record<typeof registryChannels[number],string[]>={
 instagram:['instagram.com','www.instagram.com'],facebook:['facebook.com','www.facebook.com'],
 linkedin:['linkedin.com','www.linkedin.com'],youtube:['youtube.com','www.youtube.com'],
 tiktok:['tiktok.com','www.tiktok.com'],spotify:['open.spotify.com'],
};
function httpsUrl(value:string){
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&!/[\\\r\n]/.test(value);}catch{return false;}
}
const website=z.string().trim().max(500).refine(httpsUrl,'Informe uma URL HTTPS sem credenciais ou parâmetros.').nullable().default(null);
const entityFields=z.object({
 name:z.string().trim().min(2).max(120),website,segment:z.string().trim().max(100).default(''),region:z.string().trim().max(100).default(''),active:z.boolean().default(true),
});
export const entityCreate=entityFields.extend({scope:z.enum(['proprio','concorrente'])}).strict();
export const entityUpdate=entityFields.strict();
const profileFields=z.object({
 name:z.string().trim().min(2).max(120),profileUrl:z.string().trim().max(250),profileId:z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/).nullable().default(null),active:z.boolean().default(true),
});
export const profileInput=profileFields.extend({channel:z.enum(registryChannels)}).strict().superRefine((row,ctx)=>{
 const bad=(path:string,message:string)=>ctx.addIssue({code:'custom',path:[path],message});
 if(!httpsUrl(row.profileUrl)){bad('profileUrl','Informe a URL HTTPS oficial sem parâmetros.');return;}
 const u=new URL(row.profileUrl);
 if(!hosts[row.channel].includes(u.hostname)||u.pathname==='/'||/(?:^|\/)(?:redirect|url|login|oauth|auth|l\.php)(?:\/|$)/i.test(u.pathname))bad('profileUrl','Informe o endereço direto de um perfil da plataforma selecionada.');
 if(row.profileId&&(['instagram','linkedin'].includes(row.channel)?!/^\d{1,24}$/.test(row.profileId):row.channel==='youtube'?!/^UC[A-Za-z0-9_-]{22}$/.test(row.profileId):false))bad('profileId','ID oficial inválido para esta plataforma.');
}).transform(row=>{const u=new URL(row.profileUrl);u.hostname=u.hostname.replace(/^www\./,'');u.pathname=u.pathname.replace(/\/+$/,'');return {...row,profileUrl:u.href};});
