/**
 * Funil do Sucesso do Cliente (30/11/2026): saiu do Comercial e mora no módulo Sucesso do Cliente.
 * Cada card é uma CONTA (oportunidades e contratos dela ficam atrelados ao card), nas etapas da jornada do playbook.
 * Arrastar o card muda a etapa pela mesma regra do servidor (e dispara as automações do funil, como o início da jornada).
 * Abrir o card leva à conta, onde fica todo o histórico (oportunidades, contratos, interações, Sucesso do Cliente).
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, BarChart3, CalendarClock, FileSignature, HeartHandshake, HeartPulse, Search, TrendingUp, UserRound, Wallet } from 'lucide-react';
import { api, ApiError, qs } from '../../lib/api';
import { fmtBRL, fmtDate } from '../../lib/format';
import { useAuth } from '../../auth/AuthProvider';
import { useDebounced, useLookups } from '../../lib/hooks';
import { PageHeader } from '../../components/layout/PageHeader';
import { EmptyState, ErrorState, Input, LoadingRows, Select } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/overlay';

type Card = {
  id: string; contactId: string; name: string; stage: string; rowVersion: number; stageChangedAt: string; mrrCents: number; csmId: string; csmName: string;
  health: number | null; healthLabel: string | null; tier: string | null; ipc: number | null; ipcReviewDue: boolean; daysToEnd: number | null;
  nextAction: string | null; nextActionAt: string | null; openOpportunities: number; openOpportunitiesCents: number; contracts: number; openTasks: number; lateTasks: number;
  globalCents?: number; recurringCents?: number; consumedCents?: number;
};
type Kpi = { key: string; label: string; value: number | null; unit?: '%' | 'brl' | 'brl_mes'; hint: string };
type Funnel = { pipeline: { id: string; name: string } | null; stages: { key: string; name: string; color: string | null }[]; cards: Card[]; kpis: Kpi[] | null; riskPct: number };

const KPI_ICON: Record<string, JSX.Element> = {
  contas: <UserRound className="h-6 w-6" />, saudaveis: <HeartPulse className="h-6 w-6" />, mrr: <Wallet className="h-6 w-6" />,
  risco: <AlertTriangle className="h-6 w-6" />, renovacoes: <CalendarClock className="h-6 w-6" />, expansao: <TrendingUp className="h-6 w-6" />,
};
const KPI_TONE: Record<string, string> = { contas: 'bg-primary-soft text-primary', saudaveis: 'bg-success-soft text-success', mrr: 'bg-primary-soft text-primary', risco: 'bg-danger-soft text-danger', renovacoes: 'bg-warning-soft text-[#9A4F08]', expansao: 'bg-success-soft text-success' };
const kpiText = (k: Kpi) => k.value === null ? '—' : k.unit === '%' ? `${k.value}%` : k.unit === 'brl' || k.unit === 'brl_mes' ? fmtBRL(k.value) : k.value.toLocaleString('pt-BR');
const healthTone = (h: number | null) => h === null ? 'bg-surface-2 text-muted' : h >= 75 ? 'bg-success-soft text-success' : h >= 50 ? 'bg-warning-soft text-[#9A4F08]' : 'bg-danger-soft text-danger';
/** Macro etapas do playbook de CS: cada etapa do funil pertence a uma (rótulo e prazo de referência no topo da coluna). */
const MACRO_OF: Record<string, { name: string; ref: string; tone: string }> = (() => {
  const on = { name: 'Onboarding', ref: '90 dias', tone: 'bg-primary-soft text-primary' };
  const go = { name: 'Ongoing', ref: '180 dias', tone: 'bg-success-soft text-success' };
  const ex = { name: 'Expansão', ref: '90 dias antes da renovação', tone: 'bg-warning-soft text-[#9A4F08]' };
  return { analise_demanda: on, planejamento: on, entrega: on, acompanhamento_inicial: on, adocao_engajamento: go, consolidacao_valor: go, expansao: ex };
})();
const daysSince = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));

export function CsFunnelPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAuth();
  const lookups = useLookups();
  const [q, setQ] = useState('');
  const [csmId, setCsmId] = useState('');
  const dq = useDebounced(q, 300);
  const key = ['cs', 'funnel', dq, csmId];
  const f = useQuery({ queryKey: key, queryFn: () => api<Funnel>(`/cs/funnel${qs({ q: dq || undefined, csmId: csmId || undefined })}`) });
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const move = useMutation({
    mutationFn: ({ card, to }: { card: Card; to: string }) => api(`/opportunities/${card.id}/transition`, { method: 'POST', body: { toStage: to, rowVersion: card.rowVersion } }),
    onMutate: async ({ card, to }) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<Funnel>(key);
      if (prev) qc.setQueryData<Funnel>(key, { ...prev, cards: prev.cards.map((c) => (c.id === card.id ? { ...c, stage: to, stageChangedAt: new Date().toISOString() } : c)) });
      return { prev };
    },
    onError: (e, _v, ctx) => { if (ctx?.prev) qc.setQueryData(key, ctx.prev); toast({ tone: 'error', message: e instanceof ApiError && e.status === 409 ? 'O card mudou: recarregamos o funil.' : (e as Error).message }); },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['cs', 'funnel'] }); },
  });
  const byStage = useMemo(() => {
    const m = new Map<string, Card[]>();
    for (const c of f.data?.cards ?? []) m.set(c.stage, [...(m.get(c.stage) ?? []), c]);
    return m;
  }, [f.data]);
  const csms = useMemo(() => [...new Map((f.data?.cards ?? []).map((c) => [c.csmId, c.csmName])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR')), [f.data]);
  void lookups;

  return (
    <div className="w-full">
      <PageHeader icon={<HeartHandshake className="h-9 w-9" strokeWidth={2.2} />} title="Funil do Sucesso do Cliente"
        subtitle="Uma conta por card, da análise da demanda à expansão. Oportunidades, contratos e todo o histórico ficam na conta." />
      <section aria-label="Indicadores" className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        {(f.data?.kpis ?? []).map((k) => (
          <div key={k.key} className="card flex items-start gap-3 p-4" title={k.hint}>
            <span className={clsx('flex h-11 w-11 shrink-0 items-center justify-center rounded-circle', KPI_TONE[k.key] ?? 'bg-surface-2 text-ink')}>{KPI_ICON[k.key] ?? <BarChart3 className="h-6 w-6" />}</span>
            <span className="min-w-0"><span className="num block break-words text-lg font-extrabold leading-tight text-ink">{kpiText(k)}{k.unit === 'brl_mes' && k.value !== null && <span className="ml-0.5 text-xs font-semibold text-muted">/mês</span>}</span><span className="block text-sm text-text">{k.label}</span><span className="block text-xs text-muted">{k.hint}</span></span>
          </div>
        ))}
        {!f.data && Array.from({ length: 6 }).map((_, i) => <div key={i} className="card h-[96px] animate-pulse" />)}
      </section>
      <div className="mb-4 flex flex-wrap items-center gap-3" role="search">
        <div className="relative min-w-[220px] flex-1 lg:max-w-[340px]">
          <label htmlFor="csf-q" className="sr-only">Buscar conta</label>
          <Search className="pointer-events-none absolute left-3 top-3 h-5 w-5 text-muted" aria-hidden />
          <Input id="csf-q" className="h-12 pl-10" placeholder="Buscar conta..." value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {can('clientes', 'equipe') && (
          <Select aria-label="CSM" className="h-12 w-auto min-w-[220px]" value={csmId} onChange={(e) => setCsmId(e.target.value)}>
            <option value="">Todos os CSMs</option>
            {csms.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
        )}
        <Link to="/quadro/sucesso_cliente" className="ml-auto inline-flex h-12 items-center gap-2 border border-line-strong bg-surface px-4 font-semibold text-ink hover:bg-surface-2"><FileSignature className="h-5 w-5" />Quadro de tarefas</Link>
      </div>
      {f.isError ? <ErrorState error={f.error} onRetry={() => f.refetch()} /> : f.isLoading ? <LoadingRows rows={6} /> : !f.data?.pipeline ? (
        <EmptyState title="Funil inativo" description="A jornada Sucesso do Cliente está inativa. Reative em Configurações → Jornadas." />
      ) : (
        <div className="scroll-thin flex gap-3 overflow-x-auto pb-3" aria-label="Funil do Sucesso do Cliente">
          {f.data.stages.map((st) => {
            const cards = byStage.get(st.key) ?? [];
            const mrr = cards.reduce((t, c) => t + c.mrrCents, 0);
            return (
              <section key={st.key} aria-label={st.name}
                className={clsx('flex w-[300px] shrink-0 flex-col border border-line bg-surface-2', over === st.key && 'ring-2 ring-primary')}
                onDragOver={(e) => { if (dragging) { e.preventDefault(); setOver(st.key); } }} onDragLeave={() => setOver((o) => (o === st.key ? null : o))}
                onDrop={(e) => { e.preventDefault(); setOver(null); const card = f.data!.cards.find((c) => c.id === dragging); setDragging(null); if (card && card.stage !== st.key) move.mutate({ card, to: st.key }); }}>
                <header className="border-b-4 bg-surface px-3 py-2" style={{ borderColor: st.color ?? '#2F5986' }}>
                  {MACRO_OF[st.key] && <p className={clsx('mb-1 inline-block px-1.5 text-2xs font-semibold', MACRO_OF[st.key]!.tone)} title={`Referência do playbook: ${MACRO_OF[st.key]!.ref}`}>{MACRO_OF[st.key]!.name} · {MACRO_OF[st.key]!.ref}</p>}
                  <p className="flex items-center justify-between gap-2 text-sm font-bold text-ink">{st.name}<span className="num bg-ink px-1.5 text-xs text-white">{cards.length}</span></p>
                  <p className="num text-xs text-muted">{fmtBRL(mrr)}/mês</p>
                </header>
                <ul className="flex min-h-[120px] flex-1 flex-col gap-2 p-2">
                  {cards.length === 0 && <li className="border border-dashed border-line-strong p-4 text-center text-sm text-muted">Nenhuma conta</li>}
                  {cards.map((c) => (
                    <li key={c.id} draggable onDragStart={() => setDragging(c.id)} onDragEnd={() => setDragging(null)}
                      className={clsx('cursor-grab border border-line bg-surface p-3 shadow-sm active:cursor-grabbing', dragging === c.id && 'opacity-50')}>
                      <button type="button" className="block w-full text-left" onClick={() => nav(`/sucesso/contas/${c.contactId}`)} aria-label={`Abrir a conta ${c.name}`}>
                        <span className="flex items-start justify-between gap-2"><b className="text-sm text-ink">{c.name}</b><span className={clsx('num shrink-0 px-1.5 text-xs font-bold', healthTone(c.health))} title={c.healthLabel ?? 'Health Score'}>{c.health === null ? 'HS —' : `HS ${c.health}`}</span></span>
                        <span className="mt-1 block text-xs text-muted">{c.csmName}{c.tier ? ` · Tier ${c.tier}` : ''}</span>
                        <span className="mt-2 grid grid-cols-3 gap-1 text-2xs">
                          {([['Recorrente', c.recurringCents ?? c.mrrCents, '/mês'], ['Global', c.globalCents ?? 0, ''], ['Consumido', c.consumedCents ?? 0, '']] as const).map(([l, v, suf]) => (
                            <span key={l} className="min-w-0"><span className="block text-muted">{l}</span><span className="num block truncate font-bold text-ink" title={`${fmtBRL(v)}${suf}`}>{fmtBRL(v)}</span></span>
                          ))}
                        </span>
                        <span className="mt-2 flex flex-wrap gap-1.5 text-2xs">
                          <span className="border border-line px-1.5 py-0.5">{c.contracts} contrato(s)</span>
                          <span className="border border-line px-1.5 py-0.5">{c.openOpportunities} oportunidade(s){c.openOpportunitiesCents ? ` · ${fmtBRL(c.openOpportunitiesCents)}` : ''}</span>
                          {c.daysToEnd !== null && c.daysToEnd <= 90 && <span className="bg-warning-soft px-1.5 py-0.5 font-semibold text-[#9A4F08]">vence em {c.daysToEnd}d</span>}
                          {c.ipcReviewDue && <span className="bg-primary-soft px-1.5 py-0.5 font-semibold text-primary" title="Revisão do IPC e da Classe Estratégica vencida (a cada 180 dias)">revisar IPC e classe</span>}
                        </span>
                        <span className="mt-2 flex items-center justify-between border-t border-line pt-2 text-xs">
                          <span className={clsx(c.lateTasks ? 'font-semibold text-danger' : c.openTasks ? 'text-text' : 'text-[#C2610C]')}>{c.lateTasks ? `${c.lateTasks} tarefa(s) atrasada(s)` : c.openTasks ? `${c.openTasks} tarefa(s) aberta(s)` : 'Sem tarefa'}</span>
                          <span className="num text-muted" title="Dias nesta etapa">{daysSince(c.stageChangedAt)}d</span>
                        </span>
                        {c.nextAction && <span className="mt-1 block truncate text-xs text-muted">Próximo: {c.nextAction}{c.nextActionAt ? ` · ${fmtDate(c.nextActionAt)}` : ''}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
