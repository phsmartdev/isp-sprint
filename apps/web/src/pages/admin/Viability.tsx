/**
 * Configurações → Viabilidade: parâmetros do motor financeiro (aba Viabilidade econômica da oportunidade)
 * e o catálogo de custos com preço por vigência.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { DEFAULT_COMPANY_OVERHEAD_MONTHLY_CENTS, DEFAULT_LINK_COSTS, linkServiceBandsOf, type LinkCosts, PAYBACK_TERMS, type PaybackByTerm, COST_IMPACTS, COST_IMPACT_LABELS, SERVICE_MONTHLY_CAP_CENTS, toCents, type CostImpact } from '@isp/domain';
import { api, ApiError } from '../../lib/api';
import { fmtBRL, fmtDate, fmtDateTime } from '../../lib/format';
import { Button, Chip, FormField, Input, LoadingRows, Notice, Select } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/overlay';
import { linkCostsHelp, paybackHelp, viabilityHelp, ViabilityHelp } from './ViabilityHelp';

const dec = (n: number | null | undefined) => (n === null || n === undefined ? '' : (n / 100).toFixed(2).replace('.', ',').replace(/,00$/, ''));
const numOrNull = (s: string) => (s.trim() === '' ? null : toCents(s));
const intOrNull = (s: string) => (s.trim() === '' ? null : Math.max(0, Math.round(Number(s))));
const errMsg = (e: unknown) => (e instanceof ApiError ? [e.problem.detail ?? e.message, ...(e.problem.errors ?? []).map((x) => `${x.path}: ${x.message}`)].join(' ') : (e as Error).message);

function NumInput({ id, value, onChange, label, suffix, int }: { id: string; value: number | null; onChange: (v: number | null) => void; label: string; suffix?: string; int?: boolean }) {
  const show = (v: number | null) => (v === null ? '' : int ? String(v) : dec(v));
  const [s, setS] = useState(show(value));
  useEffect(() => setS(show(value)), [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span className="flex items-center gap-1.5">
      <Input id={id} aria-label={label} inputMode="decimal" className="w-24" value={s} onChange={(e) => setS(e.target.value)} onBlur={() => onChange(int ? intOrNull(s) : numOrNull(s))} />
      {suffix && <span className="text-xs text-muted">{suffix}</span>}
    </span>
  );
}

const ECON_KEYS = ['marginTargetBp', 'marginSuggestedBp', 'marginMaxBp', 'tmaAnnualBp', 'inflationAnnualBp', 'badDebtBp', 'commissionBp', 'variableExpenseBp', 'lossPrivateBp', 'lossPublicBp', 'contingencyCapexBp', 'contingencyOpexBp', 'serviceCostBp', 'overheadBp', 'incomeTaxBp', 'netMarginTargetBp', 'netMarginTargetPrivateBp', 'netMarginMinBp', 'netMarginMaxBp', 'netMarginMinPrivateBp', 'netMarginMaxPrivateBp', 'legacyOneTimeX100', 'legacyRecurringX100'] as const;
type EconKey = (typeof ECON_KEYS)[number];
type PaybackDraft = Record<(typeof PAYBACK_TERMS)[number], { private: number | null; public: number | null }>;
type LinkRateKey = keyof Omit<LinkCosts, 'serviceBands'>;
type LinkCostsDraft = Record<LinkRateKey, number | null>;
type LinkBandDraft = { maxMbps: number | null; minimumBaseCents: number | null };
type EconForm = Record<EconKey, number | null> & { companyOverheadMonthlyCents: number | null; linkCosts: LinkCostsDraft; linkServiceBands: LinkBandDraft[]; paybackByTerm: PaybackDraft; horizonMaxMonths: number | null; paymentTermDays: number | null; blockOutsidePolicy: boolean; validFrom: string };
type EconVersion = Record<EconKey, number | undefined> & { companyOverheadMonthlyCents?: number; linkCosts?: LinkCosts; paybackByTerm?: PaybackByTerm; tmaMonthlyBp?: number; paybackMaxPrivate: number; paybackMaxPublic: number; horizonMaxMonths?: number; paymentTermDays?: number | null; blockOutsidePolicy: boolean };
type EconData = { current: (EconVersion & { id: string; validFrom: string }) | null; versions: { id: string; validFrom: string; createdAt: string; createdByName: string | null; values: EconVersion }[]; today: string };

/** Campos em grupos, na ordem em que o cálculo os usa. */
type Field = { key: Extract<EconKey | 'horizonMaxMonths' | 'paymentTermDays', keyof typeof viabilityHelp>; label: string; hint: string; months?: boolean; days?: boolean; factor?: boolean; optional?: boolean };
const GROUPS: { title: string; desc: string; fields: Field[] }[] = [
  { title: 'Divisor do markup (sai da nota)', desc: 'Preço = custos ÷ (1 − tributos da cesta − despesas variáveis − margem). Os tributos vêm do documento fiscal de maior tributo de cada cesta. Não há comissão.', fields: [
    { key: 'variableExpenseBp', label: 'Despesas variáveis', hint: 'Sobre o preço (ex.: taxas de cobrança); em branco = 0. O vendedor pode ajustar', optional: true },
  ] },
  { title: 'Perdas no fluxo de caixa', desc: 'Glosa e inadimplência reduzem o caixa e são consideradas no preço necessário para alcançar a margem líquida esperada.', fields: [
    { key: 'lossPrivateBp', label: 'Glosa, setor privado', hint: 'Retenção ou não aceite parcial das faturas (SLA, disputas)' },
    { key: 'lossPublicBp', label: 'Glosa, setor público', hint: 'Conta governamental, natureza pública ou licitação' },
    { key: 'badDebtBp', label: 'Inadimplência', hint: 'Perda esperada sobre o faturamento' },
  ] },
  { title: 'Acréscimos sobre os custos', desc: 'Folga somada aos custos informados na oportunidade.', fields: [
    { key: 'contingencyCapexBp', label: 'Sobre o investimento', hint: 'Somada ao investimento inicial (CAPEX)' },
    { key: 'serviceCostBp', label: 'Inferência custo de serviço', hint: `Sobre o investimento-base dos serviços: na Instalação, uma vez; nas cestas mensais sem banda, até ${fmtBRL(SERVICE_MONTHLY_CAP_CENTS)}/mês por negociação. Percentual independente da contingência; não incide no Fornecimento` },
    { key: 'contingencyOpexBp', label: 'Sobre os custos mensais', hint: 'Somada aos custos operacionais (OPEX)' },
  ] },
  { title: 'Margem operacional e líquida', desc: 'Da margem de contribuição saem glosa e inadimplência; do resultado positivo, o IR/CSLL (não entra na nota fiscal: fica coberto pela margem).', fields: [
    { key: 'incomeTaxBp', label: 'IR/CSLL', hint: 'Sobre a margem operacional positiva' },
    { key: 'netMarginMinBp', label: 'Margem líquida mínima (viável acima de) · Público', hint: 'Limite inferior da margem líquida do contrato', optional: true },
    { key: 'netMarginMaxBp', label: 'Margem líquida máxima (viável abaixo de) · Público', hint: 'Limite superior da margem líquida do contrato', optional: true },
    { key: 'netMarginMinPrivateBp', label: 'Margem líquida mínima (viável acima de) · Privado', hint: 'Preencha os dois limites privados. Com ambos em branco, vale a faixa pública.', optional: true },
    { key: 'netMarginMaxPrivateBp', label: 'Margem líquida máxima (viável abaixo de) · Privado', hint: 'Limite superior da margem líquida do contrato privado', optional: true },
    { key: 'netMarginTargetBp', label: 'Margem líquida esperada · Público', hint: 'Recomendação para o setor público, dentro da faixa de margem líquida' },
    { key: 'netMarginTargetPrivateBp', label: 'Margem líquida esperada · Privado', hint: 'Recomendação para o setor privado, dentro da faixa aplicável' },
  ] },
  { title: 'Premissas da projeção de caixa', desc: 'Alimentam o fluxo de caixa: VPL, TIR e payback descontado.', fields: [
    { key: 'tmaAnnualBp', label: 'TMA anual', hint: 'Custo de capital; a mensal é (1 + anual)^(1/12) − 1' },
    { key: 'inflationAnnualBp', label: 'Inflação anual (reajuste)', hint: 'IPCA/IGP-M; a receita sobe a partir do 13º mês' },
    { key: 'horizonMaxMonths', label: 'Prazo máximo de previsão', hint: 'Horizonte da projeção (ex.: 24, 36 ou 60)', months: true },
    { key: 'paymentTermDays', label: 'Prazo médio de pagamento do órgão', hint: 'Usado apenas no payback de caixa da análise de licitação', days: true, optional: true },
  ] },
  { title: 'Comparativo com o modelo histórico', desc: 'A memória de cálculo mostra o preço pela regra antiga e sua margem após tributos percentuais e despesas variáveis. É apenas uma referência.', fields: [
    { key: 'legacyOneTimeX100', label: 'Fator da venda pontual', hint: 'Sobre o investimento (ex.: 2,5)', factor: true, optional: true },
    { key: 'legacyRecurringX100', label: 'Fator da recorrente', hint: 'Sobre o custo mensal (ex.: 3,2)', factor: true, optional: true },
  ] },
];

/** TMA é anual: mostra a mensal equivalente e avisa valores que parecem mensais digitados como anuais ou vice-versa. */
const tmaHint = (bp: number | null, base: string) => {
  if (bp == null) return base;
  const m = ((1 + bp / 10_000) ** (1 / 12) - 1) * 100;
  const txt = `Equivale a ${m.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}% ao mês.`;
  return bp > 10_000 ? `Atenção: ${(bp / 100).toLocaleString('pt-BR')}% ao ano é muito alto. ${txt}` : bp > 0 && bp < 300 ? `${txt} Confira: TMA anual costuma ficar acima de 3%.` : txt;
};

function Group({ title, desc, children }: { title: string; desc: string; children: ReactNode }) {
  return (
    <fieldset className="rounded-md border border-line p-4">
      <legend className="px-1 text-sm font-bold text-ink">{title}</legend>
      <p className="mb-3 text-xs text-muted">{desc}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

/** Motor financeiro da aba Viabilidade econômica: parâmetros publicados com data de vigência; o histórico fica guardado. */
function EconEngine() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'viability-econ'], queryFn: () => api<EconData>('/admin/viability/econ') });
  const [e, setE] = useState<EconForm | null>(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!q.data) return;
    const c = q.data.current;
    const legacyPayback = { private: c?.paybackMaxPrivate ?? null, public: c?.paybackMaxPublic ?? null };
    const paybackByTerm = c?.paybackByTerm ?? { 12: legacyPayback, 24: legacyPayback, 36: legacyPayback };
    setE({ companyOverheadMonthlyCents: c?.companyOverheadMonthlyCents ?? DEFAULT_COMPANY_OVERHEAD_MONTHLY_CENTS, linkCosts: { ...DEFAULT_LINK_COSTS, ...c?.linkCosts }, linkServiceBands: linkServiceBandsOf(c?.linkCosts?.serviceBands).map((b) => ({ ...b })), paybackByTerm, ...(Object.fromEntries(ECON_KEYS.map((k) => [k, c?.[k] ?? (k === 'netMarginTargetPrivateBp' ? c?.netMarginTargetBp : undefined) ?? ({ marginTargetBp: 0, marginSuggestedBp: 0, marginMaxBp: 9999, serviceCostBp: 3500 } as Partial<Record<EconKey, number>>)[k] ?? null])) as Record<EconKey, number | null>), horizonMaxMonths: c?.horizonMaxMonths ?? null, paymentTermDays: c?.paymentTermDays ?? null, blockOutsidePolicy: c?.blockOutsidePolicy ?? true, validFrom: q.data.today });
    setDirty(false);
  }, [q.data]);
  const m = useMutation({
    mutationFn: ({ linkServiceBands, ...values }: EconForm) => api('/admin/viability/econ', { method: 'POST', body: { ...values, linkCosts: { ...values.linkCosts, serviceBands: linkServiceBands }, commissionBp: 0, overheadBp: 0 } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['admin', 'viability-econ'] }); qc.invalidateQueries({ queryKey: ['economics'] }); qc.invalidateQueries({ queryKey: ['business-health'] }); qc.invalidateQueries({ queryKey: ['business-impact'] }); toast({ tone: 'success', message: 'Parâmetros publicados' }); },
    onError: (err) => toast({ tone: 'error', message: errMsg(err) }),
  });
  if (!e || !q.data) return <section className="card p-5"><LoadingRows /></section>;
  const set = (v: Partial<EconForm>) => { setE((prev) => prev ? { ...prev, ...v } : prev); setDirty(true); };
  const missing = GROUPS.flatMap((g) => g.fields).filter((f) => !f.optional && e[f.key] == null).map((f) => f.label);
  const linkFields: { key: LinkRateKey; label: string; suffix: string }[] = [
    { key: 'transitCentsPerMbps', label: 'Trânsito IP sem proteção', suffix: 'R$/Mbps/mês' },
    { key: 'protectedTransitCentsPerMbps', label: 'Trânsito IP com Anti-DDoS', suffix: 'R$/Mbps/mês' },
    { key: 'publicIpMonthlyCents', label: 'IPv4 público', suffix: 'R$/IP/mês' },
    { key: 'poleMonthlyCents', label: 'Aluguel de postes', suffix: 'R$/ponto/mês' },
    { key: 'monthlyServiceBp', label: 'Inferência sobre custos mensais do link', suffix: '%' },
  ];
  const invalidBandLimits = e.linkServiceBands.slice(0, -1).some(({ maxMbps }, index) =>
    maxMbps == null || maxMbps < 1 || (index === 1 ? maxMbps < (e.linkServiceBands[0]?.maxMbps ?? 0) : maxMbps <= (e.linkServiceBands[index - 1]?.maxMbps ?? 0)));
  const invalidLinkCosts = linkFields.some(({ key }) => e.linkCosts[key] == null)
    || invalidBandLimits || e.linkServiceBands.some((band) => band.minimumBaseCents == null);
  const setLinkBand = (index: number, patch: Partial<LinkBandDraft>) => set({
    linkServiceBands: e.linkServiceBands.map((band, pos) => pos === index ? { ...band, ...patch } : band),
  });
  const bandValues = PAYBACK_TERMS.flatMap((term) => Object.values(e.paybackByTerm[term]));
  const invalidCompanyOverhead = e.companyOverheadMonthlyCents == null || e.companyOverheadMonthlyCents < 0 || e.companyOverheadMonthlyCents > 1e12;
  const invalidPayback = bandValues.some((n) => n == null || !Number.isInteger(n) || n < 1 || n > 120);
  const privateMin = e.netMarginMinPrivateBp;
  const privateMax = e.netMarginMaxPrivateBp;
  const privateTarget = e.netMarginTargetPrivateBp;
  const incompletePrivateRange = (privateMin == null) !== (privateMax == null);
  const invalidPrivateRange = privateMin != null && privateMax != null && (privateTarget == null || privateMin >= privateTarget || privateTarget >= privateMax);
  const cur = q.data.current;
  const p2 = (v: number | null | undefined) => (v == null ? '—' : `${(v / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`);
  const formatRange = (min?: number, max?: number) => min != null && max != null ? `${p2(min)}–${p2(max)}` : '—';
  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-md font-bold text-ink">Motor financeiro</h3>
          <p className="max-w-3xl text-sm text-muted">Parâmetros da aba Viabilidade econômica. Cada publicação vale a partir da data escolhida. As ajudas descrevem as fórmulas padrão. Consulte as versões de fórmulas no <Link to="/settings/financial-studio" className="font-semibold text-primary hover:underline">Financial Studio</Link>.</p>
        </div>
        {cur ? <Chip tone="green">Em vigor desde {fmtDate(cur.validFrom)}</Chip> : <Chip tone="orange">Nada publicado</Chip>}
      </div>
      {!cur && <div className="mt-3"><Notice tone="warning">A viabilidade econômica não calcula até você preencher e publicar.</Notice></div>}

      <p className="mt-4 rounded-md bg-surface-2 px-3 py-2 text-xs text-text" aria-label="Como o cálculo usa os parâmetros">
        O preço sugerido busca a <b>margem líquida esperada</b> no contrato inteiro. A mensalidade pode subir para cumprir o prazo de retorno. Despesas fixas são publicadas em zero nesta tela <ViabilityHelp label="Despesas fixas" pages={viabilityHelp.overheadBp} />.
      </p>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        {GROUPS.map((g) => (
          <Group key={g.title} title={g.title} desc={g.desc}>
            {g.fields.map((f) => (
              <FormField key={f.key} label={f.label} labelAction={<ViabilityHelp label={f.label} pages={viabilityHelp[f.key]} />} htmlFor={`ec-${f.key}`} hint={f.key === 'tmaAnnualBp' ? tmaHint(e.tmaAnnualBp, f.hint) : f.hint}>
                <NumInput id={`ec-${f.key}`} label={f.label} int={f.months || f.days} value={e[f.key]} suffix={f.months ? 'meses' : f.days ? 'dias' : f.factor ? '× o custo' : '%'} onChange={(v) => set({ [f.key]: v } as Partial<EconForm>)} />
              </FormField>
            ))}
          </Group>
        ))}
      </div>

      <Group title="Custos dos links" desc="A proteção seleciona uma das tarifas de trânsito. A inferência usa o maior valor entre o subtotal mensal da cesta antes da contingência e a base mínima configurada.">
        {linkFields.map(({ key, label, suffix }) => (
          <FormField key={key} label={label} htmlFor={`ec-${key}`} labelAction={<ViabilityHelp label={label} pages={linkCostsHelp[key]} />}>
            <NumInput id={`ec-${key}`} label={label} value={e.linkCosts[key]} suffix={suffix} onChange={(value) => set({ linkCosts: { ...e.linkCosts, [key]: value } })} />
          </FormField>
        ))}
        <div className="col-span-full space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            Base mínima mensal da inferência por faixa de banda
            <ViabilityHelp label="Base mínima mensal por faixa" pages={viabilityHelp.linkServiceBands} />
          </div>
          {e.linkServiceBands.map((band, index) => (
            <div key={index} className="grid grid-cols-2 items-end gap-2">
              {index < e.linkServiceBands.length - 1
                ? <FormField label={index === 0 ? 'Faixa 1 abaixo de' : `Faixa ${index + 1} até`} htmlFor={`link-max-${index}`}>
                    <NumInput id={`link-max-${index}`} label={`Banda máxima da faixa ${index + 1}`} int suffix="Mbps" value={band.maxMbps} onChange={(maxMbps) => setLinkBand(index, { maxMbps })} />
                  </FormField>
                : <span className="pb-2 text-xs text-muted">Acima de {e.linkServiceBands[index - 1]?.maxMbps ?? '—'} Mbps</span>}
              <FormField label={`Base mínima da faixa ${index + 1}`} htmlFor={`link-base-${index}`}>
                <NumInput id={`link-base-${index}`} label={`Base mínima da faixa ${index + 1}`} suffix="R$/mês" value={band.minimumBaseCents} onChange={(minimumBaseCents) => setLinkBand(index, { minimumBaseCents })} />
              </FormField>
            </div>
          ))}
          {invalidBandLimits && <p className="text-xs text-danger">Informe os limites de banda em ordem crescente.</p>}
        </div>
      </Group>

      <fieldset className="mt-4 rounded-md border border-line p-4">
        <legend className="px-1 text-sm font-bold text-ink">Política de aprovação</legend>
        <p className="mb-3 text-xs text-muted">O teto de payback de Aluguel e Recorrência depende da vigência e do setor. O motor usa esse teto para precificar e checar o retorno na aprovação automática.</p>
        <table className="text-sm">
          <thead className="text-left text-xs text-muted"><tr><th className="pr-5">Vigência</th><th className="pr-5">Público</th><th>Privado</th></tr></thead>
          <tbody>{PAYBACK_TERMS.map((term) => <tr key={term}><th className="py-2 pr-5 text-left font-medium">{term} meses</th>
            {(['public', 'private'] as const).map((sector) => {
              const label = `Teto ${sector === 'public' ? 'público' : 'privado'} de ${term} meses`;
              return (
                <td key={sector} className="py-2 pr-5">
                  <span className="flex items-center gap-1.5">
                    <Input type="number" min={1} max={120} className="h-8 w-20" aria-label={label} value={e.paybackByTerm[term][sector] ?? ''} onChange={(ev) => set({ paybackByTerm: { ...e.paybackByTerm, [term]: { ...e.paybackByTerm[term], [sector]: ev.target.value ? Number(ev.target.value) : null } } })} />
                    <ViabilityHelp label={label} pages={paybackHelp(term, sector)} />
                  </span>
                </td>
              );
            })}
          </tr>)}</tbody>
        </table>
        <div className="mt-3 flex items-start gap-1.5">
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={e.blockOutsidePolicy} onChange={(ev) => set({ blockOutsidePolicy: ev.target.checked })} />Bloquear o pedido de aprovação quando a venda estiver fora da política ou inviável</label>
          <ViabilityHelp label="Bloquear o pedido de aprovação" pages={viabilityHelp.blockOutsidePolicy} />
        </div>
      </fieldset>
      <fieldset className="mt-4 border border-line p-3">
        <legend className="px-1 font-semibold text-ink">Saúde do negócio</legend>
        <FormField label="Custo mensal da estrutura compartilhada da empresa" htmlFor="ec-company-overhead" hint="Valor vigente aplicado uma vez por mês no consolidado e nos dois cenários da oportunidade. Informe apenas gastos que ainda não estão nos contratos.">
          <NumInput id="ec-company-overhead" label="Custo mensal da estrutura compartilhada da empresa" value={e.companyOverheadMonthlyCents} suffix="R$/mês" onChange={(value) => set({ companyOverheadMonthlyCents: value })} />
        </FormField>
      </fieldset>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-line pt-4">
        <FormField label="Vale a partir de" labelAction={<ViabilityHelp label="Vale a partir de" pages={viabilityHelp.validFrom} />} htmlFor="ec-from" hint="Hoje ou uma data futura"><Input id="ec-from" type="date" className="w-[170px]" min={q.data.today} value={e.validFrom} onChange={(ev) => set({ validFrom: ev.target.value })} /></FormField>
        <div className="flex flex-wrap items-center gap-3">
          {missing.length > 0 && <span className="max-w-md text-xs text-[#C2610C]">Falta: {missing.join(', ')} (0 é um valor válido).</span>}
          {invalidCompanyOverhead && <span className="text-xs text-warning">Informe um custo mensal da estrutura entre zero e R$ 10 bilhões.</span>}
          {invalidPayback && <span className="max-w-md text-xs text-warning">Preencha os seis tetos de payback com números inteiros de 1 a 120 meses.</span>}
          {incompletePrivateRange && <span className="max-w-md text-xs text-warning">Preencha os dois limites privados ou deixe ambos em branco.</span>}
          {invalidPrivateRange && <span className="max-w-md text-xs text-warning">A margem esperada do setor privado deve ficar acima da mínima e abaixo da máxima.</span>}
          <Button variant="primary" loading={m.isPending} disabled={!dirty || missing.length > 0 || invalidCompanyOverhead || invalidPayback || invalidLinkCosts || incompletePrivateRange || invalidPrivateRange} onClick={() => m.mutate(e)}>Publicar parâmetros</Button>
        </div>
      </div>

      {!!q.data.versions.length && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer font-semibold text-ink">Histórico de publicações ({q.data.versions.length})</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[960px] text-xs">
              <thead className="text-muted"><tr>{['Vigência', 'MC histórica piso/sug./teto', 'TMA', 'Desp. variáveis', 'Glosa priv./púb. · inadimp.', 'Contingência inv./mensal', 'Inferência custo de serviço', 'Desp. fixas históricas', 'Estrutura da empresa (R$/mês)', 'IR/CSLL', 'Margem líq. púb./priv.', 'Faixa líq. púb./priv.', 'Payback púb./priv.', 'Publicado por'].map((h) => <th key={h} className="py-1 pr-3 text-left font-medium">{h}</th>)}</tr></thead>
              <tbody>{q.data.versions.map((v) => (
                <tr key={v.id} className="border-t border-line">
                  <td className="py-1 pr-3">{fmtDate(v.validFrom)}{cur?.id === v.id ? ' (em vigor)' : ''}</td>
                  <td className="num py-1 pr-3">{p2(v.values.marginTargetBp)} / {p2(v.values.marginSuggestedBp)} / {p2(v.values.marginMaxBp)}</td>
                  <td className="num py-1 pr-3">{v.values.tmaAnnualBp != null ? `${p2(v.values.tmaAnnualBp)} a.a.` : `${p2(v.values.tmaMonthlyBp)} a.m.`}</td>
                  <td className="num py-1 pr-3">{p2(v.values.variableExpenseBp)}</td>
                  <td className="num py-1 pr-3">{p2(v.values.lossPrivateBp)} / {p2(v.values.lossPublicBp)} · {p2(v.values.badDebtBp)}</td>
                  <td className="num py-1 pr-3">{p2(v.values.contingencyCapexBp)} / {p2(v.values.contingencyOpexBp)}</td>
                  <td className="num py-1 pr-3">{p2(v.values.serviceCostBp ?? 3500)}</td>
                  <td className="num py-1 pr-3">{p2(v.values.overheadBp)}</td>
                  <td className="num py-1 pr-3">{fmtBRL(v.values.companyOverheadMonthlyCents)}</td>
                  <td className="num py-1 pr-3">{p2(v.values.incomeTaxBp)}</td>
                  <td className="num py-1 pr-3">{p2(v.values.netMarginTargetBp)} / {p2(v.values.netMarginTargetPrivateBp ?? v.values.netMarginTargetBp)}</td>
                  <td className="num py-1 pr-3">
                    {formatRange(v.values.netMarginMinBp, v.values.netMarginMaxBp)} / {v.values.netMarginMinPrivateBp != null && v.values.netMarginMaxPrivateBp != null
                      ? formatRange(v.values.netMarginMinPrivateBp, v.values.netMarginMaxPrivateBp)
                      : formatRange(v.values.netMarginMinBp, v.values.netMarginMaxBp)}
                  </td>
                  <td className="num py-1 pr-3">
                    {v.values.paybackByTerm ? PAYBACK_TERMS.map((term) => {
                      const band = v.values.paybackByTerm![term];
                      return <div key={term}>{term} meses · {band.public} / {band.private}</div>;
                    }) : `${v.values.paybackMaxPublic} / ${v.values.paybackMaxPrivate} meses`}
                  </td>
                  <td className="py-1 pr-3">{v.createdByName ?? '—'} · {fmtDateTime(v.createdAt)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

type CostItem = { id: string | null; name: string; kind: 'investimento' | 'mensal'; unit: string; impact?: CostImpact | null; active: boolean; unitCents?: number | null; priceFrom?: string | null; prices?: { id: string; unitCents: number; validFrom: string; createdAt: string; createdByName: string | null }[] };

const COST_COLUMNS = [
  ['Item', 'costName'],
  ['Tipo', 'costKind'],
  ['Unidade', 'costUnit'],
  ['Impacta o quê?', 'costImpact'],
  ['Preço vigente', 'costCurrentPrice'],
  ['Novo preço', 'costNewPrice'],
  ['Vigência do novo preço', 'costPriceDate'],
] as const;

/** Catálogo de custos: itens de investimento e mensais com preço de custo por vigência (o histórico fica guardado). */
function CostCatalog() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'cost-items'], queryFn: () => api<{ items: CostItem[]; today: string }>('/admin/cost-items') });
  const [rows, setRows] = useState<CostItem[]>([]);
  const [dirty, setDirty] = useState(false);
  const [price, setPrice] = useState<Record<string, { value: string; from: string }>>({});
  useEffect(() => { if (q.data) { setRows(q.data.items); setDirty(false); } }, [q.data]);
  const done = (msg: string) => { qc.invalidateQueries({ queryKey: ['admin', 'cost-items'] }); qc.invalidateQueries({ queryKey: ['cost-items'] }); toast({ tone: 'success', message: msg }); };
  const save = useMutation({
    mutationFn: () => api('/admin/cost-items', { method: 'PUT', body: { items: rows.filter((r) => r.name.trim()).map(({ id, name, kind, unit, impact, active }) => ({ id, name: name.trim(), kind, unit: unit.trim() || 'un', impact: kind === 'mensal' ? 'operacional' : impact ?? null, active })) } }),
    onSuccess: () => done('Catálogo salvo'), onError: (err) => toast({ tone: 'error', message: errMsg(err) }),
  });
  const publish = useMutation({
    mutationFn: (id: string) => { const p = price[id]!; const c = numOrNull(p.value); if (c == null) throw new Error('Informe o preço no formato 1.250,00.'); return api(`/admin/cost-items/${id}/prices`, { method: 'POST', body: { unitCents: c, validFrom: p.from } }); },
    onSuccess: (_r, id) => { setPrice((x) => { const y = { ...x }; delete y[id]; return y; }); done('Preço publicado'); }, onError: (err) => toast({ tone: 'error', message: errMsg(err) }),
  });
  if (!q.data) return <section className="card p-5"><LoadingRows /></section>;
  const set = (i: number, v: Partial<CostItem>) => { setRows(rows.map((r, j) => (j === i ? { ...r, ...v } : r))); setDirty(true); };
  return (
    <section className="card p-5">
      <h3 className="text-md font-bold text-ink">Catálogo de custos</h3>
      <p className="mb-3 max-w-3xl text-sm text-muted">Materiais, equipamentos e serviços que entram no investimento ou nos custos mensais da viabilidade. O item é identificado pela descrição + unidade. Na oportunidade, item conhecido já vem com o impacto e o preço da última cotação; item novo entra aqui sozinho quando o vendedor salva, e a nova cotação passa a ser o preço vigente. Mesma descrição com outra unidade é outro item. Preço publicado aqui vale a partir da data escolhida.</p>
      {!!rows.length && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1060px] text-sm">
            <thead className="text-xs text-muted"><tr>{COST_COLUMNS.map(([label, key]) => (
              <th key={key} className="py-1 pr-2 text-left font-medium">
                <span className="inline-flex items-center gap-1.5">{label}<ViabilityHelp label={label} pages={viabilityHelp[key]} /></span>
              </th>
            ))}
              <th scope="col"><span className="sr-only">Publicar preço</span></th>
              <th scope="col" className="py-1 text-left font-medium">
                <span className="inline-flex items-center gap-1.5">Ativo<ViabilityHelp label="Ativo" pages={viabilityHelp.costActive} /></span>
              </th>
            </tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={r.id ?? `n${i}`} className="border-t border-line align-middle">
                <td className="py-1.5 pr-2"><Input aria-label={`Item ${i + 1}`} className="h-9 min-w-[200px]" value={r.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="Ex.: Roteador corporativo" /></td>
                <td className="py-1.5 pr-2"><Select aria-label={`Tipo do item ${i + 1}`} className="h-9 w-[140px]" value={r.kind} onChange={(e) => set(i, { kind: e.target.value as CostItem['kind'] })}><option value="investimento">Investimento</option><option value="mensal">Mensal</option></Select></td>
                <td className="py-1.5 pr-2"><Input aria-label={`Unidade do item ${i + 1}`} className="h-9 w-[80px]" value={r.unit} onChange={(e) => set(i, { unit: e.target.value })} /></td>
                <td className="py-1.5 pr-2">{r.kind === 'mensal' ? <span className="text-xs text-muted">Custo operacional</span> : (
                  <Select aria-label={`Impacto do item ${i + 1}`} className="h-9 w-[170px]" value={r.impact ?? ''} onChange={(e) => set(i, { impact: (e.target.value || null) as CostImpact | null })}>
                    <option value="">A classificar</option>
                    {COST_IMPACTS.filter((x) => x !== 'operacional').map((x) => <option key={x} value={x}>{COST_IMPACT_LABELS[x]}</option>)}
                  </Select>
                )}</td>
                <td className="num py-1.5 pr-2" title={(r.prices ?? []).map((p) => `${fmtDate(p.validFrom)}: ${fmtBRL(p.unitCents)} (${p.createdByName ?? '—'})`).join('\n') || undefined}>{r.unitCents != null ? <>{fmtBRL(r.unitCents)}<span className="block text-2xs text-muted">desde {fmtDate(r.priceFrom)}{(r.prices?.length ?? 0) > 1 ? ` · ${r.prices!.length} preços` : ''}</span></> : <span className="text-[#C2610C]">sem preço</span>}</td>
                <td className="py-1.5 pr-2">{r.id ? <Input aria-label={`Novo preço do item ${i + 1}`} inputMode="decimal" className="h-9 w-[110px]" placeholder="0,00" value={price[r.id]?.value ?? ''} onChange={(e) => setPrice({ ...price, [r.id!]: { value: e.target.value, from: price[r.id!]?.from ?? q.data!.today } })} /> : <span className="text-xs text-muted">salve o item primeiro</span>}</td>
                <td className="py-1.5 pr-2">{r.id && <Input aria-label={`Vigência do novo preço do item ${i + 1}`} type="date" min={q.data.today} className="h-9 w-[150px]" value={price[r.id]?.from ?? q.data.today} onChange={(e) => setPrice({ ...price, [r.id!]: { value: price[r.id!]?.value ?? '', from: e.target.value } })} />}</td>
                <td className="py-1.5 pr-2">{r.id && <Button size="sm" disabled={!price[r.id]?.value?.trim()} loading={publish.isPending && publish.variables === r.id} onClick={() => publish.mutate(r.id!)}>Publicar</Button>}</td>
                <td className="py-1.5"><input type="checkbox" aria-label={`Item ${i + 1} ativo`} className="h-4 w-4 accent-primary" checked={r.active} onChange={(e) => set(i, { active: e.target.checked })} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <div className="mt-3 flex flex-wrap justify-between gap-2">
        <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => { setRows([...rows, { id: null, name: '', kind: 'investimento', unit: 'un', active: true }]); setDirty(true); }}>Adicionar item</Button>
        <Button size="sm" variant="primary" loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>Salvar itens</Button>
      </div>
    </section>
  );
}

export function AdminViability() {
  return (
    <div className="space-y-4">
      <EconEngine />
      <CostCatalog />
    </div>
  );
}
