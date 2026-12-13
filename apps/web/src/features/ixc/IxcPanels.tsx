/** Abas Financeiro e Atendimentos/OS da conta: dados lidos do IXC na hora (somente leitura). */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { ChevronDown } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { fmtBRL, fmtDate, fmtDateTime } from '../../lib/format';
import { useAuth } from '../../auth/AuthProvider';
import { Chip, EmptyState, ErrorState, LoadingRows } from '../../components/ui/primitives';

type Client = { id: string; name: string; via: 'codigo' | 'documento' } | null;
type Invoice = { id: string; documento: string | null; vencimento: string | null; pagamento: string | null; status: string; statusLabel: string; valorCents: number; abertoCents: number; vencida: boolean; diasAtraso: number };
type Fin = { enabled: false } | { enabled: true; client: null } | { enabled: true; client: NonNullable<Client>; total: number; invoices: Invoice[]; summary: { abertoCents: number; abertas: number; vencidoCents: number; vencidas: number; maiorAtraso: number; recebidoCents: number } };
type Order = { id: string; protocolo: string | null; assunto: string | null; statusLabel: string; prioridade: string | null; abertura: string | null; agenda: string | null; fechamento: string | null; mensagem: string | null; aberta: boolean };
type Os = { enabled: false } | { enabled: true; client: null } | { enabled: true; client: NonNullable<Client>; total: number; orders: Order[]; open: number };

function NotLinked({ enabled }: { enabled: boolean }) {
  const { can } = useAuth();
  if (!enabled) return <EmptyState title="Integração com o IXC desligada" description="Faturas e ordens de serviço aparecem aqui quando a integração com o IXC for ligada." action={can('configuracoes', 'total') ? <Link className="link" to="/settings/integrations">Configurar a integração</Link> : undefined} />;
  return <EmptyState title="Cliente não encontrado no IXC" description="Nenhum cliente do IXC com o mesmo código ou CPF/CNPJ desta conta. Confira o CPF/CNPJ no cadastro." />;
}
const Origin = ({ c }: { c: NonNullable<Client> }) => <p className="mb-3 text-xs text-muted">Cliente {c.id} no IXC · {c.name} · encontrado pelo {c.via === 'codigo' ? 'código do IXC' : 'CPF/CNPJ'} · somente leitura</p>;

export function IxcFinance({ contactId }: { contactId: string }) {
  const q = useQuery({ queryKey: ['ixc', 'financeiro', contactId], queryFn: () => api<Fin>(`/contacts/${contactId}/ixc/financeiro`), staleTime: 60_000 });
  if (q.isLoading) return <LoadingRows rows={4} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  if (!d.enabled || !d.client) return <NotLinked enabled={d.enabled} />;
  const s = d.summary;
  return (
    <div>
      <Origin c={d.client} />
      <dl className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="border border-line p-3"><dt className="text-sm text-muted">Em aberto</dt><dd className="num text-xl font-extrabold text-ink">{fmtBRL(s.abertoCents)}</dd><dd className="text-xs text-muted">{s.abertas} fatura(s)</dd></div>
        <div className="border border-line p-3"><dt className="text-sm text-muted">Vencido</dt><dd className={`num text-xl font-extrabold ${s.vencidas ? 'text-danger' : 'text-ink'}`}>{fmtBRL(s.vencidoCents)}</dd><dd className="text-xs text-muted">{s.vencidas ? `${s.vencidas} fatura(s) · maior atraso ${s.maiorAtraso} dia(s)` : 'Nada vencido'}</dd></div>
        <div className="border border-line p-3"><dt className="text-sm text-muted">Recebido (faturas abaixo)</dt><dd className="num text-xl font-extrabold text-ink">{fmtBRL(s.recebidoCents)}</dd></div>
      </dl>
      {!d.invoices.length ? <EmptyState title="Nenhuma fatura no IXC" /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-surface-2 text-xs text-muted"><tr>{['Vencimento', 'Documento', 'Situação', 'Valor', 'Em aberto', 'Pagamento'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
            <tbody>{d.invoices.map((i) => (
              <tr key={i.id} className="border-t border-line">
                <td className="num px-3 py-2">{fmtDate(i.vencimento)}</td>
                <td className="px-3 py-2">{i.documento ?? `#${i.id}`}</td>
                <td className="px-3 py-2"><Chip tone={i.vencida ? 'red' : i.status === 'R' ? 'green' : i.status === 'C' ? 'neutral' : i.status === 'P' ? 'orange' : 'blue'}>{i.vencida ? `Vencida · ${i.diasAtraso} d` : i.statusLabel}</Chip></td>
                <td className="num px-3 py-2">{fmtBRL(i.valorCents)}</td>
                <td className="num px-3 py-2 font-semibold">{i.abertoCents ? fmtBRL(i.abertoCents) : '—'}</td>
                <td className="num px-3 py-2">{fmtDate(i.pagamento)}</td>
              </tr>
            ))}</tbody>
          </table>
          {d.total > d.invoices.length && <p className="mt-2 text-xs text-muted">Mostrando as {d.invoices.length} faturas mais recentes de {d.total}.</p>}
        </div>
      )}
    </div>
  );
}

type Msg = { id: string; at: string | null; text: string; author: string | null; status: string | null };
/** Texto completo e interações (mensagens) da OS ou do atendimento, lidos do IXC ao abrir. */
function IxcThread({ contactId, kind, rid }: { contactId: string; kind: 'os' | 'atendimento'; rid: string }) {
  const q = useQuery({ queryKey: ['ixc', 'thread', contactId, kind, rid], queryFn: () => api<{ enabled: boolean; text: string | null; messages: Msg[] }>(`/contacts/${contactId}/ixc/${kind}/${rid}/mensagens`), staleTime: 60_000 });
  if (q.isLoading) return <LoadingRows rows={2} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  return (
    <div className="mt-2 space-y-2">
      {d.text && <div className="rounded-md bg-surface-2 p-3 text-sm"><p className="mb-1 text-xs font-semibold text-ink">Texto de abertura</p><p className="whitespace-pre-line">{d.text}</p></div>}
      {!d.messages.length ? <p className="text-xs text-muted">Sem interações registradas no IXC.</p> : (
        <ol className="space-y-2" aria-label="Interações">{d.messages.map((m) => (
          <li key={m.id} className="rounded-md border border-line p-3 text-sm">
            <p className="mb-1 flex flex-wrap gap-2 text-xs text-muted"><span className="font-semibold text-ink">{m.author ?? 'IXC'}</span>{m.at && <span className="num">{fmtDateTime(m.at)}</span>}</p>
            <p className="whitespace-pre-line">{m.text}</p>
          </li>
        ))}</ol>
      )}
    </div>
  );
}

function ThreadItem({ contactId, kind, rid, head, preview, chips }: { contactId: string; kind: 'os' | 'atendimento'; rid: string; head: React.ReactNode; preview: string | null; chips: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <button type="button" className="flex min-w-0 flex-1 items-start gap-2 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown className={clsx('mt-0.5 h-4 w-4 shrink-0 text-muted transition-transform', !open && '-rotate-90')} aria-hidden />
          <span className="min-w-0">{head}{!open && preview && <span className="mt-0.5 line-clamp-2 block text-sm text-text">{preview}</span>}</span>
        </button>
        <div className="flex shrink-0 gap-1.5">{chips}</div>
      </div>
      {open && <div className="pl-6"><IxcThread contactId={contactId} kind={kind} rid={rid} /></div>}
    </li>
  );
}

type IxcTicketRow = { id: string; protocolo: string | null; titulo: string | null; assunto: string | null; abertura: string | null; mensagem: string | null; status: string | null; aberto: boolean };
type Tk = { enabled: false } | { enabled: true; client: null } | { enabled: true; client: NonNullable<Client>; total: number; tickets: IxcTicketRow[]; open: number };
/** Atendimentos (tickets) do IXC: assunto, texto de abertura e as interações ao abrir. */
export function IxcTickets({ contactId }: { contactId: string }) {
  const q = useQuery({ queryKey: ['ixc', 'tickets', contactId], queryFn: () => api<Tk>(`/contacts/${contactId}/ixc/tickets`), staleTime: 60_000 });
  if (q.isLoading) return <LoadingRows rows={3} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  if (!d.enabled || !d.client) return <NotLinked enabled={d.enabled} />;
  return (
    <div>
      <p className="mb-3 text-sm text-ink"><b>{d.open}</b> atendimento(s) em aberto · {d.total} no total · clique para ver o texto e as interações</p>
      {!d.tickets.length ? <EmptyState title="Nenhum atendimento no IXC" /> : (
        <ul className="divide-y divide-line rounded-md border border-line">{d.tickets.map((t) => (
          <ThreadItem key={t.id} contactId={contactId} kind="atendimento" rid={t.id} preview={t.mensagem}
            head={<><span className="font-semibold text-ink">{t.titulo ?? t.assunto ?? 'Atendimento'}</span> <span className="text-sm font-normal text-muted">· {t.id}{t.protocolo ? ` · protocolo ${t.protocolo}` : ''}{t.abertura ? ` · ${fmtDateTime(t.abertura)}` : ''}</span></>}
            chips={t.status ? <Chip tone={t.aberto ? 'orange' : 'green'}>{t.status}</Chip> : null} />
        ))}</ul>
      )}
    </div>
  );
}

export function IxcOrders({ contactId }: { contactId: string }) {
  const q = useQuery({ queryKey: ['ixc', 'atendimentos', contactId], queryFn: () => api<Os>(`/contacts/${contactId}/ixc/atendimentos`), staleTime: 60_000 });
  if (q.isLoading) return <LoadingRows rows={4} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  if (!d.enabled || !d.client) return <NotLinked enabled={d.enabled} />;
  return (
    <div>
      <Origin c={d.client} />
      <p className="mb-3 text-sm text-ink"><b>{d.open}</b> ordem(ns) de serviço em andamento · {d.total} no total · clique para ver o texto e as interações</p>
      {!d.orders.length ? <EmptyState title="Nenhuma ordem de serviço no IXC" /> : (
        <ul className="divide-y divide-line rounded-md border border-line">{d.orders.map((o) => (
          <ThreadItem key={o.id} contactId={contactId} kind="os" rid={o.id} preview={o.mensagem}
            head={<><span className="font-semibold text-ink">{o.assunto ?? 'Ordem de serviço'}</span> <span className="text-sm font-normal text-muted">· OS {o.id}{o.protocolo ? ` · protocolo ${o.protocolo}` : ''}</span><span className="block text-xs text-muted">Aberta em {fmtDate(o.abertura)}{o.agenda ? ` · agendada para ${fmtDate(o.agenda)}` : ''}{o.fechamento ? ` · finalizada em ${fmtDate(o.fechamento)}` : ''}</span></>}
            chips={<>{o.prioridade && <Chip tone={o.prioridade === 'Crítica' || o.prioridade === 'Alta' ? 'red' : 'neutral'}>{o.prioridade}</Chip>}<Chip tone={o.aberta ? 'orange' : 'green'}>{o.statusLabel}</Chip></>} />
        ))}</ul>
      )}
    </div>
  );
}
