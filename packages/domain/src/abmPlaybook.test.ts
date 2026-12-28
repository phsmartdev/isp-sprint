import { describe, expect, it } from 'vitest';
import { evaluatePlay, playReturn, simIpc, successRate } from './abmPlaybook';

describe('Playbook ABM: simulações', () => {
  it('score de 20 a 100, Tier só com a ficha completa', () => {
    expect(simIpc({ tamanho: 0, potencial: 0, segmento: 0, criticidade: 0, tempo: 0, relacionamento: 0, maturidade: 0 })).toMatchObject({ total: 20, tier: 3, complete: true });
    expect(simIpc({ tamanho: 2, potencial: 2, segmento: 2, criticidade: 2, tempo: 2, relacionamento: 2, maturidade: 2 })).toMatchObject({ total: 100, tier: 1 });
    // faixas da gestão: 91+ Tier 1, 80–90 Tier 2, abaixo de 80 Tier 3
    expect(simIpc({ tamanho: 2, potencial: 2, segmento: 2, criticidade: 2, tempo: 2, relacionamento: 1, maturidade: 1 })).toMatchObject({ total: 90, tier: 2 });
    expect(simIpc({ tamanho: 2, potencial: 2, segmento: 2, criticidade: 1, tempo: 1, relacionamento: 1, maturidade: 1 })).toMatchObject({ total: 80, tier: 2 });
    expect(simIpc({ tamanho: 2, potencial: 2, segmento: 1, criticidade: 1, tempo: 1, relacionamento: 1, maturidade: 0 })).toMatchObject({ total: 70, tier: 3 });
    expect(simIpc({ tamanho: 2 })).toMatchObject({ complete: false, tier: null, total: 30 });
  });
  it('avaliação: B2G com meta comprovada é bem-sucedida mesmo sem contratação', () => {
    const r = evaluatePlay({ requiredDone: 10, requiredActive: 10, engagedAccounts: 4, targetAccounts: 5, baseline: 0, target: 2, realized: 2, evidenceValidated: true, windowOpen: false });
    expect(r).toMatchObject({ execution: 100, engagement: 80, result: 'bem_sucedida' });
  });
  it('avaliação: B2B com 1 de 3 é parcial; sem evidência fica em avaliação; sem ações é "não iniciado"', () => {
    expect(evaluatePlay({ requiredDone: 4, requiredActive: 5, engagedAccounts: 3, targetAccounts: 5, baseline: 0, target: 3, realized: 1, evidenceValidated: true, windowOpen: false }).result).toBe('parcial');
    expect(evaluatePlay({ requiredDone: 4, requiredActive: 5, engagedAccounts: 3, targetAccounts: 5, baseline: 0, target: 3, realized: 1, evidenceValidated: false, windowOpen: false }).result).toBe('em_avaliacao');
    expect(evaluatePlay({ requiredDone: 0, requiredActive: 0, engagedAccounts: 0, targetAccounts: 5, baseline: 0, target: 3, realized: null, evidenceValidated: false, windowOpen: true })).toMatchObject({ executionLabel: 'Não iniciado', result: 'em_avaliacao' });
    expect(evaluatePlay({ requiredDone: 5, requiredActive: 5, engagedAccounts: 0, targetAccounts: 5, baseline: 0, target: 3, realized: 0, evidenceValidated: true, windowOpen: false }).result).toBe('sem_sucesso');
  });
  it('taxa de sucesso: 9 + 2 parciais + 1 sem sucesso = 12 avaliadas e 75%; sem base não é zero', () => {
    const r = [...Array(9).fill('bem_sucedida'), 'parcial', 'parcial', 'sem_sucesso', 'em_avaliacao', 'cancelada'] as Parameters<typeof successRate>[0];
    expect(successRate(r)).toEqual({ evaluated: 12, success: 9, pending: 1, cancelled: 1, rate: 75 });
    expect(successRate(['em_avaliacao']).rate).toBeNull();
  });
  it('retorno: exemplo da especificação dá ROI 100%; sem margem "Em apuração"; custo zero "Não aplicável"', () => {
    expect(playReturn({ plannedCents: 10_000_00, currentCents: 10_000_00, realizedCents: 8_000_00, committedCents: 1_000_00, pipelineCents: 120_000_00, revenueCents: 40_000_00, variableCostsCents: 24_000_00 })).toMatchObject({ available: 1_000_00, deviation: -2_000_00, margin: 16_000_00, roi: 100, roiLabel: '100%' });
    expect(playReturn({ plannedCents: 0, currentCents: 5_00, realizedCents: 5_00, committedCents: 0, pipelineCents: 9_00, revenueCents: null, variableCostsCents: null }).roiLabel).toBe('Em apuração');
    expect(playReturn({ plannedCents: 0, currentCents: 0, realizedCents: 0, committedCents: 0, pipelineCents: 0, revenueCents: 10_00, variableCostsCents: 0 }).roiLabel).toBe('Não aplicável');
  });
});
