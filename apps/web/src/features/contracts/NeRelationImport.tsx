/**
 * Importação da "relação de itens" por NE (ADR-086), no formato da planilha do órgão:
 * Nº do empenho · Código do item do empenho · Item da SEED (órgão) · Item da ARP · Especificação · Und · Valor unitário · Qtd · Total · Saldo · Total.
 * Cada linha casa com um item do contrato (item do órgão + ARP, depois especificação, depois só o número do item). O que ficar
 * fora aparece para relacionar com um item existente ou incluir nos itens do contrato. QTD − SALDO vira o consumo já feito.
 */
import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import clsx from 'clsx';
import { LINE_CLASSES, LINE_CLASS_LABELS, type LineClass } from '@isp/domain';
import { api } from '../../lib/api';
import { Button, Chip, FormField, Input, Notice, Select } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from './shared';
import { downloadCsv, leftToCommit, money, normDesc, parseNum, useRefresh, type Data } from './commitmentShared';

export type RelRow = { row: number; ne: string; code: string; item: string; arp: string; spec: string; unit: string; price: number | null; qty: number; saldo: number | null; issuedOn: string; source: string; budget: string; notes: string };

export const NE_REL_COLS = ['Nº do empenho', 'Código do item do empenho', 'Item do órgão (SEED)', 'Item da ARP', 'Especificação', 'Und', 'Valor unitário', 'Qtd', 'Total', 'Saldo', 'Total do saldo', 'Data de emissão (dd/mm/aaaa)', 'Fonte de receita', 'Dotação orçamentária'] as const;

/** Modelo no formato da relação de itens: uma linha por item do contrato; repita o item para cada NE. */
export function downloadNeRelationTemplate(d: Data) {
  const year = Number(d.today.slice(0, 4));
  const rows: (string | number | null)[][] = [[...NE_REL_COLS]];
  for (const l of d.lines) rows.push(['', '', l.itemNumber, l.arpItemNumber ?? '', l.description, l.unit, l.price4 / 10_000, Math.max(0, leftToCommit(d, l.id, year)) / 10_000, '', '', '', '', '', '']);
  downloadCsv(`relacao-itens-NE-${d.contract.number ?? d.contract.code}.csv`.replace(/[\\/]/g, '-'), rows);
}

const norm = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const num = (v: unknown) => {
  if (typeof v === 'number') return v;
  const t = String(v ?? '').replace(/R\$\s*/i, '').replace(/\s/g, '');
  // "10.000" é milhar no padrão brasileiro, não decimal
  return parseNum(/^-?\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t);
};

/** Lê .xlsx ou .csv (; ou ,): acha o cabeçalho pela especificação e pelo nº do empenho, mesmo com uma linha de grupos acima. */
export async function readNeRelation(f: File): Promise<RelRow[]> {
  let rows: unknown[][];
  if (/\.xlsx$/i.test(f.name)) { const { default: readXlsxFile } = await import('read-excel-file'); rows = (await readXlsxFile(f)) as unknown[][]; }
  else {
    const text = (await f.text()).replace(/^﻿/, '');
    const sep = (text.split(/\r?\n/)[0] ?? '').includes(';') ? ';' : ',';
    rows = text.split(/\r?\n/).filter((x) => x.trim()).map((line) => { const out: string[] = []; let cur = '', q = false; for (let i = 0; i < line.length; i++) { const ch = line[i]!; if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === sep) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; });
  }
  const isNe = (h: string) => h.startsWith('n') && (h.includes('empenho') || /\bne\b/.test(h));
  const hi = rows.findIndex((r) => r.some((c) => norm(c).startsWith('especificac')) && r.some((c) => isNe(norm(c))));
  if (hi < 0) throw new Error('Não achei o cabeçalho da relação de itens (colunas "Nº do empenho" e "Especificação"). Use o botão Modelo de NE.');
  const head = rows[hi]!.map(norm);
  const find = (p: (h: string) => boolean, from = 0) => head.findIndex((h, i) => i >= from && p(h));
  const c = {
    ne: find(isNe), code: find((h) => h.startsWith('codigo')), item: find((h) => h.includes('seed') || h.includes('orgao') || h === 'item'), arp: find((h) => h.includes('arp')),
    spec: find((h) => h.startsWith('especificac')), unit: find((h) => h === 'und' || h === 'un' || h.startsWith('unidade')), price: find((h) => h.startsWith('valor unit') || h.includes('unitario')),
    qty: find((h) => h === 'qtd' || h.startsWith('qtde') || h === 'quantidade'), saldo: find((h) => h.startsWith('saldo') && !h.includes('total')),
    date: find((h) => h.startsWith('data')), source: find((h) => h.startsWith('fonte')), budget: find((h) => h.startsWith('dotac')), notes: find((h) => h.startsWith('observ')),
  };
  if (c.qty < 0) throw new Error('A planilha precisa da coluna "Qtd" (quantidade empenhada).');
  const cell = (r: unknown[], i: number) => (i >= 0 ? r[i] : undefined);
  const txt = (r: unknown[], i: number) => String(cell(r, i) ?? '').replace(/\s+/g, ' ').trim();
  const toIso = (v: unknown) => {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    const t = String(v ?? '').trim();
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
    return m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : '';
  };
  const out: RelRow[] = [];
  for (const [n, r] of rows.slice(hi + 1).entries()) {
    const ne = txt(r, c.ne).toUpperCase().replace(/\s/g, '');
    const q = num(cell(r, c.qty));
    if (!ne || !q || q <= 0) continue;
    const saldo = c.saldo >= 0 && String(cell(r, c.saldo) ?? '').trim() !== '' ? num(cell(r, c.saldo)) : null;
    out.push({ row: hi + n + 2, ne, code: txt(r, c.code).replace(/\s*-\s*/g, '-'), item: txt(r, c.item), arp: txt(r, c.arp), spec: txt(r, c.spec), unit: txt(r, c.unit) || 'UN', price: num(cell(r, c.price)), qty: q, saldo: saldo != null && saldo >= 0 ? Math.min(saldo, q) : null, issuedOn: toIso(cell(r, c.date)), source: txt(r, c.source), budget: txt(r, c.budget), notes: txt(r, c.notes) });
  }
  if (!out.length) throw new Error('Nenhuma linha com número de empenho e quantidade no arquivo.');
  return out;
}

/** Produto da relação = item do órgão + ARP + especificação (o mesmo produto em várias NEs vira um só). */
const prodKey = (r: RelRow) => `${r.item.toLowerCase()}|${r.arp.toLowerCase()}|${normDesc(r.spec)}`;

type Resolution = { mode: 'line'; lineId: string } | { mode: 'new'; itemNumber: string; qty: string; classification: LineClass } | { mode: 'skip' };

export function RelationImportModal({ d, contractId, rows, onClose }: { d: Data; contractId: string; rows: RelRow[]; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const year = Number(d.today.slice(0, 4));
  // casamento automático: item + ARP e especificação → especificação → item (+ ARP)
  const auto = (r: RelRow) => {
    const byItem = d.lines.filter((l) => r.item && l.itemNumber.trim().toLowerCase() === r.item.toLowerCase() && (!r.arp || !l.arpItemNumber || l.arpItemNumber.toLowerCase() === r.arp.toLowerCase()));
    return byItem.find((l) => normDesc(l.description) === normDesc(r.spec)) ?? d.lines.find((l) => r.spec && normDesc(l.description) === normDesc(r.spec)) ?? (byItem.length === 1 ? byItem[0] : undefined);
  };
  const products = useMemo(() => {
    const m = new Map<string, { key: string; rows: RelRow[]; match: Data['lines'][number] | undefined }>();
    for (const r of rows) { const k = prodKey(r); const p = m.get(k) ?? { key: k, rows: [], match: auto(r) }; p.rows.push(r); m.set(k, p); }
    return [...m.values()];
  }, [rows, d.lines]); // eslint-disable-line react-hooks/exhaustive-deps
  const outside = products.filter((p) => !p.match);
  const used = new Set(d.lines.map((l) => `${l.itemNumber.toLowerCase()}|${(l.arpItemNumber ?? '').toLowerCase()}`));
  const [res, setRes] = useState<Record<string, Resolution>>(() => Object.fromEntries(outside.map((p) => {
    const r = p.rows[0]!;
    const total = p.rows.reduce((a, x) => a + x.qty, 0);
    return [p.key, { mode: 'new', itemNumber: r.item || String(d.lines.length + 1), qty: String(total).replace('.', ','), classification: 'demanda' as LineClass }];
  })));
  const existing = new Set(d.commitments.map((c) => c.number.toUpperCase()));
  const nes = [...new Set(rows.map((r) => r.ne))].map((n) => ({ number: n, rows: rows.filter((r) => r.ne === n), already: existing.has(n) }));
  const [defaultDate, setDefaultDate] = useState(d.today);
  const [sourceId, setSourceId] = useState('');
  const [consumption, setConsumption] = useState(true);
  const lineFor = (r: RelRow): { lineId?: string; newLineKey?: string } | null => {
    const p = products.find((x) => x.key === prodKey(r))!;
    if (p.match) return { lineId: p.match.id };
    const x = res[p.key];
    return !x || x.mode === 'skip' ? null : x.mode === 'line' ? { lineId: x.lineId } : { newLineKey: p.key };
  };
  const fyOf = (n: string, issued: string) => Number(/^(\d{4})NE/i.exec(n)?.[1]) || Number(issued.slice(0, 4));
  const issuedFor = (ne: (typeof nes)[number]) => { const f = ne.rows.find((r) => r.issuedOn)?.issuedOn; if (f) return f; const fy = Number(/^(\d{4})NE/i.exec(ne.number)?.[1]); return fy && fy !== Number(defaultDate.slice(0, 4)) ? `${fy}-01-02` : defaultDate; };
  const newLines = outside.flatMap((p) => { const x = res[p.key]; if (x?.mode !== 'new') return []; const r = p.rows[0]!; return [{ key: p.key, itemNumber: x.itemNumber.trim(), arpItemNumber: r.arp || null, description: r.spec || `Item ${x.itemNumber}`, unit: r.unit, classification: x.classification, qty: parseNum(x.qty) ?? 0, price: r.price ?? 0 }]; });
  const newProblems = newLines.filter((l) => !l.itemNumber || l.qty <= 0 || used.has(`${l.itemNumber.toLowerCase()}|${(l.arpItemNumber ?? '').toLowerCase()}`) || l.description.length < 2);
  const toSend = nes.filter((n) => !n.already).map((ne) => {
    const src = ne.rows.find((r) => r.source)?.source;
    const items = ne.rows.flatMap((r) => { const t = lineFor(r); return t ? [{ ...t, qty: r.qty, code: r.code || null, itemNumber: r.item || null, saldo: r.saldo }] : []; });
    return { number: ne.number, issuedOn: issuedFor(ne), fiscalYear: fyOf(ne.number, issuedFor(ne)), ...(d.sources.length ? { sourceId: d.sources.find((x) => normDesc(x.name) === normDesc(src ?? ''))?.id ?? (sourceId || null) } : { source: src || null }), budgetLine: ne.rows.find((r) => r.budget)?.budget || null, notes: ne.rows.find((r) => r.notes)?.notes || 'Importada da relação de itens', items };
  }).filter((x) => x.items.length);
  const skipped = rows.filter((r) => !lineFor(r)).length;
  const valueOf = (rs: RelRow[]) => rs.reduce((a, r) => a + Math.round(r.qty * (r.price ?? 0) * 100), 0);
  const usedOf = (rs: RelRow[]) => rs.reduce((a, r) => a + (r.saldo != null ? Math.round((r.qty - r.saldo) * (r.price ?? 0) * 100) : 0), 0);
  const needSource = d.settings.allocation === 'rateio' && toSend.some((x) => 'sourceId' in x && !x.sourceId);
  const save = useMutation({
    mutationFn: () => api<{ commitments: number; newLines: number; createdMeasurements: number }>(`/contracts/${contractId}/commitment-control/commitments/import-relation`, { method: 'POST', body: { newLines, commitments: toSend, consumption } }),
    onSuccess: (r) => { refresh(); toast({ tone: 'success', message: `${r.commitments} NE(s) lançadas${r.newLines ? `, ${r.newLines} item(ns) incluído(s) no contrato` : ''}${r.createdMeasurements ? ', consumo anterior registrado' : ''}` }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const set = (k: string, x: Resolution) => setRes({ ...res, [k]: x });
  return (
    <Modal open onClose={onClose} size="xl" title="Importar relação de itens (NEs)"
      footer={<><span className="mr-auto text-sm">{toSend.length} NE(s) · <b className="num">{money(toSend.reduce((a, n) => a + valueOf(rows.filter((r) => r.ne === n.number && lineFor(r))) * 100, 0))}</b></span><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!toSend.length || newProblems.length > 0 || needSource} loading={save.isPending} onClick={() => save.mutate()}>Lançar {toSend.length} NE(s)</Button></>}>
      <p className="mb-3 text-sm text-muted">{rows.length} linha(s) lidas, {nes.length} nota(s). {products.length - outside.length} produto(s) casaram com itens do contrato{outside.length ? `; ${outside.length} ficaram fora (abaixo)` : ''}.</p>
      {outside.length > 0 && (
        <section className="mb-4">
          <h3 className="mb-1 text-sm font-bold text-ink">Produtos fora do contrato</h3>
          <p className="mb-2 text-xs text-muted">Relacione com um item que já existe ou inclua nos itens do contrato (unidade e valor vêm da planilha; a quantidade contratada começa pela soma das NEs).</p>
          <div className="max-h-[38vh] overflow-auto border border-line">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="sticky top-0 bg-surface-2 text-left text-xs text-muted"><tr><th className="px-2 py-1.5">Item / ARP</th><th className="px-2 py-1.5">Especificação</th><th className="px-2 py-1.5 text-right">Valor unit.</th><th className="px-2 py-1.5 text-right">Qtd nas NEs</th><th className="w-64 px-2 py-1.5">O que fazer</th><th className="px-2 py-1.5">Inclusão</th></tr></thead>
              <tbody>{outside.map((p) => {
                const r = p.rows[0]!;
                const x = res[p.key] ?? { mode: 'skip' };
                const clash = x.mode === 'new' && used.has(`${x.itemNumber.trim().toLowerCase()}|${r.arp.toLowerCase()}`);
                return (
                  <tr key={p.key} className="border-t border-line align-top">
                    <td className="px-2 py-1.5 whitespace-nowrap">{r.item || '—'}{r.arp ? ` / ${r.arp}` : ''}</td>
                    <td className="max-w-[260px] px-2 py-1.5"><span className="line-clamp-2" title={r.spec}>{r.spec}</span><span className="text-2xs text-muted">{r.unit} · {[...new Set(p.rows.map((y) => y.ne))].join(', ')}</span></td>
                    <td className="num px-2 py-1.5 text-right">{r.price != null ? money(Math.round(r.price * 10_000)) : '—'}</td>
                    <td className="num px-2 py-1.5 text-right">{p.rows.reduce((a, y) => a + y.qty, 0).toLocaleString('pt-BR')}</td>
                    <td className="px-2 py-1.5">
                      <Select aria-label={`O que fazer com ${r.spec}`} value={x.mode === 'line' ? x.lineId : x.mode} onChange={(e) => { const v = e.target.value; set(p.key, v === 'new' ? { mode: 'new', itemNumber: r.item || '', qty: String(p.rows.reduce((a, y) => a + y.qty, 0)).replace('.', ','), classification: 'demanda' } : v === 'skip' ? { mode: 'skip' } : { mode: 'line', lineId: v }); }}>
                        <option value="new">Incluir nos itens do contrato</option>
                        <optgroup label="Relacionar com item existente">{d.lines.map((l) => <option key={l.id} value={l.id}>Item {l.itemNumber}{l.arpItemNumber ? ` (ARP ${l.arpItemNumber})` : ''} · {l.description.slice(0, 60)}</option>)}</optgroup>
                        <option value="skip">Deixar de fora</option>
                      </Select>
                    </td>
                    <td className="px-2 py-1.5">{x.mode === 'new' ? (
                      <div className="flex flex-wrap gap-1.5">
                        <Input aria-label="Nº do item no contrato" className={clsx('h-8 w-16', clash && 'border-danger')} value={x.itemNumber} onChange={(e) => set(p.key, { ...x, itemNumber: e.target.value })} title={clash ? 'Já existe item com este número e ARP' : 'Nº do item no contrato'} />
                        <Input aria-label="Quantidade contratada" inputMode="decimal" className="num h-8 w-24 text-right" value={x.qty} onChange={(e) => set(p.key, { ...x, qty: e.target.value })} title="Quantidade contratada" />
                        <Select aria-label="Classificação" className="h-8 w-36" value={x.classification} onChange={(e) => set(p.key, { ...x, classification: e.target.value as LineClass })}>{LINE_CLASSES.map((k) => <option key={k} value={k}>{LINE_CLASS_LABELS[k]}</option>)}</Select>
                        {clash && <span className="w-full text-2xs text-danger">Item {x.itemNumber} já existe: relacione ou troque o número.</span>}
                      </div>
                    ) : x.mode === 'line' ? <span className="text-xs text-muted">Usa o preço do item do contrato</span> : <span className="text-xs text-[#C2610C]">Fica fora das NEs</span>}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </section>
      )}
      <section>
        <div className="mb-2 flex flex-wrap items-end gap-3">
          <h3 className="mr-auto text-sm font-bold text-ink">Notas de empenho</h3>
          <FormField label="Emissão (se a planilha não trouxer)" htmlFor="rel-date"><Input id="rel-date" type="date" className="h-8" value={defaultDate} onChange={(e) => setDefaultDate(e.target.value)} /></FormField>
          {d.sources.length > 0 && <FormField label={d.settings.allocation === 'rateio' ? 'Fonte de receita (obrigatória)' : 'Fonte de receita'} htmlFor="rel-src"><Select id="rel-src" className="h-8" value={sourceId} onChange={(e) => setSourceId(e.target.value)}><option value="">—</option>{d.sources.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></FormField>}
        </div>
        <div className="max-h-[34vh] overflow-auto border border-line">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="sticky top-0 bg-surface-2 text-left text-xs text-muted"><tr><th className="px-2 py-1.5">Nº do empenho</th><th className="px-2 py-1.5">Exercício</th><th className="px-2 py-1.5">Emissão</th><th className="px-2 py-1.5 text-right">Itens</th><th className="px-2 py-1.5 text-right">Total</th><th className="px-2 py-1.5 text-right">Já consumido</th><th className="px-2 py-1.5 text-right">Saldo</th></tr></thead>
            <tbody>{nes.map((n) => {
              const ok = n.rows.filter((r) => lineFor(r));
              const v = valueOf(ok), u = usedOf(ok);
              return (
                <tr key={n.number} className={clsx('border-t border-line', n.already && 'text-muted')}>
                  <td className="px-2 py-1.5 font-semibold">{n.number}{n.already && <Chip className="ml-1.5">já lançada · ignorada</Chip>}</td>
                  <td className="px-2 py-1.5">{fyOf(n.number, issuedFor(n))}</td>
                  <td className="px-2 py-1.5">{issuedFor(n).split('-').reverse().join('/')}</td>
                  <td className="num px-2 py-1.5 text-right">{ok.length}{ok.length < n.rows.length ? <span className="text-2xs text-[#C2610C]"> de {n.rows.length}</span> : null}</td>
                  <td className="num px-2 py-1.5 text-right">{money(v * 100)}</td>
                  <td className="num px-2 py-1.5 text-right">{u ? money(u * 100) : '—'}</td>
                  <td className="num px-2 py-1.5 text-right font-semibold">{money((v - u) * 100)}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
        <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={consumption} onChange={(e) => setConsumption(e.target.checked)} /><span>Registrar o consumo já feito (<b>Qtd − Saldo</b>) como medição atestada “Consumo anterior”, para o saldo de cada NE bater com a planilha.</span></label>
        {skipped > 0 && <p className="mt-2 text-xs text-[#C2610C]">{skipped} linha(s) ficam fora das NEs (produto deixado de fora).</p>}
        {needSource && <div className="mt-2"><Notice tone="warning">Este contrato faz rateio entre fontes: escolha a fonte de receita das NEs.</Notice></div>}
        <p className="mt-2 text-xs text-muted">Valores pela planilha; a NE é lançada com o preço do item do contrato. Cada NE respeita o saldo do contrato no exercício.</p>
      </section>
    </Modal>
  );
}
