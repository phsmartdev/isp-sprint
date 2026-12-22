import { useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { CalendarDays, CheckCircle2, Clock, ExternalLink, Hourglass, Layers, ListChecks, Plus, Settings, Target, User, X } from 'lucide-react';
import { MarketingPageHeader } from '../MarketingPageHeader';
import { ChannelIcon, Dot, FilterSelect, Kpis, MonthNav, OutlineButton, STATUS, StatusChip, Tabs, addMonth, channelNames, localDay, longDate, monthLabel, shortDate, type Person, type StudioEntry, type StudioTask } from './shared';

const WEEK = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
type View = 'month' | 'week' | 'list';

export function EditorialCalendar({ rows, loaded, owners = [], tasks = [], canTasks = true, onNew, onOpen }: { rows: StudioEntry[]; loaded: boolean; owners?: Person[]; tasks?: StudioTask[]; canTasks?: boolean; onNew: (day?: string) => void; onOpen?: (id: string) => void }) {
  const [month, setMonth] = useState(() => localDay().slice(0, 7)), [week, setWeek] = useState(() => { const d = new Date(); return Math.floor(((new Date(d.getFullYear(), d.getMonth(), 1).getDay() + 6) % 7 + d.getDate() - 1) / 7); });
  const [view, setView] = useState<View>('month'), [channel, setChannel] = useState(''), [owner, setOwner] = useState(''), [status, setStatus] = useState(''), [unlinked, setUnlinked] = useState(false);
  const year = Number(month.slice(0, 4)), m = Number(month.slice(5, 7)), count = new Date(year, m, 0).getDate(), offset = (new Date(year, m - 1, 1).getDay() + 6) % 7, weeks = Math.ceil((offset + count) / 7);
  const weeksOf = (k: string) => { const y = Number(k.slice(0, 4)), n = Number(k.slice(5, 7)); return Math.ceil(((new Date(y, n - 1, 1).getDay() + 6) % 7 + new Date(y, n, 0).getDate()) / 7); };
  const step = (n: number) => {
    if (view === 'week' && week + n >= 0 && week + n < weeks) return setWeek(week + n);
    const next = addMonth(month, n); setMonth(next); setWeek(view === 'week' && n < 0 ? weeksOf(next) - 1 : 0);
  };
  const match = (r: StudioEntry) => (!channel || r.channel === channel) && (!owner || r.ownerId === owner) && (!status || r.state === status);
  const inMonth = rows.filter((r) => r.scheduledOn?.startsWith(month) && match(r)), undated = rows.filter((r) => !r.scheduledOn && r.state !== 'revogado' && match(r));
  const n = (f: (r: StudioEntry) => boolean) => (loaded ? inMonth.filter(f).length : '—');
  const upcoming = rows.filter((r) => r.scheduledOn && r.scheduledOn >= localDay() && !['publicado', 'revogado'].includes(r.state) && match(r)).sort((a, b) => a.scheduledOn!.localeCompare(b.scheduledOn!)).slice(0, 4);
  const pending = rows.filter((r) => r.state === 'revisao' && match(r)).sort((a, b) => (a.scheduledOn ?? '9').localeCompare(b.scheduledOn ?? '9'));
  const noSprint = [...inMonth, ...undated].filter((r) => !r.taskId);
  const task = (r: StudioEntry) => tasks.find((t) => t.id === r.taskId);
  const listed = (unlinked ? noSprint : [...inMonth, ...undated]);
  const title = monthLabel(month) + (view === 'week' ? ` · Semana ${week + 1}` : '');
  const cells = Array.from({ length: view === 'week' ? 7 : weeks * 7 }, (_, i) => { const day = i + (view === 'week' ? week * 7 : 0) - offset + 1; return day > 0 && day <= count ? `${month}-${String(day).padStart(2, '0')}` : null; });

  return (
    <div className="space-y-4">
      <MarketingPageHeader title="Calendário editorial" subtitle="Planeje a comunicação da BKT e acompanhe as entregas da sprint." actions={<div className="flex flex-wrap items-center gap-x-6 gap-y-2"><MonthNav month={month} onChange={(v) => { setMonth(v); setWeek(0); }} onStep={step} /><OutlineButton icon={<Plus size={18} />} onClick={() => onNew()}>Conteúdo</OutlineButton></div>} />
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-line">
        <Tabs items={([['month', 'Mês'], ['week', 'Semana'], ['list', 'Lista']] as const).map(([id, label]) => ({ label, active: view === id, onClick: () => { setView(id); setUnlinked(false); if (id === 'week' && month !== localDay().slice(0, 7)) setWeek(0); } }))} />
        <div className="grid w-full gap-3 pb-1.5 sm:grid-cols-3 lg:w-auto lg:grid-cols-[250px_260px_220px]">
          <FilterSelect icon={Layers} aria-label="Filtrar canal do calendário" value={channel} onChange={(e) => setChannel(e.target.value)}><option value="">Todos os canais</option>{Object.entries(channelNames).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</FilterSelect>
          <FilterSelect icon={User} aria-label="Responsável pelo calendário" value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">Todos os responsáveis</option>{owners.filter((u) => rows.some((r) => r.ownerId === u.id)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</FilterSelect>
          <FilterSelect icon={Target} aria-label="Status do calendário" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Status</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</FilterSelect>
        </div>
      </div>
      <Kpis items={[{ label: 'Planejados', value: n(() => true), icon: CalendarDays }, { label: 'Em produção', value: n((r) => ['rascunho', 'ajustes'].includes(r.state)), icon: Settings }, { label: 'Aguardando aprovação', value: n((r) => r.state === 'revisao'), icon: Hourglass }, { label: 'Publicados', value: n((r) => r.state === 'publicado'), icon: CheckCircle2 }]} />
      <div className="grid gap-3.5 xl:grid-cols-[minmax(0,2.3fr)_minmax(300px,1fr)]">
        <section className="card p-3.5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 px-1.5 pt-0.5">
            <h2 className="flex items-center gap-3 text-xl font-bold text-ink"><CalendarDays size={23} aria-hidden />{title}</h2>
            <ul className="flex flex-wrap gap-x-7 gap-y-1 text-[13px] text-ink" aria-label="Legenda">{[['publicado', 'Aprovado (publicado)'], ['revisao', 'Em aprovação'], ['rascunho', 'Planejado']].map(([s, l]) => <li key={s} className="flex items-center gap-2"><Dot state={s!} className="!h-2.5 !w-2.5" />{l}</li>)}</ul>
          </div>
          {view !== 'list' ? (
            <div className="scroll-thin overflow-x-auto"><div className="grid min-w-[760px] grid-cols-7 border-l border-t border-line">
              {WEEK.map((d) => <div key={d} className="border-b border-r border-line bg-surface-2/60 py-1.5 text-center text-[13px] font-semibold text-ink">{d}</div>)}
              {cells.map((date, i) => (
                <div key={date ?? 'x' + i} className={clsx('group relative border-b border-r border-line p-1.5', view === 'week' ? 'min-h-[260px]' : 'min-h-[88px]', date === localDay() && 'bg-primary-soft/60')}>
                  {date && <><div className="flex h-5 items-center justify-between"><span className={clsx('num text-[15px] text-ink', date === localDay() && 'font-bold text-primary-text')}>{Number(date.slice(8))}</span><button type="button" aria-label={`Novo conteúdo em ${longDate(date)}`} onClick={() => onNew(date)} className="p-0.5 text-primary-text opacity-0 hover:bg-primary-soft focus:opacity-100 group-hover:opacity-100"><Plus size={15} /></button></div>
                    {inMonth.filter((r) => r.scheduledOn === date).map((r) => <button type="button" key={r.id} onClick={() => onOpen?.(r.id)} title={`${r.title} · ${channelNames[r.channel] ?? r.channel} · ${STATUS[r.state]?.label ?? r.state}`} lang="pt-BR" className="relative mt-1 flex w-full items-center gap-1.5 bg-surface-2 py-1.5 pl-1.5 pr-3.5 text-left text-[11.5px] leading-tight text-ink hover:bg-primary-soft"><ChannelIcon channel={r.channel} size={18} /><span className="line-clamp-2 min-w-0 flex-1 hyphens-auto [overflow-wrap:break-word]">{r.title}</span><Dot state={r.state} className="absolute right-1.5 top-1.5 !h-[7px] !w-[7px]" /></button>)}</>}
                </div>
              ))}
            </div></div>
          ) : (
            <div>{unlinked && <p className="mb-2 flex items-center gap-2 bg-primary-soft px-3 py-2 text-sm text-ink">Só conteúdos sem vínculo com sprint<button type="button" aria-label="Mostrar todos" onClick={() => setUnlinked(false)}><X size={16} /></button></p>}
              <div className="divide-y divide-line border-t border-line">{listed.map((r) => <button type="button" key={r.id} onClick={() => onOpen?.(r.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-2 py-3 text-left text-sm hover:bg-surface-2"><span className="num w-32 text-muted">{r.scheduledOn ? longDate(r.scheduledOn) : 'Sem data'}</span><ChannelIcon channel={r.channel} /><span className="min-w-[160px] flex-1 font-semibold text-ink">{r.title}</span><span className="text-muted">{owners.find((u) => u.id === r.ownerId)?.name}</span><StatusChip state={r.state} /></button>)}</div>
              {!listed.length && <p className="py-8 text-center text-sm text-muted">Nenhum conteúdo nesta seleção.</p>}</div>
          )}
        </section>
        <aside className="grid content-start gap-3.5 md:grid-cols-2 xl:grid-cols-1">
          <section className="card p-4"><h2 className="flex items-center gap-3 border-b border-line pb-3 text-lg font-bold text-ink"><Layers size={23} aria-hidden />Próximas entregas</h2>
            <ul className="divide-y divide-line">{upcoming.map((r) => { const t = task(r); return <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 px-1 py-2.5"><div className="min-w-0 flex-1 space-y-1 text-sm text-ink"><p className="text-[15px] font-semibold">{longDate(r.scheduledOn!)}</p><button type="button" onClick={() => onOpen?.(r.id)} className="flex items-center gap-2.5 text-left hover:underline"><ChannelIcon channel={r.channel} />{r.title}</button><p className="text-muted">{t ? <>Sprint: <Link to={`/marketing/quadro?tarefa=${t.id}`} className="inline-flex items-center gap-1.5 text-primary-text hover:underline">MKT-{t.code}{t.sprint ? ` · ${t.sprint}` : ''}<ExternalLink size={15} /></Link></> : r.taskId ? 'Vinculado a uma tarefa' : 'Sem vínculo com sprint'}</p></div><StatusChip state={r.state} /></li>; })}</ul>
            {!upcoming.length && <p className="py-5 text-sm text-muted">Nada agendado de hoje em diante.</p>}</section>
          <section className="card p-4"><h2 className="flex items-center gap-3 border-b border-line pb-3 text-lg font-bold text-ink"><Clock size={23} aria-hidden />Aguardando aprovação</h2>
            <ul className="divide-y divide-line">{pending.slice(0, 5).map((r) => <li key={r.id} className="flex items-center gap-3 px-1 py-2.5 text-sm text-ink"><ChannelIcon channel={r.channel} /><span className="min-w-0 flex-1 truncate" title={r.title}>{r.title}</span><span className="whitespace-nowrap text-muted">{r.scheduledOn ? shortDate(r.scheduledOn) : 'Sem data'}</span><Dot state={r.state} /><Link to={`/marketing/studio?tab=review&entry=${r.id}`} aria-label={`Revisar ${r.title}`} className="text-primary-text"><ExternalLink size={19} /></Link></li>)}</ul>
            {pending.length > 5 && <Link to="/marketing/studio?tab=review" className="mt-3 block text-sm font-semibold text-primary-text">Ver os {pending.length}</Link>}
            {!pending.length && <p className="py-5 text-sm text-muted">Nenhum conteúdo aguardando decisão.</p>}</section>
        </aside>
      </div>
      <div className="card flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3"><ListChecks size={25} aria-hidden className="text-ink" /><h2 className="mr-auto text-lg font-bold text-ink">Sem vínculo com sprint</h2>
        <button type="button" disabled={!loaded || !noSprint.length} onClick={() => { setView('list'); setUnlinked(true); }} className="bg-primary-soft px-3 py-1 text-sm text-ink enabled:hover:underline"><span className="num">{loaded ? noSprint.length : '—'}</span> {noSprint.length === 1 ? 'conteúdo' : 'conteúdos'}</button>
        {canTasks && <><span aria-hidden className="h-5 w-px bg-line-strong" /><Link to="/marketing/quadro" className="flex items-center gap-3 text-[15px] text-primary-text hover:underline">Ver tarefas<ExternalLink size={19} /></Link></>}</div>
    </div>
  );
}
