/**
 * Investimento e retorno da play do trimestre (fase 5) e o card do trimestre no plano.
 * A play é uma dimensão analítica do orçamento: aqui se estima, aloca dentro de lançamentos aprovados, vincula fatos
 * financeiros por parcela e atribui retorno com evidência. Aprovar, reservar, lançar e pagar continuam na Gestão Orçamentária.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ABM_ATTRIBUTION_KINDS, ABM_ATTRIBUTION_LABELS, ABM_ROI_LABELS, ALLOCATION_STATUS_LABELS, COST_FACT_LABELS, COST_FACT_TYPES, PURCHASE_STATUS_LABELS,
  type AbmAttributionKind, type AllocationStatus, type CostFactType,
} from '@isp/domain';
import { api } from '../../lib/api';
import { fmtBRL, fmtDate } from '../../lib/format';
import { Button, Chip, ErrorState, FormField, Input, LoadingRows, Notice, Select, Textarea, type Tone } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { MoneyInput } from '../DealFields';
import { useStructure } from '../budget/shared';
import { errMsg } from '../contracts/shared';

type Roi = { state: 'calculado' | 'em_apuracao' | 'nao_aplicavel'; pct: number | null };
type Figures = {
  planned: number; current: number; committed: number; realized: number; paid: number; available: number; deviation: number; economy: boolean;
  pipelineOriginated: number; pipelineInfluenced: number; revenue: number | null; margin: number | null; roi: Roi;
  efficiency: { perEngaged: number | null; perEvolved: number | null; perOpportunity: number | null };
};
type Inv = { restricted: true } | {
  restricted: false; figures: Figures; userId: string; zeroCost: { validatedAt: string | null };
  estimates: { id: string; description: string; competence: string; qty: number; unitCents: number; totalCents: number; costCenter: string | null }[];
  allocations: { id: string; status: AllocationStatus; capCents: number; version: number; requestedBy: string | null; decisionNote: string | null; line: { id: string; code: string | null; what: string; month: string; costCenterId: string; accountId: string; costCenter: string | null } }[];
  purchases: { id: string; title: string; status: string; estimatedCents: number; createdAt: string }[];
  links: { id: string; factType: CostFactType; shareCents: number; criterion: string; status: 'ativo' | 'revertido'; revertReason: string | null; fact: { label: string; when: string; amountCents: number; active: boolean } }[];
  attributions: { id: string; kind: AbmAttributionKind; sharePct: number; eventOn: string; evidence: string; revenueCents: number | null; variableCostCents: number | null; revenuePeriod: string | null; status: 'informado' | 'validado' | 'devolvido'; createdBy: string | null; reviewNote: string | null; opportunity: { code: number; title: string; valueCents: number | null } }[];
};
const ALLOC_TONE: Record<AllocationStatus, Tone> = { proposta: 'yellow', aprovada: 'green', cancelada: 'neutral' };
const ATTR_TONE = { informado: 'yellow', validado: 'green', devolvido: 'red' } as const;
const roiText = (r: Roi) => (r.state === 'calculado' ? `${r.pct!.toLocaleString('pt-BR')}%` : ABM_ROI_LABELS[r.state]);
const orNA = (c: number | null) => (c == null ? 'Indisponível' : fmtBRL(c));
const box = (label: string, value: string, sub?: string) => (
  <div className="rounded-md border border-line p-2 text-center"><p className="text-xs text-muted">{label}</p><p className="num font-display text-lg font-bold text-ink">{value}</p>{sub && <p className="text-xs text-muted">{sub}</p>}</div>
);

function FiguresGrid({ f }: { f: Figures }) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {box('Previsto', fmtBRL(f.planned), 'estimativa, não aprovada')}
        {box('Vigente', fmtBRL(f.current), 'alocação aprovada')}
        {box('Comprometido', fmtBRL(f.committed), 'reservas ativas')}
        {box('Realizado', fmtBRL(f.realized), `pago ${fmtBRL(f.paid)}`)}
        {box('Disponível', fmtBRL(f.available), 'vigente − realizado − comprometido')}
        {box('Desvio', fmtBRL(f.deviation), f.economy ? 'economia aparente, não retorno' : 'realizado − vigente')}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {box('Pipeline originado', fmtBRL(f.pipelineOriginated), 'não é retorno')}
        {box('Pipeline influenciado', fmtBRL(f.pipelineInfluenced), 'não somar ao originado')}
        {box('Receita · margem', `${orNA(f.revenue)}`, `margem ${orNA(f.margin)}`)}
        {box('ROI financeiro', roiText(f.roi), '(margem − realizado) ÷ realizado')}
      </div>
      <p className="text-xs text-muted">Custo por conta engajada {orNA(f.efficiency.perEngaged)} · por conta evoluída {orNA(f.efficiency.perEvolved)} · por oportunidade {orNA(f.efficiency.perOpportunity)}</p>
    </div>
  );
}

export function InvestmentPanel({ qpId, title, running }: { qpId: string; title: string; running: boolean }) {
  const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: ['abm-inv', qpId], queryFn: () => api<Inv>(`/abm/quarter-plays/${qpId}/investment`) });
  const [modal, setModal] = useState<'estimate' | 'allocation' | 'link' | 'attribution' | null>(null);
  const [revert, setRevert] = useState<string | null>(null);
  const [retAttr, setRetAttr] = useState<string | null>(null);
  const [why, setWhy] = useState('');
  const refresh = () => { qc.invalidateQueries({ queryKey: ['abm-inv', qpId] }); qc.invalidateQueries({ queryKey: ['abm-plan-inv'] }); };
  const act = useMutation({
    mutationFn: (x: { url: string; body: unknown; method?: string }) => api(x.url, { method: x.method ?? 'POST', body: x.body }),
    onSuccess: () => { refresh(); setRevert(null); setRetAttr(null); setWhy(''); toast({ tone: 'success', message: 'Investimento atualizado.' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  if (q.isLoading) return <LoadingRows rows={3} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  if (d.restricted) return null; // sem permissão financeira: nem a seção aparece
  const base = `/abm/quarter-plays/${qpId}`;
  // requisição já preenchida: centro, conta e lançamento da alocação aprovada (ou da primeira proposta), mais o vínculo com a play
  const al = d.allocations.find((a) => a.status === 'aprovada') ?? d.allocations.find((a) => a.status === 'proposta');
  const reqUrl = `/orcamento/compras?${new URLSearchParams({ nova: '1', play: qpId, playTitulo: title, titulo: `Play ABM: ${title}`, especificacao: `Ativação da play ABM "${title}". Detalhe quantidade, modelo e prazo para Compras cotar.`, ...(al ? { centro: al.line.costCenterId, conta: al.line.accountId, linha: al.line.id } : {}) }).toString()}`;
  return (
    <section aria-label="Investimento e retorno" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="flex-1 text-sm font-semibold text-ink">Investimento e retorno</h4>
        <Link className="text-xs font-semibold text-brand underline" to={`/orcamento?play=${qpId}`}>Ver na Gestão Orçamentária</Link>
      </div>
      <FiguresGrid f={d.figures} />
      <Notice tone="info">A play é um recorte do orçamento de Marketing, nunca uma soma a mais. Aprovar verba, reservar, lançar despesa e pagar continuam na Gestão Orçamentária.</Notice>

      <Block title="Estimativas (previsto)" action={<Button size="sm" variant="secondary" onClick={() => setModal('estimate')}>Estimar custo</Button>}>
        {d.estimates.map((e) => <Row key={e.id} left={`${e.description} · ${e.competence}${e.costCenter ? ` · ${e.costCenter}` : ''}`} right={`${e.qty} × ${fmtBRL(e.unitCents)} = ${fmtBRL(e.totalCents)}`}
          extra={<Button size="sm" variant="ghost" onClick={() => act.mutate({ url: `${base}/estimates/${e.id}`, body: undefined, method: 'DELETE' })}>Remover</Button>} />)}
      </Block>

      <Block title="Alocação no orçamento (vigente)" action={<Button size="sm" variant="secondary" onClick={() => setModal('allocation')}>Alocar lançamento</Button>}>
        {d.allocations.map((a) => <Row key={a.id} left={`${a.line.code ?? ''} ${a.line.what} · ${a.line.month}${a.line.costCenter ? ` · ${a.line.costCenter}` : ''} · v${a.version}`} right={fmtBRL(a.capCents)}
          extra={<><Chip tone={ALLOC_TONE[a.status]}>{ALLOCATION_STATUS_LABELS[a.status]}</Chip>
            {a.status === 'proposta' && a.requestedBy !== d.userId && <Button size="sm" variant="secondary" onClick={() => act.mutate({ url: `${base}/allocations/${a.id}/decide`, body: { decision: 'aprovar' } })}>Aprovar</Button>}
            {a.status !== 'cancelada' && <Button size="sm" variant="ghost" onClick={() => act.mutate({ url: `${base}/allocations/${a.id}/decide`, body: { decision: 'cancelar' } })}>Cancelar</Button>}</>} />)}
      </Block>

      <Block title="Custos vinculados (rateio)" action={<div className="flex gap-2">
        {!d.zeroCost.validatedAt && !d.links.some((l) => l.status === 'ativo') && <Button size="sm" variant="ghost" onClick={() => act.mutate({ url: `${base}/zero-cost`, body: { validated: true } })}>Validar custo zero</Button>}
        {d.zeroCost.validatedAt && <Button size="sm" variant="ghost" onClick={() => act.mutate({ url: `${base}/zero-cost`, body: { validated: false } })}>Desfazer custo zero</Button>}
        <Button size="sm" variant="secondary" onClick={() => setModal('link')}>Vincular custo</Button></div>}>
        {d.zeroCost.validatedAt && <p className="px-3 py-2 text-xs text-muted">Custo direto zero validado em {fmtDate(d.zeroCost.validatedAt)}: ROI não aplicável.</p>}
        {d.links.map((l) => <Row key={l.id} left={`${COST_FACT_LABELS[l.factType]} · ${l.fact.label} · ${l.fact.when} · ${l.criterion}`} right={`${fmtBRL(l.shareCents)} de ${fmtBRL(l.fact.amountCents)}`}
          extra={<>{!l.fact.active && <Chip tone="red">Inativo no orçamento</Chip>}{l.status === 'revertido' ? <Chip>Revertido</Chip> : <Button size="sm" variant="ghost" onClick={() => setRevert(l.id)}>Reverter</Button>}</>} />)}
      </Block>

      <Block title="Requisições de compra" action={<Link className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-sm border border-line bg-surface px-3 text-sm font-semibold text-ink transition-colors hover:border-line-strong hover:bg-surface-2" to={reqUrl}>Abrir requisição</Link>}>
        {d.purchases.map((p) => <Row key={p.id} left={`${p.title} · ${fmtDate(p.createdAt)}`} right={fmtBRL(p.estimatedCents)} extra={<><Chip>{PURCHASE_STATUS_LABELS[p.status as keyof typeof PURCHASE_STATUS_LABELS] ?? p.status}</Chip><Link className="text-xs font-semibold text-brand underline" to={`/orcamento/compras?abrir=${p.id}`}>Abrir</Link></>} />)}
      </Block>

      <Block title="Retorno atribuído" action={running && <Button size="sm" variant="secondary" onClick={() => setModal('attribution')}>Atribuir oportunidade</Button>}>
        {d.attributions.map((a) => <Row key={a.id} left={`OP-${a.opportunity.code} ${a.opportunity.title} · ${ABM_ATTRIBUTION_LABELS[a.kind]} · ${a.sharePct}% · ${fmtDate(a.eventOn)} · ${a.evidence}`}
          right={a.revenueCents != null ? `receita ${fmtBRL(a.revenueCents)} · custo var. ${a.variableCostCents == null ? '—' : fmtBRL(a.variableCostCents)}` : `pipeline ${a.opportunity.valueCents == null ? '—' : fmtBRL(a.opportunity.valueCents)}`}
          extra={<><Chip tone={ATTR_TONE[a.status]}>{a.status === 'informado' ? 'Informado' : a.status === 'validado' ? 'Validado' : 'Devolvido'}</Chip>
            {a.status === 'informado' && a.createdBy !== d.userId && <><Button size="sm" variant="secondary" onClick={() => act.mutate({ url: `${base}/attributions/${a.id}/review`, body: { decision: 'validar' } })}>Validar</Button>
              <Button size="sm" variant="ghost" onClick={() => setRetAttr(a.id)}>Devolver</Button></>}</>} />)}
      </Block>

      {modal === 'estimate' && <EstimateModal qpId={qpId} onClose={() => setModal(null)} onDone={() => { setModal(null); refresh(); }} />}
      {modal === 'allocation' && <AllocationModal qpId={qpId} onClose={() => setModal(null)} onDone={() => { setModal(null); refresh(); }} />}
      {modal === 'link' && <LinkModal qpId={qpId} onClose={() => setModal(null)} onDone={() => { setModal(null); refresh(); }} />}
      {modal === 'attribution' && <AttributionModal qpId={qpId} onClose={() => setModal(null)} onDone={() => { setModal(null); refresh(); }} />}
      {retAttr && (
        <Modal open onClose={() => setRetAttr(null)} title="Devolver atribuição" footer={<><Button variant="secondary" onClick={() => setRetAttr(null)}>Voltar</Button><Button variant="primary" disabled={act.isPending || why.trim().length < 3} onClick={() => act.mutate({ url: `${base}/attributions/${retAttr}/review`, body: { decision: 'devolver', note: why.trim() } })}>Devolver</Button></>}>
          <FormField label="Motivo" htmlFor="at-why" required><Textarea id="at-why" rows={2} value={why} onChange={(e) => setWhy(e.target.value)} /></FormField>
        </Modal>
      )}
      {revert && (
        <Modal open onClose={() => setRevert(null)} title="Reverter vínculo de custo" footer={<><Button variant="secondary" onClick={() => setRevert(null)}>Voltar</Button><Button variant="primary" disabled={act.isPending || why.trim().length < 3} onClick={() => act.mutate({ url: `${base}/cost-links/${revert}/revert`, body: { reason: why.trim() } })}>Reverter</Button></>}>
          <FormField label="Motivo" htmlFor="inv-why" required><Textarea id="inv-why" rows={2} value={why} onChange={(e) => setWhy(e.target.value)} /></FormField>
        </Modal>
      )}
    </section>
  );
}

function Block({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  const items = (Array.isArray(children) ? children.flat() : [children]).filter(Boolean);
  return (
    <div className="rounded-md border border-line">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2"><span className="flex-1 text-sm font-semibold text-ink">{title}</span>{action}</div>
      {items.length ? <ul className="divide-y divide-line">{children}</ul> : <p className="px-3 py-2 text-xs text-muted">Nada registrado.</p>}
    </div>
  );
}
function Row({ left, right, extra }: { left: string; right: string; extra?: React.ReactNode }) {
  return <li className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm"><span className="min-w-0 flex-1 text-ink">{left}</span><span className="num text-ink">{right}</span>{extra}</li>;
}

const toCents = (v: number | null) => (v == null ? null : Math.round(v * 100));
function useSave(url: string, onDone: () => void) {
  const toast = useToast();
  return useMutation({ mutationFn: (body: unknown) => api(url, { method: 'POST', body }), onSuccess: onDone, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
}
const thisMonth = () => new Date().toISOString().slice(0, 7);

function EstimateModal({ qpId, onClose, onDone }: { qpId: string; onClose: () => void; onDone: () => void }) {
  const st = useStructure();
  const [f, setF] = useState({ description: '', competence: thisMonth(), qty: 1, unit: null as number | null, costCenterId: '', accountId: '' });
  const save = useSave(`/abm/quarter-plays/${qpId}/estimates`, onDone);
  const ok = f.description.trim().length >= 3 && f.unit != null && f.costCenterId && f.accountId;
  return (
    <Modal open onClose={onClose} title="Estimar custo da ativação" footer={<><Button variant="secondary" onClick={onClose}>Voltar</Button><Button variant="primary" disabled={!ok || save.isPending} onClick={() => save.mutate({ description: f.description.trim(), competence: f.competence, qty: f.qty, unitCents: toCents(f.unit), costCenterId: f.costCenterId, accountId: f.accountId })}>Salvar</Button></>}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField label="Ativação ou item" htmlFor="es-d" required className="sm:col-span-2"><Input id="es-d" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></FormField>
        <FormField label="Competência" htmlFor="es-m" required><Input id="es-m" type="month" value={f.competence} onChange={(e) => setF({ ...f, competence: e.target.value })} /></FormField>
        <FormField label="Quantidade" htmlFor="es-q" required><Input id="es-q" type="number" min={1} value={f.qty} onChange={(e) => setF({ ...f, qty: Math.max(1, Number(e.target.value) || 1) })} /></FormField>
        <FormField label="Custo unitário" htmlFor="es-u" required><MoneyInput id="es-u" value={f.unit} onChange={(v) => setF({ ...f, unit: v })} /></FormField>
        <FormField label="Centro de custo" htmlFor="es-c" required><Select id="es-c" value={f.costCenterId} onChange={(e) => setF({ ...f, costCenterId: e.target.value })}><option value="">Escolha</option>{st.data?.costCenters.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</Select></FormField>
        <FormField label="Conta orçamentária" htmlFor="es-a" required className="sm:col-span-2"><Select id="es-a" value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}><option value="">Escolha</option>{st.data?.accounts.filter((a) => a.leaf && a.active && a.nature === 'despesa').map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</Select></FormField>
      </div>
      <p className="mt-2 text-xs text-muted">Estimativa não presume verba disponível: para virar vigente, aloque um lançamento já aprovado na Gestão Orçamentária.</p>
    </Modal>
  );
}

function AllocationModal({ qpId, onClose, onDone }: { qpId: string; onClose: () => void; onDone: () => void }) {
  const lines = useQuery({ queryKey: ['abm-inv-lines'], queryFn: () => api<{ items: { id: string; code: string | null; what: string; month: string; costCenter: string | null; vigenteCents: number; freeCents: number }[] }>('/abm/investment/lines') });
  const [lineId, setLineId] = useState(''); const [cap, setCap] = useState<number | null>(null); const [note, setNote] = useState('');
  const save = useSave(`/abm/quarter-plays/${qpId}/allocations`, onDone);
  const sel = lines.data?.items.find((l) => l.id === lineId);
  return (
    <Modal open onClose={onClose} title="Alocar lançamento aprovado" footer={<><Button variant="secondary" onClick={onClose}>Voltar</Button><Button variant="primary" disabled={!lineId || cap == null || save.isPending} onClick={() => save.mutate({ lineId, capCents: toCents(cap), note: note.trim() || null })}>Propor alocação</Button></>}>
      <div className="space-y-3">
        <FormField label="Lançamento" htmlFor="al-l" required><Select id="al-l" value={lineId} onChange={(e) => setLineId(e.target.value)}><option value="">Escolha</option>{lines.data?.items.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.what} · {l.month} · livre {fmtBRL(l.freeCents)}</option>)}</Select></FormField>
        {lines.data && !lines.data.items.length && <Notice tone="warning">Nenhum lançamento aprovado nos centros que você vê. Novo item ou ajuste passa pela Gestão Orçamentária.</Notice>}
        <FormField label="Teto da play" htmlFor="al-c" required hint={sel ? `Vigente ${fmtBRL(sel.vigenteCents)} · ainda livre ${fmtBRL(sel.freeCents)}` : undefined}><MoneyInput id="al-c" value={cap} onChange={setCap} /></FormField>
        <FormField label="Observação" htmlFor="al-n"><Textarea id="al-n" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></FormField>
        <p className="text-xs text-muted">É um limite analítico dentro do vigente: não reserva nem aumenta verba. Outra pessoa da Diretoria ou da Gestão aprova.</p>
      </div>
    </Modal>
  );
}

function LinkModal({ qpId, onClose, onDone }: { qpId: string; onClose: () => void; onDone: () => void }) {
  const [type, setType] = useState<CostFactType>('despesa');
  const facts = useQuery({ queryKey: ['abm-inv-facts', type], queryFn: () => api<{ items: { id: string; label: string; when: string; amountCents: number; freeCents: number }[] }>(`/abm/investment/facts?type=${type}`) });
  const [factId, setFactId] = useState(''); const [share, setShare] = useState<number | null>(null); const [criterion, setCriterion] = useState('');
  const save = useSave(`/abm/quarter-plays/${qpId}/cost-links`, onDone);
  const sel = facts.data?.items.find((x) => x.id === factId);
  return (
    <Modal open onClose={onClose} title="Vincular custo à play" footer={<><Button variant="secondary" onClick={onClose}>Voltar</Button><Button variant="primary" disabled={!factId || !share || criterion.trim().length < 3 || save.isPending} onClick={() => save.mutate({ factType: type, factId, shareCents: toCents(share), criterion: criterion.trim() })}>Vincular</Button></>}>
      <div className="space-y-3">
        <FormField label="Tipo" htmlFor="lk-t"><Select id="lk-t" value={type} onChange={(e) => { setType(e.target.value as CostFactType); setFactId(''); }}>{COST_FACT_TYPES.map((t) => <option key={t} value={t}>{COST_FACT_LABELS[t]}</option>)}</Select></FormField>
        <FormField label="Lançamento" htmlFor="lk-f" required><Select id="lk-f" value={factId} onChange={(e) => { setFactId(e.target.value); const f = facts.data?.items.find((x) => x.id === e.target.value); if (f) setShare(f.freeCents / 100); }}>
          <option value="">Escolha</option>{facts.data?.items.map((f) => <option key={f.id} value={f.id} disabled={f.freeCents <= 0}>{f.label} · {f.when} · {fmtBRL(f.amountCents)} (livre {fmtBRL(f.freeCents)})</option>)}</Select></FormField>
        <FormField label="Parcela desta play" htmlFor="lk-s" required hint={sel ? `Ainda não rateado: ${fmtBRL(sel.freeCents)}` : 'Despesa direta: o valor integral. Compartilhada: a parte desta play.'}><MoneyInput id="lk-s" value={share} onChange={setShare} /></FormField>
        <FormField label="Critério do rateio" htmlFor="lk-c" required><Input id="lk-c" placeholder="Ex.: integral; 50% por público do evento" value={criterion} onChange={(e) => setCriterion(e.target.value)} /></FormField>
      </div>
    </Modal>
  );
}

function AttributionModal({ qpId, onClose, onDone }: { qpId: string; onClose: () => void; onDone: () => void }) {
  const opps = useQuery({ queryKey: ['abm-inv-opps'], queryFn: () => api<{ items: { id: string; code: number; title: string }[] }>('/opportunities?pageSize=100') });
  const [f, setF] = useState({ opportunityId: '', kind: 'influenciada' as AbmAttributionKind, sharePct: 100, eventOn: new Date().toISOString().slice(0, 10), evidence: '', revenue: null as number | null, variable: null as number | null, revenuePeriod: '' });
  const save = useSave(`/abm/quarter-plays/${qpId}/attributions`, onDone);
  const body = { opportunityId: f.opportunityId, kind: f.kind, sharePct: f.sharePct, eventOn: f.eventOn, evidence: f.evidence.trim(), revenueCents: toCents(f.revenue), variableCostCents: toCents(f.variable), revenuePeriod: f.revenue != null ? f.revenuePeriod || null : null };
  return (
    <Modal open onClose={onClose} title="Atribuir oportunidade à play" footer={<><Button variant="secondary" onClick={onClose}>Voltar</Button><Button variant="primary" disabled={!f.opportunityId || !f.evidence.trim() || save.isPending} onClick={() => save.mutate(body)}>Salvar</Button></>}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField label="Oportunidade" htmlFor="at-o" required className="sm:col-span-2"><Select id="at-o" value={f.opportunityId} onChange={(e) => setF({ ...f, opportunityId: e.target.value })}><option value="">Escolha</option>{opps.data?.items.map((o) => <option key={o.id} value={o.id}>OP-{o.code} · {o.title}</option>)}</Select></FormField>
        <FormField label="Vínculo" htmlFor="at-k"><Select id="at-k" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as AbmAttributionKind })}>{ABM_ATTRIBUTION_KINDS.map((k) => <option key={k} value={k}>{ABM_ATTRIBUTION_LABELS[k]}</option>)}</Select></FormField>
        <FormField label="Parcela de atribuição (%)" htmlFor="at-p"><Input id="at-p" type="number" min={1} max={100} value={f.sharePct} onChange={(e) => setF({ ...f, sharePct: Math.min(100, Math.max(1, Number(e.target.value) || 1)) })} /></FormField>
        <FormField label="Data do evento" htmlFor="at-d"><Input id="at-d" type="date" value={f.eventOn} onChange={(e) => setF({ ...f, eventOn: e.target.value })} /></FormField>
        <FormField label="Evidência" htmlFor="at-e" required><Input id="at-e" placeholder="Reunião, proposta, contrato no CRM" value={f.evidence} onChange={(e) => setF({ ...f, evidence: e.target.value })} /></FormField>
        <FormField label="Receita incremental reconhecida" htmlFor="at-r" hint="Só receita reconhecida, não o valor do contrato"><MoneyInput id="at-r" value={f.revenue} onChange={(v) => setF({ ...f, revenue: v })} /></FormField>
        <FormField label="Competência da receita" htmlFor="at-rp"><Input id="at-rp" type="month" value={f.revenuePeriod} onChange={(e) => setF({ ...f, revenuePeriod: e.target.value })} /></FormField>
        <FormField label="Custos variáveis incrementais" htmlFor="at-v" className="sm:col-span-2"><MoneyInput id="at-v" value={f.variable} onChange={(v) => setF({ ...f, variable: v })} /></FormField>
      </div>
      <p className="mt-2 text-xs text-muted">Oportunidade anterior à play só entra como influenciada, com evidência. A soma das parcelas de todas as plays não passa de 100%. Quem informa não valida.</p>
    </Modal>
  );
}

export function PlanInvestment({ planId }: { planId: string }) {
  const q = useQuery({ queryKey: ['abm-plan-inv', planId], queryFn: () => api<{ restricted: true } | { restricted: false; figures: Figures; plays: { id: string; title: string; figures: Figures }[] }>(`/abm/plans/${planId}/investment`) });
  if (q.isLoading || q.isError || !q.data || q.data.restricted) return null;
  const d = q.data;
  return (
    <section className="card p-5" aria-label="Investimento do trimestre">
      <h3 className="mb-3 font-semibold text-ink">Investimento e retorno do trimestre</h3>
      <FiguresGrid f={d.figures} />
      {d.plays.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="py-1">Play</th><th className="num">Vigente</th><th className="num">Realizado</th><th className="num">Pipeline infl.</th><th className="num">ROI</th></tr></thead>
            <tbody className="divide-y divide-line">{d.plays.map((p) => <tr key={p.id}><td className="py-1 text-ink">{p.title}</td><td className="num">{fmtBRL(p.figures.current)}</td><td className="num">{fmtBRL(p.figures.realized)}</td><td className="num">{fmtBRL(p.figures.pipelineInfluenced)}</td><td className="num">{roiText(p.figures.roi)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-xs text-muted">Recorte do orçamento de Marketing por play; cada oportunidade entra uma vez no consolidado. Pipeline e previsão ponderada não viram retorno realizado.</p>
    </section>
  );
}
