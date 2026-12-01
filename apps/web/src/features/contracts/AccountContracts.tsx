/**
 * Aba Contratos da conta: por contrato, valor global e como ele se divide (recorrente, venda e consumo), quanto foi
 * empenhado e quanto já foi consumido, com o detalhe de cada item do contrato e das notas de empenho que o cobrem.
 */
import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { CONTRACT_STAGE_LABELS, fromQ4, type ContractStage } from '@isp/domain';
import { api } from '../../lib/api';
import { fmtBRL, fmtDate } from '../../lib/format';
import { useAuth } from '../../auth/AuthProvider';
import { EmptyState, ErrorState, LoadingRows } from '../../components/ui/primitives';

type Bucket = 'recorrente' | 'venda' | 'consumo';
type Line = { lineId: string; itemNumber: string | null; description: string; unit: string; bucket: Bucket; contracted4: number; contractedCents: number; committed4: number; committedCents: number; consumed4: number; consumedCents: number; commitments: { number: string; qty4: number; balance4: number }[] };
type Row = { id: string; code: number; number: string; object: string; stage: ContractStage; startAt: string | null; endAt: string | null; globalCents: number; recorrenteCents: number; vendaCents: number; consumoCents: number; committedCents: number; consumedCents: number; lines: Line[] };

const BUCKET_LABEL: Record<Bucket, string> = { recorrente: 'Recorrente', venda: 'Venda', consumo: 'Consumo' };
const qty = (q4: number) => fromQ4(q4).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');

export function AccountContracts({ contactId }: { contactId: string }) {
  const { can } = useAuth();
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['contracts', 'account-values', contactId], enabled: can('contratos'), queryFn: () => api<{ items: Row[] }>(`/contacts/${contactId}/contract-values`) });
  if (!can('contratos')) return <EmptyState title="Sem acesso a Contratos" description="Seu perfil não tem acesso à Gestão de Contratos." />;
  if (q.isLoading) return <LoadingRows rows={3} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data?.items ?? [];
  if (!items.length) return <EmptyState title="Nenhum contrato desta conta" description="Os contratos aparecem aqui quando são cadastrados na Gestão de Contratos." />;
  const tot = (k: keyof Pick<Row, 'globalCents' | 'recorrenteCents' | 'vendaCents' | 'consumoCents' | 'committedCents' | 'consumedCents'>) => items.reduce((a, r) => a + r[k], 0);
  const cols = ['Valor global', 'Recorrente', 'Venda', 'Consumo', 'Empenhado', 'Consumido'] as const;
  return (
    <div className="space-y-3">
      {items.length > 1 && (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {([['Valor global', tot('globalCents')], ['Recorrente', tot('recorrenteCents')], ['Venda', tot('vendaCents')], ['Consumo', tot('consumoCents')], ['Empenhado', tot('committedCents')], ['Consumido', tot('consumedCents')]] as const).map(([l, v]) => (
            <div key={l} className="border border-line px-3 py-2"><dt className="text-xs text-muted">{l} (todos)</dt><dd className="num text-md font-bold text-ink">{fmtBRL(v)}</dd></div>
          ))}
        </dl>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] text-left text-sm">
          <thead className="text-xs text-muted"><tr><th className="py-2 pr-3 font-medium">Contrato</th><th className="py-2 pr-3 font-medium">Situação e vigência</th>{cols.map((c) => <th key={c} className="py-2 pr-3 text-right font-medium">{c}</th>)}</tr></thead>
          <tbody>{items.map((r) => {
            const isOpen = open === r.id;
            return (
              <Fragment key={r.id}>
                <tr className="border-t border-line align-top">
                  <td className="py-2 pr-3">
                    <div className="flex items-start gap-1">
                      {r.lines.length > 0 && <button type="button" className="mt-0.5 text-muted hover:text-primary" aria-expanded={isOpen} aria-label={`${isOpen ? 'Ocultar' : 'Ver'} itens do contrato ${r.number}`} onClick={() => setOpen(isOpen ? null : r.id)}>{isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button>}
                      <div className="min-w-0"><Link className="font-semibold text-primary hover:underline" to={`/contracts/${r.id}`}>{r.number}</Link><span className="block max-w-[300px] truncate text-xs text-muted" title={r.object}>CT-{r.code} · {r.object}</span></div>
                    </div>
                  </td>
                  <td className="py-2 pr-3"><span className="block">{CONTRACT_STAGE_LABELS[r.stage]}</span><span className="num block whitespace-nowrap text-xs text-muted">{fmtDate(r.startAt)} a {fmtDate(r.endAt)}</span></td>
                  <td className="num py-2 pr-3 text-right font-bold text-ink">{fmtBRL(r.globalCents)}</td>
                  <td className="num py-2 pr-3 text-right">{fmtBRL(r.recorrenteCents)}</td>
                  <td className="num py-2 pr-3 text-right">{fmtBRL(r.vendaCents)}</td>
                  <td className="num py-2 pr-3 text-right">{fmtBRL(r.consumoCents)}</td>
                  <td className="num py-2 pr-3 text-right">{fmtBRL(r.committedCents)}<span className="block text-xs text-muted">{pct(r.committedCents, r.globalCents)} do global</span></td>
                  <td className="num py-2 pr-3 text-right font-semibold">{fmtBRL(r.consumedCents)}<span className="block text-xs font-normal text-muted">{pct(r.consumedCents, r.committedCents)} do empenhado</span></td>
                </tr>
                {isOpen && (
                  <tr className="bg-surface-2/60">
                    <td colSpan={8} className="px-3 py-2">
                      <table className="w-full text-xs" aria-label={`Itens do contrato ${r.number}`}>
                        <thead className="text-muted"><tr>{['Item', 'Tipo', 'Contratado', 'Empenhado', 'Consumido', 'Saldo a consumir', 'Notas de empenho (saldo)'].map((h, i) => <th key={h} className={`py-1 pr-3 font-medium ${i >= 2 && i <= 5 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                        <tbody>{r.lines.map((l) => (
                          <tr key={l.lineId} className="border-t border-line align-top">
                            <td className="max-w-[320px] py-1.5 pr-3"><span className="font-semibold text-ink">{l.itemNumber ? `${l.itemNumber}. ` : ''}</span>{l.description}</td>
                            <td className="py-1.5 pr-3">{BUCKET_LABEL[l.bucket]}</td>
                            <td className="num py-1.5 pr-3 text-right">{fmtBRL(l.contractedCents)}<span className="block text-muted">{qty(l.contracted4)} {l.unit}</span></td>
                            <td className="num py-1.5 pr-3 text-right">{fmtBRL(l.committedCents)}<span className="block text-muted">{qty(l.committed4)} {l.unit}</span></td>
                            <td className="num py-1.5 pr-3 text-right font-semibold text-ink">{fmtBRL(l.consumedCents)}<span className="block font-normal text-muted">{qty(l.consumed4)} {l.unit}</span></td>
                            <td className="num py-1.5 pr-3 text-right">{fmtBRL(Math.max(0, l.committedCents - l.consumedCents))}</td>
                            <td className="py-1.5 pr-3">{l.commitments.length ? l.commitments.map((c) => <span key={c.number} className="num block whitespace-nowrap">{c.number} · {qty(c.balance4)} de {qty(c.qty4)} {l.unit}</span>) : <span className="text-[#C2610C]">Sem empenho</span>}</td>
                          </tr>
                        ))}</tbody>
                      </table>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}</tbody>
        </table>
      </div>
      <p className="text-xs text-muted">Recorrente, venda e consumo seguem a classificação de cada item do contrato (recorrente, fornecimento e por demanda). Empenhado soma as notas de empenho; consumido soma as medições (atestadas e em aberto, inclusive vendas ganhas). Clique na seta para ver item por item.</p>
    </div>
  );
}
