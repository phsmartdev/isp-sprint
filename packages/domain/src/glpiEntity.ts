/**
 * Chamados do GLPI por entidade vinculada à conta ou ao contrato: resumo para a conta, o contrato e o Sucesso do Cliente.
 * Situação 5 (solucionado) e 6 (fechado) contam como resolvidos; sem prazo de solução não há atraso.
 */
export type EntityTicket = { status: number | null; openedAt: string; dueSolveAt: string | null; solvedAt: string | null; closedAt: string | null };
const done = (t: EntityTicket) => !!t.status && t.status >= 5;
/** Resumo do período [from, to] (datas ISO): abertos agora, atrasados, abertos e resolvidos no período, tempo médio de solução (horas). */
export function entityTicketSummary(tickets: EntityTicket[], from: string, to: string, now = new Date()) {
  const inP = (d: string | null) => !!d && d.slice(0, 10) >= from && d.slice(0, 10) <= to;
  const open = tickets.filter((t) => !done(t));
  const overdue = open.filter((t) => t.dueSolveAt && Date.parse(t.dueSolveAt) < now.getTime());
  const solved = tickets.filter((t) => done(t) && inP(t.solvedAt ?? t.closedAt));
  const hours = solved.map((t) => (Date.parse((t.solvedAt ?? t.closedAt)!) - Date.parse(t.openedAt)) / 3_600_000).filter((h) => Number.isFinite(h) && h >= 0);
  return {
    open: open.length, overdue: overdue.length, openedInPeriod: tickets.filter((t) => inP(t.openedAt)).length, solvedInPeriod: solved.length,
    avgSolveHours: hours.length ? Math.round((hours.reduce((a, b) => a + b, 0) / hours.length) * 10) / 10 : null,
  };
}
/** Texto curto do tempo de solução: "6 h", "2,5 dias"; sem base, indisponível. */
export const solveTimeText = (h: number | null) => {
  if (h == null) return 'Indisponível';
  if (h < 24) return `${Math.round(h)} h`;
  const d = Math.round((h / 24) * 10) / 10;
  return `${d.toLocaleString('pt-BR')} ${d === 1 ? 'dia' : 'dias'}`;
};
