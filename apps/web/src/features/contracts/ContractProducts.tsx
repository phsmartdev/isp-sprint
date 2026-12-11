/**
 * Resumo do contrato → Produtos e serviços (100% do contrato) com o que foi empenhado no exercício e o que falta empenhar
 * (ADR-085/093). Incluir à mão, colando do Excel ou importando planilha; excluir por seleção. O produto casa com o item do
 * Controle de Empenhos pela especificação.
 *
 * Desempenho: os cruzamentos produto × item × NE são montados uma vez (mapas, O(n)), a tabela mostra 100 linhas por vez e
 * a inclusão em lote vai num pedido só (uma versão nova + uma inserção dos itens no controle).
 */
import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { CONTRACT_ITEM_KINDS, CONTRACT_ITEM_KIND_LABELS, contractItemAmounts, itemKindOf, type ContractItemKind } from '@isp/domain';
import { ClipboardPaste, FileSpreadsheet, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtBRL } from '../../lib/format';
import { Button, Input, Notice, Select, Textarea } from '../../components/ui/primitives';
import { ConfirmDialog, Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from './shared';
import { normDesc, parseNum, price, qty, suggestMonthlyQty, useRefresh, validUntil, type Commitment, type Data, type Line } from './commitmentShared';
import { norm, num } from './NeRelationImport';
import { DraftBanner, draftFromUrl, useImportDrafts, useResolveDraft, type Draft as ImportDraft } from './ImportDrafts';
import { ContractTableScroll } from './ContractTableScroll';

type Item = { description: string; qty: number; unitCents: number; kind?: string | null; recurring?: boolean; itemNumber?: string | null; arpItemNumber?: string | null; unit?: string | null };
const PAGE = 100;

export function ContractProducts({ contractId, items, termMonths, validated, withCommitments, onOpenControl }: { contractId: string; items: Item[]; termMonths: number | null; validated: boolean; /** contrato com Controle de Empenhos (público ou por medição) */ withCommitments: boolean; onOpenControl?: () => void }) {
  const q = useQuery({ queryKey: ['commitment-control', contractId], queryFn: () => api<Data>(`/contracts/${contractId}/commitment-control`), retry: false, enabled: withCommitments, staleTime: 30_000 });
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const sync = useMutation({ mutationFn: () => api<{ created: number }>(`/contracts/${contractId}/commitment-control/lines/from-products`, { method: 'POST' }), onSuccess: (r) => { refresh(); toast({ tone: 'success', message: `${r.created} produto(s) levados ao Controle de Empenhos` }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const d = q.data;
  const canEdit = withCommitments ? !!d?.canManage : true;
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [ask, setAsk] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  // importação preparada pela IA (MCP): abre a mesma conferência, com as linhas dela
  const drafts = useImportDrafts(contractId, canEdit);
  const itemDrafts = (drafts.data?.drafts ?? []).filter((x) => x.target === 'itens_contrato');
  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [autoOpened, setAutoOpened] = useState(false);
  const wanted = draftFromUrl();
  if (!autoOpened && wanted && itemDrafts.length) { const x = itemDrafts.find((y) => y.id === wanted); setAutoOpened(true); if (x) setDraft(x); }
  const [withLines, setWithLines] = useState(true);
  const [view, setView] = useState<'todos' | 'falta' | 'empenhados' | 'recorrentes' | 'medicao'>('todos');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const toggle = (i: number) => setSel((x) => { const n = new Set(x); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  const remove = useMutation({
    mutationFn: () => api<{ removed: number; deletedLines: number; keptLines: string[] }>(`/contracts/${contractId}/products/remove`, { method: 'POST', body: { indexes: [...sel], withLines: withCommitments && withLines } }),
    onSuccess: (r) => { refresh(); setSel(new Set()); setAsk(false); toast({ tone: 'success', message: `${r.removed} produto(s) excluído(s)${r.deletedLines ? `, ${r.deletedLines} item(ns) saíram do Controle de Empenhos` : ''}${r.keptLines.length ? `. Ficaram no controle por terem medição: ${r.keptLines.join(', ')}` : ''}` }); },
    onError: (e) => { setAsk(false); toast({ tone: 'error', message: errMsg(e) }); },
  });
  const year = d ? Number(d.today.slice(0, 4)) : new Date().getFullYear();
  // A coluna do exercício usa as NEs vigentes. O saldo financeiro também considera
  // NEs futuras já lançadas e o que foi consumido das NEs encerradas.
  const rows = useMemo(() => {
    const byDesc = new Map<string, Line>((d?.lines ?? []).map((l) => [normDesc(l.description), l]));
    const nesBy = new Map<string, { c: Commitment; q4: number; v4: number }[]>();
    const coveredBy = new Map<string, number>();
    for (const c of d?.commitments ?? []) {
      if (c.cancelledAt) continue;
      const expires = validUntil(c);
      for (const i of c.items) {
        const covered = expires >= year ? i.valueV4 : Math.min(i.valueV4, i.usedV4);
        coveredBy.set(i.lineId, (coveredBy.get(i.lineId) ?? 0) + covered);
        if (expires < year || c.fiscalYear > year) continue;
        const nes = nesBy.get(i.lineId) ?? [];
        nes.push({ c, q4: i.qty4 + i.adjust4, v4: i.valueV4 });
        nesBy.set(i.lineId, nes);
      }
    }
    return items.map((it, k) => {
      const l = byDesc.get(normDesc(it.description));
      const nes = l ? nesBy.get(l.id) ?? [] : [];
      const q4 = nes.reduce((a, x) => a + x.q4, 0);
      const v4 = nes.reduce((a, x) => a + x.v4, 0);
      const amounts = contractItemAmounts(it, termMonths);
      const coveredV4 = l ? coveredBy.get(l.id) ?? 0 : 0;
      const pendingCents = amounts.valueInTermCents == null
        ? null : Math.max(0, amounts.valueInTermCents - Math.round(coveredV4 / 100));
      return { k, it, l, nes, q4, v4, pendingCents, amounts };
    });
  }, [d, items, termMonths, year]);
  const hasNe = !!d;
  const totalCents = rows.some((r) => r.amounts.valueInTermCents == null)
    ? null : rows.reduce((a, r) => a + (r.amounts.valueInTermCents ?? 0), 0);
  const committedCents = Math.round(rows.reduce((a, r) => a + r.v4, 0) / 100);
  const pendingCents = totalCents == null ? null : rows.reduce((a, r) => a + (r.pendingCents ?? 0), 0);
  const needsCommitment = (r: (typeof rows)[number]) => (r.pendingCents ?? 0) > 0;
  const hasCommitment = (r: (typeof rows)[number]) => r.q4 > 0 || r.v4 > 0;
  const s = search.trim().toLowerCase();
  const isRec = (r: (typeof rows)[number]) => itemKindOf(r.it) === 'recorrente';
  const byKind = (view: string, r: (typeof rows)[number]) => view === 'todos' || (view === 'recorrentes' ? isRec(r) : view === 'medicao' ? !isRec(r) : view === 'falta' ? needsCommitment(r) : hasCommitment(r));
  // resumo da recorrência (mensalidade) e do que é medido ou vendido
  const recRows = rows.filter(isRec);
  const recMonthly = recRows.reduce((a, r) => a + (r.amounts.monthlyCents ?? 0), 0);
  const recTerm = recRows.some((r) => r.amounts.valueInTermCents == null) ? null : recRows.reduce((a, r) => a + (r.amounts.valueInTermCents ?? 0), 0);
  const otherTotal = rows.filter((r) => !isRec(r)).reduce((a, r) => a + (r.amounts.valueInTermCents ?? 0), 0);
  const shown = rows.filter((r) => byKind(view, r) && (!s || `${r.it.itemNumber ?? ''} ${r.it.description}`.toLowerCase().includes(s)));
  const page = shown.slice(0, limit);
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-3"><h2 className="font-bold text-ink">Produtos e serviços</h2>{canEdit && <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>Inserir itens</Button>}</span>
        {hasNe && items.length > 0 && (
          <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <div><dt className="inline text-muted">Valor global dos itens </dt><dd className="num inline font-semibold text-ink">{totalCents == null ? 'Prazo em meses pendente' : fmtBRL(totalCents)}</dd></div>
            <div><dt className="inline text-muted">Empenhado em {year}: </dt><dd className="num inline font-semibold text-ink">{fmtBRL(committedCents)}</dd></div>
            <div><dt className="inline text-muted">Empenho pendente: </dt><dd className={clsx('num inline font-semibold', (pendingCents ?? 0) > 0 ? 'text-[#C2610C]' : 'text-ink')}>{fmtBRL(pendingCents)}</dd></div>
          </dl>
        )}
      </div>
      {termMonths == null && rows.some((r) => r.amounts.monthlyQty != null) && (
        <p className="mb-2 text-sm text-muted">Informe o prazo em meses do contrato para calcular a vigência dos itens recorrentes e levar os itens novos ao Controle de Empenhos.</p>
      )}
      {!!d?.unsyncedProducts && d.canManage && (
        <p className="mb-2 flex flex-wrap items-center gap-2 text-sm text-[#C2610C]">{d.unsyncedProducts} produto(s) ainda fora do Controle de Empenhos: sem eles não dá para empenhar.
          <Button size="sm" loading={sync.isPending} onClick={() => sync.mutate()}>Levar ao Controle de Empenhos</Button>
        </p>
      )}
      {recRows.length > 0 && (
        <section aria-label="Recorrência do contrato" className="mb-3 border border-line border-l-4 border-l-primary bg-surface px-4 py-3">
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <h4 className="text-sm font-bold text-ink">Recorrência (mensalidade)</h4>
            <span className="text-sm text-muted">{recRows.length} item(ns) · <b className="num text-ink">{fmtBRL(recMonthly)}/mês</b> × {termMonths ?? '?'} meses = <b className="num text-ink">{recTerm == null ? 'informe o prazo' : fmtBRL(recTerm)}</b></span>
            {rows.length > recRows.length && <span className="text-sm text-muted">Medição e venda: <b className="num text-ink">{fmtBRL(otherTotal)}</b></span>}
            <button type="button" className="ml-auto text-xs font-semibold text-primary hover:underline" onClick={() => { setView(view === 'recorrentes' ? 'todos' : 'recorrentes'); setLimit(PAGE); }}>{view === 'recorrentes' ? 'Ver todos os itens' : 'Ver só os recorrentes'}</button>
          </div>
          <p className="mt-1 text-xs text-muted">Valor do item = preço unitário × quantidade por mês × meses de vigência. A mensalidade não entra nas oportunidades de medição; aparece no relatório de medição de cada mês.</p>
        </section>
      )}
      {items.length > 0 && (hasNe || items.length > 20 || recRows.length > 0) && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          {recRows.length > 0 && (['recorrentes', 'medicao'] as const).map((v) => <Button key={v} size="sm" variant={view === v ? 'primary' : 'ghost'} aria-pressed={view === v} onClick={() => { setView(view === v ? 'todos' : v); setLimit(PAGE); }}>{v === 'recorrentes' ? `Recorrentes (${recRows.length})` : `Medição e venda (${rows.length - recRows.length})`}</Button>)}
          {hasNe && (['todos', 'falta', 'empenhados'] as const).map((v) => <Button key={v} size="sm" variant={view === v ? 'primary' : 'ghost'} aria-pressed={view === v} onClick={() => { setView(v); setLimit(PAGE); }}>{v === 'todos' ? `Todos (${rows.length})` : v === 'falta' ? `Falta empenhar (${rows.filter(needsCommitment).length})` : `Empenhados (${rows.filter(hasCommitment).length})`}</Button>)}
          {items.length > 20 && <Input aria-label="Buscar produto" className="h-8 max-w-xs" placeholder="Buscar item ou especificação…" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} />}
        </div>
      )}
      {canEdit && sel.size > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-2 bg-primary-soft px-3 py-2 text-sm">
          <b className="text-ink">{sel.size} produto(s) selecionado(s)</b>
          <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Limpar</Button>
          <Button size="sm" variant="danger" icon={<Trash2 className="h-4 w-4" />} onClick={() => setAsk(true)}>Excluir selecionados</Button>
        </div>
      )}
      <ConfirmDialog open={ask} tone="danger" title={`Excluir ${sel.size} produto(s) do contrato?`} confirmLabel="Excluir produtos" loading={remove.isPending} onConfirm={() => remove.mutate()} onCancel={() => setAsk(false)}>
        <p>Gera uma nova versão do contrato sem estes produtos (a anterior fica no histórico).</p>
        <ul className="mt-2 max-h-40 list-disc overflow-auto pl-5 text-xs">{[...sel].sort((a, b) => a - b).slice(0, 50).map((i) => <li key={i}>{items[i]?.description}</li>)}{sel.size > 50 && <li>e mais {sel.size - 50}</li>}</ul>
        {withCommitments && <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={withLines} onChange={(e) => setWithLines(e.target.checked)} /><span>Excluir também do Controle de Empenhos (itens sem medição saem com as quantidades nas NEs)</span></label>}
      </ConfirmDialog>
      {canEdit && <DraftBanner contractId={contractId} drafts={itemDrafts} onOpen={setDraft} />}
      {editing != null && items[editing] && <EditProductModal contractId={contractId} index={editing} item={items[editing]!} line={rows[editing]?.l} termMonths={termMonths} validated={validated} withCommitments={withCommitments} onClose={() => setEditing(null)} />}
      {(adding || draft) && <AddProductsModal contractId={contractId} items={items} d={d} termMonths={termMonths} validated={validated} draft={draft} onClose={() => { setAdding(false); setDraft(null); }} />}
      {!items.length ? <p className="text-sm text-muted">Nenhum item.{canEdit ? ' Use “Inserir itens” para digitar, colar do Excel ou importar a planilha de itens do contrato.' : ''}</p> : (
        <ContractTableScroll label="Tabela de produtos e serviços" resetKey={`${view}:${search}`}>
          <table className="w-full min-w-[900px] border-separate border-spacing-0 text-left text-sm">
          <thead className="sticky top-0 z-10 bg-surface-2 text-xs text-muted"><tr>
            {canEdit && <th className="w-8 px-3 py-2"><input type="checkbox" aria-label="Selecionar todos os produtos visíveis" checked={shown.length > 0 && shown.every((r) => sel.has(r.k))} onChange={(e) => setSel(e.target.checked ? new Set([...sel, ...shown.map((r) => r.k)]) : new Set([...sel].filter((k) => !shown.some((r) => r.k === k))))} /></th>}
            <th className="w-14 px-2 py-2 font-medium">Item</th><th className="px-3 py-2 font-medium">Especificação</th><th className="px-2 py-2 font-medium">Und</th><th className="px-3 py-2 text-right font-medium">Quantidade<span className="block font-normal">Mensal para recorrência</span></th><th className="px-3 py-2 text-right font-medium">Prazo em meses</th><th className="px-3 py-2 text-right font-medium">Preço unitário mensal / único</th><th className="px-3 py-2 text-right font-medium">Valor mensal</th><th className="px-3 py-2 text-right font-medium">Valor Global</th>
            {hasNe && <><th className="px-3 py-2 text-right font-medium">Empenhado {year}</th><th className="px-3 py-2 text-right font-medium" title="Valor global menos a cobertura financeira das notas de empenho">Empenho pendente</th><th className="px-3 py-2 font-medium">Notas de empenho</th></>}
            {canEdit && <th className="w-8 px-1 py-2"><span className="sr-only">Editar</span></th>}
          </tr></thead>
          <tbody>{page.map(({ k, it, l, nes, q4, v4, pendingCents, amounts }) => (
            <tr key={k} className={clsx('align-top [&>td]:border-t [&>td]:border-line', sel.has(k) && 'bg-primary-soft')}>
              {canEdit && <td className="px-3 py-2"><input type="checkbox" aria-label={`Selecionar ${it.description}`} checked={sel.has(k)} onChange={() => toggle(k)} /></td>}
              <td className="px-2 py-2 text-muted">{it.itemNumber ?? l?.itemNumber ?? ''}</td>
              <td className="px-3 py-2 text-ink"><span className="line-clamp-2" title={it.description}>{it.description}</span><span className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">{CONTRACT_ITEM_KIND_LABELS[itemKindOf(it)]}</span></td>
              <td className="px-2 py-2 text-xs">{it.unit ?? l?.unit ?? ''}</td>
              <td className="num px-3 py-2 text-right">
                {qty(Math.round((amounts.monthlyQty ?? it.qty) * 10_000))}
                {amounts.monthlyQty != null && l && l.monthlyQty4 !== Math.round(amounts.monthlyQty * 10_000)
                  && <span className="block text-xs text-[#C2610C]">{l.monthlyQty4 ? `Controle de Empenhos: ${qty(l.monthlyQty4)} por mês. Confira.` : 'Franquia mensal não informada no Controle de Empenhos'}</span>}
              </td>
              <td className="num px-3 py-2 text-right">{amounts.monthlyQty == null ? '—' : termMonths ?? 'Pendente'}</td>
              <td className="num px-3 py-2 text-right">{price(Math.round(it.unitCents * 100))}</td>
              <td className="num px-3 py-2 text-right">{fmtBRL(amounts.monthlyCents)}</td>
              <td className="num px-3 py-2 text-right font-semibold">{fmtBRL(amounts.valueInTermCents)}</td>
              {hasNe && <>
                <td className={clsx('num px-3 py-2 text-right', nes.length ? 'font-semibold text-ink' : 'text-muted')}>{nes.length ? <>{fmtBRL(Math.round(v4 / 100))}{q4 > 0 && <span className="block text-2xs font-normal text-muted">{qty(q4)} {l?.unit}</span>}</> : '—'}</td>
                <td className={clsx('num px-3 py-2 text-right', (pendingCents ?? 0) > 0 ? 'text-[#C2610C]' : 'text-muted')}>
                  {fmtBRL(pendingCents)}
                  {l && l.balance.toCommit4 > 0 && <span className="block text-2xs font-normal text-muted">{qty(l.balance.toCommit4)} {l.unit}</span>}
                </td>
                <td className="px-3 py-2 text-xs">{!l ? <span className="text-[#C2610C]">Fora do Controle de Empenhos</span> : nes.length ? nes.map(({ c, q4: nq }) => <span key={c.id} className="block whitespace-nowrap"><b>{c.number}</b> · {c.fiscalYear}{c.carriedToYear ? `→${c.carriedToYear}` : ''} · {qty(nq)}</span>) : <span className="text-muted">—</span>}</td>
              </>}
              {canEdit && <td className="px-1 py-1.5"><button type="button" className="rounded p-1 text-muted hover:bg-surface-2 hover:text-primary" aria-label={`Editar ${it.description}`} title="Editar produto" onClick={() => setEditing(k)}><Pencil className="h-4 w-4" /></button></td>}
            </tr>
          ))}</tbody>
          </table>
        </ContractTableScroll>
      )}
      {shown.length > page.length && <div className="mt-2 flex gap-2"><Button size="sm" variant="ghost" onClick={() => setLimit((x) => x + PAGE)}>Mostrar mais {Math.min(PAGE, shown.length - page.length)}</Button><Button size="sm" variant="ghost" onClick={() => setLimit(shown.length)}>Mostrar todos ({shown.length})</Button></div>}
      {hasNe && onOpenControl && <button type="button" className="mt-2 text-xs font-semibold text-primary hover:underline" onClick={onOpenControl}>Lançar ou reforçar empenho no Controle de Empenhos</button>}
    </div>
  );
}

/**
 * Editar um produto do contrato: gera uma versão nova do cadastro e o item do Controle de Empenhos (mesma especificação)
 * acompanha: especificação, unidade, item/ARP, tipo, quantidade e valor. Com medição, quantidade e valor só por aditivo;
 * a quantidade não fica abaixo do que já foi empenhado no exercício (o servidor confere).
 */
function EditProductModal({ contractId, index, item, line, termMonths, validated, withCommitments, onClose }: { contractId: string; index: number; item: Item; line?: Line; termMonths: number | null; validated: boolean; withCommitments: boolean; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const [v, setV] = useState({ itemNumber: item.itemNumber ?? line?.itemNumber ?? '', arp: item.arpItemNumber ?? line?.arpItemNumber ?? '', description: item.description, unit: item.unit ?? line?.unit ?? '', kind: itemKindOf(item), qty: br(item.qty), price: br(item.unitCents / 100), reason: '', correction: false });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const q = parseNum(v.qty) ?? 0;
  const p = parseNum(v.price);
  const locked = validated && (itemKindOf(item) === 'recorrente' || v.kind === 'recorrente');
  const amendment = locked && !v.correction;
  const ok = v.description.trim().length >= 2 && q > 0 && p != null && p >= 0 && (!v.correction || v.reason.trim().length >= 10);
  const amounts = draftAmounts(v, termMonths);
  const save = useMutation({
    mutationFn: () => api<{ lineChanges: string[] }>(`/contracts/${contractId}/products/${index}`, { method: 'PATCH', body: { expected: item.description, description: v.description.trim(), kind: v.kind, qty: q, unitCents: Math.round(p! * 10_000) / 100, itemNumber: v.itemNumber.trim() || null, arpItemNumber: v.arp.trim() || null, unit: v.unit.trim() || null, ...(v.correction ? { correction: true } : {}), ...(v.reason.trim() ? { reason: v.reason.trim() } : {}) } }),
    onSuccess: (r) => { refresh(); toast({ tone: 'success', message: `Produto atualizado${r.lineChanges.length ? ' e Controle de Empenhos ajustado' : ''}` }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const ci = 'h-9';
  return (
    <Modal open onClose={onClose} size="lg" title="Editar produto ou serviço"
      footer={<><span className="mr-auto text-sm">{v.kind === 'recorrente' && <>Valor mensal <b className="num">{fmtBRL(amounts.monthlyCents)}</b> · </>}Valor na vigência <b className="num">{fmtBRL(amounts.valueInTermCents)}</b></span><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!ok} loading={save.isPending} onClick={() => save.mutate()}>Salvar</Button></>}>
      {locked && (
        <div className="mb-3 border border-line bg-surface-2 p-3 text-sm">
          {amendment && <p className="text-muted">Para alterar a franquia ou o preço recorrente deste contrato validado, use a aba Aditivos.</p>}
          <label className="mt-1 flex items-start gap-2"><input type="checkbox" className="mt-0.5 accent-primary" checked={v.correction} onChange={(e) => set({ correction: e.target.checked })} />
            <span><b className="text-ink">Correção de lançamento</b><span className="block text-xs text-muted">O preço ou a quantidade foram gravados errado na entrada (não é aditivo). O item do Controle de Empenhos, as NEs e as medições ainda abertas passam ao valor certo; medições atestadas ou faturadas ficam como estão. Explique o erro no motivo.</span></span></label>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <label className="text-xs text-muted">Item<Input aria-label="Item" className={ci} value={v.itemNumber} onChange={(e) => set({ itemNumber: e.target.value })} /></label>
        <label className="text-xs text-muted">ARP<Input aria-label="ARP" className={ci} value={v.arp} onChange={(e) => set({ arp: e.target.value })} /></label>
        <label className="text-xs text-muted">Und<Input aria-label="Unidade" className={ci} value={v.unit} onChange={(e) => set({ unit: e.target.value })} placeholder="UN" /></label>
        <label className="text-xs text-muted">Tipo<Select aria-label="Tipo" className={ci} value={v.kind} disabled={amendment} onChange={(e) => set({ kind: e.target.value as ContractItemKind })}>{CONTRACT_ITEM_KINDS.map((k) => <option key={k} value={k}>{CONTRACT_ITEM_KIND_LABELS[k]}</option>)}</Select></label>
        <label className="col-span-2 text-xs text-muted sm:col-span-4">Especificação<Textarea aria-label="Especificação" rows={3} value={v.description} onChange={(e) => set({ description: e.target.value })} /></label>
        <label className="col-span-1 text-xs text-muted sm:col-span-2">{v.kind === 'recorrente' ? 'Quantidade mensal' : 'Quantidade contratada'}<Input aria-label="Quantidade" inputMode="decimal" className={clsx(ci, 'num text-right', !q && 'border-danger')} value={v.qty} disabled={amendment} onChange={(e) => set({ qty: e.target.value })} /></label>
        <label className="col-span-1 text-xs text-muted sm:col-span-2">{v.kind === 'recorrente' ? 'Preço unitário mensal (R$)' : 'Valor unitário (R$)'}<Input aria-label="Valor unitário" inputMode="decimal" className={clsx(ci, 'num text-right', p == null && 'border-danger')} value={v.price} disabled={amendment} onChange={(e) => set({ price: e.target.value })} /></label>
        <label className="col-span-2 text-xs text-muted sm:col-span-4">Motivo (vai no histórico de versões)<Input aria-label="Motivo" className={ci} value={v.reason} onChange={(e) => set({ reason: e.target.value })} placeholder={v.correction ? 'Ex.: preço gravado dividido por 12; edital: R$ 330,96 por unidade/mês' : 'Ex.: correção da especificação conforme ARP'} /></label>
      </div>
      {withCommitments && (line
        ? <p className="mt-3 text-xs text-muted">O item {line.itemNumber} do Controle de Empenhos acompanha a mudança. As NEs já lançadas mantêm o preço da emissão. Se o item já tiver medição, quantidade e valor mudam só por aditivo ou reajuste.</p>
        : <p className="mt-3 text-xs text-[#C2610C]">Este produto ainda não está no Controle de Empenhos: ao salvar, ele entra lá com os dados acima.</p>)}
    </Modal>
  );
}

type Draft = { on: boolean; itemNumber: string; arp: string; description: string; unit: string; kind: ContractItemKind; qty: string; price: string; sourceLineId?: string; sourceTermQty4?: number; missingSourceFranchise?: boolean; /** página de origem no documento (importação pela IA) */ page?: number };
const draftAmounts = (r: Pick<Draft, 'qty' | 'price' | 'kind'>, termMonths: number | null) =>
  contractItemAmounts({ qty: parseNum(r.qty) ?? 0, unitCents: Math.round((parseNum(r.price) ?? 0) * 10_000) / 100, kind: r.kind }, termMonths);

const KIND_OF_CLASS = { recorrente: 'recorrente', fornecimento: 'venda', demanda: 'consumo' } as const;
const br = (n: number | null | undefined) => (n == null ? '' : String(n).replace('.', ','));
const kindOf = (t: string, fallback: ContractItemKind): ContractItemKind => { const x = norm(t); return x.startsWith('rec') ? 'recorrente' : x.startsWith('vend') || x.startsWith('forn') || x === 'capex' ? 'venda' : x.startsWith('cons') || x.startsWith('serv') || x.startsWith('dem') || x === 'opex' ? 'consumo' : fallback; };

/**
 * Lê linhas coladas do Excel (tabulação) ou de uma planilha: com cabeçalho, as colunas são achadas pelo nome
 * (item/SEED/órgão, ARP, especificação/descrição, und, qtd, valor unitário, tipo); sem cabeçalho, na ordem
 * Item · Especificação · Und · Qtd · Valor unitário · Tipo. Linha sem especificação ou sem quantidade é ignorada.
 */
function parseRows(raw: unknown[][], fallback: ContractItemKind): Draft[] {
  const rows = raw.filter((r) => r.some((c) => String(c ?? '').trim()));
  const hi = rows.findIndex((r) => r.some((c) => /^(especificac|descric|produto|servico)/.test(norm(c))));
  const head = hi >= 0 ? rows[hi]!.map(norm) : null;
  const find = (p: (h: string) => boolean) => (head ? head.findIndex(p) : -1);
  const col = head ? {
    item: find((h) => h.includes('seed') || h.includes('orgao') || h === 'item' || h.startsWith('item do') || h === 'n' || h === 'nº' || h === 'no'), arp: find((h) => h.includes('arp')),
    desc: find((h) => /^(especificac|descric|produto|servico)/.test(h)), unit: find((h) => h === 'und' || h === 'un' || h.startsWith('unidade')),
    monthly: find((h) => /^(quantidade mensal|qtd mensal|qtde mensal|franquia mensal)/.test(h)),
    term: find((h) => /^(quantidade|qtd|qtde) (na vigencia|total|contratada)/.test(h)),
    qty: find((h) => h === 'qtd' || h.startsWith('qtde') || h.startsWith('quant')), price: find((h) => h.startsWith('valor unit') || h.includes('unitario') || h === 'preco' || h.startsWith('preco unit')), kind: find((h) => h.startsWith('tipo') || h.startsWith('natureza') || h.includes('capex')),
  } : { item: 0, arp: -1, desc: 1, unit: 2, qty: 3, price: 4, kind: 5, monthly: -1, term: -1 };
  const cell = (r: unknown[], i: number) => (i >= 0 ? r[i] : undefined);
  const txt = (r: unknown[], i: number) => String(cell(r, i) ?? '').replace(/\s+/g, ' ').trim();
  return rows.slice(hi + 1).flatMap((r) => {
    const description = txt(r, col.desc);
    const kind = kindOf(txt(r, col.kind), fallback);
    const q = num(cell(r, kind === 'recorrente' ? col.monthly : col.term >= 0 ? col.term : col.qty));
    const term = num(cell(r, col.term));
    if (description.length < 2 || (kind !== 'recorrente' && (!q || q <= 0))) return [];
    return [{ on: true, itemNumber: txt(r, col.item), arp: txt(r, col.arp), description, unit: txt(r, col.unit), kind, qty: br(q), price: br(num(cell(r, col.price)) ?? null), sourceTermQty4: term && term > 0 ? Math.round(term * 10_000) : undefined }];
  });
}

/** Inserir produtos e serviços: digitar, colar do Excel, importar planilha ou trazer do Controle de Empenhos. Gera uma versão nova. */
function AddProductsModal({ contractId, items, d, termMonths, validated, draft, onClose }: { contractId: string; items: Item[]; d: Data | undefined; termMonths: number | null; validated: boolean; /** importação preparada pela IA */ draft?: ImportDraft | null; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const resolve = useResolveDraft(contractId);
  const blank = (): Draft => ({ on: true, itemNumber: '', arp: '', description: '', unit: '', kind: 'consumo', qty: '1', price: '' });
  const existing0 = useMemo(() => new Set(items.map((i) => normDesc(i.description))), [items]);
  const [rows, setRows] = useState<Draft[]>(() => {
    if (!draft) return [blank()];
    const seen = new Set(existing0);
    return draft.rows.map((r) => {
      const desc = String(r.especificacao ?? '');
      const dup = seen.has(normDesc(desc)); seen.add(normDesc(desc));
      return { on: !dup, itemNumber: String(r.item ?? ''), arp: String(r.arp ?? ''), description: desc, unit: String(r.unidade ?? ''), kind: (['venda', 'consumo', 'recorrente'].includes(String(r.tipo)) ? r.tipo : 'consumo') as ContractItemKind, qty: br(Number(r.tipo === 'recorrente' ? r.quantidade_mensal : r.quantidade) || null), sourceTermQty4: r.quantidade_na_vigencia == null ? undefined : Math.round(Number(r.quantidade_na_vigencia) * 10_000), price: br(r.valor_unitario == null ? null : Number(r.valor_unitario)), page: typeof r.pagina === 'number' ? r.pagina : undefined };
    });
  });
  const [mode, setMode] = useState<'grid' | 'paste'>('grid');
  const [pasted, setPasted] = useState('');
  const [reason, setReason] = useState('');
  const [defKind, setDefKind] = useState<ContractItemKind>('consumo');
  const [limit, setLimit] = useState(PAGE);
  const file = useRef<HTMLInputElement>(null);
  const existing = useMemo(() => new Set(items.map((i) => normDesc(i.description))), [items]);
  const add = (xs: Draft[], from: string) => {
    if (!xs.length) { toast({ tone: 'error', message: `Nenhum item encontrado em ${from}.` }); return; }
    // duplicado com o contrato ou dentro do lote: entra desmarcado, para conferir
    const seen = new Set(existing);
    const marked = xs.map((x) => { const k = normDesc(x.description); const dup = seen.has(k); seen.add(k); return { ...x, on: !dup }; });
    setRows((cur) => [...cur.filter((r) => r.description.trim()), ...marked]);
    setMode('grid');
    toast({ tone: 'success', message: `${xs.length} linha(s) lidas de ${from}${marked.some((x) => !x.on) ? ` (${marked.filter((x) => !x.on).length} repetida(s) desmarcada(s))` : ''}` });
  };
  const fromPaste = () => add(parseRows(pasted.split(/\r?\n/).map((l) => (l.includes('\t') ? l.split('\t') : l.split(';'))), defKind), 'o texto colado');
  const fromFile = async (f: File) => {
    try {
      let raw: unknown[][];
      if (/\.xlsx$/i.test(f.name)) { const { default: readXlsxFile } = await import('read-excel-file'); raw = (await readXlsxFile(f)) as unknown[][]; }
      else { const t = (await f.text()).replace(/^﻿/, ''); const sep = (t.split(/\r?\n/)[0] ?? '').includes(';') ? ';' : t.includes('\t') ? '\t' : ','; raw = t.split(/\r?\n/).map((l) => l.split(sep).map((c) => c.replace(/^"|"$/g, ''))); }
      add(parseRows(raw, defKind), f.name);
    } catch (e) { toast({ tone: 'error', message: errMsg(e) }); }
  };
  const fromControl = (d?.lines ?? []).filter((l) => !existing.has(normDesc(l.description)) && !rows.some((r) => normDesc(r.description) === normDesc(l.description)));
  const bring = () => add(fromControl.map((l) => ({ on: true, itemNumber: l.itemNumber, arp: l.arpItemNumber ?? '', description: l.description, unit: l.unit, kind: KIND_OF_CLASS[l.classification] as ContractItemKind, qty: br(l.classification === 'recorrente' ? (l.monthlyQty4 ? l.monthlyQty4 / 10_000 : null) : l.balance.contracted4 / 10_000), price: br(l.price4 / 10_000), sourceLineId: l.id, sourceTermQty4: l.balance.contracted4, missingSourceFranchise: l.classification === 'recorrente' && !l.monthlyQty4 })), 'Controle de Empenhos');
  const set = (i: number, p: Partial<Draft>) => setRows((xs) => xs.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const valid = rows.filter((r) => r.on && r.description.trim().length >= 2);
  const needsReason = validated && valid.some((r) => r.missingSourceFranchise);
  const bad = valid.filter((r) => {
    const quantity = parseNum(r.qty);
    const unitPrice = parseNum(r.price);
    return quantity == null || quantity <= 0 || Math.round(quantity * 10_000) / 10_000 !== quantity
      || unitPrice == null || unitPrice < 0 || Math.round(unitPrice * 10_000) / 10_000 !== unitPrice;
  });
  const save = useMutation({
    mutationFn: () => api<{ added: number }>(`/contracts/${contractId}/products/add`, { method: 'POST', body: { items: valid.map((r) => ({ description: r.description.trim(), kind: r.kind, qty: parseNum(r.qty)!, unitCents: Math.round(parseNum(r.price)! * 10_000) / 100, sourceLineId: r.sourceLineId, itemNumber: r.itemNumber.trim() || null, arpItemNumber: r.arp.trim() || null, unit: r.unit.trim() || null })), ...(needsReason ? { reason: reason.trim() } : {}) } }),
    onSuccess: (r) => { refresh(); if (draft) resolve.mutate({ id: draft.id, status: 'confirmado', result: { added: r.added } }); toast({ tone: 'success', message: `${r.added} produto(s) incluído(s) no contrato` }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const ci = 'h-8 px-1.5 text-xs';
  return (
    <Modal open onClose={onClose} size="xl" title={draft ? `Conferir itens preparados pela IA${draft.documentName ? ` · ${draft.documentName}` : ''}` : 'Inserir itens do contrato'}
      footer={<><span className="mr-auto text-sm">{valid.length} item(ns){bad.length ? <span className="ml-2 text-danger">{bad.length} com quantidade ou preço pendente ou inválido</span> : null}</span><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!valid.length || bad.length > 0 || (needsReason && reason.trim().length < 5)} loading={save.isPending} onClick={() => save.mutate()}>Inserir {valid.length || ''} item(ns)</Button></>}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button size="sm" variant={mode === 'grid' ? 'primary' : 'ghost'} onClick={() => setMode('grid')}>Digitar</Button>
        <Button size="sm" variant={mode === 'paste' ? 'primary' : 'ghost'} icon={<ClipboardPaste className="h-4 w-4" />} onClick={() => setMode('paste')}>Colar do Excel</Button>
        <Button size="sm" variant="ghost" icon={<FileSpreadsheet className="h-4 w-4" />} onClick={() => file.current?.click()}>Importar planilha</Button>
        <input ref={file} type="file" accept=".xlsx,.csv,.txt" className="hidden" aria-label="Planilha de itens" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void fromFile(f); }} />
        {fromControl.length > 0 && <Button size="sm" variant="ghost" onClick={bring}>Trazer {fromControl.length} do Controle de Empenhos</Button>}
        <span className="ml-auto flex items-center gap-1.5 text-xs text-muted">Tipo quando não vier na planilha <Select aria-label="Tipo padrão" className="h-8 w-36" value={defKind} onChange={(e) => setDefKind(e.target.value as ContractItemKind)}>{CONTRACT_ITEM_KINDS.map((k) => <option key={k} value={k}>{CONTRACT_ITEM_KIND_LABELS[k]}</option>)}</Select></span>
      </div>
      {needsReason && <label className="mb-3 block text-sm text-muted">
        Motivo e referência do contrato ou aditivo
        <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
      </label>}
      {draft?.notes && <div className="mb-2"><Notice tone="warning">Observação da IA: {draft.notes}</Notice></div>}
      {draft && <p className="mb-2 text-xs text-muted">Linhas lidas pela IA{draft.documentName ? ` em “${draft.documentName}”` : ''}. Confira com o documento (a página de origem aparece embaixo da especificação), corrija o que precisar e confirme. Nada foi gravado ainda.</p>}
      {mode === 'paste' ? (
        <div>
          <p className="mb-1 text-sm text-muted">Copie as linhas no Excel (com o cabeçalho, se tiver) e cole aqui. Sem cabeçalho, a ordem é: <b>Item · Especificação · Und · Qtd · Valor unitário · Tipo</b>. Para identificar uma franquia no arquivo, use o cabeçalho <b>Quantidade mensal</b>.</p>
          <Textarea aria-label="Linhas coladas" rows={12} className="font-mono text-xs" value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={'ITEM\tESPECIFICAÇÃO\tUND\tQTD\tVALOR UNITÁRIO\n30\tServiço de Manutenção…\tUNIDADE\t12\t344,07'} />
          <div className="mt-2 flex justify-end"><Button variant="primary" disabled={!pasted.trim()} onClick={fromPaste}>Ler linhas coladas</Button></div>
        </div>
      ) : (
        <>
          {rows.some((r) => !r.on) && <div className="mb-2"><Notice tone="warning">Linhas desmarcadas já estão no contrato (ou repetidas no lote). Marque se quiser incluir mesmo assim.</Notice></div>}
          <div className="max-h-[52vh] overflow-auto border border-line">
            <table className="w-full min-w-[980px] text-sm">
              <thead className="sticky top-0 z-10 bg-surface-2 text-left text-xs text-muted"><tr><th className="w-8 px-2 py-1.5" /><th className="w-16 px-1 py-1.5">Item</th><th className="w-14 px-1 py-1.5">ARP</th><th className="px-1 py-1.5">Especificação</th><th className="w-20 px-1 py-1.5">Und</th><th className="w-32 px-1 py-1.5">Tipo</th><th className="w-24 px-1 py-1.5 text-right">Quantidade</th><th className="w-28 px-1 py-1.5 text-right">Preço unitário (R$)</th><th className="w-52 px-1 py-1.5 text-right">Conferência dos valores</th><th className="w-8" /></tr></thead>
              <tbody>{rows.slice(0, limit).map((r, i) => {
                const recurring = r.kind === 'recorrente';
                const missing = recurring && !(parseNum(r.qty) ?? 0);
                const amounts = draftAmounts(r, termMonths);
                const suggest = missing ? suggestMonthlyQty(r.sourceTermQty4, termMonths) : null;
                return (
                <tr key={i} className={clsx('border-t border-line', !r.on && 'opacity-60')}>
                  <td className="px-2 py-1"><input type="checkbox" aria-label={`Incluir linha ${i + 1}`} checked={r.on} onChange={(e) => set(i, { on: e.target.checked })} /></td>
                  <td className="px-1 py-1"><Input aria-label={`Item ${i + 1}`} className={ci} value={r.itemNumber} onChange={(e) => set(i, { itemNumber: e.target.value })} /></td>
                  <td className="px-1 py-1"><Input aria-label={`ARP ${i + 1}`} className={ci} value={r.arp} onChange={(e) => set(i, { arp: e.target.value })} /></td>
                  <td className="px-1 py-1"><Input aria-label={`Especificação ${i + 1}`} className={ci} value={r.description} disabled={!!r.sourceLineId} onChange={(e) => set(i, { description: e.target.value })} placeholder="Ex.: Instalação e Configuração de ONU" title={r.description} />{r.page ? <span className="text-2xs text-muted">pág. {r.page} do documento</span> : null}</td>
                  <td className="px-1 py-1"><Input aria-label={`Und ${i + 1}`} className={ci} value={r.unit} disabled={!!r.sourceLineId} onChange={(e) => set(i, { unit: e.target.value })} placeholder="UN" /></td>
                  <td className="px-1 py-1"><Select aria-label={`Tipo ${i + 1}`} className={ci} value={r.kind} disabled={!!r.sourceLineId} onChange={(e) => set(i, { kind: e.target.value as ContractItemKind })}>{CONTRACT_ITEM_KINDS.map((k) => <option key={k} value={k}>{CONTRACT_ITEM_KIND_LABELS[k]}</option>)}</Select></td>
                  <td className="px-1 py-1"><Input aria-label={`${recurring ? 'Quantidade mensal (franquia)' : 'Quantidade na vigência'} ${i + 1}`} inputMode="decimal" className={clsx(ci, 'num text-right', r.on && !(parseNum(r.qty) ?? 0) && 'border-danger')} value={r.qty} onChange={(e) => set(i, { qty: e.target.value })} title={recurring ? 'Quantidade mensal (franquia)' : undefined} />
                     {recurring && <span className="block text-xs text-muted">Quantidade mensal (franquia)</span>}
                     {missing && <span className="block text-xs text-danger">Franquia mensal não informada</span>}
                     {suggest != null && <Button size="sm" onClick={() => set(i, { qty: br(suggest) })}>
                       Confirmar {br(suggest)}/mês se uniforme ({qty(r.sourceTermQty4!)} ÷ {termMonths} meses)
                     </Button>}
                   </td>
                  <td className="px-1 py-1"><Input aria-label={`${recurring ? 'Preço unitário mensal' : 'Preço unitário'} ${i + 1}`} inputMode="decimal" className={clsx(ci, 'num text-right', r.on && r.description.trim() && parseNum(r.price) == null && 'border-danger')} value={r.price} onChange={(e) => set(i, { price: e.target.value })} placeholder="0,00" /></td>
                  <td className="num px-1 py-1 text-right text-xs">
                     {recurring && <>
                       <div>Preço unitário mensal {parseNum(r.price) == null ? '—' : price(Math.round(parseNum(r.price)! * 10_000))}</div>
                       <div>Prazo em meses {termMonths ?? 'Pendente'}</div>
                       <div>Valor mensal {missing || parseNum(r.price) == null ? '—' : fmtBRL(amounts.monthlyCents)}</div>
                     </>}
                     <div>Quantidade na vigência {amounts.quantityInTerm == null || missing ? (r.sourceTermQty4 == null ? '—' : qty(r.sourceTermQty4)) : qty(Math.round(amounts.quantityInTerm * 10_000))}</div>
                     {r.sourceTermQty4 != null && !missing && amounts.quantityInTerm != null && Math.round(amounts.quantityInTerm * 10_000) !== r.sourceTermQty4
                       && <div className="text-[#C2610C]">Origem: {qty(r.sourceTermQty4)} na vigência. Confira.</div>}
                     <div>Valor na vigência {missing || parseNum(r.price) == null ? '—' : fmtBRL(amounts.valueInTermCents)}</div>
                   </td>
                  <td className="px-1 py-1"><button type="button" className="p-1 text-muted hover:text-danger" aria-label={`Tirar linha ${i + 1}`} onClick={() => setRows((xs) => (xs.length > 1 ? xs.filter((_, k) => k !== i) : [blank()]))}><Trash2 className="h-4 w-4" /></button></td>
                </tr>
              ); })}</tbody>
            </table>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" icon={<Plus className="h-4 w-4" />} onClick={() => setRows((xs) => [...xs, blank()])}>Adicionar linha</Button>
            {rows.length > limit && <Button size="sm" variant="ghost" onClick={() => setLimit((x) => x + PAGE)}>Mostrar mais {Math.min(PAGE, rows.length - limit)} de {rows.length}</Button>}
          </div>
          <p className="mt-2 text-xs text-muted">Recorrente: quantidade e valor mensais. Venda e consumo: quantidade contratada e valor unitário. Item e ARP são os números do órgão; eles vão para o Controle de Empenhos.</p>
        </>
      )}
    </Modal>
  );
}
