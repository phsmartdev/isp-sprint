/**
 * ABM — play do trimestre (Playbook ABM, fase 3): um modelo da biblioteca executado nas contas-alvo de um trimestre,
 * com dono do resultado, prazo, plano de medição e ciclo de vida próprio. As etapas viram tarefas reais por conta.
 * A avaliação do resultado é independente da execução (fase 4). Regras puras.
 */
import type { PlayStep } from './abmPlays';

export const QPLAY_STATUSES = ['rascunho', 'revisao', 'aprovado', 'agendado', 'em_execucao', 'pausado', 'concluido', 'cancelado'] as const;
export type QPlayStatus = (typeof QPLAY_STATUSES)[number];
export const QPLAY_STATUS_LABELS: Record<QPlayStatus, string> = {
  rascunho: 'Rascunho', revisao: 'Em revisão', aprovado: 'Aprovada', agendado: 'Agendada', em_execucao: 'Em execução', pausado: 'Pausada', concluido: 'Concluída', cancelado: 'Cancelada',
};
const NEXT: Record<QPlayStatus, QPlayStatus[]> = {
  rascunho: ['revisao', 'cancelado'], revisao: ['rascunho', 'aprovado', 'cancelado'], aprovado: ['rascunho', 'agendado', 'em_execucao', 'cancelado'],
  agendado: ['em_execucao', 'cancelado'], em_execucao: ['pausado', 'concluido', 'cancelado'], pausado: ['em_execucao', 'cancelado'], concluido: [], cancelado: [],
};
/** Só rascunho e revisão aceitam mudar contas, datas e medição (depois disso, volta para rascunho com motivo). */
export const qplayEditable = (s: QPlayStatus) => s === 'rascunho' || s === 'revisao';

// ------------------------------------------------------------------ plano de medição
export const KPI_UNITS = ['contas', 'oportunidades', 'reais', 'percentual', 'binario'] as const;
export type KpiUnit = (typeof KPI_UNITS)[number];
export const KPI_UNIT_LABELS: Record<KpiUnit, string> = { contas: 'Contas', oportunidades: 'Oportunidades', reais: 'Reais (R$)', percentual: 'Percentual (%)', binario: 'Confirmação (sim/não)' };
export const KPI_COMPARATORS = ['gte', 'lte', 'evento'] as const;
export type KpiComparator = (typeof KPI_COMPARATORS)[number];
export const KPI_COMPARATOR_LABELS: Record<KpiComparator, string> = { gte: 'Atingir ou passar (≥)', lte: 'Reduzir até (≤)', evento: 'Evento comprovado' };
export const EVIDENCE_SOURCES = ['crm', 'ata', 'solicitacao_formal', 'case_autorizado', 'contrato', 'registro_tecnico'] as const;
export type EvidenceSource = (typeof EVIDENCE_SOURCES)[number];
export const EVIDENCE_SOURCE_LABELS: Record<EvidenceSource, string> = { crm: 'Registro no CRM', ata: 'Ata de reunião', solicitacao_formal: 'Solicitação formal', case_autorizado: 'Case autorizado', contrato: 'Contrato', registro_tecnico: 'Registro técnico' };

export type MeasurementPlan = {
  objective: string; kpi: string; unit: KpiUnit; source: string; rule: string; scope: 'play' | 'conta';
  baseline: number | null; baselineOn: string | null; target: number | null; comparator: KpiComparator; windowEnd: string | null;
  partialRule: string; evidenceRequired: string; evidenceSources: EvidenceSource[];
};
export const blankMeasurement = (): MeasurementPlan => ({
  objective: '', kpi: '', unit: 'contas', source: '', rule: '', scope: 'play', baseline: 0, baselineOn: null, target: null, comparator: 'gte', windowEnd: null,
  partialRule: 'Valor verificado acima da linha de base e abaixo da meta.', evidenceRequired: '', evidenceSources: ['crm'],
});

/** Exemplos de KPI principal por classe estratégica (orientação da especificação). */
export const CLASS_KPI_HINTS: Record<string, { kpi: string; unit: KpiUnit; comparator: KpiComparator; evidence: string }> = {
  'Reputação': { kpi: 'Case autorizado ou participação qualificada comprovada', unit: 'binario', comparator: 'evento', evidence: 'Case autorizado por escrito ou registro da participação' },
  Potencial: { kpi: 'Demandas qualificadas (necessidade identificada)', unit: 'contas', comparator: 'gte', evidence: 'Registro da reunião qualificada no CRM' },
  'Expansão': { kpi: 'Oportunidades adicionais qualificadas (upsell/cross-sell)', unit: 'oportunidades', comparator: 'gte', evidence: 'Oportunidade vinculada à conta no CRM' },
  'Aposta Estratégica': { kpi: 'Hipótese validada (estudo, sessão técnica ou piloto)', unit: 'binario', comparator: 'evento', evidence: 'Relatório do piloto ou ata da sessão técnica' },
};

const isDate = (s: string | null | undefined) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
/** Erros do plano de medição (lista vazia = válido). Metas incompatíveis com a unidade não passam. */
export function measurementErrors(m: MeasurementPlan): string[] {
  const e: string[] = [];
  if (!m.objective.trim()) e.push('Informe o objetivo estratégico.');
  if (!m.kpi.trim()) e.push('Informe o KPI principal.');
  if (!m.source.trim()) e.push('Informe a fonte de dados do KPI.');
  if (!m.rule.trim()) e.push('Informe a regra de cálculo.');
  if (!m.evidenceRequired.trim()) e.push('Informe a evidência exigida.');
  if (!m.evidenceSources.length) e.push('Escolha ao menos uma fonte autorizada de evidência.');
  if (!isDate(m.baselineOn)) e.push('Informe a data da linha de base.');
  if (!isDate(m.windowEnd)) e.push('Informe o prazo de avaliação.');
  else if (isDate(m.baselineOn) && m.windowEnd! < m.baselineOn!) e.push('O prazo de avaliação é anterior à linha de base.');
  if (m.unit === 'binario') {
    if (m.comparator !== 'evento') e.push('Confirmação (sim/não) usa o comparador "evento comprovado".');
  } else {
    if (m.comparator === 'evento') e.push('"Evento comprovado" só vale para confirmação (sim/não).');
    if (m.baseline == null || !Number.isFinite(m.baseline)) e.push('Informe a linha de base (pode ser 0).');
    if (m.target == null || !Number.isFinite(m.target)) e.push('Informe a meta.');
    if (m.baseline != null && m.target != null) {
      if (m.baseline < 0 || m.target < 0) e.push('Linha de base e meta não podem ser negativas.');
      if ((m.unit === 'contas' || m.unit === 'oportunidades') && (!Number.isInteger(m.baseline) || !Number.isInteger(m.target))) e.push('Contas e oportunidades são números inteiros.');
      if (m.unit === 'percentual' && (m.baseline > 100 || m.target > 100)) e.push('Percentual vai de 0 a 100.');
      if (m.comparator === 'gte' && m.target <= m.baseline) e.push('A meta precisa ser maior que a linha de base.');
      if (m.comparator === 'lte' && m.target >= m.baseline) e.push('Para reduzir, a meta precisa ser menor que a linha de base.');
    }
  }
  return e;
}

// ------------------------------------------------------------------ aprovação e transições
export type QPlayState = { status: QPlayStatus; accounts: number; ownerId: string | null; validatorId: string | null; startOn: string | null; deadlineOn: string | null; steps: number; measurement: MeasurementPlan };
/** Aprovar só com ações completas, dono, prazo e critério mensurável validado. */
export function approvalErrors(q: QPlayState): string[] {
  const e: string[] = [];
  if (!q.accounts) e.push('Escolha ao menos uma conta-alvo do trimestre.');
  if (!q.ownerId) e.push('Defina o dono do resultado.');
  if (!q.validatorId) e.push('Defina quem valida a evidência.');
  if (!isDate(q.startOn) || !isDate(q.deadlineOn)) e.push('Defina a data inicial e o prazo.');
  else if (q.deadlineOn! < q.startOn!) e.push('O prazo é anterior à data inicial.');
  if (!q.steps) e.push('A play precisa de ao menos uma ação.');
  return [...e, ...measurementErrors(q.measurement)];
}
export function qplayTransition(q: QPlayState, to: QPlayStatus, ctx: { today: string; reason?: string | null }): string | null {
  if (q.status === to) return null;
  if (!NEXT[q.status].includes(to)) return `Não é possível passar de ${QPLAY_STATUS_LABELS[q.status]} para ${QPLAY_STATUS_LABELS[to]}.`;
  if (to === 'revisao' || to === 'aprovado') { const e = approvalErrors(q); if (e.length) return e[0]!; }
  if (to === 'agendado' && (!q.startOn || q.startOn <= ctx.today)) return 'Agendar é para começar numa data futura; para hoje, inicie a execução.';
  if ((to === 'cancelado' || to === 'pausado' || (to === 'rascunho' && q.status !== 'revisao')) && !ctx.reason?.trim()) return 'Informe o motivo.';
  return null;
}

// ------------------------------------------------------------------ simulação e andamento
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Antes de confirmar: quantas tarefas, para quantas contas, e de quando a quando. */
export function simulatePlay(steps: Pick<PlayStep, 'dayOffset' | 'title'>[], accounts: number, startOn: string) {
  if (!steps.length || !accounts) return { tasks: 0, perAccount: steps.length, firstDue: null, lastDue: null, schedule: [] as { title: string; dueOn: string }[] };
  const schedule = steps.map((s) => ({ title: s.title, dueOn: addDays(startOn, Math.max(0, s.dayOffset)) })).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  return { tasks: steps.length * accounts, perAccount: steps.length, firstDue: schedule[0]!.dueOn, lastDue: schedule[schedule.length - 1]!.dueOn, schedule };
}
/** Execução = ações obrigatórias concluídas ÷ ações obrigatórias não canceladas; sem base, "não iniciado". */
export function executionProgress(steps: { status: 'pendente' | 'concluida' | 'cancelada' }[]) {
  const base = steps.filter((s) => s.status !== 'cancelada').length;
  const done = steps.filter((s) => s.status === 'concluida').length;
  return { done, base, open: base - done, pct: base ? Math.round((done / base) * 100) : null, label: base ? `${Math.round((done / base) * 100)}%` : 'Não iniciado' };
}
