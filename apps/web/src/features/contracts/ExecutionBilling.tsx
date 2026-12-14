/**
 * Execução do contrato — o dia a dia da medição, feito para a diretoria ler sem planilha:
 * - Entregas para faturamento: chamados do GLPI da conta marcados "Para faturamento" (a planilha de demandas), mês a mês,
 *   com a conferência de cada uma contra o valor da proposta (tem de bater no centavo).
 * - Saldo dos itens e conversões: saldo de cada item empenhado e o "Converter" (De/Para) pelo mesmo valor em R$.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowRight, Check, CheckCircle2, ExternalLink, Repeat2, TriangleAlert, X } from 'lucide-react';
import { checkConversion, conversionPlan, q4, type BillingCheck, type ConversionStatus } from '@isp/domain';
import { api } from '../../lib/api';
import { fmtBRL, fmtDate, fmtDateTime } from '../../lib/format';
import { Button, Chip, EmptyState, FormField, Input, LoadingRows, Select, Textarea } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { money, parseNum, price, qty } from './commitmentShared';
import { errMsg, type ContractDetail } from './shared';

// ------------------------------------------------------------------ tipos da API
type Delivery = {
  id: string; glpiId: number; title: string; url: string | null; billable: boolean; openedByName: string; createdAt: string;
  status: number | null; statusName: string; done: boolean; deliveredMonth: string | null;
  opportunity: { id: string; code: number | null; title: string | null; proposalNumber: string | null; stage: string | null } | null;
  proposalCents: number | null; contractV4: number | null; check: BillingCheck | null;
  measurement: { id: string; competence: string; status: string; invoiceNumber: string | null; invoiceDate: string | null } | null;
};
type Deliveries = { items: Delivery[]; candidates: Delivery[]; canMark: boolean };
type Ne = { commitmentId: string; commitmentItemId: string; number: string; fiscalYear: number; balance4: number; balanceV4: number };
type ItemLine = {
  id: string; itemNumber: string; description: string; unit: string; classification: string; price4: number;
  contracted4: number; committed4: number; executed4: number; reserved4: number; available4: number;
  neBalance4: number; neBalanceV4: number; uncovered4: number; hasCommitments: boolean; nes: Ne[];
  convertedIn4: number; convertedInV4: number; convertedOut4: number; convertedOutV4: number;
};
type Conversion = {
  id: string; number: number; code: string; status: ConversionStatus; statusLabel: string;
  from: { id: string; itemNumber: string; description: string; unit: string }; to: { id: string; itemNumber: string; description: string; unit: string };
  fromQty4: number; toQty4: number; value4: number; fromPrice4: number; toPrice4: number; commitmentNumber: string | null;
  reason: string; requestedBy: string; requestedById: string; requestedAt: string; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null;
};
type Items = { right: 'aplicar' | 'pedir' | null; isBoard: boolean; me: string; lines: ItemLine[]; conversions: Conversion[] };

const LIVE = 30_000;
const monthName = (m: string) => { const t = new Date(`${m}-15T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); return t.charAt(0).toUpperCase() + t.slice(1); };
const currentMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
/** saldo que de fato dá para usar: no contrato e, havendo NE, também na NE */
const usable4 = (l: ItemLine) => (l.hasCommitments ? Math.max(0, Math.min(l.available4, l.neBalance4)) : Math.max(0, l.available4));
const usableV4 = (l: ItemLine) => (l.hasCommitments ? Math.min(l.neBalanceV4, Math.round((Math.max(0, l.available4) * l.price4) / 10_000)) : Math.round((Math.max(0, l.available4) * l.price4) / 10_000));
const short = (l: ItemLine) => usable4(l) <= 0 || l.uncovered4 > 0;

export const deliveriesQuery = (id: string) => ({ queryKey: ['contract-deliveries', id] as const, queryFn: () => api<Deliveries>(`/contracts/${id}/execution/deliveries`), refetchInterval: LIVE });
export const itemsQuery = (id: string) => ({ queryKey: ['contract-exec-items', id] as const, queryFn: () => api<Items>(`/contracts/${id}/execution/items`), refetchInterval: LIVE });

// ================================================================== Entregas para faturamento
function CheckBadge({ d }: { d: Delivery }) {
  if (!d.opportunity) return <span className="text-xs text-muted">Sem proposta</span>;
  const c = d.check!;
  if (c.state === 'confere') return <Chip tone="green"><Check className="h-3.5 w-3.5" aria-hidden />Confere</Chip>;
  if (c.state === 'sem_proposta') return <Chip tone="neutral">Proposta sem valor</Chip>;
  if (c.state === 'sem_itens') return <Chip tone="yellow" title="A demanda ainda não tem itens do contrato reservados ou medidos">Sem itens do contrato</Chip>;
  return <Chip tone="red" title={c.state === 'abaixo' ? 'O contrato cobraria menos que a proposta' : 'O contrato cobraria mais que a proposta'}>{c.state === 'abaixo' ? 'Falta' : 'Passa'} {fmtBRL(Math.abs(c.diffCents))}</Chip>;
}

function Billed({ d }: { d: Delivery }) {
  const m = d.measurement;
  if (!m) return <span className="text-xs text-muted">Não medido</span>;
  if (m.status === 'faturada') return <span className="text-xs"><b className="text-success">Faturado</b>{m.invoiceNumber ? ` · NF ${m.invoiceNumber}` : ''}{m.invoiceDate ? ` · ${fmtDate(m.invoiceDate)}` : ''}</span>;
  return <span className="text-xs text-text">Medido em {monthName(m.competence).toLowerCase()} · {m.status === 'elaboracao' ? 'em elaboração' : m.status}</span>;
}

export function DeliveriesSection({ c }: { c: ContractDetail }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery(deliveriesQuery(c.id));
  const [month, setMonth] = useState<string>('todos');
  const [showCand, setShowCand] = useState(false);
  const mark = useMutation({
    mutationFn: ({ id, billable }: { id: string; billable: boolean }) => api(`/glpi-tickets/${id}/billable`, { method: 'PATCH', body: { billable } }),
    onSuccess: (_r, v) => { qc.invalidateQueries({ queryKey: ['contract-deliveries', c.id] }); toast({ tone: 'success', message: v.billable ? 'Chamado marcado para faturamento' : 'Chamado tirado do faturamento' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  if (q.isLoading || !q.data) return <LoadingRows rows={5} />;
  const all = q.data.items;
  const months = [...new Set(all.map((x) => x.deliveredMonth).filter((x): x is string => !!x))].sort().reverse();
  const list = all.filter((x) => (month === 'todos' ? true : month === 'andamento' ? !x.done : x.deliveredMonth === month));
  const cm = currentMonth();
  const doneMonth = all.filter((x) => x.deliveredMonth === cm);
  const sum = (xs: Delivery[]) => xs.reduce((a, x) => a + (x.proposalCents ?? 0), 0);
  const open = all.filter((x) => !x.done);
  const billed = all.filter((x) => x.measurement?.status === 'faturada');
  const toFix = all.filter((x) => x.check && (x.check.state === 'abaixo' || x.check.state === 'acima'));
  return (
    <div className="space-y-4">
      <p className="text-sm text-text">Chamados do GLPI desta conta marcados <b>Para faturamento</b>. Cada entrega tem de fechar <b>no valor da proposta</b>: nem a mais, nem a menos.</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Resumo das entregas">
        {([
          [`Entregues em ${monthName(cm).toLowerCase()}`, String(doneMonth.length), fmtBRL(sum(doneMonth)), 'text-ink'],
          ['Em andamento', String(open.length), fmtBRL(sum(open)), 'text-ink'],
          ['Já faturado', String(billed.length), fmtBRL(sum(billed)), 'text-success'],
          ['Valor a conferir', String(toFix.length), toFix.length ? 'diferença com a proposta' : 'tudo confere', toFix.length ? 'text-danger' : 'text-success'],
        ] as const).map(([l, n, v, tone]) => (
          <div key={l} className="border border-line p-3"><p className="text-xs text-muted">{l}</p><p className={clsx('num text-xl font-extrabold', tone)}>{n}</p><p className="num text-xs text-text">{v}</p></div>
        ))}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FormField label="Mês da entrega" htmlFor="ent-mes" className="w-full max-w-xs">
          <Select id="ent-mes" value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value="todos">Todas as demandas ({all.length})</option>
            <option value="andamento">Em andamento ({open.length})</option>
            {months.map((m) => <option key={m} value={m}>{monthName(m)} ({all.filter((x) => x.deliveredMonth === m).length})</option>)}
          </Select>
        </FormField>
        {list.length > 0 && <p className="num text-sm text-text">{list.length} demanda(s) · <b className="text-ink">{fmtBRL(sum(list))}</b> em propostas</p>}
      </div>
      {!all.length ? (
        <EmptyState title="Nenhuma demanda para faturamento" description='Ao abrir chamado no GLPI pela conta ou pela oportunidade, marque "Para faturamento". Chamados já abertos podem ser marcados logo abaixo.' />
      ) : !list.length ? <p className="text-sm text-muted">Nenhuma demanda neste filtro.</p> : (
        <div className="relative overflow-x-auto border border-line">
          <table className="w-full min-w-[980px] text-sm" aria-label="Entregas para faturamento">
            <thead className="bg-surface-2 text-left text-xs text-muted">
              <tr><th className="px-3 py-2">Descrição</th><th className="px-3 py-2">Proposta</th><th className="px-3 py-2">Cartão</th><th className="px-3 py-2">Chamado</th><th className="px-3 py-2">Situação</th><th className="px-3 py-2 text-right">Valor</th><th className="px-3 py-2">Confere com a proposta?</th><th className="px-3 py-2">Faturado</th></tr>
            </thead>
            <tbody>
              {list.map((d) => (
                <tr key={d.id} className="border-t border-line align-top">
                  <td className="max-w-[320px] px-3 py-2"><p className="break-words font-semibold text-ink">{d.title}</p><p className="text-xs text-muted">Aberto por {d.openedByName} · {fmtDate(d.createdAt)}</p></td>
                  <td className="whitespace-nowrap px-3 py-2">{d.opportunity?.proposalNumber ? <Link className="link" to={`/opportunities/${d.opportunity.id}?aba=proposta`}>PC {d.opportunity.proposalNumber}</Link> : <span className="text-muted">—</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2">{d.opportunity ? <Link className="link" to={`/opportunities/${d.opportunity.id}`} title={d.opportunity.title ?? undefined}>OP-{d.opportunity.code}</Link> : <span className="text-muted">—</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2">{d.url ? <a className="link inline-flex items-center gap-1" href={d.url} target="_blank" rel="noreferrer">GLPI {d.glpiId}<ExternalLink className="h-3 w-3" aria-hidden /></a> : `GLPI ${d.glpiId}`}</td>
                  <td className="px-3 py-2"><Chip tone={d.done ? 'green' : 'blue'}>{d.done ? 'Concluída' : 'Em andamento'}</Chip>{d.deliveredMonth && <p className="mt-0.5 text-xs text-muted">Entregue em {monthName(d.deliveredMonth).toLowerCase()}</p>}{!d.done && <p className="mt-0.5 text-xs text-muted">{d.statusName}</p>}</td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right font-semibold text-ink">{d.proposalCents != null ? fmtBRL(d.proposalCents) : '—'}</td>
                  <td className="px-3 py-2"><CheckBadge d={d} />{d.check && d.contractV4 != null && d.check.state !== 'confere' && d.check.state !== 'sem_itens' && <p className="num mt-0.5 text-xs text-muted">Itens do contrato: {money(d.contractV4)}</p>}{d.check?.state === 'sem_itens' && <p className="mt-0.5 text-xs text-muted">Reserve os itens no cartão; sem saldo, use Converter.</p>}</td>
                  <td className="px-3 py-2"><div className="flex items-start justify-between gap-2"><Billed d={d} />{q.data.canMark && !d.measurement && <button type="button" className="shrink-0 rounded-sm p-1 text-faint hover:bg-surface-2 hover:text-danger" title="Tirar do faturamento" aria-label={`Tirar ${d.title} do faturamento`} onClick={() => mark.mutate({ id: d.id, billable: false })}><X className="h-3.5 w-3.5" aria-hidden /></button>}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.data.canMark && q.data.candidates.length > 0 && (
        <div className="border-t border-line pt-3">
          <button type="button" className="text-sm font-semibold text-primary" aria-expanded={showCand} onClick={() => setShowCand(!showCand)}>{showCand ? '▾' : '▸'} Chamados da conta sem a marcação ({q.data.candidates.length})</button>
          {showCand && (
            <ul className="mt-2 divide-y divide-line border border-line">
              {q.data.candidates.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0"><b className="break-words text-ink">{d.title}</b> <span className="text-xs text-muted">· GLPI {d.glpiId} · {d.statusName}{d.opportunity ? ` · OP-${d.opportunity.code}` : ''}</span></span>
                  <Button size="sm" variant="outline" loading={mark.isPending && mark.variables?.id === d.id} onClick={() => mark.mutate({ id: d.id, billable: true })}>Marcar para faturamento</Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// ================================================================== Saldo dos itens e conversões
function Bar({ used, total }: { used: number; total: number }) {
  const pct = total > 0 ? Math.max(0, Math.min(100, (used / total) * 100)) : 0;
  return <span className="mt-1 block h-1.5 w-full rounded-r bg-surface-2" aria-hidden><span className={clsx('block h-1.5 rounded-r', pct >= 100 ? 'bg-danger' : pct >= 85 ? 'bg-warning' : 'bg-[#2F5986]')} style={{ width: `${pct}%` }} /></span>;
}

const STATUS_TONE: Record<ConversionStatus, 'yellow' | 'green' | 'red' | 'neutral'> = { pendente: 'yellow', aplicada: 'green', recusada: 'red', cancelada: 'neutral' };

export function ItemsBalanceSection({ c }: { c: ContractDetail }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery(itemsQuery(c.id));
  const [convert, setConvert] = useState<{ toLineId: string | null } | null>(null);
  const [refuse, setRefuse] = useState<Conversion | null>(null);
  const [note, setNote] = useState('');
  const refresh = () => { for (const k of ['contract-exec-items', 'contract-deliveries', 'commitment-control', 'contract-consumption', 'contract']) qc.invalidateQueries({ queryKey: [k] }); };
  const decide = useMutation({
    mutationFn: ({ id, approve, note: n }: { id: string; approve: boolean; note?: string }) => api(`/contracts/${c.id}/conversions/${id}/decision`, { method: 'POST', body: { approve, note: n } }),
    onSuccess: (_r, v) => { refresh(); setRefuse(null); setNote(''); toast({ tone: 'success', message: v.approve ? 'Conversão aprovada e aplicada no Controle de Empenhos' : 'Conversão recusada' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api(`/contracts/${c.id}/conversions/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Pedido cancelado' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  if (q.isLoading || !q.data) return <LoadingRows rows={6} />;
  const d = q.data;
  const lines = d.lines.filter((l) => l.classification !== 'recorrente');
  if (!lines.length) return <EmptyState title="Nenhum item no Controle de Empenhos" description="Cadastre os itens do contrato e as notas de empenho no Controle de Empenhos para ver o saldo de cada item aqui." />;
  const pending = d.conversions.filter((x) => x.status === 'pendente');
  const shortCount = lines.filter(short).length;
  const totalContractedV4 = lines.reduce((a, l) => a + Math.round((l.contracted4 * l.price4) / 10_000), 0);
  const totalFreeV4 = lines.reduce((a, l) => a + usableV4(l), 0);
  return (
    <div className="space-y-5">
      <ol className="grid gap-2 sm:grid-cols-3" aria-label="Como funciona">
        {[
          ['1', 'Veja o saldo', 'Cada item mostra quanto ainda dá para usar (no contrato e na nota de empenho).'],
          ['2', 'Faltou? Converter', 'No item sem saldo, clique em Converter e escolha de qual item o saldo vai sair.'],
          ['3', 'O valor não muda', 'Sai de um item exatamente o valor que entra no outro. A proposta continua a mesma.'],
        ].map(([n, t, x]) => (
          <li key={n} className="flex gap-3 border border-line bg-surface-2/60 p-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-circle bg-primary text-sm font-bold text-white">{n}</span><span><b className="block text-ink">{t}</b><span className="text-sm text-text">{x}</span></span></li>
        ))}
      </ol>

      {d.right === 'pedir' && <p className="text-sm text-[#9A4B07]">Você pode pedir conversões: elas valem depois da aprovação da diretoria.</p>}

      {pending.length > 0 && (
        <section aria-label="Conversões aguardando aprovação" className="border border-warning/40 bg-warning-soft/50 p-3">
          <h3 className="mb-2 font-bold text-ink">{d.isBoard ? `Aguardando sua aprovação (${pending.length})` : `Aguardando a diretoria (${pending.length})`}</h3>
          <ul className="space-y-2">
            {pending.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 border border-line bg-surface p-3">
                <div className="min-w-0 text-sm">
                  <p className="font-semibold text-ink">{x.code} · {money(x.value4)}</p>
                  <p className="flex flex-wrap items-center gap-1 text-text">Item {x.from.itemNumber} <span className="text-muted">(−{qty(x.fromQty4)} {x.from.unit})</span><ArrowRight className="h-3.5 w-3.5" aria-label="para" />Item {x.to.itemNumber} <span className="text-muted">(+{qty(x.toQty4)} {x.to.unit})</span></p>
                  <p className="text-xs text-muted">{x.requestedBy} · {fmtDateTime(x.requestedAt)} · “{x.reason}”</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {d.isBoard && <Button size="sm" variant="primary" icon={<Check className="h-4 w-4" />} loading={decide.isPending && decide.variables?.id === x.id && decide.variables.approve} onClick={() => decide.mutate({ id: x.id, approve: true })}>Aprovar e aplicar</Button>}
                  {d.isBoard && <Button size="sm" variant="secondary" icon={<X className="h-4 w-4" />} onClick={() => { setRefuse(x); setNote(''); }}>Recusar</Button>}
                  {!d.isBoard && x.requestedById === d.me && <Button size="sm" variant="ghost" loading={cancel.isPending} onClick={() => cancel.mutate(x.id)}>Cancelar pedido</Button>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-md font-bold text-ink">Saldo de cada item</h3>
          <p className="text-sm text-text">{shortCount ? <><b className="text-danger">{shortCount} item(ns) sem saldo</b> · </> : 'Todos os itens com saldo · '}<span className="num">saldo livre {money(totalFreeV4)} de {money(totalContractedV4)} contratados</span></p>
        </div>
        {d.right && <Button variant="outline" icon={<Repeat2 className="h-4 w-4" />} onClick={() => setConvert({ toLineId: null })}>Nova conversão</Button>}
      </div>
      <div className="relative overflow-x-auto border border-line">
        <table className="w-full min-w-[900px] text-sm" aria-label="Saldo dos itens">
          <thead className="bg-surface-2 text-left text-xs text-muted">
            <tr><th className="px-3 py-2">Item</th><th className="px-3 py-2">Descrição</th><th className="px-3 py-2 text-right">Preço unitário</th><th className="px-3 py-2 text-right">Contratado</th><th className="px-3 py-2 text-right">Usado</th><th className="px-3 py-2 text-right">Saldo para usar</th><th className="px-3 py-2 text-right">Convertido</th><th className="px-3 py-2"><span className="sr-only">Ação</span></th></tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const free4 = usable4(l), isShort = short(l);
              const used4 = l.executed4 + l.reserved4;
              return (
                <tr key={l.id} className={clsx('border-t border-line align-top', isShort && 'bg-danger-soft/40')}>
                  <td className="num whitespace-nowrap px-3 py-2 font-semibold text-ink">{l.itemNumber}</td>
                  <td className="max-w-[300px] px-3 py-2"><p className="break-words text-ink">{l.description}</p>{l.hasCommitments && <p className="text-xs text-muted">NE {l.nes.map((n) => n.number).join(', ')}</p>}</td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right">{price(l.price4)}<span className="block text-xs text-muted">por {l.unit.toLowerCase()}</span></td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right">{qty(l.contracted4)} <span className="text-xs text-muted">{l.unit}</span></td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right">{qty(used4)}<Bar used={used4} total={l.contracted4} /></td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right">
                    {isShort ? <span className="inline-flex items-center gap-1 font-bold text-danger"><TriangleAlert className="h-3.5 w-3.5" aria-hidden />{free4 > 0 ? qty(free4) : 'Sem saldo'}</span> : <b className="text-ink">{qty(free4)}</b>}
                    <span className="block text-xs text-muted">{money(usableV4(l))}</span>
                    {l.uncovered4 > 0 && <span className="block text-xs text-danger">{qty(l.uncovered4)} medido sem empenho</span>}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right text-xs">
                    {l.convertedIn4 > 0 && <span className="block text-success">+{qty(l.convertedIn4)} ({money(l.convertedInV4)})</span>}
                    {l.convertedOut4 > 0 && <span className="block text-[#9A4B07]">−{qty(l.convertedOut4)} ({money(l.convertedOutV4)})</span>}
                    {!l.convertedIn4 && !l.convertedOut4 && <span className="text-muted">—</span>}
                  </td>
                  <td className="px-3 py-2 text-right">{d.right && <Button size="sm" variant={isShort ? 'primary' : 'ghost'} icon={<Repeat2 className="h-4 w-4" />} onClick={() => setConvert({ toLineId: l.id })} aria-label={`Converter saldo para o item ${l.itemNumber}`}>Converter</Button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <section aria-label="Histórico de conversões">
        <h3 className="mb-2 text-md font-bold text-ink">Conversões (De/Para)</h3>
        {!d.conversions.length ? <p className="text-sm text-muted">Nenhuma conversão ainda.</p> : (
          <ul className="divide-y divide-line border border-line">
            {d.conversions.map((x) => (
              <li key={x.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5 font-semibold text-ink">{x.code}<span className="font-normal text-text">Item {x.from.itemNumber} −{qty(x.fromQty4)} {x.from.unit}</span><ArrowRight className="h-3.5 w-3.5" aria-label="para" /><span className="font-normal text-text">Item {x.to.itemNumber} +{qty(x.toQty4)} {x.to.unit}</span><span className="num">{money(x.value4)}</span></p>
                  <p className="text-xs text-muted">{x.requestedBy} pediu em {fmtDateTime(x.requestedAt)}{x.decidedBy && x.status !== 'pendente' ? ` · ${x.status === 'cancelada' ? 'cancelada' : x.status === 'recusada' ? 'recusada' : 'aplicada'} por ${x.decidedBy}` : ''}{x.commitmentNumber ? ` · NE ${x.commitmentNumber}` : ''} · “{x.reason}”{x.decisionNote ? ` · Diretoria: “${x.decisionNote}”` : ''}</p>
                </div>
                <Chip tone={STATUS_TONE[x.status]}>{x.statusLabel}</Chip>
              </li>
            ))}
          </ul>
        )}
      </section>

      {convert && d.right && <ConvertModal c={c} lines={lines} right={d.right} initialTo={convert.toLineId} onClose={() => setConvert(null)} onDone={refresh} />}
      <Modal open={!!refuse} onClose={() => setRefuse(null)} title={`Recusar ${refuse?.code ?? ''}`} size="sm" footer={<><Button variant="ghost" onClick={() => setRefuse(null)}>Voltar</Button><Button variant="danger" loading={decide.isPending} disabled={note.trim().length < 3} onClick={() => refuse && decide.mutate({ id: refuse.id, approve: false, note: note.trim() })}>Recusar</Button></>}>
        <FormField label="Motivo (vai para quem pediu)" htmlFor="conv-refuse" required><Textarea id="conv-refuse" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></FormField>
      </Modal>
    </div>
  );
}

// ------------------------------------------------------------------ modal Converter (De/Para), com antes → depois ao vivo
function ConvertModal({ c, lines, right, initialTo, onClose, onDone }: { c: ContractDetail; lines: ItemLine[]; right: 'aplicar' | 'pedir'; initialTo: string | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [toId, setToId] = useState(initialTo ?? '');
  const [need, setNeed] = useState('1');
  const [fromId, setFromId] = useState('');
  const [neId, setNeId] = useState('');
  const [reason, setReason] = useState('');
  const to = lines.find((l) => l.id === toId);
  const from = lines.find((l) => l.id === fromId);
  const needN = parseNum(need);
  const plan = useMemo(() => (to && from && needN && needN > 0 ? conversionPlan({ toQty4: q4(needN), toPrice4: to.price4, fromPrice4: from.price4 }) : null), [to, from, needN]);
  const needV4 = to && needN && needN > 0 ? Math.round((q4(needN) * to.price4) / 10_000) : 0;
  const ne = from?.hasCommitments ? (from.nes.find((n) => n.commitmentId === neId) ?? from.nes[0]) : undefined;
  const room = from ? { available4: from.hasCommitments ? Math.min(from.available4, ne?.balance4 ?? 0) : from.available4, balanceV4: from.hasCommitments ? (ne?.balanceV4 ?? 0) : null } : null;
  const check = plan && from && room && to ? checkConversion(plan, { lineId: from.id, available4: room.available4, balanceV4: room.balanceV4, unit: from.unit }, to.id) : null;
  // origens: as que aguentam o valor primeiro
  const origins = lines.filter((l) => l.id !== toId && l.price4 > 0).map((l) => ({ l, fits: usableV4(l) >= needV4 && needV4 > 0 })).sort((a, b) => Number(b.fits) - Number(a.fits) || usableV4(b.l) - usableV4(a.l));
  const save = useMutation({
    mutationFn: () => api<{ code: string; status: string }>(`/contracts/${c.id}/conversions`, { method: 'POST', body: { fromLineId: fromId, toLineId: toId, toQty: needN, commitmentId: ne?.commitmentId ?? null, reason: reason.trim() } }),
    onSuccess: (r) => { onDone(); onClose(); toast({ tone: 'success', message: r.status === 'aplicada' ? `${r.code} aplicada: saldos atualizados` : `${r.code} enviada para a diretoria aprovar` }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const ready = !!plan && check?.ok === true && reason.trim().length >= 5;
  const After = ({ label, l, d4, dV4, tone }: { label: string; l: ItemLine; d4: number; dV4: number; tone: 'out' | 'in' }) => (
    <div className={clsx('border p-3', tone === 'out' ? 'border-[#F2C9A0] bg-warning-soft/40' : 'border-[#A8D5B5] bg-success-soft/40')}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="break-words font-semibold text-ink">Item {l.itemNumber} · {l.description}</p>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
        <dt className="text-muted">Saldo hoje</dt><dd className="num">{qty(usable4(l))} {l.unit} · {money(usableV4(l))}</dd>
        <dt className="text-muted">{tone === 'out' ? 'Sai' : 'Entra'}</dt><dd className={clsx('num font-semibold', tone === 'out' ? 'text-[#9A4B07]' : 'text-success')}>{tone === 'out' ? '−' : '+'}{qty(d4)} {l.unit} · {tone === 'out' ? '−' : '+'}{money(dV4)}</dd>
        <dt className="text-muted">Fica</dt><dd className="num font-bold text-ink">{qty(Math.max(0, usable4(l) + (tone === 'out' ? -d4 : d4)))} {l.unit} · {money(Math.max(0, usableV4(l) + (tone === 'out' ? -dV4 : dV4)))}</dd>
      </dl>
    </div>
  );
  return (
    <Modal open onClose={onClose} size="lg" title="Converter saldo entre itens" footer={<>
      <Button variant="ghost" onClick={onClose}>Cancelar</Button>
      <Button variant="primary" icon={<Repeat2 className="h-4 w-4" />} disabled={!ready} loading={save.isPending} onClick={() => save.mutate()}>{right === 'aplicar' ? 'Converter agora' : 'Enviar para aprovação da diretoria'}</Button>
    </>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <FormField label="1. Item que precisa de saldo (Para)" htmlFor="cv-to" required>
            <Select id="cv-to" value={toId} onChange={(e) => { setToId(e.target.value); if (e.target.value === fromId) setFromId(''); }}>
              <option value="">Escolha o item…</option>
              {lines.map((l) => <option key={l.id} value={l.id}>Item {l.itemNumber} · {l.description.slice(0, 70)} · saldo {qty(usable4(l))} {l.unit}</option>)}
            </Select>
          </FormField>
          <FormField label={`2. Quanto precisa${to ? ` (${to.unit.toLowerCase()})` : ''}?`} htmlFor="cv-qty" required hint={to && needV4 && needN ? `Valor: ${money(needV4)} (${needN.toLocaleString('pt-BR', { maximumFractionDigits: 4 })} × ${price(to.price4)})` : undefined}>
            <Input id="cv-qty" inputMode="decimal" value={need} onChange={(e) => setNeed(e.target.value)} />
          </FormField>
        </div>
        <FormField label="3. De qual item sai o saldo (De)" htmlFor="cv-from" required hint={to && needV4 ? `Aparecem primeiro os itens com saldo de pelo menos ${money(needV4)}.` : undefined}>
          <Select id="cv-from" value={fromId} onChange={(e) => { setFromId(e.target.value); setNeId(''); }} disabled={!to}>
            <option value="">Escolha o item que cede…</option>
            {origins.map(({ l, fits }) => <option key={l.id} value={l.id}>Item {l.itemNumber} · {l.description.slice(0, 60)} · saldo {money(usableV4(l))}{needV4 > 0 && !fits ? ' (não cobre)' : ''}</option>)}
          </Select>
        </FormField>
        {from && from.nes.length > 1 && (
          <FormField label="Nota de empenho da troca" htmlFor="cv-ne" hint="O saldo troca de item dentro da mesma NE.">
            <Select id="cv-ne" value={ne?.commitmentId ?? ''} onChange={(e) => setNeId(e.target.value)}>
              {from.nes.map((n) => <option key={n.commitmentId} value={n.commitmentId}>NE {n.number} · saldo {money(n.balanceV4)}</option>)}
            </Select>
          </FormField>
        )}

        {to && from && plan && (
          <section aria-label="Antes e depois" className="space-y-2">
            <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-center">
              <After label="De (cede)" l={from} d4={plan.fromQty4} dV4={plan.value4} tone="out" />
              <ArrowRight className="mx-auto h-6 w-6 rotate-90 text-muted md:rotate-0" aria-hidden />
              <After label="Para (recebe)" l={to} d4={plan.toQty4} dV4={plan.value4} tone="in" />
            </div>
            {check?.ok ? (
              <p className="flex items-start gap-2 border border-[#A8D5B5] bg-success-soft px-3 py-2 text-sm text-[#15803D]"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span>Sai <b className="num">{money(plan.value4)}</b> e entra <b className="num">{money(plan.value4)}</b>: o valor é o mesmo e o total do contrato não muda.{ne ? ` A troca acontece na NE ${ne.number}.` : ''}</span></p>
            ) : check && <p className="flex items-start gap-2 border border-[#F2B8B8] bg-danger-soft px-3 py-2 text-sm text-[#7A1C1C]"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{check.message}</p>}
          </section>
        )}

        <FormField label="4. Alinhamento com o cliente" htmlFor="cv-reason" required hint="Ex.: Cliente pediu o ponto do Procon por e-mail em 10/12; a fibra do item 10 sobra.">
          <Textarea id="cv-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </FormField>
        {right === 'pedir' && <p className="text-sm text-[#9A4B07]">A conversão vai para a diretoria aprovar. Os saldos só mudam depois da aprovação.</p>}
      </div>
    </Modal>
  );
}
