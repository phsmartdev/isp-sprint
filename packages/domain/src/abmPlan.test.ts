import { describe, expect, it } from 'vitest';
import { DEFAULT_ABM_TIER_BANDS as B, buildPyramid, pendingReasons, planTransition, quarterBounds, quarterOf, selectionRule, tierFromScore, validateTierBands } from './abmPlan';

describe('ABM — plano trimestral', () => {
  it('faixas da gestão: acima de 90, 80 a 90, abaixo de 80; sem score não há Tier', () => {
    expect([100, 91, 90, 80, 79, 20].map((s) => tierFromScore(s, B))).toEqual([1, 1, 2, 2, 3, 3]);
    expect(tierFromScore(null, B)).toBeNull();
    expect(validateTierBands({ tier1Above: 70, tier2From: 80 })).toMatch(/menor/);
  });
  it('trimestre do calendário', () => {
    expect(quarterBounds(2027, 1)).toEqual({ startsOn: '2027-01-01', endsOn: '2027-03-31' });
    expect(quarterBounds(2028, 1).endsOn).toBe('2028-03-31');
    expect(quarterBounds(2027, 4)).toEqual({ startsOn: '2027-10-01', endsOn: '2027-12-31' });
    expect(quarterOf('2027-05-10')).toEqual({ year: 2027, quarter: 2 });
  });
  it('transições e seleção', () => {
    expect(planTransition('rascunho', 'aprovado', { accounts: 0, objective: 'x' })).toMatch(/conta-alvo/);
    expect(planTransition('rascunho', 'aprovado', { accounts: 2, objective: '' })).toMatch(/objetivo/);
    expect(planTransition('rascunho', 'aprovado', { accounts: 2, objective: 'Crescer' })).toBeNull();
    expect(planTransition('rascunho', 'encerrado', { accounts: 2, objective: 'x' })).toMatch(/Não é possível/);
    expect(planTransition('encerrado', 'em_execucao', { accounts: 2, objective: 'x' })).toMatch(/Não é possível/);
    expect([selectionRule('rascunho'), selectionRule('aprovado'), selectionRule('encerrado')]).toEqual(['livre', 'com_motivo', 'bloqueada']);
  });
  it('pirâmide só com as contas escolhidas, por score, e pendências à parte', () => {
    const a = (name: string, score: number | null, classKey: string | null) => ({ contactId: name, name, score, tier: tierFromScore(score, B), classKey });
    const p = buildPyramid([a('A', 85, 'Potencial'), a('B', 95, 'Reputação'), a('C', 88, 'Expansão'), a('D', null, 'Potencial'), a('E', 60, null)], { '2': 1 });
    expect(p.tiers[0]!.items.map((x) => x.name)).toEqual(['B']);
    expect(p.tiers[1]!.items.map((x) => x.name)).toEqual(['C', 'A']);
    expect(p.tiers[1]).toMatchObject({ capacity: 1, over: true });
    expect(p.pending.map((x) => x.name)).toEqual(['D', 'E']);
    expect(pendingReasons({ score: 50, classKey: 'Outra' })).toEqual(['classe_invalida']);
  });
});
