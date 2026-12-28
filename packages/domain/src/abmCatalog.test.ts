import { describe, expect, it } from 'vitest';
import { DEFAULT_ABM_CHANNELS, DEFAULT_CHANNEL_MATRIX, channelError, profileAlerts, safeUrl, stakeholderCoverage, validateChannelMatrix } from './abmCatalog';

describe('ABM — clusters, ficha e canais', () => {
  it('só aceita links http(s)', () => {
    expect(safeUrl('https://exemplo.gov.br/x')).toBe('https://exemplo.gov.br/x');
    expect(safeUrl('javascript:alert(1)')).toBeNull(); expect(safeUrl('data:text/html,x')).toBeNull(); expect(safeUrl('')).toBeNull();
  });
  it('cobertura: B2G espera 4 funções, B2B 5; papel existente conta, contato sem canal não', () => {
    const p = [{ roles: ['decisor'], reachable: true }, { roles: ['gestor_tecnico', 'usuario'], reachable: true }, { roles: ['responsavel_contratacao'], reachable: false }];
    expect(stakeholderCoverage('B2G', p)).toMatchObject({ covered: 3, expected: 4, pct: 75 });
    expect(stakeholderCoverage('B2B', p)).toMatchObject({ covered: 3, expected: 5, pct: 60 });
  });
  it('alertas da ficha', () => {
    expect(profileAlerts({ score: 80, classKey: 'Potencial', ownerId: 'u', nextAction: 'Reunião', hypothesis: 'x', clusters: 1, coveragePct: 75 })).toEqual([]);
    expect(profileAlerts({ score: null, classKey: null, ownerId: null, nextAction: '', hypothesis: null, clusters: 0, coveragePct: 20 })).toHaveLength(7);
  });
  it('matriz e canais padrão', () => {
    expect(validateChannelMatrix(DEFAULT_CHANNEL_MATRIX)).toBe(true);
    expect(validateChannelMatrix({ ...DEFAULT_CHANNEL_MATRIX, pagos: ['Alta', 'X', 'Alta'] })).toBe(false);
    expect(DEFAULT_ABM_CHANNELS).toHaveLength(21);
    expect(channelError({ status: 'ativo', ownerId: null })).toMatch(/responsável/); expect(channelError({ status: 'em_avaliacao', ownerId: null })).toBeNull();
  });
});
