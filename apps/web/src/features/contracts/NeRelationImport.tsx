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
import { downloadCsv, leftToCommit, money, normDesc, parseNum, qty, useRefresh, type Data } from './commitmentShared';

export type RelRow = { row: number; ne: string; code: string; item: string; arp: string; spec: string; unit: string; price: number | null; qty: number; saldo: number | null; issuedOn: string; source: string; budget: string; notes: string };

export const NE_REL_COLS = ['Nº do empenho', 'Código do item do empenho', 'Item do órgão (SEED)', 'Item da ARP', 'Especificação', 'Und', 'Valor unitário', 'Qtd', 'Total', 'Saldo', 'Total do saldo', 'Data de emissão (dd/mm/aaaa)', 'Fonte de receita', 'Dotação orçamentária'] as const;

/** Modelo no formato da relação de itens: uma linha por item do contrato; repita o item para cada NE. */
export function downloadNeRelationTemplate(d: Data) {
  const year = Number(d.today.slice(0, 4));
  const rows: (string | number | null)[][] = [[...NE_REL_COLS]];
  for (const l of d.lines) rows.push(['', '', l.itemNumber, l.arpItemNumber ?? '', l.description, l.unit, l.price4 / 10_000, Math.max(0, leftToCommit(d, l.id, year)) / 10_000, '', '', '', '', '', '']);
  downloadCsv(`relacao-itens-NE-${d.contract.number ?? d.contract.code}.csv`.replace(/[\\/]/g, '-'), rows);
}

export const norm = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
export const num = (v: unknown) => {
  if (typeof v === 'number') return v;
  const t = String(v ?? '').replace(/R\$\s*/i, '').replace(/\s/g, '');
  // "10.000" é milhar no padrão brasileiro, não decimal
  return parseNum(/^-?\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t);
};

/** Divide texto de planilha (TSV do Ctrl+C, ou CSV com ; ou ,), respeitando aspas (célula com quebra de linha). */
export function splitTable(text: string, sep?: string): string[][] {
  const t = text.replace(/^\uFEFF/, '');
  const first = t.split(/\r?\n/)[0] ?? '';
  const d = sep ?? (t.includes('\t') ? '\t' : first.includes(';') ? ';' : ',');
  const rows: string[][] = [];
  let row: string[] = [], cur = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (q) { if (ch === '"' && t[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; continue; }
    if (ch === '"' && cur === '') q = true;
    else if (ch === d) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((c) => c.trim())) rows.push(row); row = []; }
    else cur += ch;
  }
  row.push(cur); if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

/** Lê .xlsx ou .csv (; ou ,): acha o cabeçalho pela especificação e pelo nº do empenho, mesmo com uma linha de grupos acima. */
export async function readNeRelation(f: File): Promise<RelRow[]> {
  if (/\.xlsx$/i.test(f.name)) { const { default: readXlsxFile } = await import('read-excel-file'); return parseNeRelation((await readXlsxFile(f)) as unknown[][]); }
  return parseNeRelation(splitTable(await f.text()));
}

/** Tabela copiada da planilha (Ctrl+C / Ctrl+V): o mesmo formato do arquivo, com o cabeçalho junto. */
export function readNeRelationText(text: string): RelRow[] {
  return parseNeRelation(splitTable(text));
}

export function parseNeRelation(rows: unknown[][]): RelRow[] {
  const isNe = (h: string) => h.startsWith('n') && (h.includes('empenho') || /\bne\b/.test(h));
  const hi = rows.findIndex((r) => r.some((c) => norm(c).startsWith('especificac')) && r.some((c) => isNe(norm(c))));
  if (hi < 0) throw new Error('Não achei o cabeçalho da relação de itens (colunas "Nº do empenho" e "Especificação"). Use o botão Modelo de NE.');
  const head = rows[hi]!.map(norm);
  const find = (p: (h: string) => boolean, from = 0) => head.findIndex((h, i) => i >= from && p(h));
  const c = {
    ne: find(isNe), code: find((h) => h.startsWith('codigo')), item: find((h) => h.includes('seed') || h.includes('orgao') || h === 'item' || h === 'item do contrato'), arp: find((h) => h.includes('arp')),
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
  if (!out.length) throw new Error('Nenhuma linha com número de empenho e quantidade na tabela.');
  return out;
}

/** Produto da relação = item do órgão + ARP + especificação (o mesmo produto em várias NEs vira um só). */
const prodKey = (r: RelRow) => `${r.item.toLowerCase()}|${r.arp.toLowerCase()}|${normDesc(r.spec)}`;

type Resolution = { mode: 'line'; lineId: string } | { mode: 'new'; itemNumber: string; qty: string; classification: LineClass } | { mode: 'skip' };
/** ajuste da conferência, por linha da planilha */
type Edit = { qty: string; price: string; saldo: string };
const br = (n: number | null | undefined) => (n == null ? '' : String(n).replace('.', ','));

export function RelationImportModal({ d, contractId, rows, onClose, onDone }: { d: Data; contractId: string; rows: RelRow[]; onClose: () => void; /** importação preparada pela IA: fecha o rascunho depois de gravar */ onDone?: (r: { commitments: number; newLines: number }) => void }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  // casamento seguro: item + ARP com a mesma especificação, ou a mesma especificação. Só o número do item não basta
  // (os itens trazidos dos produtos do contrato têm outra numeração): vira sugestão, para conferir.
  const auto = (r: RelRow) => {
    const byItem = d.lines.filter((l) => r.item && l.itemNumber.trim().toLowerCase() === r.item.toLowerCase() && (!r.arp || !l.arpItemNumber || l.arpItemNumber.toLowerCase() === r.arp.toLowerCase()));
    return byItem.find((l) => normDesc(l.description) === normDesc(r.spec)) ?? d.lines.find((l) => r.spec && normDesc(l.description) === normDesc(r.spec));
  };
  const suggest = (r: RelRow) => d.lines.find((l) => r.item && l.itemNumber.trim().toLowerCase() === r.item.toLowerCase() && (!r.arp || !l.arpItemNumber || l.arpItemNumber.toLowerCase() === r.arp.toLowerCase()));
  const products = useMemo(() => {
    const m = new Map<string, { key: string; rows: RelRow[]; match: Data['lines'][number] | undefined }>();
    for (const r of rows) { const k = prodKey(r); const p = m.get(k) ?? { key: k, rows: [], match: auto(r) }; p.rows.push(r); m.set(k, p); }
    return [...m.values()];
  }, [rows, d.lines]); // eslint-disable-line react-hooks/exhaustive-deps
  const outside = products.filter((p) => !p.match);
  const used = new Set(d.lines.map((l) => `${l.itemNumber.toLowerCase()}|${(l.arpItemNumber ?? '').toLowerCase()}`));
  const [res, setRes] = useState<Record<string, Resolution>>(() => Object.fromEntries(outside.map((p) => {
    const r = p.rows[0]!;
    const sg = suggest(r);
    if (sg) return [p.key, { mode: 'line', lineId: sg.id }];
    const total = p.rows.reduce((a, x) => a + x.qty, 0);
    return [p.key, { mode: 'new', itemNumber: r.item || String(d.lines.length + 1), qty: br(total), classification: 'demanda' as LineClass }];
  })));
  const [step, setStep] = useState<'map' | 'review'>('map');
  const [edits, setEdits] = useState<Edit[]>(() => rows.map((r) => ({ qty: br(r.qty), price: br(r.price), saldo: br(r.saldo) })));
  const setEdit = (i: number, p: Partial<Edit>) => setEdits((xs) => xs.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const existing = new Set(d.commitments.map((c) => c.number.toUpperCase()));
  const nes = [...new Set(rows.map((r) => r.ne))].map((n) => ({ number: n, rows: rows.filter((r) => r.ne === n), already: existing.has(n) }));
  const [defaultDate, setDefaultDate] = useState(d.today);
  const [sourceId, setSourceId] = useState('');
  const [consumption, setConsumption] = useState(true);
  // a relação pode vir com todas as notas do cliente: só as marcadas (e as linhas marcadas) são lançadas como empenho do período
  const [offNe, setOffNe] = useState<Set<string>>(new Set());
  const [offRow, setOffRow] = useState<Set<number>>(new Set());
  const active = (r: RelRow, i: number) => !offNe.has(r.ne) && !offRow.has(i);
  const flip = <T,>(s: Set<T>, k: T) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; };
  const productOf = (r: RelRow) => products.find((x) => x.key === prodKey(r))!;
  const lineFor = (r: RelRow): { lineId?: string; newLineKey?: string } | null => {
    const p = productOf(r);
    if (p.match) return { lineId: p.match.id };
    const x = res[p.key];
    return !x || x.mode === 'skip' ? null : x.mode === 'line' ? { lineId: x.lineId } : { newLineKey: p.key };
  };
  const lineLabel = (r: RelRow) => { const t = lineFor(r); if (!t) return null; if (t.newLineKey) { const x = res[t.newLineKey]; return x?.mode === 'new' ? `novo item ${x.itemNumber}` : ''; } const l = d.lines.find((y) => y.id === t.lineId)!; return `item ${l.itemNumber}${l.arpItemNumber ? ` / ARP ${l.arpItemNumber}` : ''}`; };
  // valores conferidos de cada linha (com os ajustes)
  const val = rows.map((r, i) => { const e = edits[i]!; const qty = parseNum(e.qty) ?? 0; const price = parseNum(e.price); const saldo = e.saldo.trim() === '' ? null : parseNum(e.saldo); return { r, i, qty, price, saldo, on: active(r, i), ok: !!lineFor(r) && active(r, i) }; });
  const rowErr = (v: (typeof val)[number]) => !v.ok ? null : v.qty <= 0 ? 'quantidade' : v.price == null || v.price < 0 ? 'preço' : v.saldo != null && (v.saldo < 0 || v.saldo > v.qty) ? 'saldo maior que a qtd' : null;
  // mesmo item do contrato com dois preços na mesma NE não dá (o item da NE tem um preço só)
  const priceClash = nes.filter((n) => { const m = new Map<string, number>(); return val.filter((v) => v.r.ne === n.number && v.ok && v.price != null).some((v) => { const t = lineFor(v.r)!; const k = t.lineId ?? t.newLineKey!; const p = m.get(k); if (p != null && p !== v.price) return true; m.set(k, v.price!); return false; }); }).map((n) => n.number);
  const fyOf = (n: string, issued: string) => Number(/^(\d{4})NE/i.exec(n)?.[1]) || Number(issued.slice(0, 4));
  const issuedFor = (ne: (typeof nes)[number]) => { const f = ne.rows.find((r) => r.issuedOn)?.issuedOn; if (f) return f; const fy = Number(/^(\d{4})NE/i.exec(ne.number)?.[1]); return fy && fy !== Number(defaultDate.slice(0, 4)) ? `${fy}-01-02` : defaultDate; };
  // acima do saldo do contrato no exercício (itens já existentes), somando as NEs desta importação
  const overLines = useMemo(() => {
    const sum = new Map<string, { q: number; fy: number }>();
    for (const v of val) { const t = v.ok ? lineFor(v.r) : null; if (!t?.lineId || existing.has(v.r.ne)) continue; const ne = nes.find((n) => n.number === v.r.ne)!; const fy = fyOf(ne.number, issuedFor(ne)); const k = `${t.lineId}|${fy}`; sum.set(k, { q: (sum.get(k)?.q ?? 0) + v.qty, fy }); }
    return new Set([...sum].filter(([k, x]) => Math.round(x.q * 10_000) > leftToCommit(d, k.split('|')[0]!, x.fy)).map(([k]) => k.split('|')[0]!));
  }, [val, res, defaultDate]); // eslint-disable-line react-hooks/exhaustive-deps
  const newLines = outside.flatMap((p) => { const x = res[p.key]; if (x?.mode !== 'new' || !p.rows.some((r) => active(r, rows.indexOf(r)))) return []; const r = p.rows[0]!; const i = rows.indexOf(r); return [{ key: p.key, itemNumber: x.itemNumber.trim(), arpItemNumber: r.arp || null, description: r.spec || `Item ${x.itemNumber}`, unit: r.unit, classification: x.classification, qty: parseNum(x.qty) ?? 0, price: parseNum(edits[i]!.price) ?? r.price ?? 0 }]; });
  const newProblems = newLines.filter((l) => !l.itemNumber || l.qty <= 0 || used.has(`${l.itemNumber.toLowerCase()}|${(l.arpItemNumber ?? '').toLowerCase()}`) || l.description.length < 2);
  const toSend = nes.filter((n) => !n.already && !offNe.has(n.number)).map((ne) => {
    const src = ne.rows.find((r) => r.source)?.source;
    const items = val.filter((v) => v.r.ne === ne.number).flatMap((v) => { const t = lineFor(v.r); return t ? [{ ...t, qty: v.qty, code: v.r.code || null, itemNumber: v.r.item || null, saldo: v.saldo, ...(v.price != null ? { price: v.price } : {}) }] : []; });
    return { number: ne.number, issuedOn: issuedFor(ne), fiscalYear: fyOf(ne.number, issuedFor(ne)), ...(d.sources.length ? { sourceId: d.sources.find((x) => normDesc(x.name) === normDesc(src ?? ''))?.id ?? (sourceId || null) } : { source: src || null }), budgetLine: ne.rows.find((r) => r.budget)?.budget || null, notes: ne.rows.find((r) => r.notes)?.notes || 'Importada da relação de itens', items };
  }).filter((x) => x.items.length);
  const skipped = rows.filter((r, i) => active(r, i) && !lineFor(r)).length;
  const years = [...new Set(nes.map((n) => fyOf(n.number, issuedFor(n))))].sort();
  const onlyYear = (y: number | null) => setOffNe(new Set(nes.filter((n) => y != null && fyOf(n.number, issuedFor(n)) !== y).map((n) => n.number)));
  const sent = val.filter((v) => v.ok && !existing.has(v.r.ne));
  const cents = (q: number, p: number | null) => Math.round(q * (p ?? 0) * 100);
  const totalC = sent.reduce((a, v) => a + cents(v.qty, v.price), 0);
  const saldoC = sent.reduce((a, v) => a + cents(v.saldo ?? v.qty, v.price), 0);
  const errors = sent.filter((v) => rowErr(v)).length;
  const needSource = d.settings.allocation === 'rateio' && toSend.some((x) => 'sourceId' in x && !x.sourceId);
  const save = useMutation({
    mutationFn: () => api<{ commitments: number; newLines: number; createdMeasurements: number }>(`/contracts/${contractId}/commitment-control/commitments/import-relation`, { method: 'POST', body: { newLines, commitments: toSend, consumption } }),
    onSuccess: (r) => { refresh(); onDone?.(r); toast({ tone: 'success', message: `${r.commitments} NE(s) lançadas${r.newLines ? `, ${r.newLines} item(ns) incluído(s) no contrato` : ''}${r.createdMeasurements ? ', consumo anterior registrado' : ''}` }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const set = (k: string, x: Resolution) => setRes({ ...res, [k]: x });
  const nInput = 'num h-7 px-1.5 text-right text-xs';
  if (step === 'review') return (
    <Modal open onClose={onClose} size="xl" title="Conferir a relação de itens antes de importar"
      footer={<><span className="mr-auto text-sm">{toSend.length} NE(s) · total <b className="num">{money(totalC * 100)}</b> · saldo <b className="num">{money(saldoC * 100)}</b></span><Button onClick={() => setStep('map')}>Voltar</Button><Button variant="primary" disabled={!toSend.length || errors > 0 || newProblems.length > 0 || needSource || priceClash.length > 0} title={errors ? `${errors} linha(s) com problema` : undefined} loading={save.isPending} onClick={() => save.mutate()}>Confirmar importação</Button></>}>
      <p className="mb-2 text-sm text-muted">Desmarque as linhas que não são empenho deste período (a nota pode vir com itens que não valem agora). Confira linha a linha como na planilha. Ajuste <b>valor unitário</b>, <b>quantidade</b> e <b>saldo</b> antes de lançar; o total é recalculado. A coluna “Item do contrato” mostra para onde cada linha vai.</p>
      {priceClash.length > 0 && <div className="mb-2"><Notice tone="warning">O mesmo item do contrato aparece com preços diferentes em {priceClash.join(', ')}: deixe um preço só por item em cada NE.</Notice></div>}
      {overLines.size > 0 && <div className="mb-2"><Notice tone="warning">Linhas em laranja passam do saldo do contrato no exercício: reduza a quantidade ou ajuste o item do contrato (aditivo) antes, senão a importação é recusada.</Notice></div>}
      <div className="max-h-[60vh] overflow-auto border border-line">
        <table className="w-full min-w-[1000px] border-collapse text-xs">
          <thead className="sticky top-0 z-10 text-center">
            <tr className="bg-surface-2 text-[11px] font-bold uppercase text-primary"><th rowSpan={2} className="w-8 border border-line px-1 py-1" title="Lançar a linha"><span className="sr-only">Lançar</span>✓</th><th colSpan={8} className="border border-line px-2 py-1">Relação de itens</th><th colSpan={2} className="border border-line px-2 py-1">Empenho</th><th colSpan={2} className="border border-line px-2 py-1">Saldo</th></tr>
            <tr className="bg-surface-2 text-muted"><th className="border border-line px-1.5 py-1">Nº do empenho</th><th className="border border-line px-1.5 py-1">Código</th><th className="border border-line px-1.5 py-1">Item SEED</th><th className="border border-line px-1.5 py-1">Item ARP</th><th className="border border-line px-1.5 py-1">Especificação</th><th className="border border-line px-1.5 py-1">Item do contrato</th><th className="border border-line px-1.5 py-1">Und</th><th className="border border-line px-1.5 py-1">Valor unitário</th><th className="border border-line px-1.5 py-1">Qtd</th><th className="border border-line px-1.5 py-1">Total</th><th className="border border-line px-1.5 py-1">Saldo</th><th className="border border-line px-1.5 py-1">Total</th></tr>
          </thead>
          <tbody>{val.filter((v) => !offNe.has(v.r.ne)).map((v) => {
            const e = edits[v.i]!;
            const lbl = lineLabel(v.r);
            const already = existing.has(v.r.ne);
            const t = v.ok ? lineFor(v.r) : null;
            const ln = t?.lineId ? d.lines.find((l) => l.id === t.lineId) : undefined;
            const err = already ? null : rowErr(v);
            const over = !!ln && overLines.has(ln.id) && !already;
            const diff = ln && v.price != null && Math.round(v.price * 10_000) !== ln.price4;
            return (
              <tr key={v.i} className={clsx(already || !v.ok ? 'text-muted line-through opacity-70' : over ? 'bg-[#FFF4E5]' : err ? 'bg-danger/5' : '')}>
                <td className="border border-line px-1 py-1 text-center"><input type="checkbox" aria-label={`Lançar linha ${v.r.row}`} disabled={already} checked={v.on && !already} onChange={() => setOffRow((s) => flip(s, v.i))} /></td>
                <td className="border border-line px-1.5 py-1 whitespace-nowrap">{v.r.ne}</td>
                <td className="border border-line px-1.5 py-1 whitespace-nowrap">{v.r.code}</td>
                <td className="border border-line px-1.5 py-1 text-center">{v.r.item}</td>
                <td className="border border-line px-1.5 py-1 text-center">{v.r.arp}</td>
                <td className="max-w-[200px] border border-line px-1.5 py-1"><span className="line-clamp-2" title={v.r.spec}>{v.r.spec}</span></td>
                <td className="border border-line px-1.5 py-1 whitespace-nowrap">{already ? 'NE já lançada' : lbl ?? 'fora'}{diff ? <span className="block text-2xs text-muted no-underline">contrato: {money(ln!.price4)}</span> : null}</td>
                <td className="border border-line px-1.5 py-1 text-center">{v.r.unit}</td>
                <td className="w-24 border border-line px-1 py-0.5"><Input aria-label={`Valor unitário linha ${v.r.row}`} inputMode="decimal" disabled={already || !v.ok} className={clsx(nInput, err === 'preço' && 'border-danger')} value={e.price} onChange={(x) => setEdit(v.i, { price: x.target.value })} /></td>
                <td className="w-20 border border-line px-1 py-0.5"><Input aria-label={`Qtd linha ${v.r.row}`} inputMode="decimal" disabled={already || !v.ok} className={clsx(nInput, (err === 'quantidade' || over) && 'border-[#C2610C]')} value={e.qty} onChange={(x) => setEdit(v.i, { qty: x.target.value })} /></td>
                <td className="num border border-line px-1.5 py-1 text-right whitespace-nowrap">{money(cents(v.qty, v.price) * 100)}</td>
                <td className="w-20 border border-line px-1 py-0.5"><Input aria-label={`Saldo linha ${v.r.row}`} inputMode="decimal" disabled={already || !v.ok} className={clsx(nInput, err === 'saldo maior que a qtd' && 'border-danger')} value={e.saldo} placeholder={br(v.qty)} onChange={(x) => setEdit(v.i, { saldo: x.target.value })} /></td>
                <td className="num border border-line px-1.5 py-1 text-right whitespace-nowrap">{money(cents(v.saldo ?? v.qty, v.price) * 100)}</td>
              </tr>
            );
          })}</tbody>
          <tfoot className="sticky bottom-0 bg-surface-2 font-semibold"><tr><td colSpan={9} className="border border-line px-1.5 py-1 text-right">Total ({sent.length} linha(s))</td><td className="num border border-line px-1.5 py-1 text-right">{sent.reduce((a, v) => a + v.qty, 0).toLocaleString('pt-BR')}</td><td className="num border border-line px-1.5 py-1 text-right">{money(totalC * 100)}</td><td className="border border-line" /><td className="num border border-line px-1.5 py-1 text-right">{money(saldoC * 100)}</td></tr></tfoot>
        </table>
      </div>
      <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={consumption} onChange={(x) => setConsumption(x.target.checked)} /><span>Registrar o consumo já feito (<b>Qtd − Saldo</b>) como medição atestada “Consumo anterior”, para o saldo de cada NE bater com a planilha.</span></label>
      <p className="mt-1 text-xs text-muted">A NE é lançada com o valor unitário desta tabela. O preço do item do contrato não muda (use reajuste ou aditivo para isso).</p>
    </Modal>
  );
  return (
    <Modal open onClose={onClose} size="xl" title="Importar relação de itens (NEs)"
      footer={<><span className="mr-auto text-sm">{toSend.length} NE(s) · <b className="num">{money(totalC * 100)}</b></span><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!toSend.length || newProblems.length > 0 || needSource} onClick={() => setStep('review')}>Conferir itens</Button></>}>
      <p className="mb-3 text-sm text-muted">{rows.length} linha(s) lidas, {nes.length} nota(s). {products.length - outside.length} produto(s) casaram com itens do contrato pela especificação{outside.length ? `; ${outside.length} precisam de decisão (abaixo)` : ''}. No próximo passo você confere a tabela completa e ajusta preços e quantidades.</p>
      {outside.length > 0 && (
        <section className="mb-4">
          <h3 className="mb-1 text-sm font-bold text-ink">Produtos para relacionar ou incluir</h3>
          <p className="mb-2 text-xs text-muted">Quando só o número do item bate, ele já vem sugerido: confira se é o mesmo produto. Incluir cria o item no contrato (unidade e valor da planilha; a quantidade contratada começa pela soma das NEs).</p>
          <div className="max-h-[38vh] overflow-auto border border-line">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="sticky top-0 bg-surface-2 text-left text-xs text-muted"><tr><th className="px-2 py-1.5">Item / ARP</th><th className="px-2 py-1.5">Especificação</th><th className="px-2 py-1.5 text-right">Valor unit.</th><th className="px-2 py-1.5 text-right">Qtd nas NEs</th><th className="w-64 px-2 py-1.5">O que fazer</th><th className="px-2 py-1.5">Inclusão</th></tr></thead>
              <tbody>{outside.map((p) => {
                const r = p.rows[0]!;
                const x = res[p.key] ?? { mode: 'skip' };
                const clash = x.mode === 'new' && used.has(`${x.itemNumber.trim().toLowerCase()}|${r.arp.toLowerCase()}`);
                const sel = x.mode === 'line' ? d.lines.find((l) => l.id === x.lineId) : undefined;
                return (
                  <tr key={p.key} className="border-t border-line align-top">
                    <td className="px-2 py-1.5 whitespace-nowrap">{r.item || '—'}{r.arp ? ` / ${r.arp}` : ''}</td>
                    <td className="max-w-[260px] px-2 py-1.5"><span className="line-clamp-2" title={r.spec}>{r.spec}</span><span className="text-2xs text-muted">{r.unit} · {[...new Set(p.rows.map((y) => y.ne))].join(', ')}</span></td>
                    <td className="num px-2 py-1.5 text-right">{r.price != null ? money(Math.round(r.price * 10_000)) : '—'}</td>
                    <td className="num px-2 py-1.5 text-right">{p.rows.reduce((a, y) => a + y.qty, 0).toLocaleString('pt-BR')}</td>
                    <td className="px-2 py-1.5">
                      <Select aria-label={`O que fazer com ${r.spec}`} value={x.mode === 'line' ? x.lineId : x.mode} onChange={(e) => { const v = e.target.value; set(p.key, v === 'new' ? { mode: 'new', itemNumber: r.item || '', qty: br(p.rows.reduce((a, y) => a + y.qty, 0)), classification: 'demanda' } : v === 'skip' ? { mode: 'skip' } : { mode: 'line', lineId: v }); }}>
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
                    ) : sel ? <span className="text-xs text-muted">{normDesc(sel.description) === normDesc(r.spec) ? 'Mesmo produto' : <span className="text-[#C2610C]">Confira: no contrato é “{sel.description.slice(0, 50)}”</span>} · {qty(sel.balance.contracted4)} {sel.unit} contratados</span> : <span className="text-xs text-[#C2610C]">Fica fora das NEs</span>}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </section>
      )}
      <section>
        <div className="mb-2 flex flex-wrap items-end gap-3">
          <div className="mr-auto">
            <h3 className="text-sm font-bold text-ink">Notas de empenho</h3>
            <p className="text-xs text-muted">Marque só as que são empenho de fato para o período; as outras ficam de fora.</p>
            {years.length > 1 && <div className="mt-1 flex flex-wrap gap-1.5">{years.map((y) => <Button key={y} size="sm" variant="ghost" onClick={() => onlyYear(y)}>Só {y}</Button>)}<Button size="sm" variant="ghost" onClick={() => onlyYear(null)}>Todas</Button></div>}
          </div>
          <FormField label="Emissão (se a planilha não trouxer)" htmlFor="rel-date"><Input id="rel-date" type="date" className="h-8" value={defaultDate} onChange={(e) => setDefaultDate(e.target.value)} /></FormField>
          {d.sources.length > 0 && <FormField label={d.settings.allocation === 'rateio' ? 'Fonte de receita (obrigatória)' : 'Fonte de receita'} htmlFor="rel-src"><Select id="rel-src" className="h-8" value={sourceId} onChange={(e) => setSourceId(e.target.value)}><option value="">—</option>{d.sources.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></FormField>}
        </div>
        <div className="max-h-[30vh] overflow-auto border border-line">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="sticky top-0 bg-surface-2 text-left text-xs text-muted"><tr><th className="w-8 px-2 py-1.5"><input type="checkbox" aria-label="Lançar todas as notas" checked={nes.every((n) => n.already || !offNe.has(n.number))} onChange={(e) => setOffNe(e.target.checked ? new Set() : new Set(nes.map((n) => n.number)))} /></th><th className="px-2 py-1.5">Nº do empenho</th><th className="px-2 py-1.5">Exercício</th><th className="px-2 py-1.5">Emissão</th><th className="px-2 py-1.5 text-right">Itens</th><th className="px-2 py-1.5 text-right">Total</th></tr></thead>
            <tbody>{nes.map((n) => {
              const vs = val.filter((v) => v.r.ne === n.number && !!lineFor(v.r) && !offRow.has(v.i));
              return (
                <tr key={n.number} className={clsx('border-t border-line', (n.already || offNe.has(n.number)) && 'text-muted')}>
                  <td className="px-2 py-1.5"><input type="checkbox" aria-label={`Lançar ${n.number}`} disabled={n.already} checked={!n.already && !offNe.has(n.number)} onChange={() => setOffNe((s) => flip(s, n.number))} /></td>
                  <td className="px-2 py-1.5 font-semibold">{n.number}{n.already ? <Chip className="ml-1.5">já lançada · ignorada</Chip> : offNe.has(n.number) ? <Chip className="ml-1.5">fora do período</Chip> : null}</td>
                  <td className="px-2 py-1.5">{fyOf(n.number, issuedFor(n))}</td>
                  <td className="px-2 py-1.5">{issuedFor(n).split('-').reverse().join('/')}</td>
                  <td className="num px-2 py-1.5 text-right">{vs.length}{vs.length < n.rows.length ? <span className="text-2xs text-[#C2610C]"> de {n.rows.length}</span> : null}</td>
                  <td className="num px-2 py-1.5 text-right">{money(vs.reduce((a, v) => a + cents(v.qty, v.price), 0) * 100)}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
        {skipped > 0 && <p className="mt-2 text-xs text-[#C2610C]">{skipped} linha(s) ficam fora das NEs (produto deixado de fora).</p>}
        {needSource && <div className="mt-2"><Notice tone="warning">Este contrato faz rateio entre fontes: escolha a fonte de receita das NEs.</Notice></div>}
      </section>
    </Modal>
  );
}

/** Linhas de NE preparadas pela IA (MCP) → linhas da relação de itens, para a mesma conferência. */
export function relRowsFromDraft(rows: Record<string, unknown>[]): RelRow[] {
  const t = (v: unknown) => (v == null ? '' : String(v).trim());
  const n = (v: unknown) => (v == null || v === '' ? null : Number(v));
  return rows.map((r, i) => ({ row: typeof r.pagina === 'number' ? r.pagina : i + 1, ne: t(r.numero_ne).toUpperCase().replace(/\s/g, ''), code: t(r.codigo_item), item: t(r.item), arp: t(r.arp), spec: t(r.especificacao), unit: t(r.unidade) || 'UN', price: n(r.valor_unitario), qty: Number(r.quantidade) || 0, saldo: n(r.saldo), issuedOn: t(r.emissao), source: t(r.fonte), budget: t(r.dotacao), notes: '' })).filter((r) => r.ne && r.qty > 0);
}
