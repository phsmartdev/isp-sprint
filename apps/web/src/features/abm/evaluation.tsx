/**
 * Avaliação da play do trimestre (lado a lado: execução, engajamento e meta), resultado por conta com evidência,
 * envio/validação da avaliação, e o card de Resultados do trimestre no plano.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ENGAGEMENT_KINDS, ENGAGEMENT_LABELS, EVAL_STATUS_LABELS, EVIDENCE_SOURCES, EVIDENCE_SOURCE_LABELS, PLAY_RESULT_NAMES, RECOMMENDATIONS, RECOMMENDATION_LABELS, RESULT_STATUS_LABELS,
  type EngagementKind, type EvalStatus, type EvidenceSource, type QPlayResult, type Recommendation, type ResultStatus,
} from '@isp/domain';
import { api } from '../../lib/api';
import { fmtDate } from '../../lib/format';
import { Button, Chip, ErrorState, FormField, Input, LoadingRows, Notice, Select, Textarea, type Tone } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from '../contracts/shared';

type Result = { value: number | null; event: boolean | null; engaged: boolean; engagementKind: EngagementKind | null; evidenceSource: EvidenceSource | null; evidenceRef: string | null; evidenceUrl: string | null; observedOn: string | null; note: string | null; status: ResultStatus; returnReason: string | null; hasEvidence: boolean };
type View = {
  accounts: { contactId: string; name: string; result: Result | null }[]; hiddenAccounts: number;
  summary: { execution: { label: string; done: number; base: number }; engaged: number; totalAccounts: number; realized: number | null; baseline: number | null; target: number | null; unit: string; comparator: string; windowEnd: string | null; validated: number; informed: number };
  suggestion: { result: QPlayResult; early: boolean; why: string };
  evaluation: { version: number; status: EvalStatus; result: QPlayResult | null; learnings: string | null; reason: string | null; recommendation: Recommendation | null; nextAction: string | null; returnReason: string | null; reopenReason: string | null; early: boolean } | null;
  you: { inform: boolean; validate: boolean; manage: boolean };
};
export const RESULT_TONE: Record<QPlayResult, Tone> = { bem_sucedida: 'green', parcial: 'yellow', sem_sucesso: 'red', em_avaliacao: 'sky', cancelada: 'neutral' };
const ST_TONE: Record<ResultStatus, Tone> = { informado: 'yellow', validado: 'green', devolvido: 'red' };

export function EvaluationPanel({ qpId, ownerIsMe, closed }: { qpId: string; ownerIsMe: boolean; closed: boolean }) {
  const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: ['abm-eval', qpId], queryFn: () => api<View>(`/abm/quarter-plays/${qpId}/evaluation`) });
  const [edit, setEdit] = useState<string | null>(null);
  const [submit, setSubmit] = useState(false);
  const [decide, setDecide] = useState<'validar' | 'devolver' | 'reabrir' | null>(null);
  const [why, setWhy] = useState('');
  const [ret, setRet] = useState<string | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['abm-eval', qpId] }); qc.invalidateQueries({ queryKey: ['abm-results'] }); };
  const review = useMutation({ mutationFn: (x: { contactId: string; action: 'validar' | 'devolver'; reason?: string }) => api(`/abm/quarter-plays/${qpId}/results/${x.contactId}/review`, { method: 'POST', body: { action: x.action, reason: x.reason } }), onSuccess: refresh, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const decideM = useMutation({
    mutationFn: () => decide === 'reabrir' ? api(`/abm/quarter-plays/${qpId}/evaluation/reopen`, { method: 'POST', body: { reason: why.trim() } }) : api(`/abm/quarter-plays/${qpId}/evaluation/decide`, { method: 'POST', body: { action: decide, reason: why.trim() || undefined } }),
    onSuccess: () => { setDecide(null); setWhy(''); refresh(); toast({ tone: 'success', message: 'Avaliação atualizada.' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  if (q.isLoading) return <LoadingRows rows={3} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!, sm = d.summary, ev = d.evaluation;
  const meta = sm.unit === 'binario' ? 'Evento comprovado' : `${sm.baseline ?? '—'} → ${sm.target ?? '—'}`;
  const canSubmit = (ownerIsMe || d.you.manage) && (!ev || ev.status === 'rascunho' || ev.status === 'devolvida') && (closed || d.suggestion.early);
  return (
    <section aria-label="Resultado e avaliação" className="space-y-3">
      <h4 className="text-sm font-semibold text-ink">Resultado e avaliação</h4>
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-md border border-line p-2"><p className="text-xs text-muted">Execução</p><p className="num font-display text-xl font-bold text-ink">{sm.execution.label}</p></div>
        <div className="rounded-md border border-line p-2"><p className="text-xs text-muted">Contas engajadas</p><p className="num font-display text-xl font-bold text-ink">{sm.engaged}/{sm.totalAccounts}</p></div>
        <div className="rounded-md border border-line p-2"><p className="text-xs text-muted">Realizado · meta {meta}</p><p className="num font-display text-xl font-bold text-ink">{sm.realized ?? 'sem dado'}</p><p className="text-xs text-muted">{sm.windowEnd ? `janela até ${fmtDate(sm.windowEnd)}` : ''}</p></div>
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-md bg-surface-2 p-2 text-sm">
        <span className="text-muted">Pela regra, hoje:</span><Chip tone={RESULT_TONE[d.suggestion.result]}>{PLAY_RESULT_NAMES[d.suggestion.result]}</Chip><span className="text-xs text-muted">{d.suggestion.why}</span>
      </div>
      <p className="text-xs text-muted">Só entra na conta o resultado validado com evidência ({sm.validated} validado(s), {sm.informed} aguardando).</p>

      <ul className="divide-y divide-line rounded-md border border-line">
        {d.accounts.map((a) => (
          <li key={a.contactId} className="space-y-1 px-3 py-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-semibold text-ink">{a.name}</span>
              {a.result ? <>
                <span className="num text-ink">{sm.unit === 'binario' ? (a.result.event ? 'Sim' : a.result.event === false ? 'Não' : '—') : a.result.value ?? '—'}</span>
                {a.result.engaged && a.result.engagementKind && <Chip tone="sky">{ENGAGEMENT_LABELS[a.result.engagementKind]}</Chip>}
                <Chip tone={ST_TONE[a.result.status]}>{RESULT_STATUS_LABELS[a.result.status]}</Chip>
              </> : <span className="text-xs text-muted">sem resultado</span>}
              {d.you.inform && <Button size="sm" variant="ghost" onClick={() => setEdit(a.contactId)}>{a.result ? 'Editar' : 'Registrar'}</Button>}
              {d.you.validate && a.result?.status === 'informado' && <><Button size="sm" variant="secondary" disabled={!a.result.hasEvidence} title={a.result.hasEvidence ? '' : 'Sem evidência'} onClick={() => review.mutate({ contactId: a.contactId, action: 'validar' })}>Validar</Button><Button size="sm" variant="ghost" onClick={() => { setRet(a.contactId); setWhy(''); }}>Devolver</Button></>}
            </div>
            {a.result && (a.result.evidenceSource || a.result.returnReason) && <p className="text-xs text-muted">{a.result.evidenceSource ? `${EVIDENCE_SOURCE_LABELS[a.result.evidenceSource]}${a.result.evidenceRef ? ` · ${a.result.evidenceRef}` : ''}` : 'sem evidência'}{a.result.returnReason ? ` · devolvido: ${a.result.returnReason}` : ''}</p>}
          </li>
        ))}
      </ul>
      {d.hiddenAccounts > 0 && <p className="text-xs text-muted">{d.hiddenAccounts} conta(s) fora da sua carteira.</p>}

      <div className="rounded-md border border-line p-3 text-sm">
        {ev ? (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-ink">Avaliação v{ev.version}</span><Chip>{EVAL_STATUS_LABELS[ev.status]}</Chip>{ev.result && <Chip tone={RESULT_TONE[ev.result]}>{PLAY_RESULT_NAMES[ev.result]}</Chip>}{ev.early && <Chip tone="orange">Antecipada</Chip>}</div>
            {ev.learnings && <p className="text-muted">Aprendizados: {ev.learnings}</p>}
            {ev.reason && <p className="text-muted">Motivo do resultado: {ev.reason}</p>}
            {ev.recommendation && <p className="text-muted">Recomendação: {RECOMMENDATION_LABELS[ev.recommendation]}{ev.nextAction ? ` · próximo trimestre: ${ev.nextAction}` : ''}</p>}
            {ev.returnReason && ev.status === 'devolvida' && <Notice tone="warning">Devolvida: {ev.returnReason}</Notice>}
            {ev.reopenReason && ev.status === 'rascunho' && <p className="text-xs text-muted">Reaberta: {ev.reopenReason}</p>}
          </div>
        ) : <p className="text-muted">Avaliação ainda não enviada. {closed ? '' : 'Ela é enviada depois da execução, ou antes só se a meta já estiver comprovada.'}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          {canSubmit && <Button size="sm" variant="primary" onClick={() => setSubmit(true)}>Enviar avaliação</Button>}
          {d.you.validate && ev?.status === 'enviada' && <><Button size="sm" variant="primary" onClick={() => setDecide('validar')}>Validar avaliação</Button><Button size="sm" variant="secondary" onClick={() => setDecide('devolver')}>Devolver</Button></>}
          {d.you.manage && ev?.status === 'validada' && <Button size="sm" variant="ghost" onClick={() => setDecide('reabrir')}>Reabrir para correção</Button>}
        </div>
      </div>

      {edit && <ResultModal qpId={qpId} unit={sm.unit} account={d.accounts.find((a) => a.contactId === edit)!} onClose={() => setEdit(null)} onDone={() => { setEdit(null); refresh(); }} />}
      {submit && <SubmitModal qpId={qpId} prev={ev} suggestion={d.suggestion} onClose={() => setSubmit(false)} onDone={() => { setSubmit(false); refresh(); }} />}
      {ret && (
        <Modal open onClose={() => setRet(null)} title="Devolver resultado" footer={<><Button variant="secondary" onClick={() => setRet(null)}>Voltar</Button><Button variant="primary" disabled={review.isPending || why.trim().length < 5} onClick={() => { review.mutate({ contactId: ret, action: 'devolver', reason: why.trim() }); setRet(null); }}>Devolver</Button></>}>
          <FormField label="Motivo" htmlFor="rt-why" required><Textarea id="rt-why" rows={2} value={why} onChange={(e) => setWhy(e.target.value)} /></FormField>
        </Modal>
      )}
      {decide && (
        <Modal open onClose={() => setDecide(null)} title={decide === 'validar' ? 'Validar avaliação' : decide === 'devolver' ? 'Devolver avaliação' : 'Reabrir avaliação'} footer={<><Button variant="secondary" onClick={() => setDecide(null)}>Voltar</Button><Button variant="primary" disabled={decideM.isPending || (decide !== 'validar' && why.trim().length < 5)} onClick={() => decideM.mutate()}>Confirmar</Button></>}>
          {decide === 'reabrir' && <p className="text-sm text-ink">Cria uma nova versão em rascunho. A versão validada e as evidências continuam guardadas.</p>}
          {decide !== 'validar' && <FormField label="Motivo" htmlFor="ev-why" className="mt-2" required><Textarea id="ev-why" rows={2} value={why} onChange={(e) => setWhy(e.target.value)} /></FormField>}
          {decide === 'validar' && <p className="text-sm text-ink">O resultado passa a contar nos Resultados do trimestre.</p>}
        </Modal>
      )}
    </section>
  );
}

function ResultModal({ qpId, unit, account, onClose, onDone }: { qpId: string; unit: string; account: View['accounts'][number]; onClose: () => void; onDone: () => void }) {
  const toast = useToast(); const r = account.result;
  const [f, setF] = useState({ value: r?.value?.toString() ?? '', event: r?.event == null ? '' : r.event ? 'sim' : 'nao', engaged: r?.engaged ?? false, kind: (r?.engagementKind ?? '') as EngagementKind | '', source: (r?.evidenceSource ?? 'crm') as EvidenceSource, ref: r?.evidenceRef ?? '', url: r?.evidenceUrl ?? '', observedOn: r?.observedOn ?? '', note: r?.note ?? '' });
  const m = useMutation({
    mutationFn: () => api(`/abm/quarter-plays/${qpId}/results/${account.contactId}`, { method: 'PUT', body: {
      value: unit === 'binario' || f.value.trim() === '' ? null : Number(f.value.replace(',', '.')), event: unit === 'binario' ? (f.event === '' ? null : f.event === 'sim') : null,
      engaged: f.engaged, engagementKind: f.engaged ? f.kind || null : null, evidenceSource: f.ref.trim() || f.url.trim() ? f.source : null, evidenceRef: f.ref.trim() || null, evidenceUrl: f.url.trim() || null, observedOn: f.observedOn || null, note: f.note.trim() || null,
    } }), onSuccess: onDone, onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  return (
    <Modal open onClose={onClose} title={`Resultado · ${account.name}`} footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={m.isPending} onClick={() => m.mutate()}>Salvar</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        {unit === 'binario' ? <FormField label="Aconteceu?" htmlFor="rs-ev"><Select id="rs-ev" value={f.event} onChange={(e) => setF({ ...f, event: e.target.value })}><option value="">Sem dado</option><option value="sim">Sim</option><option value="nao">Não</option></Select></FormField>
          : <FormField label="Valor realizado" htmlFor="rs-v" hint="Em branco = sem dado (não é zero)"><Input id="rs-v" inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></FormField>}
        <FormField label="Data" htmlFor="rs-d"><Input id="rs-d" type="date" value={f.observedOn} onChange={(e) => setF({ ...f, observedOn: e.target.value })} /></FormField>
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={f.engaged} onChange={(e) => setF({ ...f, engaged: e.target.checked })} />A conta se engajou (interação qualificada e comprovada)</label>
      {f.engaged && <FormField label="Como" htmlFor="rs-k" className="mt-2"><Select id="rs-k" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as EngagementKind })}><option value="">Escolha…</option>{ENGAGEMENT_KINDS.map((k) => <option key={k} value={k}>{ENGAGEMENT_LABELS[k]}</option>)}</Select></FormField>}
      <div className="mt-3 grid grid-cols-2 gap-3">
        <FormField label="Fonte da evidência" htmlFor="rs-s"><Select id="rs-s" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value as EvidenceSource })}>{EVIDENCE_SOURCES.map((x) => <option key={x} value={x}>{EVIDENCE_SOURCE_LABELS[x]}</option>)}</Select></FormField>
        <FormField label="Referência" htmlFor="rs-r" hint="Ex.: OP-123, ata de 10/02"><Input id="rs-r" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></FormField>
        <FormField label="Link (opcional)" htmlFor="rs-u" className="col-span-2"><Input id="rs-u" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></FormField>
        <FormField label="Observação" htmlFor="rs-n" className="col-span-2"><Textarea id="rs-n" rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></FormField>
      </div>
      <p className="mt-2 text-xs text-muted">Salvar deixa o resultado como "informado". Ele só conta depois de validado por quem valida a evidência.</p>
    </Modal>
  );
}

function SubmitModal({ qpId, prev, suggestion, onClose, onDone }: { qpId: string; prev: View['evaluation']; suggestion: View['suggestion']; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ learnings: prev?.learnings ?? '', reason: prev?.reason ?? '', recommendation: (prev?.recommendation ?? 'repetir') as Recommendation, nextAction: prev?.nextAction ?? '' });
  useEffect(() => { if (!f.reason) setF((x) => ({ ...x, reason: suggestion.why })); }, [suggestion.why, f.reason]);
  const m = useMutation({ mutationFn: () => api(`/abm/quarter-plays/${qpId}/evaluation/submit`, { method: 'POST', body: f }), onSuccess: () => { toast({ tone: 'success', message: 'Avaliação enviada para validação.' }); onDone(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Modal open onClose={onClose} title="Enviar avaliação" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={m.isPending || f.learnings.trim().length < 5 || f.reason.trim().length < 5} onClick={() => m.mutate()}>Enviar</Button></>}>
      <div className="mb-3 flex items-center gap-2 text-sm"><span className="text-muted">Resultado pela regra:</span><Chip tone={RESULT_TONE[suggestion.result]}>{PLAY_RESULT_NAMES[suggestion.result]}</Chip></div>
      <FormField label="Aprendizados" htmlFor="sb-l" required><Textarea id="sb-l" rows={3} value={f.learnings} onChange={(e) => setF({ ...f, learnings: e.target.value })} /></FormField>
      <FormField label="Motivo do resultado" htmlFor="sb-r" className="mt-3" required><Textarea id="sb-r" rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></FormField>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <FormField label="Recomendação" htmlFor="sb-c"><Select id="sb-c" value={f.recommendation} onChange={(e) => setF({ ...f, recommendation: e.target.value as Recommendation })}>{RECOMMENDATIONS.map((x) => <option key={x} value={x}>{RECOMMENDATION_LABELS[x]}</option>)}</Select></FormField>
        <FormField label="Ação para o próximo trimestre" htmlFor="sb-n"><Input id="sb-n" value={f.nextAction} onChange={(e) => setF({ ...f, nextAction: e.target.value })} /></FormField>
      </div>
      <p className="mt-2 text-xs text-muted">Nada é criado automaticamente para o próximo trimestre: a recomendação fica registrada para a gestão decidir.</p>
    </Modal>
  );
}

type Totals = { success: number; partial: number; failed: number; inEvaluation: number; cancelled: number; evaluated: number; successRate: number | null; evolvedAccounts: number; targetAccounts: number; evolutionRate: number | null };
export function QuarterResults({ planId }: { planId: string }) {
  const q = useQuery({ queryKey: ['abm-results', planId], queryFn: () => api<{ totals: Totals; notAvailable: string[]; source: string }>(`/abm/plans/${planId}/results`) });
  if (q.isLoading || q.isError || !q.data) return null;
  const t = q.data.totals;
  const box = (label: string, value: string, sub?: string) => <div className="rounded-md border border-line p-3 text-center"><p className="text-xs text-muted">{label}</p><p className="num font-display text-2xl font-bold text-ink">{value}</p>{sub && <p className="text-xs text-muted">{sub}</p>}</div>;
  return (
    <section className="card p-5" aria-label="Resultados do trimestre">
      <h3 className="mb-3 font-semibold text-ink">Resultados do trimestre</h3>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {box('Taxa de sucesso', t.successRate == null ? 'sem base' : `${t.successRate}%`, `${t.success} de ${t.evaluated} avaliada(s)`)}
        {box('Parciais · sem sucesso', `${t.partial} · ${t.failed}`)}
        {box('Em avaliação · canceladas', `${t.inEvaluation} · ${t.cancelled}`, 'fora da taxa')}
        {box('Contas com evolução', t.evolutionRate == null ? 'sem base' : `${t.evolutionRate}%`, `${t.evolvedAccounts} de ${t.targetAccounts} contas-alvo`)}
      </div>
      <p className="mt-2 text-xs text-muted">{q.data.source} Indisponível por enquanto: {q.data.notAvailable.join('; ')}.</p>
    </section>
  );
}
