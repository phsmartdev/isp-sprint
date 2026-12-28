/**
 * Painel ABM (Playbook ABM, fase 7): fórmulas puras das três camadas. Sem dado é "indisponível" (null), nunca zero;
 * cada indicador leva o denominador para a tela mostrar de onde veio.
 */
export const ABM_DEAL_KINDS = ['aquisicao', 'expansao'] as const;
export type AbmDealKind = (typeof ABM_DEAL_KINDS)[number];
export const ABM_DEAL_KIND_LABELS: Record<AbmDealKind, string> = { aquisicao: 'Aquisição (conta sem contrato antes)', expansao: 'Expansão (conta que já tinha contrato)' };

/** Percentual com uma casa; null quando não há base. */
export const pctOf = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
/** Taxa de ganho = ganhos ÷ (ganhos + perdidos) no período. */
export const winRate = (won: number, lost: number) => pctOf(won, won + lost);
/** Negócio ganho é expansão quando a conta já tinha contrato antes do ganho; senão, aquisição. */
export const dealKind = (hadContractBefore: boolean): AbmDealKind => (hadContractBefore ? 'expansao' : 'aquisicao');
export type PanelOpp = { contactId: string; stage: string; valueCents: number | null; createdAt: string; wonAt: string | null; lostAt: string | null; hadContractBefore: boolean };
/** Camada estratégica: pipeline aberto, novos negócios (por tipo), taxa de ganho. Datas ISO (YYYY-MM-DD…). */
export function strategicFigures(opps: PanelOpp[], from: string, to: string) {
  const inP = (d: string | null) => !!d && d.slice(0, 10) >= from && d.slice(0, 10) <= to;
  const open = opps.filter((o) => o.stage !== 'ganha' && o.stage !== 'perdida');
  const won = opps.filter((o) => o.stage === 'ganha' && inP(o.wonAt)), lost = opps.filter((o) => o.stage === 'perdida' && inP(o.lostAt));
  const sum = (xs: PanelOpp[]) => xs.reduce((t, o) => t + (o.valueCents ?? 0), 0);
  const byKind = Object.fromEntries(ABM_DEAL_KINDS.map((k) => { const xs = won.filter((o) => dealKind(o.hadContractBefore) === k); return [k, { count: xs.length, valueCents: sum(xs) }]; })) as Record<AbmDealKind, { count: number; valueCents: number }>;
  return {
    pipeline: { count: open.length, valueCents: sum(open), withoutValue: open.filter((o) => o.valueCents == null).length },
    won: { count: won.length, valueCents: sum(won), byKind }, lost: lost.length, winRate: winRate(won.length, lost.length),
  };
}
