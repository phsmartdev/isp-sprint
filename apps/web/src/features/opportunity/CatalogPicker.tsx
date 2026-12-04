/**
 * Busca de produto/serviço ou custo para lançar na negociação (pop-up central, pedido do Paulo em 30/11/2026).
 * Mostra nome, data de cadastro, último contrato em que o item entrou, documento fiscal e último preço usado.
 * Escolhido o item, só o preço é informado aqui; nome, documento e medida vêm do catálogo.
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, Plus, Search } from 'lucide-react';
import { api, qs } from '../../lib/api';
import { fmtBRL, fmtDate } from '../../lib/format';
import { Button, ErrorState, FormField, Input, LoadingRows } from '../../components/ui/primitives';
import { Modal } from '../../components/ui/overlay';
import { useDebounced } from '../../lib/hooks';
import { moneyText } from './productNegotiation';

export type CatalogHit = {
  id: string; name: string; unit: string; createdAt: string | null; lastUsedAt?: string;
  lastPriceCents: number | null; fiscalDocTypeId?: string | null; fiscalDoc: string | null;
  lastContract: { id: string; label: string } | null;
  dealKind?: string; kind?: 'investimento' | 'mensal'; impact?: string | null; currentPriceCents?: number | null;
};

export function CatalogPicker({ type, open, onClose, onPick, onNew, selectWithoutPrice = false }: {
  selectWithoutPrice?: boolean;
  type: 'produto' | 'custo'; open: boolean; onClose: () => void;
  onPick: (hit: CatalogHit, price: string) => void; onNew: () => void;
}) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<CatalogHit | null>(null);
  const [price, setPrice] = useState('');
  const dq = useDebounced(q, 250);
  useEffect(() => { if (!open) { setQ(''); setPicked(null); setPrice(''); } }, [open]);
  const res = useQuery({ queryKey: ['catalog-search', type, dq], queryFn: () => api<{ items: CatalogHit[] }>(`/catalog-search${qs({ type, q: dq || undefined })}`), enabled: open, staleTime: 30_000 });
  const noun = type === 'produto' ? 'produto ou serviço' : 'custo';
  const choose = (h: CatalogHit) => {
    if (selectWithoutPrice) {
      onPick(h, '');
      onClose();
      return;
    }
    setPicked(h);
    setPrice(moneyText(h.lastPriceCents));
  };
  const confirm = () => { if (picked) { onPick(picked, price); onClose(); } };
  return (
    <Modal open={open} onClose={onClose} size="xl" title={picked ? `Preço de ${picked.name}` : `Buscar ${noun}`}
      footer={picked
        ? <><Button icon={<ArrowLeft className="h-4 w-4" />} onClick={() => setPicked(null)}>Voltar à busca</Button><Button variant="primary" onClick={confirm}>Incluir na negociação</Button></>
        : <><Button onClick={onClose}>Cancelar</Button><Button icon={<Plus className="h-4 w-4" />} onClick={() => { onNew(); onClose(); }}>Cadastrar {type === 'produto' ? 'item novo' : 'custo novo'}</Button></>}>
      {picked ? (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-3 border border-line bg-surface-2 p-4 text-sm sm:grid-cols-4">
            <div><dt className="text-xs text-muted">Item</dt><dd className="font-semibold text-ink">{picked.name}</dd></div>
            <div><dt className="text-xs text-muted">{type === 'produto' ? 'Documento fiscal' : 'Tipo'}</dt><dd className="text-ink">{type === 'produto' ? picked.fiscalDoc ?? '—' : picked.kind === 'mensal' ? 'Mensal' : 'Investimento'}</dd></div>
            <div><dt className="text-xs text-muted">Medida</dt><dd className="text-ink">{picked.unit}</dd></div>
            <div><dt className="text-xs text-muted">Último preço</dt><dd className="num text-ink">{picked.lastPriceCents == null ? '—' : fmtBRL(picked.lastPriceCents)}</dd></div>
          </dl>
          <FormField label={type === 'produto' ? 'Valor unitário nesta negociação' : 'Valor unitário do custo'} htmlFor="cp-price" hint="Nome, documento fiscal e medida vêm do cadastro. Só o preço é desta negociação.">
            <Input id="cp-price" className="num max-w-xs" inputMode="decimal" autoFocus value={price} placeholder="0,00" onChange={(e) => setPrice(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirm(); } }} />
          </FormField>
        </div>
      ) : (
        <div className="space-y-3">
          <FormField label={`Nome do ${noun}`} htmlFor="cp-q">
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><Input id="cp-q" className="pl-9" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Digite parte do nome" /></div>
          </FormField>
          {res.isError ? <ErrorState error={res.error} onRetry={() => res.refetch()} /> : res.isLoading ? <LoadingRows rows={4} /> : !res.data?.items.length ? (
            <p className="py-6 text-center text-sm text-muted">Nada encontrado{dq ? ` para “${dq}”` : ''}. Use “Cadastrar {type === 'produto' ? 'item novo' : 'custo novo'}”.</p>
          ) : (
            <div className="max-h-[55vh] overflow-auto border border-line">
              <table className="w-full min-w-[760px] text-sm" aria-label={`Resultados de ${noun}`}>
                <thead className="sticky top-0 bg-surface-2 text-left text-xs text-muted"><tr>{['Item', 'Cadastro', 'Último contrato', ...(selectWithoutPrice ? [] : [type === 'produto' ? 'Documento fiscal' : 'Tipo', 'Último preço']), ''].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
                <tbody>{res.data.items.map((h) => (
                  <tr key={h.id} className="cursor-pointer border-t border-line hover:bg-primary-soft" onClick={() => choose(h)}>
                    <td className="px-3 py-2 font-semibold text-ink">{h.name}<span className="ml-1 text-xs font-normal text-muted">({h.unit})</span></td>
                    <td className="num px-3 py-2">{h.createdAt ? fmtDate(h.createdAt) : '—'}</td>
                    <td className="px-3 py-2">{h.lastContract ? <Link className="link" to={`/contracts/${h.lastContract.id}`} target="_blank" onClick={(e) => e.stopPropagation()}>{h.lastContract.label}</Link> : <span className="text-muted">Nenhum</span>}</td>
                    {!selectWithoutPrice && <><td className="px-3 py-2">{type === 'produto' ? h.fiscalDoc ?? <span className="text-muted">—</span> : h.kind === 'mensal' ? 'Mensal' : 'Investimento'}</td>
                    <td className="num px-3 py-2">{h.lastPriceCents == null ? <span className="text-muted">—</span> : fmtBRL(h.lastPriceCents)}</td></>}
                    <td className="px-3 py-2 text-right"><Button size="sm" variant="primary" aria-label={`Selecionar ${h.name}`} onClick={(e) => { e.stopPropagation(); choose(h); }}>Selecionar</Button></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
