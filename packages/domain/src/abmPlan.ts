/**
 * ABM — plano trimestral e pirâmide (Playbook ABM, fase 1). Regras puras.
 * O CRM é a fonte do score IPC e da classe estratégica; o ABM só lê. O Tier sai do score pelas faixas aprovadas.
 */

export const ABM_PLAN_STATUSES = ['rascunho', 'aprovado', 'em_execucao', 'encerrado'] as const;
export type AbmPlanStatus = (typeof ABM_PLAN_STATUSES)[number];
export const ABM_PLAN_STATUS_LABELS: Record<AbmPlanStatus, string> = { rascunho: 'Rascunho', aprovado: 'Aprovado', em_execucao: 'Em execução', encerrado: 'Encerrado' };
export const ABM_PYRAMID_TIERS = [1, 2, 3] as const;
export type AbmPyramidTier = (typeof ABM_PYRAMID_TIERS)[number];
export const ABM_PYRAMID_TIER_LABELS: Record<AbmPyramidTier, string> = { 1: 'Tier 1 · 1:1', 2: 'Tier 2 · 1:Few', 3: 'Tier 3 · 1:Many' };
export const ABM_STRATEGIC_CLASSES = ['Reputação', 'Potencial', 'Expansão', 'Aposta Estratégica'] as const;
export type AbmStrategicClass = (typeof ABM_STRATEGIC_CLASSES)[number];

/** Faixas aprovadas: Tier 1 acima de `tier1Above`; Tier 2 de `tier2From` até `tier1Above`; Tier 3 abaixo de `tier2From`. */
export type AbmTierBands = { tier1Above: number; tier2From: number };
/** Definidas pelo Paulo em 28/12/2026: Tier 1 acima de 90, Tier 2 de 80 a 90, Tier 3 abaixo de 80 (score de 20 a 100). */
export const DEFAULT_ABM_TIER_BANDS: AbmTierBands = { tier1Above: 90, tier2From: 80 };

export function validateTierBands(b: AbmTierBands): string | null {
  if (!Number.isInteger(b.tier1Above) || !Number.isInteger(b.tier2From)) return 'Use números inteiros.';
  if (b.tier2From < 0 || b.tier1Above > 200) return 'Faixas fora da escala do score.';
  if (b.tier2From > b.tier1Above) return 'O início do Tier 2 precisa ser menor ou igual ao limite do Tier 1.';
  return null;
}

/** Tier pelo score. Sem score (ficha incompleta ou sem avaliação) não há Tier: a conta fica nas pendências. */
export function tierFromScore(score: number | null | undefined, b: AbmTierBands): AbmPyramidTier | null {
  if (score == null || !Number.isFinite(score)) return null;
  return score > b.tier1Above ? 1 : score >= b.tier2From ? 2 : 3;
}

export const bandsText = (b: AbmTierBands) => `Tier 1 acima de ${b.tier1Above} · Tier 2 de ${b.tier2From} a ${b.tier1Above} · Tier 3 abaixo de ${b.tier2From}`;

/** Início e fim do trimestre do calendário. */
export function quarterBounds(year: number, quarter: number) {
  const m = (quarter - 1) * 3;
  const pad = (n: number) => String(n).padStart(2, '0');
  const last = new Date(Date.UTC(year, m + 3, 0)).getUTCDate();
  return { startsOn: `${year}-${pad(m + 1)}-01`, endsOn: `${year}-${pad(m + 3)}-${pad(last)}` };
}
export function quarterOf(isoDate: string) {
  const [y, m] = isoDate.split('-').map(Number) as [number, number];
  return { year: y, quarter: Math.floor((m - 1) / 3) + 1 };
}
export const abmQuarterLabel = (year: number, quarter: number) => `${quarter}º trimestre de ${year}`;

const NEXT: Record<AbmPlanStatus, AbmPlanStatus[]> = { rascunho: ['aprovado'], aprovado: ['rascunho', 'em_execucao'], em_execucao: ['encerrado'], encerrado: [] };
/** Erro de transição do plano (ou null quando permitida). */
export function planTransition(from: AbmPlanStatus, to: AbmPlanStatus, ctx: { accounts: number; objective: string | null }): string | null {
  if (from === to) return null;
  if (!NEXT[from].includes(to)) return `Não é possível passar de ${ABM_PLAN_STATUS_LABELS[from]} para ${ABM_PLAN_STATUS_LABELS[to]}.`;
  if (to === 'aprovado' && !ctx.accounts) return 'Escolha ao menos uma conta-alvo antes de aprovar.';
  if (to === 'aprovado' && !ctx.objective?.trim()) return 'Informe o objetivo do trimestre antes de aprovar.';
  return null;
}
/** Mudar a seleção depois da aprovação exige motivo; plano encerrado não muda. */
export function selectionRule(status: AbmPlanStatus): 'livre' | 'com_motivo' | 'bloqueada' {
  return status === 'rascunho' ? 'livre' : status === 'encerrado' ? 'bloqueada' : 'com_motivo';
}

export type PendingReason = 'sem_ipc' | 'sem_classe' | 'classe_invalida';
export const PENDING_LABELS: Record<PendingReason, string> = { sem_ipc: 'Sem score IPC completo', sem_classe: 'Sem classe estratégica', classe_invalida: 'Classe fora das quatro oficiais' };
export function pendingReasons(a: { score: number | null; classKey: string | null }): PendingReason[] {
  const out: PendingReason[] = [];
  if (a.score == null) out.push('sem_ipc');
  if (!a.classKey) out.push('sem_classe');
  else if (!(ABM_STRATEGIC_CLASSES as readonly string[]).includes(a.classKey)) out.push('classe_invalida');
  return out;
}

export type PyramidAccount = { contactId: string; name: string; score: number | null; tier: AbmPyramidTier | null; classKey: string | null };
/** Pirâmide: só as contas com Tier, ordenadas por score dentro do Tier; pendências à parte; contagem por classe. */
export function buildPyramid<T extends PyramidAccount>(accounts: T[], capacity: Partial<Record<'1' | '2' | '3', number>> = {}) {
  const tiers = ABM_PYRAMID_TIERS.map((t) => {
    const items = accounts.filter((a) => a.tier === t).sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.name.localeCompare(b.name, 'pt-BR'));
    const cap = capacity[String(t) as '1' | '2' | '3'];
    const byClass = Object.fromEntries(ABM_STRATEGIC_CLASSES.map((c) => [c, items.filter((a) => a.classKey === c).length])) as Record<AbmStrategicClass, number>;
    return { tier: t, items, count: items.length, capacity: cap ?? null, over: cap != null && items.length > cap, byClass };
  });
  const pending = accounts.filter((a) => a.tier == null || pendingReasons(a).length > 0);
  return { tiers, pending, total: accounts.length };
}
