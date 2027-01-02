/** Análise e aprovação da negociação: a tela se adapta a novo cliente × cliente da base. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, ArrowUpCircle, CheckCircle2, RotateCcw, Send, XCircle } from 'lucide-react';
import { APPROVAL_LEVEL_LABELS, NEGOTIATION_TYPES, NEGOTIATION_TYPE_LABELS, toCents, type NegotiationType } from '@isp/domain';
import { api, qs } from '../lib/api';
import { fmtBRL, fmtDateTime } from '../lib/format';
import { Breadcrumb, Button, Chip, ErrorState, FormField, Input, LoadingRows, Select, Textarea, type Tone } from '../components/ui/primitives';
import { Modal, useToast } from '../components/ui/overlay';
import { NegotiationChat } from '../features/NegotiationChat';
import { dec, errMsg } from '../features/contracts/shared';
import type { Analysis, RequestStatus } from '../features/approval/types';
import {
  ClassificationPanel, ContractsPanel, CustomerIntelligence, DataReference, DocumentsPanel, ExecutiveSummary, HistoryPanel, IdentityPanel, MarginPanel, NewCustomerPanel, OpinionPanel, ViabilityStrip, pct,
} from '../features/approval/Panels';
import { ApprovalHero, FinancialImpact, ProposalView, SectionNav } from '../features/approval/Hero';

const STATUS: Record<RequestStatus, { label: string; tone: Tone }> = {
  pendente: { label: 'Aguardando decisão', tone: 'yellow' },
  aprovada: { label: 'Aprovada', tone: 'green' },
  reprovada: { label: 'Reprovada', tone: 'red' },
  correcao: { label: 'Correção solicitada', tone: 'orange' },
  substituida: { label: 'Substituída', tone: 'neutral' },
};

export function ApprovalPage() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['approval', id], queryFn: () => api<Analysis>(`/opportunities/${id}/approval`) });
  const [requestOpen, setRequestOpen] = useState(false);
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <div className="card"><LoadingRows rows={10} /></div>;
  const a = q.data;
  const latest = a.requests[0] ?? null;
  const base = a.kind.kind === 'base';
  const canNew = a.viewer.canRequest && a.opportunity.stage !== 'perdida';
  const sections = [
    { id: 'sec-impacto', label: 'Impacto financeiro' },
    { id: 'sec-proposta', label: 'Proposta' },
    { id: 'sec-resumo', label: 'Resumo' },
    { id: 'sec-parecer', label: 'Parecer' },
    { id: 'sec-cliente', label: base ? 'Cliente' : 'Novo cliente' },
    { id: 'sec-margem', label: 'Margem' },
    ...(base && a.viewer.see.contracts ? [{ id: 'sec-contratos', label: 'Contratos' }] : []),
    { id: 'sec-historico', label: 'Histórico e documentos' },
  ];
  return (
    <div className="w-full">
      <Breadcrumb items={[{ label: 'Oportunidades', to: '/opportunities' }, { label: `OP-${a.opportunity.code}`, to: `/opportunities/${a.opportunity.id}` }, { label: 'Análise e aprovação' }]} />
      <ApprovalHero
        a={a}
        status={<>
          <Chip tone={base ? 'blue' : 'purple'} title={a.kind.reasons.join(' ')}>{a.kind.label}</Chip>
          {latest && <Chip tone={STATUS[latest.status].tone}>v{latest.version}: {STATUS[latest.status].label}</Chip>}
        </>}
        action={canNew && <Button variant="primary" icon={<Send className="h-4 w-4" />} onClick={() => setRequestOpen(true)}>{a.pending ? 'Nova versão do pedido' : latest ? 'Pedir nova aprovação' : 'Solicitar aprovação'}</Button>}
      />

      {a.materialChanges.length > 0 && (
        <div role="alert" className="mb-4 flex gap-3 border border-warning bg-warning-soft px-4 py-3 text-sm text-[#7A3E00]">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <div><p className="font-bold">Os dados mudaram desde o pedido — a análise precisa ser atualizada.</p><ul className="mt-1 list-disc pl-5">{a.materialChanges.map((c) => <li key={c}>{c}</li>)}</ul></div>
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0">
          <SectionNav items={sections} />
          <div className="space-y-5">
            <FinancialImpact a={a} />
            <ProposalView a={a} />
            <div id="sec-resumo" className="scroll-mt-16"><ExecutiveSummary a={a} /></div>
            <div id="sec-parecer" className="scroll-mt-16"><OpinionPanel a={a} /></div>
            <div id="sec-cliente" className="scroll-mt-16 space-y-5">
              {base && a.intelligence && <CustomerIntelligence a={a} />}
              {!base && <NewCustomerPanel a={a} />}
              {a.classification && a.customer && <ClassificationPanel a={a} />}
              <IdentityPanel a={a} onDecided={() => q.refetch()} />
            </div>
            <div id="sec-margem" className="scroll-mt-16 space-y-5">
              <MarginPanel a={a} />
              {base && <section className="card p-5"><h2 className="mb-1 text-md font-bold text-ink">{a.showViability === false ? 'Situação da proposta' : 'Viabilidade da proposta'}</h2><ViabilityStrip a={a} /></section>}
            </div>
            {base && a.viewer.see.contracts && <div id="sec-contratos" className="scroll-mt-16"><ContractsPanel a={a} /></div>}
            <div id="sec-historico" className="scroll-mt-16 space-y-5">
              <HistoryPanel a={a} />
              <DocumentsPanel a={a} />
              <DataReference a={a} />
            </div>
          </div>
        </div>
        <aside className="min-w-0 space-y-4 xl:sticky xl:top-4 xl:self-start">
          {a.pending && <DecisionPanel a={a} />}
          {!a.pending && latest && <LastDecision a={a} />}
          {!latest && <section className="card p-5"><h2 className="text-md font-bold text-ink">Sem pedido de aprovação</h2><p className="mt-1 text-sm text-muted">A análise ao lado já mostra a situação atual. {canNew ? 'Use “Solicitar aprovação” no topo para enviar as condições à alçada responsável.' : ''}</p></section>}
          <ChatPanel a={a} />
        </aside>
      </div>
      {requestOpen && <RequestDialog a={a} onClose={() => setRequestOpen(false)} />}
    </div>
  );
}

// ------------------------------------------------------------------ decisão

function DecisionPanel({ a }: { a: Analysis }) {
  const r = a.pending!;
  const qc = useQueryClient();
  const toast = useToast();
  const [comment, setComment] = useState('');
  const [ack, setAck] = useState(false);
  // a Gestão (supervisão/gerência) pode escalar para a Diretoria quando não tem certeza ou alçada suficiente
  const canEscalate = !a.viewer.isRequester && r.requiredLevel !== 'diretoria' && (a.viewer.level === 'gerencia' || a.viewer.level === 'supervisor');
  const decide = useMutation({
    mutationFn: (decision: 'aprovada' | 'reprovada' | 'correcao') => api(`/approval-requests/${r.id}/decision`, { method: 'POST', body: { decision, comment, acknowledgeChanges: ack, analysisAt: a.generatedAt } }),
    onSuccess: (_, d) => { qc.invalidateQueries({ queryKey: ['approval', a.opportunity.id] }); qc.invalidateQueries({ queryKey: ['approvals'] }); qc.invalidateQueries({ queryKey: ['chat', a.opportunity.id] }); toast({ tone: 'success', message: d === 'aprovada' ? 'Aprovada' : d === 'reprovada' ? 'Reprovada' : 'Correção solicitada' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  return (
    <section className="card overflow-hidden" aria-labelledby="dec-h">
      <div className="bg-[#FFF6D6] px-5 py-3">
        <h2 id="dec-h" className="text-md font-bold text-ink">Decisão solicitada · v{r.version}</h2>
        <p className="text-sm text-text">{a.executive.decisionAsked}</p>
      </div>
      <dl className="grid grid-cols-2 gap-3 px-5 py-4 text-sm">
        <div><dt className="text-xs text-muted">Tipo</dt><dd className="font-semibold text-ink">{r.negotiationLabel}</dd></div>
        <div><dt className="text-xs text-muted">Valor proposto</dt><dd className="num font-semibold text-ink">{fmtBRL(r.proposedMonthlyCents)}/mês</dd></div>
        <div><dt className="text-xs text-muted">Desconto</dt><dd className="num font-semibold text-ink">{pct(r.discountBp)}</dd></div>
        <div><dt className="text-xs text-muted">Alçada</dt><dd className="font-semibold text-ink">{r.requiredLabel}{r.exceptional ? ' (excepcional)' : ''}</dd></div>
        {r.replacesMonthlyCents > 0 && <div><dt className="text-xs text-muted">Substitui</dt><dd className="num font-semibold text-ink">{fmtBRL(r.replacesMonthlyCents)}/mês</dd></div>}
        {r.termMonths && <div><dt className="text-xs text-muted">Prazo</dt><dd className="font-semibold text-ink">{r.termMonths} meses</dd></div>}
        {r.conditions && <div className="col-span-2"><dt className="text-xs text-muted">Condições</dt><dd className="text-ink">{r.conditions}</dd></div>}
        <div className="col-span-2"><dt className="text-xs text-muted">Pedido por</dt><dd className="text-ink">{r.requesterName} em {fmtDateTime(r.createdAt)}</dd></div>
        {!!r.route?.length && (
          <div className="col-span-2"><dt className="text-xs text-muted">Encaminhamento</dt><dd>
            <ol className="mt-1 space-y-1">{r.route.map((x, i) => <li key={i} className="text-ink"><b>{x.levelLabel}</b> · {x.label}{x.by ? ` por ${x.by}` : ''} · {fmtDateTime(x.at)}{x.reason && x.kind !== 'padrao' ? <span className="block text-xs text-muted">{x.reason}</span> : null}</li>)}</ol>
            {r.escalationDueAt && <p className="mt-1 text-xs text-[#9A4B00]">Sem decisão até {fmtDateTime(r.escalationDueAt)}, sobe sozinho para a Diretoria.</p>}
          </dd></div>
        )}
      </dl>
      <div className="border-t border-line px-5 py-4">
        {a.viewer.isApprover ? (
          <>
            <FormField label="Comentário" htmlFor="dec-c" hint="Obrigatório para reprovar ou pedir correção.">
              <Textarea id="dec-c" value={comment} onChange={(e) => setComment(e.target.value)} className="min-h-[84px]" />
            </FormField>
            {a.materialChanges.length > 0 && (
              <label className="mt-2 flex items-start gap-2 text-sm text-text"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={ack} onChange={(e) => setAck(e.target.checked)} />Considerei as mudanças nos dados desde o pedido.</label>
            )}
            <div className="mt-3 grid grid-cols-1 gap-2">
              <Button variant="primary" icon={<CheckCircle2 className="h-4 w-4" />} loading={decide.isPending && decide.variables === 'aprovada'} disabled={decide.isPending || (a.materialChanges.length > 0 && !ack)} onClick={() => decide.mutate('aprovada')}>Aprovar</Button>
              <div className="grid grid-cols-2 gap-2">
                <Button icon={<RotateCcw className="h-4 w-4" />} loading={decide.isPending && decide.variables === 'correcao'} disabled={decide.isPending} onClick={() => decide.mutate('correcao')}>Solicitar correção</Button>
                <Button variant="danger" icon={<XCircle className="h-4 w-4" />} loading={decide.isPending && decide.variables === 'reprovada'} disabled={decide.isPending} onClick={() => decide.mutate('reprovada')}>Reprovar</Button>
              </div>
            </div>
            <p className="mt-2 text-2xs text-muted">Sua alçada: {a.viewer.levelLabel}. A decisão fica ligada à versão {r.version} e grava o resumo financeiro desta tela.</p>
            {canEscalate && <EscalateBox requestId={r.id} oppId={a.opportunity.id} />}
          </>
        ) : (
          <>
            <p className="text-sm text-muted">{a.viewer.isRequester ? 'Você pediu esta aprovação; a decisão é de outra pessoa com alçada.' : `Aguardando alguém com alçada ${r.requiredLabel} ou superior. Sua alçada: ${a.viewer.levelLabel}.`}</p>
            {canEscalate && <EscalateBox requestId={r.id} oppId={a.opportunity.id} />}
          </>
        )}
      </div>
    </section>
  );
}

function EscalateBox({ requestId, oppId }: { requestId: string; oppId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const esc = useMutation({
    mutationFn: () => api(`/approval-requests/${requestId}/escalate`, { method: 'POST', body: { reason } }),
    onSuccess: () => { setOpen(false); qc.invalidateQueries({ queryKey: ['approval', oppId] }); qc.invalidateQueries({ queryKey: ['approvals'] }); qc.invalidateQueries({ queryKey: ['chat', oppId] }); toast({ tone: 'success', message: 'Pedido escalado para a Diretoria' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  return (
    <div className="mt-3 border-t border-line pt-3">
      {!open ? <Button size="sm" icon={<ArrowUpCircle className="h-4 w-4" />} onClick={() => setOpen(true)}>Escalar para a Diretoria</Button> : (
        <>
          <FormField label="Por que escalar?" htmlFor="esc-r" hint="Ex.: sem alçada para este desconto, ou cliente estratégico que pede decisão da Diretoria."><Textarea id="esc-r" value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-[64px]" /></FormField>
          <div className="mt-2 flex justify-end gap-2"><Button size="sm" onClick={() => setOpen(false)}>Cancelar</Button><Button size="sm" variant="primary" disabled={reason.trim().length < 5} loading={esc.isPending} onClick={() => esc.mutate()}>Escalar</Button></div>
        </>
      )}
    </div>
  );
}

function LastDecision({ a }: { a: Analysis }) {
  const r = a.requests[0]!;
  const d = r.decision;
  return (
    <section className="card p-5">
      <h2 className="text-md font-bold text-ink">Versão {r.version}: <span className={clsx(r.status === 'aprovada' ? 'text-[#15803D]' : r.status === 'reprovada' ? 'text-danger' : 'text-[#C2610C]')}>{STATUS[r.status].label}</span></h2>
      {d && <p className="mt-1 text-sm text-muted">por {d.by} ({d.level ? APPROVAL_LEVEL_LABELS[d.level as keyof typeof APPROVAL_LEVEL_LABELS] : '—'}) em {fmtDateTime(d.at)}</p>}
      {d?.comment && <p className="mt-2 rounded-md bg-surface-2 px-3 py-2 text-sm text-text">{d.comment}</p>}
      {d?.approvedConditions && <p className="mt-2 text-sm text-text">Condições aprovadas: {fmtBRL(Number(d.approvedConditions.proposedMonthlyCents))}/mês, desconto {pct(Number(d.approvedConditions.discountBp))}{d.approvedConditions.termMonths ? `, ${String(d.approvedConditions.termMonths)} meses` : ''}.</p>}
      {d && d.materialChanges.length > 0 && <p className="mt-2 text-xs text-muted">Decidido ciente de: {d.materialChanges.join(' ')}</p>}
    </section>
  );
}

// ------------------------------------------------------------------ pedido (com prévia ao vivo)

function RequestDialog({ a, onClose }: { a: Analysis; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const base = a.pending ?? a.requests[0] ?? null;
  const [f, setF] = useState({
    negotiationType: (base?.negotiationType ?? a.terms.negotiationType) as NegotiationType,
    proposed: dec(base?.proposedMonthlyCents ?? a.terms.proposedMonthlyCents ?? a.terms.listMonthlyCents),
    activation: dec(base?.activationFeeCents ?? a.terms.activationFeeCents),
    replaces: dec(base?.replacesMonthlyCents ?? 0),
    termMonths: base?.termMonths ? String(base.termMonths) : a.terms.termMonths ? String(a.terms.termMonths) : '',
    conditions: base?.conditions ?? '',
    justification: base?.status === 'correcao' ? '' : base?.justification ?? '',
    risks: base?.risks ?? '',
    route: 'padrao' as 'padrao' | 'escolhido',
    approver: 'gerencia' as 'gerencia' | 'diretoria',
  });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const proposedCents = f.proposed.trim() ? toCents(f.proposed) : null;
  const activationCents = f.activation.trim() ? toCents(f.activation) : null;
  const replacesCents = f.replaces.trim() ? toCents(f.replaces) ?? 0 : 0;
  // prévia: recalcula alçada, desconto e margem com as condições digitadas
  const [params, setParams] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setParams(qs({ proposed: proposedCents ?? undefined, activation: activationCents ?? undefined, replaces: replacesCents, type: f.negotiationType })), 400);
    return () => clearTimeout(timer.current);
  }, [proposedCents, activationCents, replacesCents, f.negotiationType]);
  const preview = useQuery({ queryKey: ['approval', a.opportunity.id, 'preview', params], enabled: proposedCents !== null, queryFn: () => api<Analysis>(`/opportunities/${a.opportunity.id}/approval${params}`), placeholderData: keepPreviousData });
  const p = preview.data;
  const send = useMutation({
    mutationFn: () => api<{ version: number; notified: string[] }>(`/opportunities/${a.opportunity.id}/approval/requests`, { method: 'POST', body: { negotiationType: f.negotiationType, proposedMonthlyCents: proposedCents, activationFeeCents: activationCents, replacesMonthlyCents: replacesCents, termMonths: f.termMonths ? Number(f.termMonths) : null, conditions: f.conditions.trim() || null, justification: f.justification.trim(), risks: f.risks.trim() || null, route: f.route, approver: f.route === 'escolhido' ? f.approver : null } }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['approval', a.opportunity.id] }); qc.invalidateQueries({ queryKey: ['approvals'] }); toast({ tone: 'success', message: `Aprovação solicitada (v${r.version})` }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (proposedCents === null) return toast({ tone: 'error', message: 'Informe o valor mensal proposto (ex.: 1.500,00).' });
    if (f.justification.trim().length < 10) return toast({ tone: 'error', message: 'Explique a justificativa comercial.' });
    send.mutate();
  };
  return (
    <Modal open onClose={onClose} title={a.pending ? `Nova versão do pedido (substitui a v${a.pending.version})` : 'Solicitar aprovação'} size="lg"
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="req-form" loading={send.isPending} icon={<Send className="h-4 w-4" />}>Enviar para aprovação</Button></>}>
      <form id="req-form" onSubmit={submit} className="grid grid-cols-1 gap-3 md:grid-cols-2" noValidate>
        <FormField label="Tipo de negociação" htmlFor="rq-type"><Select id="rq-type" value={f.negotiationType} onChange={(e) => set({ negotiationType: e.target.value as NegotiationType })}>{NEGOTIATION_TYPES.map((t) => <option key={t} value={t}>{NEGOTIATION_TYPE_LABELS[t]}</option>)}</Select></FormField>
        <FormField label="Valor mensal proposto (R$)" htmlFor="rq-val" required hint={a.terms.listMonthlyCents ? `Tabela do plano: ${fmtBRL(a.terms.listMonthlyCents)}` : undefined}><Input id="rq-val" inputMode="decimal" value={f.proposed} onChange={(e) => set({ proposed: e.target.value })} /></FormField>
        <FormField label="Taxa de ativação (R$)" htmlFor="rq-act"><Input id="rq-act" inputMode="decimal" value={f.activation} onChange={(e) => set({ activation: e.target.value })} /></FormField>
        {a.kind.kind === 'base' && <FormField label="Receita atual substituída (R$/mês)" htmlFor="rq-rep" hint="Upgrade, renovação ou troca: quanto da receita atual deixa de existir. 0 = serviço adicional."><Input id="rq-rep" inputMode="decimal" value={f.replaces} onChange={(e) => set({ replaces: e.target.value })} /></FormField>}
        <FormField label="Prazo (meses)" htmlFor="rq-term"><Input id="rq-term" inputMode="numeric" value={f.termMonths} onChange={(e) => set({ termMonths: e.target.value.replace(/\D/g, '').slice(0, 3) })} /></FormField>
        <FormField label="Condições propostas" htmlFor="rq-cond" className="md:col-span-2"><Textarea id="rq-cond" value={f.conditions} onChange={(e) => set({ conditions: e.target.value })} placeholder="Ex.: isenção da ativação, 3 meses com 10% de desconto" /></FormField>
        <FormField label="Justificativa comercial" htmlFor="rq-just" required className="md:col-span-2"><Textarea id="rq-just" value={f.justification} onChange={(e) => set({ justification: e.target.value })} /></FormField>
        <FormField label="Riscos" htmlFor="rq-risk" className="md:col-span-2"><Textarea id="rq-risk" value={f.risks} onChange={(e) => set({ risks: e.target.value })} className="min-h-[64px]" /></FormField>
        <fieldset className="border border-line p-3 md:col-span-2">
          <legend className="px-1 text-sm font-semibold text-ink">Quem aprova</legend>
          <label className="flex items-start gap-2 text-sm"><input type="radio" name="rq-route" className="mt-0.5 accent-primary" checked={f.route === 'padrao'} onChange={() => set({ route: 'padrao' })} /><span><b className="text-ink">Seguir o fluxo padrão</b><span className="block text-muted">Vai para a Gerência. Sem decisão em 24h, sobe sozinho para a Diretoria.</span></span></label>
          <label className="mt-2 flex items-start gap-2 text-sm"><input type="radio" name="rq-route" className="mt-0.5 accent-primary" checked={f.route === 'escolhido'} onChange={() => set({ route: 'escolhido' })} /><span><b className="text-ink">Escolher o aprovador</b><span className="block text-muted">Sem escalonamento automático. A Gestão ainda pode escalar para a Diretoria.</span></span></label>
          {f.route === 'escolhido' && (
            <div role="radiogroup" aria-label="Aprovador" className="ml-6 mt-2 flex gap-4 text-sm">
              {(['gerencia', 'diretoria'] as const).map((k) => <label key={k} className="flex items-center gap-2"><input type="radio" name="rq-approver" className="accent-primary" checked={f.approver === k} onChange={() => set({ approver: k })} />{k === 'gerencia' ? 'Gestão' : 'Diretoria'}</label>)}
            </div>
          )}
          {p && (f.route === 'padrao' || f.approver === 'gerencia') && p.policy.required.level === 'diretoria' && <p className="mt-2 text-xs text-[#9A4B00]">Com estas condições a política exige a Diretoria: o pedido vai direto para ela.</p>}
        </fieldset>
        <div className="rounded-md border border-line bg-surface-2 p-3 md:col-span-2" aria-live="polite">
          <p className="mb-1 text-xs font-bold text-muted">Prévia com estas condições {preview.isFetching && '· calculando…'}</p>
          {p ? (
            <dl className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
              <div><dt className="text-2xs text-muted">Desconto</dt><dd className="num font-bold text-ink">{pct(p.margin.discount.bp)}</dd></div>
              <div><dt className="text-2xs text-muted">Alçada</dt><dd className={clsx('font-bold', p.policy.required.exceptional ? 'text-danger' : 'text-ink')}>{APPROVAL_LEVEL_LABELS[p.policy.required.level]}{p.policy.required.exceptional ? ' (excepcional)' : ''}</dd></div>
              <div><dt className="text-2xs text-muted">Receita incremental</dt><dd className="num font-bold text-ink">{p.margin.incremental.revenueCents === null ? '—' : `${fmtBRL(p.margin.incremental.revenueCents)}/mês`}</dd></div>
              <div><dt className="text-2xs text-muted">Margem depois</dt><dd className="num font-bold text-ink">{pct(p.margin.after.marginBp)}</dd></div>
            </dl>
          ) : <p className="text-sm text-muted">Informe o valor proposto.</p>}
          {p && p.margin.warnings.length > 0 && <p className="mt-1 text-xs text-[#9A4B00]">{p.margin.warnings.join(' ')}</p>}
        </div>
        <p className="text-xs text-muted md:col-span-2">O aviso por WhatsApp/e-mail leva só o resumo (cliente, oportunidade, responsável, tipo, valor, justificativa e o link). Os números completos ficam nesta página.</p>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ chat da negociação

function ChatPanel({ a }: { a: Analysis }) {
  return <section className="card max-h-[680px]"><NegotiationChat oppId={a.opportunity.id} className="max-h-[680px]" /></section>;
}
