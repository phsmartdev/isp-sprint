import { describe, expect, it } from 'vitest';
import { splitParts, zoomRange } from './roomFit';

describe('encaixe da TV de sala', () => {
  it('o que cabe fica numa tela só', () => { expect(splitParts(800, 900, [])).toEqual([{ top: 0, height: 800 }]); });
  it('corta entre blocos, nunca no meio', () => {
    const blocks = [{ top: 0, bottom: 400 }, { top: 420, bottom: 780 }, { top: 800, bottom: 1300 }];
    expect(splitParts(1300, 900, blocks)).toEqual([{ top: 0, height: 800 }, { top: 800, height: 500 }]);
  });
  it('quadro maior que a tela é cortado entre as linhas dele, sem perder nem repetir nada', () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({ top: 100 + i * 50, bottom: 150 + i * 50 })), parts = splitParts(3100, 900, [{ top: 0, bottom: 3100 }, ...rows]);
    expect(parts.reduce((s, p) => s + p.height, 0)).toBe(3100);
    for (const p of parts) { expect(p.height).toBeLessThanOrEqual(900); expect(rows.some((r) => r.top < p.top && r.bottom > p.top)).toBe(false); }
  });
  it('não deixa a tela quase vazia por causa de um quadro grande logo abaixo', () => { expect(splitParts(1000, 900, [{ top: 100, bottom: 990 }])[0]!.height).toBe(900); });
  it('acompanha o tamanho da TV', () => { expect(zoomRange(1920).max).toBeCloseTo(1.15, 2); expect(zoomRange(3840).max).toBeCloseTo(2.3, 2); expect(zoomRange(1280).max).toBe(1); });
});
