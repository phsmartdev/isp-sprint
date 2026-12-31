/**
 * RevOps Gestão no celular (ADR-148): a mesma SPA, sessão e permissões, numa visão de gestão em cinco abas.
 * Acesso só para os perfis Gestão (gerencia), Direção (diretoria) e Administrador (administrador), e somente se a
 * funcionalidade `gestao_time.mobile` não estiver fechada para a empresa ou para a pessoa. Lista fechada: perfil
 * desconhecido não entra (fail-closed). Isto se soma ao RBAC de cada dado; não concede nada novo.
 */
export const MOBILE_PROFILES = ['gerencia', 'diretoria', 'administrador'] as const;
export type MobileProfile = (typeof MOBILE_PROFILES)[number];
export const MOBILE_FEATURE = 'gestao_time.mobile';
export const MOBILE_PATH = '/gestao-mobile/';

export function mobileEligible(a: { profiles: readonly string[]; disabledFeatures?: readonly string[] | null } | null | undefined): boolean {
  if (!a || !Array.isArray(a.profiles)) return false;
  if ((a.disabledFeatures ?? []).includes(MOBILE_FEATURE)) return false;
  return a.profiles.some((p) => (MOBILE_PROFILES as readonly string[]).includes(p));
}

/** Estado de cada bloco da tela: nunca transformar ausência em zero. */
export type BlockState = 'available' | 'unavailable' | 'stale' | 'restricted';

/**
 * Nível de serviço por coorte (PROPOSTA, ainda não oficial; depende de validação da Gestão — ADR-148).
 * Coorte = chamados abertos no período. Resolvido no prazo = sucesso; resolvido fora ou aberto vencido = falha;
 * aberto ainda no prazo = pendente (não conta); sem prazo = sinalizado à parte, nunca imputado.
 */
export type CohortTicket = { solvedAt: Date | null; due: Date | null };
export function cohortServiceLevel(ts: CohortTicket[], now: Date) {
  let ok = 0, fail = 0, pending = 0, noDue = 0;
  for (const t of ts) {
    if (!t.due) { noDue++; continue; }
    if (t.solvedAt) { if (t.solvedAt <= t.due) ok++; else fail++; }
    else if (now > t.due) fail++;
    else pending++;
  }
  const den = ok + fail;
  return { numerator: ok, denominator: den, pending, noDue, pct: den ? Math.round((ok / den) * 1000) / 10 : null };
}
