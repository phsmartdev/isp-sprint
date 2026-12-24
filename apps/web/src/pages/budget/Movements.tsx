/** Movimentações: a tela da Liderança. Limites, saldo e despesas do centro dela, sem o planejamento. O servidor já entrega só isso. */
import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, PURCHASE_STATUS_LABELS, type PurchaseStatus } from '@isp/domain';
import { api, qs } from '../../lib/api';
import { fileToBase64 } from '../../lib/files';
import { fmtBRL, fmtDate, fmtDateTime } from '../../lib/format';
import { useUrlState } from '../../lib/hooks';
import { Button, Chip, EmptyState, ErrorState, FormField, Input, LoadingRows, Pagination, Select, Tabs } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { AttachButton, DossierDrawer, EvidenceChip } from '../../features/budget/Evidence';
import { useSendKey } from '../../features/budget/PurchaseFlow';
import { AccountSelect, BudgetShell, QuarterPicker, Stat, errMsg, useStructure, type Structure } from '../../features/budget/shared';

type Limits = { limitCents: number; realizedCents: number; committedCents: number; availableCents: number };
type Account = { accountId: string; accountCode: string; accountName: string };
type Authorized = Account & { id: string; code: string | null; what: string; costCenterId: string; costCenterCode: string; month: string; ceilingCents: number; realizedCents: number; availableCents: number };
type Expense = Account & { id: string; costCenterCode: string; occurredOn: string; description: string; amountCents: number; status: 'valido' | 'cancelado'; cancelReason: string | null; docName: string | null; docState: string; createdBy: string | null };
type Movements = { label: string; costCenters: { id: string; code: string; name: string }[]; total: Limits; accounts: (Account & Limits & { costCenterId: string; costCenterCode: string })[]; authorized: Authorized[]; expenses: { items: Expense[]; page: number; pageSize: number; total: number } };
type Purchase = { id: string; title: string; status: PurchaseStatus; estimatedCents: number; createdAt: string; pending: string[] };

const TABS = [{ key: 'movimentacoes', label: 'Limites e despesas' }, { key: 'solicitacoes', label: 'Minhas solicitações' }, { key: 'auditoria', label: 'Auditoria' }] as const;
type Tab = (typeof TABS)[number]['key'];
const day = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()), now = day();
const monthName = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'long' }).replace(/^./, (c) => c.toUpperCase());
const cents = (v: string) => { const n = Number(v.replace(/\s|R\$/g, '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) : 0; };
const TH = 'px-4 py-2.5 font-semibold', TD = 'px-4 py-3', NUM = 'px-4 py-3 text-right tabular-nums whitespace-nowrap';

export function BudgetMovementsPage() {
  const [f, setF] = useUrlState({ y: now.slice(0, 4), q: String(Math.ceil(Number(now.slice(5, 7)) / 3)), t: 'movimentacoes' });
  const st = useStructure(), tab = TABS.find((t) => t.key === f.t)?.key ?? 'movimentacoes', center = st.data?.costCenters.find((c) => c.active && c.kind !== 'area');
  return <BudgetShell subtitle={center ? `${center.name}: limites, saldo e despesas do seu centro de custo.` : 'Limites, saldo e despesas do seu centro de custo.'} actions={tab === 'movimentacoes' ? <QuarterPicker year={Number(f.y)} quarter={Number(f.q)} onChange={(y, q) => setF({ y: String(y), q: String(q) })} /> : undefined}>
    <Tabs<Tab> label="Seções das movimentações" tabs={[...TABS]} value={tab} onChange={(t) => setF({ t })} className="mb-4" />
    {st.isError ? <ErrorState error={st.error} onRetry={() => st.refetch()} /> : !st.data ? <Card><LoadingRows /></Card> : tab === 'solicitacoes' ? <Requests /> : tab === 'auditoria' ? <Trail /> : <Quarter key={`${f.y}-${f.q}`} st={st.data} year={Number(f.y)} quarter={Number(f.q)} />}
  </BudgetShell>;
}

const Card = ({ title, hint, action, children }: { title?: string; hint?: string; action?: ReactNode; children: ReactNode }) => <section className="card p-0" aria-label={title}>
  {title && <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3"><div className="min-w-0"><h2 className="text-md font-bold text-ink">{title}</h2>{hint && <p className="text-sm text-muted">{hint}</p>}</div>{action}</header>}{children}</section>;

function Quarter({ st, year, quarter }: { st: Structure; year: number; quarter: number }) {
  const [page, setPage] = useState(1), [open, setOpen] = useState<Authorized | 'livre' | null>(null), [dossier, setDossier] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['budget', 'movements', year, quarter, page], queryFn: () => api<Movements>(`/budget/movements${qs({ year, quarter, page, pageSize: 25 })}`), placeholderData: (p) => p });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Card><LoadingRows /></Card>;
  const d = q.data, t = d.total;
  return <div className="space-y-4">
    <dl className="grid grid-cols-2 gap-px border border-line bg-line lg:grid-cols-4"><Stat label="Limite autorizado" value={fmtBRL(t.limitCents)} sub={d.label} /><Stat label="Já gasto" value={fmtBRL(t.realizedCents)} /><Stat label="Comprometido" value={fmtBRL(t.committedCents)} sub="Contratado e ainda não pago" /><Stat label="Saldo livre" value={fmtBRL(t.availableCents)} tone={t.availableCents < 0 ? 'danger' : undefined} sub="Limite, menos gasto e comprometido" /></dl>
    <Card title="Autorizado para executar" hint="Itens aprovados com saldo. Lance a despesa pelo item para baixar o valor certo.">{!d.authorized.length ? <EmptyState title="Nada autorizado com saldo neste trimestre" description="Quando a Gestão aprovar um item do seu centro, ele aparece aqui." /> : <ul className="divide-y divide-line">{d.authorized.map((a) => <li key={a.id} className="grid items-center gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_170px_150px]"><div className="min-w-0"><p className="font-semibold text-ink">{a.what}</p><p className="text-sm text-muted">{[monthName(a.month), a.accountName, a.code].filter(Boolean).join(' · ')}</p></div><div className="sm:text-right"><p className="font-semibold tabular-nums text-ink">{fmtBRL(a.availableCents)}</p><p className="text-xs text-muted">de {fmtBRL(a.ceilingCents)}</p></div><Button className="w-full" onClick={() => setOpen(a)}>Lançar despesa</Button></li>)}</ul>}</Card>
    <Card title="Limites por conta">{!d.accounts.length ? <EmptyState title="Sem limites neste trimestre" /> : <div className="scroll-thin overflow-x-auto"><table className="w-full min-w-[680px] text-sm"><thead><tr className="border-b border-line bg-surface-2 text-left text-xs text-muted"><th className={TH}>Conta</th>{['Limite', 'Gasto', 'Comprometido', 'Saldo livre'].map((h) => <th key={h} className={`${TH} text-right`}>{h}</th>)}</tr></thead><tbody>{d.accounts.map((a) => <tr key={a.costCenterId + a.accountId} className="border-b border-line last:border-0"><td className={TD}><span className="text-ink">{a.accountName}</span> <span className="text-muted">{a.accountCode}</span></td><td className={NUM}>{fmtBRL(a.limitCents)}</td><td className={NUM}>{fmtBRL(a.realizedCents)}</td><td className={NUM}>{fmtBRL(a.committedCents)}</td><td className={`${NUM} font-semibold ${a.availableCents < 0 ? 'text-danger-text' : 'text-ink'}`}>{fmtBRL(a.availableCents)}</td></tr>)}</tbody></table></div>}</Card>
    <Card title="Despesas lançadas" action={<Button variant="primary" icon={<Plus className="h-4 w-4" />} disabled={!d.costCenters.length} onClick={() => setOpen('livre')}>Nova despesa</Button>}>{!d.expenses.total ? <EmptyState title="Nenhuma despesa no trimestre" /> : <><ul className="divide-y divide-line">{d.expenses.items.map((e) => <li key={e.id} className="grid items-center gap-x-4 gap-y-1 px-4 py-3 lg:grid-cols-[100px_minmax(0,1fr)_130px_270px]"><span className="text-sm tabular-nums text-muted">{fmtDate(e.occurredOn)}</span><div className="min-w-0"><p className="text-ink">{e.description} {e.status === 'cancelado' && <Chip tone="red">Cancelada</Chip>}</p><p className="text-sm text-muted">{[e.accountName, e.createdBy, e.cancelReason].filter(Boolean).join(' · ')}</p></div><span className={`font-semibold tabular-nums lg:text-right ${e.status === 'cancelado' ? 'text-muted line-through' : 'text-ink'}`}>{fmtBRL(e.amountCents)}</span><div className="flex flex-wrap items-center gap-2 sm:justify-end">{e.status === 'valido' && (['pendente', 'recusada'].includes(e.docState) ? <AttachButton entity="gasto" id={e.id} label={e.docState === 'recusada' ? 'Recusado: trocar' : 'Anexar nota'} /> : <EvidenceChip state={e.docState} />)}<Button size="sm" variant="ghost" aria-label={`Dossiê de ${e.description}`} onClick={() => setDossier(e.id)}>Dossiê</Button></div></li>)}</ul>{d.expenses.total > d.expenses.pageSize && <Pagination page={page} pageSize={d.expenses.pageSize} total={d.expenses.total} onPage={setPage} noun="despesas" />}</>}</Card>
    {dossier && <DossierDrawer entity="gasto" id={dossier} onClose={() => setDossier(null)} />}
    {open && <ExpenseModal st={st} center={open === 'livre' ? d.costCenters[0]!.id : open.costCenterId} item={open === 'livre' ? null : open} onClose={() => setOpen(null)} />}
  </div>;
}

function ExpenseModal({ st, center, item, onClose }: { st: Structure; center: string; item: Authorized | null; onClose: () => void }) {
  const qc = useQueryClient(), toast = useToast(), [file, setFile] = useState<File | null>(null), key = useSendKey();
  const [v, setV] = useState({ accountId: item?.accountId ?? '', description: item?.what ?? '', amount: '', occurredOn: day(), paymentMethod: '', supplierId: '', financeCheck: false, invoice: '' }), set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const save = useMutation({
    mutationFn: async () => api<{ repeatedIn: { description: string } | null; possibleDuplicate: { description: string; occurredOn: string } | null }>('/budget/expenses', { method: 'POST', body: { idempotencyKey: key, invoiceNumber: v.invoice.trim() || null, costCenterId: center, accountId: v.accountId, lineId: item?.id ?? null, occurredOn: v.occurredOn, description: v.description.trim(), amountCents: cents(v.amount), paymentMethod: v.paymentMethod || null, supplierId: v.supplierId || null, financeCheck: v.financeCheck, doc: file ? { name: file.name, data: await fileToBase64(file) } : null } }),
    onSuccess: (r) => { for (const k of ['movements', 'events']) void qc.invalidateQueries({ queryKey: ['budget', k] }); toast(r.repeatedIn ? { tone: 'error', message: `Despesa lançada, mas o mesmo arquivo já está em “${r.repeatedIn.description}”. Confira se não é a mesma nota.` } : r.possibleDuplicate ? { tone: 'error', message: `Despesa lançada, mas já existe outra igual no mês: “${r.possibleDuplicate.description}” (${r.possibleDuplicate.occurredOn.split('-').reverse().join('/')}). Confira se não foi lançada duas vezes.` } : { tone: 'success', message: 'Despesa lançada' }); onClose(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const ready = v.accountId && v.description.trim().length >= 3 && cents(v.amount) > 0 && v.occurredOn && v.financeCheck;
  return <Modal open onClose={onClose} size="lg" title={item ? `Lançar despesa: ${item.what}` : 'Nova despesa'} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!ready} loading={save.isPending} onClick={() => save.mutate()}>Lançar despesa</Button></>}><div className="grid gap-4 sm:grid-cols-2">
    {item ? <p className="text-sm text-muted sm:col-span-2">{item.accountName}. Saldo do item: <b className="text-ink">{fmtBRL(item.availableCents)}</b></p> : <FormField className="sm:col-span-2" label="Conta" htmlFor="mv-conta" required><AccountSelect id="mv-conta" value={v.accountId} onChange={(accountId) => set({ accountId })} accounts={st.accounts} required /></FormField>}
    <FormField className="sm:col-span-2" label="Descrição" htmlFor="mv-desc" required><Input id="mv-desc" maxLength={300} value={v.description} onChange={(e) => set({ description: e.target.value })} /></FormField>
    <FormField label="Valor (R$)" htmlFor="mv-valor" required><Input id="mv-valor" inputMode="decimal" placeholder="0,00" value={v.amount} onChange={(e) => set({ amount: e.target.value })} /></FormField>
    <FormField label="Data" htmlFor="mv-data" required><Input id="mv-data" type="date" value={v.occurredOn} onChange={(e) => set({ occurredOn: e.target.value })} /></FormField>
    <FormField label="Forma de pagamento" htmlFor="mv-forma"><Select id="mv-forma" value={v.paymentMethod} onChange={(e) => set({ paymentMethod: e.target.value })}><option value="">Não informada</option>{PAYMENT_METHODS.map((p) => <option key={p} value={p}>{PAYMENT_METHOD_LABELS[p]}</option>)}</Select></FormField>
    <FormField label="Fornecedor" htmlFor="mv-forn"><Select id="mv-forn" value={v.supplierId} onChange={(e) => set({ supplierId: e.target.value })}><option value="">Não informado</option>{st.suppliers.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></FormField>
    <FormField label="Número da nota" htmlFor="mv-nf" hint="A mesma nota do mesmo fornecedor não entra duas vezes."><Input id="mv-nf" maxLength={60} value={v.invoice} onChange={(e) => set({ invoice: e.target.value })} /></FormField>
    <FormField label="Comprovante" htmlFor="mv-doc" hint="PDF ou imagem, até 5 MB."><input id="mv-doc" type="file" accept=".pdf,.png,.jpg,.jpeg" className="block w-full text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></FormField>
    <label className="flex items-start gap-3 text-sm text-ink sm:col-span-2"><input type="checkbox" className="mt-0.5 h-5 w-5 accent-primary" checked={v.financeCheck} onChange={(e) => set({ financeCheck: e.target.checked })} />Conferi com o Financeiro o recurso e a data de pagamento</label>
  </div></Modal>;
}

function Requests() {
  const q = useQuery({ queryKey: ['budget', 'purchases', 'mine'], queryFn: () => api<{ items: Purchase[] }>('/budget/purchases?mine=1') });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return <Card title="Minhas solicitações" hint="Pedidos de compra que você abriu. Para abrir outro, use Compras e fornecedores.">{!q.data ? <LoadingRows /> : !q.data.items.length ? <EmptyState title="Você ainda não pediu nenhuma compra" /> : <ul className="divide-y divide-line">{q.data.items.map((p) => <li key={p.id} className="grid items-center gap-x-4 gap-y-1.5 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_150px_190px]"><div className="min-w-0"><p className="font-semibold text-ink">{p.title}</p><p className="text-sm text-muted">{fmtDate(p.createdAt)}{p.pending.length ? ` · Falta: ${p.pending.join(', ')}` : ''}</p></div><span className="font-semibold tabular-nums text-ink sm:text-right">{fmtBRL(p.estimatedCents)}</span><span className="sm:text-right"><Chip>{PURCHASE_STATUS_LABELS[p.status]}</Chip></span></li>)}</ul>}</Card>;
}

function Trail() {
  const q = useQuery({ queryKey: ['budget', 'events', 'centro'], queryFn: () => api<{ items: { id: string; summary: string; createdAt: string; actor: string | null }[] }>('/budget/events?limit=200') });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return <Card title="Auditoria" hint="Despesas, compras e recursos do seu centro. Os 200 registros mais recentes.">{!q.data ? <LoadingRows /> : !q.data.items.length ? <EmptyState title="Nada registrado ainda" /> : <ol className="divide-y divide-line">{q.data.items.map((e) => <li key={e.id} className="grid gap-x-4 gap-y-1 px-4 py-3 text-sm sm:grid-cols-[190px_minmax(0,1fr)]"><span className="text-muted"><span className="block tabular-nums">{fmtDateTime(e.createdAt)}</span>{e.actor ?? 'Sistema'}</span><span className="text-ink">{e.summary}</span></li>)}</ol>}</Card>;
}
