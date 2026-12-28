import { describe, expect, it } from 'vitest';
import { approvalErrors, blankMeasurement, executionProgress, measurementErrors, qplayTransition, simulatePlay, type MeasurementPlan, type QPlayState } from './abmQuarterPlay';

const m = (x: Partial<MeasurementPlan> = {}): MeasurementPlan => ({ ...blankMeasurement(), objective: 'Gerar demandas', kpi: 'Demandas qualificadas', source: 'CRM', rule: 'Contas com demanda validada', baseline: 0, baselineOn: '2027-01-02', target: 2, windowEnd: '2027-03-31', evidenceRequired: 'Registro no CRM', ...x });
const q = (x: Partial<QPlayState> = {}): QPlayState => ({ status: 'rascunho', accounts: 5, ownerId: 'u', validatorId: 'v', startOn: '2027-01-05', deadlineOn: '2027-03-31', steps: 4, measurement: m(), ...x });

describe('play do trimestre', () => {
  it('plano de medição: meta compatível com a unidade e o comparador', () => {
    expect(measurementErrors(m())).toEqual([]);
    expect(measurementErrors(m({ target: 0 }))).toContain('A meta precisa ser maior que a linha de base.');
    expect(measurementErrors(m({ target: 1.5 }))).toContain('Contas e oportunidades são números inteiros.');
    expect(measurementErrors(m({ unit: 'percentual', target: 120 }))).toContain('Percentual vai de 0 a 100.');
    expect(measurementErrors(m({ unit: 'binario', comparator: 'gte' }))).toContain('Confirmação (sim/não) usa o comparador "evento comprovado".');
    expect(measurementErrors(m({ unit: 'binario', comparator: 'evento', baseline: null, target: null }))).toEqual([]);
    expect(measurementErrors(m({ comparator: 'lte', baseline: 10, target: 4 }))).toEqual([]);
    expect(measurementErrors(m({ windowEnd: '2026-12-01' }))).toContain('O prazo de avaliação é anterior à linha de base.');
    expect(measurementErrors(m({ evidenceRequired: '' }))).toContain('Informe a evidência exigida.');
  });
  it('aprovação exige contas, dono, validador, prazo, ações e medição', () => {
    expect(approvalErrors(q())).toEqual([]);
    expect(approvalErrors(q({ accounts: 0, ownerId: null, steps: 0 }))).toEqual(expect.arrayContaining(['Escolha ao menos uma conta-alvo do trimestre.', 'Defina o dono do resultado.', 'A play precisa de ao menos uma ação.']));
  });
  it('transições do ciclo de vida', () => {
    const t = { today: '2027-01-02' };
    expect(qplayTransition(q(), 'revisao', t)).toBeNull();
    expect(qplayTransition(q({ ownerId: null }), 'revisao', t)).toBe('Defina o dono do resultado.');
    expect(qplayTransition(q(), 'em_execucao', t)).toMatch(/Não é possível/);
    expect(qplayTransition(q({ status: 'aprovado' }), 'agendado', t)).toBeNull();
    expect(qplayTransition(q({ status: 'aprovado', startOn: '2027-01-02' }), 'agendado', t)).toMatch(/futura/);
    expect(qplayTransition(q({ status: 'em_execucao' }), 'pausado', t)).toBe('Informe o motivo.');
    expect(qplayTransition(q({ status: 'em_execucao' }), 'cancelado', { ...t, reason: 'Sem orçamento' })).toBeNull();
    expect(qplayTransition(q({ status: 'concluido' }), 'em_execucao', t)).toMatch(/Não é possível/);
  });
  it('simulação e andamento', () => {
    const s = simulatePlay([{ title: 'A', dayOffset: 0 }, { title: 'B', dayOffset: 10 }], 5, '2027-01-05');
    expect(s).toMatchObject({ tasks: 10, perAccount: 2, firstDue: '2027-01-05', lastDue: '2027-01-15' });
    expect(executionProgress([])).toMatchObject({ pct: null, label: 'Não iniciado' });
    expect(executionProgress([{ status: 'concluida' }, { status: 'pendente' }, { status: 'cancelada' }])).toMatchObject({ done: 1, base: 2, pct: 50 });
  });
});
