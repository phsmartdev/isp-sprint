/** Papéis do orçamento: quem é a Diretoria, a Gestão e a Liderança, e de quais centros. Nada muda até ativar. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Search } from 'lucide-react';
import { BUDGET_ACCESS_HINTS, BUDGET_ACCESS_LABELS, BUDGET_ACCESS_ROLES, budgetAccessErrors, type BudgetAccessRole, type BudgetAccessRow } from '@isp/domain';
import { api } from '../../../lib/api';
import { fmtDateTime } from '../../../lib/format';
import { Button, Chip, EmptyState, ErrorState, Input, LoadingRows, Notice, Select } from '../../../components/ui/primitives';
import { Modal, useToast } from '../../../components/ui/overlay';
import { ccTree, errMsg, type CostCenter } from '../../../features/budget/shared';
import { MIN_NOTE, NoteField, PendingBar, useDirty, useRefreshPolicies } from './shared';

type Power = { enters: boolean; centers: number; plans: boolean; decides: string[] };
type Center = { id: string; code: string; name: string; kind: 'area' | 'setor' | 'centro'; parentId: string | null };
type Person = { id: string; name: string; jobTitle: string | null; profiles: string[]; today: Power; suggestion: { role: BudgetAccessRole; costCenterIds: string[]; doubt: string | null } | null };
type Data = { enforced: boolean; enforcedAt: string | null; version: number; rows: BudgetAccessRow[]; people: Person[]; centers: Center[] };
type Impact = { errors: string[]; evaluated: number; items: { id: string; name: string; service: boolean; before: Power; after: Power; kind: 'perde' | 'ganha' | 'muda' }[]; uncovered: { id: string; code: string; name: string }[] };

const STAGE: Record<string, string> = { gerencia: 'Gestão', diretoria: 'Diretoria' };
const powerText = (p: Power) => (!p.enters ? 'Sem acesso' : [p.centers === 1 ? '1 centro' : `${p.centers} centros`, p.plans ? 'planeja' : 'não planeja', p.decides.length ? `aprova ${p.decides.map((d) => STAGE[d] ?? d).join(' e ')}` : 'não aprova'].join(', '));
const keyOf = (rows: BudgetAccessRow[]) => JSON.stringify([...rows].sort((a, b) => a.userId.localeCompare(b.userId)).map((r) => [r.userId, r.role, [...r.costCenterIds].sort(), r.canConfigure]));
const COLS = 'lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_170px_minmax(0,1.3fr)]';

export function BudgetAccess() {
  const q = useQuery({ queryKey: ['admin', 'budget-access'], queryFn: () => api<Data>('/admin/budget-access') });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <div className="card"><LoadingRows /></div>;
  return <Editor key={q.data.version} d={q.data} />;
}

function Editor({ d }: { d: Data }) {
  const qc = useQueryClient(), toast = useToast(), refresh = useRefreshPolicies();
  const [rows, setRows] = useState(d.rows), [term, setTerm] = useState(''), [who, setWho] = useState(''), [review, setReview] = useState<boolean | null>(null), [note, setNote] = useState(''), [picking, setPicking] = useState<string | null>(null);
  const byId = new Map(rows.map((r) => [r.userId, r])), center = new Map(d.centers.map((c) => [c.id, c])), leaves = d.centers.filter((c) => c.kind !== 'area');
  const saved = new Map(d.rows.map((r) => [r.userId, r])), changed = d.people.filter((p) => keyOf([byId.get(p.id)].filter((x) => !!x)) !== keyOf([saved.get(p.id)].filter((x) => !!x))).length;
  useDirty(changed > 0);
  const put = (userId: string, p: Partial<BudgetAccessRow> | null) => setRows((rs) => { const cur = rs.find((r) => r.userId === userId), rest = rs.filter((r) => r.userId !== userId); return p ? [...rest, { userId, role: 'lideranca', costCenterIds: [], canConfigure: false, ...cur, ...p }] : rest; });
  const setRole = (p: Person, role: BudgetAccessRole | '') => {
    if (!role) return put(p.id, null);
    const now = byId.get(p.id)?.costCenterIds ?? [], base = now.length ? now : p.suggestion?.role === role ? p.suggestion.costCenterIds : [];
    put(p.id, { role, costCenterIds: role === 'diretoria' ? [] : role === 'lideranca' ? base.filter((id) => center.get(id)?.kind !== 'area').slice(0, 1) : base, canConfigure: role === 'gestao' && !!byId.get(p.id)?.canConfigure });
  };
  // a sugestão só preenche quem está sem papel e nunca escolhe a Diretoria quando há dúvida
  const fill = () => setRows((rs) => { const hasDirector = rs.some((r) => r.role === 'diretoria'); return [...rs, ...d.people.filter((p) => p.suggestion && !p.suggestion.doubt && !rs.some((r) => r.userId === p.id) && !(p.suggestion.role === 'diretoria' && hasDirector)).map((p) => ({ userId: p.id, role: p.suggestion!.role, costCenterIds: p.suggestion!.costCenterIds, canConfigure: false }))]; });
  const fillable = d.people.filter((p) => p.suggestion && !p.suggestion.doubt && !byId.has(p.id) && !(p.suggestion.role === 'diretoria' && rows.some((r) => r.role === 'diretoria'))).length;
  const impact = useQuery({ queryKey: ['admin', 'budget-access-impact', review, keyOf(rows)], enabled: review !== null, staleTime: 0, gcTime: 0, queryFn: () => api<Impact>('/admin/budget-access/impact', { method: 'POST', body: { rows, enforce: review } }) });
  const save = useMutation({ mutationFn: () => api('/admin/budget-access', { method: 'PUT', body: { rows, enforce: review, version: d.version, note } }), onSuccess: () => { toast({ tone: 'success', message: review === d.enforced ? 'Papéis do orçamento salvos' : review ? 'Regra do orçamento ativada' : 'Regra do orçamento desligada' }); setReview(null); setNote(''); refresh(); void qc.invalidateQueries({ queryKey: ['admin', 'budget-access'] }); void qc.invalidateQueries({ queryKey: ['budget'] }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const errors = budgetAccessErrors(rows, d.centers, true), text = term.trim().toLowerCase();
  const people = d.people.filter((p) => (!text || p.name.toLowerCase().includes(text) || !!p.jobTitle?.toLowerCase().includes(text)) && (who === '' || (who === 'sem' ? !byId.has(p.id) : who === 'duvida' ? !!p.suggestion?.doubt && !byId.has(p.id) : byId.get(p.id)?.role === who)));
  const picked = picking ? byId.get(picking) : undefined, title = review === null ? '' : review === d.enforced ? 'Revisar os papéis' : review ? 'Ativar a regra' : 'Desligar a regra';
  return <div className="space-y-4">
    <section className="card p-4 sm:p-5" aria-label="Situação da regra"><div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0 max-w-3xl"><h3 className="flex flex-wrap items-center gap-2 text-md font-bold text-ink">Papéis do orçamento <Chip tone={d.enforced ? 'green' : 'neutral'}>{d.enforced ? 'Regra ativa' : 'Regra desligada'}</Chip></h3><p className="mt-1 text-sm text-muted">{d.enforced ? `Ativa desde ${fmtDateTime(d.enforcedAt)}. Quem não tem papel aqui não entra em Recursos e Orçamento.` : 'Hoje valem os perfis do sistema. Preencha os papéis, salve quantas vezes quiser e ative quando estiver certo.'}</p></div>
      {d.enforced ? <Button onClick={() => setReview(false)}>Desligar a regra</Button> : <Button variant="primary" disabled={errors.length > 0} onClick={() => setReview(true)}>Revisar e ativar</Button>}</div>
      <dl className="mt-4 grid gap-px border border-line bg-line sm:grid-cols-3">{BUDGET_ACCESS_ROLES.map((r) => <div key={r} className="bg-surface p-4"><dt className="flex items-center justify-between gap-2 font-semibold text-ink">{BUDGET_ACCESS_LABELS[r]}<span className="num text-muted">{rows.filter((x) => x.role === r).length}</span></dt><dd className="mt-1 text-sm text-muted">{BUDGET_ACCESS_HINTS[r]}</dd></div>)}</dl>
      {!d.enforced && errors.length > 0 && <p className="mt-3 text-sm text-warning-text"><b>Para ativar:</b> {errors.join(' ')}</p>}</section>
    <section className="card" aria-label="Pessoas e papéis">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3.5"><label className="relative min-w-[200px] flex-1 sm:max-w-xs"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden /><Input aria-label="Buscar pessoa" className="pl-9" placeholder="Buscar pessoa" value={term} onChange={(e) => setTerm(e.target.value)} /></label>
        <Select aria-label="Filtrar por papel" className="w-auto" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Todas as pessoas</option>{BUDGET_ACCESS_ROLES.map((r) => <option key={r} value={r}>{BUDGET_ACCESS_LABELS[r]}</option>)}<option value="sem">Sem papel</option><option value="duvida">Precisa decidir</option></Select>
        <Button className="sm:ml-auto" disabled={!fillable} onClick={fill}>{fillable ? `Preencher com a sugestão (${fillable})` : 'Sem sugestão a preencher'}</Button></div>
      <div className={`hidden gap-4 border-t border-line bg-surface-2 px-4 py-2.5 text-xs font-semibold text-muted lg:grid ${COLS}`}><span>Pessoa</span><span>Acesso hoje</span><span>Papel</span><span>Centros de custo</span></div>
      {!people.length ? <EmptyState title="Ninguém com esses filtros" /> : <ul>{people.map((p) => { const r = byId.get(p.id); return <li key={p.id} className={`grid items-center gap-x-4 gap-y-2 border-t border-line px-4 py-3 ${COLS}`}>
        <div className="min-w-0"><p className="font-semibold text-ink">{p.name}</p>{p.jobTitle && <p className="truncate text-sm text-muted">{p.jobTitle}</p>}</div>
        <p className="text-sm text-muted">{powerText(p.today)}</p>
        <Select aria-label={`Papel de ${p.name}`} value={r?.role ?? ''} onChange={(e) => setRole(p, e.target.value as BudgetAccessRole | '')}><option value="">Sem papel</option>{BUDGET_ACCESS_ROLES.map((x) => <option key={x} value={x}>{BUDGET_ACCESS_LABELS[x]}</option>)}</Select>
        <div className="min-w-0 text-sm">{!r ? <span className={p.suggestion?.doubt ? 'text-warning-text' : 'text-muted'}>{p.suggestion ? p.suggestion.doubt ?? `Sugestão: ${BUDGET_ACCESS_LABELS[p.suggestion.role]}` : ''}</span> : r.role === 'diretoria' ? <span className="text-muted">Todos os centros</span> : r.role === 'lideranca' ? <Select aria-label={`Centro de ${p.name}`} value={r.costCenterIds[0] ?? ''} onChange={(e) => put(p.id, { costCenterIds: e.target.value ? [e.target.value] : [] })}><option value="">Escolha um centro</option>{leaves.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</Select>
          : <Button className="w-full" aria-label={`Centros de ${p.name}`} onClick={() => setPicking(p.id)}><span className="truncate">{r.costCenterIds.length ? `${r.costCenterIds.length === 1 ? center.get(r.costCenterIds[0]!)?.name ?? '1 centro' : `${r.costCenterIds.length} centros`}${r.canConfigure ? ', configura' : ''}` : 'Escolher centros'}</span></Button>}</div>
      </li>; })}</ul>}
    </section>
    <PendingBar count={changed}><Button onClick={() => setRows(d.rows)}>Desfazer</Button><Button variant="primary" onClick={() => setReview(d.enforced)}>Revisar e salvar</Button></PendingBar>
    {picking && picked && <Modal open size="lg" onClose={() => setPicking(null)} title={`Centros de ${d.people.find((p) => p.id === picking)?.name}`} footer={<Button variant="primary" onClick={() => setPicking(null)}>Pronto</Button>}><div className="space-y-4"><ul className="divide-y divide-line border border-line">{ccTree(d.centers.map((c) => ({ ...c, active: true }) as unknown as CostCenter)).map(({ c, depth }) => <li key={c.id}><label className="flex cursor-pointer items-center gap-3 py-2.5 pr-3 text-sm text-ink" style={{ paddingLeft: 12 + depth * 20 }}><input type="checkbox" className="h-5 w-5 shrink-0 accent-primary" checked={picked.costCenterIds.includes(c.id)} onChange={(e) => put(picking, { costCenterIds: e.target.checked ? [...picked.costCenterIds, c.id] : picked.costCenterIds.filter((x) => x !== c.id) })} /><span>{c.name} <span className="text-muted">{c.code}</span></span></label></li>)}</ul>
      <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5 accent-primary" checked={picked.canConfigure} onChange={(e) => put(picking, { canConfigure: e.target.checked })} /><span><b className="block text-ink">Também configura a estrutura</b><span className="text-muted">Plano de contas, centros de custo e responsáveis.</span></span></label></div></Modal>}
    {review !== null && <Modal open size="lg" onClose={() => setReview(null)} title={title} footer={<><Button onClick={() => setReview(null)}>Voltar</Button><Button variant="primary" disabled={note.trim().length < MIN_NOTE || !impact.data || impact.data.errors.length > 0} loading={save.isPending} onClick={() => save.mutate()}>{review === d.enforced ? 'Salvar papéis' : title}</Button></>}><div className="space-y-4">
      {impact.isError ? <ErrorState error={impact.error} onRetry={() => impact.refetch()} /> : !impact.data ? <LoadingRows rows={4} /> : <ImpactList d={impact.data} enforce={review} was={d.enforced} />}<NoteField id="orc-motivo" value={note} onChange={setNote} /></div></Modal>}
  </div>;
}

const KIND = { perde: { tone: 'red', label: 'Perde' }, ganha: { tone: 'green', label: 'Ganha' }, muda: { tone: 'orange', label: 'Muda' } } as const;
function ImpactList({ d, enforce, was }: { d: Impact; enforce: boolean; was: boolean }) {
  return <>
    {d.errors.length > 0 && <Notice tone="warning">{d.errors.join(' ')}</Notice>}
    <p className="text-sm text-text">{!enforce && !was ? 'A regra continua desligada: os papéis ficam guardados e ninguém muda de acesso agora.' : d.items.length ? `Muda o acesso de ${d.items.length} de ${d.evaluated} pessoas ao orçamento. Nenhum outro módulo muda.` : `Nenhuma das ${d.evaluated} pessoas avaliadas muda de acesso.`}</p>
    {d.items.length > 0 && <ul className="scroll-thin max-h-80 divide-y divide-line overflow-y-auto border border-line text-sm">{d.items.map((i) => <li key={i.id} className="grid gap-x-4 gap-y-1 px-3 py-2.5 sm:grid-cols-[90px_minmax(0,1fr)]"><span><Chip tone={KIND[i.kind].tone}>{i.kind === 'perde' ? <ArrowDown size={14} aria-hidden /> : i.kind === 'ganha' ? <ArrowUp size={14} aria-hidden /> : null}{KIND[i.kind].label}</Chip></span><div className="min-w-0"><p className="font-semibold text-ink">{i.name}{i.service ? ' (integração)' : ''}</p><p className="text-muted">Hoje: {powerText(i.before)}</p><p className="text-text">Depois: {powerText(i.after)}</p></div></li>)}</ul>}
    {d.uncovered.length > 0 && <Notice tone="warning">Sem ninguém da Gestão: {d.uncovered.slice(0, 8).map((c) => c.name).join(', ')}{d.uncovered.length > 8 ? ` e mais ${d.uncovered.length - 8}` : ''}. Ali, só a Diretoria planeja e decide.</Notice>}
  </>;
}
