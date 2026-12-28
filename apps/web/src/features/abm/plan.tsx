/**
 * Marketing → ABM → Plano do trimestre: a gestão escolhe as contas-alvo do período a partir da base do CRM;
 * a pirâmide mostra só essas, no Tier que o score IPC indica (faixas aprovadas). Score e classe são do CRM, só leitura.
 */
import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { CalendarRange, History, Lock, Plus, SlidersHorizontal, Trash2, Triangle } from 'lucide-react';
import {
  ABM_PLAN_STATUS_LABELS, ABM_PYRAMID_TIER_LABELS, ABM_STRATEGIC_CLASSES, PENDING_LABELS, abmQuarterLabel, bandsText, quarterOf,
  type AbmPlanStatus, type AbmPyramidTier, type AbmTierBands, type PendingReason,
} from '@isp/domain';
import { api, qs } from '../../lib/api';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { useDebounced, useLookups } from '../../lib/hooks';
import { Button, Chip, EmptyState, ErrorState, FormField, Input, LoadingRows, Notice, Pagination, Select, Textarea, type Tone } from '../../components/ui/primitives';
import { Drawer, Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from '../contracts/shared';
import { AccountProfileDrawer } from './accountProfile';
import { QuarterPlays } from './quarterPlays';
import { QuarterResults } from './evaluation';
import { PlanInvestment } from './investment';

type PlanItem = { id: string; year: number; quarter: number; status: AbmPlanStatus; startsOn: string; endsOn: string; accounts: number };
type Acc = {
  contactId: string; name: string; market: 'B2G' | 'B2B'; city: string | null; ownerName: string | null; inAbm: boolean; clusters: string[]; score: number | null; assessedAt: string | null; classKey: string | null;
  crmTier: AbmPyramidTier | null; tier: AbmPyramidTier | null; tierOverride: number | null; tierOverrideReason: string | null; pending: PendingReason[]; justification: string | null; frozen: boolean;
};
type View = {
  plan: { id: string; year: number; quarter: number; status: AbmPlanStatus; startsOn: string; endsOn: string; objective: string | null; ownerId: string; ownerName: string | null; capacity: Partial<Record<'1' | '2' | '3', number>>; bands: (AbmTierBands & { version: number }) | null; approvedAt: string | null; closedAt: string | null; rowVersion: number };
  bands: AbmTierBands; accounts: Acc[]; hiddenAccounts: number;
  pyramid: { tiers: { tier: AbmPyramidTier; accounts: string[]; count: number; capacity: number | null; over: boolean; byClass: Record<string, number> }[]; pending: string[] };
  events: { id: string; type: string; payload: Record<string, unknown>; createdAt: string; actorName: string | null; contactName: string | null }[];
  you: { manage: boolean; select: boolean; selection: 'livre' | 'com_motivo' | 'bloqueada' };
};
const STATUS_TONE: Record<AbmPlanStatus, Tone> = { rascunho: 'neutral', aprovado: 'blue', em_execucao: 'green', encerrado: 'purple' };
const CLASS_TONE: Record<string, Tone> = { 'Reputação': 'purple', Potencial: 'sky', 'Expansão': 'green', 'Aposta Estratégica': 'orange' };
const TIER_BAR = { 1: 'w-[44%] bg-navy text-white', 2: 'w-[72%] bg-primary text-white', 3: 'w-full bg-primary-soft text-primary-text' } as const;
const EVENT_LABEL: Record<string, string> = {
  criado: 'Plano criado', alterado: 'Plano alterado', conta_incluida: 'Conta incluída', conta_retirada: 'Conta retirada', tier_ajustado: 'Tier ajustado',
  'status:aprovado': 'Plano aprovado', 'status:rascunho': 'Voltou para rascunho', 'status:em_execucao': 'Execução iniciada', 'status:encerrado': 'Plano encerrado',
};

export function QuarterPlan() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['abm-plans'], queryFn: () => api<{ items: PlanItem[]; bands: AbmTierBands & { version: number; custom: boolean }; you: { manage: boolean } }>('/abm/plans') });
  const [sel, setSel] = useState('');
  const [creating, setCreating] = useState(false);
  const [bandsOpen, setBandsOpen] = useState(false);
  const [clustersOpen, setClustersOpen] = useState(false);
  useEffect(() => {
    if (sel || !list.data?.items.length) return;
    const now = quarterOf(new Date().toLocaleDateString('en-CA'));
    setSel((list.data.items.find((p) => p.year === now.year && p.quarter === now.quarter) ?? list.data.items[0]!).id);
  }, [list.data, sel]);
  if (list.isLoading) return <LoadingRows rows={4} />;
  if (list.isError) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  const d = list.data!;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <FormField label="Trimestre" htmlFor="abm-plan-q">
          <Select id="abm-plan-q" className="w-72" value={sel} onChange={(e) => setSel(e.target.value)} disabled={!d.items.length}>
            {!d.items.length && <option value="">Nenhum plano ainda</option>}
            {d.items.map((p) => <option key={p.id} value={p.id}>{abmQuarterLabel(p.year, p.quarter)} · {ABM_PLAN_STATUS_LABELS[p.status]}</option>)}
          </Select>
        </FormField>
        <p className="pb-2 text-sm text-muted"><Triangle className="mr-1 inline h-3.5 w-3.5" aria-hidden />{bandsText(d.bands)}</p>
        <div className="ml-auto flex gap-2">
          {d.you.manage && <Button variant="secondary" onClick={() => setClustersOpen(true)}>Clusters</Button>}
          {d.you.manage && <Button variant="secondary" icon={<SlidersHorizontal className="h-4 w-4" />} onClick={() => setBandsOpen(true)}>Faixas de Tier</Button>}
          {d.you.manage && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>Planejar trimestre</Button>}
        </div>
      </div>
      {!d.items.length ? (
        <section className="card"><EmptyState icon={<CalendarRange />} title="Nenhum trimestre planejado" description="O ABM trabalha em ciclos trimestrais: a gestão escolhe as contas-alvo do período e a pirâmide mostra só essas." action={d.you.manage ? <Button variant="primary" onClick={() => setCreating(true)}>Planejar trimestre</Button> : undefined} /></section>
      ) : sel ? <PlanDetail id={sel} /> : null}
      <NewPlanModal open={creating} taken={d.items} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setSel(id); qc.invalidateQueries({ queryKey: ['abm-plans'] }); }} />
      <BandsModal open={bandsOpen} bands={d.bands} onClose={() => setBandsOpen(false)} />
      <ClustersModal open={clustersOpen} onClose={() => setClustersOpen(false)} />
    </div>
  );
}

function NewPlanModal({ open, taken, onClose, onCreated }: { open: boolean; taken: PlanItem[]; onClose: () => void; onCreated: (id: string) => void }) {
  const now = quarterOf(new Date().toLocaleDateString('en-CA'));
  const [f, setF] = useState({ year: now.year, quarter: now.quarter, objective: '' });
  const toast = useToast();
  const m = useMutation({ mutationFn: () => api<{ id: string }>('/abm/plans', { method: 'POST', body: { year: f.year, quarter: f.quarter, objective: f.objective.trim() || null } }), onSuccess: (r) => { toast({ tone: 'success', message: 'Plano criado em rascunho.' }); onCreated(r.id); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const dup = taken.some((p) => p.year === f.year && p.quarter === f.quarter);
  return (
    <Modal open={open} onClose={onClose} title="Planejar trimestre" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={dup || m.isPending} onClick={() => m.mutate()}>Criar rascunho</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Ano" htmlFor="np-y"><Input id="np-y" type="number" min={2024} max={2100} value={f.year} onChange={(e) => setF({ ...f, year: Number(e.target.value) })} /></FormField>
        <FormField label="Trimestre" htmlFor="np-q"><Select id="np-q" value={f.quarter} onChange={(e) => setF({ ...f, quarter: Number(e.target.value) })}>{[1, 2, 3, 4].map((q) => <option key={q} value={q}>{q}º trimestre</option>)}</Select></FormField>
      </div>
      <FormField label="Objetivo do trimestre" htmlFor="np-o" className="mt-3" hint="Obrigatório para aprovar; pode ficar para depois."><Textarea id="np-o" rows={3} value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })} /></FormField>
      {dup ? <Notice tone="warning">Já existe um plano para {abmQuarterLabel(f.year, f.quarter)}.</Notice> : <p className="mt-3 text-sm text-muted">O plano começa vazio. Nenhuma conta ou play é copiada de outro trimestre; para reaproveitar, escolha as contas depois.</p>}
    </Modal>
  );
}

function BandsModal({ open, bands, onClose }: { open: boolean; bands: AbmTierBands; onClose: () => void }) {
  const [f, setF] = useState({ tier1Above: bands.tier1Above, tier2From: bands.tier2From, note: '' });
  useEffect(() => { if (open) setF({ tier1Above: bands.tier1Above, tier2From: bands.tier2From, note: '' }); }, [open, bands]);
  const qc = useQueryClient(); const toast = useToast();
  const m = useMutation({ mutationFn: () => api('/abm/plans/bands', { method: 'PUT', body: f }), onSuccess: () => { toast({ tone: 'success', message: 'Faixas salvas. Valem para planos ainda não aprovados.' }); qc.invalidateQueries({ queryKey: ['abm-plans'] }); qc.invalidateQueries({ queryKey: ['abm-plan'] }); onClose(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Modal open={open} onClose={onClose} title="Faixas de Tier pelo score IPC" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={f.note.trim().length < 5 || m.isPending} onClick={() => m.mutate()}>Salvar nova versão</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Tier 1: acima de" htmlFor="bd-1"><Input id="bd-1" type="number" value={f.tier1Above} onChange={(e) => setF({ ...f, tier1Above: Number(e.target.value) })} /></FormField>
        <FormField label="Tier 2: a partir de" htmlFor="bd-2"><Input id="bd-2" type="number" value={f.tier2From} onChange={(e) => setF({ ...f, tier2From: Number(e.target.value) })} /></FormField>
      </div>
      <p className="mt-2 text-sm text-muted">{bandsText(f)}. O score continua sendo calculado no Sucesso do Cliente.</p>
      <FormField label="Motivo da mudança" htmlFor="bd-n" className="mt-3" required><Textarea id="bd-n" rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></FormField>
      <Notice>Planos já aprovados mantêm as faixas gravadas na aprovação.</Notice>
    </Modal>
  );
}

function PlanDetail({ id }: { id: string }) {
  const qc = useQueryClient(); const toast = useToast();
  const v = useQuery({ queryKey: ['abm-plan', id], queryFn: () => api<View>(`/abm/plans/${id}`) });
  const [adding, setAdding] = useState(false);
  const [step, setStep] = useState<AbmPlanStatus | null>(null);
  const [removing, setRemoving] = useState<Acc | null>(null);
  const [tiering, setTiering] = useState<Acc | null>(null);
  const [editing, setEditing] = useState(false);
  const [profile, setProfile] = useState<string | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['abm-plan', id] }); qc.invalidateQueries({ queryKey: ['abm-plans'] }); };
  if (v.isLoading) return <LoadingRows rows={5} />;
  if (v.isError) return <ErrorState error={v.error} onRetry={() => v.refetch()} />;
  const d = v.data!; const p = d.plan;
  const byId = new Map(d.accounts.map((a) => [a.contactId, a]));
  const next: { to: AbmPlanStatus; label: string; variant: 'primary' | 'secondary' }[] = !d.you.manage ? [] : p.status === 'rascunho' ? [{ to: 'aprovado', label: 'Aprovar plano', variant: 'primary' }]
    : p.status === 'aprovado' ? [{ to: 'rascunho', label: 'Voltar para rascunho', variant: 'secondary' }, { to: 'em_execucao', label: 'Iniciar execução', variant: 'primary' }]
    : p.status === 'em_execucao' ? [{ to: 'encerrado', label: 'Encerrar trimestre', variant: 'primary' }] : [];
  return (
    <>
      <section className="card p-5" aria-label={`Plano ${abmQuarterLabel(p.year, p.quarter)}`}>
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-bold text-ink">{abmQuarterLabel(p.year, p.quarter)}</h2>
              <Chip tone={STATUS_TONE[p.status]}>{p.status === 'encerrado' && <Lock className="h-3 w-3" aria-hidden />}{ABM_PLAN_STATUS_LABELS[p.status]}</Chip>
            </div>
            <p className="mt-1 text-sm text-muted">{fmtDate(p.startsOn)} a {fmtDate(p.endsOn)} · dono: {p.ownerName ?? '—'}{p.bands ? ` · faixas gravadas na aprovação: ${bandsText(p.bands)}` : ''}</p>
            <p className={clsx('mt-3 text-sm', p.objective ? 'text-ink' : 'text-muted italic')}>{p.objective ?? 'Sem objetivo definido. É obrigatório para aprovar.'}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {d.you.manage && p.status !== 'encerrado' && <Button variant="secondary" onClick={() => setEditing(true)}>Editar plano</Button>}
            {next.map((n) => <Button key={n.to} variant={n.variant} onClick={() => setStep(n.to)}>{n.label}</Button>)}
          </div>
        </div>
        {d.hiddenAccounts > 0 && <Notice>{d.hiddenAccounts} conta(s) do plano estão fora da sua carteira e não aparecem aqui nem nas contagens.</Notice>}
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className="card p-5" aria-label="Pirâmide do trimestre">
          <div className="mb-4 flex items-center justify-between gap-2"><h3 className="font-semibold text-ink">Pirâmide do trimestre</h3><span className="text-xs text-muted">só as contas-alvo do plano</span></div>
          <div className="flex flex-col items-center gap-2">
            {d.pyramid.tiers.map((t) => (
              <div key={t.tier} className={clsx('rounded-md px-4 py-3 text-center transition-all duration-300 motion-reduce:transition-none', TIER_BAR[t.tier])}>
                <p className="text-sm font-bold">{ABM_PYRAMID_TIER_LABELS[t.tier]}</p>
                <p className="num text-2xl font-bold">{t.count}{t.capacity != null && <span className="text-sm font-semibold opacity-80"> / {t.capacity}</span>}</p>
                {t.over && <p className="text-xs font-semibold">Acima da capacidade definida</p>}
              </div>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {ABM_STRATEGIC_CLASSES.map((c) => <div key={c} className="rounded-md border border-line p-2 text-center"><p className="text-xs text-muted">{c}</p><p className="num text-lg font-bold text-ink">{d.pyramid.tiers.reduce((s, t) => s + (t.byClass[c] ?? 0), 0)}</p></div>)}
          </div>
        </section>
        <section className="card p-5" aria-label="Pendências da origem">
          <h3 className="mb-1 font-semibold text-ink">Pendências da origem</h3>
          <p className="mb-3 text-sm text-muted">Sem score IPC completo ou sem classe estratégica. A correção é feita no CRM, não aqui.</p>
          {!d.pyramid.pending.length ? <p className="text-sm text-success-text">Nenhuma pendência nas contas do plano.</p> : (
            <ul className="divide-y divide-line">
              {d.pyramid.pending.map((cid) => { const a = byId.get(cid)!; return (
                <li key={cid} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <button type="button" className="link min-w-0 truncate text-left text-sm font-semibold" onClick={() => setProfile(cid)}>{a.name}</button>
                  <span className="flex flex-wrap gap-1">{a.pending.map((r) => <Chip key={r} tone="orange">{PENDING_LABELS[r]}</Chip>)}</span>
                </li>
              ); })}
            </ul>
          )}
        </section>
      </div>

      <section className="card overflow-hidden" aria-label="Contas-alvo do trimestre">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-4">
          <h3 className="font-semibold text-ink">Contas-alvo <span className="num text-muted">({d.accounts.length})</span></h3>
          {d.you.selection === 'com_motivo' && <span className="text-xs text-muted">Plano aprovado: incluir ou retirar exige motivo.</span>}
          {d.you.select && <Button className="ml-auto" variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>Escolher contas</Button>}
        </div>
        {!d.accounts.length ? <EmptyState title="Nenhuma conta-alvo escolhida" description="Escolha as contas da base do CRM que entram neste trimestre." action={d.you.select ? <Button variant="primary" onClick={() => setAdding(true)}>Escolher contas</Button> : undefined} /> : (
          <div className="scroll-thin relative overflow-x-auto">
            <table className="w-full min-w-[880px] text-left text-sm">
              <thead className="bg-surface-2 text-xs uppercase tracking-wide text-muted"><tr><th className="px-4 py-2">Conta</th><th className="px-4 py-2">Mercado</th><th className="px-4 py-2 text-right">Score IPC</th><th className="px-4 py-2">Tier</th><th className="px-4 py-2">Classe</th><th className="px-4 py-2">Avaliação</th><th className="px-4 py-2"><span className="sr-only">Ações</span></th></tr></thead>
              <tbody className="divide-y divide-line">
                {[...d.accounts].sort((a, b) => (a.tier ?? 9) - (b.tier ?? 9) || (b.score ?? -1) - (a.score ?? -1)).map((a) => (
                  <tr key={a.contactId}>
                    <td className="px-4 py-2"><button type="button" className="link text-left font-semibold" onClick={() => setProfile(a.contactId)}>{a.name}</button>{a.clusters.length > 0 && <p className="text-xs text-muted">{a.clusters.join(' · ')}</p>}{a.justification && <p className="text-xs text-muted">{a.justification}</p>}</td>
                    <td className="px-4 py-2"><Chip tone={a.market === 'B2G' ? 'purple' : 'sky'}>{a.market}</Chip></td>
                    <td className="num px-4 py-2 text-right font-semibold text-ink">{a.score ?? '—'}</td>
                    <td className="px-4 py-2">{a.tier ? <span className="font-semibold text-ink">Tier {a.tier}</span> : <span className="text-muted">—</span>}{a.tierOverride != null && <p className="text-xs text-muted" title={a.tierOverrideReason ?? ''}>ajustado (CRM: {a.crmTier ? `Tier ${a.crmTier}` : 'sem Tier'})</p>}</td>
                    <td className="px-4 py-2">{a.classKey ? <Chip tone={CLASS_TONE[a.classKey] ?? 'neutral'}>{a.classKey}</Chip> : <span className="text-muted">—</span>}</td>
                    <td className="px-4 py-2 text-muted">{a.assessedAt ? fmtDate(a.assessedAt) : '—'}</td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      {d.you.manage && p.status !== 'encerrado' && <Button size="sm" variant="ghost" onClick={() => setTiering(a)}>Ajustar Tier</Button>}
                      {d.you.select && <Button size="sm" variant="ghost" aria-label={`Retirar ${a.name}`} icon={<Trash2 className="h-4 w-4" />} onClick={() => setRemoving(a)} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <QuarterPlays planId={id} closed={p.status === 'encerrado'} />
      <QuarterResults planId={id} />
      <PlanInvestment planId={id} />

      {d.you.manage && d.events.length > 0 && (
        <details className="card p-4">
          <summary className="cursor-pointer font-semibold text-ink"><History className="mr-1 inline h-4 w-4" aria-hidden />Histórico do plano</summary>
          <ul className="mt-3 space-y-2 text-sm">
            {d.events.map((e) => <li key={e.id} className="flex flex-wrap gap-x-2"><span className="text-muted">{fmtDateTime(e.createdAt)}</span><span className="font-semibold text-ink">{EVENT_LABEL[e.type] ?? (e.type.startsWith('play:') ? 'Play do trimestre' : e.type)}</span>{e.contactName && <span>{e.contactName}</span>}{typeof (e.payload.reason ?? e.payload.justification ?? e.payload.note) === 'string' && <span className="text-muted">· {String(e.payload.reason ?? e.payload.justification ?? e.payload.note)}</span>}<span className="text-muted">· {e.actorName ?? 'sistema'}</span></li>)}
          </ul>
        </details>
      )}

      <SelectDrawer open={adding} planId={id} needsReason={d.you.selection === 'com_motivo'} onClose={() => setAdding(false)} onDone={refresh} />
      <StepModal view={d} to={step} onClose={() => setStep(null)} onDone={() => { setStep(null); refresh(); toast({ tone: 'success', message: 'Plano atualizado.' }); }} />
      <EditPlanModal open={editing} view={d} onClose={() => setEditing(false)} onDone={() => { setEditing(false); refresh(); }} />
      <ReasonModal open={!!removing} title={`Retirar ${removing?.name ?? ''} do plano`} required={d.you.selection === 'com_motivo'} confirm="Retirar" onClose={() => setRemoving(null)}
        run={(reason) => api(`/abm/plans/${id}/accounts/${removing!.contactId}/remove`, { method: 'POST', body: { reason: reason || undefined } })} onDone={() => { setRemoving(null); refresh(); }} />
      <AccountProfileDrawer contactId={profile} onClose={() => setProfile(null)} />
      <TierModal acc={tiering} planId={id} onClose={() => setTiering(null)} onDone={() => { setTiering(null); refresh(); }} />
    </>
  );
}

function StepModal({ view, to, onClose, onDone }: { view: View; to: AbmPlanStatus | null; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState(''); const toast = useToast();
  useEffect(() => setNote(''), [to]);
  const m = useMutation({ mutationFn: () => api(`/abm/plans/${view.plan.id}/status`, { method: 'POST', body: { rowVersion: view.plan.rowVersion, to, note: note.trim() || undefined } }), onSuccess: onDone, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  if (!to) return null;
  const text: Record<AbmPlanStatus, string> = {
    aprovado: `Aprovar grava as faixas atuais (${bandsText(view.bands)}) e, daqui em diante, incluir ou retirar conta exige motivo.`,
    rascunho: 'O plano volta para rascunho e as faixas gravadas na aprovação são liberadas.',
    em_execucao: 'O trimestre passa a ser executado. A seleção continua mudando só com motivo.',
    encerrado: 'Encerrar congela score, Tier e classe de cada conta como estão hoje. Mudanças posteriores no CRM não alteram o resultado do trimestre. Não dá para desfazer.',
  };
  const needNote = to === 'rascunho';
  return (
    <Modal open onClose={onClose} title={ABM_PLAN_STATUS_LABELS[to] === 'Encerrado' ? 'Encerrar trimestre' : to === 'rascunho' ? 'Voltar para rascunho' : to === 'aprovado' ? 'Aprovar plano' : 'Iniciar execução'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={m.isPending || (needNote && note.trim().length < 5)} onClick={() => m.mutate()}>Confirmar</Button></>}>
      <p className="text-sm text-ink">{text[to]}</p>
      {to === 'aprovado' && view.pyramid.pending.length > 0 && <Notice tone="warning">{view.pyramid.pending.length} conta(s) com pendência no CRM. Elas ficam fora da pirâmide até a correção.</Notice>}
      <FormField label={needNote ? 'Motivo' : 'Observação (opcional)'} htmlFor="st-n" className="mt-3" required={needNote}><Textarea id="st-n" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></FormField>
    </Modal>
  );
}

function EditPlanModal({ open, view, onClose, onDone }: { open: boolean; view: View; onClose: () => void; onDone: () => void }) {
  const users = useLookups().data?.users ?? [];
  const p = view.plan; const toast = useToast();
  const [f, setF] = useState({ objective: '', ownerId: '', c1: '', c2: '', c3: '' });
  useEffect(() => { if (open) setF({ objective: p.objective ?? '', ownerId: p.ownerId, c1: p.capacity['1']?.toString() ?? '', c2: p.capacity['2']?.toString() ?? '', c3: p.capacity['3']?.toString() ?? '' }); }, [open, p]);
  const num = (x: string) => (x.trim() === '' ? undefined : Number(x));
  const m = useMutation({ mutationFn: () => api(`/abm/plans/${p.id}`, { method: 'PATCH', body: { rowVersion: p.rowVersion, objective: f.objective.trim() || null, ownerId: f.ownerId, capacity: Object.fromEntries(Object.entries({ '1': num(f.c1), '2': num(f.c2), '3': num(f.c3) }).filter(([, x]) => x != null)) } }), onSuccess: onDone, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Modal open={open} onClose={onClose} title="Editar plano" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={m.isPending} onClick={() => m.mutate()}>Salvar</Button></>}>
      <FormField label="Objetivo do trimestre" htmlFor="ep-o"><Textarea id="ep-o" rows={3} value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })} /></FormField>
      <FormField label="Dono do plano" htmlFor="ep-u" className="mt-3"><Select id="ep-u" value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })}>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></FormField>
      <p className="mt-4 text-sm font-semibold text-ink">Capacidade por Tier (em branco = sem limite)</p>
      <div className="mt-2 grid grid-cols-3 gap-3">
        {(['c1', 'c2', 'c3'] as const).map((k, i) => <FormField key={k} label={`Tier ${i + 1}`} htmlFor={`ep-${k}`}><Input id={`ep-${k}`} type="number" min={0} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></FormField>)}
      </div>
    </Modal>
  );
}

function ReasonModal({ open, title, required, confirm, onClose, run, onDone }: { open: boolean; title: string; required: boolean; confirm: string; onClose: () => void; run: (reason: string) => Promise<unknown>; onDone: () => void }) {
  const [r, setR] = useState(''); const toast = useToast();
  useEffect(() => setR(''), [open]);
  const m = useMutation({ mutationFn: () => run(r.trim()), onSuccess: onDone, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={m.isPending || (required && r.trim().length < 5)} onClick={() => m.mutate()}>{confirm}</Button></>}>
      <FormField label={required ? 'Motivo' : 'Motivo (opcional)'} htmlFor="rs-r" required={required}><Textarea id="rs-r" rows={2} value={r} onChange={(e) => setR(e.target.value)} /></FormField>
      <p className="mt-2 text-sm text-muted">Fica registrado no histórico do plano.</p>
    </Modal>
  );
}

function TierModal({ acc, planId, onClose, onDone }: { acc: Acc | null; planId: string; onClose: () => void; onDone: () => void }) {
  const [t, setT] = useState(''); const [r, setR] = useState(''); const toast = useToast();
  useEffect(() => { setT(acc?.tierOverride?.toString() ?? ''); setR(''); }, [acc]);
  const m = useMutation({ mutationFn: () => api(`/abm/plans/${planId}/accounts/${acc!.contactId}/tier`, { method: 'POST', body: { tier: t ? Number(t) : null, reason: r.trim() } }), onSuccess: onDone, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Modal open={!!acc} onClose={onClose} title={`Ajustar Tier · ${acc?.name ?? ''}`} footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={m.isPending || r.trim().length < 5} onClick={() => m.mutate()}>Salvar ajuste</Button></>}>
      <p className="text-sm text-muted">Pelo score IPC: {acc?.crmTier ? `Tier ${acc.crmTier}` : 'sem Tier'}. O ajuste vale só neste plano e não muda score, categoria nem classe no CRM.</p>
      <FormField label="Tier no plano" htmlFor="tm-t" className="mt-3"><Select id="tm-t" value={t} onChange={(e) => setT(e.target.value)}><option value="">Seguir o score IPC</option>{[1, 2, 3].map((x) => <option key={x} value={x}>{ABM_PYRAMID_TIER_LABELS[x as AbmPyramidTier]}</option>)}</Select></FormField>
      <FormField label="Motivo" htmlFor="tm-r" className="mt-3" required><Textarea id="tm-r" rows={2} value={r} onChange={(e) => setR(e.target.value)} /></FormField>
    </Modal>
  );
}

type BaseRow = { contactId: string; name: string; market: 'B2G' | 'B2B'; city: string | null; clusters?: string[]; score: number | null; tier: AbmPyramidTier | null; classKey: string | null; inAbm: boolean; pending: PendingReason[] };
function SelectDrawer({ open, planId, needsReason, onClose, onDone }: { open: boolean; planId: string; needsReason: boolean; onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<'base' | 'anterior'>('base');
  const [f, setF] = useState({ q: '', market: '', tier: '', classKey: '', clusterId: '', inAbm: false, page: 1 });
  const clusters = useQuery({ enabled: open, queryKey: ['abm-clusters'], queryFn: () => api<{ items: { id: string; name: string; active: boolean }[] }>('/abm/clusters') });
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [why, setWhy] = useState('');
  const toast = useToast();
  const q = useDebounced(f.q, 300);
  useEffect(() => { if (open) { setPicked(new Map()); setWhy(''); setMode('base'); } }, [open]);
  const base = useQuery({ enabled: open && mode === 'base', placeholderData: keepPreviousData, queryKey: ['abm-plan-base', planId, q, f.market, f.tier, f.classKey, f.clusterId, f.inAbm, f.page],
    queryFn: () => api<{ items: BaseRow[]; total: number; page: number; pageSize: number }>(`/abm/plans/${planId}/base${qs({ q: q || undefined, market: f.market || undefined, tier: f.tier || undefined, classKey: f.classKey || undefined, clusterId: f.clusterId || undefined, inAbm: f.inAbm ? 'true' : undefined, page: f.page })}`) });
  const prev = useQuery({ enabled: open && mode === 'anterior', queryKey: ['abm-plan-reuse', planId], queryFn: () => api<{ from: { year: number; quarter: number } | null; items: (BaseRow & { alreadyIn: boolean })[] }>(`/abm/plans/${planId}/reuse`) });
  const m = useMutation({ mutationFn: () => api<{ added: number }>(`/abm/plans/${planId}/accounts`, { method: 'POST', body: { contactIds: [...picked.keys()], justification: why.trim() || undefined } }),
    onSuccess: (r) => { toast({ tone: 'success', message: `${r.added} conta(s) incluída(s) no plano.` }); onDone(); onClose(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const toggle = (r: BaseRow) => setPicked((m0) => { const m1 = new Map(m0); if (m1.has(r.contactId)) m1.delete(r.contactId); else m1.set(r.contactId, r.name); return m1; });
  const rows = useMemo(() => (mode === 'base' ? base.data?.items ?? [] : (prev.data?.items ?? []).filter((x) => !x.alreadyIn)), [mode, base.data, prev.data]);
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p, page: p.page ?? 1 });
  return (
    <Drawer open={open} onClose={onClose} title="Escolher contas-alvo" width="lg"
      footer={<><span className="mr-auto text-sm text-muted"><span className="num font-semibold text-ink">{picked.size}</span> selecionada(s)</span><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!picked.size || m.isPending || (needsReason && why.trim().length < 5)} onClick={() => m.mutate()}>Incluir no plano</Button></>}>
      <div className="mb-3 inline-flex rounded-md border border-line p-0.5" role="group" aria-label="Origem">
        {([['base', 'Base do CRM'], ['anterior', 'Plano anterior']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)} className={clsx('rounded px-3 py-1.5 text-sm font-semibold', mode === k ? 'bg-primary text-white' : 'text-muted hover:text-ink')}>{l}</button>)}
      </div>
      {mode === 'base' ? (
        <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <FormField label="Buscar" htmlFor="sd-q" className="col-span-2"><Input id="sd-q" value={f.q} onChange={(e) => set({ q: e.target.value })} /></FormField>
          <FormField label="Mercado" htmlFor="sd-m"><Select id="sd-m" value={f.market} onChange={(e) => set({ market: e.target.value })}><option value="">Todos</option><option value="B2G">B2G</option><option value="B2B">B2B</option></Select></FormField>
          <FormField label="Tier" htmlFor="sd-t"><Select id="sd-t" value={f.tier} onChange={(e) => set({ tier: e.target.value })}><option value="">Todos</option>{[1, 2, 3].map((t) => <option key={t} value={t}>Tier {t}</option>)}<option value="sem">Sem score</option></Select></FormField>
          <FormField label="Cluster" htmlFor="sd-k" className="col-span-2"><Select id="sd-k" value={f.clusterId} onChange={(e) => set({ clusterId: e.target.value })}><option value="">Todos</option>{(clusters.data?.items ?? []).filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></FormField>
          <FormField label="Classe" htmlFor="sd-c" className="col-span-2"><Select id="sd-c" value={f.classKey} onChange={(e) => set({ classKey: e.target.value })}><option value="">Todas</option>{ABM_STRATEGIC_CLASSES.map((c) => <option key={c} value={c}>{c}</option>)}<option value="sem">Sem classe</option></Select></FormField>
          <label className="col-span-2 flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={f.inAbm} onChange={(e) => set({ inAbm: e.target.checked })} />Só contas já acompanhadas no ABM</label>
        </div>
      ) : <p className="mb-3 text-sm text-muted">{prev.data?.from ? `Contas de ${abmQuarterLabel(prev.data.from.year, prev.data.from.quarter)}, com score e classe de hoje. Nada entra sem você marcar.` : 'Não há plano anterior.'}</p>}
      {(mode === 'base' ? base.isLoading : prev.isLoading) ? <LoadingRows rows={6} /> : !rows.length ? <EmptyState title="Nenhuma conta encontrada" description={mode === 'base' ? 'Ajuste os filtros. Contas novas entram pelo CRM.' : 'Todas já estão neste plano.'} /> : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {rows.map((r) => (
            <li key={r.contactId}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-surface-2">
                <input type="checkbox" checked={picked.has(r.contactId)} onChange={() => toggle(r)} aria-label={r.name} />
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-ink">{r.name}</span><span className="flex flex-wrap gap-1 pt-0.5"><Chip tone={r.market === 'B2G' ? 'purple' : 'sky'}>{r.market}</Chip>{r.classKey && <Chip tone={CLASS_TONE[r.classKey] ?? 'neutral'}>{r.classKey}</Chip>}{r.inAbm && <Chip tone="blue">No ABM</Chip>}{(r.clusters ?? []).map((c) => <Chip key={c}>{c}</Chip>)}{r.pending.map((x) => <Chip key={x} tone="orange">{PENDING_LABELS[x]}</Chip>)}</span></span>
                <span className="w-20 text-right"><span className="num block font-bold text-ink">{r.score ?? '—'}</span><span className="text-xs text-muted">{r.tier ? `Tier ${r.tier}` : 'sem Tier'}</span></span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {mode === 'base' && base.data && base.data.total > base.data.pageSize && <div className="mt-3"><Pagination page={f.page} pageSize={base.data.pageSize} total={base.data.total} onPage={(p) => setF({ ...f, page: p })} noun="contas" /></div>}
      <FormField label={needsReason ? 'Motivo da inclusão' : 'Justificativa (opcional)'} htmlFor="sd-w" className="mt-4" required={needsReason} hint={needsReason ? 'O plano já foi aprovado.' : undefined}><Textarea id="sd-w" rows={2} value={why} onChange={(e) => setWhy(e.target.value)} /></FormField>
    </Drawer>
  );
}

function ClustersModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ enabled: open, queryKey: ['abm-clusters'], queryFn: () => api<{ items: { id: string; name: string; problem: string | null; active: boolean; accounts: number }[] }>('/abm/clusters') });
  const [f, setF] = useState({ name: '', problem: '' });
  const done = () => { qc.invalidateQueries({ queryKey: ['abm-clusters'] }); qc.invalidateQueries({ queryKey: ['abm-plan'] }); };
  const add = useMutation({ mutationFn: () => api('/abm/clusters', { method: 'POST', body: { name: f.name.trim(), problem: f.problem.trim() || null } }), onSuccess: () => { setF({ name: '', problem: '' }); done(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const toggle = useMutation({ mutationFn: (x: { id: string; active: boolean }) => api(`/abm/clusters/${x.id}`, { method: 'PATCH', body: { active: x.active } }), onSuccess: done, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Modal open={open} onClose={onClose} title="Clusters por desafio" size="lg" footer={<Button variant="secondary" onClick={onClose}>Fechar</Button>}>
      {q.isLoading ? <LoadingRows rows={4} /> : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {(q.data?.items ?? []).map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1"><p className={clsx('font-semibold', c.active ? 'text-ink' : 'text-muted line-through')}>{c.name}</p>{c.problem && <p className="text-xs text-muted">{c.problem}</p>}</div>
              <span className="num text-xs text-muted">{c.accounts} conta(s)</span>
              <Button size="sm" variant="ghost" onClick={() => toggle.mutate({ id: c.id, active: !c.active })}>{c.active ? 'Desativar' : 'Reativar'}</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-end">
        <FormField label="Novo cluster" htmlFor="cl-n"><Input id="cl-n" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></FormField>
        <FormField label="Portfólio / problema" htmlFor="cl-p"><Input id="cl-p" value={f.problem} onChange={(e) => setF({ ...f, problem: e.target.value })} /></FormField>
        <Button variant="primary" disabled={f.name.trim().length < 2 || add.isPending} onClick={() => add.mutate()}>Adicionar</Button>
      </div>
      <p className="mt-3 text-xs text-muted">Desativar não apaga: as contas mantêm o vínculo e o histórico.</p>
    </Modal>
  );
}
