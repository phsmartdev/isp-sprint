/**
 * Compra até a despesa (fase 3): a regra de reservar o saldo, o painel da reserva dentro da compra, a despesa que nasce
 * da compra (só valor, data, nota e arquivo; o resto vem da compra) e o encerramento que devolve o que sobrou.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RESERVATION_STATUS_LABELS, type ReservationStatus } from '@isp/domain';
import { Button, Chip, FormField, Input, Textarea } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { api } from '../../lib/api';
import { fileToBase64 } from '../../lib/files';
import { fmtBRL, fmtDate } from '../../lib/format';
import { errMsg } from './shared';

export type Reservation = { id: string; status: ReservationStatus; month: string; reserved: number; realized: number; open: number; released: number; over: number; closeReason: string | null };
export type PurchaseExpense = { id: string; description: string; amountCents: number; occurredOn: string; invoiceNumber: string | null };
type Policy = { rules: Record<string, unknown> & { reserva?: boolean }; canEdit: boolean };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const cents = (s: string) => { const n = Number(s.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) : 0; };
const brlInput = (c: number) => (c / 100).toFixed(2).replace('.', ',');
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);
/** Chave do envio: o mesmo formulário enviado duas vezes (clique duplo, rede lenta) vira uma despesa só. */
export const useSendKey = () => useMemo(newKey, []);

/** Regra "Compra aprovada reserva o saldo": nasce desligada; a Diretoria liga. */
export function ReservePolicy() {
  const q = useQuery({ queryKey: ['budget', 'evidence-policy'], queryFn: () => api<Policy>('/budget/evidence-policy') }), qc = useQueryClient(), toast = useToast(), [ask, setAsk] = useState(false), on = !!q.data?.rules.reserva;
  const m = useMutation({ mutationFn: () => api('/budget/evidence-policy', { method: 'PUT', body: { ...q.data!.rules, reserva: !on } }), onSuccess: () => { setAsk(false); void qc.invalidateQueries({ queryKey: ['budget'] }); toast({ tone: 'success', message: on ? 'Compras deixam de reservar saldo' : 'Compra aprovada passa a reservar o saldo' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  if (!q.data) return null;
  return <section className="card mb-4 flex flex-wrap items-center justify-between gap-3 p-4" aria-label="Regra da reserva"><div className="min-w-0 max-w-3xl"><p className="flex flex-wrap items-center gap-2 font-semibold text-ink">Compra aprovada reserva o saldo <Chip tone={on ? 'green' : 'neutral'}>{on ? 'Ligada' : 'Desligada'}</Chip></p><p className="mt-0.5 text-sm text-muted">{on ? 'Ao aprovar, o valor escolhido sai do disponível da conta do centro. Cada despesa da compra consome a reserva; ao encerrar ou cancelar, o que sobrou volta.' : 'Hoje a compra aprovada não separa o saldo: ele só sai quando a despesa é lançada.'}</p></div>
    {q.data.canEdit && <Button onClick={() => setAsk(true)}>{on ? 'Desligar' : 'Ligar'}</Button>}
    {ask && <Modal open size="sm" onClose={() => setAsk(false)} title={on ? 'Desligar a reserva das compras' : 'Ligar a reserva das compras'} footer={<><Button onClick={() => setAsk(false)}>Cancelar</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>{on ? 'Desligar' : 'Ligar'}</Button></>}><p className="text-text">{on ? 'Compras novas deixam de reservar. As reservas que já existem continuam até a compra ser encerrada ou cancelada.' : 'Vale para as compras aprovadas a partir de agora, que passam a exigir a conta do orçamento. Sem saldo, a compra não é aprovada (acione o Budget Guardião). As já aprovadas seguem como estão.'}</p></Modal>}
  </section>;
}

/** Números da reserva, despesas já lançadas e as ações da compra aprovada. */
export function ReservationPanel({ purchaseId, status, reservation, expenses, suggested, onAsset }: { purchaseId: string; status: string; reservation: Reservation | null; expenses: PurchaseExpense[]; suggested: number; onAsset?: () => void }) {
  const [launch, setLaunch] = useState(false), [closing, setClosing] = useState(false);
  const can = ['aprovado', 'comprado', 'recebido'].includes(status) && (!reservation || reservation.status === 'ativa');
  if (!reservation && !expenses.length && !can) return null;
  const received = status === 'recebido' && expenses.length > 0;
  const r = reservation;
  return <section aria-label="Reserva e despesas da compra" className="space-y-3 border border-line p-3 sm:col-span-2">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold text-ink">Reserva e despesas</h3>{r && <Chip tone={r.status === 'ativa' ? 'blue' : 'neutral'}>{RESERVATION_STATUS_LABELS[r.status]}</Chip>}</div>
    {r ? <dl className="flex flex-wrap gap-3">{[['Reservado', r.reserved], ['Realizado', r.realized], [r.status === 'ativa' ? 'Ainda reservado' : 'Liberado', r.status === 'ativa' ? r.open : r.released]].map(([l, c]) => <div key={l} className="min-w-[130px] flex-1 border border-line bg-surface px-3 py-2"><dt className="text-xs text-muted">{l}</dt><dd className="num font-bold text-ink">{fmtBRL(c as number)}</dd></div>)}</dl>
      : <p className="text-sm text-muted">Esta compra não reservou saldo (a regra estava desligada quando foi aprovada). A despesa sai do disponível ao ser lançada.</p>}
    {r?.closeReason && <p className="text-sm text-muted">Encerrada: {r.closeReason}</p>}
    {expenses.length > 0 && <ul className="divide-y divide-line border border-line">{expenses.map((e) => <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"><span className="min-w-0 text-ink">{fmtDate(e.occurredOn)} · {e.description}{e.invoiceNumber ? <span className="text-muted"> · nota {e.invoiceNumber}</span> : null}</span><span className="num font-semibold text-ink">{fmtBRL(e.amountCents)}</span></li>)}</ul>}
    {received && onAsset && <div className="flex flex-wrap items-center justify-between gap-2 border border-line bg-surface-2 px-3 py-2"><p className="text-sm text-text">Compra recebida. Se for equipamento, cadastre já preenchido com centro, conta, valor e data.</p><Button size="sm" onClick={onAsset}>Cadastrar equipamento</Button></div>}
    {can && <div className="flex flex-wrap gap-2"><Button variant="primary" onClick={() => setLaunch(true)}>Lançar despesa desta compra</Button>{r?.status === 'ativa' && <Button onClick={() => setClosing(true)}>Encerrar e liberar o resto</Button>}</div>}
    {launch && <PurchaseExpenseModal purchaseId={purchaseId} open={r?.status === 'ativa' ? r.open : null} suggested={r?.status === 'ativa' ? r.open || suggested : suggested} onClose={() => setLaunch(false)} />}
    {closing && r && <CloseModal purchaseId={purchaseId} open={r.open} onClose={() => setClosing(false)} />}
  </section>;
}

function PurchaseExpenseModal({ purchaseId, open, suggested, onClose }: { purchaseId: string; open: number | null; suggested: number; onClose: () => void }) {
  const qc = useQueryClient(), toast = useToast(), key = useSendKey(), [file, setFile] = useState<File | null>(null);
  const [v, setV] = useState({ amount: suggested > 0 ? brlInput(suggested) : '', occurredOn: today(), invoice: '', last: false });
  const m = useMutation({
    mutationFn: async () => api<{ possibleDuplicate: { description: string } | null; repeatedIn: { description: string } | null; reservation: Reservation | null }>(`/budget/purchases/${purchaseId}/expense`, { method: 'POST', body: { amountCents: cents(v.amount), occurredOn: v.occurredOn, invoiceNumber: v.invoice.trim() || null, last: v.last, idempotencyKey: key, doc: file ? { name: file.name, data: await fileToBase64(file) } : null } }),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['budget'] }); const warn = r.repeatedIn ? `o mesmo arquivo já está em “${r.repeatedIn.description}”` : r.possibleDuplicate ? `há outra despesa igual no mês (“${r.possibleDuplicate.description}”)` : null; toast(warn ? { tone: 'error', message: `Despesa lançada, mas ${warn}. Confira se não é a mesma.` } : { tone: 'success', message: v.last ? 'Despesa lançada e compra encerrada' : 'Despesa lançada' }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const amount = cents(v.amount), over = open !== null && amount > open;
  return <Modal open onClose={onClose} title="Despesa desta compra" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={amount <= 0 || !v.occurredOn} loading={m.isPending} onClick={() => m.mutate()}>Lançar despesa</Button></>}><div className="grid gap-4 sm:grid-cols-2">
    <p className="text-sm text-muted sm:col-span-2">Centro, conta, fornecedor e descrição vêm da compra. Informe só o que é novo.</p>
    <FormField label="Valor (R$)" htmlFor="pe-v" required hint={open !== null ? `Ainda reservado: ${fmtBRL(open)}` : undefined}><Input id="pe-v" inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} /></FormField>
    <FormField label="Data" htmlFor="pe-d" required><Input id="pe-d" type="date" value={v.occurredOn} onChange={(e) => setV({ ...v, occurredOn: e.target.value })} /></FormField>
    <FormField label="Número da nota" htmlFor="pe-n" hint="A mesma nota do mesmo fornecedor não entra duas vezes."><Input id="pe-n" maxLength={60} value={v.invoice} onChange={(e) => setV({ ...v, invoice: e.target.value })} /></FormField>
    <FormField label="Nota, recibo ou fatura" htmlFor="pe-f" hint="PDF ou imagem, até 5 MB."><input id="pe-f" type="file" accept=".pdf,.png,.jpg,.jpeg" className="block w-full text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></FormField>
    {over && <p className="text-sm text-warning-text sm:col-span-2">Acima do reservado: a diferença sai do disponível da conta, se houver saldo.</p>}
    <label className="flex items-start gap-3 text-sm text-ink sm:col-span-2"><input type="checkbox" className="mt-0.5 h-5 w-5 accent-primary" checked={v.last} onChange={(e) => setV({ ...v, last: e.target.checked })} /><span>É a última entrega<span className="block text-muted">Encerra a compra e devolve ao disponível o que sobrar da reserva.</span></span></label>
  </div></Modal>;
}

function CloseModal({ purchaseId, open, onClose }: { purchaseId: string; open: number; onClose: () => void }) {
  const qc = useQueryClient(), toast = useToast(), [reason, setReason] = useState('');
  const m = useMutation({ mutationFn: () => api(`/budget/purchases/${purchaseId}/close`, { method: 'POST', body: { reason } }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['budget'] }); toast({ tone: 'success', message: `Compra encerrada: ${fmtBRL(open)} voltaram ao disponível` }); onClose(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return <Modal open size="sm" onClose={onClose} title="Encerrar a compra" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={reason.trim().length < 5} loading={m.isPending} onClick={() => m.mutate()}>Encerrar</Button></>}><div className="space-y-4"><p className="text-text">Nada mais será recebido desta compra. <b className="text-ink">{fmtBRL(open)}</b> ainda reservados voltam ao disponível.</p><FormField label="Motivo" htmlFor="pc-close" required><Textarea id="pc-close" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></FormField></div></Modal>;
}
