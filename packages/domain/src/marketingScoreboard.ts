/**
 * Placar de vantagem da marca própria contra os concorrentes numa rede (Inteligência Digital › Concorrentes).
 * Contagens comparam em % ((nós − eles) ÷ eles); taxas comparam em pontos percentuais. Valor ausente nunca vira zero:
 * o indicador fica fora do placar quando faltam dados da nossa marca ou de todos os concorrentes.
 */
export type ScoreProfile = {
  profileId: string;
  scope: 'proprio' | 'concorrente';
  followers: number | null;
  growthPct: number | null;
  postsPerWeek: number | null;
  likesPerPost: number | null;
  commentsPerPost: number | null;
  interactionsPerPost: number | null;
  engagementPct: number | null;
};
export type ScoreMetric = Exclude<keyof ScoreProfile, 'profileId' | 'scope'>;
export const SCORE_METRICS: { key: ScoreMetric; label: string; kind: 'count' | 'rate' }[] = [
  { key: 'followers', label: 'Seguidores', kind: 'count' },
  { key: 'growthPct', label: 'Crescimento no período', kind: 'rate' },
  { key: 'interactionsPerPost', label: 'Interações por post', kind: 'count' },
  { key: 'engagementPct', label: 'Engajamento', kind: 'rate' },
  { key: 'postsPerWeek', label: 'Posts por semana', kind: 'count' },
  { key: 'likesPerPost', label: 'Curtidas por post', kind: 'count' },
  { key: 'commentsPerPost', label: 'Comentários por post', kind: 'count' },
];
/** Amostra mínima de posts para as médias por post entrarem no placar sem aviso. */
export const MIN_POSTS_SAMPLE = 5;

/** Vantagem da nossa marca sobre um valor de referência: % para contagens, p.p. para taxas; null sem base. */
export function advantage(ours: number | null, theirs: number | null, kind: 'count' | 'rate'): number | null {
  if (ours === null || theirs === null) return null;
  if (kind === 'rate') return ours - theirs;
  if (theirs === 0) return ours === 0 ? 0 : null;
  return ((ours - theirs) / theirs) * 100;
}

export type ScoreLine = {
  key: ScoreMetric; label: string; kind: 'count' | 'rate';
  ours: number | null; average: number | null; leader: { profileId: string; value: number } | null;
  vsAverage: number | null; vsLeader: number | null; rank: number | null; of: number;
};

/** Uma linha do placar por indicador, com a média e o líder dos concorrentes e a nossa posição entre todos. */
export function scoreboard(profiles: ScoreProfile[], ownProfileId?: string): ScoreLine[] {
  const own = profiles.find((p) => p.scope === 'proprio' && (!ownProfileId || p.profileId === ownProfileId));
  const rivals = profiles.filter((p) => p.scope === 'concorrente');
  return SCORE_METRICS.map(({ key, label, kind }) => {
    const ours = own?.[key] ?? null;
    const values = rivals.map((r) => ({ profileId: r.profileId, value: r[key] })).filter((v): v is { profileId: string; value: number } => v.value !== null);
    const average = values.length ? values.reduce((s, v) => s + v.value, 0) / values.length : null;
    const leader = values.length ? values.reduce((a, b) => (b.value > a.value ? b : a)) : null;
    const ranked = ours === null ? [] : [ours, ...values.map((v) => v.value)].sort((a, b) => b - a);
    return {
      key, label, kind, ours, average, leader,
      vsAverage: advantage(ours, average, kind),
      vsLeader: leader && own && leader.profileId !== own.profileId ? advantage(ours, leader.value, kind) : null,
      rank: ours === null ? null : ranked.indexOf(ours) + 1,
      of: ranked.length,
    };
  });
}

export type CollectHealth = { level: 'ok' | 'parcial' | 'pequena' | 'sem_dados' | 'erro' | 'nunca'; text: string };
/** Diagnóstico legível da coleta de um perfil no período. */
export function collectHealth(input: { posts: number; postsCollected: boolean; lastCollectAt: string | null; lastStatus: string | null; lastMessage: string | null; channel: string; missing?: number }): CollectHealth {
  if (input.lastStatus === 'erro') return { level: 'erro', text: input.lastMessage || 'A última coleta falhou.' };
  if (!input.lastCollectAt && !input.postsCollected) return { level: 'nunca', text: 'Ainda não coletado. Use "Atualizar dados".' };
  if (input.missing) return { level: 'parcial', text: 'Parte dos indicadores não veio:' };
  if (input.channel !== 'instagram') return { level: 'ok', text: 'Indicadores públicos coletados; posts só no Instagram.' };
  if (!input.posts) return { level: 'sem_dados', text: 'Nenhum post publicado no período (ou o perfil não liberou a consulta).' };
  if (input.posts < MIN_POSTS_SAMPLE) return { level: 'pequena', text: `Só ${input.posts} post${input.posts > 1 ? 's' : ''} no período: médias por post pouco confiáveis.` };
  return { level: 'ok', text: `${input.posts} posts no período.` };
}
