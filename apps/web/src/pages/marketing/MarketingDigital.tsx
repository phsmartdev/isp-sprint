import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, CalendarDays, Globe, ChevronLeft, ChevronRight } from 'lucide-react';
import { MKT_COLUMN_LABELS } from '@isp/domain';
import { useAuth } from '../../auth/AuthProvider';
import { api } from '../../lib/api';
import { PageHeader } from '../../components/layout/PageHeader';
import { Button } from '../../components/ui/primitives';
import { TrafficPanel, WordpressPanel, type Traffic, type Wordpress } from '../ContextualHome';

type DigitalData = {traffic:Traffic;wordpress:Wordpress};
const labels:Record<string,string>={ready:'Dados recebidos',waiting:'Aguardando coleta',error:'Coleta indisponível',not_configured:'Não conectado',loading:'Consultando'};
const number=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('pt-BR');
export function DigitalMarketingPage() {
  const {me,feature}=useAuth();
  const [tab,setTab]=useState<'overview'|'channels'|'content'>('overview');
  const query=useQuery({queryKey:['marketing','digital',me?.user.id],queryFn:()=>api<DigitalData>('/marketing/digital'),staleTime:5*60_000,retry:false});
  const sources=useQuery({queryKey:['marketing','channel-status',me?.user.id],queryFn:()=>api<{channel:string;status:string;last:string|null}[]>('/marketing/studio/channel-status'),enabled:tab==='channels'&&feature('marketing.studio'),retry:false,staleTime:60000});
  const fallback={status:query.isError?'error' as const:'loading' as const};
  const traffic:Traffic=query.data?.traffic??fallback, wordpress:Wordpress=query.data?.wordpress??fallback;
  return <div>
    <PageHeader icon={<BarChart3/>} title="Inteligência Digital" subtitle="Presença digital e desempenho dos conteúdos da BKT" actions={<Button loading={query.isFetching} onClick={()=>void query.refetch()}>Consultar dados</Button>}/>
    <div className="mb-4 flex flex-wrap gap-2 border-b border-line" role="tablist" aria-label="Inteligência Digital">
      {([['overview','Visão geral'],['channels','Canais'],['content','Conteúdos']] as const).map(([id,label])=><button key={id} role="tab" aria-selected={tab===id} onClick={()=>setTab(id)} className={'px-4 py-3 border-b-2 text-sm font-semibold '+(tab===id?'border-primary text-primary':'border-transparent text-muted')}>{label}</button>)}
    </div>
    {tab==='overview'&&<div className="space-y-4"><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {[['Sessões · 30 dias',traffic.status==='ready'?number(traffic.sessions):'—'],['Usuários ativos · 30 dias',traffic.status==='ready'?number(traffic.users):'—'],['Artigos no site',wordpress.status==='ready'?number(wordpress.total):'—'],['Cases no site',wordpress.status==='ready'?number(wordpress.caseTotal):'—']].map(([label,value])=><section key={label} className="card p-4"><div className="text-sm text-muted">{label}</div><div className="num mt-2 text-2xl font-bold text-ink">{value}</div></section>)}
    </div><div className="grid gap-4 xl:grid-cols-2"><TrafficPanel traffic={traffic}/><WordpressPanel wordpress={wordpress} compact/></div></div>}
    {tab==='channels'&&<section className="card p-4"><h2 className="mb-4 text-lg font-bold text-ink">Fontes de dados</h2><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b border-line text-muted"><tr><th className="p-3">Canal</th><th className="p-3">Situação</th><th className="p-3">Última consulta</th></tr></thead><tbody className="divide-y divide-line">
      {([{name:'WordPress',data:wordpress},{name:'Google Analytics 4',data:traffic}]).map(({name,data})=><tr key={name}><td className="p-3 font-semibold text-ink"><Globe size={16} className="mr-2 inline"/>{name}</td><td className="p-3">{labels[data.status]}</td><td className="p-3">{'updatedAt' in data&&data.updatedAt?new Date(data.updatedAt).toLocaleString('pt-BR',{timeZone:'America/Maceio'}):'—'}</td></tr>)}
      {Object.entries({search_console:'Search Console',instagram:'Instagram',linkedin:'LinkedIn',youtube:'YouTube',tiktok:'TikTok',spotify:'Spotify',newsletter:'Newsletter'}).map(([channel,name])=>{const source=sources.data?.find(x=>x.channel===channel);return <tr key={channel}><td className="p-3 text-ink">{name}</td><td className="p-3 text-muted">{source?(source.status==='stale'?'Dados desatualizados':labels[source.status]??'Indisponível'):sources.isLoading?'Consultando':'Status indisponível'}</td><td className="p-3">{source?.last?new Date(source.last).toLocaleString('pt-BR',{timeZone:'America/Maceio'}):'—'}</td></tr>})}
    </tbody></table></div><p className="mt-4 text-xs text-muted">As consultas usam cache de até 15 minutos. Métricas ausentes não são tratadas como zero.</p></section>}
    {tab==='content'&&<WordpressPanel wordpress={wordpress}/>}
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
