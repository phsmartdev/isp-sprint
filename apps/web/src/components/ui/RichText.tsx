/**
 * Editor de texto da descrição dos cartões: barra de formatação, atalhos (Ctrl+B, Ctrl+I, Ctrl+K), listas que continuam
 * com Enter e aba de pré-visualização. Guarda em texto simples com marcação leve (Markdown), que continua legível
 * em qualquer lugar; nada de HTML é gravado nem interpretado (a pré-visualização monta os elementos um a um).
 */
import { Fragment, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import clsx from 'clsx';
import { Bold, Code, Heading2, Italic, Link2, List, ListChecks, ListOrdered, Quote, Strikethrough } from 'lucide-react';

type Props = {
  id?: string; value: string; onChange: (v: string) => void; rows?: number; placeholder?: string; readOnly?: boolean;
  maxLength?: number; 'aria-label'?: string; 'aria-describedby'?: string;
};

const LIST_RE = /^(\s*)([-*]|\d+\.)\s(\[[ xX]\]\s)?/;

export function RichTextEditor({ id, value, onChange, rows = 6, placeholder, readOnly, maxLength = 10_000, ...aria }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const auto = useId();
  const tid = id ?? auto;
  const [mode, setMode] = useState<'escrever' | 'ver'>(readOnly ? 'ver' : 'escrever');

  const apply = (next: string, selStart: number, selEnd = selStart) => {
    onChange(next.slice(0, maxLength));
    requestAnimationFrame(() => { const el = ref.current; if (el) { el.focus(); el.setSelectionRange(selStart, selEnd); } });
  };
  const sel = () => { const el = ref.current!; return { a: el.selectionStart, b: el.selectionEnd, text: value.slice(el.selectionStart, el.selectionEnd) }; };

  /** envolve a seleção (ou insere o marcador e põe o cursor no meio) */
  const wrap = (before: string, after = before, sample = 'texto') => {
    const { a, b, text } = sel();
    const body = text || sample;
    const next = value.slice(0, a) + before + body + after + value.slice(b);
    apply(next, a + before.length, a + before.length + body.length);
  };
  /** aplica um prefixo a cada linha da seleção (lista, citação, título); repetir tira */
  const prefix = (make: (i: number) => string, strip: RegExp) => {
    const { a, b } = sel();
    const start = value.lastIndexOf('\n', a - 1) + 1;
    const endIdx = value.indexOf('\n', b);
    const end = endIdx < 0 ? value.length : endIdx;
    const lines = value.slice(start, end).split('\n');
    const all = lines.every((l) => strip.test(l));
    const out = lines.map((l, i) => (all ? l.replace(strip, '') : make(i) + l.replace(strip, ''))).join('\n');
    apply(value.slice(0, start) + out + value.slice(end), start, start + out.length);
  };
  const link = () => {
    const { a, b, text } = sel();
    const isUrl = /^https?:\/\/\S+$/.test(text);
    const label = isUrl ? 'link' : text || 'texto do link';
    const url = isUrl ? text : 'https://';
    const md = `[${label}](${url})`;
    const next = value.slice(0, a) + md + value.slice(b);
    // seleciona o endereço para digitar por cima (ou o rótulo, quando já veio o endereço)
    const urlStart = a + label.length + 3;
    apply(next, isUrl ? a + 1 : urlStart, isUrl ? a + 1 + label.length : urlStart + url.length);
  };

  const tools: { label: string; key?: string; icon: ReactNode; run: () => void }[] = [
    { label: 'Negrito', key: 'Ctrl+B', icon: <Bold className="h-4 w-4" />, run: () => wrap('**') },
    { label: 'Itálico', key: 'Ctrl+I', icon: <Italic className="h-4 w-4" />, run: () => wrap('*') },
    { label: 'Riscado', icon: <Strikethrough className="h-4 w-4" />, run: () => wrap('~~') },
    { label: 'Título', icon: <Heading2 className="h-4 w-4" />, run: () => prefix(() => '## ', /^#{1,3}\s/) },
    { label: 'Lista', icon: <List className="h-4 w-4" />, run: () => prefix(() => '- ', /^\s*[-*]\s(?!\[)/) },
    { label: 'Lista numerada', icon: <ListOrdered className="h-4 w-4" />, run: () => prefix((i) => `${i + 1}. `, /^\s*\d+\.\s/) },
    { label: 'Lista de verificação', icon: <ListChecks className="h-4 w-4" />, run: () => prefix(() => '- [ ] ', /^\s*[-*]\s\[[ xX]\]\s/) },
    { label: 'Citação', icon: <Quote className="h-4 w-4" />, run: () => prefix(() => '> ', /^>\s?/) },
    { label: 'Código', icon: <Code className="h-4 w-4" />, run: () => wrap('`', '`', 'código') },
    { label: 'Link', key: 'Ctrl+K', icon: <Link2 className="h-4 w-4" />, run: link },
  ];

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.shiftKey && ['b', 'i', 'k'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      ({ b: () => wrap('**'), i: () => wrap('*'), k: link } as Record<string, () => void>)[e.key.toLowerCase()]!();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !mod) {
      const { a, b } = sel();
      if (a !== b) return;
      const start = value.lastIndexOf('\n', a - 1) + 1;
      const line = value.slice(start, a);
      const m = LIST_RE.exec(line);
      if (!m) return;
      e.preventDefault();
      // item vazio: Enter encerra a lista
      if (line.trim() === m[0].trim()) { apply(value.slice(0, start) + value.slice(a), start); return; }
      const num = /^\d+$/.test(m[2]!.replace('.', '')) ? `${Number(m[2]!.replace('.', '')) + 1}.` : m[2]!;
      const ins = `\n${m[1]}${num} ${m[3] ? '[ ] ' : ''}`;
      apply(value.slice(0, a) + ins + value.slice(a), a + ins.length);
    }
  };

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData.getData('text/plain').trim();
    const { a, b, text } = sel();
    // colar um endereço sobre um texto selecionado vira link
    if (text && /^https?:\/\/\S+$/.test(pasted) && !/\n/.test(text)) {
      e.preventDefault();
      const md = `[${text}](${pasted})`;
      apply(value.slice(0, a) + md + value.slice(b), a + md.length);
    }
  };

  if (readOnly) return <div className="min-h-[3rem] border border-line bg-surface-2 px-3 py-2">{value.trim() ? <RichText text={value} /> : <p className="text-sm text-muted">Sem descrição.</p>}</div>;

  return (
    <div className="border border-line-strong bg-surface focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20">
      <div className="flex flex-wrap items-center gap-1 border-b border-line bg-surface-2 px-1.5 py-1">
        <div role="tablist" aria-label="Modo do editor" className="mr-1 flex">
          {(['escrever', 'ver'] as const).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
              className={clsx('h-8 px-2.5 text-sm font-semibold', mode === m ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}>{m === 'escrever' ? 'Escrever' : 'Visualizar'}</button>
          ))}
        </div>
        {mode === 'escrever' && <span className="mx-1 h-5 w-px bg-line" aria-hidden />}
        {mode === 'escrever' && tools.map((t) => (
          <button key={t.label} type="button" title={t.key ? `${t.label} (${t.key})` : t.label} aria-label={t.label} onMouseDown={(e) => e.preventDefault()} onClick={t.run}
            className="inline-flex h-8 w-8 items-center justify-center text-text hover:bg-surface hover:text-ink">{t.icon}</button>
        ))}
      </div>
      {mode === 'escrever' ? (
        <textarea ref={ref} id={tid} rows={rows} value={value} placeholder={placeholder} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} onKeyDown={onKey} onPaste={onPaste}
          aria-label={aria['aria-label']} aria-describedby={aria['aria-describedby']}
          className="block w-full resize-y bg-surface px-3 py-2 font-body text-sm leading-relaxed text-ink outline-none placeholder:text-muted" />
      ) : (
        <div className="px-3 py-2" style={{ minHeight: `${rows * 1.6}rem` }}>{value.trim() ? <RichText text={value} /> : <p className="text-sm text-muted">Nada para visualizar.</p>}</div>
      )}
      <div className="flex justify-between border-t border-line px-3 py-1 text-xs text-muted">
        <span>**negrito**, *itálico*, - lista, - [ ] tarefa, [texto](link)</span>
        <span className="num">{value.length.toLocaleString('pt-BR')}/{maxLength.toLocaleString('pt-BR')}</span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ pré-visualização (sem HTML: elementos montados um a um)
const INLINE = /(\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^)\s]+)\)|https?:\/\/[^\s)]+)/g;

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0, n = 0;
  for (const m of text.matchAll(INLINE)) {
    const t = m[0], i = m.index ?? 0;
    if (i > last) out.push(text.slice(last, i));
    const k = `${key}-${n++}`;
    if (t.startsWith('**')) out.push(<strong key={k} className="font-semibold text-ink">{inline(t.slice(2, -2), k)}</strong>);
    else if (t.startsWith('~~')) out.push(<s key={k}>{inline(t.slice(2, -2), k)}</s>);
    else if (t.startsWith('`')) out.push(<code key={k} className="bg-surface-2 px-1 font-mono text-[0.9em]">{t.slice(1, -1)}</code>);
    else if (t.startsWith('[')) { const label = t.slice(1, t.indexOf('](')); out.push(<a key={k} href={m[2]} target="_blank" rel="noreferrer noopener" className="text-primary underline">{label}</a>); }
    else if (t.startsWith('http')) out.push(<a key={k} href={t} target="_blank" rel="noreferrer noopener" className="break-all text-primary underline">{t}</a>);
    else out.push(<em key={k}>{inline(t.slice(1, -1), k)}</em>);
    last = i + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function RichText({ text, className }: { text: string; className?: string }) {
  const lines = text.replace(/\r/g, '').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i]!;
    const k = `b${i}`;
    if (!l.trim()) { i++; continue; }
    const h = /^(#{1,3})\s+(.*)$/.exec(l);
    if (h) { const lv = h[1]!.length; blocks.push(lv === 1 ? <h3 key={k} className="text-lg font-bold text-ink">{inline(h[2]!, k)}</h3> : <h4 key={k} className={clsx('font-bold text-ink', lv === 2 ? 'text-base' : 'text-sm')}>{inline(h[2]!, k)}</h4>); i++; continue; }
    if (/^>\s?/.test(l)) {
      const q: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!)) q.push(lines[i++]!.replace(/^>\s?/, ''));
      blocks.push(<blockquote key={k} className="border-l-4 border-line-strong pl-3 text-text">{q.map((x, j) => <Fragment key={j}>{j > 0 && <br />}{inline(x, `${k}-${j}`)}</Fragment>)}</blockquote>);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s/.test(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s/.test(lines[i]!) && /^\s*\d+\./.test(lines[i]!) === ordered) items.push(lines[i++]!.replace(/^\s*([-*]|\d+\.)\s/, ''));
      const Tag = ordered ? 'ol' : 'ul';
      blocks.push(<Tag key={k} className={clsx('space-y-0.5 pl-5', ordered ? 'list-decimal' : 'list-disc')}>{items.map((x, j) => {
        const cb = /^\[([ xX])\]\s(.*)$/.exec(x);
        return cb ? <li key={j} className="-ml-5 list-none"><span className="inline-flex items-start gap-2"><input type="checkbox" checked={cb[1] !== ' '} readOnly disabled className="mt-1" aria-label={cb[2]} /><span className={clsx(cb[1] !== ' ' && 'text-muted line-through')}>{inline(cb[2]!, `${k}-${j}`)}</span></span></li> : <li key={j}>{inline(x, `${k}-${j}`)}</li>;
      })}</Tag>);
      continue;
    }
    const p: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,3}\s|>|\s*([-*]|\d+\.)\s)/.test(lines[i]!)) p.push(lines[i++]!);
    blocks.push(<p key={k}>{p.map((x, j) => <Fragment key={j}>{j > 0 && <br />}{inline(x, `${k}-${j}`)}</Fragment>)}</p>);
  }
  return <div className={clsx('space-y-2 break-words text-sm leading-relaxed text-text', className)}>{blocks}</div>;
}
