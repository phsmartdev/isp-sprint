/**
 * Resumo do contrato → Produtos e serviços com o empenho de cada produto (ADR-085): quanto foi empenhado no exercício,
 * o saldo da NE e as notas que o cobrem. O produto casa com o item do Controle de Empenhos pela especificação.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { CONTRACT_ITEM_KIND_LABELS, itemKindOf } from '@isp/domain';
import { api } from '../../lib/api';
import { fmtBRL } from '../../lib/format';
import { Button } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/overlay';
import { errMsg } from './shared';
import { normDesc, qty, useRefresh, validUntil, type Data } from './commitmentShared';

type Item = { description: string; qty: number; unitCents: number; kind?: string | null; recurring?: boolean };

export function ContractProducts({ contractId, items, withCommitments, onOpenControl }: { contractId: string; items: Item[]; /** contrato com Controle de Empenhos (público ou por medição) */ withCommitments: boolean; onOpenControl?: () => void }) {
  const q = useQuery({ queryKey: ['commitment-control', contractId], queryFn: () => api<Data>(`/contracts/${contractId}/commitment-control`), retry: false, enabled: withCommitments });
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const sync = useMutation({ mutationFn: () => api<{ created: number }>(`/contracts/${contractId}/commitment-control/lines/from-products`, { method: 'POST' }), onSuccess: (r) => { refresh(); toast({ tone: 'success', message: `${r.created} produto(s) levados ao Controle de Empenhos` }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const d = q.data;
  const year = d ? Number(d.today.slice(0, 4)) : new Date().getFullYear();
  const lineOf = (desc: string) => d?.lines.find((l) => normDesc(l.description) === normDesc(desc));
  // empenhado que vale no exercício (NE do ano ou que seguiu), em quantidade e R$; saldo = empenhado − consumido
  const nesOf = (lineId: string) => (d?.commitments ?? []).filter((c) => !c.cancelledAt && validUntil(c) >= year && c.fiscalYear <= year).flatMap((c) => c.items.filter((i) => i.lineId === lineId).map((i) => ({ c, i })));
  const rows = items.map((it) => {
    const l = lineOf(it.description);
    const nes = l ? nesOf(l.id) : [];
    return { it, l, nes, q4: nes.reduce((a, x) => a + x.i.qty4 + x.i.adjust4, 0), v4: nes.reduce((a, x) => a + x.i.valueV4, 0), bal4: nes.reduce((a, x) => a + x.i.balanceV4, 0) };
  });
  const hasNe = !!d;
  const totalCents = items.reduce((a, i) => a + i.qty * i.unitCents, 0);
  const committedCents = Math.round(rows.reduce((a, r) => a + r.v4, 0) / 100);
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-bold text-ink">Produtos e serviços</h2>
        {hasNe && <p className="text-sm text-muted">Empenhado em {year} (base do faturamento anual): <b className="num text-ink">{fmtBRL(committedCents)}</b> de {fmtBRL(totalCents)}</p>}
      </div>
      {!!d?.unsyncedProducts && d.canManage && (
        <p className="mb-2 flex flex-wrap items-center gap-2 text-sm text-[#C2610C]">{d.unsyncedProducts} produto(s) ainda fora do Controle de Empenhos: sem eles não dá para empenhar.
          <Button size="sm" loading={sync.isPending} onClick={() => sync.mutate()}>Levar ao Controle de Empenhos</Button>
        </p>
      )}
      {!items.length ? <p className="text-sm text-muted">Nenhum item.</p> : (
        <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-surface-2 text-xs text-muted"><tr>
            <th className="px-3 py-2 font-medium">Item</th><th className="px-3 py-2 text-right font-medium">Qtd.</th><th className="px-3 py-2 text-right font-medium">Unitário</th><th className="px-3 py-2 text-right font-medium">Total</th>
            {hasNe && <><th className="px-3 py-2 text-right font-medium">Empenhado {year}</th><th className="px-3 py-2 text-right font-medium">Saldo do empenho</th><th className="px-3 py-2 font-medium">Notas de empenho</th></>}
          </tr></thead>
          <tbody>{rows.map(({ it, l, nes, q4, v4, bal4 }, k) => (
            <tr key={k} className="border-t border-line align-top">
              <td className="px-3 py-2 text-ink">{it.description}<span className="ml-2 rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">{CONTRACT_ITEM_KIND_LABELS[itemKindOf(it)]}</span></td>
              <td className="num px-3 py-2 text-right">{it.qty}</td>
              <td className="num px-3 py-2 text-right">{fmtBRL(it.unitCents)}</td>
              <td className="num px-3 py-2 text-right font-semibold">{fmtBRL(it.qty * it.unitCents)}</td>
              {hasNe && (!l ? <td colSpan={3} className="px-3 py-2 text-xs text-muted">Fora do Controle de Empenhos</td> : <>
                <td className={clsx('num px-3 py-2 text-right', q4 ? 'font-semibold text-ink' : 'text-[#C2610C]')}>{q4 ? <>{fmtBRL(Math.round(v4 / 100))}<span className="block text-2xs font-normal text-muted">{qty(q4)} {l.unit}</span></> : 'Sem empenho'}</td>
                <td className={clsx('num px-3 py-2 text-right', bal4 < 0 && 'text-danger')}>{q4 ? fmtBRL(Math.round(bal4 / 100)) : '—'}</td>
                <td className="px-3 py-2 text-xs">{nes.length ? nes.map(({ c, i }) => <span key={i.id} className="block whitespace-nowrap"><b>{c.number}</b> · {c.fiscalYear}{c.carriedToYear ? `→${c.carriedToYear}` : ''} · {qty(i.qty4 + i.adjust4)}</span>) : <span className="text-muted">—</span>}</td>
              </>)}
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {hasNe && onOpenControl && <button type="button" className="mt-2 text-xs font-semibold text-primary hover:underline" onClick={onOpenControl}>Lançar ou reforçar empenho no Controle de Empenhos</button>}
    </div>
  );
}
