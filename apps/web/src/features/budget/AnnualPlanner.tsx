/**
 * Planejar o ano: o lugar único e guiado para lançar o planejado de custos e investimentos do ano, por setor.
 * 1) escolhe o setor; 2) lança cada custo (mensal ou pontual) ou investimento nos meses em que acontece;
 * 3) envia o ano para aprovação (liderança → Gestão → Diretoria). A grade mostra o ano mês a mês por categoria.
 */
import { Fragment, useMemo, useState } from 'react';
import { BatchPlanner, DraftGrid } from './BatchPlanner';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { CalendarRange, CircleAlert, Package, Plus, Repeat, Send, Zap } from 'lucide-react';
import { APPROVAL_STATE_LABELS, EDITABLE_STATES, type ApprovalState } from '@isp/domain';
import { api, qs } from '../../lib/api';
import { fmtBRL } from '../../lib/format';
import { Button, EmptyState, FormField, Input, LoadingRows, Select, Textarea } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { AccountSelect, ccLabel, ccTree, errMsg, type CostCenter, type Structure } from './shared';

type Row = { qty?: string; rowVersion?: number; unitCents?: number | null; id: string; code: string | null; what: string; costCenterId: string; accountId: string; month: string; planned: number; approvalState: ApprovalState; expenseType: string; hasJustification?: boolean; recurrenceGroupId?: string | null };
type Center = { id: string; code: string; name: string; kind?: string; parentId?: string | null; canPlan: boolean };
type Central = { rows: Row[]; centers: Center[] };
type Kind = 'mensal' | 'pontual' | 'investimento';

const KINDS: { k: Kind; title: string; text: string; icon: typeof Repeat; type: string }[] = [
  { k: 'mensal', title: 'Custo mensal', text: 'Se repete todo mês: assinatura, licença, agência, mensalidade.', icon: Repeat, type: 'recorrente' },
  { k: 'pontual', title: 'Custo pontual', text: 'Acontece em um ou alguns meses: evento, brinde, viagem, campanha.', icon: Zap, type: 'pontual' },
  { k: 'investimento', title: 'Investimento', text: 'Compra que dura mais de um ano: equipamento, estande, mobiliário.', icon: Package, type: 'investimento' },
];
const isInvest = (r: Row) => r.expenseType === 'investimento';
const MONTHS = (y: number) => Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
const mShort = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
const toCents = (v: string) => { const n = Number(String(v).replace(/\s|R\$/g, '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) && v.trim() !== '' ? Math.round(n * 100) : null; };
const compact = (c: number) => (c >= 100_000_00 ? `${(c / 100_000).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil` : fmtBRL(c).replace('R$ ', '').replace(/,00$/, ''));
const SENT: ApprovalState[] = ['enviado', 'em_analise', 'questionado', 'aprovado', 'aprovado_ressalvas'];

export function AnnualPlanner({ st, year }: { st: Structure; year: number }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['budget', 'central', 'ano', year], queryFn: () => api<Central>(`/budget/central${qs({ year })}`) });
  const centers = useMemo(() => {
    const plannable = (q.data?.centers ?? []).filter((c) => c.canPlan);
    const asCc = plannable.map((c) => ({ ...c, leaderId: null, leaderName: null, memberIds: [], memberNames: [], active: true }) as unknown as CostCenter);
    return ccTree(asCc).map(({ c }) => c);
  }, [q.data]);
  const [ccId, setCcId] = useState('');
  const [grid, setGrid] = useState(false);
  const [editingGrid, setEditingGrid] = useState(false);
  const cc = centers.find((c) => c.id === ccId) ?? centers[0];
  const [adding, setAdding] = useState<{ accountId: string; month?: string } | null>(null);
  const all = (st.allCostCenters ?? st.costCenters) as CostCenter[];
  const send = useMutation({
    mutationFn: () => api<{ sent: number; totalCents: number; stage: string; missing: unknown[] }>('/budget/central/submit-year', { method: 'POST', body: { costCenterId: cc!.id, year } }),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['budget'] }); toast({ tone: 'success', message: `${r.sent} lançamento(s) enviados à ${r.stage === 'gerencia' ? 'Gestão' : 'Diretoria'} (${fmtBRL(r.totalCents)})${r.missing.length ? `. Faltam justificar ${r.missing.length}.` : ''}` }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });

  if (q.isLoading || !q.data) return <div className="card"><LoadingRows rows={6} /></div>;
  const months = MONTHS(year);
  const rows = cc ? q.data.rows.filter((r) => r.costCenterId === cc.id) : [];
  const costs = rows.filter((r) => !isInvest(r)).reduce((a, r) => a + r.planned, 0);
  const invest = rows.filter(isInvest).reduce((a, r) => a + r.planned, 0);
  const draft = rows.filter((r) => EDITABLE_STATES.includes(r.approvalState));
  const noJust = draft.filter((r) => r.hasJustification === false);
  const sent = rows.filter((r) => SENT.includes(r.approvalState)).reduce((a, r) => a + r.planned, 0);
  const accById = new Map(st.accounts.map((a) => [a.id, a]));
  const usedAcc = [...new Set(rows.map((r) => r.accountId))].map((id) => accById.get(id)!).filter(Boolean).sort((a, b) => a.code.localeCompare(b.code, 'pt-BR', { numeric: true }));
  const cats = [...new Set(usedAcc.map((a) => a.parentId ?? a.id))].map((id) => accById.get(id)!).filter(Boolean);
  const cell = (accId: string, m: string) => rows.filter((r) => r.accountId === accId && r.month === m).reduce((a, r) => a + r.planned, 0);
  const items = Object.values(rows.reduce<Record<string, Row[]>>((g, r) => { const k = r.recurrenceGroupId ?? r.id; (g[k] ??= []).push(r); return g; }, {}));

  return (
    <div className="space-y-5">
      <ol className="grid gap-2 md:grid-cols-3" aria-label="Como planejar o ano">
        {[
          ['1', 'Escolha o setor', 'Você só vê os setores em que é gestor ou liderança.'],
          ['2', 'Lance custos e investimentos', 'Um por vez: o que é, a conta, o valor e os meses em que acontece.'],
          ['3', 'Envie o ano para aprovação', 'A liderança envia à Gestão; a Gestão envia à Diretoria.'],
        ].map(([n, t, x]) => (
          <li key={n} className="flex gap-3 border border-line bg-surface p-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-circle bg-primary text-sm font-bold text-white">{n}</span><span><b className="block text-ink">{t}</b><span className="text-sm text-text">{x}</span></span></li>
        ))}
      </ol>

      {!centers.length ? (
        <div className="card"><EmptyState title="Nenhum setor para você planejar" description="Quem planeja é a Liderança Responsável do setor e os Gestores da área. O administrador define isso em Plano de contas e centros → Hierarquia do orçamento." /></div>
      ) : (
        <>
          <section className="card space-y-4 p-4" aria-label={`Planejamento ${year}`}>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <FormField label="1. Setor" htmlFor="ap-cc" className="w-full max-w-md">
                <Select id="ap-cc" value={cc?.id ?? ''} onChange={(e) => { setGrid(false); setEditingGrid(false); setCcId(e.target.value); }}>{centers.map((c) => <option key={c.id} value={c.id}>{ccLabel(c, all)}</option>)}</Select>
              </FormField>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" size="lg" icon={<Plus className="h-5 w-5" />} onClick={() => setAdding({ accountId: '' })}>Lançar custo ou investimento</Button>
                <Button variant="outline" onClick={() => {setEditingGrid(false);setGrid(true);}}>Planejar em grade / Excel</Button>
                <Button variant="outline" disabled={!draft.some((r)=>r.unitCents!=null&&r.rowVersion!=null)} onClick={()=>{setGrid(false);setEditingGrid(true);}}>Editar rascunhos em lote</Button>
                <Button variant="outline" size="lg" icon={<Send className="h-5 w-5" />} disabled={!draft.length || draft.length === noJust.length} loading={send.isPending} onClick={() => send.mutate()}>3. Enviar o ano ({draft.length - noJust.length})</Button>
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-px border border-line bg-line lg:grid-cols-4">
              {([['Custos no ano', fmtBRL(costs)], ['Investimentos no ano', fmtBRL(invest)], ['Total planejado', fmtBRL(costs + invest)], ['Já enviado ou aprovado', fmtBRL(sent)]] as const).map(([l, v]) => (
                <div key={l} className="bg-surface px-4 py-3"><dt className="text-xs text-muted">{l}</dt><dd className="num text-lg font-bold text-ink">{v}</dd></div>
              ))}
            </dl>
            {noJust.length > 0 && <p className="flex items-start gap-2 text-sm text-[#9A4B07]"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{noJust.length} lançamento(s) sem justificativa não vão no envio. Abra o item na Central do orçamento e escreva o porquê.</p>}
          </section>

          {editingGrid && cc && <DraftGrid key={`${cc.id}:${year}`} ccId={cc.id} rows={draft.filter((r)=>r.unitCents!=null&&r.rowVersion!=null).map((r)=>({id:r.id,what:r.what,month:r.month,qty:r.qty??'1',unitCents:r.unitCents!,rowVersion:r.rowVersion!}))} onClose={()=>setEditingGrid(false)} />}
          {grid && cc && <BatchPlanner key={`${cc.id}:${year}`} st={st} year={year} ccId={cc.id} onClose={() => setGrid(false)} />}
          <section className="card overflow-x-auto p-0" aria-label={`Ano ${year} mês a mês`}>
            <header className="flex items-center gap-2 border-b border-line px-4 py-3"><CalendarRange className="h-4 w-4 text-primary" aria-hidden /><h2 className="text-md font-bold text-ink">{cc?.name}: {year} mês a mês</h2></header>
            {!rows.length ? <p className="px-4 py-8 text-center text-sm text-muted">Nada planejado ainda. Clique em <b>Lançar custo ou investimento</b>.</p> : (
              <table className="w-full min-w-[1100px] text-sm">
                <thead><tr className="border-b border-line bg-surface-2 text-xs text-muted"><th className="px-4 py-2 text-left font-semibold">Conta</th>{months.map((m) => <th key={m} className="px-2 py-2 text-right font-semibold">{mShort(m)}</th>)}<th className="px-4 py-2 text-right font-semibold">Ano</th></tr></thead>
                <tbody>
                  {cats.map((cat) => {
                    const leafs = usedAcc.filter((a) => (a.parentId ?? a.id) === cat.id);
                    return (
                      <Fragment key={cat.id}>
                        <tr className="bg-surface-2/50"><td className="px-4 py-1.5 font-semibold text-ink" colSpan={14}>{cat.name}</td></tr>
                        {leafs.map((a) => (
                          <tr key={a.id} className="border-t border-line/60">
                            <td className="px-4 py-1.5 pl-7"><button type="button" className="text-left text-ink hover:text-primary" title="Lançar nesta conta" onClick={() => setAdding({ accountId: a.id })}>{a.name}</button></td>
                            {months.map((m) => { const v = cell(a.id, m); return <td key={m} className={clsx('num px-2 py-1.5 text-right', v ? 'text-ink' : 'text-faint')}><button type="button" className="w-full py-1 text-right hover:text-primary hover:underline" title={`Planejar ${a.name} em ${mShort(m)}`} onClick={() => setAdding({ accountId: a.id, month: m })}>{v ? compact(v) : '＋'}</button></td>; })}
                            <td className="num px-4 py-1.5 text-right font-semibold text-ink">{fmtBRL(months.reduce((t, m) => t + cell(a.id, m), 0))}</td>
                          </tr>
                        ))}
                      </Fragment>
                    );
                  })}
                  <tr className="border-t-2 border-line-strong font-bold"><td className="px-4 py-2 text-ink">Total do mês</td>{months.map((m) => { const v = rows.filter((r) => r.month === m).reduce((t, r) => t + r.planned, 0); return <td key={m} className="num px-2 py-2 text-right text-ink">{v ? compact(v) : '·'}</td>; })}<td className="num px-4 py-2 text-right text-ink">{fmtBRL(costs + invest)}</td></tr>
                </tbody>
              </table>
            )}
          </section>

          {items.length > 0 && (
            <section className="card p-0" aria-label="O que foi lançado">
              <header className="border-b border-line px-4 py-3"><h2 className="text-md font-bold text-ink">O que foi lançado ({items.length})</h2></header>
              <ul className="divide-y divide-line">
                {items.map((g) => {
                  const r = g[0]!; const total = g.reduce((a, x) => a + x.planned, 0);
                  return (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                      <div className="min-w-0">
                        <p className="font-semibold text-ink">{r.what} <span className="text-xs font-normal text-muted">{isInvest(r) ? 'Investimento' : g.length > 1 ? 'Custo mensal' : 'Custo pontual'} · {accById.get(r.accountId)?.name}</span></p>
                        <p className="text-xs text-muted">{g.map((x) => mShort(x.month)).join(', ')} · {APPROVAL_STATE_LABELS[r.approvalState]}{EDITABLE_STATES.includes(r.approvalState) && r.hasJustification === false ? ' · sem justificativa' : ''}</p>
                      </div>
                      <span className="num font-semibold text-ink">{fmtBRL(total)}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}
      {adding && cc && <AddModal st={st} year={year} cc={cc} label={ccLabel(cc, all)} initialAccount={adding.accountId} initialMonth={adding.month} onClose={() => setAdding(null)} />}
    </div>
  );
}

function AddModal({ st, year, cc, label, initialAccount, initialMonth, onClose }: { st: Structure; year: number; cc: CostCenter; label: string; initialAccount: string; initialMonth?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const now = new Date();
  const first = initialMonth ? Number(initialMonth.slice(5)) - 1 : now.getFullYear() === year ? now.getMonth() : now.getFullYear() > year ? 11 : 0;
  const months = MONTHS(year);
  const [kind, setKind] = useState<Kind | null>(null);
  const [v, setV] = useState({ what: '', accountId: initialAccount, value: '', justification: '', supplierId: '' });
  const [sel, setSel] = useState<string[]>([]);
  const pick = (k: Kind) => { setKind(k); setSel(k === 'mensal' ? months.slice(first) : [months[first]!]); };
  const cents = toCents(v.value);
  const total = cents && sel.length ? cents * sel.length : 0;
  const save = useMutation({
    mutationFn: () => api<{ items: unknown[] }>('/budget/central/lines', { method: 'POST', body: {
      costCenterId: cc.id, accountId: v.accountId, what: v.what.trim(), justification: v.justification.trim() || null, unitCents: cents, month: [...sel].sort()[0],
      months: [...sel].sort(), expenseType: KINDS.find((x) => x.k === kind)!.type, supplierId: v.supplierId || null,
    } }),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['budget'] }); toast({ tone: 'success', message: `Lançado em ${r.items.length} mês(es): ${fmtBRL(total)}` }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const ready = !!kind && v.what.trim().length >= 3 && !!v.accountId && !!cents && cents > 0 && sel.length > 0;
  return (
    <Modal open onClose={onClose} size="lg" title={`Lançar no planejamento ${year}`} footer={<>
      <span className="mr-auto num text-sm text-text">{kind && cents ? <>{sel.length} mês(es) × {fmtBRL(cents)} = <b className="text-ink">{fmtBRL(total)}</b></> : null}</span>
      <Button variant="ghost" onClick={onClose}>Cancelar</Button>
      <Button variant="primary" disabled={!ready} loading={save.isPending} onClick={() => save.mutate()}>Lançar</Button>
    </>}>
      <div className="space-y-4">
        <p className="text-sm text-muted">Setor: <b className="text-ink">{label}</b></p>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-ink">O que você vai lançar?</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {KINDS.map(({ k, title, text, icon: Icon }) => (
              <button key={k} type="button" aria-pressed={kind === k} onClick={() => pick(k)} className={clsx('flex flex-col items-start gap-1 border p-3 text-left', kind === k ? 'border-primary bg-primary-soft' : 'border-line hover:border-primary')}>
                <Icon className="h-5 w-5 text-primary" aria-hidden /><b className="text-ink">{title}</b><span className="text-xs text-muted">{text}</span>
              </button>
            ))}
          </div>
        </fieldset>
        {kind && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="O que é" htmlFor="ap-what" required className="sm:col-span-2"><Input id="ap-what" value={v.what} onChange={(e) => setV({ ...v, what: e.target.value })} placeholder={kind === 'mensal' ? 'Ex.: Plataforma de CRM (20 licenças)' : kind === 'investimento' ? 'Ex.: Estande para feiras' : 'Ex.: Patrocínio do evento de provedores'} /></FormField>
              <FormField label="Conta" htmlFor="ap-acc" required hint="Onde o gasto entra no plano de contas."><AccountSelect id="ap-acc" value={v.accountId} onChange={(accountId) => setV({ ...v, accountId })} accounts={st.accounts} /></FormField>
              <FormField label={kind === 'mensal' ? 'Valor por mês (R$)' : 'Valor (R$) em cada mês marcado'} htmlFor="ap-val" required><Input id="ap-val" inputMode="decimal" value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} placeholder="0,00" /></FormField>
            </div>
            <fieldset>
              <legend className="mb-1 text-sm font-semibold text-ink">Em quais meses? <span className="font-normal text-muted">({sel.length} marcado(s))</span></legend>
              <div className="mb-2 flex flex-wrap gap-2 text-xs">
                <button type="button" className="text-primary underline" onClick={() => setSel(months)}>Ano todo</button>
                <button type="button" className="text-primary underline" onClick={() => setSel(months.slice(first))}>Daqui até dezembro</button>
                <button type="button" className="text-muted underline" onClick={() => setSel([])}>Limpar</button>
              </div>
              <div className="grid grid-cols-6 gap-1 sm:grid-cols-12">
                {months.map((m) => (
                  <button key={m} type="button" aria-pressed={sel.includes(m)} onClick={() => setSel(sel.includes(m) ? sel.filter((x) => x !== m) : [...sel, m])} className={clsx('border py-2 text-sm font-semibold capitalize', sel.includes(m) ? 'border-primary bg-primary text-white' : 'border-line text-text hover:border-primary')}>{mShort(m)}</button>
                ))}
              </div>
            </fieldset>
            <FormField label="Por que precisa (justificativa)" htmlFor="ap-just" hint="Obrigatória para enviar à aprovação. Pode escrever depois, mas sem ela o item não vai no envio."><Textarea id="ap-just" rows={2} value={v.justification} onChange={(e) => setV({ ...v, justification: e.target.value })} /></FormField>
            {st.suppliers.length > 0 && <FormField label="Fornecedor previsto (opcional)" htmlFor="ap-sup"><Select id="ap-sup" value={v.supplierId} onChange={(e) => setV({ ...v, supplierId: e.target.value })}><option value="">A definir</option>{st.suppliers.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></FormField>}
          </>
        )}
      </div>
    </Modal>
  );
}
