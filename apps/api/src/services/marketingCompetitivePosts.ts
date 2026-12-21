import {and,eq,lt} from 'drizzle-orm';
import {z} from 'zod';
import type {DbOrTx} from '../db/client';
import {competitivePosts as posts} from '../db/marketingCompetitivePosts';
const count=z.number().int().min(0).max(2147483647).nullish();
const media=z.object({id:z.string().max(100),caption:z.string().max(10000).optional(),media_type:z.string().max(40),media_product_type:z.string().max(40).optional(),timestamp:z.string(),permalink:z.string().max(500),like_count:count,comments_count:count});
const mediaList=z.object({data:z.array(z.unknown()).max(50)});
const fields='id,caption,media_type,timestamp,permalink,like_count,comments_count';
type Credential={profileId:string;apiVersion:string;token:string};
export async function collectInstagramPosts(db:DbOrTx,tenantId:string,profileUuid:string,credential:Credential,username?:string){
 if(!/^\d{1,24}$/.test(credential.profileId)||!/^v\d{1,2}\.\d$/.test(credential.apiVersion)||username&&!/^(?!.*\.\.)[A-Za-z0-9_.]{1,30}$/.test(username))return 0;
 const url=new URL('https://graph.facebook.com/'+credential.apiVersion+'/'+credential.profileId+(username?'':'/media'));
 if(username)url.searchParams.set('fields','business_discovery.username('+username+'){username,media.limit(50){'+fields+'}}');
 else url.search=new URLSearchParams({fields,limit:'50'}).toString();
 const res=await fetch(url,{headers:{Authorization:'Bearer '+credential.token,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!res.ok)return 0;
 const data:unknown=await res.json();
 const parsed=username?z.object({business_discovery:z.object({username:z.string(),media:mediaList.optional()})}).safeParse(data):mediaList.safeParse(data);
 if(!parsed.success)return 0;
 const result=parsed.data;
 const list='business_discovery'in result?(result.business_discovery.username.toLowerCase()===username?.toLowerCase()?result.business_discovery.media?.data??[]:[]):result.data;
 let received=0;
 const collectedAt=new Date(),old=new Date(Date.now()-180*86400000);
 for(const raw of list){
  const decoded=media.safeParse(raw);if(!decoded.success)continue;const row=decoded.data;
  const publishedAt=new Date(row.timestamp);if(!Number.isFinite(publishedAt.getTime())||publishedAt<old||publishedAt>collectedAt)continue;
  let link:URL;try{link=new URL(row.permalink);if(link.protocol!=='https:'||!['instagram.com','www.instagram.com'].includes(link.hostname)||link.username||link.password||link.port)continue;link.search='';link.hash='';}catch{continue;}
  const value={publishedAt,caption:(row.caption??'').slice(0,2200),format:row.media_product_type==='REELS'?'REEL':row.media_type,permalink:link.href,likes:row.like_count??null,comments:row.comments_count??null,collectedAt};
  await db.insert(posts).values({tenantId,profileId:profileUuid,externalId:row.id,...value}).onConflictDoUpdate({target:[posts.tenantId,posts.profileId,posts.externalId],set:value});received++;
 }
 await db.delete(posts).where(and(eq(posts.tenantId,tenantId),eq(posts.profileId,profileUuid),lt(posts.publishedAt,old)));
 return received;
}
