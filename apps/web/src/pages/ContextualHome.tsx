
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { HOME_LABELS, type HomeModel } from '@isp/domain';
import { ArrowRight, CalendarDays, ClipboardList, HeartPulse, Users, AlertTriangle, BarChart3, Mail, Globe, Target, Wallet, Smartphone } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { api, qs } from '../lib/api';
import { fmtBRL, fmtLongDate } from '../lib/format';
import { Button, ErrorState, LoadingRows, Chip } from '../components/ui/primitives';
import { InstallDialog } from '../gestao-mobile/InstallDialog';

type Context = { primary: HomeModel; available: HomeModel[]; isCsm: boolean; finance: boolean };
type Summary = { accounts: number; contracts: number; health: number | null; critical: number; renewals: number; late: number; acvCents: number | null };
type Account = { id: string; name: string; health: number | null; risk: string | null; consumption: number | null; stakeholderStatus: string; nps: number | null; next: string | null; late: number };
type Task = { id: string; title: string; date: string | null; contactId?: string | null };
type Cs = { model: 'sucesso_cliente'; mine: Summary; overall: Summary | null; accounts: Account[]; priorities: Task[] };
type Unavailable = { status: 'not_configured' | 'error' | 'loading'; updatedAt?: string };
export type Traffic = { status: 'ready' | 'waiting'; sessions: number | null; users: number | null; pageViews: number | null; engagementRate: number | null; delta: number | null; daily: { date: string; sessions: number }[]; channels: { name: string; sessions: number }[]; partial: boolean; updatedAt: string } | Unavailable;
export type Wordpress = { articlesStatus: 'ready'|'error'; casesStatus: 'ready'|'error'; caseTotal: number|null; cases: {id:number;title:string;date:string;link:string}[]; status: 'ready'; total: number | null; posts: { id: number; title: string; date: string; link: string }[]; updatedAt: string } | Unavailable;
type Marketing = { model: 'marketing'; abm: { counts: { status: string; count: number }[]; upcoming: { id: string; name: string; step: string | null; date: string | null }[] } | null; sprint: { current: { id: string; name: string; endOn: string } | null; total: number; done: number; late: number; tasks: Task[] } | null; traffic: null; newsletter: null };
type General = { model: 'geral'; tasks: Task[] };
const dash = (v: number | null) => v === null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const dateLabel = (x: string | null) => x ? x.slice(0,10).split('-').reverse().join('/') : '—';

function Panel({ title, icon, link, children }: { title: string; icon: ReactNode; link?: { to: string; label: string }; children: ReactNode }) {
  return <section className="card p-4 min-w-0"><div className="flex items-center justify-between gap-2 mb-4"><h2 className="flex items-center gap-2 text-md font-bold text-ink">{icon}{title}</h2>{link && <Link className="flex items-center gap-1 text-sm font-semibold text-primary" to={link.to}>{link.label}<ArrowRight size={15}/></Link>}</div>{children}</section>;
}
function Metric({ icon, label, value, note }: { icon: ReactNode; label: string; value: ReactNode; note?: string }) {
  return <div className="card flex min-w-0 items-center gap-3 p-4"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary-soft text-primary">{icon}</span><div className="min-w-0"><div className="num text-xl leading-tight font-bold text-ink break-words">{value}</div><div className="text-sm text-text">{label}</div>{note && <div className="text-xs text-muted">{note}</div>}</div></div>;
}
function Tasks({ tasks, to }: { tasks: Task[]; to: (t: Task) => string }) {
  return tasks.length ? <ul className="divide-y divide-line">{tasks.map(t => <li key={t.id}><Link to={to(t)} className="flex items-center justify-between gap-3 py-3 text-sm text-ink hover:text-primary"><span className="flex items-center gap-2"><CalendarDays size={16} className="text-muted shrink-0"/>{t.title}</span><span className="shrink-0 text-xs text-muted">{dateLabel(t.date)}</span></Link></li>)}</ul> : <p className="py-5 text-sm text-muted">Nenhuma tarefa pendente nesta visão.</p>;
}
function CSHome({ data, context }: { data: Cs; context: Context }) {
  const [filter,setFilter] = useState('all');
  const [overall,setOverall] = useState(false);
  const a=data.mine;
  const kpis=overall && data.overall ? data.overall : a;
  const name = context.isCsm ? 'Minha carteira' : 'Carteira autorizada';
  const accounts = filter === 'risk' ? data.accounts.filter(x => x.risk === 'critica' || (x.health !== null && x.health < 50)) : filter === 'late' ? data.accounts.filter(x => x.late > 0) : data.accounts;
  return <div className="space-y-4">
    <div className="card flex flex-wrap items-center gap-3 px-4 py-3 text-sm text-ink"><Users size={18} className="text-primary"/><b>{name}:</b> {a.accounts} contas · {a.contracts} contratos{data.overall && <><span className="mx-2 text-muted">|</span><b>Visão geral autorizada:</b> {data.overall.accounts} contas · Health Score {dash(data.overall.health)}</>}</div>
    {data.overall && <div className="flex justify-end gap-2">{[[false,'Minha carteira'],[true,'Visão geral']].map(([v,label])=><button key={String(v)} type="button" aria-pressed={overall===v} onClick={()=>setOverall(v===true)} className={`rounded-md border px-3 py-1.5 text-sm ${overall===v?'border-primary bg-primary-soft font-semibold text-primary':'border-line text-text'}`}>{label}</button>)}</div>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <Metric icon={<Wallet size={22}/>} value={!context.finance ? 'Oculto' : kpis.acvCents === null ? '—' : fmtBRL(kpis.acvCents)} label={overall ? "Carteira autorizada" : "Carteira gerenciada"} note="Valor anual dos contratos ativos"/>
      <Metric icon={<HeartPulse size={22}/>} value={dash(kpis.health)} label="Health Score médio"/>
      <Metric icon={<Users size={22}/>} value={kpis.critical} label="Contas em atenção"/>
      <Metric icon={<AlertTriangle size={22}/>} value={kpis.late} label="Contas com ação vencida"/>
      <Metric icon={<CalendarDays size={22}/>} value={kpis.renewals} label="Renovações em 30 dias"/>
    </div>
    <Panel title={name+' de clientes'} icon={<Users size={20}/>} link={{to:'/sucesso',label:'Ver carteira completa'}}>
      <div className="flex flex-wrap gap-2 mb-3"><span className="sr-only">Filtrar contas</span>{[['all','Todas'],['risk','Em risco'],['late','Ações vencidas']].map(([key,label])=><button key={key} type="button" aria-pressed={filter===key} onClick={()=>setFilter(key!)} className={`rounded-md border px-3 py-1.5 text-sm ${filter===key?'border-primary bg-primary-soft font-semibold text-primary':'border-line text-text'}`}>{label}</button>)}</div>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b border-line text-ink"><tr>{['Conta','Health Score','Consumo contratual','Stakeholders','NPS (-100 a +100)','Próximo contato'].map(x=><th key={x} className="px-2 py-2 whitespace-nowrap">{x}</th>)}</tr></thead><tbody className="divide-y divide-line">{accounts.map(x=><tr key={x.id}><td className="px-2 py-3"><Link className="font-semibold text-primary" to={`/sucesso/contas/${x.id}`}>{x.name}</Link></td><td className="px-2 py-3 whitespace-nowrap"><b>{dash(x.health)}</b> {x.health===null?'':<Chip tone={x.health<50?'red':x.health<70?'orange':'green'}>{x.health<50?'Crítico':x.health<70?'Atenção':'Saudável'}</Chip>}</td><td className="px-2 py-3 min-w-[140px]">{x.consumption===null?'—':<div className="flex items-center gap-2"><span>{dash(x.consumption)}%</span><span className="h-1.5 flex-1 rounded-full bg-surface-2"><span className="block h-full rounded-full bg-primary" style={{width:`${Math.max(0,Math.min(100,x.consumption))}%`}}/></span></div>}</td><td className="px-2 py-3">{x.stakeholderStatus}</td><td className="px-2 py-3">{dash(x.nps)}</td><td className="px-2 py-3 whitespace-nowrap">{dateLabel(x.next)}</td></tr>)}</tbody></table></div>
      {!accounts.length && <p className="py-5 text-center text-sm text-muted">Nenhuma conta nesta visão.</p>}
      <p className="mt-3 text-xs text-muted">Exibindo {accounts.length} contas prioritárias de {a.accounts}.</p>
    </Panel>
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Minha agenda de hoje" icon={<CalendarDays size={20}/>}><Tasks tasks={data.priorities} to={t=>t.contactId?`/sucesso/contas/${t.contactId}`:'/sucesso'}/></Panel>
      <Panel title="Atenção da carteira" icon={<AlertTriangle size={20}/>}><ul className="divide-y divide-line text-sm">{[[a.critical,'Contas em atenção'],[a.late,'Contas com acompanhamento vencido'],[a.renewals,'Renovações próximas']].map(([n,l])=><li key={l} className="flex items-center gap-3 py-3"><span className="rounded-full bg-primary-soft px-3 py-1 font-bold text-primary num">{n}</span>{l}</li>)}</ul></Panel>
    </div>
  </div>;
}
export function TrafficPanel({ traffic }: { traffic: Traffic }) {
  const ready = traffic.status === 'ready';
  if (!ready) return <Panel title="Tráfego do site — GA4" icon={<Globe size={20}/>}><p className="text-sm text-muted py-4">{traffic.status==='loading'?'Consultando o GA4…':traffic.status==='waiting'?'GA4 conectado. Aguardando os primeiros dados.':traffic.status==='error'?'Não foi possível consultar o GA4. Confira a conexão nas configurações.':'GA4 ainda não conectado.'}</p></Panel>;
  const max=Math.max(1,...traffic.daily.map(x=>x.sessions));
  return <Panel title="Tráfego do site — GA4" icon={<Globe size={20}/>}>
    <p className="text-xs text-muted mb-3">Últimos 30 dias completos · comparação com os 30 anteriores{traffic.partial?' · dados sujeitos a limitação do GA4':''}</p>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 mb-5">{[['Sessões',dash(traffic.sessions)],['Usuários ativos',dash(traffic.users)],['Visualizações',dash(traffic.pageViews)],['Taxa de engajamento',traffic.engagementRate===null?'—':dash(traffic.engagementRate)+'%']].map(([label,value])=><div key={label}><b className="num text-lg text-ink">{value}</b><p className="text-xs text-muted">{label}</p></div>)}</div>
    {traffic.daily.length > 0 && <div role="img" aria-label="Sessões diárias no período" className="flex h-28 items-end gap-1 border-b border-line pb-1">{traffic.daily.map(day=><div key={day.date} title={dateLabel(day.date)+': '+dash(day.sessions)+' sessões'} className="min-w-0 flex-1 bg-primary/70 rounded-t-sm" style={{height:`${Math.max(1,100*day.sessions/max)}%`}}/>)}</div>}
    <div className="flex justify-between text-xs text-muted mt-1">{traffic.daily.length>0&&<><span>{dateLabel(traffic.daily[0]!.date)}</span><span>{dateLabel(traffic.daily[traffic.daily.length-1]!.date)}</span></>}</div>
    {traffic.channels.length>0 && <><h3 className="text-sm font-semibold mt-4 mb-1 text-ink">Sessões por canal</h3><ul className="divide-y divide-line text-sm">{traffic.channels.map(c=><li key={c.name} className="flex justify-between gap-2 py-1.5"><span>{c.name}</span><b className="num">{dash(c.sessions)}</b></li>)}</ul></>}
  </Panel>;
}
export function WordpressPanel({ wordpress, compact = false }: { wordpress: Wordpress; compact?: boolean }) {
  return <Panel title="Conteúdo do WordPress" icon={<ClipboardList size={20}/>}>
    {wordpress.status==='ready' ? <>{[
      {label:'Artigos',items:wordpress.posts,total:wordpress.total,status:wordpress.articlesStatus},
      {label:'Cases',items:wordpress.cases,total:wordpress.caseTotal,status:wordpress.casesStatus},
    ].map(group=><div key={group.label} className="mb-4"><h3 className="text-sm font-semibold text-ink">{group.label}{group.total!==null?' · '+group.total:''}</h3>
    {group.status==='error'?<p className="text-sm text-muted py-2">Coleta indisponível.</p>:<><ul className="divide-y divide-line">{group.items.slice(0,compact?5:20).map(p=><li key={p.id} className="flex justify-between gap-2 py-3 text-sm"><a href={p.link} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary">{p.title}</a><span className="text-xs text-muted whitespace-nowrap">{dateLabel(p.date)}</span></li>)}</ul>{!group.items.length&&<p className="text-sm text-muted py-2">Nenhum conteúdo recebido.</p>}</>}</div>)}</>:<p className="text-sm text-muted py-4">{wordpress.status==='loading'?'Consultando o WordPress…':wordpress.status==='error'?'API pública do WordPress indisponível. Confira a integração.':'WordPress ainda não conectado.'}</p>}
  </Panel>;
}
function MarketingHome({ data }: { data: Marketing }) {
  const {me,feature}=useAuth();
  const digitalEnabled=feature('marketing.digital');
  const digital=useQuery({enabled:digitalEnabled,queryKey:['home-digital',me?.user.id],queryFn:()=>api<{traffic:Traffic;wordpress:Wordpress}>('/home/digital'),staleTime:5*60_000,retry:false});
  const traffic:Traffic=digital.data?.traffic??{status:digital.isError?'error':'loading'};
  const wordpress:Wordpress=digital.data?.wordpress??{status:digital.isError?'error':'loading'};
  const total = data.abm?.counts.reduce((sum,x)=>sum+x.count,0) ?? 0;
  const pct = data.sprint?.total ? Math.round(100*data.sprint.done/data.sprint.total) : null;
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {data.abm && <Metric icon={<Target size={22}/>} label="Contas-alvo ABM" value={total}/>}
      {data.sprint && <Metric icon={<BarChart3 size={22}/>} label="Entregas da sprint" value={pct===null?'—':`${pct}%`} note={`${data.sprint.done} de ${data.sprint.total} tarefas`}/>}
      {digitalEnabled&&<Metric icon={<Globe size={22}/>} label="Tráfego do site (sessões)" value={traffic.status==='ready'?dash(traffic.sessions):'—'} note={traffic.status==='ready'?(traffic.delta===null?'Últimos 30 dias completos':`${traffic.delta>=0?'+':''}${dash(traffic.delta)}% vs período anterior`):traffic.status==='loading'?'Consultando…':traffic.status==='waiting'?'Aguardando coleta':traffic.status==='error'?'Consulta indisponível':'Fonte não conectada'}/>}
      {digitalEnabled&&<Metric icon={<Mail size={22}/>} label="Inscritos na newsletter" value="—" note="Plataforma não definida"/>}
    </div>
    {data.sprint && <><Link to="/quadro/marketing" className="card flex items-center gap-4 bg-primary-soft p-5 text-primary"><ClipboardList size={30}/><div className="flex-1"><h2 className="font-bold text-lg">Quadro de Marketing</h2><p className="text-sm">Planejamento e execução da sprint</p></div><ArrowRight/></Link>
    <Panel title="Próximas tarefas" icon={<ClipboardList size={20}/>} link={{to:'/quadro/marketing',label:'Ver todas'}}><Tasks tasks={data.sprint.tasks} to={t=>`/marketing/quadro?tarefa=${t.id}`}/></Panel></>}
    <div className="grid gap-4 lg:grid-cols-2">
      {data.abm && <Panel title="Contas estratégicas — ABM" icon={<Target size={20}/>} link={{to:'/abm',label:'Ver todas'}}><ul className="divide-y divide-line">{data.abm.upcoming.map(x=><li key={x.id} className="py-3"><Link to={`/abm/contas/${x.id}`} className="font-semibold text-primary text-sm">{x.name}</Link><p className="text-xs text-muted">{x.step || 'Próximo passo não definido'} · {dateLabel(x.date)}</p></li>)}</ul>{!data.abm.upcoming.length && <p className="text-sm text-muted py-4">Nenhum próximo passo registrado.</p>}</Panel>}
      {data.sprint && <Panel title="Sprint atual" icon={<BarChart3 size={20}/>} link={{to:'/quadro/marketing',label:'Ver detalhes'}}>{data.sprint.current?<><p className="font-semibold text-ink">{data.sprint.current.name}</p><p className="text-sm mt-2">{data.sprint.done} de {data.sprint.total} concluídas</p><div className="my-3 h-2 rounded-full bg-surface-2"><div className="h-full rounded-full bg-primary" style={{width:`${pct??0}%`}}/></div><div className="flex justify-between text-sm py-2 border-t border-line"><span>Pendentes</span><b>{data.sprint.total-data.sprint.done}</b></div><div className="flex justify-between text-sm py-2 border-t border-line"><span>Atrasadas</span><b>{data.sprint.late}</b></div></>:<p className="py-3 text-sm text-muted">Nenhuma sprint aberta.</p>}</Panel>}
    </div>
    {digitalEnabled&&<div className="grid gap-4 lg:grid-cols-2"><TrafficPanel traffic={traffic}/><WordpressPanel wordpress={wordpress} compact/></div>}
  </div>;
}
function Area({ model, context }: { model: Exclude<HomeModel,'comercial'>; context: Context }) {
  const {me} = useAuth();
  const q = useQuery({queryKey:['home-area',me?.user.id,model],queryFn:()=>api<Cs|Marketing|General>(`/home/area${qs({model})}`),staleTime:15_000});
  return <div className="w-full"><header className="mb-5 flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-[1.65rem] font-bold leading-tight text-ink">Olá, {me?.user.name.split(' ')[0]}!</h1><p className="text-md text-muted mt-0.5">{model==='sucesso_cliente'?'Sua carteira e prioridades de hoje.':model==='marketing'?'Resumo da sua operação de Marketing.':'Suas prioridades de trabalho.'}</p></div><p className="text-sm text-muted first-letter:uppercase">{fmtLongDate(new Date())}</p></header>
    {q.isError ? <ErrorState error={q.error} onRetry={()=>q.refetch()}/> : !q.data ? <LoadingRows rows={5}/> : q.data.model==='sucesso_cliente' ? <CSHome data={q.data} context={context}/> : q.data.model==='marketing' ? <MarketingHome data={q.data}/> : <Panel title="Minhas atividades" icon={<ClipboardList size={20}/>}><Tasks tasks={q.data.tasks} to={t=>t.contactId?`/customers/${t.contactId}`:'/activities'}/></Panel>}
  </div>;
}
export function ContextualHome({ commercial }: { commercial: ReactNode }) {
  const { me } = useAuth();
  const q = useQuery({queryKey:['home-context',me?.user.id], queryFn:()=>api<Context>('/home/context'), staleTime:15_000, enabled:!!me});
  const [selected,setSelected] = useState<HomeModel|null>(null);
  if (q.isError) return <ErrorState error={q.error} onRetry={()=>q.refetch()}/>;
  if (!q.data) return <LoadingRows rows={5}/>;
  const ctx=q.data;
  if (!ctx.available.length) return <p className="card p-5 text-sm text-muted">Seu perfil não possui acesso ao Início.</p>;
  const model=selected && ctx.available.includes(selected) ? selected : ctx.primary;
  return <>{me?.mobile?.eligible && <MobileCard />}{ctx.available.length>1 && <div className="mb-4 flex justify-end"><label className="flex items-center gap-2 text-sm text-muted">Home<select value={model} onChange={e=>setSelected(e.target.value as HomeModel)} className="rounded-md border border-line bg-surface px-3 py-2 text-ink">{ctx.available.map(x=><option key={x} value={x}>{HOME_LABELS[x]}</option>)}</select></label></div>}{model==='comercial'?commercial:<Area key={model} model={model} context={ctx}/>}</>;
}

/** "Acessar no celular" (ADR-148): só para Gestão, Direção e Administrador; dispensável neste navegador. */
function MobileCard() {
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem('gm.homeCard') === '0'; } catch { return false; } });
  if (hidden) return null;
  return (
    <div className="card mb-4 flex flex-wrap items-center gap-3 p-4">
      <Smartphone className="h-5 w-5 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1"><p className="font-semibold text-ink">RevOps Gestão no celular</p><p className="text-sm text-muted">Exceções, resultados, setores, chamados e decisões em uma tela de bolso.</p></div>
      <Button onClick={() => setOpen(true)}>Acessar no celular</Button>
      <button type="button" className="text-sm text-muted underline" onClick={() => { try { localStorage.setItem('gm.homeCard', '0'); } catch { /* sem armazenamento */ } setHidden(true); }}>Agora não</button>
      {open && <InstallDialog onClose={() => setOpen(false)} />}
    </div>
  );
}
