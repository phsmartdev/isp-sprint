import { describe, expect, it } from 'vitest';
import { componentRef, componentsForStage, journeyCredits, scoreJourneyErrors, slugKey, type ScoreJourney } from './scoreJourneys';

// pesos de teste; na empresa vêm da regra aprovada
const LIC: ScoreJourney = {
  key: 'licitacao', name: 'Licitação', pipelineId: 'p-lic', wonPoints: 40,
  components: [
    { key: 'edital', name: 'Análise do edital', stageKey: 'qualificacao', points: 8, dueDays: 2 },
    { key: 'documentos', name: 'Documentação de habilitação', stageKey: 'proposta', points: 10, dueDays: 3 },
    { key: 'sessao', name: 'Acompanhar a sessão', stageKey: 'disputa', points: 12, dueDays: 0 },
  ],
};

describe('jornadas de pontuação', () => {
  it('validação e chaves', () => {
    expect(scoreJourneyErrors([LIC])).toEqual([]);
    expect(scoreJourneyErrors([LIC, { ...LIC, key: 'outra' }]).join(' ')).toMatch(/já tem outra jornada/);
    expect(scoreJourneyErrors([{ ...LIC, components: [] }]).join(' ')).toMatch(/pelo menos uma tarefa/);
    expect(scoreJourneyErrors([{ ...LIC, components: [LIC.components[0]!, LIC.components[0]!] }]).join(' ')).toMatch(/repetida/);
    expect(slugKey('Análise do Edital!')).toBe('analise_do_edital');
  });
  it('tarefas por etapa', () => {
    expect(componentsForStage(LIC, 'proposta', false).map((c) => c.key)).toEqual(['documentos']);
    expect(componentsForStage(LIC, 'qualificacao', true).map((c) => c.key)).toEqual(['edital']);
  });
  it('tarefa concluída pontua quem concluiu; ganho dividido pelo que cada um fez', () => {
    const tasks = [
      { opportunityId: 'o1', ref: componentRef('licitacao', 'edital'), userId: 'assistente', inPeriod: true },
      { opportunityId: 'o1', ref: componentRef('licitacao', 'documentos'), userId: 'analista', inPeriod: true },
      { opportunityId: 'o1', ref: componentRef('licitacao', 'sessao'), userId: 'analista', inPeriod: false }, // concluída em outro mês: só conta no ganho
      { opportunityId: 'o1', ref: componentRef('licitacao', 'removida'), userId: 'analista', inPeriod: true }, // componente fora da regra: não pontua
    ];
    const c = journeyCredits([LIC], tasks, [{ opportunityId: 'o1', pipelineId: 'p-lic', ownerId: 'diretor' }]);
    const sum = (u: string, src: string) => c.filter((x) => x.userId === u && x.source === src).reduce((t, x) => t + x.points, 0);
    expect(sum('assistente', 'tarefa')).toBe(8);
    expect(sum('analista', 'tarefa')).toBe(10);
    // ganho 40: assistente 8/30, analista 22/30
    expect(sum('assistente', 'ganho')).toBeCloseTo(10.7, 5);
    expect(sum('analista', 'ganho')).toBeCloseTo(29.3, 5);
  });
  it('ganho sem tarefa da jornada concluída não gera pontos individuais; funil sem jornada não pontua', () => {
    const c = journeyCredits([LIC], [], [{ opportunityId: 'o2', pipelineId: 'p-lic', ownerId: 'dono' }, { opportunityId: 'o3', pipelineId: 'outro', ownerId: 'dono' }]);
    expect(c).toEqual([]);
  });
  it('bônus de pontualidade e aderência; tarefa acima da alçada vira crédito extra', () => {
    const J: ScoreJourney = { ...LIC, components: [{ ...LIC.components[0]!, level: 'n2' }, { ...LIC.components[1]!, level: 'n1' }] };
    const ctx = { onTimeBp: 2_000, adherenceBp: 3_000, extraPerLevelBp: 2_500, rankOfUser: (u: string) => (u === 'assistente' ? 1 : 2), rankOfLevel: (k: string) => ({ n1: 1, n2: 2 } as Record<string, number>)[k] ?? null };
    const c = journeyCredits([J], [
      { opportunityId: 'o', ref: componentRef('licitacao', 'edital'), userId: 'assistente', inPeriod: true, onTime: true }, // 8 × 1,2 = 9,6; alçada N2, assistente N1 → +25% = 12 extra
      { opportunityId: 'o', ref: componentRef('licitacao', 'documentos'), userId: 'analista', inPeriod: true, onTime: true, approved: true }, // 10 × 1,5 = 15, regular
    ], [], ctx);
    expect(c.map((x) => [x.userId, x.points, x.extra])).toEqual([['assistente', 12, true], ['analista', 15, false]]);
    expect(c[1]!.bonus).toEqual({ onTime: true, adherence: true, levelsAbove: 0 });
  });
});

import { journeyCredits as jc2, wonPointsFor } from './scoreJourneys';
describe('ganho por tipo de venda e divisão vendedor × participantes (ADR-150)', () => {
  const j = { key: 'corp', name: 'Corporativo', pipelineId: 'p', wonPoints: 30, wonBySaleKind: { consumo_contrato: 6 }, winOwnerShareBp: 7000,
    components: [{ key: 'diag', name: 'Diagnóstico', stageKey: null, points: 5, dueDays: 2 }] };
  const task = (userId: string) => ({ opportunityId: 'o1', ref: 'corp:diag', userId, inPeriod: true });
  it('30 pts, 70% do vendedor: 21 para ele e 9 divididos por igual entre os participantes', () => {
    const c = jc2([j], [task('vend'), task('adm1'), task('adm2')], [{ opportunityId: 'o1', pipelineId: 'p', ownerId: 'vend', saleKind: 'venda_consultiva' }]).filter((x) => x.source === 'ganho');
    expect(c.map((x) => [x.userId, x.points]).sort()).toEqual([['adm1', 4.5], ['adm2', 4.5], ['vend', 21]]);
  });
  it('consumo de contrato vale menos (manutenção), com a mesma divisão', () => {
    expect(wonPointsFor(j, 'consumo_contrato')).toBe(6);
    const c = jc2([j], [task('vend'), task('adm1')], [{ opportunityId: 'o1', pipelineId: 'p', ownerId: 'vend', saleKind: 'consumo_contrato' }]).filter((x) => x.source === 'ganho');
    expect(c.map((x) => [x.userId, x.points]).sort()).toEqual([['adm1', 1.8], ['vend', 4.2]]);
  });
  it('sem participantes, o vendedor leva tudo; tipo com 0 não pontua', () => {
    const c = jc2([j], [], [{ opportunityId: 'o1', pipelineId: 'p', ownerId: 'vend', saleKind: 'licitacao' }]).filter((x) => x.source === 'ganho');
    expect(c).toEqual([expect.objectContaining({ userId: 'vend', points: 30 })]);
    expect(jc2([{ ...j, wonBySaleKind: { cortesia: 0 } }], [task('vend')], [{ opportunityId: 'o1', pipelineId: 'p', ownerId: 'vend', saleKind: 'cortesia' }]).filter((x) => x.source === 'ganho')).toEqual([]);
  });
});
