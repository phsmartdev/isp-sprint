import { describe, expect, it } from 'vitest';
import { entityTicketSummary, solveTimeText } from './glpiEntity';

describe('chamados por entidade', () => {
  it('abertos, atrasados, abertos e resolvidos no período, tempo médio', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    const r = entityTicketSummary([
      { status: 2, openedAt: '2026-12-01T10:00:00Z', dueSolveAt: '2026-12-10T10:00:00Z', solvedAt: null, closedAt: null },
      { status: 1, openedAt: '2026-12-18T10:00:00Z', dueSolveAt: '2026-12-25T10:00:00Z', solvedAt: null, closedAt: null },
      { status: 5, openedAt: '2026-12-02T10:00:00Z', dueSolveAt: null, solvedAt: '2026-12-03T10:00:00Z', closedAt: null },
      { status: 6, openedAt: '2026-11-20T10:00:00Z', dueSolveAt: null, solvedAt: null, closedAt: '2026-12-05T10:00:00Z' },
      { status: 6, openedAt: '2026-10-01T10:00:00Z', dueSolveAt: null, solvedAt: '2026-10-02T10:00:00Z', closedAt: '2026-10-03T10:00:00Z' },
    ], '2026-12-01', '2026-12-31', now);
    expect(r).toEqual({ open: 2, overdue: 1, openedInPeriod: 3, solvedInPeriod: 2, avgSolveHours: 192 });
  });
  it('sem resolvidos, tempo indisponível (não zero)', () => {
    expect(entityTicketSummary([], '2026-12-01', '2026-12-31').avgSolveHours).toBeNull();
    expect(solveTimeText(null)).toBe('Indisponível'); expect(solveTimeText(6.2)).toBe('6 h'); expect(solveTimeText(60)).toBe('2,5 dias');
  });
});
