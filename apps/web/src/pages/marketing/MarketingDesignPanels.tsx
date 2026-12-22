import { BarChart3, BatteryFull, CalendarDays, ExternalLink, Globe, Layers, Radar, Signal, Wifi, TrendingUp, Users, Eye, MousePointerClick, MessageSquare, type LucideIcon } from 'lucide-react';
import { MARKETING_FORMATS, type MarketingClassification } from '@isp/domain';
import { Chip, Button } from '../../components/ui/primitives';
import { ChannelIcon } from './studio/shared';
import type { DigitalRegistry } from './MarketingRegistry';

export type InsightMetric={id:string;channel:string;profile:string;scope:string;startOn:string;endOn:string;metric:string;basis:string;value:number;method:string};
export type DesignEntry={id:string;classification?:MarketingClassification|null;kind:string;state:string;title:string;description:string;channel:string;audience:string;scheduledOn:string|null;publishedOn:string|null;taskId:string|null;fileName:string|null;revision:number;position:number;updatedAt:string;link:string|null;approvalStage:string};
const fmt=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('pt-BR',{maximumFractionDigits:1});
const date=(d:string|null)=>d?d.slice(0,10).split('-').reverse().join('/'):'—';

export function DesignKpis({items,columns=4}:{columns?:3|4|5;items:{label:string;value:string|number;note?:string;icon?:LucideIcon}[]}){
 return <div className={'grid grid-cols-2 gap-3 md:grid-cols-3 '+(columns===5?'xl:grid-cols-5':columns===3?'xl:grid-cols-3':'xl:grid-cols-4')}>{items.map(({label,value,note,icon:Icon=BarChart3})=><div key={label} className="card p-2.5 flex gap-2 items-start min-w-0"><div className="shrink-0 rounded bg-primary-soft p-2 text-primary"><Icon size={19}/></div><div className="min-w-0"><div className="text-xs leading-tight text-muted">{label}</div><div className="num text-xl leading-tight font-bold text-ink">{value}</div>{note&&<p className="text-[10px] leading-tight text-muted">{note}</p>}</div></div>)}</div>;
}
const colors=['#3769ae','#7c9abc','#a9b8c8','#3d8f88','#ae824e'];
export function InsightSummary({rows,registry,publications=[],period,competitors,channel,metric,method,basis,onManage}:{rows:InsightMetric[];registry?:DigitalRegistry;publications?:DesignEntry[];period?:{startOn:string;endOn:string};competitors:boolean;channel:string;metric:string;method:string;basis:string;onManage:()=>void}){
 // Same channel, metric, basis and origin only; do not interpolate or combine differently dated observations.
 const relevant=rows.filter(r=>channel&&r.channel===channel&&(!competitors?r.scope==='proprio':true));
 const audienceMetric=channel==='youtube'?'inscritos':'seguidores';
 const selectedMetric=metric||(competitors?audienceMetric:relevant.some(r=>r.metric==='alcance')?'alcance':audienceMetric);
 const filtered=relevant.filter(r=>r.metric===selectedMetric);
 const basisSet=[...new Set(filtered.map(r=>r.basis))],methodSet=[...new Set(filtered.map(r=>r.method))];
 const chosenBasis=basis||(basisSet.length===1?basisSet[0]:selectedMetric===audienceMetric?'estoque':basisSet.includes('periodo')?'periodo':basisSet[0]??'');
 const chosenMethod=method||(methodSet.includes('api')?'api':methodSet.includes('importado')?'importado':'');
 const matching=filtered.filter(r=>r.basis===chosenBasis&&r.method===chosenMethod);
 const span=(r:InsightMetric)=>Date.parse(r.endOn)-Date.parse(r.startOn);
 const mostRecent=matching.slice().sort((a,b)=>b.endOn.localeCompare(a.endOn))[0];
 const observations=matching.filter(r=>chosenBasis!=='periodo'||!mostRecent||span(r)===span(mostRecent));
 const identity=(r:InsightMetric)=>{const p=registry?.profiles.find(p=>p.channel===r.channel&&(p.id===r.profile||p.profileId===r.profile));return p?.id??r.scope+'|'+r.profile;};
 const label=(r:InsightMetric)=>{const p=registry?.profiles.find(p=>p.channel===r.channel&&(p.id===r.profile||p.profileId===r.profile));const e=registry?.entities.find(e=>e.id===p?.entityId);return e&&p?e.name+' · '+p.name:r.profile;};
 const groups=new Map<string,Map<string,InsightMetric>>();
 observations.forEach(r=>{if(!groups.has(identity(r)))groups.set(identity(r),new Map());groups.get(identity(r))!.set(r.startOn+' / '+r.endOn,r);});
 const dates=[...new Set(observations.map(r=>r.startOn+' / '+r.endOn))].sort();
 const completeDates=dates.filter(d=>[...groups.values()].every(g=>g.has(d)));
 const series=[...groups.entries()].slice(0,8).map(([key,g],i)=>({key,name:label([...g.values()][0]!),scope:[...g.values()][0]!.scope,color:colors[i%colors.length],points:completeDates.map(d=>g.get(d)!.value)}));
 const last=completeDates.at(-1),first=completeDates[0];
 const own=series.filter(s=>s.scope==='proprio'),other=series.filter(s=>s.scope==='concorrente');
 const baseline=(s:typeof series[number])=>s.points[0];
 const grow=(s:typeof series[number])=>s.points.length>1&&chosenBasis==='estoque'&&baseline(s)!>0?(s.points.at(-1)!/baseline(s)!-1)*100:null;
 const growth=last&&first&&own.length===1&&groups.size<=8?grow(own[0]!):null;
 const normalize=competitors&&chosenBasis==='estoque'&&series.length>1&&series.every(s=>baseline(s)!>0);
 const plot=(s:typeof series[number],p:number)=>normalize?p/baseline(s)!*100:p;
 const allPoints=series.flatMap(s=>s.points.map(p=>plot(s,p)));
 const min=normalize?Math.floor(Math.min(100,...allPoints)/5)*5:0;
 const max=Math.max(min+1,...allPoints);const x=(i:number)=>48+620*i/Math.max(1,completeDates.length-1),y=(n:number)=>150-120*(n-min)/(max-min);
 const recent=(name:string,basisName:string)=>{
  const list=relevant.filter(r=>r.scope==='proprio'&&r.metric===name&&r.basis===basisName&&(!period||basisName!=='periodo'||r.startOn===period.startOn&&r.endOn===period.endOn)).sort((a,b)=>b.endOn.localeCompare(a.endOn)||Number(b.method==='api')-Number(a.method==='api'));
  const row=list[0];
  if(!row||new Set(list.map(identity)).size!==1)return {value:null,row:null};
  return {value:row.value,row};
 };
 const audience=recent(audienceMetric,'estoque'),reach=recent('alcance','periodo'),clicks=recent('cliques','periodo');
 const earlier=audience.row?relevant.filter(r=>r.scope==='proprio'&&r.metric===audienceMetric&&r.basis==='estoque'&&r.method===audience.row!.method&&identity(r)===identity(audience.row!)&&r.endOn<audience.row!.endOn).sort((a,b)=>a.endOn.localeCompare(b.endOn))[0]:undefined;
 const followersDelta=audience.value!==null&&earlier?audience.value-earlier.value:null;
 const interactions=reach.row?['curtidas','comentarios'].map(metricName=>relevant.find(r=>r.scope==='proprio'&&r.metric===metricName&&r.basis==='periodo'&&r.method===reach.row!.method&&identity(r)===identity(reach.row!)&&r.startOn===reach.row!.startOn&&r.endOn===reach.row!.endOn)):[];
 const engagement=reach.value&&interactions.length===2&&interactions.every(Boolean)?100*interactions.reduce((n,r)=>n+r!.value,0)/reach.value:null;
 const peerGrowth=other.map(grow).filter((x):x is number=>x!==null);
 const peerMean=peerGrowth.length?peerGrowth.reduce((n,v)=>n+v,0)/peerGrowth.length:null;
 const active=(registry?.profiles??[]).filter(p=>p.active&&(!channel||p.channel===channel)&&registry?.entities.some(e=>e.id===p.entityId&&e.active&&e.scope===(competitors?'concorrente':'proprio'))).length;
 const note=(r:InsightMetric|null)=>r?(r.startOn===r.endOn?date(r.endOn):date(r.startOn)+' – '+date(r.endOn)):'Sem dados disponíveis';
 return <div className="space-y-3">{!competitors&&<DesignKpis columns={competitors?4:5} items={competitors?[{label:'Crescimento BKT',value:growth==null?'—':fmt(growth)+'%',icon:TrendingUp,note:first&&last?date(first.split(' / ')[1]!)+' – '+date(last.split(' / ')[1]!):'Datas equivalentes'},{label:'Audiência BKT',value:fmt(audience.value),icon:Users,note:note(audience.row)},{label:'Crescimento médio dos concorrentes',value:peerMean==null?'—':fmt(peerMean)+'%',icon:Globe},{label:'Perfis comparáveis',value:last?other.length:'—',icon:BarChart3}]:[{label:channel==='youtube'?'Inscritos':'Seguidores',value:fmt(audience.value),icon:Users,note:note(audience.row)},{label:'Variação de audiência',value:followersDelta==null?'—':(followersDelta>0?'+':'')+fmt(followersDelta),icon:TrendingUp,note:earlier?'Desde '+date(earlier.endOn):'Sem histórico'},{label:'Alcance',value:fmt(reach.value),icon:Eye,note:note(reach.row)},{label:'Engajamento',value:engagement==null?'—':fmt(engagement)+'%',icon:MessageSquare,note:'Curtidas + comentários / alcance'},{label:channel==='instagram'?'Cliques em links do perfil':'Cliques',value:fmt(clicks.value),icon:MousePointerClick,note:note(clicks.row)}]}/>}
 <div className="grid gap-3 xl:grid-cols-[2fr_1fr]"><section className="card p-3 min-w-0"><h2 className="font-bold flex items-center gap-2"><BarChart3 size={18}/>{competitors?(normalize?'Crescimento de audiência · índice base 100':'Evolução comparativa'):selectedMetric==='alcance'?'Evolução do alcance':'Evolução do indicador'}</h2><p className="text-xs text-muted mt-1">{selectedMetric} · {chosenBasis||'selecione a base'} · {chosenMethod==='api'?'API oficial':chosenMethod==='importado'?'Registro manual':'selecione a origem'}</p>{completeDates.length>1&&series.length>0?<>{groups.size>8&&<p className="text-xs text-muted mt-2">Exibindo até oito perfis. Filtre a marca para detalhar.</p>}<svg viewBox="0 0 690 185" role="img" aria-label="Evolução dos indicadores registrados" preserveAspectRatio="none" className="w-full h-[180px] mt-2">{[0,1,2,3,4].map(i=><g key={i}><line stroke="currentColor" opacity=".15" x1="48" x2="668" y1={y(min+(max-min)*i/4)} y2={y(min+(max-min)*i/4)}/><text fontSize="10" x="43" y={y(min+(max-min)*i/4)+3} textAnchor="end" fill="currentColor">{fmt(min+(max-min)*i/4)}</text></g>)}{series.map(s=><g key={s.key}><polyline points={s.points.map((p,i)=>x(i)+','+y(plot(s,p))).join(' ')} fill="none" stroke={s.color} strokeWidth="2.5"/>{s.points.map((p,i)=><circle key={i} cx={x(i)} cy={y(plot(s,p))} r="2.5" fill={s.color}><title>{s.name}: {fmt(p)}</title></circle>)}</g>)}{completeDates.map((d,i)=>(i===0||i===completeDates.length-1||i%Math.ceil(completeDates.length/6)===0)&&<text key={d} x={x(i)} y="170" textAnchor="middle" fontSize="10" fill="currentColor">{date(d.split(' / ')[1]!).slice(0,5)}</text>)}</svg><div className="flex flex-wrap justify-center gap-3 text-xs text-muted">{series.map(s=><span key={s.key}><span style={{color:s.color}}>●</span> {s.name}</span>)}</div></>:<div className="mt-3 min-h-[155px] border border-dashed border-line grid place-items-center text-center p-4 text-sm text-muted">Selecione canal, indicador e origem. A evolução requer pelo menos duas datas equivalentes.</div>}</section>
 {!competitors?<FormatBreakdown rows={publications} channel={channel}/>:<section className="card p-3 flex flex-col gap-2"><h2 className="font-bold flex gap-2 items-center"><Radar size={18}/>Radar BKT</h2><p className="text-sm text-muted">{active?active+' perfil(is) ativo(s) no cadastro.':'Nenhum perfil ativo cadastrado nesta seleção.'}</p>{growth!==null&&<p className="text-sm border-l-2 border-primary pl-3">O indicador próprio variou <b>{fmt(growth)}%</b> entre as últimas datas comparáveis.</p>}{competitors&&<p className="text-sm border-l-2 border-primary pl-3">Compare somente indicadores públicos da mesma rede, data e origem.</p>}<Button size="sm" onClick={onManage}>{competitors?'Gerenciar concorrentes':'Gerenciar perfis'}</Button></section>}</div>
 {competitors&&<section className="card p-3"><h2 className="font-bold mb-2">Perfis de referência</h2><div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{(registry?.profiles??[]).filter(p=>p.active&&p.channel===channel&&registry?.entities.some(e=>e.id===p.entityId&&e.scope==='concorrente'&&e.active)).map(p=><a key={p.id} href={p.profileUrl} target="_blank" rel="noopener noreferrer" className="border border-line rounded p-3 flex gap-2 items-center text-sm text-primary"><Globe size={16}/><span>{registry?.entities.find(e=>e.id===p.entityId)?.name} · {p.name}</span></a>)}</div><p className="text-xs text-muted mt-2">Publicações de referência podem ser consultadas no perfil público; métricas individuais não disponíveis permanecem sem valor.</p></section>}
 </div>;
}

type BioPreviewRow=DesignEntry&{bioDetails?:{block:string;buttonLabel:string}|null;hidden?:boolean;mediaIds?:string[]};
type BioPreviewDraft={title:string;description:string;link:string;bioDetails?:{block:string;buttonLabel:string}|null;file:{name:string;mime:string;data:string}|null};
/** Celular com a página como ela sai publicada: blocos liberados na ordem, com o bloco em edição no lugar dele. */
export function BioPreview({rows,draft,editingImage,editingId,profiles=[]}:{rows:BioPreviewRow[];draft?:BioPreviewDraft|null;editingImage?:string;editingId?:string;profiles?:{channel:string}[]}){
 type Item={id:string;block:string;title:string;description:string;button:string;image:string|null};
 const items:Item[]=rows.filter(r=>r.kind==='bio'&&!r.hidden&&(r.state==='liberado'||r.id===editingId)).sort((a,b)=>a.position-b.position).map(r=>({id:r.id,block:r.bioDetails?.block??'links',title:r.title,description:r.description,button:r.bioDetails?.buttonLabel??'Acessar',image:r.fileName?'/api/v1/marketing/studio/entries/'+r.id+'/image':null}));
 if(draft){
  const mine:Item={id:'draft',block:draft.bioDetails?.block??'links',title:draft.title||'Título do bloco',description:draft.description,button:draft.bioDetails?.buttonLabel||'Acessar',image:draft.file?'data:'+draft.file.mime+';base64,'+draft.file.data:editingImage??null};
  const at=items.findIndex(i=>i.id===editingId);
  if(at>=0)items[at]=mine;else if(['apresentacao','destaque'].includes(mine.block))items.unshift(mine);else items.push(mine);
 }
 const posts=rows.filter(r=>r.kind==='editorial'&&r.state==='publicado'&&r.link).sort((a,b)=>(b.publishedOn??'').localeCompare(a.publishedOn??'')).slice(0,3);
 const open=<ExternalLink size={15} className="shrink-0"/>;
 return <section id="bio-phone-preview" aria-label="Prévia em celular"><div className="mx-auto max-w-[340px] overflow-hidden border-[7px] border-[#c9d3de] bg-[#061b30] text-white shadow-lg" style={{borderRadius:40}}><div className="flex items-center justify-between px-7 pb-3 pt-4 text-xs font-semibold" aria-hidden><span className="num">09:41</span><span className="flex items-center gap-1.5"><Signal size={14}/><Wifi size={14}/><BatteryFull size={18}/></span></div>
  <div className="min-h-[520px] space-y-4 px-5 pb-7 pt-2"><img src="/brand/bkt-logo-white.png" alt="BKT" className="h-auto w-[98px]"/>
  {items.map(i=>['apresentacao','destaque'].includes(i.block)?<div key={i.id} className="space-y-3"><div className="break-words font-display text-[25px] font-bold leading-[1.18]">{i.title}</div>{i.description&&<p className="text-[13px] leading-snug text-[#c3d8e8]">{i.description}</p>}<div className="relative bg-[#33e1f7] px-10 py-2.5 text-center text-sm font-semibold text-[#061b30]">{i.button}<ExternalLink size={16} className="absolute right-3.5 top-1/2 -translate-y-1/2"/></div>{i.image&&<img className="-mx-2.5 aspect-[2.9/1] w-[calc(100%+20px)] max-w-none object-cover" src={i.image} alt="Imagem da cidade"/>}</div>
   :i.block==='ultimas_publicacoes'&&posts.length?<div key={i.id} className="space-y-2.5"><p className="text-base font-bold">{i.title}</p>{posts.map(p=><div key={p.id} className="flex items-center gap-3 border border-[#6d8294] p-1.5 pr-3 text-xs leading-snug">{p.mediaIds?.[0]&&<img src={'/api/v1/marketing/studio/entries/'+p.id+'/media/'+p.mediaIds[0]} alt="" className="h-11 w-[72px] object-cover"/>}<span className="min-w-0 flex-1 break-words pl-1">{p.title}</span>{open}</div>)}</div>
   :i.block==='redes_sociais'&&profiles.length?<div key={i.id} className="flex justify-center gap-6 pt-2">{profiles.map(p=><span key={p.channel} title={p.channel} className="flex h-8 w-8 items-center justify-center bg-white p-1 text-[#14283d]"><ChannelIcon channel={p.channel} size={22}/></span>)}</div>
   :<div key={i.id} className="flex items-center justify-between gap-3 border border-[#6d8294] px-3.5 py-2.5 text-[13px] font-medium"><span className="min-w-0 break-words">{i.title}</span>{open}</div>)}
  {!items.length&&<p className="border border-dashed border-[#6d8294] p-5 text-center text-xs text-[#bbd4e6]">Os blocos liberados aparecem aqui.</p>}</div></div>
  <p className="mt-3 text-center text-xs text-muted">{draft?'Prévia da revisão em edição, ainda não publicada.':'Mostra só o que já foi liberado.'}</p></section>;
}

/** Counts editorial publications rather than implying post-level performance from aggregate channel data. */
function FormatBreakdown({rows,channel}:{rows:DesignEntry[];channel:string}){
 const published=rows.filter(r=>r.kind==='editorial'&&r.state==='publicado'&&r.channel===channel);
 const counts=Object.entries(MARKETING_FORMATS).map(([key,label])=>({label,count:published.filter(r=>r.classification?.kind==='editorial'&&r.classification.format===key).length})).filter(r=>r.count>0).sort((a,b)=>b.count-a.count);
 return <section className="card p-3"><h2 className="font-bold flex items-center gap-2"><BarChart3 size={18}/>Publicações por formato</h2><div className="space-y-3 mt-4">{counts.map(r=><div key={r.label} className="grid grid-cols-[minmax(0,1fr)_2fr_auto] gap-2 items-center text-xs"><span>{r.label}</span><div className="h-2 bg-surface-2 rounded"><div className="h-full bg-primary rounded" style={{width:(100*r.count/Math.max(1,...counts.map(c=>c.count)))+'%'}}/></div><b>{r.count}</b></div>)}</div>{!counts.length&&<p className="text-xs text-muted mt-3">Nenhuma publicação classificada neste canal.</p>}<p className="text-xs text-muted mt-3">Quantidade de publicações registradas no calendário editorial.</p></section>;
}
export function ChannelPublications({rows,channel,loaded}:{rows:DesignEntry[];channel:string;loaded:boolean}){
 const published=rows.filter(r=>r.kind==='editorial'&&r.state==='publicado'&&r.channel===channel).sort((a,b)=>(b.publishedOn??'').localeCompare(a.publishedOn??''));
 return <section className="card p-3"><h2 className="font-bold mb-2">Publicações do canal</h2><div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead className="bg-surface-2 text-muted"><tr>{['Publicação','Data','Formato','Alcance','Interações','Engajamento','Ações'].map(x=><th className="p-2 whitespace-nowrap" key={x}>{x}</th>)}</tr></thead><tbody className="divide-y divide-line">{published.map(r=><tr key={r.id}><td className="p-2 font-semibold">{r.title}</td><td className="p-2 whitespace-nowrap">{date(r.publishedOn)}</td><td className="p-2">{r.classification?.kind==='editorial'?MARKETING_FORMATS[r.classification.format]:'—'}</td><td className="p-2">—</td><td className="p-2">—</td><td className="p-2">—</td><td className="p-2">{r.link?<a href={r.link} rel="noopener noreferrer" target="_blank" className="text-primary font-semibold">Ver publicação ↗</a>:'—'}</td></tr>)}</tbody></table></div>{!published.length&&<p className="text-xs text-muted py-3">{loaded?'Nenhuma publicação registrada neste canal.':'Publicações ainda não disponíveis.'}</p>}<p className="text-xs text-muted mt-2">Métricas por publicação aguardam dados individuais da fonte. Não são estimadas a partir do total do canal.</p></section>;
}
