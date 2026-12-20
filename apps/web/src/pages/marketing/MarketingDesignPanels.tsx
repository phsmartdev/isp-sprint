import { BarChart3, CalendarDays, FileText, Globe, Hourglass, Layers, Mail, Radar, TrendingUp, Users, Eye, MousePointerClick, MessageSquare, type LucideIcon } from 'lucide-react';
import type { MarketingClassification } from '@isp/domain';
import { Chip, Button } from '../../components/ui/primitives';
import type { DigitalRegistry } from './MarketingRegistry';

export type InsightMetric={id:string;channel:string;profile:string;scope:string;startOn:string;endOn:string;metric:string;basis:string;value:number;method:string};
export type DesignEntry={id:string;classification?:MarketingClassification|null;kind:string;state:string;title:string;description:string;channel:string;audience:string;scheduledOn:string|null;publishedOn:string|null;taskId:string|null;fileName:string|null;revision:number;position:number;updatedAt:string;link:string|null;approvalStage:string};
const fmt=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('pt-BR',{maximumFractionDigits:1});
const date=(d:string|null)=>d?d.slice(0,10).split('-').reverse().join('/'):'—';

export function DesignKpis({items,columns=4}:{columns?:4|5;items:{label:string;value:string|number;note?:string;icon?:LucideIcon}[]}){
 return <div className={'grid grid-cols-2 gap-3 md:grid-cols-3 '+(columns===5?'xl:grid-cols-5':'xl:grid-cols-4')}>{items.map(({label,value,note,icon:Icon=BarChart3})=><div key={label} className="card p-2.5 flex gap-2 items-start min-w-0"><div className="shrink-0 rounded bg-primary-soft p-2 text-primary"><Icon size={19}/></div><div className="min-w-0"><div className="text-xs leading-tight text-muted">{label}</div><div className="num text-xl leading-tight font-bold text-ink">{value}</div>{note&&<p className="text-[10px] leading-tight text-muted">{note}</p>}</div></div>)}</div>;
}
export function EntryKpis({rows,kind}:{rows:DesignEntry[];kind:string}){
 const review=rows.filter(r=>r.state==='revisao');
 const all=rows.length;
 if(kind==='review')return <DesignKpis items={[{label:'Aguardando aprovação',value:review.length,icon:Hourglass},{label:'Ajustes solicitados',value:rows.filter(r=>r.state==='ajustes').length,icon:Layers},{label:'Aprovados',value:rows.filter(r=>r.state==='aprovado').length,icon:FileText},{label:'Registros na fila',value:all,icon:CalendarDays}]}/>;
 if(kind==='material')return <DesignKpis items={[{label:'Materiais oficiais',value:all,icon:FileText},{label:'Colaboradores',value:rows.filter(r=>r.audience==='colaborador').length,icon:Users},{label:'Clientes e parceiros',value:rows.filter(r=>r.audience==='externo').length,icon:Globe},{label:'Em revisão',value:review.length,icon:Hourglass}]}/>;
 return <DesignKpis items={[{label:'Blocos',value:all,icon:Layers},{label:'Em revisão',value:review.length,icon:Hourglass},{label:'Liberados',value:rows.filter(r=>r.state==='liberado').length,icon:Globe},{label:'Rascunhos',value:rows.filter(r=>r.state==='rascunho').length,icon:FileText}]}/>;
}
const colors=['#3769ae','#7c9abc','#a9b8c8','#3d8f88','#ae824e'];
export function InsightSummary({rows,registry,competitors,channel,metric,method,basis,onManage}:{rows:InsightMetric[];registry?:DigitalRegistry;competitors:boolean;channel:string;metric:string;method:string;basis:string;onManage:()=>void}){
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
  const list=relevant.filter(r=>r.scope==='proprio'&&r.metric===name&&r.basis===basisName).sort((a,b)=>b.endOn.localeCompare(a.endOn)||Number(b.method==='api')-Number(a.method==='api'));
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
 const note=(r:InsightMetric|null)=>r?date(r.endOn):'Sem dados disponíveis';
 return <div className="space-y-3"><DesignKpis columns={competitors?4:5} items={competitors?[{label:'Crescimento BKT',value:growth==null?'—':fmt(growth)+'%',icon:TrendingUp,note:first&&last?date(first.split(' / ')[1]!)+' – '+date(last.split(' / ')[1]!):'Datas equivalentes'},{label:'Audiência BKT',value:fmt(audience.value),icon:Users,note:note(audience.row)},{label:'Crescimento médio dos concorrentes',value:peerMean==null?'—':fmt(peerMean)+'%',icon:Globe},{label:'Perfis comparáveis',value:last?other.length:'—',icon:BarChart3}]:[{label:channel==='youtube'?'Inscritos':'Seguidores',value:fmt(audience.value),icon:Users,note:note(audience.row)},{label:'Variação de audiência',value:followersDelta==null?'—':(followersDelta>0?'+':'')+fmt(followersDelta),icon:TrendingUp,note:earlier?'Desde '+date(earlier.endOn):'Sem histórico'},{label:'Alcance',value:fmt(reach.value),icon:Eye,note:note(reach.row)},{label:'Engajamento',value:engagement==null?'—':fmt(engagement)+'%',icon:MessageSquare,note:'Curtidas + comentários / alcance'},{label:'Cliques',value:fmt(clicks.value),icon:MousePointerClick,note:note(clicks.row)}]}/>
 <div className="grid gap-3 xl:grid-cols-[2fr_1fr]"><section className="card p-3 min-w-0"><h2 className="font-bold flex items-center gap-2"><BarChart3 size={18}/>{competitors?(normalize?'Crescimento de audiência · índice base 100':'Evolução comparativa'):selectedMetric==='alcance'?'Evolução do alcance':'Evolução do indicador'}</h2><p className="text-xs text-muted mt-1">{selectedMetric} · {chosenBasis||'selecione a base'} · {chosenMethod==='api'?'API oficial':chosenMethod==='importado'?'Registro manual':'selecione a origem'}</p>{completeDates.length>1&&series.length>0?<>{groups.size>8&&<p className="text-xs text-muted mt-2">Exibindo até oito perfis. Filtre a marca para detalhar.</p>}<svg viewBox="0 0 690 185" role="img" aria-label="Evolução dos indicadores registrados" preserveAspectRatio="none" className="w-full h-[180px] mt-2">{[0,1,2,3,4].map(i=><g key={i}><line stroke="currentColor" opacity=".15" x1="48" x2="668" y1={y(min+(max-min)*i/4)} y2={y(min+(max-min)*i/4)}/><text fontSize="10" x="43" y={y(min+(max-min)*i/4)+3} textAnchor="end" fill="currentColor">{fmt(min+(max-min)*i/4)}</text></g>)}{series.map(s=><g key={s.key}><polyline points={s.points.map((p,i)=>x(i)+','+y(plot(s,p))).join(' ')} fill="none" stroke={s.color} strokeWidth="2.5"/>{s.points.map((p,i)=><circle key={i} cx={x(i)} cy={y(plot(s,p))} r="2.5" fill={s.color}><title>{s.name}: {fmt(p)}</title></circle>)}</g>)}{completeDates.map((d,i)=>(i===0||i===completeDates.length-1||i%Math.ceil(completeDates.length/6)===0)&&<text key={d} x={x(i)} y="170" textAnchor="middle" fontSize="10" fill="currentColor">{date(d.split(' / ')[1]!).slice(0,5)}</text>)}</svg><div className="flex flex-wrap justify-center gap-3 text-xs text-muted">{series.map(s=><span key={s.key}><span style={{color:s.color}}>●</span> {s.name}</span>)}</div></>:<div className="mt-3 min-h-[155px] border border-dashed border-line grid place-items-center text-center p-4 text-sm text-muted">Selecione canal, indicador e origem. A evolução requer pelo menos duas datas equivalentes.</div>}</section>
 <section className="card p-3 flex flex-col gap-2"><h2 className="font-bold flex gap-2 items-center"><Radar size={18}/>Radar BKT</h2><p className="text-sm text-muted">{active?active+' perfil(is) ativo(s) no cadastro.':'Nenhum perfil ativo cadastrado nesta seleção.'}</p>{growth!==null&&<p className="text-sm border-l-2 border-primary pl-3">O indicador próprio variou <b>{fmt(growth)}%</b> entre as últimas datas comparáveis.</p>}{competitors&&<p className="text-sm border-l-2 border-primary pl-3">Compare somente indicadores públicos da mesma rede, data e origem.</p>}<Button size="sm" onClick={onManage}>{competitors?'Gerenciar concorrentes':'Gerenciar perfis'}</Button></section></div>
 {competitors&&<section className="card p-3"><h2 className="font-bold mb-2">Comparativo de desempenho</h2><div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead className="bg-surface-2 text-muted"><tr>{['Perfil','Indicador · '+selectedMetric,'Crescimento','Última observação','Fonte'].map(h=><th className="p-2" key={h}>{h}</th>)}</tr></thead><tbody className="divide-y divide-line">{series.map(s=><tr key={s.key} className={s.scope==='proprio'?'bg-primary-soft':''}><td className="p-2 font-semibold">{s.name}</td><td className="p-2 num">{fmt(s.points.at(-1))}</td><td className="p-2 num">{grow(s)==null?'—':fmt(grow(s))+'%'}</td><td className="p-2">{last?date(last.split(' / ')[1]!):'—'}</td><td className="p-2">{chosenMethod==='api'?'API oficial':'Registro manual'}</td></tr>)}</tbody></table>{!series.length&&<p className="text-center text-xs text-muted py-3">Nenhum indicador público comparável nesta seleção.</p>}</div></section>}
 </div>;
}

export function BrandAudienceCards({rows,configured,onSelect}:{rows:DesignEntry[];configured:boolean;onSelect:(audience:string)=>void}){
 return <div className="grid gap-3 lg:grid-cols-2">{[{scope:'colaborador',title:'Portal de colaboradores',Icon:Users,caption:'Acervo restrito'},{scope:'externo',title:'Portal de clientes',Icon:Globe,caption:'Materiais externos'}].map(({scope,title,Icon,caption})=>{const items=rows.filter(r=>r.audience===scope);return <section className="card p-3" key={scope}><div className="flex items-center gap-3"><span className="rounded bg-primary-soft p-2 text-primary"><Icon size={23}/></span><div><div className="flex flex-wrap items-center gap-2"><b>{title}</b><Chip>{caption}</Chip></div><p className="text-xs text-muted">{scope==='colaborador'?'Materiais internos e identidade institucional':'Apresentações, catálogos e cases autorizados'}</p></div></div><div className="grid grid-cols-2 gap-2 mt-2"><div><b className="num text-xl">{items.length}</b><p className="text-xs text-muted">Materiais</p></div><div><b className="num text-xl">{items.filter(x=>x.state==='liberado').length}</b><p className="text-xs text-muted">Revisões liberadas</p></div></div><div className="flex justify-between gap-2 items-center border-t border-line mt-2 pt-2"><span className="text-xs text-muted">{configured?'Configuração disponível; confira a publicação abaixo.':'Ambiente externo não configurado'}</span><Button size="sm" onClick={()=>onSelect(scope)}>Ver materiais</Button></div></section>;})}</div>;
}

type BioPreviewRow=DesignEntry&{bioDetails?:{block:string;buttonLabel:string}|null};
type BioPreviewDraft={title:string;description:string;link:string;bioDetails?:{block:string;buttonLabel:string}|null;file:{name:string;mime:string;data:string}|null};
export function BioPreview({rows,draft,editingImage}:{rows:BioPreviewRow[];draft?:BioPreviewDraft|null;editingImage?:string}){
 const bio=rows.filter(r=>r.kind==='bio'&&r.state==='liberado').sort((a,b)=>a.position-b.position);
 const hero=bio.find(r=>r.bioDetails?.block==='destaque');
 const editingHero=draft?.bioDetails?.block==='destaque'||draft?.bioDetails?.block==='apresentacao';
 const featured=editingHero?draft:hero;
 const city=editingHero&&draft?.file?'data:'+draft.file.mime+';base64,'+draft.file.data:editingHero&&editingImage?editingImage:hero?.fileName?'/api/v1/marketing/studio/entries/'+hero.id+'/image':'/brand/bkt-bio-city-preview.jpg';
 return <section id="bio-phone-preview" className="rounded-lg bg-surface-2 p-3"><h2 className="font-bold mb-2 text-sm">Prévia em celular</h2><div className="mx-auto max-w-[310px] overflow-hidden rounded-[2rem] border-[7px] border-[#172a3e] bg-[#061b30] text-white shadow-lg"><div className="mx-auto h-1.5 w-14 rounded-full bg-white/30 my-3"/><div className="px-5 py-3"><img src="/brand/bkt-logo-white.png" alt="BKT" className="w-[104px] h-auto mb-5"/><div className="text-[23px] leading-tight font-bold">{featured?.title||'Tecnologia que sustenta o futuro de Sergipe'}</div><p className="text-xs text-[#bbd4e6] mt-2 mb-4">{featured?.description||'Conectividade, inovação e tecnologia para transformar negócios e cidades.'}</p><div className="rounded-lg bg-[#25cce9] px-3 py-2.5 text-center font-bold text-sm text-[#061b30]">{featured?.bioDetails?.buttonLabel||'Conheça a BKT'}</div></div><img className="w-full h-[144px] object-cover" src={city} alt="Imagem da cidade"/><div className="px-4 py-4 space-y-2">{bio.filter(r=>r!==hero).map(r=><div key={r.id} className="rounded-lg border border-white/25 bg-white/5 py-2.5 px-3 text-center font-semibold text-xs">{r.title}</div>)}{draft&&!editingHero&&<div className="rounded-lg border border-[#25cce9] bg-white/5 py-2.5 px-3 text-center font-semibold text-xs">{draft.title||'Novo bloco'}</div>}{!bio.length&&!draft&&<p className="text-xs text-[#bbd4e6] text-center">Os links liberados aparecem aqui.</p>}<div className="border-t border-white/20 pt-3 flex items-center justify-center gap-4 text-[#bbd4e6]"><Globe size={16}/><Mail size={16}/></div><p className="text-[10px] text-center text-[#bbd4e6]">BKT · Comunicação oficial</p></div></div><p className="text-xs text-muted mt-3">{draft?'Prévia da revisão em edição, não publicada.':'Prévia interna. Imagem e texto sugeridos até cadastrar e liberar o destaque.'}</p></section>;
}
