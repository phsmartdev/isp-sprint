/** Oportunidade de cliente com Controle de Empenhos: escolher os itens do contrato que a venda vai consumir (reserva o saldo, como a Ata). */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fromQ4 } from '@isp/domain';
import { api } from '../lib/api';
import { fmtBRL } from '../lib/format';
import type { Opportunity } from '../lib/types';
import { FormField, Input, Select } from '../components/ui/primitives';
import { useToast } from '../components/ui/overlay';
import { errMsg } from './contracts/shared';

type NeOpt = { commitmentItemId: string; commitmentId: string; number: string; fiscalYear: number; issuedOn: string; balance4: number };
type Line = { id: string; itemNumber: string | null; description: string; unit: string; price4: number; available4: number; commitments?: NeOpt[] };
type Ctr = { id: string; code: number; number: string; object: string; lines: Line[] };
type Res = { contracts: Ctr[]; reserved: { contractId: string; lineId: string; qty4: number; status: string; commitmentItemId?: string | null }[]; locked: boolean };

type Product = { id: string; description: string; qtyMilli: number; /** nº do item lançado na proposta: casa com o nº do item do contrato (ADR-150) */ itemCode?: string | null };
/** especificação comparável: sem acento, caixa, pontuação e o nº do item na frente ("13 · …") */
const key = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^\s*\d+\s*[·.\-–:)]\s*/, '').replace(/[^a-z0-9]+/g, '');
/** sem o que vem entre parênteses ((7,5), (12,5)…): o mesmo item com e sem a observação */
const bare = (v: string) => key(v.replace(/\([^)]*\)/g, ' '));
const num = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const parse = (s: string) => { const n = Number(s.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };

export function ContractItemsBox({ opp, always = false }: { opp: Opportunity; /** consumo de contrato: mostra a seção mesmo sem contrato com itens */ always?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['opp-contract-items', opp.id], queryFn: () => api<Res>(`/opportunities/${opp.id}/contract-items`) });
  const [contractId, setContractId] = useState('');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [ne, setNe] = useState<Record<string, string>>({});
  const [shown, setShown] = useState<string[]>([]);
  // mudança feita pela pessoa: salva sozinho (os itens vão para Produtos logo após a seleção)
  const [dirty, setDirty] = useState(0);
  const [filter, setFilter] = useState('');
  // produtos já lançados na negociação que viram itens do contrato (saem e voltam com o preço do contrato)
  const [replaceIds, setReplaceIds] = useState<string[]>([]);
  const prodQ = useQuery({ queryKey: ['opportunity-items', opp.id], queryFn: () => api<{ items: Product[] }>(`/opportunities/${opp.id}/items`) });
  useEffect(() => {
    if (!q.data || dirty) return;
    const r = q.data.reserved;
    setContractId(r[0]?.contractId ?? (q.data.contracts.length === 1 ? q.data.contracts[0]!.id : ''));
    setQty(Object.fromEntries(r.map((x) => [x.lineId, num(fromQ4(x.qty4))])));
    setNe(Object.fromEntries(r.filter((x) => x.commitmentItemId).map((x) => [x.lineId, x.commitmentItemId!])));
    setShown(r.map((x) => x.lineId));
  }, [q.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const ctr = q.data?.contracts.find((c) => c.id === contractId);
  const lines = ctr?.lines ?? [];
  const picked = lines.filter((l) => shown.includes(l.id));
  const total = useMemo(() => picked.reduce((a, l) => { const n = parse(qty[l.id] ?? ''); return a + (n > 0 ? Math.round((n * l.price4) / 100) : 0); }, 0), [picked, qty]);
  const invalid = picked.some((l) => (qty[l.id] ?? '').trim() && Number.isNaN(parse(qty[l.id]!)));
  const save = useMutation({
    mutationFn: (_token: number) => {
      const body = picked.map((l) => ({ lineId: l.id, qty: parse(qty[l.id] ?? ''), commitmentItemId: ne[l.id] || null })).filter((x) => x.qty > 0);
      return api(`/opportunities/${opp.id}/contract-items`, { method: 'PUT', body: { contractId: contractId || null, lines: body, replaceItemIds: replaceIds } });
    },
    onSuccess: (_r, token) => {
      // mudança feita durante o salvamento continua pendente e salva de novo
      setDirty((d) => (d === token ? 0 : d));
      setReplaceIds([]);
      for (const k of [['opp-contract-items', opp.id], ['opportunity', opp.id], ['opportunity-items', opp.id], ['opportunity-economics', opp.id]]) qc.invalidateQueries({ queryKey: k });
      qc.invalidateQueries({ predicate: (x) => JSON.stringify(x.queryKey).includes(opp.id) && x.queryKey[0] !== 'opp-contract-items' });
    },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  useEffect(() => {
    if (!dirty || invalid || q.data?.locked) return;
    const t = setTimeout(() => save.mutate(dirty), 700);
    return () => clearTimeout(t);
  }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  const touch = () => setDirty((x) => x + 1);
  // ao marcar: 100% do que dá para consumir — o saldo da NE quando há uma só com saldo, senão o disponível no contrato
  const neWithBalance = (l: Line) => (l.commitments ?? []).filter((c) => c.balance4 > 0);
  const fullOf = (l: Line, neId?: string) => { const c = (l.commitments ?? []).find((x) => x.commitmentItemId === neId); return Math.max(0, c ? Math.min(c.balance4, l.available4) : l.available4); };
  const pick = (ls: Line[]) => {
    const add = ls.filter((l) => !shown.includes(l.id) && l.available4 > 0);
    if (!add.length) return;
    const nes = Object.fromEntries(add.map((l) => [l.id, neWithBalance(l).length === 1 ? neWithBalance(l)[0]!.commitmentItemId : ne[l.id] ?? '']));
    setShown((s) => [...s, ...add.map((l) => l.id)]);
    setNe((s) => ({ ...s, ...Object.fromEntries(Object.entries(nes).filter(([, v]) => v)) }));
    setQty((s) => ({ ...s, ...Object.fromEntries(add.map((l) => [l.id, num(fromQ4(fullOf(l, nes[l.id])))])) }));
    touch();
  };
  const unpick = (ids: string[]) => {
    setShown((s) => s.filter((x) => !ids.includes(x)));
    setQty((s) => { const n = { ...s }; for (const id of ids) delete n[id]; return n; });
    setNe((s) => { const n = { ...s }; for (const id of ids) delete n[id]; return n; });
    touch();
  };
  // vincular os produtos já lançados: cada um casa com o item do contrato de mesma especificação (ou nº do item)
  const synced = new Set((((opp.custom as Record<string, unknown> | null)?._produtos_do_contrato as string[] | undefined) ?? []).map((x) => x.trim().toLowerCase()));
  const manual = (prodQ.data?.items ?? []).filter((p) => !synced.has(p.description.trim().toLowerCase()));
  // casa o produto com o item do contrato: mesma especificação; sem o que vem entre parênteses; nº do item na frente; ou
  // uma especificação contida na outra (quando só um item bate)
  const matchOf = (p: Product, ls: Line[]) => {
    const k = key(p.description), b = bare(p.description);
    const lead = /^\s*(\d+)\s*[·.\-–:)]/.exec(p.description)?.[1];
    const one = (xs: Line[]) => (xs.length === 1 ? xs[0] : undefined);
    // o nº do item digitado na proposta vem primeiro: é ele que baixa do saldo empenhado do mesmo item do contrato
    const code = p.itemCode?.trim().replace(/^0+(?=\d)/, '');
    const byCode = code ? ls.find((x) => (x.itemNumber ?? '').trim().replace(/^0+(?=\d)/, '') === code) : undefined;
    return byCode ?? ls.find((l) => key(l.description) === k) ?? one(ls.filter((l) => bare(l.description) === b)) ?? (lead ? ls.find((x) => x.itemNumber === lead) : undefined)
      ?? (b.length >= 12 ? one(ls.filter((l) => { const lb = bare(l.description); return lb.length >= 12 && (lb.includes(b) || b.includes(lb)); })) : undefined);
  };
  const linkPairs = (hits: { p: Product; l: Line }[]) => {
    setShown((s) => [...new Set([...s, ...hits.map((h) => h.l.id)])]);
    setQty((s) => ({ ...s, ...Object.fromEntries(hits.map(({ p, l }) => [l.id, num(Math.min(p.qtyMilli / 1000, fromQ4(l.available4)))])) }));
    setNe((s) => ({ ...s, ...Object.fromEntries(hits.flatMap(({ l }) => { const w = neWithBalance(l); return w.length === 1 && !s[l.id] ? [[l.id, w[0]!.commitmentItemId]] : []; })) }));
    setReplaceIds((s) => [...new Set([...s, ...hits.map((h) => h.p.id)])]);
    touch();
  };
  const linkProducts = () => {
    const ls = (q.data?.contracts.find((c) => c.id === contractId)?.lines ?? []).filter((l) => l.available4 > 0);
    const hits: { p: Product; l: Line }[] = [], miss: Product[] = [];
    for (const p of manual) {
      const l = matchOf(p, ls.filter((x) => !hits.some((h) => h.l.id === x.id)));
      if (l) hits.push({ p, l }); else miss.push(p);
    }
    if (!hits.length) { toast({ tone: 'error', message: 'Nenhum produto da negociação bate com os itens deste contrato. Escolha o item de cada produto na lista abaixo.' }); return; }
    linkPairs(hits);
    toast({ tone: 'success', message: `${hits.length} produto(s) vinculado(s) ao contrato${miss.length ? `; ${miss.length} sem item correspondente: escolha o item na lista "Produtos sem item do contrato"` : ''}` });
  };
  if (!q.data) return null;
  if (!q.data.contracts.length && !q.data.reserved.length) {
    if (!always) return null;
    const legacy = typeof opp.custom?.objeto_item === 'string' ? opp.custom.objeto_item : null;
    return (
      <section className="mt-4 border border-line bg-surface-2 p-3" aria-labelledby="ci-h">
        <h3 id="ci-h" className="text-sm font-bold text-ink">Itens do contrato a consumir</h3>
        <p className="mt-1 text-sm text-muted">Este cliente ainda não tem contrato ativo com itens cadastrados. Cadastre os itens no contrato (Gestão de Contratos → Controle de Empenhos) para escolher daqui o que esta venda consome.</p>
        {legacy && <p className="mt-2 whitespace-pre-line text-sm text-text"><span className="block text-xs text-muted">Registrado antes:</span>{legacy}</p>}
      </section>
    );
  }
  const locked = q.data.locked;
  const selectable = lines.filter((l) => l.available4 > 0);
  const allOn = selectable.length > 0 && selectable.every((l) => shown.includes(l.id));
  const visible = lines.filter((l) => !filter.trim() || `${l.itemNumber ?? ''} ${l.description}`.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <section className="mt-4 rounded-md border border-[#0E7490]/40 bg-surface-2 p-3" aria-labelledby="ci-h">
      <h3 id="ci-h" className="text-sm font-bold text-ink">{always ? 'Itens do contrato a consumir' : 'Itens do contrato (empenho)'}</h3>
      <p className="mt-1 text-xs text-muted">{locked ? 'Venda encerrada: os itens abaixo já foram lançados no Controle de Empenhos do contrato.' : 'Marque os itens que esta venda consome (ou todos). Cada item entra com 100% do saldo disponível (da NE, quando há uma só) e vai na hora para Produtos; ajuste a quantidade ou a NE se precisar.'}</p>
      <div className="mt-2 space-y-2">
        <FormField label="Contrato" htmlFor="ci-c"><Select id="ci-c" value={contractId} disabled={locked} onChange={(e) => { setContractId(e.target.value); setShown([]); setQty({}); setNe({}); touch(); }}><option value="">Não usar itens de contrato</option>{q.data.contracts.map((c) => <option key={c.id} value={c.id}>{c.number} · {c.object.slice(0, 60)}</option>)}</Select></FormField>
        {ctr && (
          <>
            {!locked && (
              <div className="flex flex-wrap items-center gap-2 border-b border-line pb-2">
                <label className="flex items-center gap-2 text-sm font-semibold text-ink"><input type="checkbox" aria-label="Selecionar todos os itens do contrato" checked={allOn} disabled={!selectable.length} onChange={(e) => (e.target.checked ? pick(selectable) : unpick(selectable.map((l) => l.id)))} />Selecionar todos ({selectable.length})</label>
                {manual.length > 0 && <button type="button" className="rounded-sm border border-[#0E7490]/50 px-2 py-1 text-xs font-semibold text-[#0E7490] hover:bg-[#0E7490]/10" title="Casa cada produto já lançado na negociação com o item do contrato de mesma especificação e usa a quantidade dele" onClick={linkProducts}>Vincular os {manual.length} produto(s) da negociação</button>}
                {lines.length > 6 && <Input aria-label="Filtrar itens" className="h-8 min-w-[120px] flex-1" placeholder="Filtrar itens…" value={filter} onChange={(e) => setFilter(e.target.value)} />}
              </div>
            )}
            <ul className="max-h-[60vh] space-y-1.5 overflow-auto pr-1">
              {(locked ? picked : visible).map((l) => {
                const on = shown.includes(l.id);
                return (
                  <li key={l.id} className={on ? 'border border-[#0E7490]/40 bg-surface p-2' : 'border border-transparent px-2 py-1'}>
                    <label className="flex items-start gap-2 text-sm text-ink">
                      {!locked && <input type="checkbox" className="mt-0.5" aria-label={`Consumir ${l.description}`} checked={on} disabled={!on && l.available4 <= 0} onChange={(e) => (e.target.checked ? pick([l]) : unpick([l.id]))} />}
                      <span className="min-w-0 flex-1"><span className="line-clamp-2">{l.itemNumber ? <span className="text-muted">{l.itemNumber} · </span> : null}{l.description}</span><span className="block text-xs text-muted">{fmtBRL(Math.round(l.price4 / 100))} / {l.unit} · disponível <strong className="text-ink">{num(fromQ4(l.available4))} {l.unit}</strong></span></span>
                    </label>
                    {on && (
                      <div className="mt-1.5 flex flex-wrap items-end gap-2 pl-6">
                        <FormField label="Empenho (NE)" htmlFor={`ci-ne-${l.id}`} className="min-w-[150px] flex-1">
                          <Select id={`ci-ne-${l.id}`} disabled={locked} value={ne[l.id] ?? ''} onChange={(e) => { const v = e.target.value; setNe((s) => ({ ...s, [l.id]: v })); setQty((s) => ({ ...s, [l.id]: num(fromQ4(fullOf(l, v))) })); touch(); }}>
                            <option value="">{l.commitments?.length ? 'Regra do contrato (mais antigo)' : 'Sem empenho para este item'}</option>
                            {(l.commitments ?? []).map((c) => <option key={c.commitmentItemId} value={c.commitmentItemId} disabled={c.balance4 <= 0}>{c.number} · saldo {num(fromQ4(c.balance4))} {l.unit}</option>)}
                          </Select>
                        </FormField>
                        <FormField label="Quantidade" htmlFor={`ci-q-${l.id}`} className="w-24"><Input id={`ci-q-${l.id}`} aria-label={`Quantidade de ${l.description}`} className="text-right" inputMode="decimal" disabled={locked} value={qty[l.id] ?? ''} onChange={(e) => { setQty((s) => ({ ...s, [l.id]: e.target.value })); touch(); }} /></FormField>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {ctr && !locked && manual.filter((p) => !replaceIds.includes(p.id)).length > 0 && (
          <div className="rounded-sm border border-[#C2610C]/40 bg-[#C2610C]/5 p-2">
            <p className="text-xs font-semibold text-ink">Produtos sem item do contrato ({manual.filter((p) => !replaceIds.includes(p.id)).length}) — não entram no consumo nem na medição</p>
            <ul className="mt-1 space-y-1">{manual.filter((p) => !replaceIds.includes(p.id)).map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="min-w-0 flex-1 truncate" title={p.description}>{p.description} · {num(p.qtyMilli / 1000)}</span>
                <Select aria-label={`Item do contrato para ${p.description}`} className="h-7 max-w-[320px] text-xs" value="" onChange={(e) => { const l = lines.find((x) => x.id === e.target.value); if (l) linkPairs([{ p, l }]); }}>
                  <option value="">Vincular ao item…</option>
                  {lines.filter((l) => l.available4 > 0 && !shown.includes(l.id)).map((l) => <option key={l.id} value={l.id}>{l.itemNumber ? `${l.itemNumber} · ` : ''}{l.description.slice(0, 90)}</option>)}
                </Select>
              </li>
            ))}</ul>
          </div>
        )}
        {ctr && <p className="text-sm text-text">{picked.length} item(ns) · total <strong>{fmtBRL(total)}</strong> · <Link className="link" to={`/contracts/${ctr.id}`}>abrir contrato</Link></p>}
        {!locked && <p className="text-xs text-muted" aria-live="polite">{invalid ? 'Quantidade inválida: corrija para salvar.' : save.isPending || dirty ? 'Salvando e atualizando Produtos…' : 'Salvo: os itens marcados estão em Produtos da negociação, com o saldo reservado.'}</p>}
      </div>
    </section>
  );
}
