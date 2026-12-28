import { describe, expect, it } from 'vitest';
import { fillRich, layoutRich, parseRich, richPlain } from './richText';

const measure = (t: string) => t.length * 10; // 10pt por caractere, para facilitar
describe('texto formatado do modelo', () => {
  it('negrito, itálico e sublinhado num trecho', () => {
    expect(parseRich('Somos a **BK Telecom**, com *excelência* e __compromisso__.')[0]!.runs).toEqual([
      { text: 'Somos a ', bold: false, italic: false, underline: false },
      { text: 'BK Telecom', bold: true, italic: false, underline: false },
      { text: ', com ', bold: false, italic: false, underline: false },
      { text: 'excelência', bold: false, italic: true, underline: false },
      { text: ' e ', bold: false, italic: false, underline: false },
      { text: 'compromisso', bold: false, italic: false, underline: true },
      { text: '.', bold: false, italic: false, underline: false },
    ]);
  });
  it('marcador sem par fica como texto', () => {
    expect(richPlain('5 * 3 = 15')).toBe('5 * 3 = 15');
    expect(richPlain('a **b** c **d')).toBe('a b c **d');
  });
  it('listas com marcador e numeradas', () => {
    const p = parseRich('Benefícios:\n- Link dedicado\n• Suporte 24h\n1. Diagnóstico\n2) Proposta');
    expect(p.map((x) => x.kind)).toEqual(['p', 'bullet', 'bullet', 'number', 'number']);
    expect(p[4]!.marker).toBe('2.');
  });
  it('valor de variável não vira formatação', () => {
    expect(richPlain(fillRich('Cliente: **{{cliente.nome}}**', { 'cliente.nome': 'A*B_C' }))).toBe('Cliente: A*B_C');
    expect(parseRich(fillRich('**{{x}}**', { x: 'a*b' }))[0]!.runs).toEqual([{ text: 'a*b', bold: true, italic: false, underline: false }]);
  });
  it('quebra de linha com estilos misturados e recuo das listas', () => {
    const lines = layoutRich(parseRich('aa **bb** cc dd\n- ee ff gg'), { maxW: 80, size: 10, measure });
    expect(lines.map((l) => l.runs.map((r) => r.text).join('|'))).toEqual(['aa|bb|cc', 'dd', 'ee ff', 'gg']);
    expect(lines[0]!.runs[1]).toMatchObject({ bold: true, x: 30, w: 20 });
    expect(lines[2]).toMatchObject({ indent: 11, marker: { kind: 'bullet' } });
    expect(lines[3]).toMatchObject({ indent: 11, marker: null });
    expect(layoutRich(parseRich(''), { maxW: 80, size: 10, measure })).toHaveLength(1);
  });
});

describe('texto colado de outros programas', () => {
  it('quebras do Word/Canva viram parágrafos, não "?"', () => {
    const p = parseRich('Somos a BKT.\u2028\u2028Tecnologia que sustenta o futuro.\u2029Somos um grupo\r\nsergipano.\ttab');
    expect(p.map((x) => x.runs.map((r) => r.text).join(''))).toEqual(['Somos a BKT.', '', 'Tecnologia que sustenta o futuro.', 'Somos um grupo', 'sergipano. tab']);
  });
});

describe('justificado', () => {
  it('espalha a sobra entre as palavras e deixa a última linha como está', async () => {
    const { justifyLine } = await import('./richText');
    const lines = layoutRich(parseRich('aa bb cc dd ee'), { maxW: 100, size: 10, measure, words: true });
    expect(lines.map((l) => l.runs.map((r) => r.text).join(' '))).toEqual(['aa bb cc', 'dd ee']);
    expect(justifyLine(lines[0]!, 100)).toEqual([0, 40, 80]);
    expect(lines[1]!.last).toBe(true); expect(justifyLine(lines[1]!, 100)).toEqual([0, 30]);
  });
});
