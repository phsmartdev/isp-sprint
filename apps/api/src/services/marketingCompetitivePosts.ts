import {and,eq,lt} from 'drizzle-orm';
import {z} from 'zod';
import type {DbOrTx} from '../db/client';
import {competitivePosts as posts} from '../db/marketingCompetitivePosts';
const count=z.number().int().min(0).max(2147483647).nullish();
const media=z.object({id:z.string().max(100),caption:z.string().max(10000).optional(),media_type:z.string().max(40),media_product_type:z.string().max(40).optional(),timestamp:z.string(),permalink:z.string().max(500),like_count:count,comments_count:count,media_url:z.string().max(4000).optional(),thumbnail_url:z.string().max(4000).optional()});
const mediaList=z.object({data:z.array(z.unknown()).max(50)});
const fields='id,caption,media_type,timestamp,permalink,like_count,comments_count';
const coverFields=fields+',media_url,thumbnail_url';
/** Só as redes de imagens da Meta: o endereço vem da API, mas quem o abre é o nosso servidor. */
export function coverAddress(value:string|null|undefined){
 if(!value)return null;
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&/\.(cdninstagram\.com|fbcdn\.net)$/.test(u.hostname)?u:null;}catch{return null;}
}
const MAX_COVER=6*1024*1024;
/** Baixa a capa na hora de exibir. null quando o endereço expirou ou não é imagem. */
export async function fetchCover(address:string|null){
 const url=coverAddress(address);if(!url)return null;
 try{
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(8000)});
  const type=(res.headers.get('content-type')??'').split(';')[0]!.trim().toLowerCase();
  if(!res.ok||!res.body||!['image/jpeg','image/png','image/webp'].includes(type)||Number(res.headers.get('content-length')??0)>MAX_COVER){await res.body?.cancel();return null;}
  const chunks:Uint8Array[]=[];let size=0;
  for await(const chunk of res.body as unknown as AsyncIterable<Uint8Array>){size+=chunk.length;if(size>MAX_COVER)return null;chunks.push(chunk);}
  return {type,data:Buffer.concat(chunks)};
 }catch{return null;}
}
type Credential={profileId:string;apiVersion:string;token:string};
/** Falha de coleta com texto para mostrar na Saúde da coleta. */
export class CollectError extends Error{}
/** Traduz o erro da Graph API para algo que o Marketing entenda. */
export function metaError(body:unknown,username?:string){
 const err=z.object({error:z.object({message:z.string().optional(),code:z.number().optional(),error_subcode:z.number().optional()})}).safeParse(body);
 if(!err.success)return 'A Meta recusou a consulta.';
 const {code,error_subcode:sub,message=''}=err.data.error;
 if(code===190)return 'O token da Meta venceu (tokens do Graph API Explorer duram poucas horas ou dias). Gere um token de Usuário do sistema, com validade "Nunca", e cole em Conexões.';
 if(code===10||code===200||code===803&&!username)return 'A conexão com a Meta não tem permissão para esta consulta.';
 if(sub===2207013||code===110||/business|professional|Invalid user id|Cannot query users/i.test(message))return (username?'@'+username+': ':'')+'o perfil não é profissional (comercial ou criador) ou o usuário não existe; a Meta só libera perfis profissionais.';
 if(code===4||code===17||code===32||code===613)return 'Limite de consultas da Meta atingido: tente de novo em alguns minutos.';
 return 'A Meta recusou a consulta'+(message?': '+message.slice(0,160):'.');
}
export async function collectInstagramPosts(db:DbOrTx,tenantId:string,profileUuid:string,credential:Credential,username?:string){
 if(!/^\d{1,24}$/.test(credential.profileId)||!/^v\d{1,2}\.\d$/.test(credential.apiVersion))throw new CollectError('Conexão Meta incompleta: confira o ID da conta e a versão da API.');
 if(username&&!/^(?!.*\.\.)[A-Za-z0-9_.]{1,30}$/.test(username))throw new CollectError('Endereço do perfil inválido: use https://instagram.com/usuario.');
 const request=(list:string)=>{
  const url=new URL('https://graph.facebook.com/'+credential.apiVersion+'/'+credential.profileId+(username?'':'/media'));
  if(username)url.searchParams.set('fields','business_discovery.username('+username+'){username,media.limit(50){'+list+'}}');
  else url.search=new URLSearchParams({fields:list,limit:'50'}).toString();
  return fetch(url,{headers:{Authorization:'Bearer '+credential.token,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)});
 };
 let res=await request(coverFields);
 // Capa é complemento: se a versão da API recusar esses campos (código 100), os números entram mesmo assim.
 if(res.status===400){const body:unknown=await res.clone().json().catch(()=>null);if((body as {error?:{code?:number}}|null)?.error?.code===100)res=await request(fields);}
 if(!res.ok)throw new CollectError(metaError(await res.json().catch(()=>null),username));
 const data:unknown=await res.json();
 const parsed=username?z.object({business_discovery:z.object({username:z.string(),media:mediaList.optional()})}).safeParse(data):mediaList.safeParse(data);
 if(!parsed.success)throw new CollectError('A Meta respondeu num formato inesperado.');
 const result=parsed.data;
 const list='business_discovery'in result?(result.business_discovery.username.toLowerCase()===username?.toLowerCase()?result.business_discovery.media?.data??[]:[]):result.data;
 let received=0;
 const collectedAt=new Date(),old=new Date(Date.now()-180*86400000);
 for(const raw of list){
  const decoded=media.safeParse(raw);if(!decoded.success)continue;const row=decoded.data;
  const publishedAt=new Date(row.timestamp);if(!Number.isFinite(publishedAt.getTime())||publishedAt<old||publishedAt>collectedAt)continue;
  let link:URL;try{link=new URL(row.permalink);if(link.protocol!=='https:'||!['instagram.com','www.instagram.com'].includes(link.hostname)||link.username||link.password||link.port)continue;link.search='';link.hash='';}catch{continue;}
  const value={publishedAt,caption:(row.caption??'').slice(0,2200),format:row.media_product_type==='REELS'?'REEL':row.media_type,permalink:link.href,likes:row.like_count??null,comments:row.comments_count??null,coverUrl:coverAddress(row.thumbnail_url??(row.media_type==='VIDEO'?null:row.media_url))?.href??null,collectedAt};
  await db.insert(posts).values({tenantId,profileId:profileUuid,externalId:row.id,...value}).onConflictDoUpdate({target:[posts.tenantId,posts.profileId,posts.externalId],set:value});received++;
 }
 await db.delete(posts).where(and(eq(posts.tenantId,tenantId),eq(posts.profileId,profileUuid),lt(posts.publishedAt,old)));
 return received;
}
