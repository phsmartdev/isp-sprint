import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, CalendarDays, Globe, ChevronLeft, ChevronRight, Users, Eye, MousePointerClick, Layers, MessageSquare, RefreshCw, Radar } from 'lucide-react';
import { MKT_COLUMN_LABELS, MARKETING_PILLARS, MARKETING_FORMATS } from '@isp/domain';
import { useAuth } from '../../auth/AuthProvider';
import { api } from '../../lib/api';
import { PageHeader } from '../../components/layout/PageHeader';
import { Button, Chip, Input, Select } from '../../components/ui/primitives';
import { WordpressPanel, type Traffic, type Wordpress } from '../ContextualHome';

import { MarketingPageHeader } from './MarketingPageHeader';
import { DesignKpis, type DesignEntry } from './MarketingDesignPanels';
import { latestObservation } from './digitalOverviewMetrics';
import type { DigitalRegistry } from './MarketingRegistry';

function DigitalContent({entries,wordpress,loading,failed,studio}:{entries:DesignEntry[];wordpress:Wordpress;loading:boolean;failed:boolean;studio:boolean}){
 const [channel,setChannel]=useState(''),[search,setSearch]=useState(''),[month,setMonth]=useState(''),[pillar,setPillar]=useState('');
 const rows=entries.filter(r=>r.kind==='editorial'&&r.state==='publicado');
 const list=rows.filter(r=>(!channel||r.channel===channel)&&(!month||r.publishedOn?.startsWith(month))&&(!pillar||r.classification?.kind==='editorial'&&r.classification.pillar===pillar)&&(!search||r.title.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR'))));
 const groups=Object.entries(MARKETING_PILLARS).map(([key,label])=>({key,label,count:list.filter(r=>r.classification?.kind==='editorial'&&r.classification.pillar===key).length})).filter(g=>g.count>0).sort((a,b)=>b.count-a.count);
 const formats=Object.entries(MARKETING_FORMATS).map(([key,label])=>({key,label,count:list.filter(r=>r.classification?.kind==='editorial'&&r.classification.format===key).length})).filter(g=>g.count>0).sort((a,b)=>b.count-a.count);
 return <div className="space-y-3">{studio&&<><div className="card p-2 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_1.4fr_auto] gap-2 items-center"><Select aria-label="Canal de conteúdo" className="!h-9 !py-1" value={channel} onChange={e=>setChannel(e.target.value)}><option value="">Todos os canais</option>{Object.entries(channels).map(([k,label])=><option key={k} value={k}>{label}</option>)}</Select><Select aria-label="Pilar editorial" className="!h-9 !py-1" value={pillar} onChange={e=>setPillar(e.target.value)}><option value="">Todos os pilares</option>{Object.entries(MARKETING_PILLARS).map(([k,label])=><option key={k} value={k}>{label}</option>)}</Select><Input aria-label="Mês de publicação" className="!h-9 !py-1" type="month" value={month} onChange={e=>setMonth(e.target.value)}/><Input aria-label="Buscar conteúdo" className="!h-9 !py-1" placeholder="Buscar conteúdo" value={search} onChange={e=>setSearch(e.target.value)}/><Link className="text-sm font-semibold text-primary ml-auto" to="/marketing/studio?tab=editorial">+ Conteúdo</Link></div>
 <DesignKpis items={[{label:'Conteúdos publicados',value:loading||failed?'—':list.length,icon:Layers},{label:'Engajamento por conteúdo',value:'—',note:'Fonte por publicação não disponível',icon:MessageSquare},{label:'Cliques por conteúdo',value:'—',note:'Fonte por publicação não disponível',icon:MousePointerClick},{label:'Vinculados ao quadro',value:loading||failed?'—':list.filter(r=>r.taskId).length,icon:CalendarDays}]}/>
 <div className="grid gap-3 xl:grid-cols-2"><section className="card p-4"><h2 className="font-bold">Desempenho por pilar editorial</h2><div className="space-y-3 mt-4">{groups.map(g=><div key={g.key} className="flex gap-3 items-center text-sm"><span className="w-24">{g.label}</span><div className="h-2 flex-1 bg-surface-2 rounded"><div className="h-full bg-primary rounded" style={{width:(100*g.count/Math.max(1,list.length))+'%'}}/></div><b>{g.count}</b></div>)}{!groups.length&&<p className="text-sm text-muted">Nenhuma publicação registrada nesta seleção.</p>}</div></section><section className="card p-4"><h2 className="font-bold">Formatos publicados</h2><table className="w-full text-sm mt-3 text-left"><thead className="bg-surface-2 text-muted"><tr><th className="p-2">Formato</th><th className="p-2">Publicações</th></tr></thead><tbody className="divide-y divide-line">{formats.map(f=><tr key={f.key}><td className="p-2">{f.label}</td><td className="p-2 num">{f.count}</td></tr>)}</tbody></table>{!formats.length&&<p className="text-sm text-muted mt-3">Nenhum conteúdo classificado nesta seleção.</p>}</section></div>
 <section className="card p-4"><h2 className="font-bold mb-3">Conteúdos publicados</h2>{failed?<p role="alert" className="text-sm text-danger">Não foi possível carregar publicações.</p>:loading?<p className="text-sm text-muted">Carregando…</p>:<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-surface-2 text-muted"><tr>{['Conteúdo','Canal','Pilar / formato','Data de publicação','Tarefa','Situação','Ações'].map(h=><th key={h} className="p-2 whitespace-nowrap">{h}</th>)}</tr></thead><tbody className="divide-y divide-line">{list.map(r=><tr key={r.id}><td className="p-2 font-semibold">{r.title}</td><td className="p-2">{channels[r.channel]??r.channel}</td><td className="p-2">{r.classification?.kind==='editorial'?MARKETING_PILLARS[r.classification.pillar]+' · '+MARKETING_FORMATS[r.classification.format]:'—'}</td><td className="p-2">{r.publishedOn?dateLabel(r.publishedOn):'—'}</td><td className="p-2">{r.taskId?'Vinculada':'—'}</td><td className="p-2"><Chip tone="green">Publicado</Chip></td><td className="p-2">{r.link?<a href={r.link} target="_blank" rel="noopener noreferrer" className="text-primary">Ver publicação</a>:'—'}</td></tr>)}</tbody></table>{!list.length&&<p className="text-sm text-center text-muted py-4">Nenhum conteúdo nesta seleção.</p>}</div>}</section></>}
 <WordpressPanel wordpress={wordpress}/></div>;
}
type DigitalData = {traffic:Traffic;wordpress:Wordpress};
const labels:Record<string,string>={ready:'Dados recebidos',waiting:'Aguardando coleta',error:'Coleta indisponível',not_configured:'Não conectado',loading:'Consultando'};
const number=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('pt-BR');
type MetricRow={channel:string;profile:string;scope:string;metric:string;basis:string;startOn:string;endOn:string;value:number;method:string};
const channels:Record<string,string>={instagram:'Instagram',facebook:'Facebook',linkedin:'LinkedIn',youtube:'YouTube',tiktok:'TikTok',spotify:'Spotify',wordpress:'WordPress',ga4:'GA4',search_console:'Search Console',newsletter:'Newsletter'};
const dateLabel=(s:string)=>s.slice(0,10).split('-').reverse().join('/');
function DailyEvolution({traffic}:{traffic:Traffic}){
 const rows=traffic.status==='ready'?traffic.daily:[];
 const max=Math.max(1,...rows.map(r=>r.sessions));
 const x=(i:number)=>48+i*620/Math.max(1,rows.length-1), y=(n:number)=>170-140*n/max;
 return <section className="card p-3 min-w-0"><h2 className="font-bold flex gap-2 items-center text-ink"><BarChart3 size={17}/> Evolução digital</h2><p className="text-xs text-muted mt-1">Sessões diárias no site · Google Analytics 4</p>
 {rows.length?<><div className="mt-2 overflow-hidden"><svg viewBox="0 0 690 205" preserveAspectRatio="none" className="w-full h-[182px]" role="img" aria-label="Evolução das sessões no site">
 {[0,1,2,3,4].map(i=><g key={i}><line x1={48} x2={668} y1={y(max*i/4)} y2={y(max*i/4)} stroke="currentColor" opacity=".12"/><text x={41} y={y(max*i/4)+4} textAnchor="end" fill="currentColor" fontSize="11">{number(Math.round(max*i/4))}</text></g>)}
 <polyline points={rows.map((r,i)=>x(i)+','+y(r.sessions)).join(' ')} fill="none" stroke="#477cab" strokeWidth="2.5" strokeLinejoin="round"/>
 {rows.map((r,i)=><circle key={r.date} cx={x(i)} cy={y(r.sessions)} r="2.5" fill="#477cab"><title>{dateLabel(r.date)}: {number(r.sessions)}</title></circle>)}
 {rows.map((r,i)=>(i===0||i===rows.length-1||i%7===0&&i<rows.length-3)&&<text key={r.date} x={x(i)} y="191" textAnchor="middle" fill="currentColor" fontSize="10">{dateLabel(r.date).slice(0,5)}</text>)}
 </svg></div><div className="text-xs text-muted text-center">● Sessões no site{traffic.status==='ready'&&traffic.partial?' · dados sujeitos a limitação da fonte':''}</div></>:<div className="min-h-[160px] flex items-center justify-center text-sm text-muted border border-dashed border-line mt-4">{traffic.status==='ready'?'Sem série diária disponível':labels[traffic.status]}</div>}</section>;
}
export function DigitalMarketingPage() {
  const {me,feature,can}=useAuth();
  const [params,setParams]=useSearchParams();const tab=params.get('tab')==='content'?'content':'overview';const setTab=(id:'overview'|'content')=>setParams(id==='content'?{tab:id}:{});
  const studio=feature('marketing.studio'),key=['marketing','studio',me?.user.id];
  const query=useQuery({queryKey:['marketing','digital',me?.user.id],queryFn:()=>api<DigitalData>('/marketing/digital'),staleTime:5*60_000,retry:false});
  const sources=useQuery({queryKey:['marketing','channel-status',me?.user.id],queryFn:()=>api<{channel:string;status:string;last:string|null}[]>('/marketing/studio/channel-status'),enabled:studio,retry:false,staleTime:60000});
  const metrics=useQuery({queryKey:[...key,'metrics'],queryFn:()=>api<MetricRow[]>('/marketing/studio/metrics'),enabled:studio,retry:false});
  const entries=useQuery({queryKey:[...key,'entries'],queryFn:()=>api<DesignEntry[]>('/marketing/studio/entries'),enabled:studio&&tab==='content',retry:false});
  const registry=useQuery({queryKey:[...key,'registry'],queryFn:()=>api<DigitalRegistry>('/marketing/studio/registry'),enabled:studio,retry:false});
  const fallback={status:query.isError?'error' as const:'loading' as const};
  const traffic:Traffic=query.data?.traffic??fallback, wordpress:Wordpress=query.data?.wordpress??fallback;
  const own=(metrics.data??[]).filter(r=>r.scope==='proprio').map(r=>{const profile=registry.data?.profiles.find(p=>p.channel===r.channel&&(p.id===r.profile||p.profileId===r.profile));return profile?{...r,profile:profile.id}:r;});
  const latest=(names:string[],basis:string,channel?:string)=>{
    const obs=latestObservation(own,names,basis,channel);
    return {...obs,note:obs.endOn?(obs.startOn===obs.endOn?dateLabel(obs.endOn):dateLabel(obs.startOn!)+'–'+dateLabel(obs.endOn))+' · '+obs.profiles+' perfil(is)'+(obs.manual?' · inclui registro manual':' · API'):'Sem dados'};
  };
  const audience=latest(['seguidores','inscritos'],'estoque'), impressions=latest(['impressoes'],'periodo'), posts=latest(['publicacoes'],'periodo'), clicks=latest(['cliques'],'periodo');
  const cards=[
    {label:'Audiência',value:number(audience.value),note:audience.note+' · não são pessoas únicas',Icon:Users},
    {label:'Impressões',value:number(impressions.value),note:impressions.note,Icon:Eye},
    {label:'Engajamento · site',value:traffic.status==='ready'&&traffic.engagementRate!==null?number(traffic.engagementRate)+'%':'—',note:'GA4 · últimos 30 dias',Icon:MessageSquare},
    {label:'Sessões no site',value:traffic.status==='ready'?number(traffic.sessions):'—',note:'GA4 · últimos 30 dias',Icon:Globe},
    {label:'Publicações no período',value:number(posts.value),note:posts.note,Icon:Layers},
    {label:'Cliques de interesse',value:number(clicks.value),note:clicks.note,Icon:MousePointerClick},
  ];
  const syncing=query.isFetching||sources.isFetching||metrics.isFetching||registry.isFetching;
  const refresh=()=>{void query.refetch();if(studio){void sources.refetch();void metrics.refetch();void registry.refetch();if(tab==='content')void entries.refetch();}};
  const configured=sources.data?.filter(x=>x.status!=='not_configured')??[];
  const attention=configured.filter(x=>x.status!=='ready');
  return <div className="space-y-3">
    <MarketingPageHeader title="Visão Geral · Inteligência Digital" subtitle="Presença digital em todas as redes sociais, site e canais de busca" actions={<div className="flex flex-wrap items-center gap-2"><span className="text-xs text-muted">Últimos 30 dias completos · GA4</span><Button variant="primary" icon={<RefreshCw size={16}/>} loading={syncing} onClick={refresh}>Atualizar dados</Button></div>}/>
    <div className="flex flex-wrap gap-1 border-b border-line" aria-label="Inteligência Digital">
      <button onClick={()=>setTab('overview')} aria-pressed={tab==='overview'} className={'px-3 py-2 border-b-2 text-sm font-semibold '+(tab==='overview'?'border-primary text-primary':'border-transparent text-muted')}>Visão geral</button>
      {studio&&<Link className="px-3 py-2 text-sm font-semibold text-muted hover:text-primary" to="/marketing/studio?tab=metrics">Canais</Link>}
      <button onClick={()=>setTab('content')} aria-pressed={tab==='content'} className={'px-3 py-2 border-b-2 text-sm font-semibold '+(tab==='content'?'border-primary text-primary':'border-transparent text-muted')}>Conteúdos</button>
      {studio&&<><Link className="px-3 py-2 text-sm font-semibold text-muted hover:text-primary" to="/marketing/studio?tab=competitors">Concorrentes</Link><Link className="px-3 py-2 text-sm font-semibold text-muted hover:text-primary" to="/marketing/studio?tab=bio">Link na Bio</Link></>}
    </div>
    {tab==='overview'&&<>
      {(query.isError||metrics.isError||sources.isError)&&<p role="alert" className="text-sm text-danger">Algumas fontes não puderam ser consultadas. Dados ausentes não são considerados zero.</p>}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-6">{cards.map(({label,value,note,Icon})=><section key={label} className="card px-3 py-2 min-w-0"><div className="flex items-center gap-2 text-xs text-muted leading-tight"><Icon size={17} className="text-primary shrink-0"/>{label}</div><div className="num mt-1 text-[1.45rem] leading-tight font-bold text-ink">{value}</div><div className="mt-1 text-[10px] leading-tight text-muted">{note}</div></section>)}</div>
      <section className="card p-4 space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-bold text-ink">Redes sociais</h2><p className="text-xs text-muted">Indicadores próprios mais recentes de cada plataforma. Cada métrica mantém sua base e data.</p></div>{can('configuracoes','total')&&<Link to="/settings/integrations#social-integrations" className="text-primary text-sm font-semibold">Conectar redes →</Link>}</div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{['instagram','facebook','linkedin','youtube','tiktok','spotify'].map(channel=>{
        const source=sources.data?.find(x=>x.channel===channel);
        const status=source?.status??(sources.isError?'error':sources.isLoading?'loading':'not_configured');
        const audience=latest(['seguidores','inscritos'],'estoque',channel);
        const content=latest([channel==='spotify'?'episodios':'publicacoes'],'acumulado',channel);
        const views=latest(['visualizacoes'],'acumulado',channel);
        const likes=latest(['curtidas'],'acumulado',channel);
        const impressions=latest(['impressoes'],'periodo',channel);
        const reach=latest(['alcance'],'periodo',channel);
        const posts=latest(['publicacoes'],'periodo',channel);
        const indicators=[{label:channel==='youtube'?'Inscritos':'Seguidores',obs:audience},{label:channel==='spotify'?'Episódios no catálogo':'Publicações acumuladas',obs:content},{label:'Visualizações acumuladas',obs:views},{label:'Curtidas acumuladas',obs:likes},{label:'Impressões no período',obs:impressions},{label:'Alcance no período',obs:reach},{label:'Publicações no período',obs:posts}].filter(x=>x.obs.value!==null);
        const profileCount=new Set(own.filter(r=>r.channel===channel).map(r=>r.profile)).size;
        return <article key={channel} className="border border-line rounded p-3 space-y-2"><div className="flex justify-between items-center gap-2"><h3 className="font-bold">{channels[channel]}</h3><Chip tone={status==='ready'?'green':status==='error'||status==='stale'?'orange':'neutral'}>{status==='stale'?'Desatualizado':labels[status]??'Indisponível'}</Chip></div><p className="text-xs text-muted">{profileCount?profileCount+' perfil(is) com indicadores':status==='not_configured'?'Sem conexão oficial ou dados':'Aguardando indicadores'}</p>{indicators.length?<dl className="space-y-2">{indicators.map(({label,obs})=><div key={label} className="flex items-baseline justify-between gap-3"><dt className="text-xs text-muted">{label}<span className="block text-[10px]">{obs.note}</span></dt><dd className="num text-lg font-bold">{number(obs.value)}</dd></div>)}</dl>:<p className="text-sm text-muted py-2">— Sem indicadores disponíveis</p>}{studio&&<Link className="text-sm font-semibold text-primary" to={'/marketing/studio?tab=metrics&channel='+channel}>Ver canal →</Link>}</article>;
      })}</div></section>
      <div className="grid gap-3 xl:grid-cols-[2fr_1fr]"><DailyEvolution traffic={traffic}/><section className="card p-3 flex flex-col gap-3"><h2 className="font-bold text-ink flex items-center gap-2"><Radar size={18}/> Radar BKT</h2>
      <ul className="space-y-2 text-xs">{traffic.status==='ready'&&traffic.delta!==null&&<li className="border-l-2 border-primary pl-3">Sessões no site: <b>{traffic.delta>0?'+':''}{number(traffic.delta)}%</b> em relação aos 30 dias anteriores.</li>}{studio&&sources.isSuccess&&<li className="border-l-2 border-primary pl-3">{configured.length} fontes sociais ou de busca configuradas; {attention.length} precisam de atenção ou primeira coleta.</li>}{wordpress.status==='ready'&&<li className="border-l-2 border-primary pl-3">{number(wordpress.total)} artigos e {number(wordpress.caseTotal)} cases no site.</li>}{!own.length&&<li className="text-muted">Conecte as redes em Configurações → Integrações para receber indicadores. Dados manuais também podem ser registrados em Canais.</li>}</ul>
      {studio&&<Link to="/marketing/studio?tab=metrics" className="mt-auto text-sm font-semibold text-primary">Acompanhar canais e recomendações →</Link>}{feature('marketing.quadro')&&<Link to="/marketing/quadro" className="text-sm font-semibold text-primary">Abrir quadro de marketing →</Link>}</section></div>
      <section className="card p-3"><div className="flex justify-between items-center gap-2 mb-2"><h2 className="font-bold text-ink">Resumo de todas as fontes</h2>{studio&&<Link to="/marketing/studio?tab=metrics" className="text-sm font-semibold text-primary">Ver canais</Link>}</div><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-surface-2 text-muted"><tr>{['Canal','Publicações · período','Audiência · última data','Impressões · período','Última coleta','Situação'].map(n=><th key={n} className="px-3 py-1.5 whitespace-nowrap">{n}</th>)}</tr></thead><tbody className="divide-y divide-line">{Object.entries(channels).map(([channel,name])=>{
      const source=sources.data?.find(x=>x.channel===channel);
      const data=channel==='ga4'?traffic:channel==='wordpress'?wordpress:null;
      const status=data?.status??source?.status??(sources.isError?'error':sources.isLoading?'loading':'not_configured');
      const last=data&&'updatedAt'in data?data.updatedAt:source?.last;
      const pub=latest(['publicacoes'],'periodo',channel),aud=latest(['seguidores','inscritos'],'estoque',channel),imp=latest(['impressoes'],'periodo',channel);
      return <tr key={channel}><td className="px-3 py-1.5 font-semibold text-ink">{name}</td>{[pub,aud,imp].map((r,i)=><td key={i} className="px-3 py-1.5 num" title={r.note}>{number(r.value)}</td>)}<td className="px-3 py-1.5 whitespace-nowrap text-muted text-xs">{last?new Date(last).toLocaleString('pt-BR',{timeZone:'America/Maceio'}):'—'}</td><td className="px-3 py-1.5 whitespace-nowrap"><Chip tone={status==='ready'?'green':status==='error'||status==='stale'?'orange':'neutral'}>{status==='stale'?'Desatualizado':labels[status]??'Indisponível'}</Chip></td></tr>;
      })}</tbody></table></div><p className="text-xs text-muted mt-3">Cada indicador usa a última data ou janela disponível da fonte; datas diferentes não são somadas. Valores ausentes: —.</p></section>
    </>}
    {tab==='content'&&<DigitalContent entries={entries.data??[]} wordpress={wordpress} loading={entries.isLoading} failed={entries.isError} studio={studio}/>}
  </div>;
}

type Task={id:string;title:string;dueOn:string|null;column:string;code:number};
function monthKey(date:Date) {return date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0');}
export function EditorialCalendarPage() {
  const {me}=useAuth();
  const [month,setMonth]=useState(()=>monthKey(new Date()));
  const [year,m]=month.split('-').map(Number) as [number,number];
  const first=new Date(year,m-1,1), count=new Date(year,m,0).getDate(), offset=(first.getDay()+6)%7;
  const query=useQuery({queryKey:['marketing','calendar',me?.user.id,month],queryFn:()=>api<{tasks:Task[];truncated:boolean}>('/marketing/quadro/calendario?month='+month),retry:false});
  const shift=(delta:number)=>setMonth(monthKey(new Date(year,m-1+delta,1)));
  const columns=MKT_COLUMN_LABELS as Record<string,string>;
  return <div><PageHeader icon={<CalendarDays/>} title="Calendário de Marketing" subtitle="Prazos das tarefas do quadro — não são datas de publicação" actions={<Link to="/marketing/quadro" className="text-sm font-semibold text-primary">Abrir quadro de tarefas</Link>}/>
    <section className="card p-4"><div className="mb-4 flex items-center justify-between gap-2"><h2 className="text-lg font-bold capitalize text-ink">{first.toLocaleDateString('pt-BR',{month:'long',year:'numeric'})}</h2><div className="flex items-center gap-3"><button type="button" aria-label="Mês anterior" onClick={()=>shift(-1)}><ChevronLeft/></button><button type="button" className="text-sm font-semibold text-primary" onClick={()=>setMonth(monthKey(new Date()))}>Hoje</button><button type="button" aria-label="Próximo mês" onClick={()=>shift(1)}><ChevronRight/></button></div></div>
    {query.isError?<p role="alert" className="p-4 text-muted">Não foi possível carregar as tarefas. <button className="text-primary" onClick={()=>void query.refetch()}>Tentar novamente</button></p>:query.isLoading?<p className="p-4 text-muted">Carregando tarefas…</p>:<><div className="overflow-x-auto"><div className="grid min-w-[640px] grid-cols-7 gap-px border border-line bg-surface-2">
      {['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'].map(day=><div key={day} className="bg-surface p-2 text-center text-xs font-semibold text-muted">{day}</div>)}
      {Array.from({length:Math.ceil((count+offset)/7)*7},(_,i)=>{const day=i-offset+1; const key=month+'-'+String(day).padStart(2,'0'); const valid=day>0&&day<=count; const tasks=valid?(query.data?.tasks??[]).filter(task=>task.dueOn===key):[]; return <div key={i} className="min-h-[110px] bg-surface p-2">{valid&&<><div className="mb-2 text-xs font-semibold text-muted">{day}</div>{tasks.map(t=><Link key={t.id} to={'/marketing/quadro?tarefa='+t.id} className="mb-1 block break-words rounded border border-line bg-primary-soft p-2 text-xs text-ink"><span className="block font-semibold">{t.title}</span><span className="text-muted">MKT-{t.code} · {columns[t.column]??t.column}</span></Link>)}</>}</div>;})}
    </div></div><p className="mt-3 text-xs text-muted">{query.data?.truncated?'Exibindo as primeiras 500 tarefas do mês.':(query.data?.tasks.length??0)+' tarefas com prazo no mês.'}</p></>}
    </section></div>;
}
