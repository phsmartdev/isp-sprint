import { BarChart3, CalendarDays, FileText, Globe, Hourglass, Layers, Mail, Radar, TrendingUp, Users, type LucideIcon } from 'lucide-react';
import type { MarketingClassification } from '@isp/domain';
import { Chip, Button } from '../../components/ui/primitives';
import type { DigitalRegistry } from './MarketingRegistry';

export type InsightMetric={id:string;channel:string;profile:string;scope:string;startOn:string;endOn:string;metric:string;basis:string;value:number;method:string};
export type DesignEntry={id:string;classification?:MarketingClassification|null;kind:string;state:string;title:string;description:string;channel:string;audience:string;scheduledOn:string|null;publishedOn:string|null;taskId:string|null;fileName:string|null;revision:number;position:number;updatedAt:string;link:string|null;approvalStage:string};
const fmt=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('pt-BR',{maximumFractionDigits:1});
const date=(d:string|null)=>d?d.slice(0,10).split('-').reverse().join('/'):'—';

export function DesignKpis({items}:{items:{label:string;value:string|number;note?:string;icon?:LucideIcon}[]}){
 return <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{items.map(({label,value,note,icon:Icon=BarChart3})=><div key={label} className="card p-3 flex gap-3 items-start min-w-0"><div className="shrink-0 rounded bg-primary-soft p-2 text-primary"><Icon size={19}/></div><div className="min-w-0"><div className="text-xs text-muted">{label}</div><div className="num text-xl font-bold text-ink">{value}</div>{note&&<p className="text-[11px] text-muted">{note}</p>}</div></div>)}</div>;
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
 const selectedMetric=metric||'seguidores';
 const filtered=relevant.filter(r=>r.metric===selectedMetric);
 const basisSet=[...new Set(filtered.map(r=>r.basis))],methodSet=[...new Set(filtered.map(r=>r.method))];
 const chosenBasis=basis|| (basisSet.length===1?basisSet[0]:'');
 const chosenMethod=method|| (methodSet.length===1?methodSet[0]:'');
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
 const max=Math.max(1,...series.flatMap(s=>s.points));const x=(i:number)=>48+620*i/Math.max(1,completeDates.length-1),y=(n:number)=>150-120*n/max;
 const last=completeDates.at(-1),prev=completeDates.at(-2);
 const own=series.filter(s=>s.scope==='proprio'),other=series.filter(s=>s.scope==='concorrente');
 // Only stock snapshots allow growth comparison. Totals across profiles are deliberately not treated as unique persons.
 const growth=last&&prev&&chosenBasis==='estoque'&&own.length===1&&groups.size<=8&&own[0]!.points.at(-2)!>0?(own[0]!.points.at(-1)!/own[0]!.points.at(-2)!-1)*100:null;
 const latest=last&&own.length===1&&groups.size<=8?own[0]!.points.at(-1):null;
 const active=(registry?.profiles??[]).filter(p=>p.active&&(!channel||p.channel===channel)&&registry?.entities.some(e=>e.id===p.entityId&&e.active&&e.scope===(competitors?'concorrente':'proprio'))).length;
 return <div className="space-y-3"><DesignKpis items={competitors?[{label:'Crescimento próprio',value:growth==null?'—':fmt(growth)+'%',icon:TrendingUp,note:'Entre as duas últimas datas comparáveis'},{label:'Indicador próprio',value:fmt(latest),icon:Users},{label:'Perfis concorrentes',value:registry?active:'—',icon:Globe},{label:'Perfis com dados comparáveis',value:last?other.length:'—',icon:BarChart3}]:[{label:'Indicador selecionado',value:fmt(latest),icon:Users,note:last?date(last.split(' / ')[1]!):'Selecione canal e indicador'},{label:'Variação',value:growth==null?'—':fmt(growth)+'%',icon:TrendingUp},{label:'Perfis cadastrados',value:registry?active:'—',icon:Globe},{label:'Observações comparáveis',value:observations.length||'—',icon:BarChart3}]}/>
 <div className="grid gap-3 xl:grid-cols-[2fr_1fr]"><section className="card p-4 min-w-0"><h2 className="font-bold flex items-center gap-2"><BarChart3 size={18}/>{competitors?'Evolução comparativa':'Evolução do indicador'}</h2><p className="text-xs text-muted mt-1">{selectedMetric} · {chosenBasis||'selecione a base'} · {chosenMethod==='api'?'API oficial':chosenMethod==='importado'?'Registro manual':'selecione a origem'}</p>{completeDates.length>1&&series.length>0?<>{groups.size>8&&<p className="text-xs text-muted mt-2">Exibindo até oito perfis. Filtre a marca para detalhar.</p>}<svg viewBox="0 0 690 185" role="img" aria-label="Evolução dos indicadores registrados" className="w-full h-auto mt-2">{[0,1,2,3,4].map(i=><g key={i}><line stroke="currentColor" opacity=".15" x1="48" x2="668" y1={y(max*i/4)} y2={y(max*i/4)}/><text fontSize="10" x="43" y={y(max*i/4)+3} textAnchor="end" fill="currentColor">{fmt(max*i/4)}</text></g>)}{series.map(s=><g key={s.key}><polyline points={s.points.map((p,i)=>x(i)+','+y(p)).join(' ')} fill="none" stroke={s.color} strokeWidth="2.5"/>{s.points.map((p,i)=><circle key={i} cx={x(i)} cy={y(p)} r="2.5" fill={s.color}><title>{s.name}: {fmt(p)}</title></circle>)}</g>)}{completeDates.map((d,i)=>(i===0||i===completeDates.length-1||i%Math.ceil(completeDates.length/6)===0)&&<text key={d} x={x(i)} y="170" textAnchor="middle" fontSize="10" fill="currentColor">{date(d.split(' / ')[1]!).slice(0,5)}</text>)}</svg><div className="flex flex-wrap justify-center gap-3 text-xs text-muted">{series.map(s=><span key={s.key}><span style={{color:s.color}}>●</span> {s.name}</span>)}</div></>:<div className="mt-3 min-h-[170px] border border-dashed border-line grid place-items-center text-center p-4 text-sm text-muted">Selecione canal, indicador e origem. A evolução requer pelo menos duas datas equivalentes.</div>}</section>
 <section className="card p-4 flex flex-col gap-4"><h2 className="font-bold flex gap-2 items-center"><Radar size={18}/>Radar BKT</h2><p className="text-sm text-muted">{active?active+' perfil(is) ativo(s) no cadastro.':'Nenhum perfil ativo cadastrado nesta seleção.'}</p>{growth!==null&&<p className="text-sm border-l-2 border-primary pl-3">A audiência própria variou <b>{fmt(growth)}%</b> entre as últimas datas comparáveis.</p>}{competitors&&<p className="text-sm border-l-2 border-primary pl-3">Compare somente indicadores públicos da mesma rede, data e origem.</p>}<Button size="sm" onClick={onManage}>{competitors?'Gerenciar concorrentes':'Gerenciar perfis'}</Button></section></div></div>;
}

export function BrandAudienceCards({rows,configured,onSelect}:{rows:DesignEntry[];configured:boolean;onSelect:(audience:string)=>void}){
 return <div className="grid gap-3 lg:grid-cols-2">{[{scope:'colaborador',title:'Portal de colaboradores',Icon:Users,caption:'Acervo restrito'},{scope:'externo',title:'Portal de clientes',Icon:Globe,caption:'Materiais externos'}].map(({scope,title,Icon,caption})=>{const items=rows.filter(r=>r.audience===scope);return <section className="card p-4" key={scope}><div className="flex items-center gap-3"><span className="rounded bg-primary-soft p-2 text-primary"><Icon size={23}/></span><div><div className="flex flex-wrap items-center gap-2"><b>{title}</b><Chip>{caption}</Chip></div><p className="text-xs text-muted">{scope==='colaborador'?'Materiais internos e identidade institucional':'Apresentações, catálogos e cases autorizados'}</p></div></div><div className="grid grid-cols-2 gap-2 mt-4"><div><b className="num text-xl">{items.length}</b><p className="text-xs text-muted">Materiais</p></div><div><b className="num text-xl">{items.filter(x=>x.state==='liberado').length}</b><p className="text-xs text-muted">Revisões liberadas</p></div></div><div className="flex justify-between gap-2 items-center border-t border-line mt-3 pt-3"><span className="text-xs text-muted">{configured?'Configuração disponível; confira a publicação abaixo.':'Ambiente externo não configurado'}</span><Button size="sm" onClick={()=>onSelect(scope)}>Ver materiais</Button></div></section>;})}</div>;
}

export function BioPreview({rows}:{rows:DesignEntry[]}){
 return <section className="card p-4"><h2 className="font-bold mb-3">Prévia · links liberados</h2><div className="mx-auto max-w-[310px] rounded-[2rem] border-[7px] border-[#172a3e] bg-[#082234] p-4 text-white shadow"><div className="mx-auto h-1.5 w-14 rounded-full bg-white/30 mb-4"/><div className="text-lg font-bold tracking-wide">BKT</div><div className="my-5 text-2xl leading-tight font-bold">Conecte-se com a BKT</div><div className="space-y-2">{rows.filter(r=>r.kind==='bio'&&r.state==='liberado').sort((a,b)=>a.position-b.position).map(r=><div key={r.id} className="rounded-md border border-white/30 bg-white/10 p-3 text-center font-semibold text-sm">{r.title}</div>)}{!rows.some(r=>r.kind==='bio'&&r.state==='liberado')&&<p className="text-sm text-white/70">Nenhum link liberado.</p>}</div><div className="flex items-center justify-center mt-8 gap-3 text-white/70"><Globe size={17}/><Mail size={17}/></div></div><p className="text-xs text-muted mt-3">Prévia interna, sem publicar no portal externo.</p></section>;
}
