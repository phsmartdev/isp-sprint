import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { htmlToMarkup, markupToHtml, RichPreview } from './richText';

const roundtrip = (m: string) => { const d = document.createElement('div'); d.innerHTML = markupToHtml(m); return htmlToMarkup(d); };
const fromHtml = (h: string) => { const d = document.createElement('div'); d.innerHTML = h; return htmlToMarkup(d); };
describe('editor do modelo de proposta', () => {
  it('ida e volta sem perder formatação', () => {
    const m = 'Somos a **BK Telecom**, com *excelência* e __compromisso__.\n\nBenefícios:\n- Link **dedicado**\n- Suporte 24h\n1. Diagnóstico\n2. Proposta\n{{cliente.nome}}';
    expect(roundtrip(m)).toBe(m);
  });
  it('entende o HTML que o navegador gera (Enter, negrito, listas)', () => {
    expect(fromHtml('Olá <b>mundo</b><div>linha 2</div><div><br></div><div><i>fim</i></div>')).toBe('Olá **mundo**\nlinha 2\n\n*fim*');
    expect(fromHtml('<ul><li>um</li><li><b>dois</b></li></ul><ol><li>a</li><li>b</li></ol>')).toBe('- um\n- **dois**\n1. a\n2. b');
    expect(fromHtml('<span style="font-weight: 700">x</span> y')).toBe('**x** y');
    expect(fromHtml('<b>texto </b>depois')).toBe('**texto** depois');
  });
  it('prévia mostra negrito e marcador', () => {
    const { container } = render(<RichPreview text={'a **b**\n- item'} />);
    expect(container.querySelector('span[style*="font-weight"]')?.textContent).toBe('b');
    expect(container.textContent).toContain('•');
  });
});
