/**
 * Editor visual da descrição dos cartões (tarefas e briefing do Marketing): o texto aparece formatado enquanto se
 * digita (negrito, títulos, listas, lista de verificação, citação, links), com barra de ferramentas e atalhos.
 * Grava em texto com marcação leve (Markdown), o mesmo formato de antes: o que já existe abre igual e os e-mails
 * e a leitura continuam funcionando. A leitura (RichText) monta os elementos um a um, sem interpretar HTML.
 */
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import { Markdown } from 'tiptap-markdown';
import { Bold, Code, Heading2, Heading3, Italic, Link2, List, ListChecks, ListOrdered, Minus, Quote, Redo2, Strikethrough, Undo2, Unlink } from 'lucide-react';

type Props = {
  id?: string; value: string; onChange: (v: string) => void; rows?: number; placeholder?: string; readOnly?: boolean;
  maxLength?: number; 'aria-label'?: string; 'aria-describedby'?: string;
};

const md = (e: Editor) => (e.storage as { markdown: { getMarkdown: () => string } }).markdown.getMarkdown();
const httpUrl = (raw: string) => { const v = raw.trim(); const withProto = /^[a-z]+:\/\//i.test(v) ? v : `https://${v}`; try { const u = new URL(withProto); return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null; } catch { return null; } };

export function RichTextEditor({ id, value, onChange, rows = 6, placeholder, readOnly, maxLength = 10_000, ...aria }: Props) {
  const auto = useId();
  const tid = id ?? auto;
  const last = useRef(value);
  // o TipTap guarda o primeiro onUpdate: lê sempre o onChange mais recente
  const change = useRef(onChange);
  change.current = onChange;
  const linkKey = useRef<() => void>(() => {});
  const [linking, setLinking] = useState<string | null>(null);
  const [len, setLen] = useState(value.length);
  const editor = useEditor({
    editable: !readOnly,
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] } }),
      Link.configure({ openOnClick: false, autolink: true, linkOnPaste: true, protocols: ['http', 'https'], HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' }, validate: (href) => /^https?:\/\//i.test(href) }),
      TaskList, TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: placeholder ?? '' }),
      Markdown.configure({ html: false, linkify: true, breaks: true, transformPastedText: true, tightLists: true }),
    ],
    content: value,
    editorProps: {
      attributes: {
        id: tid, role: 'textbox', 'aria-multiline': 'true', ...(aria['aria-label'] ? { 'aria-label': aria['aria-label'] } : {}), ...(aria['aria-describedby'] ? { 'aria-describedby': aria['aria-describedby'] } : {}),
        class: 'rte-content max-w-none px-3 py-2 text-sm leading-relaxed text-ink outline-none',
        style: `min-height:${rows * 1.6}rem`,
      },
      handleKeyDown: (_v, e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); linkKey.current(); return true; } return false; },
    },
    onUpdate: ({ editor: e }) => {
      let out = md(e);
      if (out.length > maxLength) out = out.slice(0, maxLength);
      if (out === last.current) return; // só avisa quando o texto muda de fato
      last.current = out; setLen(out.length); change.current(out);
    },
  });
  // valor trocado por fora (outro cartão, restaurar): recarrega sem disparar onChange
  useEffect(() => { if (editor && value !== last.current) { last.current = value; editor.commands.setContent(value, false); setLen(value.length); } }, [value, editor]);
  useEffect(() => { editor?.setEditable(!readOnly, false); }, [readOnly, editor]);
  // o rótulo do formulário (label for=id) passa a nomear a área editável
  useEffect(() => {
    const el = document.getElementById(tid);
    const label = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(tid)}"]`);
    if (el && label && !aria['aria-label']) { if (!label.id) label.id = `${tid}-label`; el.setAttribute('aria-labelledby', label.id); }
  }, [tid, editor, aria]);

  linkKey.current = () => openLink();
  function openLink() { if (!editor) return; setLinking((editor.getAttributes('link').href as string | undefined) ?? ''); }
  const applyLink = () => {
    if (!editor || linking === null) return;
    const url = linking.trim() ? httpUrl(linking) : null;
    const chain = editor.chain().focus().extendMarkRange('link');
    if (!url) chain.unsetLink().run();
    else if (editor.state.selection.empty && !editor.isActive('link')) { const { $from } = editor.state.selection; const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 1), $from.parentOffset); chain.insertContent([...(before && !/\s/.test(before) ? [{ type: 'text', text: ' ' }] : []), { type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] }]).run(); }
    else chain.setLink({ href: url }).run();
    setLinking(null);
  };

  if (readOnly) return <div className="min-h-[3rem] border border-line bg-surface-2 px-3 py-2">{value.trim() ? <RichText text={value} /> : <p className="text-sm text-muted">Sem descrição.</p>}</div>;
  if (!editor) return <div className="border border-line-strong bg-surface" style={{ minHeight: `${rows * 1.6 + 3}rem` }} />;

  const B = ({ label, keys, active, onClick, children, disabled }: { label: string; keys?: string; active?: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) => (
    <button type="button" title={keys ? `${label} (${keys})` : label} aria-label={label} aria-pressed={active} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onClick}
      className={clsx('inline-flex h-8 w-8 items-center justify-center disabled:opacity-30', active ? 'bg-primary-soft text-primary-text' : 'text-text hover:bg-surface hover:text-ink')}>{children}</button>
  );
  const Sep = () => <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />;
  const c = () => editor.chain().focus();
  return (
    <div className="border border-line-strong bg-surface focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20">
      <div role="toolbar" aria-label="Formatação" className="sticky top-0 z-10 flex flex-wrap items-center gap-0.5 border-b border-line bg-surface-2 px-1.5 py-1">
        <B label="Seção grande" active={editor.isActive('heading', { level: 2 })} onClick={() => c().toggleHeading({ level: 2 }).run()}><Heading2 className="h-4 w-4" /></B>
        <B label="Seção pequena" active={editor.isActive('heading', { level: 3 })} onClick={() => c().toggleHeading({ level: 3 }).run()}><Heading3 className="h-4 w-4" /></B>
        <Sep />
        <B label="Negrito" keys="Ctrl+B" active={editor.isActive('bold')} onClick={() => c().toggleBold().run()}><Bold className="h-4 w-4" /></B>
        <B label="Itálico" keys="Ctrl+I" active={editor.isActive('italic')} onClick={() => c().toggleItalic().run()}><Italic className="h-4 w-4" /></B>
        <B label="Riscado" active={editor.isActive('strike')} onClick={() => c().toggleStrike().run()}><Strikethrough className="h-4 w-4" /></B>
        <B label="Código" active={editor.isActive('code')} onClick={() => c().toggleCode().run()}><Code className="h-4 w-4" /></B>
        <Sep />
        <B label="Lista" active={editor.isActive('bulletList')} onClick={() => c().toggleBulletList().run()}><List className="h-4 w-4" /></B>
        <B label="Lista numerada" active={editor.isActive('orderedList')} onClick={() => c().toggleOrderedList().run()}><ListOrdered className="h-4 w-4" /></B>
        <B label="Lista de verificação" active={editor.isActive('taskList')} onClick={() => c().toggleTaskList().run()}><ListChecks className="h-4 w-4" /></B>
        <B label="Citação" active={editor.isActive('blockquote')} onClick={() => c().toggleBlockquote().run()}><Quote className="h-4 w-4" /></B>
        <B label="Linha divisória" onClick={() => c().setHorizontalRule().run()}><Minus className="h-4 w-4" /></B>
        <Sep />
        <B label="Link" keys="Ctrl+K" active={editor.isActive('link')} onClick={openLink}><Link2 className="h-4 w-4" /></B>
        {editor.isActive('link') && <B label="Tirar o link" onClick={() => c().extendMarkRange('link').unsetLink().run()}><Unlink className="h-4 w-4" /></B>}
        <Sep />
        <B label="Desfazer" keys="Ctrl+Z" disabled={!editor.can().undo()} onClick={() => c().undo().run()}><Undo2 className="h-4 w-4" /></B>
        <B label="Refazer" keys="Ctrl+Shift+Z" disabled={!editor.can().redo()} onClick={() => c().redo().run()}><Redo2 className="h-4 w-4" /></B>
      </div>
      {linking !== null && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2">
          <label htmlFor={`${tid}-url`} className="text-xs font-semibold text-muted">Endereço do link</label>
          <input id={`${tid}-url`} autoFocus value={linking} placeholder="https://" onChange={(e) => setLinking(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyLink(); } if (e.key === 'Escape') { e.preventDefault(); setLinking(null); editor.commands.focus(); } }}
            className="h-8 min-w-0 flex-1 border border-line-strong px-2 text-sm text-ink outline-none focus:border-primary" />
          <button type="button" onClick={applyLink} className="h-8 bg-primary px-3 text-sm font-semibold text-on-primary">Aplicar</button>
          <button type="button" onClick={() => { setLinking(null); editor.commands.focus(); }} className="h-8 px-2 text-sm text-muted hover:text-ink">Cancelar</button>
        </div>
      )}
      <EditorContent editor={editor} className="max-h-[60vh] overflow-y-auto" />
      <div className="flex justify-end border-t border-line px-3 py-1 text-xs text-muted"><span className="num">{len.toLocaleString('pt-BR')}/{maxLength.toLocaleString('pt-BR')}</span></div>
    </div>
  );
}

// ------------------------------------------------------------------ pré-visualização (sem HTML: elementos montados um a um)
const INLINE = /(\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^)\s]+)\)|<https?:\/\/[^>\s]+>|https?:\/\/[^\s)<>]+)/g;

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
    else if (t.startsWith('<http')) { const u = t.slice(1, -1); out.push(<a key={k} href={u} target="_blank" rel="noreferrer noopener" className="break-all text-primary underline">{u}</a>); }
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
