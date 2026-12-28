/**
 * Texto formatado dos campos do modelo de proposta. Guardado como texto simples com marcações leves,
 * para continuar compatível com os modelos existentes e com as variáveis {{...}}:
 *   **negrito**   *itálico*   __sublinhado__
 *   linha começando com "- " ou "• "  → item de lista com marcador
 *   linha começando com "1. ", "2. "… → item de lista numerada
 * O PDF e a prévia usam o mesmo parser e o mesmo algoritmo de quebra de linha.
 */
export type RichStyle = { bold: boolean; italic: boolean; underline: boolean };
export type RichRun = RichStyle & { text: string };
export type RichPara = { kind: 'p' | 'bullet' | 'number'; marker: string | null; runs: RichRun[] };

const BULLET = /^\s*([-•*])\s+(.*)$/;
const NUMBER = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const TOKENS = ['**', '__', '*'] as const;

/** Variáveis não viram formatação: os valores têm os marcadores protegidos antes do parse. */
const PROTECT: Record<string, string> = { '*': '\u0001', _: '\u0002' };
const UNPROTECT: Record<string, string> = { '\u0001': '*', '\u0002': '_' };
export const protectValue = (v: string) => v.replace(/[*_]/g, (c) => PROTECT[c]!);
const unprotect = (v: string) => v.replace(/[\u0001\u0002]/g, (c) => UNPROTECT[c]!);

/** Troca {{variavel}} pelos valores, sem deixar o valor ativar formatação. */
export const fillRich = (text: string, vars: Record<string, string>) => text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k: string) => protectValue(vars[k] ?? ''));

function parseInline(line: string): RichRun[] {
  // marcador sem par vira texto (conta ocorrências por tipo; a última sem par é literal)
  const count = (tok: string) => {
    let n = 0, i = 0;
    while (i < line.length) { const t = TOKENS.find((x) => line.startsWith(x, i)); if (t) { if (t === tok) n++; i += t.length; } else i++; }
    return n;
  };
  const budget: Record<string, number> = { '**': count('**') - (count('**') % 2), __: count('__') - (count('__') % 2), '*': count('*') - (count('*') % 2) };
  const st: RichStyle = { bold: false, italic: false, underline: false };
  const runs: RichRun[] = [];
  let buf = '';
  const push = () => { if (buf) { const last = runs[runs.length - 1]; if (last && last.bold === st.bold && last.italic === st.italic && last.underline === st.underline) last.text += buf; else runs.push({ ...st, text: buf }); buf = ''; } };
  let i = 0;
  while (i < line.length) {
    const t = TOKENS.find((x) => line.startsWith(x, i));
    if (t && budget[t]! > 0) {
      push(); budget[t]!--;
      if (t === '**') st.bold = !st.bold; else if (t === '__') st.underline = !st.underline; else st.italic = !st.italic;
      i += t.length; continue;
    }
    buf += t ?? line[i]; i += t ? t.length : 1;
  }
  push();
  return runs.map((r) => ({ ...r, text: unprotect(r.text) }));
}

/** Quebras que vêm coladas do Word/Canva (\u2028, \u2029, \r, tabulação vertical) viram quebra de linha normal. */
export const normalizeBreaks = (t: string) => t.replace(/\r\n?|[\u2028\u2029\u000b\u000c\u0085]/g, '\n').replace(/\t/g, ' ').replace(/[\u200b\u200c\u200d\ufeff]/g, '');

export function parseRich(text: string): RichPara[] {
  return normalizeBreaks(text).split('\n').map((line) => {
    const b = BULLET.exec(line);
    if (b) return { kind: 'bullet', marker: b[1] === '-' ? '-' : null, runs: parseInline(b[2]!) };
    const n = NUMBER.exec(line);
    if (n) return { kind: 'number', marker: `${n[1]}.`, runs: parseInline(n[2]!) };
    return { kind: 'p', marker: null, runs: parseInline(line) };
  });
}

/** Texto sem marcações (para busca, títulos e leitores de tela). */
export const richPlain = (text: string) => parseRich(text).map((p) => (p.kind === 'bullet' ? '• ' : p.marker ? `${p.marker} ` : '') + p.runs.map((r) => r.text).join('')).join('\n');

export type RichLine = { indent: number; marker: { kind: 'bullet' | 'number'; text: string } | null; width: number; runs: (RichRun & { x: number; w: number; gap?: boolean })[]; last?: boolean };
/**
 * Quebra de linha com estilos misturados. `measure` mede o texto no estilo (largura em pontos);
 * `base` é o estilo do campo inteiro (o "Negrito" do campo continua valendo).
 */
export function layoutRich(paras: RichPara[], o: { maxW: number; size: number; base?: Partial<RichStyle>; measure: (text: string, s: RichStyle) => number; words?: boolean }): RichLine[] {
  const lines: RichLine[] = [];
  const style = (r: RichStyle): RichStyle => ({ bold: r.bold || !!o.base?.bold, italic: r.italic || !!o.base?.italic, underline: r.underline || !!o.base?.underline });
  for (const p of paras) {
    const indent = p.kind === 'p' ? 0 : o.size * (p.kind === 'number' ? 1.5 : 1.1);
    const avail = Math.max(o.size, o.maxW - indent);
    // palavras com o estilo de cada pedaço (uma palavra pode trocar de estilo no meio)
    type Piece = RichRun & { space: boolean };
    const words: Piece[][] = [];
    let cur: Piece[] = [], pendingSpace = false;
    for (const r of p.runs) {
      const parts = r.text.split(/(\s+)/);
      for (const part of parts) {
        if (!part) continue;
        if (/^\s+$/.test(part)) { if (cur.length) { words.push(cur); cur = []; } pendingSpace = true; continue; }
        cur.push({ ...style(r), text: part, space: pendingSpace && !cur.length }); pendingSpace = false;
      }
    }
    if (cur.length) words.push(cur);
    let line: RichLine = { indent, marker: p.kind === 'p' ? null : { kind: p.kind, text: p.marker ?? '•' }, width: 0, runs: [] };
    const wordW = (w: Piece[]) => w.reduce((s, x) => s + o.measure(x.text, x), 0);
    for (const w of words) {
      const sp = line.runs.length ? o.measure(' ', w[0]!) : 0;
      const ww = wordW(w);
      if (line.runs.length && line.width + sp + ww > avail) {
        lines.push(line);
        line = { indent, marker: null, width: 0, runs: [] };
      }
      let x = line.width + (line.runs.length ? sp : 0);
      for (const piece of w) {
        const pw = o.measure(piece.text, piece);
        const last = line.runs[line.runs.length - 1];
        const lead = line.runs.length && piece === w[0] ? ' ' : '';
        if (!o.words && last && last.bold === piece.bold && last.italic === piece.italic && last.underline === piece.underline && (lead || piece !== w[0] || !line.runs.length)) {
          last.text += lead + piece.text; last.w = x + pw - last.x;
        } else {
          line.runs.push({ text: piece.text, bold: piece.bold, italic: piece.italic, underline: piece.underline, x, w: pw, gap: piece === w[0] && line.runs.length > 0 });
        }
        x += pw;
      }
      line.width = x;
    }
    line.last = true;
    lines.push(line);
  }
  return lines;
}

/** Justificado: espalha a sobra entre as palavras (a última linha do parágrafo fica alinhada à esquerda). Use com `words: true`. */
export function justifyLine(line: RichLine, avail: number) {
  if (line.last) return line.runs.map((r) => r.x);
  const gaps = line.runs.filter((r) => r.gap).length;
  const extra = gaps ? Math.max(0, avail - line.width) / gaps : 0;
  let k = 0;
  return line.runs.map((r) => { if (r.gap) k++; return r.x + extra * k; });
}
