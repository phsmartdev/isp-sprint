/**
 * Aba E-mail da negociação (ao lado de Chamados): todos os e-mails que deram origem ou participaram dela.
 * Endereços envolvidos, a conversa de origem (com resposta pela mesma caixa), as demais conversas ligadas
 * e os e-mails enviados pelo CRM (proposta, follow-up, automações), com a situação e as aberturas.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChevronDown, Mail } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { EmptyState, ErrorState, LoadingRows } from '../../components/ui/primitives';
import { OriginEmail } from './OriginEmail';

type Msg = { id: string; direction: string; from: string; fromName: string | null; to: string[]; cc: string[]; sentAt: string; text: string; hasAttachments: boolean; sentBy: string | null };
type Thread = { id: string; subject: string; mailbox: string; origin: boolean; status: string; lastMessageAt: string; messages: Msg[] };
type Sent = { id: string; kind: string; to: string; cc: string | null; subject: string; status: 'enviado' | 'falhou' | 'ignorado'; error: string | null; at: string; by: string | null; opens: number };
export type OppEmails = { participants: { address: string; name: string | null; origin: boolean; count: number }[]; threads: Thread[]; sent: Sent[] };

export const useOppEmails = (oppId: string) => useQuery({ queryKey: ['opp-emails', oppId], queryFn: () => api<OppEmails>(`/opportunities/${oppId}/emails`) });
const KIND: Record<string, string> = { proposta: 'Proposta', follow_up: 'Follow-up', followup: 'Follow-up', automacao: 'Automação', pesquisa: 'Pesquisa de satisfação' };
const STATUS: Record<Sent['status'], [string, string]> = { enviado: ['Enviado', 'text-success'], falhou: ['Falhou', 'text-danger'], ignorado: ['Não enviado', 'text-muted'] };

export function OpportunityEmails({ oppId }: { oppId: string }) {
  const q = useOppEmails(oppId);
  const [open, setOpen] = useState<string | null>(null);
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <LoadingRows rows={4} />;
  const { participants, threads, sent } = q.data;
  const origin = threads.find((t) => t.origin);
  const others = threads.filter((t) => !t.origin);
  if (!participants.length && !threads.length && !sent.length) return <EmptyState title="Nenhum e-mail nesta negociação" description="Aparecem aqui o e-mail que deu origem à oportunidade, as conversas da caixa ligadas a ela e os e-mails enviados pelo RevOps (propostas, follow-ups e automações)." />;
  return (
    <div className="space-y-6">
      <section aria-label="Endereços que participaram">
        <h3 className="mb-2 text-sm font-bold text-ink">Quem participou</h3>
        <ul className="flex flex-wrap gap-2">
          {participants.map((p) => (
            <li key={p.address} className={clsx('border px-2.5 py-1 text-sm', p.origin ? 'border-primary bg-primary-soft text-primary' : 'border-line bg-surface text-ink')} title={`${p.count} mensagem(ns)`}>
              {p.name ? <><b>{p.name}</b> <span className="text-muted">{p.address}</span></> : p.address}{p.origin && <span className="ml-1.5 text-2xs font-bold uppercase">origem</span>}
            </li>
          ))}
        </ul>
      </section>
      {origin && <OriginEmail oppId={oppId} />}
      {others.length > 0 && (
        <section aria-label="Outras conversas ligadas">
          <h3 className="mb-2 text-sm font-bold text-ink">Conversas da caixa ligadas à negociação</h3>
          <ul className="divide-y divide-line border border-line">
            {others.map((t) => (
              <li key={t.id}>
                <button type="button" aria-expanded={open === t.id} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-2" onClick={() => setOpen(open === t.id ? null : t.id)}>
                  <Mail className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-ink">{t.subject || '(sem assunto)'}</span><span className="text-xs text-muted">{t.mailbox} · {t.messages.length} mensagem(ns)</span></span>
                  <time className="num text-xs text-muted" dateTime={t.lastMessageAt}>{fmtDateTime(t.lastMessageAt)}</time>
                  <ChevronDown className={clsx('h-4 w-4 text-muted transition-transform', open === t.id && 'rotate-180')} aria-hidden />
                </button>
                {open === t.id && (
                  <ol className="space-y-2 bg-surface-2 p-3">{t.messages.map((m) => (
                    <li key={m.id} className={clsx('border p-3', m.direction === 'saida' ? 'ml-6 border-primary/20 bg-primary-soft/40' : 'mr-6 border-line bg-surface')}>
                      <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted"><span><b className="text-ink">{m.direction === 'saida' ? (m.sentBy ?? m.fromName ?? m.from) : (m.fromName ?? m.from)}</b> para {m.to.join(', ')}{m.cc.length ? ` · cc ${m.cc.join(', ')}` : ''}</span><time className="num">{fmtDateTime(m.sentAt)}</time></p>
                      <p className="mt-1 whitespace-pre-line break-words text-sm text-text">{m.text}</p>
                    </li>
                  ))}</ol>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {sent.length > 0 && (
        <section aria-label="Enviados pelo RevOps">
          <h3 className="mb-2 text-sm font-bold text-ink">Enviados pelo RevOps</h3>
          <div className="overflow-x-auto border border-line">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-surface-2 text-left text-xs text-muted"><tr>{['Quando', 'Tipo', 'Assunto', 'Para', 'Situação', 'Aberturas'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
              <tbody>{sent.map((e) => (
                <tr key={e.id} className="border-t border-line align-top">
                  <td className="num whitespace-nowrap px-3 py-2">{fmtDateTime(e.at)}{e.by && <span className="block text-xs text-muted">{e.by}</span>}</td>
                  <td className="px-3 py-2">{KIND[e.kind] ?? e.kind.replace(/_/g, ' ')}</td>
                  <td className="px-3 py-2 text-ink">{e.subject}</td>
                  <td className="px-3 py-2">{e.to}{e.cc && <span className="block text-xs text-muted">cc {e.cc}</span>}</td>
                  <td className={clsx('px-3 py-2 font-semibold', STATUS[e.status]?.[1])} title={e.error ?? undefined}>{STATUS[e.status]?.[0] ?? e.status}</td>
                  <td className="num px-3 py-2">{e.opens || '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
