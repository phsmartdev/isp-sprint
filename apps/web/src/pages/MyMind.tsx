/**
 * MyMind (ADR-096): timeline mensal privada de gestão. Só existe para a pessoa autorizada pela identidade;
 * para qualquer outra a rota mostra "página não encontrada".
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams, Link } from 'react-router-dom';
import clsx from 'clsx';
import { Brain, ChevronLeft, ChevronRight, ExternalLink, FileDown, GanttChart, GitCompare, Link2, List, Paperclip, Plus, Rows3, Star, X } from 'lucide-react';
import {
  MYMIND_CATEGORIES, MYMIND_CRITICALITY, MYMIND_LINK_KINDS, MYMIND_SPHERES, MYMIND_STATUS, MYMIND_UPDATE_KINDS, mymindLabel, mymindShiftCycle,
} from '@isp/domain';
import { api, ApiError } from '../lib/api';
import { fmtDate, fmtDateTime } from '../lib/format';
import { PageHeader } from '../components/layout/PageHeader';
import { Drawer } from '../components/ui/overlay';
import { Button, Chip, EmptyState, ErrorState, FormField, Input, LoadingRows, Select, Textarea, type Tone } from '../components/ui/primitives';
import { CaptureDrawer, SnapshotCard } from '../features/mymind/CaptureDrawer';
import { fileToBase64, useMyMindAccess, type MmEvent, type MmItem, type MmTimeline, type Snapshot } from '../features/mymind/api';

const CAT_TONE: Record<string, Tone> = { problema: 'red', risco: 'orange', ganho: 'green', decisao: 'blue', aprendizado: 'purple', marco: 'sky', oportunidade: 'green', intervencao: 'yellow', compromisso: 'blue', percepcao: 'neutral', reflexao: 'purple', observacao: 'neutral' };
const CAT_DOT: Record<string, string> = { red: 'bg-danger', orange: 'bg-[#F08A24]', green: 'bg-[#22A55B]', blue: 'bg-primary', purple: 'bg-purple', sky: 'bg-[#1F7DB8]', yellow: 'bg-[#D9A400]', neutral: 'bg-muted' };
const STATUS_TONE: Record<string, Tone> = { aberto: 'orange', acompanhando: 'blue', resolvido: 'green', arquivado: 'neutral' };
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const cycleLabel = (c: string) => `${MONTHS[Number(c.slice(5, 7)) - 1]} de ${c.slice(0, 4)}`;
const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** semana (segunda a domingo) de uma data AAAA-MM-DD */
function weekOf(day: string) {
  const d = new Date(`${day}T12:00:00Z`);
  const mon = new Date(d); mon.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  const sun = new Date(mon); sun.setUTCDate(mon.getUTCDate() + 6);
  const f = (x: Date) => x.toISOString().slice(0, 10);
  return { key: f(mon), label: `Semana de ${fmtDate(f(mon))} a ${fmtDate(f(sun))}` };
}

type Filters = { q: string; category: string; sphere: string; status: string; module: string; watching: boolean; special: '' | 'carried' | 'overdue' | 'pending' };
const EMPTY: Filters = { q: '', category: '', sphere: '', status: '', module: '', watching: false, special: '' };

export function MyMindPage() {
  const access = useMyMindAccess();
  if (access.isLoading) return <LoadingRows rows={6} />;
  if (!access.data) return <EmptyState title="Página não encontrada" description="O endereço não existe ou você não tem acesso." />;
  return <MyMindTimeline />;
}

function MyMindTimeline() {
  const [sp, setSp] = useSearchParams();
  const [cycle, setCycle] = useState<string | null>(null);
  const [f, setF] = useState<Filters>(EMPTY);
  const [view, setView] = useState<'visual' | 'timeline' | 'lista'>('timeline');
  const [capture, setCapture] = useState(false);
  const openId = sp.get('mmOpen');
  const setOpen = (id: string | null) => { const n = new URLSearchParams(sp); if (id) n.set('mmOpen', id); else n.delete('mmOpen'); setSp(n, { replace: true }); };

  const qs = new URLSearchParams();
  if (cycle) qs.set('cycle', cycle);
  if (f.q.trim()) qs.set('q', f.q.trim());
  for (const k of ['category', 'sphere', 'status', 'module'] as const) if (f[k]) qs.set(k, f[k]);
  if (f.watching) qs.set('watching', '1');
  const tl = useQuery({ queryKey: ['mymind', 'events', qs.toString()], queryFn: () => api<MmTimeline>(`/mymind/events?${qs}`), placeholderData: (p) => p });
  const cur = cycle ?? tl.data?.cycle ?? '';
  const items = useMemo(() => (tl.data?.items ?? []).filter((i) => (f.special === 'carried' ? i.carried : f.special === 'overdue' ? i.overdue : f.special === 'pending' ? ['aberto', 'acompanhando'].includes(i.status) : true)), [tl.data, f.special]);
  const carried = items.filter((i) => i.carried);
  const ofMonth = items.filter((i) => !i.carried);
  const weeks = useMemo(() => {
    const m = new Map<string, { label: string; days: Map<string, MmItem[]> }>();
    for (const i of ofMonth) {
      const w = weekOf(i.occurredOn);
      if (!m.has(w.key)) m.set(w.key, { label: w.label, days: new Map() });
      const days = m.get(w.key)!.days;
      days.set(i.occurredOn, [...(days.get(i.occurredOn) ?? []), i]);
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [ofMonth]);
  const k = tl.data?.kpis;
  const kpi = (label: string, n: number | undefined, on: boolean, apply: () => void, tone = 'text-ink') => (
    <button onClick={apply} className={clsx('flex min-w-[104px] flex-col rounded-md border px-3 py-2 text-left transition-colors', on ? 'border-primary bg-primary-soft' : 'border-line bg-surface hover:border-line-strong')}>
      <span className={clsx('text-xl font-bold', tone)}>{n ?? '—'}</span><span className="text-xs text-muted">{label}</span>
    </button>
  );
  const toggle = (patch: Partial<Filters>, on: boolean) => setF(on ? EMPTY : { ...EMPTY, q: f.q, ...patch });
  const active = JSON.stringify(f) !== JSON.stringify(EMPTY);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader icon={<Brain className="h-6 w-6" />} title="MyMind" subtitle="Sua memória privada de gestão · só você vê, ninguém é notificado"
        actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCapture(true)}>Registrar</Button>} />

      <MemoryReview onOpen={setOpen} />
      <section className="border-t border-line pt-4" aria-label="Histórico mensal"><h2 className="mb-3 text-lg font-bold text-ink">Memória mensal</h2>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" aria-label="Mês anterior" icon={<ChevronLeft className="h-4 w-4" />} onClick={() => setCycle(mymindShiftCycle(cur, -1))} disabled={!cur} />
        <h2 className="min-w-[170px] text-center text-lg font-bold text-ink">{cur ? cycleLabel(cur).replace(/^./, (c) => c.toUpperCase()) : '…'}</h2>
        <Button size="sm" variant="ghost" aria-label="Próximo mês" icon={<ChevronRight className="h-4 w-4" />} onClick={() => setCycle(mymindShiftCycle(cur, 1))} disabled={!cur} />
        {cycle && cycle !== tl.data?.today.slice(0, 7) && <Button size="sm" variant="ghost" onClick={() => setCycle(null)}>Mês atual</Button>}
        {(tl.data?.cycles.length ?? 0) > 0 && (
          <Select aria-label="Ir para o ciclo" className="ml-auto w-auto" value="" onChange={(e) => e.target.value && setCycle(e.target.value)}>
            <option value="">Ciclos registrados…</option>
            {tl.data!.cycles.map((c) => <option key={c.cycle} value={c.cycle}>{cycleLabel(c.cycle)} ({c.n})</option>)}
          </Select>
        )}
      </div>

      <details className="my-3"><summary className="cursor-pointer text-sm font-semibold text-muted">Indicadores e filtros do ciclo</summary><div className="mt-2 flex gap-2 overflow-x-auto pb-1">
        {kpi('no mês', k?.total, false, () => setF(EMPTY))}
        {kpi('problemas', k?.problemas, f.category === 'problema', () => toggle({ category: 'problema' }, f.category === 'problema'), 'text-danger')}
        {kpi('ganhos', k?.ganhos, f.category === 'ganho', () => toggle({ category: 'ganho' }, f.category === 'ganho'), 'text-[#15803D]')}
        {kpi('riscos', k?.riscos, f.category === 'risco', () => toggle({ category: 'risco' }, f.category === 'risco'), 'text-[#C2610C]')}
        {kpi('decisões', k?.decisoes, f.category === 'decisao', () => toggle({ category: 'decisao' }, f.category === 'decisao'))}
        {kpi('pendentes', k?.emAberto, f.special === 'pending', () => toggle({ special: 'pending' }, f.special === 'pending'))}
        {kpi('resolvidos', k?.resolvidos, f.status === 'resolvido', () => toggle({ status: 'resolvido' }, f.status === 'resolvido'))}
        {kpi('de meses anteriores', k?.vindosDeAntes, f.special === 'carried', () => toggle({ special: 'carried' }, f.special === 'carried'))}
        {kpi('acompanhando', k?.acompanhando, f.watching, () => toggle({ watching: true }, f.watching))}
        {kpi('atrasados', k?.atrasados, f.special === 'overdue', () => toggle({ special: 'overdue' }, f.special === 'overdue'), 'text-danger')}
      </div></details>

      <div className="flex flex-wrap items-end gap-2">
        <Input className="w-56" placeholder="Buscar neste ciclo…" aria-label="Buscar no ciclo" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <Select aria-label="Categoria" className="w-auto" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">Todas as categorias</option>{MYMIND_CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Select aria-label="Esfera" className="w-auto" value={f.sphere} onChange={(e) => setF({ ...f, sphere: e.target.value })}><option value="">Todas as esferas</option>{MYMIND_SPHERES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Select aria-label="Status" className="w-auto" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">Todos os status</option>{MYMIND_STATUS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        {(tl.data?.modules.length ?? 0) > 0 && <Select aria-label="Módulo de origem" className="w-auto" value={f.module} onChange={(e) => setF({ ...f, module: e.target.value })}><option value="">Todos os módulos</option>{tl.data!.modules.map((m) => <option key={m} value={m}>{m}</option>)}</Select>}
        {active && <Button size="sm" variant="ghost" icon={<X className="h-4 w-4" />} onClick={() => setF(EMPTY)}>Limpar</Button>}
        <div className="ml-auto flex rounded-sm border border-line">
          <button aria-pressed={view === 'visual'} className={clsx('flex items-center gap-1 px-3 py-1.5 text-sm', view === 'visual' && 'bg-primary-soft text-primary')} onClick={() => setView('visual')}><GanttChart className="h-4 w-4" />Visual</button>
          <button aria-pressed={view === 'timeline'} className={clsx('flex items-center gap-1 px-3 py-1.5 text-sm', view === 'timeline' && 'bg-primary-soft text-primary')} onClick={() => setView('timeline')}><Rows3 className="h-4 w-4" />Timeline</button>
          <button aria-pressed={view === 'lista'} className={clsx('flex items-center gap-1 px-3 py-1.5 text-sm', view === 'lista' && 'bg-primary-soft text-primary')} onClick={() => setView('lista')}><List className="h-4 w-4" />Lista</button>
        </div>
      </div>

      {tl.isError ? <ErrorState error={tl.error} onRetry={() => tl.refetch()} /> : tl.isLoading ? <LoadingRows rows={6} /> : !items.length ? (
        <EmptyState icon={<Brain className="h-8 w-8" />} title={active ? 'Nada com esses filtros' : 'Nenhum acontecimento neste ciclo'} description="Registre pelo ícone do cérebro no topo, em qualquer tela do RevOps: o contexto da tela vem junto." action={<Button variant="primary" onClick={() => setCapture(true)}>Registrar agora</Button>} />
      ) : view === 'visual' ? (
        <VisualTimeline items={items} cycle={cur} today={tl.data!.today} onOpen={setOpen} />
      ) : view === 'lista' ? (
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full text-sm">
            <thead className="bg-surface-2 text-left text-xs text-muted"><tr><th className="px-3 py-2">Data</th><th className="px-3 py-2">Acontecimento</th><th className="px-3 py-2">Categoria</th><th className="px-3 py-2">Esfera</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Origem</th></tr></thead>
            <tbody>{items.map((i) => (
              <tr key={i.id} className="cursor-pointer border-t border-line hover:bg-surface-2" onClick={() => setOpen(i.id)}>
                <td className="whitespace-nowrap px-3 py-2">{fmtDate(i.occurredOn)}</td>
                <td className="px-3 py-2 font-semibold text-ink">{i.watching && <Star className="mr-1 inline h-3.5 w-3.5 text-[#D9A400]" />}{i.title}{i.carried && <span className="ml-2 text-xs font-normal text-muted">(desde {cycleLabel(i.cycle)})</span>}</td>
                <td className="px-3 py-2"><Chip tone={CAT_TONE[i.category]}>{mymindLabel(MYMIND_CATEGORIES, i.category)}</Chip></td>
                <td className="px-3 py-2 text-xs">{mymindLabel(MYMIND_SPHERES, i.sphere)}</td>
                <td className="px-3 py-2"><Chip tone={STATUS_TONE[i.status]}>{mymindLabel(MYMIND_STATUS, i.status)}</Chip>{i.overdue && <Chip tone="red" className="ml-1">atrasado</Chip>}</td>
                <td className="px-3 py-2 text-xs text-muted">{i.modules.join(', ') || '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {carried.length > 0 && (
            <section>
              <h3 className="mb-2 text-sm font-bold text-ink">Continua de meses anteriores ({carried.length})</h3>
              <div className="flex flex-col gap-2">{carried.map((i) => <EventRow key={i.id} i={i} onOpen={() => setOpen(i.id)} />)}</div>
            </section>
          )}
          {weeks.map(([wk, w]) => (
            <section key={wk}>
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">{w.label}</h3>
              <ol className="relative ml-2 border-l-2 border-line pl-5">
                {[...w.days.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([day, evs]) => (
                  <li key={day} className="mb-4">
                    <div className="mb-1 text-sm font-semibold text-ink">{WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()]}, {fmtDate(day)}</div>
                    <div className="flex flex-col gap-2">{evs.map((i) => <EventRow key={i.id} i={i} onOpen={() => setOpen(i.id)} dot />)}</div>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}

      </section>
      <CaptureDrawer open={capture} onClose={() => setCapture(false)} />
      {openId && <EventDrawer id={openId} onClose={() => setOpen(null)} onOpen={setOpen} />}
    </div>
  );
}

type MemoryHit = { id: string; title: string; category: string; status: string; occurredOn: string; summary: string | null; matchUpdate?: string | null };
type ReviewItem = MemoryHit & { criticality: string; dueOn: string | null; watching: boolean; stale?: boolean };
type Review = {
  today: string; start: string; counts: { critical: number; commitments: number; overdue: number; gains: number; decisions: number; problems: number; learnings: number };
  priorities: ReviewItem[]; recent: ReviewItem[]; recurring: { id: string; title: string; n: number }[];
  updates: { id: string; title: string; kind: string; occurredOn: string; body: string | null }[];
};

/** Central pessoal: sinais verificáveis, revisão temporal e busca global privada. Não envia dados à IA. */
function MemoryReview({ onOpen }: { onOpen: (id: string) => void }) {
  const [period, setPeriod] = useState<'day' | 'week' | 'month'>('week');
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const review = useQuery({ queryKey: ['mymind', 'review', period], queryFn: () => api<Review>(`/mymind/review?period=${period}`), staleTime: 30_000 });
  const memory = useQuery({ queryKey: ['mymind', 'memory', search], queryFn: () => api<{ items: MemoryHit[] }>(`/mymind/search?q=${encodeURIComponent(search)}`), enabled: search.length >= 2, staleTime: 30_000 });
  const r = review.data;
  const row = (item: MemoryHit, note?: string) => <button key={item.id} type="button" onClick={() => onOpen(item.id)} className="block w-full border-b border-line px-3 py-2.5 text-left last:border-b-0 hover:bg-surface-2">
    <div className="flex flex-wrap items-center gap-2"><Chip tone={CAT_TONE[item.category]}>{mymindLabel(MYMIND_CATEGORIES, item.category)}</Chip><span className="font-semibold text-sm text-ink">{item.title}</span><span className="ml-auto text-xs text-muted">{fmtDate(item.occurredOn)}</span></div>
    {(note || item.matchUpdate || item.summary) && <p className="mt-1 line-clamp-2 text-xs text-muted">{note || item.matchUpdate || item.summary}</p>}
  </button>;
  return <section className="space-y-4" aria-label="Central pessoal de gestão">
    <form className="card flex flex-wrap items-end gap-2 p-4" onSubmit={(e) => { e.preventDefault(); setSearch(draft.trim()); }}>
      <FormField label="Consultar minha memória" htmlFor="mm-memory" className="min-w-[180px] flex-1"><Input id="mm-memory" maxLength={200} placeholder="Buscar tema, decisão, esclarecimento, pessoa…" value={draft} onChange={(e) => setDraft(e.target.value)} /></FormField>
      <Button type="submit" variant="primary" disabled={draft.trim().length < 2}>Buscar em todo o histórico</Button>
      {search && <Button type="button" variant="ghost" onClick={() => { setSearch(''); setDraft(''); }}>Limpar</Button>}
    </form>
    {search.length >= 2 && <section className="card p-3" aria-label="Resultados em toda a memória">
      <h3 className="mb-2 text-sm font-semibold text-ink">Resultados para “{search}”</h3>
      {memory.isLoading ? <LoadingRows rows={3} /> : memory.isError ? <ErrorState error={memory.error} onRetry={() => memory.refetch()} /> : !memory.data?.items.length ? <p className="text-sm text-muted">Nenhum acontecimento encontrado em todo o histórico.</p> : memory.data.items.map((i) => row(i))}
      {memory.data?.items.length === 30 && <p className="mt-2 text-xs text-muted">Mostrando os 30 resultados mais recentes. Refine a busca para encontrar outros.</p>}
    </section>}
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold text-ink">Minha gestão</h2><div className="flex gap-1" aria-label="Período da revisão">
      {(['day', 'week', 'month'] as const).map((p) => <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)} className={clsx('border border-line px-3 py-1.5 text-xs font-semibold', period === p && 'bg-primary-soft text-primary border-primary')}>{{ day: 'Hoje', week: '7 dias', month: 'Mês' }[p]}</button>)}
    </div></div>
    {review.isLoading ? <LoadingRows rows={4} /> : review.isError ? <ErrorState error={review.error} onRetry={() => review.refetch()} /> : r && <>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {([{ label: 'Prioridades críticas / altas', n: r.counts.critical, tone: 'text-danger' }, { label: 'Compromissos pendentes', n: r.counts.commitments, tone: 'text-primary' }, { label: 'Prazos vencidos', n: r.counts.overdue, tone: 'text-danger' }, { label: 'Ganhos no período', n: r.counts.gains, tone: 'text-[#15803D]' }]).map((m) => <div key={m.label} className="border border-line bg-surface p-3"><span className={clsx('block text-2xl font-bold', m.tone)}>{m.n}</span><span className="text-xs text-muted">{m.label}</span></div>)}
      </div>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <section className="card overflow-hidden"><div className="border-b border-line p-3"><h3 className="text-sm font-bold text-ink">O que merece minha atenção</h3><p className="text-xs text-muted">Pendências atuais, em ordem de urgência, criticidade e tempo sem atualização.</p></div>
        {r.priorities.length ? r.priorities.map((i) => row(i, [i.dueOn && i.dueOn < r.today ? 'Prazo vencido' : i.dueOn ? 'Prazo ' + fmtDate(i.dueOn) : null, ['alta','critica'].includes(i.criticality) ? 'Criticidade ' + mymindLabel(MYMIND_CRITICALITY, i.criticality).toLowerCase() : null, i.watching ? 'Acompanhando' : null, i.stale ? 'Sem atualização há 7 dias ou mais' : null, i.category === 'compromisso' ? 'Compromisso pendente' : null].filter(Boolean).join(' · '))) : <p className="p-4 text-sm text-muted">Nenhuma prioridade encontrada pelos critérios atuais.</p>}</section>
        <section className="card overflow-hidden"><div className="border-b border-line p-3"><h3 className="text-sm font-bold text-ink">Revisão do período</h3><p className="text-xs text-muted">{fmtDate(r.start)} — {fmtDate(r.today)}</p></div>
          <div className="grid grid-cols-3 gap-2 border-b border-line p-3 text-center">{[{ n:r.counts.problems,l:'Problemas' },{ n:r.counts.decisions,l:'Registros de decisão' },{ n:r.counts.learnings,l:'Aprendizados' }].map(x=><div key={x.l}><strong className="block text-lg text-ink">{x.n}</strong><span className="text-xs text-muted">{x.l}</span></div>)}</div>
          {r.updates.length ? r.updates.map((u, idx) => <button key={u.id + ':' + idx} type="button" className="block w-full border-b border-line p-3 text-left hover:bg-surface-2" onClick={() => onOpen(u.id)}><span className="text-xs font-semibold text-primary">{mymindLabel(MYMIND_UPDATE_KINDS,u.kind)} · {fmtDate(u.occurredOn)}</span><p className="text-sm font-semibold">{u.title}</p>{u.body && <p className="line-clamp-2 text-xs text-muted">{u.body}</p>}</button>) : <p className="p-3 text-xs text-muted">Sem ações, decisões, resoluções ou aprendizados registrados no período.</p>}
          <h4 className="border-t border-line p-3 text-xs font-semibold text-muted">Acontecimentos recentes</h4>{r.recent.length ? r.recent.map((i) => row(i)) : <p className="p-3 text-xs text-muted">Nenhum novo acontecimento no período.</p>}
        </section>
      </div>
      {r.recurring.length > 0 && <section className="card p-3"><h3 className="mb-2 text-sm font-bold text-ink">Recorrências vinculadas</h3>{r.recurring.map((i) => <button type="button" key={i.id} onClick={() => onOpen(i.id)} className="block w-full border-t border-line py-2 text-left text-sm hover:text-primary">{i.title} <span className="text-xs text-muted">· {i.n} vínculo(s) de repetição</span></button>)}</section>}
    </>}
  </section>;
}

/**
 * Visão gráfica do ciclo: uma faixa por categoria, eixo com os dias do mês. Cada acontecimento é uma barra do dia
 * em que aconteceu até a resolução (ou até hoje, se segue aberto); vindo de mês anterior começa na borda com seta.
 */
function VisualTimeline({ items, cycle, today, onOpen }: { items: MmItem[]; cycle: string; today: string; onOpen: (id: string) => void }) {
  const [y, m] = cycle.split('-').map(Number) as [number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const todayDay = today.slice(0, 7) === cycle ? Number(today.slice(8, 10)) : null;
  const pastCycle = cycle < today.slice(0, 7);
  const span = (i: MmItem) => {
    const start = i.carried || i.occurredOn.slice(0, 7) < cycle ? 1 : Number(i.occurredOn.slice(8, 10));
    let end: number;
    if (i.resolvedOn && i.resolvedOn.slice(0, 7) === cycle) end = Number(i.resolvedOn.slice(8, 10));
    else if (i.resolvedOn && i.resolvedOn.slice(0, 7) < cycle) end = start;
    else if (i.status === 'aberto' || i.status === 'acompanhando' || (i.resolvedOn && i.resolvedOn.slice(0, 7) > cycle)) end = todayDay ?? (pastCycle ? days : start);
    else end = start;
    return { start, end: Math.max(start, end), fromBefore: start === 1 && (i.carried || i.occurredOn.slice(0, 7) < cycle), continues: !!(i.resolvedOn ? i.resolvedOn.slice(0, 7) > cycle : (i.status === 'aberto' || i.status === 'acompanhando') && pastCycle) };
  };
  const lanes = MYMIND_CATEGORIES.map(([k, l]) => {
    const list = items.filter((i) => i.category === k).map((i) => ({ i, ...span(i) })).sort((a, b) => a.start - b.start || b.end - a.end);
    // empilha sem sobrepor (o rótulo ocupa ~6 dias depois de um ponto)
    const rows: number[] = [];
    const placed = list.map((x) => {
      const reach = x.end - x.start + 1 < 6 ? x.end + 6 : x.end;
      let r = rows.findIndex((last) => last < x.start);
      if (r < 0) { r = rows.length; rows.push(0); }
      rows[r] = reach;
      return { ...x, row: r };
    });
    return { key: k, label: l, placed, rows: Math.max(1, rows.length) };
  }).filter((l) => l.placed.length);
  const pct = (d: number) => ((d - 1) / days) * 100;
  const ROW = 30;
  return (
    <div className="overflow-x-auto rounded-md border border-line bg-surface">
      <div className="min-w-[960px]">
        <div className="flex border-b border-line">
          <div className="w-36 shrink-0 px-3 py-2 text-xs font-bold text-muted">Categoria</div>
          <div className="relative flex flex-1">
            {Array.from({ length: days }, (_, d) => {
              const wd = new Date(Date.UTC(y, m - 1, d + 1)).getUTCDay();
              return <div key={d} className={clsx('flex-1 py-2 text-center text-[11px]', (wd === 0 || wd === 6) ? 'bg-surface-2 text-muted' : 'text-ink', todayDay === d + 1 && 'font-bold text-primary')}>{d + 1}<div className="text-[9px] uppercase text-muted">{WEEKDAYS[wd]!.slice(0, 3)}</div></div>;
            })}
          </div>
        </div>
        {lanes.map((lane) => {
          const tone = CAT_TONE[lane.key] ?? 'neutral';
          return (
            <div key={lane.key} className="flex border-b border-line last:border-b-0">
              <div className="flex w-36 shrink-0 items-start gap-2 px-3 py-2"><span className={clsx('mt-1 h-2.5 w-2.5 shrink-0 rounded-full', CAT_DOT[tone])} /><span className="text-xs font-semibold text-ink">{lane.label}<span className="ml-1 font-normal text-muted">({lane.placed.length})</span></span></div>
              <div className="relative flex-1" style={{ height: lane.rows * ROW + 12, containerType: 'inline-size' }}>
                {Array.from({ length: days }, (_, d) => { const wd = new Date(Date.UTC(y, m - 1, d + 1)).getUTCDay(); return (wd === 0 || wd === 6) ? <div key={d} className="absolute inset-y-0 bg-surface-2/70" style={{ left: `${pct(d + 1)}%`, width: `${100 / days}%` }} /> : null; })}
                {todayDay && <div className="absolute inset-y-0 z-10 w-0.5 bg-primary/60" style={{ left: `${pct(todayDay) + 50 / days}%` }} title="Hoje" />}
                {lane.placed.map(({ i, start, end, row, fromBefore, continues }) => {
                  const top = 6 + row * ROW;
                  const done = i.status === 'resolvido' || i.status === 'arquivado';
                  const title = `${i.title} · ${mymindLabel(MYMIND_STATUS, i.status)} · ${fmtDate(i.occurredOn)}${i.resolvedOn ? ` → ${fmtDate(i.resolvedOn)}` : ''}`;
                  if (end === start && !fromBefore) {
                    return (
                      <button key={i.id} onClick={() => onOpen(i.id)} title={title} className="group absolute z-20 flex items-center gap-1.5" style={{ left: `calc(${pct(start)}% + ${50 / days}% - 7px)`, top: top + 2 }}>
                        <span className={clsx('h-3.5 w-3.5 shrink-0 rounded-full border-2 border-surface shadow', CAT_DOT[tone], done && 'opacity-50', i.criticality === 'critica' || i.criticality === 'alta' ? 'ring-2 ring-danger/50' : '')} />
                        <span className={clsx('max-w-[180px] truncate rounded-sm bg-surface/90 px-1 text-xs group-hover:underline', done ? 'text-muted line-through' : 'text-ink')}>{i.watching ? '★ ' : ''}{i.title}</span>
                      </button>
                    );
                  }
                  const wide = end - start + 1 >= 6;
                  return (
                    <button key={i.id} onClick={() => onOpen(i.id)} title={title} className="group absolute z-20 flex items-center gap-1.5" style={{ left: `${pct(start)}%`, top }}>
                    <span
                      className={clsx('flex h-6 shrink-0 items-center gap-1 truncate px-2 text-left text-xs font-semibold text-white shadow-sm hover:brightness-110', CAT_DOT[tone], done && 'opacity-60', fromBefore ? 'rounded-r-full' : 'rounded-full', continues && 'rounded-r-none', i.overdue && 'ring-2 ring-danger')}
                      style={{ width: `max(calc(${end - start + 1} * (100cqw / ${days})), 28px)` }}>
                      {fromBefore && <ChevronLeft className="h-3.5 w-3.5 shrink-0" aria-label="desde mês anterior" />}
                      {wide && <span className="truncate">{i.watching ? '★ ' : ''}{i.title}</span>}
                      {continues && <ChevronRight className="ml-auto h-3.5 w-3.5 shrink-0" aria-label="continua" />}
                    </span>
                    {!wide && <span className={clsx('max-w-[200px] truncate rounded-sm bg-surface/90 px-1 text-xs group-hover:underline', done ? 'text-muted line-through' : 'text-ink')}>{i.watching ? '★ ' : ''}{i.title}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
        <div className="flex flex-wrap gap-4 border-t border-line px-3 py-2 text-[11px] text-muted">
          <span>● ponto = registro do dia</span><span>barra = do acontecimento à resolução (ou até hoje, se aberto)</span><span>‹ veio de mês anterior · › segue no próximo</span><span>esmaecido = resolvido</span><span>contorno vermelho = criticidade alta/atrasado</span>{todayDay && <span className="text-primary">linha azul = hoje</span>}
        </div>
      </div>
    </div>
  );
}

function EventRow({ i, onOpen, dot }: { i: MmItem; onOpen: () => void; dot?: boolean }) {
  const tone = CAT_TONE[i.category] ?? 'neutral';
  return (
    <button onClick={onOpen} className="relative w-full rounded-md border border-line bg-surface p-3 text-left hover:border-line-strong">
      {dot && <span className={clsx('absolute -left-[29px] top-4 h-3 w-3 rounded-full ring-4 ring-surface', CAT_DOT[tone])} aria-hidden />}
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={tone}>{mymindLabel(MYMIND_CATEGORIES, i.category)}</Chip>
        <span className="font-semibold text-ink">{i.title}</span>
        {i.watching && <Star className="h-3.5 w-3.5 text-[#D9A400]" aria-label="Acompanhando" />}
        <span className="ml-auto flex items-center gap-1">
          {i.criticality === 'alta' || i.criticality === 'critica' ? <Chip tone="red">{mymindLabel(MYMIND_CRITICALITY, i.criticality)}</Chip> : null}
          <Chip tone={STATUS_TONE[i.status]}>{mymindLabel(MYMIND_STATUS, i.status)}</Chip>
          {i.overdue && <Chip tone="red">atrasado</Chip>}
        </span>
      </div>
      {i.summary && <p className="mt-1 line-clamp-2 text-sm text-muted">{i.summary}</p>}
      <div className="mt-1 flex flex-wrap gap-3 text-xs text-muted">
        <span>{mymindLabel(MYMIND_SPHERES, i.sphere)}</span>
        {i.modules.length > 0 && <span>Origem: {i.modules.join(', ')}</span>}
        {i.updates > 1 && <span>{i.updates - 1} atualização(ões)</span>}
        {i.evidences > 0 && <span><Paperclip className="inline h-3 w-3" /> {i.evidences}</span>}
        {i.carried && <span>desde {cycleLabel(i.cycle)}</span>}
        {i.tags.map((t) => <span key={t}>#{t}</span>)}
      </div>
    </button>
  );
}

function EventDrawer({ id, onClose, onOpen }: { id: string; onClose: () => void; onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['mymind-event', id], queryFn: () => api<MmEvent>(`/mymind/events/${id}`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['mymind-event', id] }); qc.invalidateQueries({ queryKey: ['mymind'] }); };
  const [err, setErr] = useState<string | null>(null);
  const onErr = (e: unknown) => setErr(e instanceof ApiError ? e.message : 'Não foi possível salvar.');
  const patch = useMutation({ mutationFn: (b: Record<string, unknown>) => api(`/mymind/events/${id}`, { method: 'PATCH', body: b }), onSuccess: refresh, onError: onErr });
  const [upd, setUpd] = useState({ kind: 'esclarecimento', body: '', occurredOn: new Date().toLocaleDateString('en-CA') });
  const [file, setFile] = useState<File | null>(null);
  const addUpd = useMutation({
    mutationFn: async () => api(`/mymind/events/${id}/updates`, { method: 'POST', body: { ...upd, body: upd.body || null, evidence: file ? { name: file.name, mime: file.type || null, data: await fileToBase64(file) } : undefined } }),
    onSuccess: () => { setUpd({ ...upd, body: '' }); setFile(null); refresh(); }, onError: onErr,
  });
  const [edit, setEdit] = useState<Record<string, string> | null>(null);
  const [linkQ, setLinkQ] = useState('');
  const [linkKind, setLinkKind] = useState('relacionado');
  const search = useQuery({ queryKey: ['mymind-search', linkQ, id], queryFn: () => api<{ items: { id: string; title: string }[] }>(`/mymind/search?q=${encodeURIComponent(linkQ)}&except=${id}`), enabled: linkQ.trim().length >= 2 });
  const addLink = useMutation({ mutationFn: (toId: string) => api(`/mymind/events/${id}/links`, { method: 'POST', body: { toId, kind: linkKind } }), onSuccess: () => { setLinkQ(''); refresh(); }, onError: onErr });
  const delLink = useMutation({ mutationFn: (lid: string) => api(`/mymind/links/${lid}`, { method: 'DELETE' }), onSuccess: refresh, onError: onErr });
  const e = q.data;

  return (
    <Drawer open onClose={onClose} title={e?.title ?? 'Acontecimento'} width="lg">
      {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !e ? <LoadingRows rows={5} /> : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={CAT_TONE[e.category]}>{mymindLabel(MYMIND_CATEGORIES, e.category)}</Chip>
            <Chip>{mymindLabel(MYMIND_SPHERES, e.sphere)}</Chip>
            <Chip tone={e.criticality === 'alta' || e.criticality === 'critica' ? 'red' : 'neutral'}>Criticidade {mymindLabel(MYMIND_CRITICALITY, e.criticality).toLowerCase()}</Chip>
            <span className="text-xs text-muted">Aconteceu em {fmtDate(e.occurredOn)}{e.resolvedOn ? ` · resolvido em ${fmtDate(e.resolvedOn)}` : ''}{e.dueOn ? ` · prazo ${fmtDate(e.dueOn)}` : ''}</span>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <FormField label="Status" htmlFor="mm-st"><Select id="mm-st" value={e.status} onChange={(x) => patch.mutate({ status: x.target.value })}>{MYMIND_STATUS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></FormField>
            <Button size="sm" variant={e.watching ? 'outline' : 'secondary'} icon={<Star className="h-4 w-4" />} onClick={() => patch.mutate({ watching: !e.watching })}>{e.watching ? 'Acompanhando' : 'Acompanhar'}</Button>
            <Button size="sm" variant="ghost" onClick={() => setEdit({ title: e.title, summary: e.summary ?? '', note: e.note ?? '', category: e.category, sphere: e.sphere, criticality: e.criticality, dueOn: e.dueOn ?? '', tags: e.tags.join(', '), originArea: e.originArea ?? '', impactedAreas: e.impactedAreas.join(', ') })}>Editar</Button>
          </div>
          {edit ? (
            <div className="grid gap-3 rounded-md border border-line p-3 sm:grid-cols-2">
              <FormField label="Título" htmlFor="ed-t" className="sm:col-span-2"><Input id="ed-t" value={edit.title} onChange={(x) => setEdit({ ...edit, title: x.target.value })} /></FormField>
              <FormField label="Categoria" htmlFor="ed-c"><Select id="ed-c" value={edit.category} onChange={(x) => setEdit({ ...edit, category: x.target.value })}>{MYMIND_CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></FormField>
              <FormField label="Esfera" htmlFor="ed-s"><Select id="ed-s" value={edit.sphere} onChange={(x) => setEdit({ ...edit, sphere: x.target.value })}>{MYMIND_SPHERES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></FormField>
              <FormField label="Criticidade" htmlFor="ed-cr"><Select id="ed-cr" value={edit.criticality} onChange={(x) => setEdit({ ...edit, criticality: x.target.value })}>{MYMIND_CRITICALITY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></FormField>
              <FormField label="Prazo" htmlFor="ed-d"><Input id="ed-d" type="date" value={edit.dueOn} onChange={(x) => setEdit({ ...edit, dueOn: x.target.value })} /></FormField>
              <FormField label="Resumo" htmlFor="ed-su" className="sm:col-span-2"><Textarea id="ed-su" rows={3} value={edit.summary} onChange={(x) => setEdit({ ...edit, summary: x.target.value })} /></FormField>
              <FormField label="Minha percepção (privada)" htmlFor="ed-n" className="sm:col-span-2"><Textarea id="ed-n" rows={2} value={edit.note} onChange={(x) => setEdit({ ...edit, note: x.target.value })} /></FormField>
              <FormField label="Tags" htmlFor="ed-tg" className="sm:col-span-2"><Input id="ed-tg" value={edit.tags} onChange={(x) => setEdit({ ...edit, tags: x.target.value })} /></FormField>
              <div className="flex gap-2 sm:col-span-2">
                <Button variant="primary" loading={patch.isPending} onClick={() => patch.mutate({ ...edit, dueOn: edit.dueOn || null, summary: edit.summary || null, note: edit.note || null, originArea: edit.originArea || null, impactedAreas: edit.impactedAreas!.split(',').map((t) => t.trim()).filter(Boolean), tags: edit.tags!.split(',').map((t) => t.trim()).filter(Boolean) }, { onSuccess: () => setEdit(null) })}>Salvar</Button>
                <Button onClick={() => setEdit(null)}>Cancelar</Button>
              </div>
            </div>
          ) : (
            <>
              {e.summary && <p className="whitespace-pre-wrap text-sm text-ink">{e.summary}</p>}
              {e.note && <div className="rounded-md bg-purple-soft/50 p-3 text-sm"><span className="text-xs font-bold text-purple">Minha percepção</span><p className="whitespace-pre-wrap">{e.note}</p></div>}
              {(e.originArea || e.impactedAreas.length > 0) && <div className="text-sm text-muted">{e.originArea && <p>Origem: {e.originArea}</p>}{e.impactedAreas.length > 0 && <p>Áreas impactadas: {e.impactedAreas.join(', ')}</p>}</div>}
              {e.tags.length > 0 && <div className="flex flex-wrap gap-1">{e.tags.map((t) => <Chip key={t}>#{t}</Chip>)}</div>}
            </>
          )}

          <section>
            <h3 className="mb-2 text-sm font-bold text-ink">Linha do tempo do acontecimento</h3>
            <ol className="relative ml-2 border-l-2 border-line pl-5">
              {e.updates.map((u) => (
                <li key={u.id} className="mb-4">
                  <span className="absolute -left-[7px] mt-1.5 h-3 w-3 rounded-full bg-primary ring-4 ring-surface" aria-hidden />
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted"><span className="font-semibold text-ink">{mymindLabel(MYMIND_UPDATE_KINDS, u.kind)}</span><span>{fmtDate(u.occurredOn)}</span><span>registrado {fmtDateTime(u.createdAt)}</span></div>
                  {u.body && <p className="mt-1 whitespace-pre-wrap text-sm">{u.body}</p>}
                  {e.sources.filter((s) => s.updateId === u.id).map((s) => <SourceBlock key={s.id} s={s} />)}
                  {e.evidences.filter((v) => v.updateId === u.id).map((v) => <EvidenceLink key={v.id} v={v} />)}
                </li>
              ))}
            </ol>
            <div className="mt-2 grid gap-2 rounded-md border border-line p-3 sm:grid-cols-3">
              <Select aria-label="Tipo de atualização" value={upd.kind} onChange={(x) => setUpd({ ...upd, kind: x.target.value })}>{MYMIND_UPDATE_KINDS.filter(([k]) => !['registro', 'status', 'vinculo', 'resolucao', 'reabertura'].includes(k)).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
              <Input type="date" aria-label="Data" value={upd.occurredOn} onChange={(x) => setUpd({ ...upd, occurredOn: x.target.value })} />
              <label className="flex cursor-pointer items-center gap-1 text-sm text-primary"><Paperclip className="h-4 w-4" />{file ? file.name : 'Evidência'}<input type="file" className="hidden" onChange={(x) => setFile(x.target.files?.[0] ?? null)} /></label>
              <Textarea aria-label="Texto da atualização" className="sm:col-span-3" rows={2} placeholder="Novo esclarecimento, ação, retorno…" value={upd.body} onChange={(x) => setUpd({ ...upd, body: x.target.value })} />
              <div className="sm:col-span-3"><Button size="sm" variant="primary" loading={addUpd.isPending} disabled={!upd.body.trim() && !file} onClick={() => { setErr(null); addUpd.mutate(); }}>Adicionar à linha do tempo</Button>
                <span className="ml-2 text-xs text-muted">Para trazer o contexto de outra tela, abra a tela e use o ícone do cérebro no topo.</span></div>
            </div>
          </section>

          <section>
            <h3 className="mb-2 text-sm font-bold text-ink">Relacionamentos</h3>
            {e.links.length === 0 && <p className="text-xs text-muted">Nenhum vínculo ainda.</p>}
            <ul className="flex flex-col gap-1">{e.links.map((l) => (
              <li key={l.id} className="flex items-center gap-2 text-sm">
                <Link2 className="h-4 w-4 text-muted" />
                <span className="text-xs text-muted">{l.direction === 'saida' ? mymindLabel(MYMIND_LINK_KINDS, l.kind) : `${mymindLabel(MYMIND_LINK_KINDS, l.kind)} (recebido de)`}</span>
                <button className="font-semibold text-primary hover:underline" onClick={() => onOpen(l.otherId)}>{l.title}</button>
                <Chip tone={STATUS_TONE[l.status]}>{mymindLabel(MYMIND_STATUS, l.status)}</Chip>
                {l.direction === 'saida' && <button className="ml-auto text-xs text-muted hover:text-danger" onClick={() => delLink.mutate(l.id)}>desfazer</button>}
              </li>
            ))}</ul>
            <div className="mt-2 flex flex-wrap gap-2">
              <Select aria-label="Tipo de vínculo" className="w-auto" value={linkKind} onChange={(x) => setLinkKind(x.target.value)}>{MYMIND_LINK_KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
              <Input className="w-64" aria-label="Procurar acontecimento para vincular" placeholder="Procurar acontecimento…" value={linkQ} onChange={(x) => setLinkQ(x.target.value)} />
            </div>
            {linkQ.trim().length >= 2 && <div className="mt-1 flex flex-col gap-1">{(search.data?.items ?? []).map((s) => <button key={s.id} className="rounded-sm border border-line px-2 py-1 text-left text-sm hover:bg-surface-2" onClick={() => addLink.mutate(s.id)}>{s.title}</button>)}</div>}
          </section>
          {err && <p className="text-sm text-danger" role="alert">{err}</p>}
        </div>
      )}
    </Drawer>
  );
}

function EvidenceLink({ v }: { v: MmEvent['evidences'][number] }) {
  return v.hasFile
    ? <a className="mt-1 flex items-center gap-1 text-sm text-primary hover:underline" href={`/api/v1/mymind/evidences/${v.id}/file`}><FileDown className="h-4 w-4" />{v.name}{v.size ? ` (${Math.max(1, Math.round(v.size / 1024))} KB)` : ''}</a>
    : <a className="mt-1 flex items-center gap-1 text-sm text-primary hover:underline" href={v.link ?? '#'} target="_blank" rel="noreferrer noopener"><ExternalLink className="h-4 w-4" />{v.name}</a>;
}

function SourceBlock({ s }: { s: MmEvent['sources'][number] }) {
  const [cmp, setCmp] = useState(false);
  const cur = useQuery({
    queryKey: ['mymind-source', s.id], enabled: cmp,
    queryFn: () => api<{ available: boolean; changes: { key: string; label: string; before: string | null; now: string | null }[]; current: Snapshot | null }>(`/mymind/sources/${s.id}/current`),
  });
  return (
    <div className="mt-2 flex flex-col gap-1">
      <SnapshotCard c={s} />
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="text-muted">Capturado em {fmtDateTime(s.capturedAt)}</span>
        <Link to={s.url} className="flex items-center gap-1 text-primary hover:underline"><ExternalLink className="h-3.5 w-3.5" />Abrir a origem</Link>
        {s.entityId && <button className="flex items-center gap-1 text-primary hover:underline" onClick={() => setCmp(!cmp)}><GitCompare className="h-3.5 w-3.5" />{cmp ? 'Ocultar comparação' : 'Comparar com o estado atual'}</button>}
      </div>
      {cmp && (cur.isLoading ? <LoadingRows rows={2} /> : cur.data && (
        !cur.data.available ? <p className="text-xs text-muted">O registro não está mais disponível para você.</p>
          : !cur.data.changes.length ? <p className="text-xs text-muted">Sem mudanças desde a captura.</p>
            : <table className="text-xs"><thead><tr className="text-left text-muted"><th className="pr-3">Campo</th><th className="pr-3">Na captura</th><th>Hoje</th></tr></thead>
              <tbody>{cur.data.changes.map((c) => <tr key={c.key}><td className="pr-3 text-muted">{c.label}</td><td className="pr-3">{c.before ?? '—'}</td><td className="font-semibold">{c.now ?? '—'}</td></tr>)}</tbody></table>
      ))}
    </div>
  );
}
