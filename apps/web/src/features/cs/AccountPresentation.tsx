/**
 * Andamento e saúde dos contratos da conta (Sucesso do Cliente).
 * - `ContractsHealth`: quadro no Resumo da conta — a conta no geral e cada contrato com o seu sinal.
 * - `AccountPresentationViewer`: modo apresentação em tela cheia (1º slide = a conta; depois um por contrato), pelo teclado
 *   ou pelos botões, para reunião com o cliente ou com a gestão.
 * Os sinais vêm do servidor (prazo, jornada, consumo, tarefas) e só aparecem quando há dado: nada é presumido.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, MonitorPlay, X } from 'lucide-react';
import { CS_LEVEL_LABELS, SIGNAL_TONE_LABELS, TIER_LABELS, type CsLevel, type SignalTone, type Tier } from '@isp/domain';
import { api } from '../../lib/api';
import { fmtBRL, fmtDate, fmtDateTime } from '../../lib/format';
import { Logo } from '../../components/brand';
import { Button, ErrorState, LoadingRows } from '../../components/ui/primitives';
import { FitText } from '../../components/ui/FitText';

type Signal = { key: string; label: string; tone: SignalTone; text: string };
type Journey = { id: string; templateName: string; status: string; startedAt: string; done: number; total: number; late: number; phase: string | null; phases: { phase: string; label: string; done: number; total: number }[]; lateItems: { title: string; plannedAt: string | null }[]; upcoming: { title: string; plannedAt: string | null; phase: string }[] };
type Contract = { id: string; number: string; object: string | null; billingType: string; kind: string; stage: string; startAt: string | null; endAt: string | null; daysToEnd: number | null; elapsedShare: number | null; monthlyCents: number; totalCents: number; acvCents: number | null; consumption: { credited: number; consumed: number; share: number | null; elapsedShare: number | null; exhaustAt: string | null } | null; journey: Journey | null; signals: Signal[]; status: SignalTone | null };
export type AccountPresentationData = {
  generatedAt: string;
  account: { id: string; name: string; csm: string | null; card: { id: string; stage: string; stageName: string; macro: { name: string; ref: string } | null; daysInStage: number } | null; tier: Tier | null; acvCents: number | null; mrrCents: number; health: { score: number | null; label: string } | null; criticality: CsLevel | null; ipc: number | null; ipcReviewDue: boolean; classKey: string | null; lastContactAt: string | null; nextContactAt: string | null; openAlerts: number; tasks: { open: number; late: number }; status: SignalTone | null; counts: Record<SignalTone, number> };
  contracts: Contract[]; accountJourney: Journey | null;
};

const TONE: Record<SignalTone, string> = { ok: 'bg-success-soft text-success', atencao: 'bg-warning-soft text-[#9A4F08]', risco: 'bg-danger-soft text-danger' };
const DOT: Record<SignalTone, string> = { ok: 'bg-success', atencao: 'bg-[#F59E0B]', risco: 'bg-danger' };
const BILLING: Record<string, string> = { recorrente: 'Recorrente', medicao: 'Medição', frequente: 'Frequente', hibrido: 'Híbrido' };
const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`);

export function useAccountPresentation(contactId: string) {
  return useQuery({ queryKey: ['cs', 'presentation', contactId], queryFn: () => api<AccountPresentationData>(`/cs/accounts/${contactId}/presentation`), staleTime: 60_000 });
}

export function ToneChip({ tone, className }: { tone: SignalTone | null; className?: string }) {
  if (!tone) return <span className={clsx('inline-flex items-center px-2 py-0.5 text-xs font-semibold text-muted', className)}>Sem dados</span>;
  return <span className={clsx('inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-semibold', TONE[tone], className)}><span className={clsx('h-2 w-2 rounded-full', DOT[tone])} aria-hidden />{SIGNAL_TONE_LABELS[tone]}</span>;
}

function Bar({ value, tone = 'bg-primary', label }: { value: number | null; tone?: string; label: string }) {
  return <div className="h-2 rounded-full bg-surface-2" role="progressbar" aria-label={label} aria-valuenow={value == null ? undefined : Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}><div className={clsx('h-2 rounded-full', tone)} style={{ width: `${Math.min(100, Math.max(0, (value ?? 0) * 100))}%` }} /></div>;
}

/** Quadro do Resumo: a conta no geral e uma linha por contrato, com o botão de apresentar. */
export function ContractsHealth({ contactId, onPresent }: { contactId: string; onPresent: () => void }) {
  const q = useAccountPresentation(contactId);
  if (q.isLoading) return <LoadingRows rows={3} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  const a = d.account;
  return (
    <section className="rounded-lg border border-line p-4" aria-label="Andamento e saúde dos contratos">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="font-bold text-ink">Andamento e saúde dos contratos</h3>
        <ToneChip tone={a.status} />
        {a.card && <span className="text-sm text-muted">Funil: <b className="text-ink">{a.card.stageName}</b>{a.card.macro ? ` · ${a.card.macro.name} (ref. ${a.card.macro.ref})` : ''} · {a.card.daysInStage}d na etapa</span>}
        <Button size="sm" variant="primary" className="ml-auto" icon={<MonitorPlay className="h-4 w-4" />} onClick={onPresent}>Apresentar</Button>
      </div>
      {!d.contracts.length ? <p className="text-sm text-muted">Nenhum contrato validado nesta conta.{d.accountJourney ? ` Jornada da conta: ${d.accountJourney.done}/${d.accountJourney.total} marcos.` : ''}</p> : (
        <ul className="divide-y divide-line">
          {d.contracts.map((c) => (
            <li key={c.id} className="grid grid-cols-1 gap-2 py-2.5 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.6fr)] md:items-center">
              <div className="min-w-0"><Link className="font-semibold text-primary hover:underline" to={`/contracts/${c.id}`}>{c.number}</Link> <ToneChip tone={c.status} className="ml-1" /><p className="truncate text-xs text-muted" title={c.object ?? ''}>{BILLING[c.billingType] ?? c.billingType} · {c.startAt ? `${fmtDate(c.startAt)} a ${fmtDate(c.endAt)}` : 'sem vigência'}</p></div>
              <div className="text-xs">
                {c.journey ? <><Bar value={c.journey.total ? c.journey.done / c.journey.total : 0} label={`Jornada do contrato ${c.number}`} /><span className="mt-1 block text-muted">Jornada {c.journey.done}/{c.journey.total}{c.journey.phase ? ` · ${c.journey.phases.find((p) => p.phase === c.journey!.phase)?.label}` : ' · concluída'}</span></> : <span className="text-[#9A4F08]">Sem jornada</span>}
              </div>
              <ul className="flex flex-wrap gap-1.5 text-2xs">{c.signals.map((s) => <li key={s.key} className={clsx('px-1.5 py-0.5', TONE[s.tone])} title={s.text}>{s.label}: {s.text}</li>)}</ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Modo apresentação: slide da conta + um slide por contrato. */
export function AccountPresentationViewer({ contactId, onClose }: { contactId: string; onClose: () => void }) {
  const q = useAccountPresentation(contactId);
  const [i, setI] = useState(0);
  const n = 1 + (q.data?.contracts.length ?? 0);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') setI((x) => Math.min(n - 1, x + 1));
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') setI((x) => Math.max(0, x - 1));
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [n, onClose]);
  const d = q.data;
  return (
    <div role="dialog" aria-modal="true" aria-label="Apresentação da conta" className="fixed inset-0 z-50 flex flex-col bg-[#0F1B2A] text-white">
      <header className="flex items-center gap-3 px-6 py-3">
        <Logo className="h-7 w-auto" />
        <span className="text-sm text-white/70">{d?.account.name ?? 'Carregando…'} · Sucesso do Cliente</span>
        <span className="num ml-auto text-sm text-white/70">{i + 1} / {n}</span>
        <button type="button" className="p-1.5 text-white/80 hover:text-white" aria-label="Fechar apresentação" onClick={onClose}><X className="h-6 w-6" /></button>
      </header>
      <main className="flex min-h-0 flex-1 items-start justify-center overflow-auto px-3 pb-4 sm:px-6 lg:items-center">
        <div className="w-full min-w-0 max-w-6xl rounded-xl bg-white p-4 text-ink shadow-2xl sm:p-6 lg:p-8">
          {!d ? (q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <LoadingRows rows={8} />) : i === 0 ? <AccountSlide d={d} /> : <ContractSlide c={d.contracts[i - 1]!} />}
        </div>
      </main>
      <footer className="flex items-center justify-center gap-3 pb-5">
        <button type="button" className="inline-flex items-center gap-1 rounded-md bg-white/10 px-4 py-2 font-semibold hover:bg-white/20 disabled:opacity-40" disabled={i === 0} onClick={() => setI(i - 1)}><ChevronLeft className="h-5 w-5" />Anterior</button>
        <span className="flex gap-1.5" aria-hidden>{Array.from({ length: n }).map((_, k) => <span key={k} className={clsx('h-2 w-2 rounded-full', k === i ? 'bg-white' : 'bg-white/30')} />)}</span>
        <button type="button" className="inline-flex items-center gap-1 rounded-md bg-white/10 px-4 py-2 font-semibold hover:bg-white/20 disabled:opacity-40" disabled={i >= n - 1} onClick={() => setI(i + 1)}>Próximo<ChevronRight className="h-5 w-5" /></button>
      </footer>
    </div>
  );
}

function Kpi({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  // o número encolhe para caber no quadro (valores grandes como R$ 12.325.464,62 não passam da borda)
  return <div className="min-w-0 rounded-lg bg-surface-2/70 p-3 sm:p-4"><p className="truncate text-xs font-semibold uppercase tracking-wide text-muted" title={label}>{label}</p><FitText className="num mt-1 text-xl font-extrabold text-ink xl:text-2xl" min={11}>{children}</FitText>{hint && <p className="mt-0.5 truncate text-xs text-muted" title={hint}>{hint}</p>}</div>;
}

function AccountSlide({ d }: { d: AccountPresentationData }) {
  const a = d.account;
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <div className="min-w-0"><p className="text-sm font-semibold uppercase tracking-wide text-primary">Visão geral da conta</p><h2 className="break-words text-2xl font-extrabold lg:text-3xl">{a.name}</h2><p className="text-sm text-muted">CSM: {a.csm ?? 'sem CSM'}{a.card ? ` · ${a.card.stageName}${a.card.macro ? ` (${a.card.macro.name})` : ''}` : ''}</p></div>
        <ToneChip tone={a.status} className="ml-auto text-base" />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Saúde (Health Score)" hint={a.health?.label}>{a.health?.score ?? '—'}</Kpi>
        <Kpi label="Criticidade">{a.criticality ? CS_LEVEL_LABELS[a.criticality] : '—'}</Kpi>
        <Kpi label="Receita mensal recorrente">{fmtBRL(a.mrrCents)}</Kpi>
        <Kpi label="Valor global dos contratos">{fmtBRL(d.contracts.reduce((t, c) => t + (c.totalCents ?? 0), 0))}</Kpi>
        <Kpi label="Consumido" hint="medições dos contratos">{fmtBRL(d.contracts.reduce((t, c) => t + (c.consumption?.consumed ?? 0), 0))}</Kpi>
        <Kpi label="Tier · valor anual" hint={a.acvCents != null ? fmtBRL(a.acvCents) : undefined}>{a.tier ? TIER_LABELS[a.tier] : '—'}</Kpi>
        <Kpi label="Score IPC" hint={a.ipcReviewDue ? 'revisão vencida' : undefined}>{a.ipc ?? '—'}</Kpi>
        <Kpi label="Classe estratégica">{a.classKey ?? '—'}</Kpi>
        <Kpi label="Tarefas em aberto" hint={a.tasks.late ? `${a.tasks.late} atrasada(s)` : 'nenhuma atrasada'}>{a.tasks.open}</Kpi>
        <Kpi label="Alertas abertos" hint={a.nextContactAt ? `próximo contato ${fmtDate(a.nextContactAt)}` : undefined}>{a.openAlerts}</Kpi>
      </div>
      <h3 className="mb-2 mt-6 font-bold">Contratos ({d.contracts.length})</h3>
      {!d.contracts.length ? <p className="text-muted">Nenhum contrato validado.</p> : (
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {d.contracts.map((c) => (
            <div key={c.id} className="flex items-center gap-3 rounded-md border border-line p-3">
              <span className={clsx('h-3 w-3 shrink-0 rounded-full', c.status ? DOT[c.status] : 'bg-surface-2')} aria-hidden />
              <span className="min-w-0 flex-1"><b>{c.number}</b><span className="block truncate text-sm text-muted">{c.object ?? BILLING[c.billingType]}</span></span>
              <span className="text-right text-sm"><ToneChip tone={c.status} /><span className="block text-xs text-muted">{c.journey ? `jornada ${c.journey.done}/${c.journey.total}` : 'sem jornada'}</span></span>
            </div>
          ))}
        </div>
      )}
      <p className="mt-4 text-xs text-muted">Em dia {a.counts.ok} · Atenção {a.counts.atencao} · Risco {a.counts.risco}. Gerado em {fmtDateTime(d.generatedAt)}. Sinais só com dado real (prazo, jornada, consumo e tarefas).</p>
    </div>
  );
}

function ContractSlide({ c }: { c: Contract }) {
  const j = c.journey;
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <div className="min-w-0"><p className="text-sm font-semibold uppercase tracking-wide text-primary">Contrato</p><h2 className="text-2xl font-extrabold lg:text-3xl">{c.number}</h2><p className="line-clamp-3 text-sm text-muted" title={c.object ?? ''}>{c.object ?? ''}</p></div>
        <ToneChip tone={c.status} className="ml-auto text-base" />
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <div>
            <p className="mb-1 flex justify-between text-sm"><b>Vigência</b><span className="text-muted">{c.startAt ? `${fmtDate(c.startAt)} a ${fmtDate(c.endAt)}` : 'sem datas'}</span></p>
            <Bar value={c.elapsedShare} label="Vigência decorrida" />
            <p className="mt-1 text-xs text-muted">{pct(c.elapsedShare)} decorrido{c.daysToEnd != null ? ` · ${c.daysToEnd >= 0 ? `faltam ${c.daysToEnd} dias` : `encerrado há ${-c.daysToEnd} dias`}` : ''}</p>
          </div>
          {c.consumption && (
            <div>
              <p className="mb-1 flex flex-wrap justify-between gap-x-2 text-sm"><b>Consumo do saldo</b><span className="num text-muted">{fmtBRL(c.consumption.consumed)} de {fmtBRL(c.consumption.credited)}</span></p>
              <Bar value={c.consumption.share} tone="bg-[#06B6D4]" label="Consumo do saldo" />
              <p className="mt-1 text-xs text-muted">{pct(c.consumption.share)} consumido{c.consumption.exhaustAt ? ` · no ritmo atual acaba em ${fmtDate(c.consumption.exhaustAt)}` : ''}</p>
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Kpi label="Mensal (recorrente)">{fmtBRL(c.monthlyCents)}</Kpi>
            <Kpi label="Valor global">{fmtBRL(c.totalCents)}</Kpi>
            <Kpi label="Tipo">{BILLING[c.billingType] ?? c.billingType}</Kpi>
          </div>
          <div>
            <p className="mb-2 font-bold">Sinais</p>
            <ul className="space-y-1.5">{c.signals.map((s) => <li key={s.key} className={clsx('flex items-start gap-2 rounded-md px-3 py-2 text-sm', TONE[s.tone])}><b className="w-20 shrink-0">{s.label}</b><span>{s.text}</span></li>)}</ul>
          </div>
        </div>
        <div className="min-w-0">
          <p className="mb-2 font-bold">Jornada do cliente{j ? ` · ${j.templateName}` : ''}</p>
          {!j ? <p className="rounded-md bg-warning-soft px-3 py-2 text-sm text-[#9A4F08]">Sem jornada iniciada para este contrato.</p> : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{j.phases.map((p) => <div key={p.phase} className={clsx('rounded-md border p-2 text-center', j.phase === p.phase ? 'border-primary bg-primary-soft' : 'border-line')}><p className="text-xs font-semibold">{p.label}</p><p className="num text-lg font-extrabold">{p.done}/{p.total}</p></div>)}</div>
              <Bar value={j.total ? j.done / j.total : 0} label="Marcos concluídos" />
              {!!j.lateItems.length && <div><p className="mb-1 text-sm font-semibold text-danger">Atrasados</p><ul className="space-y-1 text-sm">{j.lateItems.map((m, k) => <li key={k} className="flex justify-between gap-2"><span>{m.title}</span><span className="num text-danger">{fmtDate(m.plannedAt)}</span></li>)}</ul></div>}
              <div><p className="mb-1 text-sm font-semibold">Próximos passos</p>{!j.upcoming.length ? <p className="text-sm text-muted">Nenhum marco futuro.</p> : <ul className="space-y-1 text-sm">{j.upcoming.map((m, k) => <li key={k} className="flex justify-between gap-2"><span>{m.title}</span><span className="num text-muted">{fmtDate(m.plannedAt)}</span></li>)}</ul>}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
