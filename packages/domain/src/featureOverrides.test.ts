import { describe, expect, it } from 'vitest';
import { MODULES, applyFeatureOverrides, featureOn, type AccessLevel, type Module } from './index';

const none = Object.fromEntries(MODULES.map((m) => [m, 'nenhum'])) as Record<Module, AccessLevel>;
const on = (k: string, a: Record<Module, AccessLevel>, closed: string[]) => featureOn(k as never, new Proxy({}, { get: () => true }) as never, closed, a);

describe('ajuste por pessoa, item por item', () => {
  it('liberar o Quadro do Marketing eleva Campanhas só para ele: Tráfego, Estúdio e Inteligência Digital continuam fechados', () => {
    const r = applyFeatureOverrides(none, [], [{ feature: 'marketing.quadro', effect: 'liberar', level: 'equipe' }], '2026-12-30');
    expect(r.access.campanhas).toBe('equipe');
    expect(on('marketing.quadro', r.access, r.personalClosed)).toBe(true);
    for (const k of ['marketing.trafego', 'marketing.studio', 'marketing.digital', 'marketing.campanhas']) expect(on(k, r.access, r.personalClosed)).toBe(false);
  });
  it('liberar dois itens abre os dois; os outros seguem fechados', () => {
    const r = applyFeatureOverrides(none, [], [{ feature: 'marketing.quadro', effect: 'liberar', level: 'proprio' }, { feature: 'marketing.studio', effect: 'liberar', level: 'proprio' }], '2026-12-30');
    expect(on('marketing.studio', r.access, r.personalClosed)).toBe(true);
    expect(on('marketing.trafego', r.access, r.personalClosed)).toBe(false);
  });
  it('com nível no perfil, liberar não fecha nada; fechar tira o item só da pessoa', () => {
    const prof = { ...none, campanhas: 'total' as AccessLevel };
    const r = applyFeatureOverrides(prof, [], [{ feature: 'marketing.trafego', effect: 'fechar', level: null }], '2026-12-30');
    expect(on('marketing.trafego', r.access, r.personalClosed)).toBe(false);
    expect(on('marketing.studio', r.access, r.personalClosed)).toBe(true);
  });
  it('item desligado na empresa não abre pela pessoa; ajuste vencido não vale', () => {
    const r = applyFeatureOverrides(none, ['marketing.seo'], [{ feature: 'marketing.seo', effect: 'liberar', level: 'total' }], '2026-12-30');
    expect(r.personalOpened).toEqual([]);
    const v = applyFeatureOverrides(none, [], [{ feature: 'marketing.quadro', effect: 'liberar', level: 'total', validUntil: '2026-12-01' }], '2026-12-30');
    expect(v.access.campanhas).toBe('nenhum');
  });
});
