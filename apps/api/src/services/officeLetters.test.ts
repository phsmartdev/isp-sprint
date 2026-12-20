import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOCKS, renderOffice, SAMPLE_VARS } from './officeLetters';

describe('diagramação de ofícios', () => {
  it('preserva a posição dos modelos anteriores', async () => {
    const blocks = DEFAULT_BLOCKS.map(b => ({ ...b, text: 'Texto de exemplo' }));
    const result = await renderOffice({ blocks, vars: SAMPLE_VARS, letterhead: null });
    expect(result.pages).toBe(1);
    result.boxes.forEach((box, i) => expect(box.y).toBeCloseTo(blocks[i]!.y));
  });

  it('pagina o texto longo e posiciona a assinatura depois do conteúdo', async () => {
    const blocks = DEFAULT_BLOCKS.map(b => ({ ...b, flow: true, text: b.kind === 'assinatura' ? 'Responsável' : b.id === 'corpo' ? Array(100).fill('Texto de exemplo para a continuidade do documento.').join('\n') : 'Texto de exemplo' }));
    const result = await renderOffice({ blocks, vars: SAMPLE_VARS, letterhead: null });
    expect(result.pages).toBeGreaterThan(1);
    expect(result.boxes.find(b => b.id === 'assinatura')!.page).toBeGreaterThan(0);
    expect(result.boxes.at(-1)?.id).toBe('assinatura');
    expect(result.pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
