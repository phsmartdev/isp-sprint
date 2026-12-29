import { describe, expect, it } from 'vitest';
import { checklistStatus, checklistTotals } from './cardWork';
import { safeUrl } from './abmCatalog';

describe('checklist do cartão', () => {
  it('soma previsto e realizado e conta atrasados', () => {
    const t = checklistTotals([
      { id: 'a', text: 'Orçar', done: true, plannedCents: 10000, actualCents: 12000, dueOn: '2026-12-01' },
      { id: 'b', text: 'Aplicar', done: false, status: 'em_andamento', plannedCents: 5000, dueOn: '2026-12-10' },
      { id: 'c', text: 'Fotografar', done: false },
    ], '2026-12-20');
    expect(t).toEqual({ total: 3, done: 1, doing: 1, overdue: 1, plannedCents: 15000, actualCents: 12000 });
    expect(checklistTotals([{ id: 'x', text: 'y', done: false }], '2026-12-20').plannedCents).toBeNull();
  });
  it('situação de itens antigos e endereços aceitos', () => {
    expect(checklistStatus({ id: 'a', text: 'a', done: true })).toBe('feito');
    expect(checklistStatus({ id: 'a', text: 'a', done: false })).toBe('a_fazer');
    expect(safeUrl('https://drive.google.com/x')).toBe('https://drive.google.com/x');
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('não é link')).toBeNull();
  });
});

import { DEFAULT_MKT_SPRINT_PACT, DEFAULT_SPRINT_PACT, unknownPactVariables } from './sprintPact';
describe('modelo do pacto da Sprint', () => {
  it('o padrão só usa variáveis válidas; erro de digitação e variável de pessoa fora do lugar são apontados', () => {
    expect(unknownPactVariables(DEFAULT_SPRINT_PACT)).toEqual([]);
    expect(unknownPactVariables({ ...DEFAULT_SPRINT_PACT, abertura: 'Oi {{objtivo}} e {{pessoa}}' }).sort()).toEqual(['objtivo', 'pessoa']);
    // Marketing: sem horas; com investimento
    expect(unknownPactVariables(DEFAULT_MKT_SPRINT_PACT, 'marketing')).toEqual([]);
    expect(unknownPactVariables({ ...DEFAULT_MKT_SPRINT_PACT, abertura: '{{horas}}' }, 'marketing')).toEqual(['horas']);
    expect(unknownPactVariables({ ...DEFAULT_SPRINT_PACT, abertura: '{{investimento}}' })).toEqual(['investimento']);
  });
});
