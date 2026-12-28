import { describe, expect, it } from 'vitest';
import { allocationError, attributionError, playInvestment, shareError, type InvestmentInput } from './abmInvestment';

const base = (x: Partial<InvestmentInput> = {}): InvestmentInput => ({ estimates: [], approvedAllocations: [], links: [], attributions: [], engaged: 0, evolved: 0, zeroCostValidated: false, ...x });
describe('investimento e retorno da play', () => {
  it('exemplo da especificação: ROI de 100% e pipeline não é retorno', () => {
    const r = playInvestment(base({
      estimates: [1_000_000], approvedAllocations: [1_000_000],
      links: [{ type: 'despesa', shareCents: 800_000, active: true }, { type: 'reserva', shareCents: 100_000, active: true }, { type: 'despesa', shareCents: 50_000, active: false }],
      attributions: [
        { opportunityId: 'o1', kind: 'influenciada', sharePct: 100, pipelineCents: 12_000_000, revenueCents: null, variableCostCents: null, validated: true },
        { opportunityId: 'o2', kind: 'originada', sharePct: 100, pipelineCents: 0, revenueCents: 4_000_000, variableCostCents: 2_400_000, validated: true },
      ], engaged: 4, evolved: 2,
    }));
    expect(r).toMatchObject({ planned: 1_000_000, current: 1_000_000, realized: 800_000, committed: 100_000, available: 100_000, deviation: -200_000, economy: true });
    expect(r).toMatchObject({ pipelineInfluenced: 12_000_000, revenue: 4_000_000, margin: 1_600_000, roi: { state: 'calculado', pct: 100 } });
    expect(r.efficiency).toMatchObject({ perEngaged: 200_000, perEvolved: 400_000, perOpportunity: 400_000 });
  });
  it('sem margem validada: em apuração; custo zero: não aplicável', () => {
    expect(playInvestment(base({ links: [{ type: 'despesa', shareCents: 500, active: true }] })).roi.state).toBe('em_apuracao');
    expect(playInvestment(base({ zeroCostValidated: true })).roi.state).toBe('nao_aplicavel');
    expect(playInvestment(base({ approvedAllocations: [1000] })).roi.state).toBe('em_apuracao');
    expect(playInvestment(base()).efficiency.perEngaged).toBeNull();
  });
  it('mesma oportunidade não soma duas vezes no pipeline; atribuição não validada não conta', () => {
    const a = { opportunityId: 'o1', kind: 'influenciada' as const, sharePct: 50, pipelineCents: 1000, revenueCents: null, variableCostCents: null, validated: true };
    expect(playInvestment(base({ attributions: [a, a, { ...a, opportunityId: 'o2', validated: false }] })).pipelineInfluenced).toBe(500);
  });
  it('limites: alocação até o vigente, parcelas até o fato, atribuição até 100%', () => {
    expect(allocationError({ lineApprovedCents: 1000, otherApprovedCents: 600, capCents: 400 })).toBeNull();
    expect(allocationError({ lineApprovedCents: 1000, otherApprovedCents: 600, capCents: 500 })).toMatch(/passaria/);
    expect(allocationError({ lineApprovedCents: 0, otherApprovedCents: 0, capCents: 0 })).toMatch(/aprovado/);
    expect(shareError({ factCents: 1000, otherSharesCents: 700, shareCents: 300 })).toBeNull();
    expect(shareError({ factCents: 1000, otherSharesCents: 700, shareCents: 301 })).toMatch(/passaria/);
    expect(attributionError({ kind: 'influenciada', sharePct: 60, otherPct: 50, preexisting: false, evidence: 'x' })).toMatch(/100%/);
    expect(attributionError({ kind: 'originada', sharePct: 50, otherPct: 0, preexisting: true, evidence: 'x' })).toMatch(/já existia/);
    expect(attributionError({ kind: 'influenciada', sharePct: 50, otherPct: 0, preexisting: true, evidence: '' })).toMatch(/evidência/);
  });
});
