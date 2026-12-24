/**
 * Decisões (fase 4): o que espera a decisão desta pessoa, os alertas do Guardião no trimestre e a conformidade do ano.
 * Cada item abre a tela onde se decide; os indicadores mostram quantos de quantos e a lista do que falta.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import { Chip, EmptyState, ErrorState, LoadingRows, Select, type Tone } from '../../components/ui/primitives';
import { Drawer } from '../../components/ui/overlay';
import { api, qs } from '../../lib/api';
import { fmtBRL, fmtDate } from '../../lib/format';

type Pending = { kind: Kind; id: string; title: string; detail: string; center: string | null; amountCents: number | null; since: string | null; by: string | null; link: string };
type Kind = 'lancamento' | 'guardiao' | 'revisao' | 'compra' | 'documento' | 'fechamento';
type Alert = { key: string; level: 'critico' | 'atencao'; title: string; detail: string; link: string };
type Indicator = { key: string; label: string; num: number; den: number; goal: 'tudo' | 'zero'; note: string; extra?: { label: string; n: number }[] };
type Board = { year: number; quarter: number; centers: { id: string; code: string; name: string }[]; approvals: Pending[]; alerts: Alert[]; compliance: Indicator[] };
type Missing = { id: string; title: string; day: string; cents: number | null; center: string | null; state: string };
const KIND: Record<Kind, string> = { lancamento: 'Lançamentos', guardiao: 'Budget Guardião', revisao: 'Revisões', compra: 'Compras', documento: 'Documentos', fechamento: 'Fechamento' };
const STATE: Record<string, string> = { pendente: 'Sem documento', recusada: 'Recusado', enviada: 'Aguardando validação', excecao: 'Exceção', avulsa: 'Avulsa' };
const waited = (iso: string | null) => { if (!iso) return null; const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000); return d <= 0 ? 'hoje' : d === 1 ? 'há 1 dia' : `há ${d} dias`; };

export function DecisionBoard({ year, quarter }: { year: number; quarter: number }) {
  const [cc, setCc] = useState(''), [kind, setKind] = useState<Kind | ''>(''), [open, setOpen] = useState<Indicator | null>(null);
  const q = useQuery({ queryKey: ['budget', 'painel', year, quarter, cc], queryFn: () => api<Board>(`/budget/painel${qs({ year, quarter, costCenterId: cc || undefined })}`), placeholderData: (p) => p });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  if (!d) return <div className="card"><LoadingRows rows={8} /></div>;
  const counts = (Object.keys(KIND) as Kind[]).map((k) => ({ k, n: d.approvals.filter((a) => a.kind === k).length })).filter((x) => x.n), list = d.approvals.filter((a) => !kind || a.kind === kind);
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-end gap-3"><Select aria-label="Centro de custo" className="w-full sm:w-auto" value={cc} onChange={(e) => setCc(e.target.value)}><option value="">Todos os centros que vejo</option>{d.centers.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</Select></div>

    <section className="card p-0" aria-label="Para você decidir">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3"><h2 className="mr-auto text-md font-bold text-ink">Para você decidir <span className="num text-muted">({d.approvals.length})</span></h2>
        {counts.length > 1 && <div role="group" aria-label="Tipo" className="flex flex-wrap gap-2">{counts.map(({ k, n }) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(kind === k ? '' : k)} className={`min-h-9 border px-3 text-sm font-semibold ${kind === k ? 'border-primary bg-primary text-white' : 'border-line bg-surface text-ink hover:bg-surface-2'}`}>{KIND[k]} <span className="num">{n}</span></button>)}</div>}</header>
      {!list.length ? <EmptyState title="Nada esperando a sua decisão" description="Quando alguém pedir aprovação, enviar documento ou um fechamento chegar para validar, aparece aqui." /> :
        <ul className="divide-y divide-line">{list.map((a) => <li key={`${a.kind}-${a.id}`} className="grid items-center gap-x-4 gap-y-2 px-4 py-3 lg:grid-cols-[minmax(0,1fr)_150px_120px]">
          <div className="min-w-0"><p className="flex flex-wrap items-center gap-2 font-semibold text-ink"><Chip tone="blue">{KIND[a.kind]}</Chip><span className="min-w-0 break-words">{a.title}</span></p>
            <p className="mt-0.5 text-sm text-muted">{[a.detail, a.center, a.by && `por ${a.by}`, waited(a.since)].filter(Boolean).join(' · ')}</p></div>
          <span className={`num font-semibold lg:text-right ${a.amountCents !== null && a.amountCents < 0 ? 'text-danger-text' : 'text-ink'}`}>{a.amountCents === null ? '' : fmtBRL(a.amountCents)}</span>
          <Link to={a.link} className="inline-flex min-h-9 items-center justify-center gap-1.5 border border-line bg-surface px-3 text-sm font-semibold text-ink hover:bg-surface-2 lg:justify-self-end">Decidir <ArrowRight size={16} aria-hidden /></Link></li>)}</ul>}
    </section>

    <section className="card p-0" aria-label="Alertas do Guardião">
      <header className="border-b border-line px-4 py-3"><h2 className="text-md font-bold text-ink">Alertas do Guardião · {d.quarter}º trimestre</h2><p className="text-sm text-muted">O que tende a virar problema, antes de virar.</p></header>
      {!d.alerts.length ? <p className="px-4 py-4 text-sm text-muted">Nenhum alerta no trimestre.</p> :
        <ul className="divide-y divide-line">{d.alerts.map((a) => <li key={a.key} className="flex flex-wrap items-start gap-3 px-4 py-3"><AlertTriangle size={20} aria-hidden className={`mt-0.5 shrink-0 ${a.level === 'critico' ? 'text-danger-text' : 'text-warning-text'}`} />
          <div className="min-w-0 flex-1"><p className="font-semibold text-ink">{a.title} <span className="sr-only">({a.level === 'critico' ? 'crítico' : 'atenção'})</span></p><p className="text-sm text-muted">{a.detail}</p></div>
          <Link to={a.link} className="inline-flex min-h-9 items-center gap-1.5 px-2 text-sm font-semibold text-primary hover:underline">Ver <ArrowRight size={16} aria-hidden /></Link></li>)}</ul>}
    </section>

    <section className="card p-0" aria-label="Conformidade do ano">
      <header className="border-b border-line px-4 py-3"><h2 className="text-md font-bold text-ink">Conformidade de {d.year}</h2><p className="text-sm text-muted">Quantos de quantos. Sem operação no ano não conta como 100%.</p></header>
      <ul className="divide-y divide-line">{d.compliance.map((i) => {
        const pct = i.goal === 'tudo' && i.den ? Math.round((i.num / i.den) * 100) : null, good = i.goal === 'zero' ? i.num === 0 : i.den > 0 && i.num === i.den, tone: Tone = i.goal === 'tudo' && !i.den ? 'neutral' : good ? 'green' : 'orange';
        const gap = i.goal === 'zero' ? i.num : i.den - i.num;
        return <li key={i.key} className="grid items-center gap-x-4 gap-y-2 px-4 py-3 lg:grid-cols-[minmax(0,1fr)_200px_150px]">
          <div className="min-w-0"><p className="font-semibold text-ink">{i.label}</p><p className="text-sm text-muted">{i.note}</p>{i.extra && <p className="mt-1 text-sm text-text">{i.extra.filter((x) => x.n).map((x) => `${x.label}: ${x.n}`).join(' · ')}</p>}</div>
          <div className="lg:text-right">{i.goal === 'zero' ? <Chip tone={tone}>{i.num === 0 ? 'Nenhuma' : `${i.num} para conferir`}</Chip> : !i.den ? <Chip tone="neutral">Sem operações</Chip> : <><p className="num font-bold text-ink">{i.num} de {i.den} <span className="text-muted">({pct}%)</span></p><div className="mt-1 h-1.5 bg-surface-2" aria-hidden><div className={`h-full ${good ? 'bg-success' : 'bg-warning'}`} style={{ width: `${pct}%` }} /></div></>}</div>
          <div className="lg:justify-self-end">{gap > 0 && <button type="button" className="min-h-9 px-2 text-sm font-semibold text-primary hover:underline" onClick={() => setOpen(i)}>Ver o que falta ({gap})</button>}</div></li>;
      })}</ul>
    </section>
    {open && <MissingDrawer indicator={open} year={d.year} cc={cc} onClose={() => setOpen(null)} />}
  </div>;
}

function MissingDrawer({ indicator, year, cc, onClose }: { indicator: Indicator; year: number; cc: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['budget', 'painel', 'faltas', indicator.key, year, cc], queryFn: () => api<{ items: Missing[] }>(`/budget/painel/faltas${qs({ indicador: indicator.key, year, costCenterId: cc || undefined })}`) });
  return <Drawer open onClose={onClose} width="lg" title={indicator.label}>{q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data ? <LoadingRows rows={6} /> : <div className="space-y-3">
    <p className="text-sm text-muted">{indicator.note}{q.data.items.length >= 200 ? ' Mostrando os 200 primeiros.' : ''}</p>
    {!q.data.items.length ? <p className="text-sm text-muted">Nada pendente.</p> : <ul className="divide-y divide-line border border-line">{q.data.items.map((x) => <li key={x.id} className="grid items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm sm:grid-cols-[minmax(0,1fr)_auto]"><div className="min-w-0"><p className="break-words font-semibold text-ink">{x.title}</p><p className="text-muted">{[/^\d{4}-\d{2}-\d{2}$/.test(x.day) ? fmtDate(x.day) : x.day, x.center, STATE[x.state] ?? x.state.replace(/_/g, ' ')].filter(Boolean).join(' · ')}</p></div><span className="num font-semibold text-ink">{x.cents === null ? '' : fmtBRL(x.cents)}</span></li>)}</ul>}
  </div>}</Drawer>;
}
