/**
 * Plano do trimestre → Plays do trimestre: criar a partir de um modelo da biblioteca, escolher as contas-alvo,
 * definir o plano de medição, simular as tarefas, mandar para revisão, aprovar e acompanhar a execução.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Plus } from 'lucide-react';
import {
  CLASS_KPI_HINTS, EVIDENCE_SOURCES, EVIDENCE_SOURCE_LABELS, KPI_COMPARATORS, KPI_COMPARATOR_LABELS, KPI_UNITS, KPI_UNIT_LABELS, QPLAY_STATUSES, QPLAY_STATUS_LABELS,
  blankMeasurement, measurementErrors, simulatePlay, approvalErrors,
  type MeasurementPlan, type QPlayStatus,
} from '@isp/domain';
import { api } from '../../lib/api';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { useLookups } from '../../lib/hooks';
import { Button, Chip, EmptyState, ErrorState, FormField, Input, LoadingRows, Notice, Select, Textarea, type Tone } from '../../components/ui/primitives';
import { Drawer, Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from '../contracts/shared';
import { useAuth } from '../../auth/AuthProvider';
import { EvaluationPanel } from './evaluation';
import { InvestmentPanel } from './investment';

type Progress = { done: number; base: number; open: number; pct: number | null; label: string };
type Item = { id: string; title: string; playName: string; status: QPlayStatus; market: string; clusterName: string | null; ownerName: string | null; accounts: number; deadlineOn: string | null; progress: Progress };
type Candidate = { contactId: string; name: string; market: 'B2G' | 'B2B'; score: number | null; tier: number | null; classKey: string | null; clusterIds: string[] };
type CatalogPlay = { id: string; name: string; objective: string; version: number; steps: { title: string; dayOffset: number }[]; successCriteria: string };
const TONE: Record<QPlayStatus, Tone> = { rascunho: 'neutral', revisao: 'yellow', aprovado: 'blue', agendado: 'sky', em_execucao: 'green', pausado: 'orange', concluido: 'purple', cancelado: 'red' };

function Bar({ p }: { p: Progress }) {
  return (
    <div className="flex items-center gap-2" title={p.pct == null ? 'Sem ações' : `${p.done} de ${p.base} ações`}>
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-surface-2"><div className="h-full bg-primary transition-all duration-300 motion-reduce:transition-none" style={{ width: `${p.pct ?? 0}%` }} /></div>
      <span className="num text-xs text-muted">{p.label}</span>
    </div>
  );
}

export function QuarterPlays({ planId, closed }: { planId: string; closed: boolean }) {
  const [f, setF] = useState({ status: '', market: '' });
  const q = useQuery({ queryKey: ['abm-qplays', planId, f.status, f.market], queryFn: () => api<{ items: Item[]; you: { edit: boolean; manage: boolean } }>(`/abm/plans/${planId}/plays?${new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString()}`) });
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="card overflow-hidden" aria-label="Plays do trimestre">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-4">
        <h3 className="font-semibold text-ink">Plays do trimestre</h3>
        <Select aria-label="Filtrar situação" className="h-9 w-52" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">Todas as situações</option>{QPLAY_STATUSES.map((x) => <option key={x} value={x}>{QPLAY_STATUS_LABELS[x]}</option>)}</Select>
        <Select aria-label="Filtrar mercado" className="h-9 w-36" value={f.market} onChange={(e) => setF({ ...f, market: e.target.value })}><option value="">B2G e B2B</option><option value="B2G">B2G</option><option value="B2B">B2B</option></Select>
        {q.data?.you.edit && !closed && <Button className="ml-auto" variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>Nova play</Button>}
      </div>
      {q.isLoading ? <LoadingRows rows={3} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data!.items.length ? (
        <EmptyState title="Nenhuma play no trimestre" description="Escolha um modelo da biblioteca, as contas-alvo e como o resultado será medido." action={q.data!.you.edit && !closed ? <Button variant="primary" onClick={() => setCreating(true)}>Nova play</Button> : undefined} />
      ) : (
        <ul className="divide-y divide-line">
          {q.data!.items.map((it) => (
            <li key={it.id}>
              <button type="button" className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left hover:bg-surface-2" onClick={() => setOpen(it.id)}>
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-ink">{it.title}</span><span className="block truncate text-xs text-muted">{it.playName} · {it.accounts} conta(s){it.market !== 'ambos' ? ` · ${it.market}` : ''}{it.clusterName ? ` · ${it.clusterName}` : ''}{it.ownerName ? ` · dono: ${it.ownerName}` : ''}{it.deadlineOn ? ` · prazo ${fmtDate(it.deadlineOn)}` : ''}</span></span>
                <Bar p={it.progress} />
                <Chip tone={TONE[it.status]}>{QPLAY_STATUS_LABELS[it.status]}</Chip>
              </button>
            </li>
          ))}
        </ul>
      )}
      {creating && <PlayForm planId={planId} onClose={() => setCreating(false)} onDone={(id) => { setCreating(false); setOpen(id); }} />}
      {open && <PlayDetail id={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

type FormState = { playId: string; title: string; market: 'B2G' | 'B2B' | 'ambos'; ownerId: string; validatorId: string; startOn: string; deadlineOn: string; contactIds: string[]; measurement: MeasurementPlan };
function PlayForm({ planId, existing, onClose, onDone }: { planId: string; existing?: { id: string; rowVersion: number; state: FormState; steps: { title: string; dayOffset: number }[] }; onClose: () => void; onDone: (id: string) => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const users = useLookups().data?.users ?? [];
  const c = useQuery({ queryKey: ['abm-qplay-cand', planId], queryFn: () => api<{ accounts: Candidate[]; plays: CatalogPlay[]; today: string }>(`/abm/plans/${planId}/plays/candidates`) });
  const [f, setF] = useState<FormState>(existing?.state ?? { playId: '', title: '', market: 'ambos', ownerId: '', validatorId: '', startOn: '', deadlineOn: '', contactIds: [], measurement: blankMeasurement() });
  const [tierF, setTierF] = useState('');
  useEffect(() => { if (c.data && !f.startOn && !existing) setF((x) => ({ ...x, startOn: c.data!.today, measurement: { ...x.measurement, baselineOn: c.data!.today } })); }, [c.data, existing, f.startOn]);
  const play = c.data?.plays.find((p) => p.id === f.playId) ?? (existing ? { id: '', name: '', objective: '', version: 0, steps: existing.steps, successCriteria: '' } : undefined);
  const m = f.measurement; const setM = (p: Partial<MeasurementPlan>) => setF({ ...f, measurement: { ...m, ...p } });
  const accounts = useMemo(() => (c.data?.accounts ?? []).filter((a) => (f.market === 'ambos' || a.market === f.market) && (!tierF || String(a.tier) === tierF)), [c.data, f.market, tierF]);
  const sim = play && f.startOn ? simulatePlay(play.steps, f.contactIds.length, f.startOn) : null;
  const errs = approvalErrors({ status: 'rascunho', accounts: f.contactIds.length, ownerId: f.ownerId || null, validatorId: f.validatorId || null, startOn: f.startOn || null, deadlineOn: f.deadlineOn || null, steps: play?.steps.length ?? 0, measurement: m });
  const classes = [...new Set((c.data?.accounts ?? []).filter((a) => f.contactIds.includes(a.contactId)).map((a) => a.classKey).filter(Boolean))] as string[];
  const save = useMutation({
    mutationFn: () => {
      const body = { title: f.title.trim(), market: f.market, ownerId: f.ownerId || null, validatorId: f.validatorId || null, startOn: f.startOn || null, deadlineOn: f.deadlineOn || null, contactIds: f.contactIds, measurement: m, clusterId: null };
      return existing ? api(`/abm/quarter-plays/${existing.id}`, { method: 'PATCH', body: { ...body, rowVersion: existing.rowVersion } }).then(() => ({ id: existing.id })) : api<{ id: string }>(`/abm/plans/${planId}/plays`, { method: 'POST', body: { ...body, playId: f.playId } });
    },
    onSuccess: (r) => { toast({ tone: 'success', message: existing ? 'Play atualizada.' : 'Play criada em rascunho.' }); qc.invalidateQueries({ queryKey: ['abm-qplays', planId] }); qc.invalidateQueries({ queryKey: ['abm-qplay'] }); onDone(r.id); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const num = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')));
  return (
    <Drawer open onClose={onClose} title={existing ? 'Editar play do trimestre' : 'Nova play do trimestre'} width="lg"
      footer={<><span className="mr-auto text-xs text-muted">{errs.length ? `Para revisão falta: ${errs[0]}` : 'Pronta para revisão.'}</span><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={save.isPending || !f.title.trim() || (!existing && !f.playId)} onClick={() => save.mutate()}>Salvar rascunho</Button></>}>
      {c.isLoading ? <LoadingRows rows={5} /> : c.isError ? <ErrorState error={c.error} onRetry={() => c.refetch()} /> : (
        <div className="space-y-5">
          <section className="space-y-3" aria-label="Modelo e responsáveis">
            {!existing && <FormField label="Modelo da biblioteca" htmlFor="qp-play" required><Select id="qp-play" value={f.playId} onChange={(e) => { const p = c.data!.plays.find((x) => x.id === e.target.value); setF({ ...f, playId: e.target.value, title: f.title || p?.name || '', measurement: { ...m, objective: m.objective || p?.objective || '' } }); }}><option value="">Escolha…</option>{c.data!.plays.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></FormField>}
            {play && !existing && <p className="text-xs text-muted">{play.steps.length} ação(ões) por conta · versão {play.version} (fica congelada nesta play) · {play.successCriteria}</p>}
            <FormField label="Nome da play no trimestre" htmlFor="qp-title" required><Input id="qp-title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></FormField>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <FormField label="Dono do resultado" htmlFor="qp-owner" required><Select id="qp-owner" value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })}><option value="">Escolha…</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></FormField>
              <FormField label="Valida a evidência" htmlFor="qp-val" required><Select id="qp-val" value={f.validatorId} onChange={(e) => setF({ ...f, validatorId: e.target.value })}><option value="">Escolha…</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></FormField>
              <FormField label="Início" htmlFor="qp-start" required><Input id="qp-start" type="date" value={f.startOn} onChange={(e) => setF({ ...f, startOn: e.target.value })} /></FormField>
              <FormField label="Prazo" htmlFor="qp-end" required><Input id="qp-end" type="date" value={f.deadlineOn} onChange={(e) => setF({ ...f, deadlineOn: e.target.value, measurement: { ...m, windowEnd: m.windowEnd || e.target.value } })} /></FormField>
            </div>
          </section>

          <section className="space-y-2" aria-label="Contas-alvo da play">
            <div className="flex flex-wrap items-end gap-2">
              <h4 className="mr-auto text-sm font-semibold text-ink">Contas-alvo <span className="num text-muted">({f.contactIds.length})</span></h4>
              <Select aria-label="Mercado" className="h-9 w-36" value={f.market} onChange={(e) => setF({ ...f, market: e.target.value as FormState['market'] })}><option value="ambos">B2G e B2B</option><option value="B2G">B2G</option><option value="B2B">B2B</option></Select>
              <Select aria-label="Tier" className="h-9 w-36" value={tierF} onChange={(e) => setTierF(e.target.value)}><option value="">Todos os Tiers</option>{[1, 2, 3].map((t) => <option key={t} value={t}>Tier {t}</option>)}</Select>
              <Button size="sm" variant="ghost" onClick={() => setF({ ...f, contactIds: [...new Set([...f.contactIds, ...accounts.map((a) => a.contactId)])] })}>Marcar as filtradas</Button>
            </div>
            <p className="text-xs text-muted">Só as contas-alvo deste trimestre aparecem aqui. Quem decide quem entra é você.</p>
            <ul className="scroll-thin max-h-60 divide-y divide-line overflow-y-auto rounded-md border border-line">
              {accounts.map((a) => (
                <li key={a.contactId}><label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-surface-2">
                  <input type="checkbox" aria-label={a.name} checked={f.contactIds.includes(a.contactId)} onChange={(e) => setF({ ...f, contactIds: e.target.checked ? [...f.contactIds, a.contactId] : f.contactIds.filter((x) => x !== a.contactId) })} />
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{a.name}</span>
                  <Chip tone={a.market === 'B2G' ? 'purple' : 'sky'}>{a.market}</Chip>{a.classKey && <Chip>{a.classKey}</Chip>}
                  <span className="w-16 text-right text-xs text-muted">{a.tier ? `Tier ${a.tier}` : 'sem Tier'}</span>
                </label></li>
              ))}
              {!accounts.length && <li className="px-3 py-3 text-sm text-muted">Nenhuma conta-alvo com esses filtros.</li>}
            </ul>
          </section>

          <section className="space-y-3" aria-label="Plano de medição">
            <h4 className="text-sm font-semibold text-ink">Plano de medição</h4>
            {classes.length > 0 && <div className="flex flex-wrap gap-2">{classes.filter((k) => CLASS_KPI_HINTS[k]).map((k) => <Button key={k} size="sm" variant="ghost" onClick={() => { const h = CLASS_KPI_HINTS[k]!; setM({ kpi: h.kpi, unit: h.unit, comparator: h.comparator, evidenceRequired: h.evidence, ...(h.unit === 'binario' ? { baseline: null, target: null } : {}) }); }}>Sugestão para {k}</Button>)}</div>}
            <FormField label="Objetivo estratégico" htmlFor="qp-obj" required><Textarea id="qp-obj" rows={2} value={m.objective} onChange={(e) => setM({ objective: e.target.value })} /></FormField>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField label="KPI principal" htmlFor="qp-kpi" required><Input id="qp-kpi" value={m.kpi} onChange={(e) => setM({ kpi: e.target.value })} /></FormField>
              <FormField label="Fonte de dados" htmlFor="qp-src" required><Input id="qp-src" placeholder="Ex.: CRM" value={m.source} onChange={(e) => setM({ source: e.target.value })} /></FormField>
            </div>
            <FormField label="Regra de cálculo" htmlFor="qp-rule" required><Input id="qp-rule" placeholder="Ex.: contas com demanda validada pelo Comercial" value={m.rule} onChange={(e) => setM({ rule: e.target.value })} /></FormField>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <FormField label="Unidade" htmlFor="qp-unit"><Select id="qp-unit" value={m.unit} onChange={(e) => { const u = e.target.value as MeasurementPlan['unit']; setM({ unit: u, ...(u === 'binario' ? { comparator: 'evento', baseline: null, target: null } : m.comparator === 'evento' ? { comparator: 'gte', baseline: 0 } : {}) }); }}>{KPI_UNITS.map((u) => <option key={u} value={u}>{KPI_UNIT_LABELS[u]}</option>)}</Select></FormField>
              <FormField label="Comparador" htmlFor="qp-cmp"><Select id="qp-cmp" value={m.comparator} onChange={(e) => setM({ comparator: e.target.value as MeasurementPlan['comparator'] })}>{KPI_COMPARATORS.map((x) => <option key={x} value={x}>{KPI_COMPARATOR_LABELS[x]}</option>)}</Select></FormField>
              {m.unit !== 'binario' && <FormField label="Linha de base" htmlFor="qp-base"><Input id="qp-base" inputMode="decimal" value={m.baseline ?? ''} onChange={(e) => setM({ baseline: num(e.target.value) })} /></FormField>}
              {m.unit !== 'binario' && <FormField label="Meta" htmlFor="qp-target"><Input id="qp-target" inputMode="decimal" value={m.target ?? ''} onChange={(e) => setM({ target: num(e.target.value) })} /></FormField>}
              <FormField label="Linha de base em" htmlFor="qp-bon"><Input id="qp-bon" type="date" value={m.baselineOn ?? ''} onChange={(e) => setM({ baselineOn: e.target.value || null })} /></FormField>
              <FormField label="Avaliar até" htmlFor="qp-win"><Input id="qp-win" type="date" value={m.windowEnd ?? ''} onChange={(e) => setM({ windowEnd: e.target.value || null })} /></FormField>
            </div>
            <FormField label="O que conta como sucesso parcial" htmlFor="qp-part"><Input id="qp-part" value={m.partialRule} onChange={(e) => setM({ partialRule: e.target.value })} /></FormField>
            <FormField label="Evidência exigida" htmlFor="qp-ev" required><Input id="qp-ev" value={m.evidenceRequired} onChange={(e) => setM({ evidenceRequired: e.target.value })} /></FormField>
            <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm"><legend className="mb-1 text-xs font-semibold text-muted">Fontes autorizadas</legend>{EVIDENCE_SOURCES.map((x) => <label key={x} className="flex items-center gap-1.5"><input type="checkbox" className="h-4 w-4 accent-primary" checked={m.evidenceSources.includes(x)} onChange={(e) => setM({ evidenceSources: e.target.checked ? [...m.evidenceSources, x] : m.evidenceSources.filter((y) => y !== x) })} />{EVIDENCE_SOURCE_LABELS[x]}</label>)}</fieldset>
            {measurementErrors(m).length > 0 && <p className="text-xs text-warning-text">{measurementErrors(m)[0]}</p>}
          </section>

          {sim && sim.tasks > 0 && (
            <section className="rounded-md border border-line bg-surface-2 p-3 text-sm" aria-label="Simulação das tarefas">
              <p className="font-semibold text-ink">Ao iniciar: {sim.tasks} tarefa(s), {sim.perAccount} por conta, de {fmtDate(sim.firstDue!)} a {fmtDate(sim.lastDue!)}.</p>
              <p className="mt-1 text-xs text-muted">{sim.schedule.map((x) => `${fmtDate(x.dueOn)} · ${x.title}`).join('  ·  ')}</p>
            </section>
          )}
        </div>
      )}
    </Drawer>
  );
}

type Detail = {
  play: { id: string; planId: string; title: string; playName: string; status: QPlayStatus; statusReason: string | null; market: 'B2G' | 'B2B' | 'ambos'; ownerId: string | null; validatorId: string | null; ownerName: string | null; validatorName: string | null; startOn: string | null; deadlineOn: string | null; measurement: MeasurementPlan; rowVersion: number };
  steps: { title: string; dayOffset: number }[]; successCriteria: string; accounts: { contactId: string; name: string; market: string; runId: string | null; runStatus: string | null; progress: Progress }[]; hiddenAccounts: number;
  progress: Progress; simulation: { tasks: number; firstDue: string | null; lastDue: string | null } | null;
  events: { id: string; type: string; payload: Record<string, unknown>; createdAt: string; actorName: string | null }[]; you: { edit: boolean; manage: boolean };
};
const ACTIONS: Partial<Record<QPlayStatus, { to: QPlayStatus; label: string; manager?: boolean; reason?: boolean; variant?: 'primary' | 'secondary' }[]>> = {
  rascunho: [{ to: 'revisao', label: 'Enviar para revisão', variant: 'primary' }, { to: 'cancelado', label: 'Cancelar', manager: true, reason: true }],
  revisao: [{ to: 'rascunho', label: 'Voltar para rascunho' }, { to: 'aprovado', label: 'Aprovar', manager: true, variant: 'primary' }],
  aprovado: [{ to: 'rascunho', label: 'Reabrir (rascunho)', manager: true, reason: true }, { to: 'agendado', label: 'Agendar', manager: true }, { to: 'em_execucao', label: 'Iniciar execução', manager: true, variant: 'primary' }],
  agendado: [{ to: 'em_execucao', label: 'Iniciar execução', manager: true, variant: 'primary' }, { to: 'cancelado', label: 'Cancelar', manager: true, reason: true }],
  em_execucao: [{ to: 'pausado', label: 'Pausar', manager: true, reason: true }, { to: 'cancelado', label: 'Cancelar', manager: true, reason: true }, { to: 'concluido', label: 'Concluir execução', manager: true, variant: 'primary' }],
  pausado: [{ to: 'em_execucao', label: 'Retomar', manager: true, variant: 'primary' }, { to: 'cancelado', label: 'Cancelar', manager: true, reason: true }],
};
const EV: Record<string, string> = { 'play:criada': 'Play criada', 'play:alterada': 'Play alterada', ...Object.fromEntries(QPLAY_STATUSES.map((x) => [`play:status:${x}`, `→ ${QPLAY_STATUS_LABELS[x]}`])) };

function PlayDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const me = useAuth().me?.user.id;
  const q = useQuery({ queryKey: ['abm-qplay', id], queryFn: () => api<Detail>(`/abm/quarter-plays/${id}`) });
  const [step, setStep] = useState<{ to: QPlayStatus; label: string; reason?: boolean } | null>(null);
  const [reason, setReason] = useState('');
  const [editing, setEditing] = useState(false);
  const move = useMutation({
    mutationFn: () => api(`/abm/quarter-plays/${id}/status`, { method: 'POST', body: { rowVersion: q.data!.play.rowVersion, to: step!.to, reason: reason.trim() || undefined } }),
    onSuccess: () => { toast({ tone: 'success', message: 'Play atualizada.' }); setStep(null); setReason(''); qc.invalidateQueries({ queryKey: ['abm-qplay', id] }); qc.invalidateQueries({ queryKey: ['abm-qplays'] }); qc.invalidateQueries({ queryKey: ['abm-plan'] }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const d = q.data;
  return (
    <Drawer open onClose={onClose} title={d ? d.play.title : 'Play do trimestre'} width="lg">
      {q.isLoading ? <LoadingRows rows={5} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : d && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={TONE[d.play.status]}>{QPLAY_STATUS_LABELS[d.play.status]}</Chip>
            <span className="text-sm text-muted">{d.play.playName} · dono: {d.play.ownerName ?? '—'} · valida: {d.play.validatorName ?? '—'}{d.play.startOn ? ` · ${fmtDate(d.play.startOn)} a ${d.play.deadlineOn ? fmtDate(d.play.deadlineOn) : '—'}` : ''}</span>
          </div>
          {d.play.statusReason && <Notice>Motivo: {d.play.statusReason}</Notice>}
          <div className="flex flex-wrap gap-2">
            {d.you.edit && <Button variant="secondary" onClick={() => setEditing(true)}>Editar</Button>}
            {(ACTIONS[d.play.status] ?? []).filter((a) => !a.manager || d.you.manage).map((a) => <Button key={a.to} variant={a.variant ?? 'secondary'} onClick={() => { setStep(a); setReason(''); }}>{a.label}</Button>)}
          </div>

          <section aria-label="Execução" className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-md border border-line p-3"><p className="text-xs text-muted">Execução</p><p className="num font-display text-2xl font-bold text-ink">{d.progress.label}</p><p className="text-xs text-muted">{d.progress.base ? `${d.progress.done} de ${d.progress.base} ações` : 'sem ações ainda'}</p></div>
            <div className="rounded-md border border-line p-3"><p className="text-xs text-muted">Contas</p><p className="num font-display text-2xl font-bold text-ink">{d.accounts.length + d.hiddenAccounts}</p></div>
            <div className="rounded-md border border-line p-3"><p className="text-xs text-muted">Meta</p><p className="font-display text-lg font-bold text-ink">{d.play.measurement.unit === 'binario' ? 'Evento' : `${d.play.measurement.baseline ?? '—'} → ${d.play.measurement.target ?? '—'}`}</p><p className="text-xs text-muted">{d.play.measurement.windowEnd ? `até ${fmtDate(d.play.measurement.windowEnd)}` : ''}</p></div>
          </section>
          <p className="text-xs text-muted">Concluir tarefas não é obter resultado: a avaliação do KPI é feita à parte, com a evidência validada.</p>

          <section aria-label="Plano de medição" className="rounded-md border border-line p-3 text-sm">
            <p className="font-semibold text-ink">{d.play.measurement.kpi || 'KPI não definido'}</p>
            <p className="text-muted">{d.play.measurement.objective}</p>
            <p className="mt-1 text-xs text-muted">{KPI_UNIT_LABELS[d.play.measurement.unit]} · {KPI_COMPARATOR_LABELS[d.play.measurement.comparator]} · fonte: {d.play.measurement.source || '—'} · regra: {d.play.measurement.rule || '—'}</p>
            <p className="mt-1 text-xs text-muted">Evidência: {d.play.measurement.evidenceRequired || '—'} ({d.play.measurement.evidenceSources.map((x) => EVIDENCE_SOURCE_LABELS[x]).join(', ')}) · parcial: {d.play.measurement.partialRule || '—'}</p>
          </section>

          {['em_execucao', 'pausado', 'concluido', 'cancelado'].includes(d.play.status) && <EvaluationPanel qpId={d.play.id} ownerIsMe={d.play.ownerId === me} closed={['concluido', 'cancelado'].includes(d.play.status)} />}
          <InvestmentPanel qpId={d.play.id} title={d.play.title} running={['em_execucao', 'pausado', 'concluido'].includes(d.play.status)} />

          <section aria-label="Contas da play">
            <h4 className="mb-2 text-sm font-semibold text-ink">Contas e andamento</h4>
            <ul className="divide-y divide-line rounded-md border border-line">
              {d.accounts.map((a) => <li key={a.contactId} className="flex items-center gap-3 px-3 py-2 text-sm"><span className="min-w-0 flex-1 truncate font-semibold text-ink">{a.name}</span><Chip tone={a.market === 'B2G' ? 'purple' : 'sky'}>{a.market}</Chip><Bar p={a.progress} /></li>)}
            </ul>
            {d.hiddenAccounts > 0 && <p className="mt-1 text-xs text-muted">{d.hiddenAccounts} conta(s) fora da sua carteira.</p>}
            {!d.accounts.some((a) => a.runId) && d.simulation && <p className="mt-2 text-xs text-muted">Ao iniciar: {d.simulation.tasks} tarefa(s){d.simulation.firstDue ? `, de ${fmtDate(d.simulation.firstDue)} a ${fmtDate(d.simulation.lastDue!)}` : ''}.</p>}
          </section>

          {d.events.length > 0 && (
            <details className="rounded-md border border-line p-3"><summary className="cursor-pointer text-sm font-semibold text-ink">Histórico</summary>
              <ul className="mt-2 space-y-1 text-xs">{d.events.map((e) => <li key={e.id}><span className="text-muted">{fmtDateTime(e.createdAt)}</span> · <span className="font-semibold text-ink">{EV[e.type] ?? e.type}</span>{typeof e.payload.reason === 'string' && e.payload.reason ? <span className="text-muted"> · {e.payload.reason}</span> : null} · <span className="text-muted">{e.actorName ?? 'sistema'}</span></li>)}</ul>
            </details>
          )}
        </div>
      )}
      {step && d && (
        <Modal open onClose={() => setStep(null)} title={step.label} footer={<><Button variant="secondary" onClick={() => setStep(null)}>Voltar</Button><Button variant="primary" disabled={move.isPending || (!!step.reason && reason.trim().length < 3)} onClick={() => move.mutate()}>Confirmar</Button></>}>
          {step.to === 'em_execucao' && !d.accounts.some((a) => a.runId) && <p className="text-sm text-ink">Isso cria {d.simulation?.tasks ?? 0} tarefa(s) para os responsáveis, uma por ação e por conta. Nenhuma oportunidade é criada.</p>}
          {step.to === 'aprovado' && <p className="text-sm text-ink">A meta, a linha de base e a evidência ficam valendo. Mudar depois exige reabrir a play.</p>}
          {step.to === 'cancelado' && <p className="text-sm text-ink">As tarefas em aberto são canceladas, com o motivo no histórico de cada uma.</p>}
          <FormField label={step.reason ? 'Motivo' : 'Observação (opcional)'} htmlFor="qp-reason" className="mt-3" required={!!step.reason}><Textarea id="qp-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></FormField>
        </Modal>
      )}
      {editing && d && <PlayForm planId={d.play.planId} existing={{ id: d.play.id, rowVersion: d.play.rowVersion, state: { playId: '', title: d.play.title, market: d.play.market, ownerId: d.play.ownerId ?? '', validatorId: d.play.validatorId ?? '', startOn: d.play.startOn ?? '', deadlineOn: d.play.deadlineOn ?? '', contactIds: d.accounts.map((a) => a.contactId), measurement: d.play.measurement }, steps: d.steps }} onClose={() => setEditing(false)} onDone={() => { setEditing(false); qc.invalidateQueries({ queryKey: ['abm-qplay', id] }); }} />}
    </Drawer>
  );
}
