/** Evidências do orçamento: o que falta, o que espera validação, e o dossiê de cada operação. */
import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Download, FileUp, FolderOpen } from 'lucide-react';
import { EVIDENCE_ENTITY_LABELS, EVIDENCE_KIND_LABELS, EVIDENCE_STATES, EVIDENCE_STATE_LABELS, type EvidenceState } from '@isp/domain';
import { useAuth } from '../../auth/AuthProvider';
import { Button, Chip, EmptyState, ErrorState, FormField, LoadingRows, Notice, Pagination, Select, Textarea, type Tone } from '../../components/ui/primitives';
import { Drawer, Modal, useToast } from '../../components/ui/overlay';
import { api, qs } from '../../lib/api';
import { fileToBase64 } from '../../lib/files';
import { fmtBRL, fmtDate, fmtDateTime } from '../../lib/format';
import { errMsg } from './shared';

type Entity = 'gasto' | 'pagamento' | 'compra';
type Item = { entity: 'gasto' | 'pagamento'; id: string; day: string; description: string; amountCents: number; center: { id: string; code: string; name: string }; createdByName: string | null; state: EvidenceState; repeatedIn: string | null; doc: { id: string; name: string; byName: string | null; note: string | null; version: number; hasFile: boolean } | null; can: { send: boolean; validate: boolean } };
type List = { summary: Record<EvidenceState, { count: number; cents: number }>; total: number; page: number; pageSize: number; centers: { id: string; code: string; name: string }[]; canExcept: boolean; items: Item[] };
type Policy = { rules: { recorrente: string[]; pontual: string[]; investimento: string[]; despesa?: boolean }; canEdit: boolean };
const TONE: Record<string, Tone> = { pendente: 'orange', enviada: 'blue', validada: 'green', recusada: 'red', excecao: 'purple', substituida: 'neutral' };
const ACCEPT = '.pdf,.png,.jpg,.jpeg', ROLE: Record<string, string> = { diretoria: 'Diretoria', gerencia: 'Gestão', lideranca: 'Liderança', sistema: 'Sistema' };
export const EvidenceChip = ({ state }: { state: string }) => <Chip tone={TONE[state] ?? 'neutral'}>{EVIDENCE_STATE_LABELS[state as EvidenceState] ?? state}</Chip>;

/** Anexa ou troca o documento. O servidor confere o tipo real do arquivo e guarda a versão anterior. */
export function AttachButton({ entity, id, label, kind, size = 'sm', className }: { entity: Entity; id: string; label: string; kind?: string; size?: 'sm' | 'md'; className?: string }) {
  const qc = useQueryClient(), toast = useToast();
  const m = useMutation({ mutationFn: async (f: File) => { if (f.size > 5_000_000) throw new Error('Arquivo acima de 5 MB.'); return api<{ repeatedIn: { description: string } | null }>('/budget/evidences', { method: 'POST', body: { entity, entityId: id, kind, doc: { name: f.name, data: await fileToBase64(f) } } }); },
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['budget'] }); toast(r.repeatedIn ? { tone: 'error', message: `Anexado, mas o mesmo arquivo já está na despesa “${r.repeatedIn.description}”. Confira se não foi lançada duas vezes.` } : { tone: 'success', message: 'Documento anexado' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return <label className={`inline-flex cursor-pointer items-center justify-center gap-2 border border-line bg-surface font-semibold text-ink focus-within:outline focus-within:outline-2 focus-within:outline-primary hover:bg-surface-2 ${size === 'sm' ? 'min-h-9 px-3 text-sm' : 'min-h-10 px-4 text-sm'} ${m.isPending ? 'pointer-events-none opacity-60' : ''} ${className ?? ''}`}><FileUp size={16} aria-hidden />{m.isPending ? 'Enviando…' : label}<input type="file" accept={ACCEPT} className="sr-only" disabled={m.isPending} onChange={(e) => { const f = e.target.files?.[0]; if (f) m.mutate(f); e.target.value = ''; }} /></label>;
}

export function EvidencePanel({ year }: { year: number }) {
  const [f, setF] = useState({ quarter: '', center: '', state: '', page: 1 }), [act, setAct] = useState<{ item: Item; kind: 'recusar' | 'excecao' } | null>(null), [open, setOpen] = useState<Item | null>(null), set = (p: Partial<typeof f>) => setF((x) => ({ ...x, page: 1, ...p }));
  const qc = useQueryClient(), toast = useToast();
  const q = useQuery({ queryKey: ['budget', 'evidences', year, f], queryFn: () => api<List>(`/budget/evidences${qs({ year, quarter: f.quarter || undefined, costCenterId: f.center || undefined, state: f.state || undefined, page: f.page })}`), placeholderData: (p) => p });
  const done = (message: string) => { void qc.invalidateQueries({ queryKey: ['budget'] }); toast({ tone: 'success', message }); };
  const validate = useMutation({ mutationFn: (id: string) => api(`/budget/evidences/${id}/decide`, { method: 'POST', body: { decision: 'validar' } }), onSuccess: () => done('Documento validado'), onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  return <div className="space-y-4">
    <div role="group" aria-label="Situação dos documentos" className="grid grid-cols-2 gap-px border border-line bg-line lg:grid-cols-5 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1">{EVIDENCE_STATES.map((k) => <button key={k} type="button" aria-pressed={f.state === k} onClick={() => set({ state: f.state === k ? '' : k })} className={`bg-surface px-4 py-3 text-left hover:bg-surface-2 ${f.state === k ? 'shadow-[inset_0_-3px_0_rgb(var(--primary))]' : ''}`}><span className="block text-xs text-muted">{EVIDENCE_STATE_LABELS[k]}</span><span className="num mt-0.5 block text-xl font-bold text-ink">{d?.summary[k].count ?? '–'}</span><span className="num block text-xs text-muted">{d ? fmtBRL(d.summary[k].cents) : ''}</span></button>)}</div>
    <PolicyToggle />
    <section className="card p-0" aria-label="Documentos por operação">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3"><h2 className="mr-auto text-md font-bold text-ink">{f.state ? EVIDENCE_STATE_LABELS[f.state as EvidenceState] : 'Despesas e pagamentos'}</h2>
        <Select aria-label="Trimestre" className="w-auto" value={f.quarter} onChange={(e) => set({ quarter: e.target.value })}><option value="">Ano todo</option>{[1, 2, 3, 4].map((x) => <option key={x} value={x}>{x}º trimestre</option>)}</Select>
        <Select aria-label="Centro de custo" className="w-full sm:w-auto" value={f.center} onChange={(e) => set({ center: e.target.value })}><option value="">Todos os centros</option>{d?.centers.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</Select></header>
      {!d ? <LoadingRows /> : !d.items.length ? <EmptyState title={f.state || f.center || f.quarter ? 'Nada com esses filtros' : 'Nenhuma despesa ou pagamento no ano'} /> : <ul className="divide-y divide-line">{d.items.map((x) => <li key={x.id} className="grid items-center gap-x-4 gap-y-2.5 px-4 py-3 lg:grid-cols-[minmax(0,1fr)_130px_180px_300px]">
        <div className="min-w-0"><p className="font-semibold text-ink">{x.description}</p><p className="text-sm text-muted">{[EVIDENCE_ENTITY_LABELS[x.entity], fmtDate(x.day), x.center.name, x.createdByName].filter(Boolean).join(' · ')}</p>
          {x.doc && x.state === 'recusada' && <p className="text-sm text-danger-text">Recusado: {x.doc.note}</p>}{x.doc && x.state === 'excecao' && <p className="text-sm text-muted">Motivo: {x.doc.note}</p>}
          {x.repeatedIn && <p className="flex items-start gap-1.5 text-sm text-warning-text"><AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0" />O mesmo arquivo está em “{x.repeatedIn}”</p>}</div>
        <span className="num font-semibold text-ink lg:text-right">{fmtBRL(x.amountCents)}</span><span><EvidenceChip state={x.state} /></span>
        <div className="flex flex-wrap gap-2 lg:justify-end">{x.state === 'enviada' && x.can.validate && <><Button size="sm" variant="primary" loading={validate.isPending && validate.variables === x.doc!.id} onClick={() => validate.mutate(x.doc!.id)}>Validar</Button><Button size="sm" onClick={() => setAct({ item: x, kind: 'recusar' })}>Recusar</Button></>}
          {(x.state === 'pendente' || x.state === 'recusada') && x.can.send && <AttachButton entity={x.entity} id={x.id} label="Anexar" />}{(x.state === 'pendente' || x.state === 'recusada') && d.canExcept && <Button size="sm" onClick={() => setAct({ item: x, kind: 'excecao' })}>Exceção</Button>}
          {x.entity === 'gasto' ? <Button size="sm" variant="ghost" onClick={() => setOpen(x)}>Dossiê</Button> : x.doc?.hasFile && <FileLink id={x.doc.id} name={x.doc.name} />}</div></li>)}</ul>}
      {d && d.total > d.pageSize && <Pagination page={d.page} pageSize={d.pageSize} total={d.total} onPage={(page) => setF((v) => ({ ...v, page }))} noun="operações" />}
    </section>
    {act && <ReasonModal act={act} onClose={() => setAct(null)} onDone={(m) => { setAct(null); done(m); }} />}
    {open && <DossierDrawer entity="gasto" id={open.id} onClose={() => setOpen(null)} />}
  </div>;
}

const FileLink = ({ id, name }: { id: string; name: string }) => <a href={`/api/v1/budget/documents/${id}`} className="inline-flex min-h-9 items-center gap-1.5 px-2 text-sm font-semibold text-primary hover:underline" aria-label={`Baixar ${name}`}><Download size={16} aria-hidden />Baixar</a>;

function PolicyToggle() {
  const q = useQuery({ queryKey: ['budget', 'evidence-policy'], queryFn: () => api<Policy>('/budget/evidence-policy') }), qc = useQueryClient(), toast = useToast(), [ask, setAsk] = useState(false), on = !!q.data?.rules.despesa;
  const m = useMutation({ mutationFn: () => api('/budget/evidence-policy', { method: 'PUT', body: { ...q.data!.rules, despesa: !on } }), onSuccess: () => { setAsk(false); void qc.invalidateQueries({ queryKey: ['budget'] }); toast({ tone: 'success', message: on ? 'Documento deixou de ser obrigatório' : 'Documento obrigatório em toda despesa' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  if (!q.data) return null;
  return <section className="card flex flex-wrap items-center justify-between gap-3 p-4" aria-label="Regra dos documentos"><div className="min-w-0 max-w-3xl"><p className="flex flex-wrap items-center gap-2 font-semibold text-ink">Despesa só com documento <Chip tone={on ? 'green' : 'neutral'}>{on ? 'Obrigatório' : 'Opcional'}</Chip></p><p className="mt-0.5 text-sm text-muted">{on ? 'Sem nota, recibo ou fatura a despesa não entra, e o mês não segue para validação. Só a Diretoria abre exceção, com motivo.' : 'Hoje a despesa entra sem documento e aparece aqui como pendência.'}</p></div>
    {q.data.canEdit && <Button onClick={() => setAsk(true)}>{on ? 'Tornar opcional' : 'Tornar obrigatório'}</Button>}
    {ask && <Modal open size="sm" onClose={() => setAsk(false)} title={on ? 'Tornar o documento opcional' : 'Exigir documento em toda despesa'} footer={<><Button onClick={() => setAsk(false)}>Cancelar</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>{on ? 'Tornar opcional' : 'Exigir documento'}</Button></>}><p className="text-text">{on ? 'As despesas voltam a entrar sem documento e ficam como pendência.' : 'Vale para todos os centros a partir de agora. O que já foi lançado sem documento continua como pendência e precisa ser resolvido para fechar o mês.'}</p></Modal>}</section>;
}

function ReasonModal({ act, onClose, onDone }: { act: { item: Item; kind: 'recusar' | 'excecao' }; onClose: () => void; onDone: (m: string) => void }) {
  const [note, setNote] = useState(''), toast = useToast(), no = act.kind === 'recusar', min = no ? 5 : 10;
  const m = useMutation({ mutationFn: () => (no ? api(`/budget/evidences/${act.item.doc!.id}/decide`, { method: 'POST', body: { decision: 'recusar', note } }) : api('/budget/evidences/exception', { method: 'POST', body: { entity: act.item.entity, entityId: act.item.id, reason: note } })), onSuccess: () => onDone(no ? 'Documento recusado' : 'Exceção registrada'), onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return <Modal open onClose={onClose} title={no ? 'Recusar documento' : 'Autorizar sem documento'} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={note.trim().length < min} loading={m.isPending} onClick={() => m.mutate()}>{no ? 'Recusar' : 'Autorizar'}</Button></>}><div className="space-y-4"><p className="text-text"><b className="text-ink">{act.item.description}</b>, {fmtBRL(act.item.amountCents)}</p><FormField label={no ? 'O que está errado' : 'Motivo'} htmlFor="ev-motivo" required hint={no ? 'Quem enviou vê este texto e manda outro arquivo.' : 'Fica no dossiê e conta como exceção, não como documento completo.'}><Textarea id="ev-motivo" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></FormField></div></Modal>;
}

// ------------------------------------------------------------------ dossiê
type Dossier = { entity: 'item' | 'gasto' | 'compra'; id: string; title: string; code: string | null; status: string; reason: string | null; center: { code: string; name: string }; account: { code: string; name: string } | null; supplier: string | null; money: { label: string; cents: number }[]; people: { role: string; name: string }[]; pending: string[]; canExport: boolean;
  decisions: { at: string; actor: string; role: string | null; text: string }[]; evidences: { id: string; entity: string; label: string; name: string; size: number; sha256: string | null; version: number; status: string; note: string | null; decidedAt: string | null; at: string; createdByName: string | null; decidedByName: string | null; hasFile: boolean }[]; timeline: { id: string; at: string; actor: string; role: string | null; text: string }[] };
const Block = ({ title, children }: { title: string; children: ReactNode }) => <section aria-label={title}><h3 className="mb-2 text-sm font-bold text-ink">{title}</h3>{children}</section>;
const Facts = ({ items }: { items: { key: string; at: string; actor: string; role: string | null; text: string }[] }) => <ol className="divide-y divide-line border border-line">{items.map((x) => <li key={x.key} className="px-3 py-2.5 text-sm"><p className="text-ink">{x.text}</p><p className="text-muted">{fmtDateTime(x.at)} · {x.actor}{x.role && x.role !== 'sistema' ? ` (${ROLE[x.role] ?? x.role})` : ''}</p></li>)}</ol>;

export function DossierDrawer({ entity, id, onClose }: { entity: Dossier['entity']; id: string; onClose: () => void }) {
  const { action } = useAuth(), q = useQuery({ queryKey: ['budget', 'dossier', entity, id], queryFn: () => api<Dossier>(`/budget/dossier/${entity}/${id}`) }), d = q.data, [kind, setKind] = useState('cotacao');
  return <Drawer open onClose={onClose} width="lg" title="Dossiê">{q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !d ? <LoadingRows rows={8} /> : <div className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h2 className="text-lg font-bold text-ink">{d.title}</h2><p className="text-sm text-muted">{[d.code, d.status, d.center.name, d.account?.name, d.supplier].filter(Boolean).join(' · ')}</p></div>
      {d.canExport && action('exportar') && action('ver_financeiro') && <a href={`/api/v1/budget/dossier/${entity}/${id}/export`} className="inline-flex min-h-10 items-center gap-2 border border-line bg-surface px-4 text-sm font-semibold text-ink hover:bg-surface-2"><FolderOpen size={16} aria-hidden />Baixar pacote (ZIP)</a>}</div>
    {d.reason && <p className="whitespace-pre-line text-sm text-text">{d.reason}</p>}
    <dl className="flex flex-wrap gap-3">{d.money.map((m) => <div key={m.label} className="min-w-[150px] flex-1 border border-line bg-surface px-4 py-3"><dt className="text-xs text-muted">{m.label}</dt><dd className={`num text-md font-bold ${m.cents < 0 ? 'text-danger-text' : 'text-ink'}`}>{fmtBRL(m.cents)}</dd></div>)}</dl>
    {d.pending.length > 0 && <Notice tone="warning"><b>Falta:</b> {d.pending.join('; ')}.</Notice>}
    <Block title="Documentos">{!d.evidences.length ? <p className="text-sm text-muted">Nenhum documento.</p> : <ul className="divide-y divide-line border border-line">{d.evidences.map((e) => <li key={e.id} className="grid items-center gap-x-3 gap-y-1.5 px-3 py-2.5 text-sm sm:grid-cols-[minmax(0,1fr)_auto_auto]"><div className="min-w-0"><p className="break-words font-semibold text-ink">{e.label}: {e.name}</p><p className="text-muted">Versão {e.version}, {fmtDateTime(e.at)}{e.createdByName ? `, ${e.createdByName}` : ''}{e.decidedByName ? `. ${e.status === 'recusada' ? 'Recusado' : e.status === 'excecao' ? 'Autorizado' : 'Validado'} por ${e.decidedByName}` : ''}{e.note ? `: ${e.note}` : ''}</p>{e.sha256 && <p className="truncate font-mono text-xs text-muted" title={e.sha256}>SHA-256 {e.sha256}</p>}</div><EvidenceChip state={e.status} />{e.hasFile ? <FileLink id={e.id} name={e.name} /> : <span />}</li>)}</ul>}
      {entity === 'compra' && <div className="mt-3 flex flex-wrap gap-2"><Select aria-label="Tipo de documento" className="w-auto" value={kind} onChange={(e) => setKind(e.target.value)}>{['cotacao', 'pedido', 'entrega', 'outro'].map((k) => <option key={k} value={k}>{EVIDENCE_KIND_LABELS[k]}</option>)}</Select><AttachButton entity="compra" id={id} kind={kind} label="Anexar" size="md" /></div>}</Block>
    <Block title="Decisões">{d.decisions.length ? <Facts items={d.decisions.map((x, i) => ({ ...x, key: String(i) }))} /> : <p className="text-sm text-muted">Nenhuma decisão registrada.</p>}</Block>
    {d.people.length > 0 && <Block title="Participantes"><dl className="flex flex-wrap gap-3">{d.people.map((p) => <div key={p.role + p.name} className="min-w-[180px] flex-1 border border-line bg-surface px-3 py-2 text-sm"><dt className="text-muted">{p.role}</dt><dd className="text-ink">{p.name}</dd></div>)}</dl></Block>}
    <Block title="Linha do tempo">{d.timeline.length ? <Facts items={d.timeline.map((x) => ({ ...x, key: x.id }))} /> : <p className="text-sm text-muted">Nada registrado ainda.</p>}</Block>
  </div>}</Drawer>;
}
