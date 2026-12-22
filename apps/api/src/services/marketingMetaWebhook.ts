import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import type { DB } from '../db/client';
import { metaContent, socialConnections } from '../db/marketingSocial';
const obj=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const arr=(v:unknown)=>Array.isArray(v)?v.slice(0,100).map(obj):[];
const identifier=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v)?v:undefined;
export function safeEqual(a:string,b:string){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
export function verifyMetaSignature(raw:string,signature:unknown,secret:string|undefined){
 return !!secret&&typeof signature==='string'&&/^sha256=[a-f0-9]{64}$/.test(signature)&&safeEqual(signature,'sha256='+createHmac('sha256',secret).update(raw).digest('hex'));
}
export async function receiveMetaEvents(db:DB,body:unknown){
 const payload=obj(body),channel=payload.object==='instagram'?'instagram':payload.object==='page'?'facebook':null;if(!channel)return;
 for(const entry of arr(payload.entry)){
  const profileId=identifier(entry.id);if(!profileId)continue;
  const rows=await db.select({tenantId:socialConnections.tenantId,updatedAt:socialConnections.updatedAt}).from(socialConnections).where(and(eq(socialConnections.channel,channel),eq(socialConnections.profileId,profileId))).limit(100);
  for(const row of rows)await db.transaction(async tx=>{
   const [live]=await tx.select({id:socialConnections.profileId}).from(socialConnections).where(and(eq(socialConnections.tenantId,row.tenantId),eq(socialConnections.channel,channel),eq(socialConnections.profileId,profileId),eq(socialConnections.updatedAt,row.updatedAt))).for('update');if(!live)return;
   const key={tenantId:row.tenantId,channel,profileId};
   for(const change of arr(entry.changes)){
    const v=obj(change.value),field=change.field;
    const mention=channel==='instagram'&&field==='mentions'||channel==='facebook'&&field==='mention';
    const comment=channel==='instagram'&&(field==='comments'||field==='live_comments')||channel==='facebook'&&field==='feed'&&v.item==='comment';
    if(!mention&&!comment)continue;
    const externalId=identifier(v.comment_id??(comment?v.id:undefined)??v.media_id??v.post_id);if(!externalId)continue;
    const parentId=identifier(v.parent_id??obj(v.media).id??v.media_id??v.post_id);
    const kind=mention?'mention':v.parent_id&&v.parent_id!==v.post_id?'reply':'comment';
    const filter=and(eq(metaContent.tenantId,key.tenantId),eq(metaContent.channel,channel),eq(metaContent.profileId,profileId),eq(metaContent.externalId,externalId),inArray(metaContent.kind,['mention','comment','reply']));
    if(v.verb==='remove'||v.verb==='delete'){await tx.delete(metaContent).where(filter);continue;}
    const timestamp=typeof v.created_time==='number'?v.created_time:typeof entry.time==='number'?entry.time:undefined;
    const publishedAt=timestamp&&Number.isFinite(timestamp)&&timestamp>0&&timestamp<4102444800?new Date(timestamp*1000):new Date();
    const text=typeof (v.text??v.message)==='string'?String(v.text??v.message).slice(0,10000):undefined;
    await tx.insert(metaContent).values({...key,kind,externalId,parentId,publishedAt,text}).onConflictDoUpdate({target:[metaContent.tenantId,metaContent.channel,metaContent.profileId,metaContent.kind,metaContent.externalId],set:{text,parentId,collectedAt:new Date()}});
   }
  });
 }
}
