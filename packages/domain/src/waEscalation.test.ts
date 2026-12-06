import { describe, expect, it } from 'vitest';
import { WA_OPENING_MAX_HOURS, defaultWaTemplate, normalizeWaTemplate, renderWa, unknownWaVars, waOpeningDue, waSampleVars } from './waEscalation';

describe('aviso de abertura nos modelos de WhatsApp', () => {
  it('vem desligado, com mensagem padrão válida; modelo antigo (sem abertura) ganha o padrão', () => {
    for (const e of ['glpi_chamado', 'contrato_alerta', 'contrato_atividade', 'aprovacao'] as const) {
      const d = defaultWaTemplate(e);
      expect(d.opening.enabled).toBe(false);
      expect(unknownWaVars(e, d.opening.message)).toEqual([]);
    }
    const old = normalizeWaTemplate('glpi_chamado', { enabled: true, levels: {} });
    expect(old.opening).toEqual(defaultWaTemplate('glpi_chamado').opening);
    expect(normalizeWaTemplate('glpi_chamado', { opening: { enabled: true, message: 'Oi {{chamado.numero}}' } }).opening).toEqual({ enabled: true, message: 'Oi {{chamado.numero}}' });
    expect(defaultWaTemplate('glpi_chamado').opening.message).toContain('{{chamado.detalhes}}');
  });
  it('só para pendências recentes, e a prévia mostra o nível "Abertura"', () => {
    const now = new Date('2026-12-06T12:00:00Z');
    expect(waOpeningDue(new Date(now.getTime() - 60_000), now)).toBe(true);
    expect(waOpeningDue(new Date(now.getTime() - (WA_OPENING_MAX_HOURS + 1) * 3_600_000), now)).toBe(false);
    expect(waOpeningDue(new Date(now.getTime() + 60_000), now)).toBe(false);
    expect(renderWa('{{nivel}}', waSampleVars('glpi_chamado', 'abertura'))).toBe('Abertura');
  });
});
