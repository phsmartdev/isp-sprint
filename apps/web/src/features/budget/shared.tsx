/** Recursos e Orçamento: tipos, cabeçalho do módulo, seletores e indicadores visuais compartilhados. */
import { useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Info, Wallet } from 'lucide-react';
import { EXECUTION_BAND_INFO, type ExecutionBand } from '@isp/domain';
import { api } from '../../lib/api';
import { fmtBRL } from '../../lib/format';
import { Button, Select } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/overlay';
import { useAuth } from '../../auth/AuthProvider';
import { PageHeader } from '../../components/layout/PageHeader';

export type Account = { id: string; parentId: string | null; code: string; name: string; nature: 'despesa' | 'receita'; description: string | null; active: boolean; leaf: boolean; level: number; path: string };
export type CostCenter = { id: string; code: string; name: string; kind?: 'area' | 'setor' | 'centro'; parentId?: string | null; inheritedOwnerNames?: string[]; directorId?: string | null; teamId?: string | null; leaderId: string | null; leaderName: string | null; ownerIds?: string[]; executorIds?: string[]; ownerNames?: string[]; executorNames?: string[]; myRole?: 'dono' | 'execucao' | null; memberIds: string[]; memberNames: string[]; active: boolean };
export type Supplier = { id: string; name: string; document: string | null; category: string | null; email: string | null; phone: string | null; notes: string | null; advantages?: string | null; active: boolean };
export type Structure = { admin: boolean; accounts: Account[]; costCenters: CostCenter[]; /** cadastro de todos os centros (nível Total) */ allCostCenters?: (CostCenter & { visible: boolean })[] | null; suppliers: Supplier[]; users: { id: string; name: string; profiles?: string[] }[] };
export type Totals = { approved: number; pending: number; draft: number; adjusted: number; adjustPending: number; realized: number; /** contratado e ainda não pago: já saiu do disponível */ committed?: number; planned: number; available: number; pct: number | null; over: boolean; band: ExecutionBand | null };

export const useStructure = () => useQuery({ queryKey: ['budget', 'structure'], queryFn: () => api<Structure>('/budget/structure'), staleTime: 30_000 });
export const errMsg = (e: unknown) => (e as { detail?: string; message?: string })?.detail ?? (e as Error)?.message ?? 'Não foi possível concluir.';

/** Despesa sempre negativa (−), como no plano de contas. */
export const neg = (cents: number) => (cents ? `−${fmtBRL(Math.abs(cents))}` : fmtBRL(0));

const BAND_TONE: Record<ExecutionBand, { bar: string; text: string; chip: string }> = {
  subexecucao: { bar: 'bg-sky', text: 'text-[#1F7DB8]', chip: 'bg-sky-soft text-[#1F7DB8]' },
  adequada: { bar: 'bg-success', text: 'text-[#15803D]', chip: 'bg-success-soft text-[#15803D]' },
  risco: { bar: 'bg-warning', text: 'text-[#C2610C]', chip: 'bg-warning-soft text-[#C2610C]' },
  excedente: { bar: 'bg-danger', text: 'text-danger', chip: 'bg-danger-soft text-danger' },
};
export function BandChip({ band }: { band: ExecutionBand | null }) {
  if (!band) return <span className="text-xs text-muted">Sem planejado</span>;
  return <span className={clsx('inline-flex whitespace-nowrap px-2 py-0.5 text-xs font-semibold', BAND_TONE[band].chip)} title={EXECUTION_BAND_INFO[band].action}>{EXECUTION_BAND_INFO[band].label}</span>;
}
/** Barra de execução: preenchimento até 100% e marca da meta adequada (90%). */
export function ExecBar({ t, wide }: { t: Pick<Totals, 'pct' | 'over' | 'band'>; wide?: boolean }) {
  const pct = t.over ? 100 : Math.min(100, t.pct ?? 0);
  return (
    <div className={clsx('flex items-center gap-2', wide ? 'min-w-[180px]' : 'min-w-[120px]')}>
      <div className="relative h-2 flex-1 bg-surface-2" aria-hidden>
        <div className={clsx('h-full', t.band ? BAND_TONE[t.band].bar : 'bg-line-strong')} style={{ width: `${pct}%` }} />
        <span className="absolute -top-0.5 h-3 w-px bg-ink/40" style={{ left: '90%' }} />
      </div>
      <span className={clsx('w-12 text-right text-xs font-semibold tabular-nums', t.band ? BAND_TONE[t.band].text : 'text-muted')}>{t.over ? '>100%' : t.pct === null ? '—' : `${Math.round(t.pct)}%`}</span>
    </div>
  );
}

export function QuarterPicker({ year, quarter, onChange }: { year: number; quarter: number; onChange: (y: number, q: number) => void }) {
  const y0 = new Date().getFullYear();
  return (
    <div className="flex items-center gap-2" role="group" aria-label="Trimestre">
      <Select aria-label="Ano" className="h-11 w-auto" value={year} onChange={(e) => onChange(Number(e.target.value), quarter)}>{[y0 - 1, y0, y0 + 1].map((y) => <option key={y} value={y}>{y}</option>)}</Select>
      <Select aria-label="Trimestre" className="h-11 w-auto" value={quarter} onChange={(e) => onChange(year, Number(e.target.value))}>{[1, 2, 3, 4].map((q) => <option key={q} value={q}>{q}º trimestre</option>)}</Select>
    </div>
  );
}

/** Rótulo com o caminho: "Comercial › Marketing" (área) ou "MKT · Marketing" (centro solto). */
export function ccLabel(c: CostCenter, all: CostCenter[]) {
  const parent = c.parentId ? all.find((x) => x.id === c.parentId) : null;
  if (c.kind === 'area') return `Área ${c.name}`;
  return parent ? `${parent.name} › ${c.name}` : `${c.code} · ${c.name}`;
}
const KIND_RANK = { area: 0, setor: 1, centro: 2 } as const;
/** Ordem de árvore: área, setores dela, times de cada setor; depois os centros soltos. */
export function ccTree<T extends CostCenter>(list: T[]): { c: T; depth: number }[] {
  const out: { c: T; depth: number }[] = [];
  const ids = new Set(list.map((c) => c.id));
  const walk = (pid: string | null, depth: number) => {
    for (const c of list.filter((x) => (pid ? x.parentId === pid : !x.parentId || !ids.has(x.parentId))).sort((a, b) => KIND_RANK[a.kind ?? 'centro'] - KIND_RANK[b.kind ?? 'centro'] || a.name.localeCompare(b.name, 'pt-BR'))) {
      if (out.some((o) => o.c.id === c.id) || depth > 4) continue;
      out.push({ c, depth });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}
export function CcSelect({ value, onChange, list, all = true, label = 'Centro de custo', className }: { value: string; onChange: (v: string) => void; list: CostCenter[]; all?: boolean; label?: string; className?: string }) {
  return (
    <Select aria-label={label} className={clsx('h-11 w-auto', className)} value={value} onChange={(e) => onChange(e.target.value)}>
      {all && <option value="">Todos os centros de custo</option>}
      {ccTree(list.filter((c) => c.active)).map(({ c, depth }) => <option key={c.id} value={c.id}>{'\u00A0\u00A0'.repeat(depth)}{ccLabel(c, list)}</option>)}
    </Select>
  );
}
/** Só subcategorias (analíticas) recebem planejamento e gasto; o rótulo mostra o caminho. */
export function AccountSelect({ value, onChange, accounts, id, required, disabled }: { value: string; onChange: (v: string) => void; accounts: Account[]; id?: string; required?: boolean; disabled?: boolean }) {
  return (
    <Select id={id} required={required} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Escolha a subcategoria</option>
      {accounts.filter((a) => a.leaf && a.active).map((a) => <option key={a.id} value={a.id}>{a.code} · {a.path.split(' › ').slice(1).join(' › ') || a.name}</option>)}
    </Select>
  );
}

const NAV = [
  { to: '/orcamento', label: 'Planejamento orçamentário', end: true },
  { to: '/orcamento/recursos', label: 'Ferramentas, softwares e contratos' },
  { to: '/orcamento/compras', label: 'Compras e fornecedores' },
  { to: '/orcamento/indicadores', label: 'Demonstrativo da governança' },
];
/** Cabeçalho comum das telas do módulo, com a navegação entre as seções. */
export function BudgetShell({ subtitle, actions, children }: { subtitle: string; actions?: ReactNode; children: ReactNode }) {
  const leader = useAuth().me?.budgetRole === 'lideranca', nav = leader ? NAV.filter((n) => n.to !== '/orcamento/indicadores').map((n) => (n.end ? { ...n, label: 'Movimentações' } : n)) : NAV;
  return (
    <div className="w-full">
      <PageHeader icon={<Wallet className="h-9 w-9" strokeWidth={2.2} />} title="Recursos e Orçamento" subtitle={subtitle} actions={actions} />
      <nav aria-label="Seções de Recursos e Orçamento" className="scroll-thin mb-5 overflow-x-auto border-b border-line">
        <ul className="flex min-w-max gap-6">
          {nav.map((n) => (
            <li key={n.to}>
              <NavLink to={n.to} end={n.end} className={({ isActive }) => clsx('-mb-px block border-b-2 pb-3 pt-1 text-md font-semibold', isActive ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink')}>{n.label}</NavLink>
            </li>
          ))}
        </ul>
      </nav>
      {children}
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'danger' | 'muted' }) {
  return (
    <div className="bg-surface px-4 py-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={clsx('mt-0.5 text-xl font-bold tabular-nums', tone === 'danger' ? 'text-danger' : 'text-ink')}>{value}</dd>
      {sub && <dd className="mt-0.5 text-xs text-muted">{sub}</dd>}
    </div>
  );
}

/**
 * Centros em que a pessoa LANÇA (ferramentas, softwares, contratos, compras): Dono do orçamento ou Responsável pela
 * execução — ou nível Total. Só "ver" o centro não basta (o servidor recusaria depois do formulário preenchido).
 * `keep` mantém o centro de um item já cadastrado na lista, para a edição não perder o valor.
 */
export function launchCenters(st: Structure | undefined, keep?: string | null) {
  if (!st) return [];
  return st.costCenters.filter((c) => c.id === keep || (c.active && c.kind !== 'area' && (st.admin || !!c.myRole)));
}

/**
 * Por que não dá para lançar e como resolver — no lugar de um botão desabilitado sem explicação.
 * Nível Total: entra como Dono do orçamento de um centro (ou cria a estrutura sugerida) aqui mesmo.
 */
export function NoLaunchCenter({ st, what }: { st: Structure; what: string }) {
  const { me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const all = (st.allCostCenters ?? []).filter((c) => c.active && c.kind !== 'area');
  const [ccId, setCcId] = useState(all[0]?.id ?? '');
  const myId = me?.user.id ?? '';
  const canOwn = (me?.profiles ?? []).some((p) => ['gerencia', 'diretoria', 'administrador'].includes(p));
  const join = useMutation({
    mutationFn: () => {
      const c = all.find((x) => x.id === ccId)!;
      return canOwn
        ? api(`/budget/cost-centers/${c.id}`, { method: 'PATCH', body: { ownerIds: [...new Set([...(c.ownerIds ?? []), myId])] } })
        : api(`/budget/cost-centers/${c.id}`, { method: 'PATCH', body: { executorIds: [...new Set([...(c.executorIds ?? []), myId])] } });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['budget'] }); toast({ tone: 'success', message: canOwn ? 'Pronto: você é Dono do orçamento do centro' : 'Pronto: você é Responsável pela execução do centro' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const setup = useMutation({
    mutationFn: () => api('/budget/setup', { method: 'POST' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['budget'] }); toast({ tone: 'success', message: 'Estrutura criada: agora entre em um centro de custo' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const onlyViewer = st.costCenters.filter((c) => c.active && !c.myRole);
  return (
    <div className="space-y-3 text-sm">
      <p className="flex items-start gap-2 text-ink"><Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden /><span>Para lançar {what}, você precisa ser <b>Dono do orçamento</b> ou <b>Responsável pela execução</b> de um centro de custo. Cada item fica no centro que paga por ele.</span></p>
      {onlyViewer.length > 0 && <p className="text-text">Você está em {onlyViewer.map((c) => c.name).join(', ')} só para consumir o orçamento. Quem lança: {[...new Set(onlyViewer.flatMap((c) => [...(c.ownerNames ?? []), ...(c.executorNames ?? [])]))].join(', ') || 'o dono do centro'}.</p>}
      {st.admin && !all.length && (
        <div className="border border-line bg-surface-2 p-3">
          <p className="mb-2 text-text">Ainda não há centros de custo. Crie a estrutura sugerida (Comercial, Marketing, Sucesso do Cliente, YepNet e Produto) e depois ajuste.</p>
          <Button variant="primary" loading={setup.isPending} onClick={() => setup.mutate()}>Criar estrutura sugerida</Button>
        </div>
      )}
      {st.admin && all.length > 0 && (
        <div className="border border-line bg-surface-2 p-3">
          <p className="mb-2 text-text">Você tem nível Total em Recursos e Orçamento: entre em um centro e já pode lançar.</p>
          <div className="flex flex-wrap items-end gap-2">
            <Select aria-label="Centro de custo para entrar" className="h-11 w-auto min-w-[220px]" value={ccId} onChange={(e) => setCcId(e.target.value)}>
              {all.map((c) => <option key={c.id} value={c.id}>{ccLabel(c, st.allCostCenters ?? [])}</option>)}
            </Select>
            <Button variant="primary" loading={join.isPending} disabled={!ccId || !myId} onClick={() => join.mutate()}>{canOwn ? 'Entrar como Dono do orçamento' : 'Entrar como Responsável pela execução'}</Button>
          </div>
        </div>
      )}
      {!st.admin && <p className="text-text">Peça à Diretoria para incluir você em um centro, em Recursos e Orçamento → Planejamento orçamentário → <b>Plano de contas e centros</b>.</p>}
    </div>
  );
}
