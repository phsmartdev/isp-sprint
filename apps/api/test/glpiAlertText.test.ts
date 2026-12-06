/** Texto do aviso de chamado do GLPI: o WhatsApp do chamado novo leva os detalhes; os avisos seguintes não. */
import { describe, expect, it } from 'vitest';
import { alertMessage, waDetails, WA_DETAILS_MAX } from '../src/services/glpiSla';

const now = new Date('2026-12-06T12:00:00Z');
const row = {
  glpiId: 4821, title: 'Lentidão no link da unidade Centro', entityName: 'Prefeitura Fictícia', groupNames: ['Comercial'], glpiUserNames: [], takenAt: null,
  requesterName: 'Maria Fictícia', content: 'Desde ontem o link está lento.\n\nUnidade: Centro\nCircuito: 123',
} as never;
const links = { glpi: 'https://glpi.exemplo.test/front/ticket.form.php?id=4821', revops: 'https://revops.exemplo.test/dados-planejados' };
const who = { forName: 'Ana', isAssignee: false };

describe('Aviso do GLPI no WhatsApp', () => {
  it('chamado novo leva quem abriu e a descrição; antes do link', () => {
    const { wa } = alertMessage('chegou', row, who, null, now, 'America/Sao_Paulo', links);
    expect(wa).toContain('*Detalhes*\nAberto por: Maria Fictícia\nDesde ontem o link está lento.\n\nUnidade: Centro\nCircuito: 123');
    expect(wa.indexOf('*Detalhes*')).toBeLessThan(wa.indexOf(links.glpi));
    expect(wa.startsWith('*Novo chamado para o seu grupo*\nChamado #4821 · Lentidão')).toBe(true);
  });
  it('os demais avisos (sem dono, vence, venceu, escalado) não repetem a descrição', () => {
    for (const st of ['sem_dono', 'vence', 'venceu', 'escalado'] as const) {
      const { wa } = alertMessage(st, row, who, new Date('2026-12-06T15:00:00Z'), now, 'America/Sao_Paulo', links);
      expect(wa).not.toContain('Detalhes');
      expect(wa).not.toContain('Desde ontem');
    }
  });
  it('descrição longa é cortada e aponta para o GLPI; sem descrição nem requerente, nada é acrescentado', () => {
    const long = waDetails('x'.repeat(WA_DETAILS_MAX + 500), null);
    expect(long).toContain('… _(continua no GLPI)_');
    expect(long.length).toBeLessThan(WA_DETAILS_MAX + 60);
    expect(waDetails(null, null)).toBe('');
    expect(waDetails('', 'João')).toBe('\n\n*Detalhes*\nAberto por: João');
  });
});
