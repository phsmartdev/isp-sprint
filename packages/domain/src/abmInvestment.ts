/**
 * ABM — investimento e retorno da play do trimestre (Playbook ABM, fase 5). Regras puras, valores em centavos.
 * A play é uma dimensão analítica do orçamento de Marketing: aloca dentro de lançamentos que já existem,
 * vincula reservas, despesas e pagamentos por parcela, e atribui retorno com evidência. Nada aqui lança dinheiro.
 */

export const ALLOCATION_STATUSES = ['proposta', 'aprovada', 'cancelada'] as const;
export type AllocationStatus = (typeof ALLOCATION_STATUSES)[number];
export const ALLOCATION_STATUS_LABELS: Record<AllocationStatus, string> = { proposta: 'Proposta', aprovada: 'Aprovada', cancelada: 'Cancelada' };
export const COST_FACT_TYPES = ['reserva', 'despesa', 'pagamento'] as const;
export type CostFactType = (typeof COST_FACT_TYPES)[number];
export const COST_FACT_LABELS: Record<CostFactType, string> = { reserva: 'Reserva', despesa: 'Despesa', pagamento: 'Pagamento' };
export const ABM_ATTRIBUTION_KINDS = ['originada', 'influenciada'] as const;
export type AbmAttributionKind = (typeof ABM_ATTRIBUTION_KINDS)[number];
export const ABM_ATTRIBUTION_LABELS: Record<AbmAttributionKind, string> = { originada: 'Originada pela play', influenciada: 'Influenciada pela play' };

/** Alocação aprovada não pode passar do vigente (aprovado) do lançamento, somando as outras plays. */
export function allocationError(o: { lineApprovedCents: number; otherApprovedCents: number; capCents: number }): string | null {
  if (o.capCents < 0) return 'O teto não pode ser negativo.';
  if (o.lineApprovedCents <= 0) return 'O lançamento ainda não tem valor aprovado na Gestão Orçamentária.';
  if (o.otherApprovedCents + o.capCents > o.lineApprovedCents) return `A soma das alocações aprovadas passaria do vigente do lançamento (sobram ${o.lineApprovedCents - o.otherApprovedCents} centavos).`;
  return null;
}
/** Parcela de um fato financeiro: a soma das parcelas ativas nunca passa do valor original do fato. */
export function shareError(o: { factCents: number; otherSharesCents: number; shareCents: number }): string | null {
  if (o.shareCents <= 0) return 'A parcela precisa ser maior que zero.';
  if (o.otherSharesCents + o.shareCents > o.factCents) return `A soma das parcelas passaria do valor do lançamento (sobram ${o.factCents - o.otherSharesCents} centavos).`;
  return null;
}
/** Atribuição de uma oportunidade: soma das parcelas (todas as plays) até 100%; pré-existente exige evidência de influência. */
export function attributionError(o: { kind: AbmAttributionKind; sharePct: number; otherPct: number; preexisting: boolean; evidence: string }): string | null {
  if (!(o.sharePct > 0 && o.sharePct <= 100)) return 'A parcela de atribuição vai de 1% a 100%.';
  if (o.otherPct + o.sharePct > 100) return `A soma das atribuições desta oportunidade passaria de 100% (sobram ${100 - o.otherPct}%).`;
  if (o.kind === 'originada' && o.preexisting) return 'A oportunidade já existia antes da play: use "influenciada", com evidência.';
  if (!o.evidence.trim()) return 'Informe a evidência do vínculo.';
  return null;
}

export type InvestmentInput = {
  estimates: number[]; approvedAllocations: number[];
  links: { type: CostFactType; shareCents: number; active: boolean }[];
  attributions: { opportunityId: string | null; kind: AbmAttributionKind; sharePct: number; pipelineCents: number; revenueCents: number | null; variableCostCents: number | null; validated: boolean }[];
  engaged: number; evolved: number; zeroCostValidated: boolean;
};
const sum = (a: number[]) => a.reduce((t, x) => t + x, 0);
/** Ficha "Investimento e retorno": previsto, vigente, comprometido, realizado, pago, disponível, desvio, pipeline, receita, margem, ROI e eficiência. */
export function playInvestment(i: InvestmentInput) {
  const act = i.links.filter((l) => l.active);
  const of = (t: CostFactType) => sum(act.filter((l) => l.type === t).map((l) => l.shareCents));
  const planned = sum(i.estimates), current = sum(i.approvedAllocations), committed = of('reserva'), realized = of('despesa'), paid = of('pagamento');
  const available = current - realized - committed, deviation = realized - current;
  // pipeline: originado e influenciado em visões separadas, uma vez por oportunidade
  const pipe = (k: AbmAttributionKind) => { const seen = new Set<string>(); return sum(i.attributions.filter((a) => a.kind === k && a.validated && a.opportunityId && !seen.has(a.opportunityId) && seen.add(a.opportunityId)).map((a) => Math.round((a.pipelineCents * a.sharePct) / 100))); };
  const val = i.attributions.filter((a) => a.validated && a.revenueCents != null);
  const revenue = val.length ? sum(val.map((a) => Math.round(((a.revenueCents ?? 0) * a.sharePct) / 100))) : null;
  const marginRows = val.filter((a) => a.variableCostCents != null);
  const margin = marginRows.length ? sum(marginRows.map((a) => Math.round((((a.revenueCents ?? 0) - (a.variableCostCents ?? 0)) * a.sharePct) / 100))) : null;
  const roi = realized <= 0 ? (i.zeroCostValidated ? { state: 'nao_aplicavel' as const, pct: null } : { state: 'em_apuracao' as const, pct: null })
    : margin == null ? { state: 'em_apuracao' as const, pct: null } : { state: 'calculado' as const, pct: Math.round(((margin - realized) / realized) * 1000) / 10 };
  const opps = new Set(i.attributions.filter((a) => a.validated && a.opportunityId).map((a) => a.opportunityId)).size;
  const per = (d: number) => (d > 0 && realized > 0 ? Math.round(realized / d) : null);
  return {
    planned, current, committed, realized, paid, available, deviation, economy: deviation < 0,
    pipelineOriginated: pipe('originada'), pipelineInfluenced: pipe('influenciada'), revenue, margin, roi,
    efficiency: { perEngaged: per(i.engaged), perEvolved: per(i.evolved), perOpportunity: per(opps) },
  };
}
export const ABM_ROI_LABELS = { calculado: '', em_apuracao: 'Em apuração', nao_aplicavel: 'Não aplicável' } as const;
