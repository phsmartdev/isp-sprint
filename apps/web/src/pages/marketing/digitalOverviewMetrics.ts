export type OverviewMetric={channel:string;profile:string;scope:string;metric:string;basis:string;startOn:string;endOn:string;value:number;method:string};
export type Observation={value:number|null;startOn:string|null;endOn:string|null;profiles:number;manual:boolean};
/** Only combine compatible observations from exactly the same window; API wins over manual duplicates. */
export function latestObservation(rows:OverviewMetric[],names:string[],basis:string,channel?:string):Observation {
 const sorted=rows.filter(r=>r.scope==='proprio'&&names.includes(r.metric)&&r.basis===basis&&(!channel||channel===r.channel)).sort((a,b)=>b.endOn.localeCompare(a.endOn)||a.startOn.localeCompare(b.startOn)||Number(b.method==='api')-Number(a.method==='api'));
 const first=sorted[0];
 if(!first)return {value:null,startOn:null,endOn:null,profiles:0,manual:false};
 const unique=new Map<string,OverviewMetric>();
 for(const r of sorted){
  if(r.startOn!==first.startOn||r.endOn!==first.endOn)continue;
  const key=r.channel+'|'+r.profile+'|'+r.metric;
  if(!unique.has(key))unique.set(key,r);
 }
 const items=[...unique.values()];
 return {value:items.reduce((sum,r)=>sum+r.value,0),startOn:first.startOn,endOn:first.endOn,profiles:new Set(items.map(r=>r.channel+'|'+r.profile)).size,manual:items.some(r=>r.method!=='api')};
}
