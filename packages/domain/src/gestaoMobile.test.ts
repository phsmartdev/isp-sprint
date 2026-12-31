import { describe, expect, it } from 'vitest';
import { mobileEligible } from './gestaoMobile';

describe('RevOps Gestão no celular: lista fechada de perfis', () => {
  it('só gerencia, diretoria e administrador', () => {
    for (const p of ['gerencia', 'diretoria', 'administrador']) expect(mobileEligible({ profiles: [p] })).toBe(true);
    for (const p of ['supervisor', 'operacao', 'relatorios', 'lideranca', 'analista', 'assistente', 'Gerência', 'GERENCIA', '']) expect(mobileEligible({ profiles: [p] })).toBe(false);
    expect(mobileEligible({ profiles: ['operacao', 'diretoria'] })).toBe(true);
  });
  it('fail-closed: sem sessão, sem perfis ou funcionalidade fechada', () => {
    expect(mobileEligible(null)).toBe(false);
    expect(mobileEligible({ profiles: [] })).toBe(false);
    expect(mobileEligible({ profiles: ['diretoria'], disabledFeatures: ['gestao_time.mobile'] })).toBe(false);
  });
});

import { cohortServiceLevel } from './gestaoMobile';
describe('nível de serviço por coorte (proposta)', () => {
  it('caso do documento: 1 no prazo, 1 fora, 1 aberto vencido, 1 aberto no prazo → 1/3, 1 pendente', () => {
    const now = new Date('2026-12-31T12:00:00Z'), d = (s: string) => new Date(s);
    const r = cohortServiceLevel([
      { solvedAt: d('2026-12-10T00:00:00Z'), due: d('2026-12-11T00:00:00Z') },
      { solvedAt: d('2026-12-12T00:00:00Z'), due: d('2026-12-11T00:00:00Z') },
      { solvedAt: null, due: d('2026-12-20T00:00:00Z') },
      { solvedAt: null, due: d('2027-01-05T00:00:00Z') },
      { solvedAt: null, due: null },
    ], now);
    expect(r).toEqual({ numerator: 1, denominator: 3, pending: 1, noDue: 1, pct: 33.3 });
  });
});
