/**
 * ABM — avaliação da play do trimestre e resultados do trimestre (Playbook ABM, fase 4). Regras puras.
 * Resultado por conta com evidência; só o que foi validado entra na conta. Ausência de dado não é zero.
 */
import type { KpiComparator, KpiUnit } from './abmQuarterPlay';

export const PLAY_RESULTS = ['bem_sucedida', 'parcial', 'sem_sucesso', 'em_avaliacao', 'cancelada'] as const;
export type QPlayResult = (typeof PLAY_RESULTS)[number];
export const PLAY_RESULT_NAMES: Record<QPlayResult, string> = { bem_sucedida: 'Bem-sucedida', parcial: 'Parcialmente bem-sucedida', sem_sucesso: 'Sem sucesso', em_avaliacao: 'Em avaliação', cancelada: 'Cancelada' };
export const ENGAGEMENT_KINDS = ['resposta', 'reuniao', 'participacao'] as const;
export type EngagementKind = (typeof ENGAGEMENT_KINDS)[number];
export const ENGAGEMENT_LABELS: Record<EngagementKind, string> = { resposta: 'Resposta', reuniao: 'Reunião', participacao: 'Participação relevante' };
export const RESULT_STATUSES = ['informado', 'validado', 'devolvido'] as const;
export type ResultStatus = (typeof RESULT_STATUSES)[number];
export const RESULT_STATUS_LABELS: Record<ResultStatus, string> = { informado: 'Informado', validado: 'Validado', devolvido: 'Devolvido' };
export const EVAL_STATUSES = ['rascunho', 'enviada', 'validada', 'devolvida'] as const;
export type EvalStatus = (typeof EVAL_STATUSES)[number];
export const EVAL_STATUS_LABELS: Record<EvalStatus, string> = { rascunho: 'Rascunho', enviada: 'Enviada para validação', validada: 'Validada', devolvida: 'Devolvida' };
export const RECOMMENDATIONS = ['repetir', 'aprimorar', 'descontinuar'] as const;
export type Recommendation = (typeof RECOMMENDATIONS)[number];
export const RECOMMENDATION_LABELS: Record<Recommendation, string> = { repetir: 'Repetir', aprimorar: 'Aprimorar', descontinuar: 'Descontinuar' };

export type AccountResult = { contactId: string; value: number | null; event: boolean | null; engaged: boolean; status: ResultStatus; hasEvidence: boolean };
/** Consolida por conta (uma linha por conta: sem duplicar) só o que foi validado e tem evidência. */
export function consolidateResults(rows: AccountResult[], unit: KpiUnit) {
  const valid = rows.filter((r) => r.status === 'validado' && r.hasEvidence);
  const engaged = new Set(valid.filter((r) => r.engaged).map((r) => r.contactId)).size;
  const withData = valid.filter((r) => (unit === 'binario' ? r.event != null : r.value != null));
  const realized = !withData.length ? null : unit === 'binario' ? (withData.some((r) => r.event) ? 1 : 0) : withData.reduce((t, r) => t + (r.value ?? 0), 0);
  const evolved = new Set(valid.filter((r) => (unit === 'binario' ? r.event === true : (r.value ?? 0) > 0)).map((r) => r.contactId));
  return { realized, engaged, evolvedAccounts: [...evolved], validated: valid.length, informed: rows.filter((r) => r.status === 'informado').length };
}

export type QPlayEvalInput = {
  unit: KpiUnit; comparator: KpiComparator; baseline: number | null; target: number | null; windowEnd: string | null; today: string;
  realized: number | null; cancelled: boolean; partialMin?: number | null;
};
/** Regra da especificação 4.2: meta + evidência = sucesso; janela aberta sem meta = em avaliação; sem dado = em avaliação. */
export function evaluateResult(e: QPlayEvalInput): { result: QPlayResult; early: boolean; why: string } {
  if (e.cancelled) return { result: 'cancelada', early: false, why: 'Execução cancelada: sai do denominador de sucesso.' };
  if (e.realized == null) return { result: 'em_avaliacao', early: false, why: 'Sem resultado validado com evidência: ausência de dado não é zero.' };
  const open = !!e.windowEnd && e.today <= e.windowEnd;
  const met = e.comparator === 'evento' ? e.realized >= 1 : e.target == null ? false : e.comparator === 'gte' ? e.realized >= e.target : e.realized <= e.target;
  if (met) return { result: 'bem_sucedida', early: open, why: open ? 'Meta comprovada antes do fim da janela (fechamento antecipado, com validação da gestão).' : 'Meta atingida e evidência validada.' };
  if (open) return { result: 'em_avaliacao', early: false, why: 'Janela de medição ainda aberta.' };
  const base = e.baseline ?? 0;
  const min = e.partialMin ?? null;
  const evolved = e.comparator === 'lte' ? e.realized < base && (min == null || base - e.realized >= min) : e.comparator === 'gte' ? e.realized > base && (min == null || e.realized - base >= min) : false;
  return evolved ? { result: 'parcial', early: false, why: 'Evolução comprovada acima da linha de base, mas a meta não foi alcançada.' } : { result: 'sem_sucesso', early: false, why: 'Janela encerrada sem evolução relevante comprovada.' };
}

/** Resultados do trimestre: avaliadas = sucesso + parcial + sem sucesso; taxa = sucessos ÷ avaliadas. */
export function quarterResults(plays: { result: QPlayResult | null }[], evolvedAccounts: string[], targetAccounts: number) {
  const n = (r: QPlayResult) => plays.filter((p) => p.result === r).length;
  const evaluated = n('bem_sucedida') + n('parcial') + n('sem_sucesso');
  const evolved = new Set(evolvedAccounts).size;
  return {
    success: n('bem_sucedida'), partial: n('parcial'), failed: n('sem_sucesso'), inEvaluation: n('em_avaliacao') + plays.filter((p) => p.result == null).length, cancelled: n('cancelada'),
    evaluated, successRate: evaluated ? Math.round((n('bem_sucedida') / evaluated) * 1000) / 10 : null,
    evolvedAccounts: evolved, targetAccounts, evolutionRate: targetAccounts ? Math.round((evolved / targetAccounts) * 1000) / 10 : null,
  };
}
