import { describe, expect, it } from 'vitest';
import { consolidateResults as consolidate, evaluateResult, quarterResults, type AccountResult } from './abmEvaluation';

const r = (contactId: string, x: Partial<AccountResult> = {}): AccountResult => ({ contactId, value: 1, event: null, engaged: true, status: 'validado', hasEvidence: true, ...x });
const e = { unit: 'contas' as const, comparator: 'gte' as const, baseline: 0, target: 2, windowEnd: '2027-03-31', today: '2027-04-05', cancelled: false };

describe('avaliação da play do trimestre', () => {
  it('consolida só o validado com evidência, uma vez por conta', () => {
    const c = consolidate([r('a'), r('b'), r('c', { status: 'informado' }), r('d', { hasEvidence: false }), r('e', { value: 0, engaged: true })], 'contas');
    expect(c).toMatchObject({ realized: 2, engaged: 3, validated: 3, informed: 1 });
    expect(c.evolvedAccounts.sort()).toEqual(['a', 'b']);
    expect(consolidate([r('a', { status: 'informado' })], 'contas').realized).toBeNull();
    expect(consolidate([r('a', { event: true, value: null })], 'binario').realized).toBe(1);
  });
  it('exemplo B2G: 2 demandas comprovadas = bem-sucedida, mesmo sem contratação', () => {
    expect(evaluateResult({ ...e, realized: 2 }).result).toBe('bem_sucedida');
  });
  it('exemplo B2B: 1 de 3 acima da base = parcial; sem evidência = em avaliação', () => {
    expect(evaluateResult({ ...e, target: 3, realized: 1 }).result).toBe('parcial');
    expect(evaluateResult({ ...e, target: 3, realized: null }).result).toBe('em_avaliacao');
    expect(evaluateResult({ ...e, realized: 0 }).result).toBe('sem_sucesso');
  });
  it('janela aberta: em avaliação, ou sucesso antecipado se a meta já foi comprovada', () => {
    expect(evaluateResult({ ...e, today: '2027-02-10', realized: 1 }).result).toBe('em_avaliacao');
    expect(evaluateResult({ ...e, today: '2027-02-10', realized: 2 })).toMatchObject({ result: 'bem_sucedida', early: true });
    expect(evaluateResult({ ...e, cancelled: true, realized: 5 }).result).toBe('cancelada');
    expect(evaluateResult({ ...e, comparator: 'lte', baseline: 10, target: 4, realized: 7 }).result).toBe('parcial');
    expect(evaluateResult({ ...e, target: 3, realized: 1, partialMin: 2 }).result).toBe('sem_sucesso');
  });
  it('taxa do trimestre: 9 sucessos, 2 parciais, 1 sem sucesso = 75%', () => {
    const plays = [...Array(9).fill({ result: 'bem_sucedida' }), ...Array(2).fill({ result: 'parcial' }), { result: 'sem_sucesso' }, { result: 'em_avaliacao' }, { result: 'cancelada' }];
    expect(quarterResults(plays, ['a', 'b', 'a'], 4)).toMatchObject({ evaluated: 12, successRate: 75, inEvaluation: 1, cancelled: 1, evolvedAccounts: 2, evolutionRate: 50 });
    expect(quarterResults([], [], 0)).toMatchObject({ successRate: null, evolutionRate: null });
  });
});
