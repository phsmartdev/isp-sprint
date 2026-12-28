/**
 * Editor de texto dos campos do modelo de proposta: selecionar um trecho e aplicar negrito, itálico, sublinhado
 * ou lista, como num editor comum. Por baixo, o texto continua salvo com marcações leves (**negrito**, *itálico*,
 * __sublinhado__, "- " e "1. ") — o mesmo formato que o PDF lê. Colar entra sempre como texto simples.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { Bold, Italic, List, ListOrdered, RemoveFormatting, Underline } from 'lucide-react';
import { parseRich, type RichPara, type RichRun } from '@isp/domain';

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const runHtml = (r: RichRun) => { let h = esc(r.text); if (r.underline) h = `<u>${h}</u>`; if (r.italic) h = `<i>${h}</i>`; if (r.bold) h = `<b>${h}</b>`; return h; };
const parasHtml = (ps: RichPara[]) => {
  let out = '', list: 'ul' | 'ol' | null = null;
  const close = () => { if (list) { out += `</${list}>`; list = null; } };
  for (const p of ps) {
    const inner = p.runs.map(runHtml).join('') || '<br>';
    const want = p.kind === 'bullet' ? 'ul' : p.kind === 'number' ? 'ol' : null;
    if (want !== list) { close(); if (want) { out += `<${want}>`; list = want; } }
    out += want ? `<li>${inner}</li>` : `<div>${inner}</div>`;
  }
  close();
  return out;
};
/** Marcações → HTML do editor. */
export const markupToHtml = (text: string) => parasHtml(parseRich(text));

type St = { b: boolean; i: boolean; u: boolean };
/** HTML do editor → marcações. Só entende negrito, itálico, sublinhado, quebras e listas; o resto vira texto. */
export function htmlToMarkup(root: HTMLElement): string {
  const lines: { prefix: string; runs: (St & { t: string })[] }[] = [];
  let cur: (typeof lines)[number] | null = null;
  const line = (prefix = '') => { cur = { prefix, runs: [] }; lines.push(cur); return cur; };
  const ensure = () => cur ?? line();
  const BLOCK = new Set(['DIV', 'P', 'H1', 'H2', 'H3', 'H4', 'BLOCKQUOTE', 'PRE']);
  const walk = (n: Node, st: St, list: { kind: 'ul' | 'ol'; n: number } | null) => {
    if (n.nodeType === Node.TEXT_NODE) { const t = (n.textContent ?? '').replace(/\u00a0/g, ' '); if (t) ensure().runs.push({ ...st, t }); return; }
    if (!(n instanceof HTMLElement)) return;
    const tag = n.tagName;
    if (tag === 'BR') { if (!cur) line(); cur = null; return; }
    const w = n.style?.fontWeight;
    const next: St = { b: st.b || tag === 'B' || tag === 'STRONG' || w === 'bold' || Number(w) >= 600, i: st.i || tag === 'I' || tag === 'EM' || n.style?.fontStyle === 'italic', u: st.u || tag === 'U' || (n.style?.textDecoration ?? '').includes('underline') };
    if (tag === 'UL' || tag === 'OL') { cur = null; const ctx = { kind: tag === 'UL' ? 'ul' as const : 'ol' as const, n: 0 }; n.childNodes.forEach((c) => walk(c, st, ctx)); cur = null; return; }
    if (tag === 'LI') { const ctx = list ?? { kind: 'ul' as const, n: 0 }; ctx.n++; line(ctx.kind === 'ul' ? '- ' : `${ctx.n}. `); n.childNodes.forEach((c) => walk(c, next, null)); cur = null; return; }
    if (BLOCK.has(tag)) { if (cur && (cur as { runs: unknown[] }).runs.length) cur = null; const before = lines.length; n.childNodes.forEach((c) => walk(c, next, list)); if (lines.length === before) line(); cur = null; return; }
    n.childNodes.forEach((c) => walk(c, next, list));
  };
  root.childNodes.forEach((c) => walk(c, { b: false, i: false, u: false }, null));
  const out = lines.map((l) => {
    let s = '';
    const runs = l.runs.reduce<(St & { t: string })[]>((acc, r) => { const last = acc[acc.length - 1]; if (last && last.b === r.b && last.i === r.i && last.u === r.u) last.t += r.t; else acc.push({ ...r }); return acc; }, []);
    for (const r of runs) {
      // espaços ficam fora das marcações (evita "** texto**")
      const m = /^(\s*)(.*?)(\s*)$/s.exec(r.t)!;
      if (!m[2]) { s += r.t; continue; }
      const open = `${r.b ? '**' : ''}${r.i ? '*' : ''}${r.u ? '__' : ''}`, closeT = `${r.u ? '__' : ''}${r.i ? '*' : ''}${r.b ? '**' : ''}`;
      s += `${m[1]}${open}${m[2]}${closeT}${m[3]}`;
    }
    return l.prefix + s;
  });
  while (out.length > 1 && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

/** Prévia formatada (na arte do modelo). */
export function RichPreview({ text, empty }: { text: string; empty?: ReactNode }) {
  const ps = parseRich(text);
  if (!text.trim()) return <>{empty ?? null}</>;
  const runs = (p: RichPara) => p.runs.map((r, i) => <span key={i} style={{ fontWeight: r.bold ? 700 : undefined, fontStyle: r.italic ? 'italic' : undefined, textDecoration: r.underline ? 'underline' : undefined }}>{r.text}</span>);
  return (
    <>
      {ps.map((p, i) => p.kind === 'p'
        ? <div key={i}>{p.runs.length ? runs(p) : '\u00a0'}</div>
        : <div key={i} style={{ display: 'flex', gap: '0.35em', paddingLeft: '0.1em' }}><span style={{ minWidth: p.kind === 'number' ? '1.4em' : '0.8em', textAlign: 'right' }}>{p.kind === 'bullet' ? '•' : p.marker}</span><span style={{ flex: 1, textAlign: 'left' }}>{runs(p)}</span></div>)}
    </>
  );
}

export type RichEditorHandle = { insertText: (t: string) => void };
type Cmd = 'bold' | 'italic' | 'underline' | 'insertUnorderedList' | 'insertOrderedList';

/** Editor com barra: Negrito, Itálico, Sublinhado, lista com marcador, lista numerada, limpar formatação. Ctrl+B/I/U funcionam. */
export const RichTextEditor = forwardRef<RichEditorHandle, { id?: string; value: string; onChange: (v: string) => void; label?: string; minHeight?: number }>(function RichTextEditor({ id, value, onChange, label = 'Texto', minHeight = 180 }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const emitted = useRef<string | null>(null);
  const saved = useRef<Range | null>(null);
  const [active, setActive] = useState<Record<Cmd, boolean>>({ bold: false, italic: false, underline: false, insertUnorderedList: false, insertOrderedList: false });
  // só reescreve o HTML quando o valor muda por fora (outro campo, desfazer); digitar não move o cursor
  useEffect(() => { if (box.current && value !== emitted.current) { box.current.innerHTML = markupToHtml(value); emitted.current = value; } }, [value]);
  const emit = useCallback(() => { if (!box.current) return; const v = htmlToMarkup(box.current); emitted.current = v; onChange(v); }, [onChange]);
  const refresh = useCallback(() => {
    const sel = document.getSelection();
    if (!sel?.rangeCount || !box.current?.contains(sel.anchorNode)) return;
    saved.current = sel.getRangeAt(0).cloneRange();
    const q = (c: Cmd) => { try { return document.queryCommandState(c); } catch { return false; } };
    setActive({ bold: q('bold'), italic: q('italic'), underline: q('underline'), insertUnorderedList: q('insertUnorderedList'), insertOrderedList: q('insertOrderedList') });
  }, []);
  useEffect(() => { document.addEventListener('selectionchange', refresh); return () => document.removeEventListener('selectionchange', refresh); }, [refresh]);
  const restore = () => { const el = box.current; if (!el) return; el.focus(); const sel = document.getSelection(); if (saved.current && sel) { sel.removeAllRanges(); sel.addRange(saved.current); } };
  const run = (c: Cmd | 'removeFormat') => {
    restore();
    try { document.execCommand('styleWithCSS', false, 'false'); } catch { /* navegador antigo */ }
    if (c === 'removeFormat') { document.execCommand('removeFormat'); } else document.execCommand(c);
    emit(); refresh();
  };
  useImperativeHandle(ref, () => ({ insertText: (t: string) => { restore(); document.execCommand('insertText', false, t); emit(); } }), [emit]);
  const btn = (c: Cmd | 'removeFormat', icon: ReactNode, title: string) => (
    <button type="button" title={title} aria-label={title} aria-pressed={c === 'removeFormat' ? undefined : active[c]} onMouseDown={(e) => e.preventDefault()} onClick={() => run(c)}
      className={clsx('grid h-8 w-8 place-items-center rounded-sm text-ink transition-colors', c !== 'removeFormat' && active[c] ? 'bg-primary text-white' : 'hover:bg-surface-2')}>{icon}</button>
  );
  return (
    <div className="rounded-sm border border-line bg-surface focus-within:border-primary">
      <div role="toolbar" aria-label="Formatação" className="flex flex-wrap items-center gap-0.5 border-b border-line p-1">
        {btn('bold', <Bold className="h-4 w-4" />, 'Negrito (Ctrl+B)')}
        {btn('italic', <Italic className="h-4 w-4" />, 'Itálico (Ctrl+I)')}
        {btn('underline', <Underline className="h-4 w-4" />, 'Sublinhado (Ctrl+U)')}
        <span className="mx-1 h-5 w-px bg-line" aria-hidden />
        {btn('insertUnorderedList', <List className="h-4 w-4" />, 'Lista com marcadores')}
        {btn('insertOrderedList', <ListOrdered className="h-4 w-4" />, 'Lista numerada')}
        <span className="mx-1 h-5 w-px bg-line" aria-hidden />
        {btn('removeFormat', <RemoveFormatting className="h-4 w-4" />, 'Limpar formatação')}
      </div>
      <div
        id={id} ref={box} role="textbox" aria-multiline="true" aria-label={label} contentEditable suppressContentEditableWarning spellCheck
        className="scroll-thin max-h-[420px] overflow-y-auto px-3 py-2 text-sm leading-relaxed text-ink outline-none [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:pl-6"
        style={{ minHeight }}
        onInput={emit}
        onBlur={() => { refresh(); emit(); }}
        onKeyUp={refresh} onMouseUp={refresh}
        onPaste={(e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); emit(); }}
        onDrop={(e) => e.preventDefault()}
      />
    </div>
  );
});
