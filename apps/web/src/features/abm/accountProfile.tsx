/**
 * Ficha ABM da conta-alvo (aberta pelo plano do trimestre): resumo do CRM só leitura, clusters, hipótese,
 * receita potencial, próxima ação, evidências com grau de validação, cobertura de stakeholders e alertas.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Archive, ExternalLink } from 'lucide-react';
import {
  ABM_FUNCTION_LABELS, ABM_PLAN_STATUS_LABELS, EVIDENCE_ORIGINS, EVIDENCE_ORIGIN_LABELS, EVIDENCE_VALIDATIONS, EVIDENCE_VALIDATION_LABELS, PENDING_LABELS, abmQuarterLabel,
  type AbmFunction, type AbmPlanStatus, type EvidenceOrigin, type EvidenceValidation, type PendingReason,
} from '@isp/domain';
import { api } from '../../lib/api';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { Button, Chip, ErrorState, FormField, Input, LoadingRows, Select, Textarea, type Tone } from '../../components/ui/primitives';
import { Drawer, Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from '../contracts/shared';

type Profile = {
  account: { contactId: string; name: string; segment: string; market: 'B2G' | 'B2B'; city: string | null; ownerName: string | null; csmName: string | null; abmId: string | null };
  crm: { score: number | null; assessedAt: string | null; classKey: string | null; tier: number | null; pending: PendingReason[] };
  clusters: { id: string; name: string }[]; allClusters: { id: string; name: string; active: boolean }[];
  profile: { hypothesis: string | null; potentialRevenueCents: number | null; portfolio: string | null; nextAction: string | null; nextActionOn: string | null; rowVersion: number } | null;
  evidences: { id: string; origin: EvidenceOrigin; url: string | null; observedOn: string; note: string; validation: EvidenceValidation; createdByName: string | null }[]; archivedEvidences: number;
  evidenceSummary: Record<EvidenceValidation, number>;
  coverage: { rows: { fn: AbmFunction; mapped: number; reachable: number }[]; covered: number; expected: number; pct: number | null };
  plans: { id: string; year: number; quarter: number; status: AbmPlanStatus }[];
  alerts: string[]; history: { id: string; type: string; createdAt: string; actorName: string | null }[]; you: { edit: boolean };
};
const VAL_TONE: Record<EvidenceValidation, Tone> = { hipotese: 'yellow', em_validacao: 'sky', validada: 'green' };
const HIST: Record<string, string> = { ficha_alterada: 'Ficha atualizada', clusters_alterados: 'Clusters alterados', evidencia_criada: 'Evidência registrada', evidencia_validacao: 'Validação da evidência alterada', evidencia_arquivada: 'Evidência arquivada' };

export function AccountProfileDrawer({ contactId, onClose }: { contactId: string | null; onClose: () => void }) {
  const q = useQuery({ enabled: !!contactId, queryKey: ['abm-profile', contactId], queryFn: () => api<Profile>(`/abm/accounts/${contactId}/profile`) });
  return (
    <Drawer open={!!contactId} onClose={onClose} title={q.data ? `Ficha ABM · ${q.data.account.name}` : 'Ficha ABM'} width="lg">
      {q.isLoading ? <LoadingRows rows={6} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data ? <ProfileBody d={q.data} /> : null}
    </Drawer>
  );
}

function ProfileBody({ d }: { d: Profile }) {
  const qc = useQueryClient(); const toast = useToast();
  const refresh = () => { qc.invalidateQueries({ queryKey: ['abm-profile', d.account.contactId] }); qc.invalidateQueries({ queryKey: ['abm-plan'] }); };
  const [f, setF] = useState({ hypothesis: '', revenue: '', portfolio: '', nextAction: '', nextActionOn: '' });
  const [cl, setCl] = useState<string[]>([]);
  const [newEv, setNewEv] = useState(false);
  const [archiving, setArchiving] = useState<string | null>(null);
  useEffect(() => {
    const p = d.profile;
    setF({ hypothesis: p?.hypothesis ?? '', revenue: p?.potentialRevenueCents != null ? String(p.potentialRevenueCents / 100) : '', portfolio: p?.portfolio ?? '', nextAction: p?.nextAction ?? '', nextActionOn: p?.nextActionOn ?? '' });
    setCl(d.clusters.map((c) => c.id));
  }, [d]);
  const n = (x: string) => (x.trim() ? x.trim() : null);
  const saveProfile = useMutation({ mutationFn: () => api(`/abm/accounts/${d.account.contactId}/profile`, { method: 'PUT', body: { rowVersion: d.profile?.rowVersion, hypothesis: n(f.hypothesis), potentialRevenueCents: f.revenue.trim() ? Math.round(Number(f.revenue.replace(/\./g, '').replace(',', '.')) * 100) : null, portfolio: n(f.portfolio), nextAction: n(f.nextAction), nextActionOn: f.nextActionOn || null } }), onSuccess: () => { toast({ tone: 'success', message: 'Ficha salva.' }); refresh(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const saveClusters = useMutation({ mutationFn: (ids: string[]) => api(`/abm/accounts/${d.account.contactId}/clusters`, { method: 'PUT', body: { clusterIds: ids } }), onSuccess: refresh, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const setVal = useMutation({ mutationFn: (x: { id: string; validation: EvidenceValidation }) => api(`/abm/evidences/${x.id}`, { method: 'PATCH', body: { validation: x.validation } }), onSuccess: refresh, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const a = d.account, c = d.crm, ro = !d.you.edit;
  return (
    <div className="space-y-5">
      <section aria-label="Resumo do CRM" className="rounded-md border border-line p-4">
        <div className="flex flex-wrap items-center gap-2"><Chip tone={a.market === 'B2G' ? 'purple' : 'sky'}>{a.market}</Chip><span className="text-sm text-muted">{[a.city, a.ownerName ? `resp.: ${a.ownerName}` : 'sem responsável', a.csmName ? `CSM: ${a.csmName}` : null].filter(Boolean).join(' · ')}</span></div>
        <div className="mt-3 grid grid-cols-3 gap-3 text-center">
          <div><p className="text-xs text-muted">Score IPC</p><p className="num font-display text-2xl font-bold text-ink">{c.score ?? '—'}</p><p className="text-xs text-muted">{c.assessedAt ? `avaliado em ${fmtDate(c.assessedAt)}` : 'sem avaliação'}</p></div>
          <div><p className="text-xs text-muted">Tier</p><p className="font-display text-2xl font-bold text-ink">{c.tier ? `Tier ${c.tier}` : '—'}</p></div>
          <div><p className="text-xs text-muted">Classe estratégica</p><p className="pt-1 text-sm font-bold text-ink">{c.classKey ?? '—'}</p></div>
        </div>
        <p className="mt-3 text-xs text-muted">Score e classe vêm do CRM e só mudam lá. <Link to={`/customers/${a.contactId}`} className="link font-semibold">Abrir no CRM</Link>{a.abmId && <> · <Link to={`/abm/contas/${a.abmId}`} className="link font-semibold">Conta 360</Link></>}</p>
        {d.plans.length > 0 && <p className="mt-1 text-xs text-muted">Nos planos: {d.plans.map((p) => `${abmQuarterLabel(p.year, p.quarter)} (${ABM_PLAN_STATUS_LABELS[p.status]})`).join(' · ')}</p>}
      </section>

      {d.alerts.length > 0 && (
        <section aria-label="Alertas" className="rounded-md border border-warning-soft bg-warning-soft/40 p-3">
          <ul className="space-y-1 text-sm text-ink">{d.alerts.map((x) => <li key={x} className="flex gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning-text" aria-hidden />{x}</li>)}</ul>
          {c.pending.length > 0 && <p className="mt-2 text-xs text-muted">Pendência da origem: {c.pending.map((p) => PENDING_LABELS[p]).join(', ')}.</p>}
        </section>
      )}

      <section aria-label="Clusters">
        <h3 className="mb-2 font-semibold text-ink">Clusters</h3>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Clusters da conta">
          {d.allClusters.filter((x) => x.active || cl.includes(x.id)).map((x) => {
            const on = cl.includes(x.id);
            return <button key={x.id} type="button" disabled={ro || saveClusters.isPending} aria-pressed={on} onClick={() => { const next = on ? cl.filter((y) => y !== x.id) : [...cl, x.id]; setCl(next); saveClusters.mutate(next); }}
              className={on ? 'rounded-full border border-primary bg-primary px-3 py-1.5 text-sm font-semibold text-white' : 'rounded-full border border-line bg-surface px-3 py-1.5 text-sm font-semibold text-muted hover:text-ink disabled:opacity-60'}>{x.name}</button>;
          })}
        </div>
      </section>

      <section aria-label="Hipótese e próxima ação" className="space-y-3">
        <h3 className="font-semibold text-ink">Hipótese e próxima ação</h3>
        <FormField label="Hipótese" htmlFor="pf-h" hint="O que acreditamos sobre a conta e ainda precisa de validação."><Textarea id="pf-h" rows={3} disabled={ro} value={f.hypothesis} onChange={(e) => setF({ ...f, hypothesis: e.target.value })} /></FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Receita potencial (R$)" htmlFor="pf-r"><Input id="pf-r" inputMode="decimal" disabled={ro} value={f.revenue} onChange={(e) => setF({ ...f, revenue: e.target.value })} /></FormField>
          <FormField label="Portfólio" htmlFor="pf-p"><Input id="pf-p" disabled={ro} value={f.portfolio} onChange={(e) => setF({ ...f, portfolio: e.target.value })} /></FormField>
          <FormField label="Próxima ação" htmlFor="pf-n"><Input id="pf-n" disabled={ro} value={f.nextAction} onChange={(e) => setF({ ...f, nextAction: e.target.value })} /></FormField>
          <FormField label="Até" htmlFor="pf-d"><Input id="pf-d" type="date" disabled={ro} value={f.nextActionOn} onChange={(e) => setF({ ...f, nextActionOn: e.target.value })} /></FormField>
        </div>
        {!ro && <div className="flex justify-end"><Button variant="primary" disabled={saveProfile.isPending} onClick={() => saveProfile.mutate()}>Salvar ficha</Button></div>}
        {d.profile?.potentialRevenueCents != null && <p className="text-xs text-muted">Receita potencial é estimativa: não é pipeline nem retorno.</p>}
      </section>

      <section aria-label="Cobertura de stakeholders">
        <div className="mb-2 flex items-center gap-2"><h3 className="font-semibold text-ink">Cobertura de stakeholders</h3><span className="num ml-auto text-sm font-bold text-ink">{d.coverage.covered}/{d.coverage.expected}</span></div>
        <ul className="grid gap-2 sm:grid-cols-2">
          {d.coverage.rows.map((r) => <li key={r.fn} className="flex items-center justify-between rounded-md border border-line px-3 py-2 text-sm"><span className="text-ink">{ABM_FUNCTION_LABELS[r.fn]}</span>{r.reachable ? <Chip tone="green">{r.reachable} com contato</Chip> : r.mapped ? <Chip tone="yellow">sem contato</Chip> : <Chip tone="neutral">não mapeado</Chip>}</li>)}
        </ul>
        <p className="mt-2 text-xs text-muted">Vem dos papéis da aba Stakeholders. Contato = e-mail ou telefone cadastrado.{a.abmId && <> <Link to={`/abm/contas/${a.abmId}?t=stakeholders`} className="link font-semibold">Mapear stakeholders</Link></>}</p>
      </section>

      <section aria-label="Evidências">
        <div className="mb-2 flex items-center gap-2">
          <h3 className="font-semibold text-ink">Evidências</h3>
          <span className="text-xs text-muted">{EVIDENCE_VALIDATIONS.map((v) => `${d.evidenceSummary[v]} ${EVIDENCE_VALIDATION_LABELS[v].toLowerCase()}`).join(' · ')}</span>
          {!ro && <Button className="ml-auto" size="sm" variant="secondary" onClick={() => setNewEv(true)}>Nova evidência</Button>}
        </div>
        {!d.evidences.length ? <p className="text-sm text-muted">Nenhuma evidência. Sem dado não é zero: registre o que foi encontrado e de onde veio.</p> : (
          <ul className="divide-y divide-line rounded-md border border-line">
            {d.evidences.map((e) => (
              <li key={e.id} className="px-3 py-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted"><span className="font-semibold text-ink">{EVIDENCE_ORIGIN_LABELS[e.origin]}</span><span>{fmtDate(e.observedOn)}</span>{e.createdByName && <span>· {e.createdByName}</span>}
                  <span className="ml-auto flex items-center gap-1">
                    {ro ? <Chip tone={VAL_TONE[e.validation]}>{EVIDENCE_VALIDATION_LABELS[e.validation]}</Chip> : <Select aria-label="Grau de validação" className="h-8 w-36 text-xs" value={e.validation} onChange={(x) => setVal.mutate({ id: e.id, validation: x.target.value as EvidenceValidation })}>{EVIDENCE_VALIDATIONS.map((v) => <option key={v} value={v}>{EVIDENCE_VALIDATION_LABELS[v]}</option>)}</Select>}
                    {!ro && <Button size="sm" variant="ghost" aria-label="Arquivar evidência" icon={<Archive className="h-4 w-4" />} onClick={() => setArchiving(e.id)} />}
                  </span>
                </div>
                <p className="mt-1 text-sm text-ink">{e.note}</p>
                {e.url && <a href={e.url} target="_blank" rel="noopener noreferrer nofollow" className="link mt-1 inline-flex items-center gap-1 break-all text-xs">{e.url}<ExternalLink className="h-3 w-3" aria-hidden /></a>}
              </li>
            ))}
          </ul>
        )}
        {d.archivedEvidences > 0 && <p className="mt-1 text-xs text-muted">{d.archivedEvidences} arquivada(s), guardadas no histórico.</p>}
      </section>

      {d.history.length > 0 && (
        <details className="rounded-md border border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold text-ink">Histórico da ficha</summary>
          <ul className="mt-2 space-y-1 text-xs">{d.history.map((h) => <li key={h.id}><span className="text-muted">{fmtDateTime(h.createdAt)}</span> · <span className="font-semibold text-ink">{HIST[h.type] ?? h.type}</span> · <span className="text-muted">{h.actorName ?? 'sistema'}</span></li>)}</ul>
        </details>
      )}

      <EvidenceModal open={newEv} contactId={a.contactId} onClose={() => setNewEv(false)} onDone={() => { setNewEv(false); refresh(); }} />
      <ArchiveModal id={archiving} onClose={() => setArchiving(null)} onDone={() => { setArchiving(null); refresh(); }} />
    </div>
  );
}

function EvidenceModal({ open, contactId, onClose, onDone }: { open: boolean; contactId: string; onClose: () => void; onDone: () => void }) {
  const today = new Date().toLocaleDateString('en-CA');
  const [f, setF] = useState({ origin: 'site_oficial' as EvidenceOrigin, url: '', observedOn: today, note: '', validation: 'hipotese' as EvidenceValidation });
  useEffect(() => { if (open) setF({ origin: 'site_oficial', url: '', observedOn: today, note: '', validation: 'hipotese' }); }, [open, today]);
  const toast = useToast();
  const m = useMutation({ mutationFn: () => api(`/abm/accounts/${contactId}/evidences`, { method: 'POST', body: { ...f, url: f.url.trim() || null, note: f.note.trim() } }), onSuccess: onDone, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const badUrl = !!f.url.trim() && !/^https?:\/\//i.test(f.url.trim());
  return (
    <Modal open={open} onClose={onClose} title="Nova evidência" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={m.isPending || f.note.trim().length < 5 || badUrl} onClick={() => m.mutate()}>Registrar</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Origem" htmlFor="ev-o"><Select id="ev-o" value={f.origin} onChange={(e) => setF({ ...f, origin: e.target.value as EvidenceOrigin })}>{EVIDENCE_ORIGINS.map((o) => <option key={o} value={o}>{EVIDENCE_ORIGIN_LABELS[o]}</option>)}</Select></FormField>
        <FormField label="Data" htmlFor="ev-d"><Input id="ev-d" type="date" value={f.observedOn} onChange={(e) => setF({ ...f, observedOn: e.target.value })} /></FormField>
        <FormField label="Link (opcional)" htmlFor="ev-u" className="col-span-2" error={badUrl ? 'Use um link que comece com http:// ou https://' : undefined}><Input id="ev-u" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></FormField>
        <FormField label="Observação" htmlFor="ev-n" className="col-span-2" required><Textarea id="ev-n" rows={3} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></FormField>
        <FormField label="Grau de validação" htmlFor="ev-v" className="col-span-2"><Select id="ev-v" value={f.validation} onChange={(e) => setF({ ...f, validation: e.target.value as EvidenceValidation })}>{EVIDENCE_VALIDATIONS.map((v) => <option key={v} value={v}>{EVIDENCE_VALIDATION_LABELS[v]}</option>)}</Select></FormField>
      </div>
      <p className="mt-3 text-xs text-muted">Use só dados públicos ou autorizados. Não registre dados sensíveis nem contatos privados.</p>
    </Modal>
  );
}

function ArchiveModal({ id, onClose, onDone }: { id: string | null; onClose: () => void; onDone: () => void }) {
  const [r, setR] = useState(''); const toast = useToast();
  useEffect(() => setR(''), [id]);
  const m = useMutation({ mutationFn: () => api(`/abm/evidences/${id}/archive`, { method: 'POST', body: { reason: r.trim() } }), onSuccess: onDone, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Modal open={!!id} onClose={onClose} title="Arquivar evidência" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={m.isPending || r.trim().length < 5} onClick={() => m.mutate()}>Arquivar</Button></>}>
      <FormField label="Motivo" htmlFor="ar-r" required><Textarea id="ar-r" rows={2} value={r} onChange={(e) => setR(e.target.value)} /></FormField>
      <p className="mt-2 text-xs text-muted">A evidência sai da ficha, mas fica guardada no histórico.</p>
    </Modal>
  );
}
