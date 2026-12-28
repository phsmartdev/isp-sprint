/**
 * Painel ABM do trimestre (fase 7): estratégico, tático e operacional. Cada número mostra a base (denominador) e a
 * fonte; o que não tem fonte autorizada aparece como indisponível, nunca como zero.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ABM_PLAN_STATUS_LABELS, ABM_ROI_LABELS, QPLAY_STATUSES, QPLAY_STATUS_LABELS, abmQuarterLabel, quarterOf,
  type AbmPlanStatus, type QPlayStatus,
} from '@isp/domain';
import { api } from '../../lib/api';
import { fmtBRL, fmtDate } from '../../lib/format';
import { EmptyState, ErrorState, FormField, LoadingRows, Select } from '../../components/ui/primitives';

type PlanItem = { id: string; year: number; quarter: number; status: AbmPlanStatus };
type Panel = {
  period: { year: number; quarter: number; from: string; to: string; status: AbmPlanStatus }; accounts: number; hiddenAccounts: number;
  strategic: { pipeline: { count: number; valueCents: number; withoutValue: number }; won: { count: number; valueCents: number; byKind: Record<'aquisicao' | 'expansao', { count: number; valueCents: number }> }; lost: number; winRate: number | null; revenue: number | null; notes: string[]; source: string };
  tactical: { engaged: { count: number; base: number; pct: number | null }; coverage: { mapped: number; expected: number; pct: number | null }; meetings: { count: number; visits: number }; opportunities: { count: number; valueCents: number }; source: string };
  operational: {
    tiers: { tier: 1 | 2 | 3; count: number }[]; pending: number; byClass: Record<string, number>; plays: { total: number; byStatus: Record<QPlayStatus, number> };
    tasks: { done: number; total: number; pct: number | null };
    results: { successRate: number | null; success: number; partial: number; failed: number; evaluated: number; inEvaluation: number; cancelled: number; evolvedAccounts: number; targetAccounts: number; evolutionRate: number | null };
    investment: { planned: number; current: number; committed: number; realized: number; roi: { state: 'calculado' | 'em_apuracao' | 'nao_aplicavel'; pct: number | null } } | null;
    nextSteps: { contactId: string; name: string; nextStep: string; nextStepOn: string | null }[]; source: string;
  };
  you: { finance: boolean };
};
const pct = (v: number | null) => (v == null ? 'Indisponível' : `${v.toLocaleString('pt-BR')}%`);

function Tile({ label, value, sub, muted: m }: { label: string; value: string; sub?: ReactNode; muted?: boolean }) {
  const muted = m || value === 'Indisponível';
  return (
    <div className="rounded-md border border-line p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className={muted ? 'mt-1 font-display text-lg font-bold text-muted' : 'num mt-1 font-display text-2xl font-bold text-ink'}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted">{sub}</p>}
    </div>
  );
}
function Layer({ title, hint, source, children }: { title: string; hint: string; source: string; children: ReactNode }) {
  return (
    <section className="card p-5" aria-label={title}>
      <div className="mb-3"><h3 className="font-semibold text-ink">{title}</h3><p className="text-sm text-muted">{hint}</p></div>
      {children}
      <p className="mt-3 text-xs text-muted">Fonte: {source}</p>
    </section>
  );
}

export function AbmPanel() {
  const list = useQuery({ queryKey: ['abm-plans'], queryFn: () => api<{ items: PlanItem[] }>('/abm/plans') });
  const [sel, setSel] = useState('');
  useEffect(() => {
    if (sel || !list.data?.items.length) return;
    const now = quarterOf(new Date().toLocaleDateString('en-CA'));
    setSel((list.data.items.find((p) => p.year === now.year && p.quarter === now.quarter) ?? list.data.items[0]!).id);
  }, [list.data, sel]);
  const q = useQuery({ queryKey: ['abm-panel', sel], enabled: !!sel, queryFn: () => api<Panel>(`/abm/plans/${sel}/panel`) });
  if (list.isLoading) return <LoadingRows rows={4} />;
  if (list.isError) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  if (!list.data!.items.length) return <EmptyState title="Nenhum trimestre planejado" description="O painel aparece depois que existir um plano do trimestre (aba Plano do trimestre)." />;
  const d = q.data;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <FormField label="Trimestre" htmlFor="abm-panel-q">
          <Select id="abm-panel-q" className="w-72" value={sel} onChange={(e) => setSel(e.target.value)}>
            {list.data!.items.map((p) => <option key={p.id} value={p.id}>{abmQuarterLabel(p.year, p.quarter)} · {ABM_PLAN_STATUS_LABELS[p.status]}</option>)}
          </Select>
        </FormField>
        {d && <p className="pb-2 text-sm text-muted">Período {fmtDate(d.period.from)} a {fmtDate(d.period.to)} · {d.accounts} conta(s)-alvo{d.hiddenAccounts ? ` · ${d.hiddenAccounts} fora do seu nível de acesso (não entram nos números)` : ''}</p>}
      </div>
      {q.isLoading || !d ? <LoadingRows rows={6} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <>
        <Layer title="Estratégico" hint="O que as contas-alvo trouxeram em negócio. Pipeline não é receita." source={d.strategic.source}>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Tile label="Pipeline aberto" value={fmtBRL(d.strategic.pipeline.valueCents)} sub={`${d.strategic.pipeline.count} oportunidade(s)${d.strategic.pipeline.withoutValue ? ` · ${d.strategic.pipeline.withoutValue} sem valor` : ''}`} />
            <Tile label="Novos negócios no período" value={fmtBRL(d.strategic.won.valueCents)} sub={`${d.strategic.won.count} ganho(s): ${d.strategic.won.byKind.aquisicao.count} aquisição · ${d.strategic.won.byKind.expansao.count} expansão`} />
            <Tile label="Taxa de ganho" value={pct(d.strategic.winRate)} sub={`ganhos ÷ (ganhos + perdidos) = ${d.strategic.won.count} ÷ ${d.strategic.won.count + d.strategic.lost}`} />
            <Tile label="Receita realizada" value="Indisponível" muted sub="sem fonte financeira autorizada" />
          </div>
          <ul className="mt-2 space-y-0.5 text-xs text-muted">{d.strategic.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </Layer>

        <Layer title="Tático" hint="Se as contas estão se movendo: engajamento, quem já conhecemos e conversas." source={d.tactical.source}>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Tile label="Contas engajadas" value={pct(d.tactical.engaged.pct)} sub={`${d.tactical.engaged.count} de ${d.tactical.engaged.base} contas-alvo`} />
            <Tile label="Cobertura de stakeholders" value={pct(d.tactical.coverage.pct)} sub={`${d.tactical.coverage.mapped} de ${d.tactical.coverage.expected} papéis-chave mapeados`} />
            <Tile label="Reuniões no período" value={String(d.tactical.meetings.count)} sub={`concluídas · ${d.tactical.meetings.visits} visita(s)`} />
            <Tile label="Oportunidades abertas no período" value={String(d.tactical.opportunities.count)} sub={fmtBRL(d.tactical.opportunities.valueCents)} />
          </div>
        </Layer>

        <Layer title="Operacional" hint="Como está a execução do trimestre." source={d.operational.source}>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {d.operational.tiers.map((t) => <Tile key={t.tier} label={`Tier ${t.tier}`} value={String(t.count)} sub="conta(s)-alvo" />)}
            <Tile label="Pendências" value={String(d.operational.pending)} sub="sem score ou classe no CRM" />
          </div>
          <div className="mt-3 grid gap-3 lg:grid-cols-3">
            <div className="rounded-md border border-line p-3">
              <p className="text-sm font-semibold text-ink">Contas por classe</p>
              <ul className="mt-2 space-y-1 text-sm">{Object.entries(d.operational.byClass).map(([k, v]) => <li key={k} className="flex justify-between"><span className="text-text">{k === 'sem_classe' ? 'Sem classe' : k}</span><span className="num font-semibold text-ink">{v}</span></li>)}</ul>
            </div>
            <div className="rounded-md border border-line p-3">
              <p className="text-sm font-semibold text-ink">Plays ({d.operational.plays.total})</p>
              <ul className="mt-2 space-y-1 text-sm">{QPLAY_STATUSES.filter((k) => d.operational.plays.byStatus[k]).map((k) => <li key={k} className="flex justify-between"><span className="text-text">{QPLAY_STATUS_LABELS[k]}</span><span className="num font-semibold text-ink">{d.operational.plays.byStatus[k]}</span></li>)}</ul>
              {!d.operational.plays.total && <p className="mt-2 text-sm text-muted">Nenhuma play no trimestre.</p>}
              <p className="mt-3 text-xs text-muted">Ações das plays: {d.operational.tasks.total ? `${d.operational.tasks.done} de ${d.operational.tasks.total} concluídas (${pct(d.operational.tasks.pct)})` : 'indisponível (nenhuma play em execução)'}</p>
              {d.operational.tasks.total > 0 && <div className="mt-1 h-2 bg-surface-2" aria-hidden><div className="h-2 bg-primary" style={{ width: `${d.operational.tasks.pct ?? 0}%` }} /></div>}
            </div>
            <div className="rounded-md border border-line p-3">
              <p className="text-sm font-semibold text-ink">Resultados</p>
              <ul className="mt-2 space-y-1 text-sm">
                <li className="flex justify-between"><span className="text-text">Taxa de sucesso</span><span className="num font-semibold text-ink">{pct(d.operational.results.successRate)}</span></li>
                <li className="flex justify-between"><span className="text-text">Bem-sucedidas · parciais · sem sucesso</span><span className="num font-semibold text-ink">{d.operational.results.success} · {d.operational.results.partial} · {d.operational.results.failed}</span></li>
                <li className="flex justify-between"><span className="text-text">Em avaliação · canceladas</span><span className="num font-semibold text-ink">{d.operational.results.inEvaluation} · {d.operational.results.cancelled}</span></li>
                <li className="flex justify-between"><span className="text-text">Contas com evolução</span><span className="num font-semibold text-ink">{d.operational.results.evolvedAccounts} de {d.operational.results.targetAccounts}</span></li>
              </ul>
            </div>
          </div>
          {d.operational.investment && <p className="mt-4 text-sm font-semibold text-ink">Investimento das plays <span className="font-normal text-muted">(só Diretoria e Gestão do orçamento)</span></p>}
          {d.operational.investment && (
            <div className="mt-2 grid grid-cols-2 gap-2 lg:grid-cols-5">
              <Tile label="Previsto" value={fmtBRL(d.operational.investment.planned)} />
              <Tile label="Vigente" value={fmtBRL(d.operational.investment.current)} />
              <Tile label="Comprometido" value={fmtBRL(d.operational.investment.committed)} />
              <Tile label="Realizado" value={fmtBRL(d.operational.investment.realized)} />
              <Tile label="ROI financeiro" value={d.operational.investment.roi.state === 'calculado' ? `${d.operational.investment.roi.pct!.toLocaleString('pt-BR')}%` : ABM_ROI_LABELS[d.operational.investment.roi.state]} muted={d.operational.investment.roi.state !== 'calculado'} sub="só com margem validada" />
            </div>
          )}
          <div className="mt-3 rounded-md border border-line p-3">
            <p className="text-sm font-semibold text-ink">Próximos passos das contas-alvo</p>
            {d.operational.nextSteps.length ? <ul className="mt-2 divide-y divide-line text-sm">{d.operational.nextSteps.map((n) => <li key={n.contactId} className="flex flex-wrap gap-2 py-1.5"><span className="font-semibold text-ink">{n.name}</span><span className="min-w-0 flex-1 text-text">{n.nextStep}</span><span className="text-muted">{n.nextStepOn ? fmtDate(n.nextStepOn) : 'sem data'}</span></li>)}</ul>
              : <p className="mt-2 text-sm text-muted">Nenhuma conta-alvo com próximo passo registrado (aba Contas).</p>}
          </div>
        </Layer>
      </>}
    </div>
  );
}
