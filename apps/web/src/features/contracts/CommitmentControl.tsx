/**
 * Gestão de Contratos → Controle de Empenhos: a planilha de controle dentro do sistema, feita para qualquer pessoa ler.
 * Quatro números no topo (contratado, empenhado, executado, saldo a medir); vai até a medição (a NF é do Financeiro), alertas em linguagem simples e, embaixo, itens,
 * empenhos, medições e pendências. Todo saldo é calculado pela API a partir do histórico; nada é digitado.
 */
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, CalendarClock, CheckCircle2, ClipboardPaste, Download, FileSpreadsheet, Info, Pencil, Plus, Receipt, RotateCcw, Send, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { cents, commitmentAmountCents, contractItemAmounts, fromQ4 as fromQ4n, q4, value4, LINE_CLASSES, LINE_CLASS_LABELS, MEASUREMENT_KINDS, MEASUREMENT_KIND_LABELS, REVISION_REASONS, REVISION_REASON_LABELS, fillSheetPrices, parseCommitmentSheet, type LineClass, type MeasurementKind, type SheetMeasurement, type SheetRow } from '@isp/domain';
import { api } from '../../lib/api';
import { fmtBRL, fmtDate } from '../../lib/format';
import { Button, Chip, EmptyState, FormField, Input, LoadingRows, Notice, Select, Textarea } from '../../components/ui/primitives';
import { ConfirmDialog, Drawer, Modal, useToast } from '../../components/ui/overlay';
import { MonthlyReportModal, NeOriginal } from './MonthlyReport';
import { downloadNeRelationTemplate, readNeRelation, readNeRelationText, relRowsFromDraft, RelationImportModal, type RelRow } from './NeRelationImport';
import { DraftBanner, draftFromUrl, useImportDrafts, useResolveDraft, type Draft as ImportDraft } from './ImportDrafts';
import { errMsg } from './shared';
import { commitmentControlQuery, commitmentIssuePrice4, downloadCsv, executedCommitmentValue, leftToCommit, money, monthLabel, normDesc, parseNum, pctOf, price, qty, suggestMonthlyQty, useRefresh, validUntil, type CItem, type Commitment, type Data, type Line, type Measurement } from './commitmentShared';
import { AdjustmentsTab, LineMoveModal, ProjectionsTab, RetroInvoiceModal, RolloverLinkNotice, RolloverModal } from './CommitmentPlanning';
import { ContractTableScroll } from './ContractTableScroll';

const STATUS_TONE: Record<string, 'neutral' | 'blue' | 'green' | 'yellow' | 'red'> = { elaboracao: 'neutral', enviada: 'blue', atestada: 'yellow', faturada: 'green', cancelada: 'red' };

export function CommitmentControl({ contractId }: { contractId: string }) {
  const q = useQuery(commitmentControlQuery(contractId));
  const [tab, setTab] = useState<'itens' | 'empenhos' | 'medicoes' | 'pendencias' | 'projecoes' | 'reajustes'>('itens');
  const [view, setView] = useState<'qtd' | 'valor'>('qtd');
  const [modal, setModal] = useState<null | 'import' | 'medicao' | 'empenho' | 'itens'>(null);
  const [report, setReport] = useState(false);
  const [line, setLine] = useState<Line | null>(null);
  const [relation, setRelation] = useState<RelRow[] | null>(null);
  const [pasting, setPasting] = useState(false);
  // relação de NE preparada pela IA (MCP): mesma conferência da planilha
  const drafts = useImportDrafts(contractId, !!q.data?.canManage);
  const neDrafts = (drafts.data?.drafts ?? []).filter((x) => x.target === 'notas_empenho');
  const resolveDraft = useResolveDraft(contractId);
  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [autoOpened, setAutoOpened] = useState(false);
  const wanted = draftFromUrl();
  if (!autoOpened && wanted && neDrafts.length) { const x = neDrafts.find((y) => y.id === wanted); setAutoOpened(true); if (x) { setDraft(x); setRelation(relRowsFromDraft(x.rows)); } }
  const neFile = useRef<HTMLInputElement>(null);
  const toast = useToast();
  if (q.isLoading || !q.data) return <div className="card p-5"><LoadingRows /></div>;
  const d = q.data;
  const t = d.totals;
  // empenhado acima do contratado (NE em duplicidade, item errado): não abate o "falta empenhar" dos outros itens
  const overLines = d.lines.filter((l) => l.balance.committed4 > l.balance.contracted4);
  const overV4 = overLines.reduce((a, l) => a + value4(l.balance.committed4 - l.balance.contracted4, l.price4), 0);
  const empty = !d.lines.length;
  return (
    <div className="space-y-4">
      {!!d.unsyncedProducts && d.canManage && <SyncProducts contractId={contractId} n={d.unsyncedProducts} />}
      {d.canManage && <DraftBanner contractId={contractId} drafts={neDrafts} onOpen={(x) => { setDraft(x); setRelation(relRowsFromDraft(x.rows)); }} />}
      <section className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-ink">Controle de Empenhos</h2>
            <p className="max-w-3xl text-sm text-muted">Itens do contrato, notas de empenho (NE) e medições. O saldo é calculado sozinho: cada medição tira do item do contrato e do empenho mais antigo do ano.</p>
          </div>
          {d.canManage && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" icon={<FileSpreadsheet className="h-4 w-4" />} onClick={() => setModal('import')}>Importar planilha</Button>
              {!empty && <Button size="sm" icon={<Receipt className="h-4 w-4" />} onClick={() => setModal('empenho')}>Registrar empenho</Button>}
              {!empty && <Button size="sm" icon={<Download className="h-4 w-4" />} title="Relação de itens por NE (nº do empenho, código, item do órgão e da ARP, especificação, und, valor, qtd e saldo)" onClick={() => downloadNeRelationTemplate(d)}>Modelo de NE</Button>}
              {!empty && <Button size="sm" icon={<Upload className="h-4 w-4" />} title="Lê a relação de itens por NE (.xlsx ou .csv): casa com os itens do contrato, mostra o que ficou fora e lança as NEs" onClick={() => neFile.current?.click()}>Importar NEs</Button>}
              {!empty && <Button size="sm" icon={<ClipboardPaste className="h-4 w-4" />} title="Cole a relação de itens por NE copiada da planilha (Ctrl+C / Ctrl+V)" onClick={() => setPasting(true)}>Colar NEs</Button>}
              <input ref={neFile} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" aria-label="Arquivo do modelo de NE" onChange={async (e) => {
                const f = e.target.files?.[0]; e.target.value = '';
                if (!f) return;
                try { setRelation(await readNeRelation(f)); }
                catch (err) { toast({ tone: 'error', message: err instanceof Error ? err.message : 'Não foi possível ler o arquivo.' }); }
              }} />
              {!empty && <Button size="sm" icon={<FileSpreadsheet className="h-4 w-4" />} title="Medição do mês por empenho no formato do Financeiro: Excel e envio por e-mail com as NEs originais" onClick={() => setReport(true)}>Relatório mensal</Button>}
              {!empty && <Button size="sm" variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setModal('medicao')}>Nova medição</Button>}
            </div>
          )}
        </div>
        {empty ? (
          <div className="mt-4"><EmptyState title="Ainda sem itens neste contrato" description="Importe a planilha de controle (itens, empenhos e medições) ou inclua os itens um a um." action={d.canManage ? <div className="flex gap-2"><Button variant="primary" onClick={() => setModal('import')}>Importar planilha</Button><Button onClick={() => setModal('itens')}>Incluir itens</Button></div> : undefined} /></div>
        ) : (
          <>
            {/* os quatro números */}
            <dl className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Big label="Contratado" value={money(t.contracted)} hint="Valor total dos itens do contrato" />
              <Big label="Empenhado" value={money(t.committed)} hint={`${t.toCommit > 0 ? `Falta empenhar ${money(t.toCommit)}` : 'Todo o contrato tem empenho'}${overV4 > 0 ? ` · ${money(overV4)} acima do contratado em ${overLines.length} item(ns)` : ''}`} warn={t.toCommit > 0 || overV4 > 0} />
              <Big label="Executado" value={money(executedCommitmentValue(t))} hint={`${(t.executionPct ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% do contrato${t.pending ? ` · ${money(t.pending)} em medição aberta` : ''}`} />
              <Big label="Saldo a medir" value={money(Math.max(0, t.contracted - t.executed - t.pending))} hint="Contratado que ainda não foi medido" />
            </dl>
            {/* barra do contrato */}
            <div className="mt-4">
              <div className="flex h-3 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                <span className="bg-success" style={{ width: `${pctOf(t.executed, t.contracted)}%` }} />
                <span className="bg-primary/60" style={{ width: `${pctOf(t.pending, t.contracted)}%` }} />
                <span className="bg-[#8B5CF6]/60" style={{ width: `${pctOf(t.reserved, t.contracted)}%` }} />
              </div>
              <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text">
                <Legend cls="bg-success" label="Medido (atestado)" value={money(t.executed)} />
                <Legend cls="bg-primary/60" label="Medição aberta" value={money(t.pending)} />
                <Legend cls="bg-[#8B5CF6]/60" label="Reservado na pipeline" value={money(t.reserved)} />
                <Legend cls="bg-surface-2 border border-line" label="Livre" value={money(Math.max(0, t.available))} />
              </p>
            </div>
            {!!d.alerts.length && (
              <ul className="mt-4 space-y-1.5" aria-label="Alertas">
                {d.alerts.map((a) => (
                  <li key={a.key} className={clsx('flex items-start gap-2 rounded-sm px-3 py-2 text-sm', a.level === 'alto' ? 'bg-danger-soft text-ink' : a.level === 'medio' ? 'bg-warning-soft text-ink' : 'bg-surface-2 text-text')}>
                    {a.level === 'info' ? <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden /> : <AlertTriangle className={clsx('mt-0.5 h-4 w-4 shrink-0', a.level === 'alto' ? 'text-danger' : 'text-[#C2610C]')} aria-hidden />}{a.text}
                  </li>
                ))}
              </ul>
            )}
            {d.globalCheck && Math.abs(d.globalCheck.diffCents) > 100 && <p className="mt-2 text-xs text-[#C2610C]">A soma dos itens ({money(d.globalCheck.itemsCents * 100)}) difere do valor global do contrato ({money(d.globalCheck.globalCents * 100)}).</p>}
          </>
        )}
      </section>

      {!empty && (
        <section className="card p-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 pt-3">
            <div role="tablist" aria-label="Controle de empenhos" className="scroll-thin flex max-w-full gap-5 overflow-x-auto">
              {([['itens', 'Itens', d.lines.length], ['empenhos', 'Empenhos', d.commitments.length], ['medicoes', 'Medições', d.measurements.filter((m) => !m.superseded).length], ['pendencias', 'Pendências', d.pendencias.length], ['projecoes', 'Projeções', null], ['reajustes', 'Reajustes', d.adjustments.length]] as const).map(([k, l, n]) => (
                <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => setTab(k)} className={clsx('-mb-px border-b-2 pb-2.5 text-sm font-semibold', tab === k ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink')}>{l}{n != null && <span className={clsx('ml-1 rounded-full px-1.5 text-2xs', k === 'pendencias' && n ? 'bg-danger text-white' : 'bg-surface-2 text-muted')}>{n}</span>}</button>
              ))}
            </div>
            {tab === 'itens' && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <div className="flex border border-line text-xs font-semibold" role="group" aria-label="Mostrar">
                  {(['qtd', 'valor'] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={clsx('px-2.5 py-1', view === v ? 'bg-primary text-white' : 'text-ink hover:bg-surface-2')}>{v === 'qtd' ? 'Quantidade' : 'Valor (R$)'}</button>)}
                </div>
                <Button size="sm" variant="ghost" icon={<Download className="h-4 w-4" />} onClick={() => exportLines(d)}>Exportar planilha</Button>
                {d.canManage && <Button size="sm" variant="ghost" icon={<Plus className="h-4 w-4" />} onClick={() => setModal('itens')}>Incluir itens</Button>}
              </div>
            )}
          </div>
          {tab === 'itens' && <LinesTable d={d} contractId={contractId} view={view} onOpen={setLine} />}
          {tab === 'empenhos' && <Commitments d={d} contractId={contractId} />}
          {tab === 'medicoes' && <Measurements d={d} contractId={contractId} />}
          {tab === 'pendencias' && <Pendencias d={d} contractId={contractId} />}
          {tab === 'projecoes' && <ProjectionsTab d={d} contractId={contractId} />}
          {tab === 'reajustes' && <AdjustmentsTab d={d} contractId={contractId} />}
        </section>
      )}


      {line && <LineDrawer d={d} line={d.lines.find((l) => l.id === line.id) ?? line} contractId={contractId} onClose={() => setLine(null)} />}
      {modal === 'import' && <ImportModal contractId={contractId} onClose={() => setModal(null)} />}
      {modal === 'itens' && <LinesModal contractId={contractId} onClose={() => setModal(null)} />}
      {modal === 'empenho' && <CommitmentModal d={d} contractId={contractId} onClose={() => setModal(null)} />}
      {pasting && <PasteNeModal onClose={() => setPasting(false)} onRows={(rows) => { setPasting(false); setRelation(rows); }} />}
      {relation && <RelationImportModal d={d} contractId={contractId} rows={relation} onClose={() => { setRelation(null); setDraft(null); }} onDone={(r) => { if (draft) resolveDraft.mutate({ id: draft.id, status: 'confirmado', result: r }); }} />}
      {modal === 'medicao' && <MeasurementModal d={d} contractId={contractId} onClose={() => setModal(null)} />}
      {report && <MonthlyReportModal contractId={contractId} today={d.today} onClose={() => setReport(false)} />}
    </div>
  );
}

/** Produtos e serviços do contrato que ainda não viraram item do controle: traz com quantidade e preço do produto. */
function SyncProducts({ contractId, n }: { contractId: string; n: number }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const m = useMutation({ mutationFn: () => api<{ created: number }>(`/contracts/${contractId}/commitment-control/lines/from-products`, { method: 'POST' }), onSuccess: (r) => { refresh(); toast({ tone: 'success', message: `${r.created} produto(s) incluído(s) nos itens` }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Notice tone="warning">
      <span className="flex flex-wrap items-center justify-between gap-2"><span>{n} produto(s) cadastrado(s) no contrato ainda não estão nos itens do Controle de Empenhos. Traga-os para lançar as NEs neles (quantidade e preço vêm do produto; recorrente pela vigência).</span>
        <Button size="sm" variant="primary" loading={m.isPending} onClick={() => m.mutate()}>Trazer produtos do contrato</Button></span>
    </Notice>
  );
}

function Big({ label, value, hint, warn }: { label: string; value: string; hint: string; warn?: boolean }) {
  return (
    <div className="border border-line p-3">
      <dt className="text-xs font-semibold uppercase text-muted">{label}</dt>
      <dd className="num mt-0.5 text-xl font-bold text-ink">{value}</dd>
      <dd className={clsx('mt-0.5 text-xs', warn ? 'font-semibold text-[#C2610C]' : 'text-muted')}>{hint}</dd>
    </div>
  );
}
const Legend = ({ cls, label, value }: { cls: string; label: string; value: string }) => <span className="flex items-center gap-1.5"><span className={clsx('h-2.5 w-2.5 rounded-sm', cls)} aria-hidden />{label} <b className="num">{value}</b></span>;


// ------------------------------------------------------------------ itens (a planilha)
/** PF09.6: a planilha de controle para conferência lado a lado (itens, saldos e cada medição). */
function exportLines(d: Data) {
  const ms = d.measurements.filter((m) => !m.superseded && m.status !== 'cancelada').sort((a, b) => a.competence.localeCompare(b.competence) || a.createdAt.localeCompare(b.createdAt));
  downloadCsv(`controle-empenhos-${d.contract.number ?? d.contract.code}.csv`, [
    ['Item', 'Especificação', 'Unidade', 'Preço vigente', 'Contratado', 'Empenhado', 'Medido', 'Saldo do contrato', 'Saldo do empenho', 'Falta empenhar', 'Sem empenho', ...ms.map((m) => `${m.title} (${m.competence})`)],
    ...d.lines.map((l) => { const b = l.balance; return [l.itemNumber, l.description, l.unit, l.price4 / 10_000, b.contracted4 / 10_000, b.committed4 / 10_000, (b.executed4 + b.pending4) / 10_000, b.available4 / 10_000, b.commitmentBalance4 / 10_000, b.toCommit4 / 10_000, b.uncovered4 / 10_000, ...ms.map((m) => (m.items.find((x) => x.lineId === l.id)?.qty4 ?? 0) / 10_000)]; }),
  ]);
}

function LinesTable({ d, contractId, view, onOpen }: { d: Data; contractId: string; view: 'qtd' | 'valor'; onOpen: (l: Line) => void }) {
  const fmt = (l: Line, q4: number) => (view === 'qtd' ? qty(q4) : money(Math.round((q4 * l.price4) / 10_000)));
  const toast = useToast();
  const refresh = useRefresh(contractId);
  // seleção para excluir em lote: item com medição não pode sair (o histórico depende dele)
  const measured = (l: Line) => l.measured.length > 0;
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState(false);
  const free = d.lines.filter((l) => !measured(l));
  const toggle = (id: string) => setSel((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const del = useMutation({ mutationFn: () => api<{ deleted: number }>(`/contracts/${contractId}/lines/bulk-delete`, { method: 'POST', body: { ids: [...sel] } }), onSuccess: (r) => { refresh(); setSel(new Set()); setAsk(false); toast({ tone: 'success', message: `${r.deleted} item(ns) excluído(s) do contrato` }); }, onError: (e) => { setAsk(false); toast({ tone: 'error', message: errMsg(e) }); } });
  const chosen = d.lines.filter((l) => sel.has(l.id));
  // o que falta empenhar no exercício (saldo do item ou item sem NE); muitas linhas: 150 por vez
  const [onlyLeft, setOnlyLeft] = useState<false | 'left' | 'over'>(false);
  const [limit, setLimit] = useState(150);
  const leftCount = d.lines.filter((l) => l.balance.toCommit4 > 0).length;
  const isOver = (l: Line) => l.balance.committed4 > l.balance.contracted4;
  const overCount = d.lines.filter(isOver).length;
  const list = onlyLeft === 'left' ? d.lines.filter((l) => l.balance.toCommit4 > 0) : onlyLeft === 'over' ? d.lines.filter(isOver) : d.lines;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
        <Button size="sm" variant={!onlyLeft ? 'primary' : 'ghost'} aria-pressed={!onlyLeft} onClick={() => setOnlyLeft(false)}>Todos ({d.lines.length})</Button>
        <Button size="sm" variant={onlyLeft === 'left' ? 'primary' : 'ghost'} aria-pressed={onlyLeft === 'left'} onClick={() => setOnlyLeft('left')}>Falta empenhar ({leftCount})</Button>
        {overCount > 0 && <Button size="sm" variant={onlyLeft === 'over' ? 'primary' : 'ghost'} aria-pressed={onlyLeft === 'over'} onClick={() => setOnlyLeft('over')}>Empenhado acima do contratado ({overCount})</Button>}
        <span className="text-xs text-muted">Falta empenhar = contratado − o que as NEs do exercício já cobrem, item a item: o que um item tem a mais não cobre outro.</span>
      </div>
      {d.canManage && sel.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-primary-soft px-3 py-2 text-sm">
          <b className="text-ink">{sel.size} item(ns) selecionado(s)</b>
          <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Limpar</Button>
          <Button size="sm" variant="danger" icon={<Trash2 className="h-4 w-4" />} onClick={() => setAsk(true)}>Excluir selecionados</Button>
        </div>
      )}
      <ConfirmDialog open={ask} tone="danger" title={`Excluir ${sel.size} item(ns) do contrato?`} confirmLabel="Excluir itens" loading={del.isPending} onConfirm={() => del.mutate()} onCancel={() => setAsk(false)}>
        <p>Saem do Controle de Empenhos junto com as quantidades nas NEs, os aditivos e os preços de reajuste; as reservas de oportunidades são liberadas.</p>
        <ul className="mt-2 max-h-40 list-disc overflow-auto pl-5 text-xs">{chosen.map((l) => <li key={l.id}>{l.itemNumber} · {l.description}</li>)}</ul>
      </ConfirmDialog>
      <ContractTableScroll label="Tabela de itens do Controle de Empenhos" resetKey={onlyLeft}>
      <table className="w-full min-w-[1240px] border-separate border-spacing-0 text-sm">
        <thead className="sticky top-0 z-10 bg-surface-2"><tr className="text-left text-xs font-semibold text-muted [&>th]:border-b [&>th]:border-line">
          {d.canManage && <th className="w-8 px-3 py-2"><input type="checkbox" aria-label="Selecionar todos os itens sem medição" disabled={!free.length} checked={free.length > 0 && free.every((l) => sel.has(l.id))} onChange={(e) => setSel(e.target.checked ? new Set(free.map((l) => l.id)) : new Set())} /></th>}
          <th className="px-3 py-2">Item</th><th className="px-3 py-2">Especificação</th><th className="px-3 py-2">Un.</th>
          <th className="px-3 py-2 text-right">Contratado</th><th className="px-3 py-2 text-right">Empenhado</th><th className="px-3 py-2 text-right">Medido</th><th className="px-3 py-2 text-right" title="Reservado pelas oportunidades em andamento">Pipeline</th>
          <th className="px-3 py-2 text-right">Saldo do contrato</th><th className="px-3 py-2 text-right">Saldo do empenho</th><th className="px-3 py-2 text-right">Falta empenhar</th><th className="px-3 py-2">Empenhos (exercício)</th>
        </tr></thead>
        <tbody>{list.slice(0, limit).map((l) => {
          const b = l.balance;
          const used = b.executed4 + b.pending4;
          return (
            <tr key={l.id} className={clsx('cursor-pointer hover:bg-surface-2 [&:not(:last-child)>td]:border-b [&>td]:border-line', sel.has(l.id) && 'bg-primary-soft')} onClick={() => onOpen(l)}>
              {d.canManage && <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Selecionar item ${l.itemNumber}`} disabled={measured(l)} title={measured(l) ? 'Item com medição não pode ser excluído (use a supressão por aditivo)' : undefined} checked={sel.has(l.id)} onChange={() => toggle(l.id)} /></td>}
              <td className="px-3 py-2.5 font-semibold text-ink">{l.itemNumber}{l.arpItemNumber && <span className="block text-2xs font-normal text-muted">ARP {l.arpItemNumber}</span>}</td>
              <td className="max-w-[320px] px-3 py-2.5"><p className="line-clamp-2 text-ink" title={l.description}>{l.description}</p><span className="text-2xs text-muted">{LINE_CLASS_LABELS[l.classification]} · {money(l.price4)} por {l.unit.toLowerCase()}</span></td>
              <td className="px-3 py-2.5 text-text">{l.unit}</td>
              <td className="num px-3 py-2.5 text-right text-ink">{fmt(l, b.contracted4)}</td>
              <td className="num px-3 py-2.5 text-right text-ink">{fmt(l, b.committed4)}</td>
              <td className="num px-3 py-2.5 text-right text-ink">{fmt(l, used)}<span className="block text-2xs text-muted">{pctOf(used, b.contracted4).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%</span></td>
              <td className={clsx('num px-3 py-2.5 text-right', b.reserved4 ? 'text-[#7C3AED]' : 'text-muted')}>{b.reserved4 ? fmt(l, b.reserved4) : '—'}</td>
              <td className={clsx('num px-3 py-2.5 text-right font-semibold', b.available4 <= 0 ? 'text-danger' : 'text-ink')}>{fmt(l, b.available4)}</td>
              <td className={clsx('num px-3 py-2.5 text-right', b.uncovered4 ? 'font-semibold text-danger' : 'text-ink')}>{fmt(l, b.commitmentBalance4)}{b.uncovered4 > 0 && <span className="block text-2xs">{qty(b.uncovered4)} sem empenho</span>}</td>
              <td className={clsx('num px-3 py-2.5 text-right', b.toCommit4 > 0 ? 'text-[#C2610C]' : 'text-muted')}>{b.toCommit4 > 0 ? fmt(l, b.toCommit4) : '—'}</td>
              <td className="px-3 py-2.5"><NeChips d={d} lineId={l.id} /></td>
            </tr>
          );
        })}</tbody>
      </table>
      </ContractTableScroll>
      {list.length > limit && <div className="flex gap-2 px-3 py-2"><Button size="sm" variant="ghost" onClick={() => setLimit((x) => x + 150)}>Mostrar mais {Math.min(150, list.length - limit)}</Button><Button size="sm" variant="ghost" onClick={() => setLimit(list.length)}>Mostrar todos ({list.length})</Button></div>}
      <p className="px-4 py-2 text-xs text-muted">Clique num item para ver o extrato: cada medição, cada empenho e as oportunidades que reservaram saldo.</p>
    </div>
  );
}

/** Excluir várias NEs de uma vez (ex.: desfazer uma importação errada); o consumo anterior da importação sai junto. */
function BulkDeleteModal({ d, contractId, blocked, onClose }: { d: Data; contractId: string; blocked: (c: Commitment) => string | null; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const imported = (c: Commitment) => (c.notes ?? '').startsWith('Importada da relação de itens');
  // forçar: exclui também NE com consumo atestado/faturado (para relançar os empenhos do ano); a medição fica, sem empenho
  const [force, setForce] = useState(false);
  const can = (c: Commitment) => force || !blocked(c);
  const [sel, setSel] = useState<Set<string>>(() => new Set(d.commitments.filter((c) => imported(c) && !blocked(c)).map((c) => c.id)));
  const m = useMutation({ mutationFn: () => api<{ deleted: number }>(`/contracts/${contractId}/commitment-control/commitments/bulk-delete`, { method: 'POST', body: { ids: [...sel].filter((id) => { const c = d.commitments.find((x) => x.id === id); return c && can(c); }), force } }), onSuccess: (r) => { refresh(); toast({ tone: 'success', message: `${r.deleted} NE(s) excluída(s)` }); onClose(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const toggle = (id: string) => setSel((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const n = [...sel].filter((id) => { const c = d.commitments.find((x) => x.id === id); return c && can(c); }).length;
  const allIds = d.commitments.filter(can).map((c) => c.id);
  return (
    <Modal open onClose={onClose} title="Excluir várias NEs" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="danger" disabled={!n} loading={m.isPending} onClick={() => m.mutate()}>Excluir {n} NE(s)</Button></>}>
      <p className="mb-2 text-sm text-muted">Já vêm marcadas as NEs importadas da relação de itens. O consumo anterior registrado na importação sai junto.</p>
      <label className="mb-2 flex items-start gap-2 rounded-sm border border-[#C2610C]/40 bg-[#C2610C]/5 p-2 text-sm">
        <input type="checkbox" className="mt-0.5" checked={force} onChange={(e) => setForce(e.target.checked)} />
        <span><b>Excluir mesmo com consumo</b> (para relançar os empenhos do ano). As medições atestadas ou faturadas continuam; o que elas baixavam destas NEs fica sem empenho até você lançar as NEs de novo.</span>
      </label>
      <div className="mb-1 flex gap-3 text-xs">
        <button type="button" className="text-primary underline" onClick={() => setSel(new Set(allIds))}>Marcar todas</button>
        <button type="button" className="text-primary underline" onClick={() => setSel(new Set())}>Desmarcar</button>
      </div>
      <ul className="max-h-[50vh] divide-y divide-line overflow-auto border border-line">{d.commitments.map((c) => {
        const why = blocked(c);
        const off = !can(c);
        return (
          <li key={c.id} className={clsx('flex flex-wrap items-center gap-2 px-3 py-2 text-sm', off && 'text-muted')}>
            <input type="checkbox" aria-label={`Excluir ${c.number}`} disabled={off} checked={sel.has(c.id) && !off} onChange={() => toggle(c.id)} />
            <b className="text-ink">{c.number}</b><span className="text-xs text-muted">{c.fiscalYear} · {c.items.length} item(ns){imported(c) ? ' · importada' : ''}</span>
            <span className="num ml-auto">{money(c.valueV4)}</span>
            {why && <span className={clsx('w-full pl-6 text-2xs', force && 'text-[#C2610C]')}>{force ? 'Tem consumo: a medição fica sem empenho.' : why}</span>}
          </li>
        );
      })}</ul>
    </Modal>
  );
}

/** Excluir várias medições (com as versões), em qualquer status: o saldo volta aos itens do contrato e aos empenhos. */
function BulkDeleteMeasurementsModal({ d, contractId, onClose }: { d: Data; contractId: string; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const list = d.measurements.filter((m) => !m.superseded).sort((a, b) => b.competence.localeCompare(a.competence) || b.createdAt.localeCompare(a.createdAt));
  const [sel, setSel] = useState<Set<string>>(new Set());
  const m = useMutation({ mutationFn: () => api<{ deleted: number }>(`/contracts/${contractId}/measurements/bulk-delete`, { method: 'POST', body: { ids: [...sel] } }), onSuccess: (r) => { refresh(); toast({ tone: 'success', message: `${r.deleted} medição(ões) excluída(s): o saldo voltou` }); onClose(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const toggle = (id: string) => setSel((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const total = list.filter((x) => sel.has(x.id)).reduce((a, x) => a + x.valueV4, 0);
  return (
    <Modal open onClose={onClose} title="Excluir medições" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="danger" disabled={!sel.size} loading={m.isPending} onClick={() => { if (confirm(`Excluir ${sel.size} medição(ões) (${money(total)})? Isso não se desfaz.`)) m.mutate(); }}>Excluir {sel.size} medição(ões)</Button></>}>
      <p className="mb-2 text-sm text-muted">Exclui em qualquer status (inclusive atestada e faturada), com as versões revisadas. O saldo volta aos itens do contrato e aos empenhos; venda ganha que gerou a medição fica liberada.</p>
      <div className="mb-1 flex gap-3 text-xs">
        <button type="button" className="text-primary underline" onClick={() => setSel(new Set(list.map((x) => x.id)))}>Marcar todas</button>
        <button type="button" className="text-primary underline" onClick={() => setSel(new Set())}>Desmarcar</button>
      </div>
      <ul className="max-h-[50vh] divide-y divide-line overflow-auto border border-line">{list.map((x) => (
        <li key={x.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
          <input type="checkbox" aria-label={`Excluir ${x.title}`} checked={sel.has(x.id)} onChange={() => toggle(x.id)} />
          <b className="text-ink">{x.title}</b><span className="text-xs text-muted">{monthLabel(x.competence)} · {x.statusLabel}{x.version > 1 ? ` · versão ${x.version}` : ''}</span>
          <span className="num ml-auto">{money(x.valueV4)}</span>
        </li>
      ))}</ul>
    </Modal>
  );
}

/** Colar a relação de itens por NE copiada da planilha (Ctrl+C na planilha, Ctrl+V aqui), com o cabeçalho. */
function PasteNeModal({ onClose, onRows }: { onClose: () => void; onRows: (rows: RelRow[]) => void }) {
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const read = (t: string) => {
    try { const rows = readNeRelationText(t); setErr(null); onRows(rows); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Não consegui ler a tabela.'); }
  };
  return (
    <Modal open onClose={onClose} title="Colar NEs da planilha" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!text.trim()} onClick={() => read(text)}>Ler tabela</Button></>}>
      <p className="mb-2 text-sm text-muted">Na planilha, selecione a tabela <b>com o cabeçalho</b> (Nº do empenho, Item do empenho, Código do item do empenho, Item, Especificação, Unidade, Qtde, Valor unitário, Saldo…) e copie (Ctrl+C). Cole aqui (Ctrl+V). Cada NE é separada pelo número, com o exercício tirado do número (2026NE…), os itens, a quantidade, o valor e o saldo; depois você confere antes de gravar.</p>
      <textarea aria-label="Tabela copiada da planilha" className="h-64 w-full rounded-sm border border-line bg-surface p-2 font-mono text-xs" placeholder="Cole aqui (Ctrl+V)" value={text}
        onChange={(e) => setText(e.target.value)} onPaste={(e) => { const t = e.clipboardData.getData('text'); if (t) { e.preventDefault(); setText(t); read(t); } }} />
      {err && <div className="mt-2"><Notice tone="warning">{err}</Notice></div>}
    </Modal>
  );
}

/** NEs do item com o exercício: valendo agora em destaque, as de ano anterior/anuladas apagadas. */
function NeChips({ d, lineId }: { d: Data; lineId: string }) {
  const year = Number(d.today.slice(0, 4));
  const xs = d.commitments.flatMap((c) => c.items.filter((i) => i.lineId === lineId).map((i) => ({ c, i })));
  if (!xs.length) return <span className="text-xs text-[#C2610C]">sem NE</span>;
  return (
    <ul className="flex max-w-[260px] flex-wrap gap-1">{xs.map(({ c, i }) => {
      const live = !c.cancelledAt && validUntil(c) >= year;
      return <li key={i.id} title={`${c.number} · exercício ${c.fiscalYear}${c.carriedToYear ? ` (segue até ${c.carriedToYear})` : ''} · empenhado ${qty(i.qty4 + i.adjust4)} · saldo ${qty(i.balance4)}`} className={clsx('rounded-sm border px-1.5 py-0.5 text-2xs', live ? 'border-primary/40 bg-primary-soft text-ink' : 'border-line text-muted line-through')}><b>{c.number}</b> · {c.fiscalYear}{c.carriedToYear ? `→${c.carriedToYear}` : ''} · {qty(i.balance4)}</li>;
    })}</ul>
  );
}

function FranchiseModal({ d, line, contractId, onClose }: { d: Data; line: Line; contractId: string; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const [input, setInput] = useState(line.monthlyQty4 ? String(fromQ4n(line.monthlyQty4)).replace('.', ',') : '');
  const [reason, setReason] = useState('');
  const monthly = parseNum(input);
  const valid = monthly != null && monthly > 0 && Math.round(monthly * 10_000) / 10_000 === monthly;
  const suggest = suggestMonthlyQty(line.balance.contracted4, d.contract.termMonths);
  const projected = valid ? contractItemAmounts({ qty: monthly, unitCents: line.price4 / 100 }, d.contract.termMonths) : null;
  const before = line.monthlyQty4 ? contractItemAmounts({ qty: fromQ4n(line.monthlyQty4), unitCents: line.price4 / 100 }, null).monthlyCents : null;
  const save = useMutation({
    mutationFn: () => api(`/contracts/${contractId}/lines/${line.id}`, {
      method: 'PATCH', body: { monthlyQty: monthly, ...(reason.trim() ? { reason: reason.trim() } : {}) },
    }),
    onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Franquia mensal registrada' }); onClose(); },
  });
  return (
    <Modal open onClose={onClose} title={`Franquia mensal · Item ${line.itemNumber}`} size="md"
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!valid || (!!d.contract.validated && reason.trim().length < 5)} loading={save.isPending} onClick={() => save.mutate()}>Confirmar franquia</Button></>}>
      <div className="space-y-3">
        <FormField label="Quantidade mensal (franquia)" htmlFor="franchise-qty" hint={line.unit} required>
          <Input id="franchise-qty" inputMode="decimal" value={input} onChange={(e) => setInput(e.target.value)} />
        </FormField>
        {suggest != null && <Button size="sm" onClick={() => setInput(String(suggest).replace('.', ','))}>
          Usar {qty(Math.round(suggest * 10_000))}/mês se uniforme ({qty(line.balance.contracted4)} ÷ {d.contract.termMonths} meses)
        </Button>}
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div><dt className="text-muted">Valor mensal atual</dt><dd>{fmtBRL(before)}</dd></div>
          <div><dt className="text-muted">Valor mensal previsto</dt><dd>{fmtBRL(projected?.monthlyCents)}</dd></div>
          <div><dt className="text-muted">Quantidade na vigência registrada</dt><dd>{qty(line.balance.contracted4)} {line.unit}</dd></div>
          <div><dt className="text-muted">Quantidade na vigência se uniforme</dt><dd>{projected?.quantityInTerm == null ? '—' : qty(Math.round(projected.quantityInTerm * 10_000))}</dd></div>
        </dl>
        <p className="text-xs text-muted">Esta correção registra a franquia usada nas novas medições. Alterações do escopo de um contrato validado seguem por aditivo.</p>
        <FormField label="Motivo e referência do contrato ou aditivo" htmlFor="franchise-reason" required={!!d.contract.validated}>
          <Textarea id="franchise-reason" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </FormField>
        {save.isError && <p role="alert" className="text-sm text-danger">{errMsg(save.error)}</p>}
      </div>
    </Modal>
  );
}

function LineDrawer({ d, line, contractId, onClose }: { d: Data; line: Line; contractId: string; onClose: () => void }) {
  const [amend, setAmend] = useState(false);
  const [franchise, setFranchise] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const measured = d.measurements.some((m) => m.items.some((x) => x.lineId === line.id));
  const del = useMutation({ mutationFn: () => api(`/contracts/${contractId}/lines/${line.id}`, { method: 'DELETE' }), onSuccess: () => { refresh(); toast({ tone: 'success', message: `Produto ${line.itemNumber ?? ''} excluído do contrato` }); onClose(); }, onError: (e) => { setConfirmDel(false); toast({ tone: 'error', message: errMsg(e) }); } });
  const ms = d.measurements.filter((m) => m.items.some((x) => x.lineId === line.id)).sort((a, b) => b.competence.localeCompare(a.competence) || b.version - a.version);
  const cis = d.commitments.flatMap((c) => c.items.filter((i) => i.lineId === line.id).map((i) => ({ c, i })));
  return (
    <Drawer open onClose={onClose} title={`Item ${line.itemNumber}`} width="lg">
      <p className="text-sm text-text">{line.description}</p>
      <dl className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
        {line.classification === 'recorrente' && <>
          <div><dt className="text-muted">Quantidade mensal (franquia)</dt><dd>{line.monthlyQty4 ? `${qty(line.monthlyQty4)} ${line.unit}` : 'Franquia mensal não informada'}</dd></div>
          <div><dt className="text-muted">Prazo em meses</dt><dd>{d.contract.termMonths ?? 'Pendente'}</dd></div>
          <div><dt className="text-muted">Valor mensal</dt><dd>{line.monthlyQty4 ? fmtBRL(contractItemAmounts({ qty: fromQ4n(line.monthlyQty4), unitCents: line.price4 / 100 }, null).monthlyCents) : '—'}</dd></div>
        </>}
        <div><dt className="text-muted">{line.classification === 'recorrente' ? 'Preço unitário mensal' : 'Preço unitário'}</dt><dd>{price(line.price4)}</dd></div>
        <div><dt className="text-muted">Quantidade na vigência</dt><dd>{qty(line.qty4)} {line.unit}</dd></div>
        <div><dt className="text-muted">Valor na vigência</dt><dd>{money(line.valueV4)}</dd></div>
      </dl>
      {d.canManage && (
        <div className="mt-2 flex flex-wrap gap-2">
          {line.classification === 'recorrente' && <Button size="sm" variant="ghost" onClick={() => setFranchise(true)}>{line.monthlyQty4 ? 'Corrigir franquia mensal' : 'Informar franquia mensal'}</Button>}
          <Button size="sm" variant="ghost" onClick={() => setAmend(true)}>Aditivo de quantidade</Button>
          <Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4" />} disabled={measured} title={measured ? 'Já tem medição: use a supressão por aditivo' : undefined} onClick={() => setConfirmDel(true)}>Excluir produto do contrato</Button>
        </div>
      )}
      {franchise && <FranchiseModal d={d} line={line} contractId={contractId} onClose={() => setFranchise(false)} />}
      <ConfirmDialog open={confirmDel} title={`Excluir o produto ${line.itemNumber ?? ''} do contrato?`} tone="danger" confirmLabel="Excluir produto" loading={del.isPending} onConfirm={() => del.mutate()} onCancel={() => setConfirmDel(false)}>
        {line.description}. Sai também das notas de empenho que o cobrem e das oportunidades que reservavam saldo dele. Produto com medição não pode ser excluído.
      </ConfirmDialog>
      {(!!line.moves.length || !!line.priceHistory.length) && (
        <>
          <h3 className="mt-4 text-sm font-bold text-ink">Contrato original, aditivos e reajustes</h3>
          <ul className="mt-1 divide-y divide-line border border-line text-sm">
            <li className="flex justify-between gap-2 px-3 py-1.5"><span>Original</span><span className="num">{qty(line.originalQty4)} {line.unit} × {price(line.originalPrice4)}</span></li>
            {line.moves.map((m) => <li key={m.id} className="flex justify-between gap-2 px-3 py-1.5"><span>{m.kind === 'acrescimo' ? 'Acréscimo' : 'Supressão'} em {fmtDate(m.effectiveOn)}{m.reference ? ` · ${m.reference}` : ''}<span className="block text-2xs text-muted">{m.reason}</span></span><span className={clsx('num', m.kind === 'supressao' && 'text-danger')}>{m.kind === 'acrescimo' ? '+' : '−'}{qty(m.qty4)}</span></li>)}
            {line.priceHistory.map((p) => <li key={p.id} className="flex justify-between gap-2 px-3 py-1.5"><span>Reajuste a partir de {monthLabel(p.fromCompetence)}</span><span className="num">{price(p.previousPrice4)} → <b>{price(p.price4)}</b></span></li>)}
          </ul>
        </>
      )}
      <h3 className="mt-4 text-sm font-bold text-ink">Empenhos deste item</h3>
      {!cis.length ? <p className="text-sm text-[#C2610C]">Sem empenho: tudo o que for medido fica aguardando NE.</p> : (
        <ul className="mt-1 divide-y divide-line border border-line">{cis.map(({ c, i }) => <li key={i.id} className={clsx('flex items-center justify-between gap-2 px-3 py-2 text-sm', c.cancelledAt && 'opacity-50')}><span><b>{c.number}</b> · exercício {c.fiscalYear}{c.carriedToYear ? ` → ${c.carriedToYear}` : ''}{i.code ? ` · código ${i.code}` : ''}{c.cancelledAt ? ' · anulado' : ''}</span><span className="num text-right">{qty(i.qty4 + i.adjust4)} empenhado · <b>{qty(i.balance4)}</b> de saldo</span></li>)}</ul>
      )}
      <h3 className="mt-4 text-sm font-bold text-ink">Medições</h3>
      {!ms.length ? <p className="text-sm text-muted">Nenhuma medição ainda.</p> : (
        <table className="mt-1 w-full text-sm">
          <thead className="text-xs text-muted"><tr><th className="py-1 text-left font-medium">Medição</th><th className="py-1 text-right font-medium">Qtde</th><th className="py-1 text-right font-medium">Valor</th><th className="py-1 text-right font-medium">Situação</th></tr></thead>
          <tbody>{ms.map((m) => { const x = m.items.find((y) => y.lineId === line.id)!; return (
            <tr key={m.id} className={clsx('border-t border-line', (m.superseded || m.status === 'cancelada') && 'text-muted line-through')}>
              <td className="py-1.5">{m.title}<span className="block text-2xs text-muted no-underline">{monthLabel(m.competence)}{m.version > 1 ? ` · versão ${m.version}` : ''}</span></td>
              <td className="num py-1.5 text-right">{qty(x.qty4)}</td><td className="num py-1.5 text-right">{money(x.valueV4)}</td>
              <td className="py-1.5 text-right"><Chip tone={m.superseded ? 'neutral' : STATUS_TONE[m.status]}>{m.superseded ? 'Revisada' : m.statusLabel}</Chip></td>
            </tr>
          ); })}</tbody>
        </table>
      )}
      {!!line.reservations.length && (
        <>
          <h3 className="mt-4 text-sm font-bold text-ink">Reservado na pipeline</h3>
          <ul className="mt-1 space-y-1 text-sm">{line.reservations.map((r) => <li key={r.opportunityId}><Link className="link" to={`/opportunities/${r.opportunityId}`}>OP-{r.code} · {r.title}</Link> — {qty(r.qty4)} {line.unit}</li>)}</ul>
        </>
      )}
      {amend && <LineMoveModal contractId={contractId} line={line} onClose={() => setAmend(false)} />}
    </Drawer>
  );
}

// ------------------------------------------------------------------ empenhos
function Commitments({ d, contractId }: { d: Data; contractId: string }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const [move, setMove] = useState<{ item: CItem; c: Commitment } | null>(null);
  const [rollover, setRollover] = useState(false);
  const setSource = useMutation({ mutationFn: (x: { c: Commitment; sourceId: string }) => api(`/contracts/${contractId}/commitment-control/commitments/${x.c.id}`, { method: 'PATCH', body: { sourceId: x.sourceId || null } }), onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Fonte da NE salva' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const lineOf = (id: string) => d.lines.find((l) => l.id === id);
  const [editing, setEditing] = useState<Commitment | null>(null);
  const [removing, setRemoving] = useState<Commitment | null>(null);
  const [bulk, setBulk] = useState(false);
  const [turn, setTurn] = useState<{ c: Commitment; action: 'anular' | 'seguir' | 'desfazer' } | null>(null);
  const turnover = useMutation({ mutationFn: (x: { c: Commitment; action: 'anular' | 'seguir' | 'desfazer' }) => api(`/contracts/${contractId}/commitment-control/commitments/${x.c.id}/turnover`, { method: 'POST', body: { action: x.action } }), onSuccess: (_r, x) => { refresh(); setTurn(null); toast({ tone: 'success', message: x.action === 'anular' ? `Saldo da ${x.c.number} anulado` : x.action === 'seguir' ? `${x.c.number} segue em ${validUntil(x.c) + 1}` : `${x.c.number} voltou ao exercício ${x.c.fiscalYear}` }); }, onError: (e) => { setTurn(null); toast({ tone: 'error', message: errMsg(e) }); } });
  // exclusão: só bloqueia consumo atestado ou faturado; oportunidades e medições em aberto são refeitas sem a nota
  const consumed = (c: Commitment) => {
    const ids = new Set(c.items.map((i) => i.id));
    // o "consumo anterior" de uma importação da relação de itens sai junto com a NE
    const m = d.measurements.find((x) => !x.superseded && (x.status === 'atestada' || x.status === 'faturada') && !x.title.startsWith('Consumo anterior às NEs de') && x.items.some((it) => it.allocations.some((a) => ids.has(a.commitmentItemId))));
    return m ? `Tem consumo em medição ${m.status === 'faturada' ? 'faturada' : 'atestada'} (${m.title}): não pode ser excluída (use a anulação).` : null;
  };
  const delItem = useMutation({ mutationFn: (itemId: string) => api(`/contracts/${contractId}/commitment-items/${itemId}`, { method: 'DELETE' }), onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Item tirado da NE' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const del = useMutation({ mutationFn: (c: Commitment) => api(`/contracts/${contractId}/commitment-control/commitments/${c.id}`, { method: 'DELETE' }), onSuccess: () => { refresh(); setRemoving(null); toast({ tone: 'success', message: 'Empenho excluído' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  if (!d.commitments.length) return <div className="p-5"><EmptyState title="Nenhum empenho" description="Registre a NE com os itens que ela cobre. Sem empenho, as medições ficam como pendência." /></div>;
  const year = Number(d.today.slice(0, 4)), month = Number(d.today.slice(5, 7));
  // saldo na virada: NE que deixa de valer (fim do exercício próximo, ou ano anterior sem seguir)
  const atTurn = (c: Commitment) => !c.cancelledAt && c.balanceV4 > 0 && (validUntil(c) < year || (validUntil(c) === year && month >= 10));
  const leftover = d.commitments.filter(atTurn);
  return (
    <div className="space-y-3 p-4">
      {d.canManage && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">{leftover.length ? <span className="text-[#C2610C]">{leftover.length} NE(s) com saldo na virada ({money(leftover.reduce((a, c) => a + c.balanceV4, 0))}): anule o saldo ou siga com ele no ano seguinte, em cada nota.</span> : 'Empenho vale no seu exercício; na virada, o saldo que sobrar é anulado ou segue no ano seguinte.'}</p>
          <span className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4" />} onClick={() => setBulk(true)}>Excluir NEs</Button>
            <Button size="sm" icon={<CalendarClock className="h-4 w-4" />} onClick={() => setRollover(true)}>Virada de exercício</Button>
          </span>
        </div>
      )}
      <RolloverLinkNotice d={d} contractId={contractId} />
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
      {d.commitments.map((c) => (
        <article key={c.id} className={clsx('border border-line p-3', c.cancelledAt && 'opacity-60')}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-bold text-ink">{c.number}</p>
              <p className="text-xs text-muted">Exercício <b className="text-ink">{c.fiscalYear}</b>{c.carriedToYear ? <> · <b className="text-primary">segue até {c.carriedToYear}</b></> : null} · emitido em {fmtDate(c.issuedOn)}{c.sourceName ? ` · ${c.sourceName}` : ''}</p>
              <NeOriginal c={c} contractId={contractId} canManage={d.canManage} />
              {(c.budgetLine || c.notes) && <p className="text-xs text-text">{c.budgetLine ? `Dotação ${c.budgetLine}` : ''}{c.budgetLine && c.notes ? ' · ' : ''}{c.notes ?? ''}</p>}
              {!!c.substitui.length && <p className="text-xs text-primary">Reempenho de {c.substitui.map((x) => x.number).join(', ')}</p>}
              {!!c.reempenhadaEm.length && <p className="text-xs text-primary">Saldo suprimido ({money(c.suppressedV4)}) reempenhado em {c.reempenhadaEm.map((x) => x.number).join(', ')}</p>}
              {!c.reempenhadaEm.length && c.suppressedV4 > 0 && <p className="text-xs text-[#C2610C]">{money(c.suppressedV4)} suprimidos, sem NE nova vinculada</p>}
            </div>
            <div className="flex flex-col items-end gap-1.5">
              {c.cancelledAt ? <Chip tone="red">Anulado</Chip> : c.suppressedV4 > 0 && c.balanceV4 <= 0 ? <Chip>Encerrada na virada</Chip> : c.carriedToYear && c.carriedToYear >= year && c.fiscalYear < year ? <Chip tone="blue">Saldo de {c.fiscalYear} em {year}</Chip> : validUntil(c) < year ? <Chip tone="yellow">Exercício anterior</Chip> : c.fiscalYear > year ? <Chip tone="blue">Exercício {c.fiscalYear}</Chip> : <Chip tone="green">Ativo</Chip>}
              {d.canManage && !c.cancelledAt && (
                <span className="flex gap-1">
                  <Button size="sm" variant="ghost" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEditing(c)}>Editar</Button>
                  <Button size="sm" variant="ghost" icon={<Trash2 className="h-3.5 w-3.5" />} disabled={!!consumed(c)} title={consumed(c) ?? undefined} onClick={() => setRemoving(c)}>Excluir</Button>
                </span>
              )}
            </div>
          </div>
          <div className="mt-2 flex items-baseline justify-between text-sm"><span className="text-muted">Valor da nota</span><span className="num font-semibold">{money(c.valueV4)}</span></div>
          <div className="flex items-baseline justify-between text-sm"><span className="text-muted">Saldo em R$</span><span className={clsx('num font-bold', c.balanceV4 < 0 ? 'text-danger' : c.balanceV4 === 0 ? 'text-muted' : 'text-ink')}>{money(c.balanceV4)}</span></div>
          {c.valueDeficitV4 > 0 && <p className="mt-1 text-xs font-semibold text-danger">Em {c.items.filter((i) => i.balanceV4 < 0).length} item(ns) o consumo passou do valor empenhado (preço reajustado): falta reforço de valor de {money(c.valueDeficitV4)}. Use “Reforçar / anular” no item.</p>}
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2"><span className="block h-full bg-primary" style={{ width: `${pctOf(c.valueV4 - c.balanceV4, c.valueV4)}%` }} /></div>
          {d.canManage && (atTurn(c) || !!c.carriedToYear) && !c.cancelledAt && (
            <div className="mt-2 flex flex-wrap items-center gap-2 border border-dashed border-line px-2 py-1.5 text-xs">
              <span className="mr-auto text-text">{atTurn(c) ? <>Virada de {validUntil(c)}: saldo de <b className="num">{money(c.balanceV4)}</b></> : <>Saldo de {c.fiscalYear} seguindo até {c.carriedToYear}</>}</span>
              {atTurn(c) && <Button size="sm" variant="ghost" onClick={() => setTurn({ c, action: 'anular' })}>Anular saldo</Button>}
              {atTurn(c) && <Button size="sm" onClick={() => setTurn({ c, action: 'seguir' })}>Seguir em {validUntil(c) + 1}</Button>}
              {!!c.carriedToYear && <Button size="sm" variant="ghost" onClick={() => setTurn({ c, action: 'desfazer' })}>Desfazer “seguir”</Button>}
            </div>
          )}
          {d.canManage && !!d.sources.length && !c.sourceId && !c.cancelledAt && (
            <label className="mt-2 flex items-center gap-2 text-xs text-[#C2610C]">Fonte de receita:
              <Select aria-label={`Fonte da ${c.number}`} className="h-8 w-48" value="" onChange={(e) => e.target.value && setSource.mutate({ c, sourceId: e.target.value })}><option value="">Definir…</option>{d.sources.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
            </label>
          )}
          <details className="mt-2">
            <summary className="cursor-pointer text-xs font-semibold text-primary">{c.items.length} item(ns) da nota</summary>
            <ul className="mt-1 divide-y divide-line text-xs">{c.items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span className="min-w-0 flex-1 truncate">Item {lineOf(i.lineId)?.itemNumber}{i.code ? ` · ${i.code}` : ''} · {lineOf(i.lineId)?.description}</span>
                <span className="num">{qty(i.qty4 + i.adjust4)} · saldo <b>{qty(i.balance4)}</b> · <span className={clsx(i.balanceV4 < 0 && 'font-semibold text-danger')}>{money(i.balanceV4)}</span></span>
                {d.canManage && !c.cancelledAt && c.items.length > 1 && <button type="button" className="text-muted hover:text-danger" aria-label={`Tirar o item ${lineOf(i.lineId)?.itemNumber ?? ''} da ${c.number}`} title="Tirar o item da NE" disabled={delItem.isPending} onClick={() => delItem.mutate(i.id)}><Trash2 className="h-3.5 w-3.5" /></button>}
                {d.canManage && !c.cancelledAt && <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setMove({ item: i, c })}>Reforçar / anular</button>}
                {!!i.moves.length && <ul className="w-full pl-2 text-2xs text-muted">{i.moves.map((m) => <li key={m.id}>{fmtDate(m.occurredOn)} · {m.kindLabel} de {m.kind === 'reforco_valor' ? money(m.value4 ?? 0) : `${qty(m.qty4)}${m.value4 != null ? ` (${money(m.value4)})` : ''}`} — {m.reason}</li>)}</ul>}
              </li>
            ))}</ul>
          </details>
        </article>
      ))}
    </div>
      {editing && <CommitmentModal d={d} contractId={contractId} editing={editing} onClose={() => setEditing(null)} />}
      {bulk && <BulkDeleteModal d={d} contractId={contractId} blocked={consumed} onClose={() => setBulk(false)} />}
      <ConfirmDialog open={!!removing} title={`Excluir o empenho ${removing?.number ?? ''}?`} tone="danger" confirmLabel="Excluir empenho" loading={del.isPending} onConfirm={() => removing && del.mutate(removing)} onCancel={() => setRemoving(null)}>
        A nota e os itens dela saem do contrato (o histórico registra a exclusão). Oportunidades que usavam este empenho passam a baixar pela regra do contrato, e medições em aberto são refeitas sem ele (o que não tiver outro empenho fica como pendência).
      </ConfirmDialog>
      {rollover && <RolloverModal d={d} contractId={contractId} onClose={() => setRollover(false)} />}
      <ConfirmDialog open={!!turn} tone={turn?.action === 'anular' ? 'danger' : undefined} title={turn?.action === 'anular' ? `Anular o saldo da ${turn.c.number}?` : turn?.action === 'seguir' ? `Seguir com a ${turn.c.number} em ${validUntil(turn.c) + 1}?` : `Desfazer o “seguir” da ${turn?.c.number ?? ''}?`} confirmLabel={turn?.action === 'anular' ? 'Anular saldo' : turn?.action === 'seguir' ? 'Seguir no ano seguinte' : 'Desfazer'} loading={turnover.isPending} onConfirm={() => turn && turnover.mutate(turn)} onCancel={() => setTurn(null)}>
        {turn?.action === 'anular' ? `O saldo de ${money(turn.c.balanceV4)} sai da nota (anulação em cada item, com histórico) e volta a ficar livre para empenhar no contrato, em uma NE nova.` : turn?.action === 'seguir' ? `O saldo de ${money(turn.c.balanceV4)} continua valendo em ${validUntil(turn.c) + 1} (restos a pagar): as medições de ${validUntil(turn.c) + 1} baixam primeiro nele. Depois use “Cobrir com empenho” nas pendências, se houver.` : 'A nota volta a valer só no seu exercício. Não pode ter baixado consumo depois dele.'}
      </ConfirmDialog>
      {move && <MoveModal contractId={contractId} item={move.item} c={move.c} line={lineOf(move.item.lineId)!} onClose={() => setMove(null)} onDone={() => { refresh(); toast({ tone: 'success', message: 'Movimentação registrada' }); setMove(null); }} />}
    </div>
  );
}

function MoveModal({ contractId, item, c, line, onClose, onDone }: { contractId: string; item: CItem; c: Commitment; line: Line; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [v, setV] = useState({ kind: (item.balanceV4 < 0 ? 'reforco_valor' : 'anulacao') as 'reforco' | 'anulacao' | 'supressao' | 'reforco_valor', qty: '', value: item.balanceV4 < 0 ? (-item.balanceV4 / 10_000).toFixed(2).replace('.', ',') : '', occurredOn: new Date().toISOString().slice(0, 10), reason: '' });
  const byValue = v.kind === 'reforco_valor';
  const save = useMutation({ mutationFn: () => api(`/contracts/${contractId}/commitment-items/${item.id}/moves`, { method: 'POST', body: { kind: v.kind, occurredOn: v.occurredOn, reason: v.reason, ...(byValue ? { value: parseNum(v.value) } : { qty: parseNum(v.qty) }) } }), onSuccess: onDone, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Modal open onClose={onClose} title={`${c.number} · item ${line.itemNumber}`} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!parseNum(byValue ? v.value : v.qty) || v.reason.trim().length < 5} loading={save.isPending} onClick={() => save.mutate()}>Registrar</Button></>}>
      <p className="mb-3 text-sm text-muted">Saldo deste item na nota: {qty(item.balance4)} {line.unit} e {money(item.balanceV4)} (empenhado a {price(item.price4)}; consumido pelo preço de cada medição). Na virada do exercício use o botão “Virada de exercício”: ele suprime o saldo e liga a NE nova.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Movimentação" htmlFor="mv-k"><Select id="mv-k" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as typeof v.kind })}><option value="anulacao">Anulação parcial</option><option value="supressao">Supressão</option><option value="reforco">Reforço de quantidade</option><option value="reforco_valor">Reforço de valor (R$)</option></Select></FormField>
        {byValue ? <FormField label="Valor (R$)" htmlFor="mv-v" hint="Depois de reajuste: a nota ganha valor sem mudar a quantidade"><Input id="mv-v" inputMode="decimal" value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} /></FormField>
          : <FormField label={`Quantidade (${line.unit})`} htmlFor="mv-q"><Input id="mv-q" inputMode="decimal" value={v.qty} onChange={(e) => setV({ ...v, qty: e.target.value })} /></FormField>}
        <FormField label="Data" htmlFor="mv-d"><Input id="mv-d" type="date" value={v.occurredOn} onChange={(e) => setV({ ...v, occurredOn: e.target.value })} /></FormField>
        <FormField label="Justificativa" htmlFor="mv-r" className="sm:col-span-2"><Textarea id="mv-r" rows={2} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} /></FormField>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ medições
function Measurements({ d, contractId }: { d: Data; contractId: string }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const [showOld, setShowOld] = useState(false);
  const [invoice, setInvoice] = useState<Measurement | null>(null);
  const [revise, setRevise] = useState<Measurement | null>(null);
  const [edit, setEdit] = useState<Measurement | null>(null);
  const [bulkDel, setBulkDel] = useState(false);
  const delM = useMutation({ mutationFn: (m: Measurement) => api(`/contracts/${contractId}/measurements/${m.id}`, { method: 'DELETE' }), onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Medição excluída: o saldo voltou aos itens e empenhos' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const act = useMutation({ mutationFn: (x: { m: Measurement; action: string; reason?: string }) => api(`/contracts/${contractId}/measurements/${x.m.id}/status`, { method: 'POST', body: { action: x.action, reason: x.reason } }), onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Medição atualizada' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const list = d.measurements.filter((m) => showOld || !m.superseded).sort((a, b) => b.competence.localeCompare(a.competence) || b.createdAt.localeCompare(a.createdAt));
  const byComp = [...new Set(list.map((m) => m.competence))];
  const revised = d.measurements.filter((m) => m.version > 1 && !m.superseded).length;
  if (!d.measurements.length) return <div className="p-5"><EmptyState title="Nenhuma medição" description="Use “Nova medição” todo mês (franquia) e a cada serviço avulso. Vendas ganhas na pipeline criam a medição sozinhas." /></div>;
  return (
    <div className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-2 text-muted">{revised ? `${revised} medição(ões) revisada(s)` : 'Nenhuma medição revisada'}{d.canManage && <Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4" />} onClick={() => setBulkDel(true)}>Excluir medições</Button>}</span>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} />Mostrar versões anteriores (revisadas)</label>
      </div>
      {byComp.map((comp) => (
        <div key={comp} className="mb-4">
          <h3 className="mb-1.5 text-xs font-semibold uppercase text-muted">{monthLabel(comp)}</h3>
          <ul className="space-y-2">{list.filter((m) => m.competence === comp).map((m) => (
            <li key={m.id} className={clsx('border border-line p-3', (m.superseded || m.status === 'cancelada') && 'opacity-60')}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-ink">{m.title}{m.version > 1 && <span className="ml-1.5 text-xs font-normal text-muted">versão {m.version}</span>}</p>
                  <p className="text-xs text-muted">{MEASUREMENT_KIND_LABELS[m.kind]} · {m.items.length} item(ns){m.opportunityId ? <> · <Link className="link" to={`/opportunities/${m.opportunityId}`}>da pipeline</Link></> : ''}{m.invoiceNumber ? ` · NF ${m.invoiceNumber} de ${fmtDate(m.invoiceDate)}` : ''}</p>
                  {m.revisionReasonLabel && <p className="text-xs text-[#C2610C]">Revisada: {m.revisionReasonLabel} — {m.revisionNote}</p>}
                </div>
                <div className="text-right">
                  <p className="num font-bold text-ink">{money(m.valueV4)}</p>
                  <div className="mt-0.5 flex flex-wrap justify-end gap-1">{m.superseded ? <Chip>Substituída</Chip> : <Chip tone={STATUS_TONE[m.status]}>{m.statusLabel}</Chip>}{m.uncoveredV4 > 0 && !m.superseded && <Chip tone="red">{money(m.uncoveredV4)} sem empenho</Chip>}</div>
                </div>
              </div>
              {d.canManage && !m.superseded && m.status === 'cancelada' && (
                <div className="mt-2"><Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4" />} loading={delM.isPending} onClick={() => { if (confirm(`Excluir a medição "${m.title}"?`)) delM.mutate(m); }}>Excluir</Button></div>
              )}
              {d.canManage && !m.superseded && m.status !== 'cancelada' && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {m.status === 'elaboracao' && <Button size="sm" variant="ghost" onClick={() => setEdit(m)}>Editar</Button>}
                  {m.status === 'elaboracao' && <Button size="sm" icon={<Send className="h-4 w-4" />} onClick={() => act.mutate({ m, action: 'enviar' })}>Enviar ao órgão</Button>}
                  {['elaboracao', 'enviada'].includes(m.status) && <Button size="sm" icon={<ShieldCheck className="h-4 w-4" />} onClick={() => act.mutate({ m, action: 'atestar' })}>Atestada</Button>}
                  <Button size="sm" variant="ghost" icon={<RotateCcw className="h-4 w-4" />} onClick={() => setRevise(m)}>Revisar</Button>
                  <Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4" />} loading={delM.isPending} onClick={() => { if (confirm(`Excluir a medição "${m.title}" (${m.statusLabel.toLowerCase()})${m.version > 1 ? ' com as versões anteriores' : ''}? O saldo volta aos itens do contrato e aos empenhos.`)) delM.mutate(m); }}>Excluir</Button>
                  {['elaboracao', 'enviada'].includes(m.status) && <Button size="sm" variant="ghost" onClick={() => { const r = prompt('Motivo do cancelamento'); if (r && r.trim().length >= 5) act.mutate({ m, action: 'cancelar', reason: r }); }}>Cancelar</Button>}
                </div>
              )}
            </li>
          ))}</ul>
        </div>
      ))}
      {invoice && <InvoiceModal contractId={contractId} m={invoice} onClose={() => setInvoice(null)} />}
      {revise && <MeasurementModal d={d} contractId={contractId} revise={revise} onClose={() => setRevise(null)} />}
      {edit && <MeasurementModal d={d} contractId={contractId} edit={edit} onClose={() => setEdit(null)} />}
      {bulkDel && <BulkDeleteMeasurementsModal d={d} contractId={contractId} onClose={() => setBulkDel(false)} />}
    </div>
  );
}

function InvoiceModal({ contractId, m, onClose }: { contractId: string; m: Measurement; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const [v, setV] = useState({ invoiceNumber: '', invoiceDate: new Date().toISOString().slice(0, 10), value: (m.valueV4 / 10_000).toFixed(2).replace('.', ',') });
  const save = useMutation({ mutationFn: () => api(`/contracts/${contractId}/measurements/${m.id}/status`, { method: 'POST', body: { action: 'faturar', invoiceNumber: v.invoiceNumber, invoiceDate: v.invoiceDate, invoiceCents: Math.round((parseNum(v.value) ?? 0) * 100) } }), onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Faturada' }); onClose(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Modal open onClose={onClose} title={`Faturar · ${m.title}`} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!v.invoiceNumber.trim()} loading={save.isPending} onClick={() => save.mutate()}>Registrar nota</Button></>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField label="Nº da NF" htmlFor="nf-n"><Input id="nf-n" value={v.invoiceNumber} onChange={(e) => setV({ ...v, invoiceNumber: e.target.value })} /></FormField>
        <FormField label="Data" htmlFor="nf-d"><Input id="nf-d" type="date" value={v.invoiceDate} onChange={(e) => setV({ ...v, invoiceDate: e.target.value })} /></FormField>
        <FormField label="Valor (R$)" htmlFor="nf-v" hint="2 casas; vem da medição"><Input id="nf-v" inputMode="decimal" value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} /></FormField>
      </div>
    </Modal>
  );
}

/** Nova medição, edição (em elaboração) ou revisão (nova versão com motivo). */
function MeasurementModal({ d, contractId, onClose, revise, edit }: { d: Data; contractId: string; onClose: () => void; revise?: Measurement; edit?: Measurement }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const base = revise ?? edit;
  const [v, setV] = useState({ competence: base?.competence ?? d.today.slice(0, 7), kind: (base?.kind ?? 'mensal') as MeasurementKind, title: base?.title ?? `Medição ${monthLabel(d.today.slice(0, 7))}`, reason: 'erro_quantidade', note: '' });
  const [qtys, setQtys] = useState<Record<string, string>>(() => Object.fromEntries((base?.items ?? []).map((x) => [x.lineId, String(x.qty4 / 10_000).replace('.', ',')])));
  const [filter, setFilter] = useState('');
  const recurring = d.lines.filter((l) => l.classification === 'recorrente');
  const missingFranchise = recurring.filter((l) => !l.monthlyQty4);
  const fillMonthly = () => setQtys((q) => ({ ...q, ...Object.fromEntries(recurring
    .filter((l) => l.monthlyQty4 && !q[l.id]?.trim())
    .map((l) => [l.id, String(fromQ4n(l.monthlyQty4!)).replace('.', ',')])) }));
  const items = Object.entries(qtys).map(([lineId, s]) => ({ lineId, qty: parseNum(s) })).filter((x): x is { lineId: string; qty: number } => !!x.qty && x.qty > 0);
  const total = items.reduce((a, x) => a + Math.round(x.qty * (d.lines.find((l) => l.id === x.lineId)?.price4 ?? 0)), 0);
  const save = useMutation({
    mutationFn: () => (revise ? api(`/contracts/${contractId}/measurements/${revise.id}/revise`, { method: 'POST', body: { reason: v.reason, note: v.note, items } })
      : edit ? api(`/contracts/${contractId}/measurements/${edit.id}`, { method: 'PATCH', body: { title: v.title, items } })
        : api<{ uncoveredV4: number }>(`/contracts/${contractId}/measurements`, { method: 'POST', body: { competence: v.competence, kind: v.kind, title: v.title, items } })),
    onSuccess: (r) => { refresh(); const u = (r as { uncoveredV4?: number; invoiceCorrection?: boolean }); toast({ tone: u.uncoveredV4 ? 'warning' as 'success' : 'success', message: revise ? (u.invoiceCorrection ? 'Revisada. A medição já tinha NF: emita carta de correção ou NF complementar.' : 'Revisada: nova versão registrada') : u.uncoveredV4 ? `Medição registrada com ${money(u.uncoveredV4)} aguardando empenho` : 'Medição registrada' }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const shown = d.lines.filter((l) => !filter.trim() || `${l.itemNumber} ${l.description}`.toLowerCase().includes(filter.toLowerCase()) || qtys[l.id]);
  return (
    <Modal open onClose={onClose} size="xl" title={revise ? `Revisar · ${revise.title}` : edit ? `Editar · ${edit.title}` : 'Nova medição'}
      footer={<><span className="mr-auto text-sm text-text">Total: <b className="num">{money(total)}</b> · {items.length} item(ns)</span><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!items.length || (!!revise && v.note.trim().length < 10)} loading={save.isPending} onClick={() => save.mutate()}>{revise ? 'Registrar revisão' : 'Salvar medição'}</Button></>}>
      {revise && (
        <div className="mb-3 grid gap-3 border border-warning/40 bg-warning-soft/40 p-3 sm:grid-cols-[220px_1fr]">
          <FormField label="Motivo" htmlFor="rv-r"><Select id="rv-r" value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })}>{REVISION_REASONS.map((r) => <option key={r} value={r}>{REVISION_REASON_LABELS[r]}</option>)}</Select></FormField>
          <FormField label="Justificativa" htmlFor="rv-n" hint="A versão anterior fica no histórico"><Input id="rv-n" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></FormField>
        </div>
      )}
      {!revise && (
        <div className="mb-3 grid gap-3 sm:grid-cols-3">
          <FormField label="Competência" htmlFor="ms-c"><Input id="ms-c" type="month" disabled={!!edit} value={v.competence} onChange={(e) => setV({ ...v, competence: e.target.value })} /></FormField>
          <FormField label="Tipo" htmlFor="ms-k"><Select id="ms-k" disabled={!!edit} value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as MeasurementKind })}>{MEASUREMENT_KINDS.map((k) => <option key={k} value={k}>{MEASUREMENT_KIND_LABELS[k]}</option>)}</Select></FormField>
          <FormField label="Descrição" htmlFor="ms-t"><Input id="ms-t" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="Ex.: 1ª migração das escolas" /></FormField>
        </div>
      )}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Input aria-label="Filtrar itens" className="h-9 max-w-xs" placeholder="Filtrar item…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        {recurring.some((l) => l.monthlyQty4) && <Button size="sm" variant="ghost" onClick={fillMonthly}>Preencher a franquia mensal</Button>}
        <span className="text-xs text-muted">Informe só a quantidade medida; o sistema calcula o valor e tira do empenho mais antigo do ano.</span>
      </div>
      {missingFranchise.length > 0 && <div className="mb-2"><Notice tone="warning">
        Franquia mensal não informada: {missingFranchise.map((l) => `Item ${l.itemNumber} · ${l.description}`).join('; ')}. Informe a quantidade medida manualmente.
      </Notice></div>}
      <div className="max-h-[50vh] overflow-auto border border-line">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-surface-2 text-left text-xs text-muted"><tr><th className="px-2 py-1.5">Item</th><th className="px-2 py-1.5">Especificação</th><th className="px-2 py-1.5 text-right">Saldo do contrato</th><th className="px-2 py-1.5 text-right">Saldo do empenho</th><th className="w-32 px-2 py-1.5 text-right">Qtde medida</th><th className="px-2 py-1.5 text-right">Valor</th></tr></thead>
          <tbody>{shown.map((l) => {
            const own = base?.items.find((x) => x.lineId === l.id)?.qty4 ?? 0;
            const free = l.balance.available4 + (base && base.status !== 'cancelada' ? own : 0);
            const n = parseNum(qtys[l.id] ?? '');
            const over = n != null && n * 10_000 > free + 0.5;
            const noNe = n != null && n * 10_000 > l.balance.commitmentBalance4 + own;
            return (
              <tr key={l.id} className="border-t border-line">
                <td className="px-2 py-1.5 font-semibold">{l.itemNumber}</td>
                <td className="max-w-[340px] px-2 py-1.5"><span className="line-clamp-1" title={l.description}>{l.description}</span><span className="text-2xs text-muted">{l.unit} · {money(l.price4)}</span></td>
                <td className="num px-2 py-1.5 text-right">{qty(free)}</td>
                <td className="num px-2 py-1.5 text-right">{qty(l.balance.commitmentBalance4 + own)}</td>
                <td className="px-2 py-1.5"><Input aria-label={`Quantidade do item ${l.itemNumber}`} inputMode="decimal" className={clsx('num h-8 text-right', over && 'border-danger')} value={qtys[l.id] ?? ''} onChange={(e) => setQtys({ ...qtys, [l.id]: e.target.value })} />
                  {over ? <span className="block text-2xs text-danger">passa do contrato</span> : noNe ? <span className="block text-2xs text-[#C2610C]">parte sem empenho</span> : null}</td>
                <td className="num px-2 py-1.5 text-right">{n ? money(Math.round(n * l.price4)) : '—'}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ pendências
function Pendencias({ d, contractId }: { d: Data; contractId: string }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const cover = useMutation({ mutationFn: () => api<{ coveredV4: number }>(`/contracts/${contractId}/commitment-control/cover`, { method: 'POST' }), onSuccess: (r) => { refresh(); toast({ tone: 'success', message: r.coveredV4 ? `${money(r.coveredV4)} cobertos pelos empenhos` : 'Nenhum empenho com saldo para cobrir' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const days = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [retroNf, setRetroNf] = useState(false);
  const retros = d.pendencias.filter((p) => p.kind === 'retroativo');
  const chosen = retros.filter((p) => pick[p.retroId!]);
  if (!d.pendencias.length) return <div className="p-5"><EmptyState icon={<CheckCircle2 className="h-8 w-8 text-success" />} title="Sem pendências" description="Tudo o que foi medido tem empenho." /></div>;
  const total = d.pendencias.reduce((a, p) => a + p.valueV4, 0);
  return (
    <div className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink">Em risco: <b className="num">{money(total)}</b></p>
        <div className="flex flex-wrap gap-2">
          {d.canManage && !!retros.length && <Button size="sm" disabled={!chosen.length} onClick={() => setRetroNf(true)}>Faturar retroativo selecionado{chosen.length ? ` (${chosen.length})` : ''}</Button>}
          {d.canManage && d.pendencias.some((p) => p.kind === 'aguardando_empenho') && <Button size="sm" loading={cover.isPending} onClick={() => cover.mutate()}>Cobrir com os empenhos disponíveis</Button>}
        </div>
      </div>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted"><tr><th className="py-1.5">Tipo</th><th className="py-1.5">Medição</th><th className="py-1.5">Competência</th><th className="py-1.5 text-right">Há</th><th className="py-1.5 text-right">Valor</th></tr></thead>
        <tbody>{d.pendencias.sort((a, b) => a.since.localeCompare(b.since)).map((p) => (
          <tr key={p.kind + p.measurementId + (p.retroId ?? '')} className="border-t border-line">
            <td className="py-2">{p.retroId && d.canManage && <input type="checkbox" className="mr-2 align-middle" aria-label={`Selecionar ${p.title}`} checked={!!pick[p.retroId]} onChange={(e) => setPick({ ...pick, [p.retroId!]: e.target.checked })} />}<Chip tone={p.kind === 'aguardando_empenho' || p.kind === 'reforco_valor' ? 'red' : p.kind === 'retroativo' ? 'blue' : 'yellow'}>{p.label}</Chip></td>
            <td className="py-2">{p.title}</td><td className="py-2">{monthLabel(p.competence)}</td>
            <td className={clsx('num py-2 text-right', days(p.since) > d.settings.agingDays ? 'font-semibold text-danger' : '')}>{days(p.since)} dia(s)</td>
            <td className="num py-2 text-right font-semibold">{money(p.valueV4)}</td>
          </tr>
        ))}</tbody>
      </table>
      {retroNf && <RetroInvoiceModal contractId={contractId} items={chosen} onClose={() => { setRetroNf(false); setPick({}); }} />}
    </div>
  );
}

// ------------------------------------------------------------------ cadastro e importação
function LinesModal({ contractId, onClose }: { contractId: string; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const blank = { itemNumber: '', description: '', unit: 'UNIDADE', classification: 'demanda' as LineClass, qty: '', price: '', monthlyQty: '' };
  const [rows, setRows] = useState([blank]);
  const save = useMutation({ mutationFn: () => api(`/contracts/${contractId}/lines`, { method: 'POST', body: { items: rows.filter((r) => r.description.trim()).map((r) => ({ itemNumber: r.itemNumber.trim(), description: r.description.trim(), unit: r.unit.trim(), classification: r.classification, qty: parseNum(r.qty) ?? 0, price: parseNum(r.price) ?? 0, monthlyQty: parseNum(r.monthlyQty) })) } }), onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Itens incluídos' }); onClose(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const set = (i: number, p: Partial<typeof blank>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...p } : r)));
  return (
    <Modal open onClose={onClose} size="xl" title="Incluir itens do contrato" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={save.isPending} disabled={!rows.some((r) => r.description.trim() && r.itemNumber.trim())} onClick={() => save.mutate()}>Incluir</Button></>}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="text-left text-xs text-muted"><tr><th className="py-1">Item</th><th className="py-1">Especificação</th><th className="py-1">Unidade</th><th className="py-1">Tipo</th><th className="py-1">Quantidade na vigência</th><th className="py-1">Preço unitário (R$)</th><th className="py-1">Quantidade mensal (franquia)</th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i}>
              <td className="py-1 pr-1"><Input aria-label={`Item ${i + 1}`} className="h-9 w-16" value={r.itemNumber} onChange={(e) => set(i, { itemNumber: e.target.value })} /></td>
              <td className="py-1 pr-1"><Input aria-label={`Especificação ${i + 1}`} className="h-9" value={r.description} onChange={(e) => set(i, { description: e.target.value })} /></td>
              <td className="py-1 pr-1"><Input aria-label={`Unidade ${i + 1}`} className="h-9 w-24" value={r.unit} onChange={(e) => set(i, { unit: e.target.value })} /></td>
              <td className="py-1 pr-1"><Select aria-label={`Tipo ${i + 1}`} className="h-9 w-36" value={r.classification} onChange={(e) => set(i, { classification: e.target.value as LineClass })}>{LINE_CLASSES.map((c) => <option key={c} value={c}>{LINE_CLASS_LABELS[c]}</option>)}</Select></td>
              <td className="py-1 pr-1"><Input aria-label={`Quantidade ${i + 1}`} inputMode="decimal" className="h-9 w-24" value={r.qty} onChange={(e) => set(i, { qty: e.target.value })} /></td>
              <td className="py-1 pr-1"><Input aria-label={`Valor ${i + 1}`} inputMode="decimal" className="h-9 w-28" value={r.price} onChange={(e) => set(i, { price: e.target.value })} /></td>
              <td className="py-1"><Input aria-label={`Mensal ${i + 1}`} inputMode="decimal" className="h-9 w-24" disabled={r.classification !== 'recorrente'} value={r.monthlyQty} onChange={(e) => set(i, { monthlyQty: e.target.value })} /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <Button size="sm" variant="ghost" className="mt-2" icon={<Plus className="h-4 w-4" />} onClick={() => setRows([...rows, blank])}>Outro item</Button>
    </Modal>
  );
}

type NeDraft = { key: number; number: string; issuedOn: string; fiscalYear: string; source: string; sourceId: string; budgetLine: string; notes: string; qtys: Record<string, { qty: string; code: string }> };

/** Exercício (ano de vigência) da NE: o escolhido, senão o ano do número (2026NE…), senão o da emissão. */
const fyOf = (ne: Pick<NeDraft, 'fiscalYear' | 'number' | 'issuedOn'>) => Number(ne.fiscalYear) || Number(/^(\d{4})NE/i.exec(ne.number.trim())?.[1]) || Number(ne.issuedOn.slice(0, 4)) || null;

/**
 * Lançamento de empenho ao lado dos itens do contrato: à esquerda a lista de itens com a quantidade de cada NE, à direita os
 * dados completos da nota com o exercício (ano de vigência). Várias NEs no mesmo ano ou mês, cada uma à parte, até o saldo
 * total do contrato no exercício. "Reforço" só existe sobre uma NE já lançada.
 */
function CommitmentModal({ d, contractId, onClose, editing, initial, warnings }: { d: Data; contractId: string; onClose: () => void; /** NE a editar (um só formulário, salva por PUT) */ editing?: Commitment; /** NEs vindas do modelo importado, para conferir antes de registrar */ initial?: NeDraft[]; warnings?: string[] }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const year = Number(d.today.slice(0, 4));
  const blank = (key: number): NeDraft => ({ key, number: '', issuedOn: d.today, fiscalYear: String(year), source: '', sourceId: '', budgetLine: '', notes: '', qtys: {} });
  const fromNe = (c: Commitment): NeDraft => ({ key: 1, number: c.number, issuedOn: c.issuedOn, fiscalYear: String(c.fiscalYear), source: c.sourceId ? '' : c.source ?? '', sourceId: c.sourceId ?? '', budgetLine: c.budgetLine ?? '', notes: c.notes ?? '', qtys: Object.fromEntries(c.items.map((i) => [i.lineId, { qty: String(fromQ4n(i.qty4)).replace('.', ','), code: i.code ?? '' }])) });
  const [mode, setMode] = useState<'nova' | 'reforco'>('nova');
  const [search, setSearch] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const lineById = useMemo(() => new Map(d.lines.map((line) => [line.id, line])), [d.lines]);
  const originalPrices = useMemo(() => new Map(editing?.items.map((item) => [item.lineId, item.price4])), [editing]);
  const term = normDesc(search);
  const shown = useMemo(() => d.lines.filter((line) => !term
    || [line.itemNumber, line.arpItemNumber, line.description].some((field) => field && normDesc(field).includes(term))), [d.lines, term]);
  const [nes, setNes] = useState<NeDraft[]>(editing ? [fromNe(editing)] : initial?.length ? initial.map((x) => ({ ...x, fiscalYear: x.fiscalYear || String(fyOf(x) ?? year) })) : [blank(1)]);
  const [open, setOpen] = useState(nes[0]!.key);
  const set = (key: number, p: Partial<NeDraft>) => setNes((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const priceFor = (ne: NeDraft, line: Line) => originalPrices.get(line.id) ?? (ne.issuedOn ? commitmentIssuePrice4(line, ne.issuedOn) : null);
  const itemsOf = (ne: NeDraft) => Object.entries(ne.qtys).flatMap(([lineId, input]) => {
    const line = lineById.get(lineId);
    const quantity = parseNum(input.qty);
    if (!line || !quantity || q4(quantity) <= 0) return [];
    const price4 = priceFor(ne, line);
    const amount4 = price4 === null ? null : value4(q4(quantity), price4);
    return [{ line, quantity, code: input.code.trim() || null, price4, amount4 }];
  });
  const totalOf = (ne: NeDraft) => {
    const items = itemsOf(ne);
    return items.length && items.every((item) => item.amount4 != null)
      ? commitmentAmountCents(items.reduce((sum, item) => sum + item.amount4!, 0)) : 0;
  };
  // saldo para empenhar no exercício da NE, já descontando as NEs anteriores deste lançamento (do mesmo ano ou de anos que ainda valem)
  const leftFor = (ne: NeDraft, lineId: string) => {
    const fy = fyOf(ne) ?? year;
    const before = nes.filter((x) => x.key < ne.key && (fyOf(x) ?? year) >= fy).reduce((a, x) => a + Math.round((parseNum(x.qtys[lineId]?.qty ?? '') ?? 0) * 10_000), 0);
    return leftToCommit(d, lineId, fy, editing?.id) - before - (editing?.items.find((i) => i.lineId === lineId)?.adjust4 ?? 0);
  };
  const overOf = (ne: NeDraft) => itemsOf(ne).flatMap((x) => { const left = Math.max(0, leftFor(ne, x.line.id)); return q4(x.quantity) > left ? [{ l: x.line, left }] : []; });
  const missing = (ne: NeDraft) => [!ne.number.trim() && 'número', !ne.issuedOn && 'data de emissão', !fyOf(ne) && 'exercício', !itemsOf(ne).length && 'itens', Object.values(ne.qtys).some(({ qty: input }) => {
    const quantity = parseNum(input);
    return !!input.trim() && (quantity == null || quantity < 0 || quantity > 1_000_000_000 || (quantity > 0 && q4(quantity) === 0));
  }) && 'quantidade inválida', d.settings.allocation === 'rateio' && !ne.sourceId && 'fonte de receita', overOf(ne).length > 0 && 'quantidade acima do saldo'].filter(Boolean) as string[];
  const problems = nes.map((ne) => ({ ne, m: missing(ne) })).filter((x) => x.m.length);
  const total = nes.reduce((a, ne) => a + totalOf(ne), 0);
  const payload = (ne: NeDraft) => ({ number: ne.number.trim().toUpperCase(), issuedOn: ne.issuedOn, fiscalYear: fyOf(ne) ?? undefined, ...(d.sources.length ? { sourceId: ne.sourceId || null } : { source: ne.source.trim() || null }), budgetLine: ne.budgetLine.trim() || null, notes: ne.notes.trim() || null, items: itemsOf(ne).map(({ line, quantity, code, price4 }) => ({
    lineId: line.id, qty: quantity, code, expectedPrice4: price4 ?? undefined,
  })) });
  const save = useMutation({
    mutationFn: () => editing ? api(`/contracts/${contractId}/commitment-control/commitments/${editing.id}`, { method: 'PUT', body: payload(nes[0]!) }) : api(`/contracts/${contractId}/commitment-control/commitments/batch`, { method: 'POST', body: { commitments: nes.map(payload) } }),
    onSuccess: () => { refresh(); toast({ tone: 'success', message: editing ? 'Empenho atualizado' : nes.length > 1 ? `${nes.length} empenhos registrados` : 'Empenho registrado' }); onClose(); },
    onError: (e) => {
      refresh();
      setReviewing(false);
      toast({ tone: 'error', message: errMsg(e) });
    },
  });
  const fillAll = (ne: NeDraft) => set(ne.key, { qtys: Object.fromEntries(d.lines.map((l) => [l, Math.max(0, leftFor(ne, l.id))] as const).filter(([, q]) => q > 0).map(([l, q]) => [l.id, { qty: String(q / 10_000).replace('.', ','), code: ne.qtys[l.id]?.code ?? '' }])) });
  const add = () => { const key = Math.max(...nes.map((x) => x.key)) + 1; const prev = nes.find((x) => x.key === open) ?? nes.at(-1)!; setNes((xs) => [...xs, { ...blank(key), fiscalYear: prev.fiscalYear, sourceId: prev.sourceId, source: prev.source, budgetLine: prev.budgetLine }]); setOpen(key); };
  const ne = nes.find((x) => x.key === open) ?? nes[0]!;
  const fy = fyOf(ne) ?? year;
  const years = [year - 1, year, year + 1, year + 2];
  if (mode === 'reforco') return <ReinforceModal d={d} contractId={contractId} onClose={onClose} onBack={() => setMode('nova')} />;
  if (reviewing) return (
    <Modal key="review" open onClose={() => { if (!save.isPending) setReviewing(false); }} size="xl" title="Conferir itens da nota de empenho"
      footer={<>
        <span className="mr-auto text-sm">Total {nes.length > 1 ? 'das notas' : 'da nota'} <b className="num">{fmtBRL(total)}</b></span>
        <Button data-autofocus disabled={save.isPending} onClick={() => setReviewing(false)}>Voltar ao lançamento</Button>
        <Button variant="primary" disabled={!!problems.length} loading={save.isPending} onClick={() => save.mutate()}>
          {editing ? 'Salvar alterações' : nes.length > 1 ? 'Registrar todos' : 'Registrar'}
        </Button>
      </>}>
      <div className="space-y-4">
        {nes.map((note) => (
          <section key={note.key} className="rounded-md border border-line">
            <header className="flex flex-wrap justify-between gap-2 border-b border-line px-3 py-2">
              <h3 className="font-semibold">{note.number.trim().toUpperCase()} · {fmtDate(note.issuedOn)} · Exercício {fyOf(note)}</h3>
              <p className="text-sm">Valor da nota <b className="num">{fmtBRL(totalOf(note))}</b></p>
            </header>
            <ul className="divide-y divide-line">
              {itemsOf(note).map(({ line, quantity, code, price4, amount4 }) => (
                <li key={line.id} className="px-3 py-2">
                  <p className="text-sm font-semibold">Item {line.itemNumber}{line.arpItemNumber ? ` · ARP ${line.arpItemNumber}` : ''}</p>
                  <p className="break-words text-sm">{line.description}</p>
                  <dl className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
                    <div><dt className="text-muted">Código na NE</dt><dd className="break-words">{code ?? '—'}</dd></div>
                    <div><dt className="text-muted">Unidade</dt><dd>{line.unit}</dd></div>
                    <div><dt className="text-muted">Quantidade</dt><dd className="num">{qty(q4(quantity))}</dd></div>
                    <div><dt className="text-muted">Preço unitário</dt><dd className="num">{price4 == null ? '—' : price(price4)}</dd></div>
                    <div><dt className="text-muted">Subtotal</dt><dd className="num font-semibold">{amount4 == null ? '—' : fmtBRL(cents(amount4))}</dd></div>
                  </dl>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Modal>
  );
  return (
    <Modal key="entry" open onClose={onClose} size="xl" title={editing ? `Editar empenho ${editing.number}` : nes.length > 1 ? `Registrar ${nes.length} empenhos (NE)` : 'Registrar empenho (NE)'}
      footer={<><span className="mr-auto text-sm">{nes.length > 1 ? `${nes.length} notas · ` : ''}Valor: <b className="num">{fmtBRL(total)}</b></span><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!!problems.length} title={problems.length ? `Falta: ${problems.map((p) => `${p.ne.number || `NE ${nes.indexOf(p.ne) + 1}`} (${p.m.join(', ')})`).join('; ')}` : undefined} onClick={() => setReviewing(true)}>Conferir nota</Button></>}>
      {!editing && !initial?.length && (
        <div className="mb-3 flex flex-wrap items-center gap-2 border-b border-line pb-3" role="group" aria-label="Tipo de lançamento">
          <Button size="sm" variant="primary" aria-pressed>Nova NE</Button>
          <Button size="sm" disabled={!d.commitments.some((c) => !c.cancelledAt && validUntil(c) >= year)} title="Acrescenta quantidade a uma NE já lançada" onClick={() => setMode('reforco')}>Reforço de NE já lançada</Button>
          <span className="text-xs text-muted">Pode haver várias NEs no mesmo ano e no mesmo mês; a soma não passa do saldo do contrato no exercício.</span>
        </div>
      )}
      {editing ? <p className="mb-3 text-sm text-muted">Altere os dados e as quantidades da nota. Nenhum item fica abaixo do que já foi consumido ou reservado em oportunidade.</p> : initial?.length ? <p className="mb-3 text-sm text-muted">{initial.length} nota(s) lidas do modelo. Confira e registre; dá para ajustar qualquer campo antes.</p> : null}
      {!!warnings?.length && <div className="mb-3"><Notice tone="warning"><p className="font-semibold">Linhas do arquivo que ficaram de fora:</p><ul className="list-disc pl-5">{warnings.slice(0, 8).map((w) => <li key={w}>{w}</li>)}</ul>{warnings.length > 8 && <p>e mais {warnings.length - 8}.</p>}</Notice></div>}
      {/* uma aba por NE deste lançamento */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Notas deste lançamento">
        {nes.map((x, i) => {
          const m = missing(x);
          return (
            <span key={x.key} className={clsx('flex items-center border text-sm', x.key === ne.key ? 'border-primary bg-primary-soft' : 'border-line')}>
              <button type="button" role="tab" aria-selected={x.key === ne.key} className="px-2.5 py-1 text-left" onClick={() => setOpen(x.key)}>
                <b className="text-ink">{x.number.trim().toUpperCase() || `Nota ${i + 1}`}</b> <span className="text-xs text-muted">{fyOf(x) ?? '—'} · <span className="num">{fmtBRL(totalOf(x))}</span></span>{m.length ? <span className="ml-1 text-xs text-[#C2610C]">•</span> : null}
              </button>
              {nes.length > 1 && !editing && <button type="button" className="px-1.5 text-muted hover:text-danger" aria-label={`Tirar ${x.number || `nota ${i + 1}`}`} onClick={() => { setNes((xs) => xs.filter((y) => y.key !== x.key)); if (x.key === ne.key) setOpen(nes.find((y) => y.key !== x.key)!.key); }}><Trash2 className="h-3.5 w-3.5" /></button>}
            </span>
          );
        })}
        {!editing && <Button size="sm" variant="ghost" icon={<Plus className="h-4 w-4" />} disabled={nes.length >= 20} onClick={add}>Adicionar outra NE</Button>}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* itens do contrato */}
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Input ref={searchRef} aria-label="Buscar item do contrato" type="search" className="w-full sm:max-w-sm"
              placeholder="Número do item, ARP ou descrição" value={search} onChange={(e) => setSearch(e.target.value)} />
            {search && <Button size="sm" onClick={() => { setSearch(''); searchRef.current?.focus(); }}>Limpar busca</Button>}
            <span role="status" className="text-xs text-muted">{shown.length} de {d.lines.length} item(ns) do contrato</span>
          </div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => fillAll(ne)}>Preencher todos com o saldo de {fy}</Button>
            <span className="text-xs text-muted">O preço segue o mês da emissão. Na edição, os itens já registrados mantêm seu preço.</span>
          </div>
          {shown.length === 0 ? <EmptyState title="Nenhum item encontrado" description="Busque por outro número ou trecho da descrição, ou limpe a busca." /> : (
            <ul className="max-h-[52vh] divide-y divide-line overflow-auto rounded-md border border-line" aria-label="Itens do contrato">
              {shown.map((line) => {
                const left = Math.max(0, leftFor(ne, line.id));
                const input = ne.qtys[line.id]?.qty ?? '';
                const quantity = q4(parseNum(input) ?? 0);
                const over = quantity > left;
                const unitPrice4 = priceFor(ne, line);
                const subtotal = quantity > 0 && unitPrice4 !== null ? cents(value4(quantity, unitPrice4)) : null;
                return (
                  <li key={line.id} className="grid min-w-0 gap-3 p-3 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,1.35fr)]">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">Item {line.itemNumber}{line.arpItemNumber ? ` · ARP ${line.arpItemNumber}` : ''}</p>
                      <p className="text-xs text-muted">Unidade {line.unit}</p>
                      <details className="group mt-1 min-w-0 text-sm">
                        <summary tabIndex={0} className="cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-primary">
                          <span className="inline-block max-w-full align-top">
                            <span className="line-clamp-2 break-words group-open:hidden">{line.description}</span>
                            <span className="text-xs font-semibold text-primary">Descrição completa</span>
                          </span>
                        </summary>
                        <p className="mt-1 whitespace-pre-line break-words">{line.description}</p>
                      </details>
                    </div>
                    <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3">
                      <div><p className="text-xs text-muted">Saldo para {fy}</p><p className="num text-sm">{qty(left)} {line.unit}</p></div>
                      <div><p className="text-xs text-muted">Preço unitário</p><p className="num text-sm">{unitPrice4 == null ? '—' : price(unitPrice4)}</p></div>
                      <div><p className="text-xs text-muted">Subtotal</p><p className="num text-sm">{fmtBRL(subtotal)}</p></div>
                      <label className="block min-w-0 text-xs text-muted">
                        Quantidade na NE
                        <Input aria-label={`Qtde NE item ${line.itemNumber}`} inputMode="decimal" aria-invalid={over}
                          className={clsx('num h-8 text-right', over && 'border-danger')} value={input}
                          onChange={(e) => set(ne.key, { qtys: { ...ne.qtys, [line.id]: { qty: e.target.value, code: ne.qtys[line.id]?.code ?? '' } } })} />
                        {over && <span className="block text-danger">Acima do saldo</span>}
                      </label>
                      <label className="block min-w-0 text-xs text-muted">
                        Código na NE
                        <Input aria-label={`Código NE item ${line.itemNumber}`} className="h-8" value={ne.qtys[line.id]?.code ?? ''}
                          onChange={(e) => set(ne.key, { qtys: { ...ne.qtys, [line.id]: { qty: input, code: e.target.value } } })} placeholder="Opcional" />
                      </label>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {/* dados completos da NE */}
        <aside className="space-y-3 border border-line bg-surface-2 p-3" aria-label="Dados da nota de empenho">
          <p className="text-xs font-bold uppercase tracking-wide text-muted">Dados da nota</p>
          <FormField label="Nº da NE" htmlFor={`ne-n-${ne.key}`} required hint="Ex.: 2026NE002244"><Input id={`ne-n-${ne.key}`} value={ne.number} onChange={(e) => { const n = e.target.value; const y = /^(\d{4})NE/i.exec(n.trim())?.[1]; set(ne.key, { number: n, ...(y && !editing ? { fiscalYear: y } : {}) }); }} /></FormField>
          <div className="grid grid-cols-2 gap-2">
            <FormField label="Emissão" htmlFor={`ne-d-${ne.key}`} required><Input id={`ne-d-${ne.key}`} type="date" value={ne.issuedOn} onChange={(e) => set(ne.key, { issuedOn: e.target.value })} /></FormField>
            <FormField label="Exercício (vigência)" htmlFor={`ne-y-${ne.key}`} required><Select id={`ne-y-${ne.key}`} value={String(fy)} onChange={(e) => set(ne.key, { fiscalYear: e.target.value })}>{[...new Set([...years, fy])].sort().map((y) => <option key={y} value={y}>{y}</option>)}</Select></FormField>
          </div>
          <p className="text-xs text-text">Vale para consumos de <b>{fy}</b>. Na virada, o saldo que sobrar pode ser anulado ou seguir em {fy + 1}.</p>
          {d.sources.length ? (
            <FormField label={d.settings.allocation === 'rateio' ? 'Fonte de receita (obrigatória)' : 'Fonte de receita'} htmlFor={`ne-s-${ne.key}`}><Select id={`ne-s-${ne.key}`} value={ne.sourceId} onChange={(e) => set(ne.key, { sourceId: e.target.value })}><option value="">—</option>{d.sources.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></FormField>
          ) : <FormField label="Fonte de receita" htmlFor={`ne-s-${ne.key}`}><Input id={`ne-s-${ne.key}`} value={ne.source} onChange={(e) => set(ne.key, { source: e.target.value })} placeholder="Ex.: Educação estadual" /></FormField>}
          <FormField label="Dotação orçamentária" htmlFor={`ne-b-${ne.key}`}><Input id={`ne-b-${ne.key}`} value={ne.budgetLine} onChange={(e) => set(ne.key, { budgetLine: e.target.value })} placeholder="12.361.0001.2001 3.3.90.39" /></FormField>
          <FormField label="Observação" htmlFor={`ne-o-${ne.key}`}><Textarea id={`ne-o-${ne.key}`} rows={2} maxLength={500} value={ne.notes} onChange={(e) => set(ne.key, { notes: e.target.value })} placeholder="Ex.: empenho estimativo do 1º semestre" /></FormField>
          <dl className="space-y-1 border-t border-line pt-2 text-sm">
            <div className="flex justify-between"><dt className="text-muted">Itens</dt><dd className="num">{itemsOf(ne).length}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">Valor da nota</dt><dd className="num font-bold text-ink">{fmtBRL(totalOf(ne))}</dd></div>
          </dl>
          {missing(ne).length > 0 && <p className="text-xs text-[#C2610C]">Falta: {missing(ne).join(', ')}.</p>}
        </aside>
      </div>
    </Modal>
  );
}

/** Reforço: só sobre uma NE já lançada e válida; a quantidade a mais respeita o saldo do contrato no exercício da nota. */
function ReinforceModal({ d, contractId, onClose, onBack }: { d: Data; contractId: string; onClose: () => void; onBack: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const year = Number(d.today.slice(0, 4));
  const options = d.commitments.filter((c) => !c.cancelledAt && validUntil(c) >= year);
  const [neId, setNeId] = useState(options[0]?.id ?? '');
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [occurredOn, setOccurredOn] = useState(d.today);
  const [reason, setReason] = useState('');
  const c = options.find((x) => x.id === neId);
  const rows = (c?.items ?? []).map((i) => { const l = d.lines.find((x) => x.id === i.lineId)!; const left = c ? leftToCommit(d, i.lineId, c.fiscalYear) : 0; const q = Math.round((parseNum(qtys[i.id] ?? '') ?? 0) * 10_000); return { i, l, left, q, over: q > Math.max(0, left) }; });
  const picked = rows.filter((r) => r.q > 0);
  const total = picked.reduce((a, r) => a + Math.round((r.q * r.i.price4) / 10_000), 0);
  const save = useMutation({
    mutationFn: async () => { for (const r of picked) await api(`/contracts/${contractId}/commitment-items/${r.i.id}/moves`, { method: 'POST', body: { kind: 'reforco', qty: r.q / 10_000, occurredOn, reason: reason.trim() } }); },
    onSuccess: () => { refresh(); toast({ tone: 'success', message: `Reforço registrado na ${c?.number}` }); onClose(); },
    onError: (e) => { refresh(); toast({ tone: 'error', message: errMsg(e) }); },
  });
  return (
    <Modal open onClose={onClose} size="xl" title="Reforço de NE já lançada"
      footer={<><span className="mr-auto text-sm">Reforço: <b className="num">{money(total)}</b></span><Button onClick={onBack}>Voltar para nova NE</Button><Button variant="primary" disabled={!c || !picked.length || rows.some((r) => r.over) || reason.trim().length < 5} loading={save.isPending} onClick={() => save.mutate()}>Registrar reforço</Button></>}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          {!c ? <EmptyState title="Nenhuma NE válida" description="O reforço só vale sobre uma nota já lançada. Lance a NE primeiro." /> : (
            <div className="max-h-[52vh] overflow-auto border border-line">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="sticky top-0 bg-surface-2 text-left text-xs text-muted"><tr><th className="px-2 py-1.5">Item</th><th className="px-2 py-1.5">Especificação</th><th className="px-2 py-1.5 text-right">Na NE</th><th className="px-2 py-1.5 text-right">Saldo p/ empenhar em {c.fiscalYear}</th><th className="w-28 px-2 py-1.5">Reforço</th></tr></thead>
                <tbody>{rows.map((r) => (
                  <tr key={r.i.id} className="border-t border-line">
                    <td className="px-2 py-1.5 font-semibold">{r.l.itemNumber}</td>
                    <td className="max-w-[300px] px-2 py-1.5"><span className="line-clamp-1" title={r.l.description}>{r.l.description}</span></td>
                    <td className="num px-2 py-1.5 text-right">{qty(r.i.qty4 + r.i.adjust4)}<span className="block text-2xs text-muted">saldo {qty(r.i.balance4)}</span></td>
                    <td className="num px-2 py-1.5 text-right">{qty(Math.max(0, r.left))} {r.l.unit}</td>
                    <td className="px-2 py-1.5"><Input aria-label={`Reforço item ${r.l.itemNumber}`} inputMode="decimal" className={clsx('num h-8 text-right', r.over && 'border-danger')} value={qtys[r.i.id] ?? ''} onChange={(e) => setQtys({ ...qtys, [r.i.id]: e.target.value })} />{r.over && <span className="block text-2xs text-danger">acima do saldo</span>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
        <aside className="space-y-3 border border-line bg-surface-2 p-3" aria-label="NE reforçada">
          <FormField label="NE a reforçar" htmlFor="rf-ne" required><Select id="rf-ne" value={neId} onChange={(e) => { setNeId(e.target.value); setQtys({}); }}>{options.map((x) => <option key={x.id} value={x.id}>{x.number} · {x.fiscalYear}{x.carriedToYear ? ` → ${x.carriedToYear}` : ''}</option>)}</Select></FormField>
          {c && <dl className="space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-muted">Exercício</dt><dd>{c.fiscalYear}{c.carriedToYear ? ` (segue até ${c.carriedToYear})` : ''}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">Emissão</dt><dd>{fmtDate(c.issuedOn)}</dd></div>
            {c.sourceName && <div className="flex justify-between"><dt className="text-muted">Fonte</dt><dd>{c.sourceName}</dd></div>}
            {c.budgetLine && <div className="flex justify-between gap-2"><dt className="text-muted">Dotação</dt><dd className="text-right">{c.budgetLine}</dd></div>}
            <div className="flex justify-between"><dt className="text-muted">Valor da nota</dt><dd className="num">{money(c.valueV4)}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">Saldo</dt><dd className="num font-semibold">{money(c.balanceV4)}</dd></div>
          </dl>}
          <FormField label="Data do reforço" htmlFor="rf-d"><Input id="rf-d" type="date" value={occurredOn} onChange={(e) => setOccurredOn(e.target.value)} /></FormField>
          <FormField label="Justificativa" htmlFor="rf-r" required><Textarea id="rf-r" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: NE de reforço 2026NE003100" /></FormField>
          <p className="text-xs text-muted">Reforço de valor (depois de reajuste) fica em “Reforçar / anular” no item da NE.</p>
        </aside>
      </div>
    </Modal>
  );
}

function ImportModal({ contractId, onClose }: { contractId: string; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const input = useRef<HTMLInputElement>(null);
  const [sheets, setSheets] = useState<{ name: string; rows: unknown[][] }[]>([]);
  const [sheet, setSheet] = useState('');
  const [withMeasurements, setWithMeasurements] = useState(true);
  const [status, setStatus] = useState<'atestada' | 'faturada'>('atestada');
  const parsed = useMemo(() => {
    const s = sheets.find((x) => x.name === sheet);
    if (!s) return null;
    // valor unitário em branco nesta aba: completa pelas outras abas da mesma planilha (ex.: "P EMPENHAR")
    return fillSheetPrices(parseCommitmentSheet(s.rows), sheets.filter((x) => x.name !== sheet).map((x) => parseCommitmentSheet(x.rows)));
  }, [sheets, sheet]);
  const onFile = async (f: File) => {
    try {
      const { default: readXlsxFile, readSheetNames } = await import('read-excel-file');
      const names = await readSheetNames(f);
      const out: { name: string; rows: unknown[][] }[] = [];
      for (const name of names) out.push({ name, rows: (await readXlsxFile(f, { sheet: name })) as unknown[][] });
      setSheets(out);
      // a aba com blocos de medição primeiro
      const best = out.find((s) => parseCommitmentSheet(s.rows).measurements.length) ?? out.find((s) => parseCommitmentSheet(s.rows).rows.length) ?? out[0];
      setSheet(best?.name ?? '');
    } catch { toast({ tone: 'error', message: 'Não foi possível ler o arquivo. Use a planilha em .xlsx.' }); }
  };
  const save = useMutation({
    mutationFn: () => api<{ createdLines: number; createdCommitments: number; createdItems: number; createdMeasurements: number }>(`/contracts/${contractId}/commitment-control/import`, { method: 'POST', body: { rows: parsed!.rows as SheetRow[], measurements: parsed!.measurements as SheetMeasurement[], importMeasurements: withMeasurements, measurementStatus: status } }),
    onSuccess: (r) => { refresh(); toast({ tone: 'success', message: `Importado: ${r.createdLines} item(ns), ${r.createdCommitments} empenho(s), ${r.createdMeasurements} medição(ões)` }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const nes = parsed ? [...new Set(parsed.rows.map((r) => r.commitment).filter(Boolean))] : [];
  return (
    <Modal open onClose={onClose} size="lg" title="Importar planilha de controle" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!parsed?.rows.length} loading={save.isPending} onClick={() => save.mutate()}>Importar</Button></>}>
      <p className="mb-3 text-sm text-muted">Use a planilha do contrato (Nº do Empenho, Item do Empenho, Código, Item, Especificação, Unidade, Qtde, Valor unitário e os blocos de medição Qtde/Valor/Saldo). Os saldos são recalculados pelo sistema; nada é copiado como saldo.</p>
      <input ref={input} type="file" accept=".xlsx" className="sr-only" aria-label="Arquivo da planilha" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ''; }} />
      <Button icon={<FileSpreadsheet className="h-4 w-4" />} onClick={() => input.current?.click()}>Escolher arquivo .xlsx</Button>
      {sheets.length > 1 && <FormField label="Aba" htmlFor="im-s" className="mt-3"><Select id="im-s" value={sheet} onChange={(e) => setSheet(e.target.value)}>{sheets.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}</Select></FormField>}
      {parsed && (
        <div className="mt-3 space-y-2 text-sm">
          {parsed.rows.length ? <Notice tone="info">{parsed.rows.length} linha(s) de item, {nes.length} empenho(s) ({nes.slice(0, 4).join(', ')}{nes.length > 4 ? '…' : ''}) e {parsed.measurements.length} medição(ões) na aba.</Notice> : <Notice tone="warning">Nenhum item encontrado nesta aba.</Notice>}
          {parsed.filled > 0 && <p className="text-xs text-muted">{parsed.filled} valor(es) unitário(s) vieram de outra aba da planilha (mesmo empenho e item).</p>}
          {parsed.errors.map((e) => <p key={e} className="text-xs text-[#C2610C]">{e}</p>)}
          {!!parsed.measurements.length && (
            <div className="border border-line p-3">
              <label className="flex items-center gap-2"><input type="checkbox" checked={withMeasurements} onChange={(e) => setWithMeasurements(e.target.checked)} />Importar também as medições ({parsed.measurements.map((m) => m.title).join(' · ')})</label>
              {withMeasurements && <FormField label="Situação das medições importadas" htmlFor="im-st" className="mt-2"><Select id="im-st" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}><option value="atestada">Atestadas (ainda sem NF no sistema)</option><option value="faturada">Faturadas</option></Select></FormField>}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}


