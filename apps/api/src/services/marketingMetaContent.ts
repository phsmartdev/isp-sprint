import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DB } from '../db/client';
import { metaContent as content, metaCollectionState as state, socialConnections as connections } from '../db/marketingSocial';
import { studioMetrics } from '../db/marketingStudio';
import { metricInput } from './marketingStudio';
import { decryptSecret } from './email';
import { usersWithModule } from './moduleAccess';

type Obj=Record<string,unknown>;
type Connection=typeof connections.$inferSelect;
type Item=Omit<typeof content.$inferInsert,'tenantId'|'channel'|'profileId'>;
const object=(v:unknown):Obj=>v&&typeof v==='object'&&!Array.isArray(v)?v as Obj:{};
const list=(v:unknown):Obj[]=>Array.isArray(v)?v.slice(0,100).map(object):[];
const str=(v:unknown,max=10000)=>typeof v==='string'?v.slice(0,max):undefined;
const id=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v)?v:undefined;
const date=(v:unknown)=>typeof v==='string'&&Number.isFinite(Date.parse(v))?new Date(v):undefined;
const number=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:undefined;
const numeric=(v:Obj,keys:string[])=>Object.fromEntries(keys.flatMap(k=>number(v[k])===undefined?[]:[[k,number(v[k])!]]));
function link(v:unknown){try{const u=new URL(String(v));return u.protocol==='https:'&&['www.instagram.com','instagram.com','www.facebook.com','facebook.com','m.facebook.com','fb.watch'].includes(u.hostname)&&!u.username&&!u.password?u.toString().slice(0,1000):undefined;}catch{return undefined;}}
export function normalizeMeta(v:Obj,kind:string,parentId?:string):Item|undefined{
 const externalId=id(v.id);if(!externalId)return;
 const metrics=numeric(v,['like_count','comments_count','comment_count','view_count','followers_count','media_count','fan_count']);
 for(const [k,edge] of [['reactions','reactions'],['comments_count','comments'],['shares','shares']] as const){
  const x=object(v[edge]);const count=number(object(x.summary).total_count??x.count);if(count!==undefined)metrics[k]=count;
 }
 return {kind,externalId,parentId,publishedAt:date(v.timestamp??v.created_time??v.creation_time),text:str(v.caption??v.message??v.text??v.description),permalink:link(v.permalink??v.permalink_url),format:str(v.media_product_type??v.media_type??v.status_type,80),metrics};
}
export function parseMetaPage(body:unknown){
 const b=object(body);if(!Array.isArray(b.data)||b.error)throw Error('invalid_response');
 const paging=object(b.paging);const cursor=str(object(paging.cursors).after,2000);
 return {items:list(b.data),cursor:paging.next&&cursor?cursor:null};
}
export function metaInsightValues(items:Obj[]){
 const results:Record<string,number>={};
 for(const x of items){const name=str(x.name,100);if(!name||!/^([a-z][a-z0-9_]+)$/.test(name))continue;
  const values=list(x.values);const value=object(x.total_value).value??(values.length===1?values[0]?.value:undefined);
  const n=number(value);if(n!==undefined)results[name]=n;
  else for(const [key,val] of Object.entries(object(value))){const a=number(val);if(a!==undefined&&key.length>0&&key.length<=100&&!/[<>\u0000-\u001f]/.test(key))results[name+'_'+key]=a;}
 }
 return results;
}
export function metaGraph(c:Pick<Connection,'profileId'|'apiVersion'>,token:string,budget=50){
 const deadline=Date.now()+55000;
 return async (path:string,query:Record<string,string>)=>{
  if(--budget<0||Date.now()>deadline)throw Error('budget');
  if(!/^v\d{1,2}\.\d$/.test(c.apiVersion)||!/^\d{1,24}$/.test(c.profileId)||!/^([A-Za-z0-9_-]+)(\/[a-z_]+)?$/.test(path))throw Error('invalid_path');
  const url=new URL('https://graph.facebook.com/'+c.apiVersion+'/'+path);url.search=new URLSearchParams(query).toString();
  const r=await fetch(url,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.min(8000,deadline-Date.now())))});
  if(!r.ok)throw Error('provider');return parseMetaPage(await r.json());
 };
}
const IG_FIELDS='id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count';
const FB_FIELDS='id,message,created_time,permalink_url,status_type,shares,reactions.limit(0).summary(true),comments.limit(0).summary(true)';
const detailMetrics={instagram:['reach','views','shares','saved','total_interactions','likes','comments','follows','profile_activity','profile_visits','reels_skip_rate','ig_reels_avg_watch_time','ig_reels_video_view_total_time'],facebook:['post_media_view','post_total_media_view_unique','post_reactions_by_type_total','post_clicks','post_clicks_by_type','post_video_views','post_video_view_time']} as const;
const accountMetrics={instagram:['reach','views','likes','comments','shares','saves','total_interactions','accounts_engaged','profile_views','profile_links_taps','follows_and_unfollows','replies'],facebook:['page_media_view','page_actions_post_reactions_total','page_post_engagements','page_video_views','page_follows','page_daily_follows','page_daily_unfollows','page_views_total','page_actions_post_reactions_like_total','page_fans_country','page_fans_city','page_fans_locale']} as const;
export async function collectMetaContent(db:DB,c:Connection,manual=false){
 if(c.channel!=='instagram'&&c.channel!=='facebook')return {status:'unsupported',received:0};
 const channel=c.channel,token=decryptSecret(c.encryptedToken);if(!token)return {status:'unavailable',received:0};
 const key={tenantId:c.tenantId,channel,profileId:c.profileId};
 const match=and(eq(content.tenantId,key.tenantId),eq(content.channel,channel),eq(content.profileId,key.profileId));
 const sm=and(eq(state.tenantId,key.tenantId),eq(state.channel,channel),eq(state.profileId,key.profileId));
 const cm=and(eq(connections.tenantId,key.tenantId),eq(connections.channel,channel),eq(connections.profileId,key.profileId),eq(connections.updatedAt,c.updatedAt));
 const claim=await db.transaction(async tx=>{
  const [live]=await tx.select({id:connections.profileId}).from(connections).where(cm).for('update');if(!live)return false;
  const [old]=await tx.select().from(state).where(and(sm,eq(state.stream,'sync')));
  const cutoff=new Date();cutoff.setUTCHours(0,0,0,0);
  if(old&&(old.status==='running'&&Date.now()-old.attemptedAt.getTime()<120000||!manual&&old.attemptedAt>=cutoff))return false;
  await tx.insert(state).values({...key,stream:'sync',status:'running',attemptedAt:new Date()}).onConflictDoUpdate({target:[state.tenantId,state.channel,state.profileId,state.stream],set:{status:'running',attemptedAt:new Date()}});return true;
 });
 if(!claim)return {status:'skipped',received:0};
 const graph=metaGraph(c,token,70),now=new Date(),items:Item[]=[],updates:({stream:string;cursor?:string|null;status:string})[]=[];
 let successes=0,failures=0;
 const previous=await db.select().from(state).where(sm);
 const cursors=new Map(previous.map(s=>[s.stream,s.cursor]));
 async function stream(name:string,path:string,fields:string,kind:string,parentId?:string,backfill=true){
  try{
   const request=async(after?:string)=>{
    const params={fields,limit:'50',...(after?{after}:{})};
    try{return await graph(path,params);}catch(e){
     if(fields!==FB_FIELDS&&fields!==IG_FIELDS)throw e;
     return graph(path,{...params,fields:channel==='instagram'?'id,caption,media_type,permalink,timestamp':'id,message,created_time,permalink_url'});
    }
   };
   const old=cursors.get(name);const head=await request();for(const raw of head.items){const item=normalizeMeta(raw,kind,parentId);if(item)items.push(item);}
   let cursor=old==='__complete__'?'__complete__':head.cursor;
   if(backfill&&old&&old!=='__complete__'){try{const tail=await request(old);for(const raw of tail.items){const item=normalizeMeta(raw,kind,parentId);if(item)items.push(item);}cursor=tail.cursor??'__complete__';}catch{cursor=head.cursor;}}
   updates.push({stream:name,cursor:backfill?(cursor??'__complete__'):null,status:'ok'});successes++;
  }catch{updates.push({stream:name,status:'unavailable'});failures++;}
 }
 try{
  if(channel==='instagram'){
   await stream('media',c.profileId+'/media',IG_FIELDS,'post');
   await stream('stories',c.profileId+'/stories','id,media_type,media_product_type,permalink,timestamp','story',undefined,false);
   await stream('tags',c.profileId+'/tags','id,caption,media_type,permalink,timestamp','tag');
  }else{
   await stream('posts',c.profileId+'/posts',FB_FIELDS,'post');
   await stream('videos',c.profileId+'/videos','id,description,created_time,permalink_url','video');
   await stream('reels',c.profileId+'/video_reels','id,description,created_time,permalink_url','reel');
   await stream('tags',c.profileId+'/tagged','id,message,created_time,permalink_url','tag');
   await stream('stories',c.profileId+'/stories','id,creation_time','story',undefined,false);
  }
  const end=Math.floor(now.getTime()/86400000)*86400,start=end-86400;
  for(const metric of accountMetrics[channel]){
   try{
    const page=await graph(c.profileId+'/insights',{metric,period:'day',since:String(channel==='facebook'?end-30*86400:start),until:String(end),...(channel==='instagram'?{metric_type:'total_value'}:{})});
    const observations:Item[]=[];
    if(channel==='facebook'){
     for(const entry of page.items)for(const observation of list(entry.values)){
      const untilDate=date(observation.end_time);if(!untilDate)continue;
      // The Graph end_time is exclusive; use the local Meta day stated in the response.
      const boundary=String(observation.end_time).slice(0,10);
      const day=new Date(Date.parse(boundary+'T00:00:00Z')-86400000);
      if(!Number.isFinite(day.getTime()))continue;
      const metrics=metaInsightValues([{name:entry.name,values:[observation]}]);
      if(Object.keys(metrics).length)observations.push({kind:'account_insight',externalId:day.toISOString().slice(0,10),publishedAt:day,metrics});
     }
    }else{
     const metrics=metaInsightValues(page.items);
     if(Object.keys(metrics).length)observations.push({kind:'account_insight',externalId:new Date(start*1000).toISOString().slice(0,10),publishedAt:new Date(start*1000),metrics});
    }
    if(observations.length){items.push(...observations);successes++;updates.push({stream:'insight:'+metric,status:'ok'});}else {failures++;updates.push({stream:'insight:'+metric,status:'unavailable'});}
   }catch{failures++;updates.push({stream:'insight:'+metric,status:'unavailable'});}
  }
  if(channel==='instagram'){
   for(const metric of ['follower_demographics','engaged_audience_demographics','reached_audience_demographics']){
    for(const breakdown of [['age','gender','country','city'][now.getUTCDate()%4]!]){
     try{
      const page=await graph(c.profileId+'/insights',{metric,period:'lifetime',metric_type:'total_value',breakdown,timeframe:'last_30_days'});
      const metrics:Record<string,number>={};
      for(const x of page.items)for(const b of list(object(x.total_value).breakdowns))for(const result of list(b.results)){
       const label=Array.isArray(result.dimension_values)?result.dimension_values.map(v=>str(v,80)??'').join('_'):'';
       const value=number(result.value);if(label&&value!==undefined)metrics[metric+'_'+breakdown+'_'+label]=value;
      }
      if(Object.keys(metrics).length)items.push({kind:'account_insight',externalId:'demographics-'+new Date(start*1000).toISOString().slice(0,10),publishedAt:new Date(start*1000),metrics});
     }catch{/* optional demographics require eligible professional account */}
    }
   }
  }
  const pending=await db.select().from(content).where(and(match,inArray(content.kind,['post','video','reel','story']))).orderBy(sql`${content.detailAt} asc nulls first`,asc(content.publishedAt)).limit(5);
  const candidates=new Map<string,Item>();
  for(const x of items.filter(x=>x.kind==='story').slice(0,2))candidates.set(x.kind+':'+x.externalId,x);
  for(const x of pending)if(candidates.size<5)candidates.set(x.kind+':'+x.externalId,{...x});
  for(const x of items.filter(x=>['post','video','reel','story'].includes(x.kind)).slice(0,5))if(candidates.size<5)candidates.set(x.kind+':'+x.externalId,x);
  for(const x of candidates.values()){
   const commentStart=items.length;
   if(x.kind!=='story')await stream('comments:'+x.externalId,x.externalId+'/comments',channel==='instagram'?'id,text,timestamp,like_count':'id,message,created_time,like_count,comment_count','comment',x.externalId);
   const comments=items.slice(commentStart).filter(i=>i.kind==='comment');
   // Rotate older comments with stored state, limiting requests per run.
   const older=await db.select().from(content).where(and(match,eq(content.kind,'comment'),eq(content.parentId,x.externalId))).orderBy(sql`${content.detailAt} asc nulls first`).limit(2);
   const replies=new Map([...older,...comments].slice(0,2).map(i=>[i.externalId,i]));
   for(const comment of replies.values()){await stream('replies:'+comment.externalId,comment.externalId+(channel==='instagram'?'/replies':'/comments'),channel==='instagram'?'id,text,timestamp,like_count':'id,message,created_time,like_count','reply',comment.externalId);items.push({kind:comment.kind,externalId:comment.externalId,detailAt:now});}
   try{
    // A rejected metric must not prevent the supported subset from being stored.
    let metrics:Record<string,number>={};
    const names=x.kind==='story'&&channel==='instagram'?['reach','views','replies','shares','navigation','total_interactions']:detailMetrics[channel];
    try{metrics=metaInsightValues((await graph(x.externalId+'/insights',{metric:names.join(','),...(channel==='facebook'?{period:'lifetime'}:{})})).items);}
    catch{for(const metric of [...names.slice(now.getUTCDate()%names.length),...names.slice(0,now.getUTCDate()%names.length)].slice(0,8)){try{Object.assign(metrics,metaInsightValues((await graph(x.externalId+'/insights',{metric,...(channel==='facebook'?{period:'lifetime'}:{})})).items));}catch{/* optional */}}}
    if(Object.keys(metrics).length){items.push({kind:x.kind,externalId:x.externalId,metrics,detailAt:now});successes++;}
    else {items.push({kind:x.kind,externalId:x.externalId,detailAt:now});failures++;}
   }catch{items.push({kind:x.kind,externalId:x.externalId,detailAt:now});failures++;}
  }

 }finally{
  await db.transaction(async tx=>{
   const [live]=await tx.select({id:connections.profileId}).from(connections).where(cm).for('update');if(!live)return;
   const target=[content.tenantId,content.channel,content.profileId,content.kind,content.externalId];
   const unique=new Map<string,Item>();for(const item of items){
    const k=item.kind+':'+item.externalId,old=unique.get(k);
    unique.set(k,{...old,...Object.fromEntries(Object.entries(item).filter(([,v])=>v!==undefined)),kind:item.kind,externalId:item.externalId,metrics:{...old?.metrics,...item.metrics}});
   }
   for(const item of unique.values()){
    // Merge only available fields; a missing permission never erases a prior observation.
    await tx.insert(content).values({...item,...key,collectedAt:now}).onConflictDoUpdate({target,set:{text:item.text,format:item.format,permalink:item.permalink,publishedAt:item.publishedAt,parentId:item.parentId,detailAt:item.detailAt,collectedAt:now,metrics:sql`${content.metrics} || ${JSON.stringify(item.metrics??{})}::jsonb`}});
   }
   if(c.configuredBy&&channel==='facebook'){
    const map={page_media_view:'visualizacoes',page_actions_post_reactions_like_total:'curtidas'} as const;
    for(const item of [...unique.values()].filter(i=>i.kind==='account_insight'&&i.publishedAt)){
     for(const [name,metric] of Object.entries(map)){
      const value=item.metrics?.[name];if(value===undefined)continue;
      const day=item.publishedAt!.toISOString().slice(0,10);
      const parsed=metricInput.safeParse({channel,profile:c.profileId,scope:'proprio',startOn:day,endOn:day,metric,basis:'periodo',value,source:c.profileUrl});
      if(parsed.success)await tx.insert(studioMetrics).values({...parsed.data,tenantId:c.tenantId,actorId:c.configuredBy,method:'api'}).onConflictDoUpdate({target:[studioMetrics.tenantId,studioMetrics.channel,studioMetrics.profile,studioMetrics.scope,studioMetrics.startOn,studioMetrics.endOn,studioMetrics.metric,studioMetrics.method,studioMetrics.basis],set:{value,updatedAt:now,actorId:c.configuredBy}});
     }
    }
   }
   updates.push({stream:'sync',status:successes?failures?'partial':'ok':'unavailable'});
   for(const update of updates)await tx.insert(state).values({...key,...update,attemptedAt:now,successAt:update.status==='ok'||update.status==='partial'?now:null}).onConflictDoUpdate({target:[state.tenantId,state.channel,state.profileId,state.stream],set:{status:update.status,cursor:update.cursor,attemptedAt:now,successAt:update.status==='ok'||update.status==='partial'?now:undefined}});
  });
 }
 return {status:successes?failures?'partial':'ok':'unavailable',received:items.length};
}
export async function collectMetaDaily(db:DB,tenantId:string){
 const allowed=await usersWithModule(db,tenantId,'marketing','campanhas');
 const rows=await db.select().from(connections).where(and(eq(connections.tenantId,tenantId),inArray(connections.channel,['instagram','facebook']))).limit(16);
 let received=0;for(const c of rows){if(c.configuredBy&&allowed.has(c.configuredBy)){try{received+=(await collectMetaContent(db,c)).received;}catch{/* independent of other networks */}}}return received;
}
