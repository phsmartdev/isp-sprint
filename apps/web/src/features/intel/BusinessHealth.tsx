import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BUSINESS_HORIZONS, MAX_BUSINESS_LINKS, businessLinkImpact, parseMoney, type BusinessHorizon, type BusinessLinkVolume, type BusinessSummary } from '@isp/domain';
import { useAuth } from '../../auth/AuthProvider';
import { Button, Chip, ErrorState, FormField, Input, LoadingRows, Notice } from '../../components/ui/primitives';
import { api, qs } from '../../lib/api';
import { fmtBRL, fmtDateTime, fmtPct } from '../../lib/format';
import { ViabilityHelp } from '../../pages/admin/ViabilityHelp';

type Estimate = { fromMonth: string; toMonth: string; costCents: number; source: string; responsible: string | null; applied: boolean; createdAt: string };
type Contract = { id: string; number: string | null; accountId: string; account: string; branchId: string | null; branch: string | null;
  versionId: string | null; summary: BusinessSummary; economic: boolean; estimated: boolean; availableCents: number | null; estimates: Estimate[] };
type Portfolio = { summary: BusinessSummary; monthly: (BusinessSummary & { month: string })[]; contracts: Contract[]; canEdit: boolean };
type ImpactPhase = { phase: 'recovery' | 'after'; startMonth: string; endMonth: string; months: number; resultCents: number | null };
type Impact = { before: BusinessSummary; startMonth: string; endMonth: string; consuming: boolean; distributed?: boolean; limitedProjection?: boolean;
  estimatedPhases?: boolean; canConfirmCircuit?: boolean; missingLinkCostBasis?: boolean;
  contracts: { id: string; label: string; branch: string | null }[];
  baskets?: { items: string[]; monthly: boolean; summary: BusinessSummary; phases?: ImpactPhase[] }[];
  links?: BusinessLinkVolume | null;
  pending?: 'price' | 'economics' | 'start' | 'period' | 'startedFuture' | 'noRemainingProjection' | 'contract' | 'contractAccess' | 'contracted' | 'closed';
  scenario?: { after: BusinessSummary; resultDeltaCents: number | null; marginDeltaPp: number | null; confirmedCents: number } };

const percent = (p: number | null) => p == null ? '—' : fmtPct(p / 100);
const signedMoney = (c: number | null) => (c != null && c > 0 ? '+' : '') + fmtBRL(c);
function PortfolioBalance({ cents }: { cents: number | null }) {
  if (cents == null) return <span className="text-muted">Saldo indisponível</span>;
  return <span className="inline-flex flex-wrap items-center justify-end gap-2">
    <strong>{fmtBRL(cents)}</strong>
    <Chip tone={cents < 0 ? 'red' : cents > 0 ? 'green' : 'neutral'}>{cents < 0 ? 'Déficit' : cents > 0 ? 'Superávit' : 'Equilíbrio'}</Chip>
  </span>;
}
const monthLabel = (m: string) => m.slice(5) + '/' + m.slice(0, 4);
const partial = (s: BusinessSummary) => s.coveredContracts < s.contracts;
const inputClass = 'h-9 rounded-sm border border-line bg-surface px-2 text-sm text-ink';
const td = 'px-3 py-2 text-right whitespace-nowrap';
const th = 'px-3 py-2 text-right';

function KpiLabel({ label, help }: { label: string; help: string }) {
  return <span className="flex items-center gap-1 text-sm text-muted">
    <span>{label}</span><ViabilityHelp label={label} pages={[help]} />
  </span>;
}

const overheadHelp = 'Custo mensal da estrutura definido em Configurações de Viabilidade, multiplicado pelos meses do horizonte.';

export function useBusinessAccess() {
  const { can, action } = useAuth();
  return can('inteligencia', 'total') && action('ver_financeiro');
}

function Horizon({ value, onChange }: { value: BusinessHorizon; onChange: (h: BusinessHorizon) => void }) {
  return <label className="flex items-center gap-2 text-sm">Horizonte
    <select className={inputClass} value={value} onChange={(e) => onChange(Number(e.target.value) as BusinessHorizon)}>
      {BUSINESS_HORIZONS.map((h) => <option key={h} value={h}>{h} meses</option>)}
    </select>
  </label>;
}

function Coverage({ summary }: { summary: BusinessSummary }) {
  return <div className="space-y-1 text-sm text-muted">
    <p>{summary.contractsWithCost} de {summary.contracts} contratos com algum custo identificado, sendo {summary.coveredContracts} com cobertura integral. Receita coberta de {fmtBRL(summary.coveredRevenueCents)}.</p>
    {partial(summary) && <Notice tone="warning"><strong>Carteira com custo estimado.</strong> O resultado considera os contratos com custo identificado e o custo global da estrutura.</Notice>}
  </div>;
}

function EstimateEditor({ contract, onClose }: { contract: Contract; onClose: () => void }) {
  const qc = useQueryClient();
  const id = useId();
  const [fromMonth, setFrom] = useState('');
  const [toMonth, setTo] = useState('');
  const [cost, setCost] = useState('');
  const [source, setSource] = useState('');
  const cents = parseMoney(cost);
  const save = useMutation({
    mutationFn: () => api(`/intelligence/business-health/contracts/${contract.id}/estimates`, {
      method: 'POST', body: { versionId: contract.versionId, fromMonth, toMonth, costCents: cents, source },
    }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['business-health'] });
      void qc.invalidateQueries({ queryKey: ['business-impact'] });
      onClose();
    },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (cents != null && cents >= 0 && !save.isPending) save.mutate(); };
  return <form onSubmit={submit} className="space-y-3 bg-bg p-4">
    <div className="grid gap-3 md:grid-cols-4">
      <FormField htmlFor={id + '-from'} label="Competência inicial"><Input id={id + '-from'} required type="month" value={fromMonth} onChange={(e) => setFrom(e.target.value)} /></FormField>
      <FormField htmlFor={id + '-to'} label="Competência final"><Input id={id + '-to'} required type="month" min={fromMonth || undefined} value={toMonth} onChange={(e) => setTo(e.target.value)} /></FormField>
      <FormField htmlFor={id + '-cost'} label="Custo total do período (R$)"><Input id={id + '-cost'} required inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></FormField>
      <FormField htmlFor={id + '-source'} label="Fonte da estimativa"><Input id={id + '-source'} required minLength={3} maxLength={500} value={source} onChange={(e) => setSource(e.target.value)} /></FormField>
    </div>
    <p className="text-sm text-muted">O valor é distribuído pelas competências informadas. Estimativas anteriores ficam registradas.</p>
    {save.isError && <ErrorState error={save.error} />}
    <div className="flex gap-2"><Button type="submit" disabled={save.isPending || cents == null || cents < 0}>Registrar estimativa</Button>
      <Button type="button" onClick={onClose}>Cancelar</Button></div>
  </form>;
}

export function BusinessHealth() {
  const [horizon, setHorizon] = useState<BusinessHorizon>(12);
  const [branch, setBranch] = useState('');
  const [account, setAccount] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['business-health', horizon], queryFn: () => api<Portfolio>(`/intelligence/business-health${qs({ horizon })}`) });
  const data = q.data;
  const s = data?.summary;
  const branches = new Map(data?.contracts.map((c) => [c.branchId ?? 'sem-filial', c.branch ?? 'Sem filial']));
  const accounts = new Map(data?.contracts.map((c) => [c.accountId, c.account]));
  const rows = data?.contracts.filter((c) => (!branch || (c.branchId ?? 'sem-filial') === branch) && (!account || c.accountId === account)) ?? [];
  return <div className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-bold text-ink">Saúde do negócio</h2><p className="text-sm text-muted">Projeção da carteira contratada da empresa</p></div>
      <Horizon value={horizon} onChange={setHorizon} />
    </header>
    {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
    {q.isLoading && <LoadingRows rows={5} />}
    {data && s && <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Receita contratada projetada', value: fmtBRL(s.revenueCents),
            help: 'Faturamento previsto dos contratos validados no período, incluindo pedidos já confirmados nos contratos sob demanda.' },
          { label: 'Custos estimados', value: fmtBRL(s.costCents),
            help: 'Custos identificados pela viabilidade ou por estimativa do Financeiro, somados ao custo da estrutura da empresa.' },
          { label: 'Resultado projetado', value: fmtBRL(s.resultCents),
            help: 'Receita com custo identificado menos os custos correspondentes e a estrutura da empresa.' },
          { label: 'Margem da empresa', value: percent(s.marginPct),
            help: 'Resultado projetado dividido pela receita que tem custo identificado no mesmo período.' },
        ].map(({ label, value, help }) => <div key={label} className="card p-4"><KpiLabel label={label} help={help} /><p className="num mt-1 text-xl font-bold text-ink">{value}</p></div>)}
      </div>
      {s.resultCents != null && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Gerado por contratos positivos', value: s.positiveCents, color: 'text-success',
            help: 'Soma dos resultados positivos dos contratos com custo identificado, antes do custo global da estrutura.' },
          { label: 'Consumido por contratos deficitários', value: s.deficitCents, color: 'text-danger',
            help: 'Soma das perdas dos contratos com custo identificado, antes do custo global da estrutura.' },
          { label: 'Estrutura da empresa no período', value: s.companyOverheadCents, color: 'text-muted', help: overheadHelp },
          { label: 'Saldo do resultado', value: s.resultCents, color: 'text-ink',
            help: 'Valor gerado pelos contratos positivos menos as perdas dos deficitários e o custo da estrutura.' },
        ].map(({ label, value, color, help }) => <div key={label} className="card p-3"><KpiLabel label={label} help={help} /><strong className={color}>{fmtBRL(value)}</strong></div>)}
      </div>}
      {s.resultCents == null && <div className="flex flex-wrap items-center gap-1 text-sm text-muted"><KpiLabel label="Estrutura da empresa no período" help={overheadHelp} />{fmtBRL(s.companyOverheadCents)}</div>}
      <Coverage summary={s} />
      <section className="card p-4">
        <h3 className="mb-3 font-bold text-ink">Evolução mensal</h3>
        <div className="max-h-80 overflow-auto">
          <table className="w-full text-sm"><thead className="sticky top-0 bg-surface"><tr>
            <th className="px-3 py-2 text-left">Competência</th><th className={th}>Receita</th><th className={th}>Estrutura da empresa</th><th className={th}>Custos totais</th><th className={th}>Resultado</th><th className={th}>Margem</th><th className={th}>Contratos com custo</th>
          </tr></thead><tbody className="divide-y divide-line">
            {data.monthly.map((m) => <tr key={m.month}><th scope="row" className="px-3 py-2 text-left font-normal">{monthLabel(m.month)}</th><td className={td}>{fmtBRL(m.revenueCents)}</td>
              <td className={td}>{fmtBRL(m.companyOverheadCents)}</td><td className={td}>{fmtBRL(m.costCents)}</td><td className={td}>{fmtBRL(m.resultCents)}</td><td className={td}>{percent(m.marginPct)}</td><td className={td}>{m.coveredContracts}/{m.contracts}</td></tr>)}
          </tbody></table>
        </div>
      </section>
      <section className="card space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-bold text-ink">Detalhamento da carteira</h3>
          <div className="flex flex-wrap gap-2">
            <select aria-label="Filial" className={inputClass} value={branch} onChange={(e) => setBranch(e.target.value)}>
              <option value="">Todas as filiais</option>{[...branches].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
            <select aria-label="Cliente" className={inputClass} value={account} onChange={(e) => setAccount(e.target.value)}>
              <option value="">Todos os clientes</option>{[...accounts].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
        </div>
        {rows.length === 0 ? <p className="text-sm text-muted">Nenhum contrato acessível para detalhar neste recorte.</p> :
          <div className="max-h-[34rem] overflow-auto">
            <table className="w-full text-sm"><thead className="sticky top-0 bg-surface"><tr>
              <th className="px-3 py-2 text-left">Contrato / cliente</th><th className="px-3 py-2 text-left">Filial</th><th className={th}>Receita</th>
              <th className={th}>Custo</th><th className={th}>Resultado</th><th className={th}>Margem</th><th className="px-3 py-2 text-left">Base de custo</th>
            </tr></thead>
            {rows.map((c) => <tbody key={c.id} className="border-t border-line">
              <tr><th scope="row" className="px-3 py-2 text-left"><Link className="text-primary hover:underline" to={`/contracts/${c.id}`}>{c.number || 'Abrir contrato'}</Link><p className="font-normal text-muted">{c.account}</p>
                {c.availableCents != null && <p className="text-xs font-normal text-muted">Saldo contratual de {fmtBRL(c.availableCents)}</p>}</th>
                <td className="px-3 py-2">{c.branch ?? '—'}</td><td className={td}>{fmtBRL(c.summary.revenueCents)}</td><td className={td}>{fmtBRL(c.summary.costCents)}</td>
                <td className={td}>{fmtBRL(c.summary.resultCents)}</td><td className={td}>{percent(c.summary.marginPct)}</td>
                <td className="px-3 py-2"><p>{c.estimated && c.economic ? 'Viabilidade e estimativa' : c.estimated ? 'Estimativa financeira' : c.economic ? 'Viabilidade registrada' : 'Custo pendente'}{partial(c.summary) && c.summary.costCents != null ? ' · parcial' : ''}</p>
                  {c.estimates.length > 0 && <details className="text-xs text-muted"><summary>Histórico de estimativas</summary>{c.estimates.map((e, i) =>
                    <p key={i}>{monthLabel(e.fromMonth)} a {monthLabel(e.toMonth)} · {fmtBRL(e.costCents)} · {e.source} · {e.responsible ?? '—'} · {fmtDateTime(e.createdAt)}{e.applied ? ' · aplicável à projeção' : ''}</p>)}</details>}
                  {data.canEdit && c.versionId && <button type="button" className="text-primary hover:underline" onClick={() => setEditing(c.id)}>Registrar custo estimado</button>}
                </td></tr>
                {editing === c.id && <tr><td colSpan={7}><EstimateEditor contract={c} onClose={() => setEditing(null)} /></td></tr>}
            </tbody>)}
            </table>
          </div>}
      </section>
    </>}
  </div>;
}

const pendingText = {
  price: 'Informe e salve o preço de venda proposto de cada cesta avaliada.',
  economics: 'Salve um resultado econômico no preço proposto para projetar o impacto.',
  start: 'Informe a data prevista de início da negociação.',
  period: 'A data prevista está fora do horizonte selecionado.',
  startedFuture: 'A data iniciada deve ser hoje ou anterior.',
  noRemainingProjection: 'O cálculo salvo não tem parcelas a projetar dentro deste horizonte.',
  contract: 'Vincule o contrato de origem para calcular somente o consumo incremental.',
  contractAccess: 'O contrato vinculado precisa estar validado e acessível ao seu perfil para avaliar o consumo incremental.',
  contracted: 'Esta oportunidade já está vinculada a um contrato validado.',
  closed: 'A oportunidade está encerrada como perdida.',
} satisfies Record<NonNullable<Impact['pending']>, string>;

export function BusinessImpact({ oppId, revision, stale }: { oppId: string; revision?: string; stale?: boolean }) {
  const allowed = useBusinessAccess();
  const id = useId();
  const [horizon, setHorizon] = useState<BusinessHorizon>(12);
  const [start, setStart] = useState('');
  const [started, setStarted] = useState(false);
  const [confirmCircuit, setConfirmCircuit] = useState(false);
  const [replaces, setReplaces] = useState('');
  const [equivalentLinks, setEquivalentLinks] = useState<string | null>(null);
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(start) ? start : undefined;
  const q = useQuery({ queryKey: ['business-impact', oppId, horizon, startDate, started, replaces, confirmCircuit, revision], enabled: allowed && !stale,
    placeholderData: (previous) => previous,
    queryFn: () => api<Impact>(`/opportunities/${oppId}/economics/business-impact${qs({ horizon, start: startDate,
      started: started ? 'true' : undefined, replaces: replaces || undefined, confirmCircuit: confirmCircuit ? 'true' : undefined })}`) });
  if (!allowed) return null;
  const d = q.data, result = q.isPlaceholderData ? undefined : d?.scenario;
  const linksToPositive = d?.links?.circuitsToPositive;
  const defaultLinks = linksToPositive != null && linksToPositive > 0 ? linksToPositive : 1;
  const linkCount = Number(equivalentLinks ?? defaultLinks);
  const linkImpact = d?.links && Number.isSafeInteger(linkCount) && linkCount > 0 && linkCount <= MAX_BUSINESS_LINKS
    ? Math.round(businessLinkImpact(d.links.months, linkCount)) : null;
  const simulatedBalance = linkImpact != null && d?.before.resultCents != null ? d.before.resultCents + linkImpact : null;
  const delta = result?.resultDeltaCents;
  return <section className="space-y-3">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <p className="text-sm text-muted">Projeção de todas as cestas no preço de venda salvo. Salve os ajustes de preço para atualizar o cenário.</p>
      <Horizon value={horizon} onChange={(h) => { setHorizon(h); setReplaces(''); setEquivalentLinks(null); }} />
    </header>
    {stale ? <Notice tone="warning">Salve o cálculo atualizado para consultar o impacto.</Notice> : <>
      <label className="flex w-fit items-center gap-2 text-sm font-semibold text-ink">
        <input type="checkbox" checked={started} onChange={(e) => { setStarted(e.target.checked); setEquivalentLinks(null); }} />
        Esse negócio já começou
      </label>
      <div className="flex flex-wrap items-end gap-3">
        <FormField htmlFor={id + '-start'} label={started ? 'Data iniciada' : 'Data prevista de início'}
          hint={started ? 'Informe a data real de início para posicionar os meses de recuperação da implantação.' : 'Pagamentos pontuais seguem o mês de recebimento da cesta.'}>
          <Input id={id + '-start'} type="date" value={start} onChange={(e) => { setStart(e.target.value); setEquivalentLinks(null); }} />
        </FormField>
        {!!d?.contracts.length && <FormField htmlFor={id + '-replaces'} label="Renovação ou substituição">
          <select id={id + '-replaces'} className={inputClass} value={replaces} onChange={(e) => { setReplaces(e.target.value); setEquivalentLinks(null); }}>
            <option value="">Nova receita</option>{d.contracts.map((c) => <option key={c.id} value={c.id}>{c.label}{c.branch ? ` · ${c.branch}` : ''}</option>)}
          </select>
        </FormField>}
      </div>
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {(q.isLoading || q.isPlaceholderData) && <LoadingRows rows={2} />}
      {d && <div className="overflow-auto"><table className="w-full text-sm">
        {d.startMonth && d.endMonth && <caption className="pb-2 text-left text-sm font-semibold text-ink">
          Período da carteira {monthLabel(d.startMonth)} a {monthLabel(d.endMonth)} · {horizon} meses
        </caption>}
        <thead><tr><th className="px-3 py-2 text-left">Cenário</th><th className={th}>Receita da carteira</th><th className={th}>Saldo total da carteira</th><th className={th}>Margem da carteira</th></tr></thead>
        <tbody className="divide-y divide-line">
          <tr><th scope="row" className="px-3 py-2 text-left">Sem esta venda</th><td className={td}>{fmtBRL(d.before.revenueCents)}</td><td className={td}><PortfolioBalance cents={d.before.resultCents} /></td><td className={td}>{percent(d.before.marginPct)}</td></tr>
          {result && <tr className="bg-surface-2"><th scope="row" className="px-3 py-2 text-left">Com esta venda</th><td className={td}>{fmtBRL(result.after.revenueCents)}</td><td className={td}><PortfolioBalance cents={result.after.resultCents} /></td><td className={td}>{percent(result.after.marginPct)}</td></tr>}
        </tbody>
      </table></div>}
      {result && <p className="text-sm text-muted">
        <strong className="text-ink">{started ? 'Variação ao incluir este negócio no período' : 'Variação ao fechar esta venda'}</strong> {signedMoney(result.resultDeltaCents)}
        {result.marginDeltaPp != null && ` · ${result.marginDeltaPp.toLocaleString('pt-BR', { maximumFractionDigits: 2, signDisplay: 'exceptZero' })} p.p. na margem`}
      </p>}
      {delta != null && delta < 0 && <Notice tone="warning">
        <strong>Esta venda reduz o resultado da carteira em {fmtBRL(-delta)}.</strong>
        {result?.after.resultCents != null && result.after.resultCents > 0 && ' A carteira ainda fica em superávit no período.'}
        {result?.after.resultCents != null && result.after.resultCents < 0 && ' Com esta venda, o saldo projetado da carteira fica em déficit.'}
      </Notice>}
      {delta != null && delta > 0 && result?.after.resultCents != null && result.after.resultCents < 0
        && <p className="text-sm text-muted">A venda reduz o déficit da carteira.</p>}
      {result && started && <p className="text-sm text-muted">A comparação parte do mês atual. As parcelas de implantação de meses anteriores ficam fora da projeção. Os custos mensais e as parcelas de implantação ainda previstas seguem na conta.</p>}
      {result && d?.baskets && d.baskets.length > 1 && <div className="overflow-auto">
        <table className="w-full text-sm" aria-label="Composição da oportunidade por cesta">
          <thead><tr><th className="px-3 py-2 text-left">Cestas da proposta</th><th className={th}>Receita no período</th><th className={th}>Resultado no período</th></tr></thead>
          <tbody className="divide-y divide-line">{d.baskets.map((basket, index) => <tr key={index}>
            <th scope="row" className="px-3 py-2 text-left font-normal">{index + 1}. {basket.monthly ? 'Mensal' : 'Pontual'}{basket.items.length > 0 ? ` · ${basket.items.join(', ')}` : ''}</th>
            <td className={td}>{fmtBRL(basket.summary.revenueCents)}</td><td className={td}>{fmtBRL(basket.summary.resultCents)}</td>
          </tr>)}</tbody>
        </table>
        {d.consuming && <p className="text-xs text-muted">Valores das cestas antes do abatimento do consumo confirmado.</p>}
      </div>}
      {result && d?.baskets?.some((basket) => basket.phases?.length) && <section className="space-y-2 rounded-sm border border-line p-4">
        <h3 className="text-sm font-semibold text-ink">Resultado da negociação por fase</h3>
        <p className="text-xs text-muted">As fases seguem a vigência calculada de cada cesta, inclusive os meses além do horizonte da carteira. Para ver o efeito desses meses no saldo total, amplie o horizonte acima.</p>
        {d.baskets.map((basket, index) => basket.phases?.length ? <div key={index} className="overflow-auto">
          {d.baskets!.length > 1 && <p className="mb-1 text-xs font-semibold text-ink">Cesta {index + 1}{basket.items.length ? ` · ${basket.items.join(', ')}` : ''}</p>}
          <table className="w-full text-sm" aria-label={`Fases de recuperação da cesta ${index + 1}`}>
            <thead><tr><th className="px-3 py-2 text-left">Fase</th><th className="px-3 py-2 text-left">Período</th><th className={th}>Média mensal</th><th className={th}>Resultado da fase</th></tr></thead>
            <tbody className="divide-y divide-line">{basket.phases.map((phase) => <tr key={phase.phase}>
              <th scope="row" className="px-3 py-2 text-left font-normal">{phase.phase === 'recovery' ? 'Durante a recuperação da implantação' : 'Após a recuperação da implantação'}</th>
              <td className="whitespace-nowrap px-3 py-2">{monthLabel(phase.startMonth)} a {monthLabel(phase.endMonth)} · {phase.months} {phase.months === 1 ? 'mês' : 'meses'}</td>
              <td className={td}>{phase.resultCents == null ? '—' : signedMoney(phase.resultCents / phase.months)}</td>
              <td className={td}><PortfolioBalance cents={phase.resultCents} /></td>
            </tr>)}</tbody>
          </table>
        </div> : null)}
      </section>}
      {d && <p className="text-sm text-muted">Estrutura da empresa de {fmtBRL(d.before.companyOverheadCents)} no período, aplicada igualmente aos dois cenários.</p>}
      {result && d?.canConfirmCircuit && <label className="flex w-fit items-center gap-2 text-sm">
        <input type="checkbox" checked={confirmCircuit} onChange={(e) => { setConfirmCircuit(e.target.checked); setEquivalentLinks(null); }} />
        O produto mensal desta oportunidade é um circuito de link
      </label>}
      {result && d?.links && <section className="space-y-3 rounded-sm border border-line bg-surface-2 p-4 text-sm">
        <div className="space-y-1">
          <h3 className="font-semibold text-ink">Simular volume de links</h3>
          <p>Impacto de um link no resultado do período <strong>{signedMoney(d.links.contributionCents)}</strong>.</p>
          <p>Recuperação da implantação no período <strong>{fmtBRL(d.links.sharedInvestmentCents)}</strong> para o conjunto.</p>
          <p>Ao passar de um para dois links, o resultado varia <strong>{signedMoney(d.links.additionalLinkCents)}</strong>.</p>
          {linksToPositive != null && linksToPositive > 0 && <p>Para a carteira terminar o período com saldo positivo, são necessários <strong>{linksToPositive} {linksToPositive === 1 ? 'link equivalente' : 'links equivalentes'}</strong> no total.</p>}
          {d.before.resultCents == null ? <p>Faltam custos na carteira para determinar quantos links deixariam o saldo positivo.</p>
            : linksToPositive == null && <p>{d.links.additionalLinkCents <= 0
              ? 'Com este preço e estes custos recorrentes, aumentar o volume não leva a carteira ao superávit.'
              : `O superávit não é atingido com até ${MAX_BUSINESS_LINKS.toLocaleString('pt-BR')} links nas condições simuladas.`}</p>}
        </div>
        <div className="grid items-end gap-4 sm:grid-cols-[auto_1fr]">
          <div className="flex flex-wrap items-end gap-2">
            <FormField htmlFor={id + '-links'} label="Quantidade total de links">
              <Input id={id + '-links'} type="number" min={1} max={MAX_BUSINESS_LINKS} step={1} className="w-24" value={equivalentLinks ?? defaultLinks} onChange={(e) => setEquivalentLinks(e.target.value)} />
            </FormField>
            {equivalentLinks !== null && <Button size="sm" onClick={() => setEquivalentLinks(null)}>{linksToPositive ? 'Usar quantidade mínima' : 'Voltar para 1 link'}</Button>}
          </div>
          {linkImpact != null && <div className="rounded-sm border border-line bg-surface p-3" aria-live="polite">
            <div className="flex flex-wrap items-center justify-between gap-2"><span>Saldo da carteira com {linkCount} {linkCount === 1 ? 'link' : 'links'}</span><PortfolioBalance cents={simulatedBalance} /></div>
            <p className="mt-1 text-xs text-muted">Saldo sem a venda {fmtBRL(d.before.resultCents)} · impacto do conjunto {signedMoney(linkImpact)}</p>
          </div>}
        </div>
        <p className="text-xs text-muted">A implantação é compartilhada. Cada circuito repete a mensalidade, os custos recorrentes e os tributos sobre a receita, com a mesma data de início. A estimativa pressupõe capacidade disponível.</p>
        {!!d.links.circuitsToCoverOverhead && <details className="text-xs text-muted">
          <summary className="cursor-pointer">Quanto volume cobre toda a estrutura da empresa?</summary>
          <p className="mt-1">Seriam necessários {d.links.circuitsToCoverOverhead} links equivalentes para cobrir a estrutura do período apenas com essa venda. Essa conta usa a estrutura inteira como meta.</p>
        </details>}
      </section>}
      {result && !d?.links && (!d?.canConfirmCircuit || d.missingLinkCostBasis) && <section className="space-y-2 rounded-sm border border-line bg-surface-2 p-4 text-sm">
        <h3 className="font-semibold text-ink">Simular volume de links</h3>
        <p>{d?.missingLinkCostBasis ? 'O cálculo salvo precisa trazer a recuperação da implantação e a alíquota de IR/CSLL para simular o volume.' : 'Disponível para uma venda avulsa com um único circuito mensal. Renovações, consumo de contrato e cestas agrupadas são avaliados em conjunto.'}</p>
      </section>}
      {d && (partial(d.before) || (result && partial(result.after))) && <Notice tone="warning">Carteira com custo estimado. O resultado considera os contratos com custo identificado e o custo global da estrutura.</Notice>}
      {!q.isPlaceholderData && d?.pending && <Notice tone="info">{d.pending === 'start' && started ? 'Informe a data real de início da negociação.' : pendingText[d.pending]}</Notice>}
      {result && d?.distributed && <p className="text-sm text-muted">Distribuição estimada das cestas recorrentes ao longo da vigência.</p>}
      {result && d?.estimatedPhases && <p className="text-sm text-muted">Projeção estimada por fase. A recuperação do investimento fica nos meses previstos e o saldo da projeção é distribuído pelos meses seguintes.</p>}
      {result && d?.limitedProjection && <Notice tone="warning">O resultado salvo cobre apenas parte da vigência. A comparação usa somente os meses calculados pelo motor.</Notice>}
      {!!result?.confirmedCents && <p className="text-sm text-muted">O impacto desconta {fmtBRL(result.confirmedCents)} de consumo já confirmado para esta oportunidade.</p>}
    </>}
  </section>;
}
