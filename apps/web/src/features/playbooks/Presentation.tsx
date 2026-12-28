/**
 * Modo apresentação dos Playbooks: um capítulo por vez num palco 16:9 em tela cheia, com índice,
 * teclado (← → para navegar, Esc para sair), progresso e retomada do último capítulo. No celular, ocupa a tela toda.
 */
import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { ArrowLeft, ArrowRight, List, X } from 'lucide-react';
import type { Block } from '@isp/domain';
import { BlockView } from './blocks';

type Section = { id: string; title: string; start: number; end: number };
export function PlaybookPresentation({ title, blocks, sections, start, done, onSection, onClose }: {
  title: string; blocks: Block[]; sections: Section[]; start: number; done: string[];
  /** capítulo aberto (para retomar) e capítulo vencido (para o progresso) */
  onSection: (sid: string, finished: string | null) => void; onClose: () => void;
}) {
  const [at, setAt] = useState(Math.min(Math.max(0, start), sections.length - 1)), [index, setIndex] = useState(false);
  const root = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null);
  const go = (n: number) => {
    if (n < 0 || n >= sections.length || n === at) return;
    onSection(sections[n]!.id, n > at ? sections[at]!.id : null);
    setAt(n); setIndex(false);
    stage.current?.scrollTo({ top: 0 });
  };
  useEffect(() => {
    root.current?.focus();
    // tela cheia é conforto, não requisito: se o navegador recusar, segue no palco
    root.current?.requestFullscreen?.().catch(() => undefined);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined); };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); go(at + 1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(at - 1); }
      else if (e.key === 'Escape') { e.preventDefault(); if (index) setIndex(false); else onClose(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const s = sections[at]!, pct = Math.round(((at + 1) / sections.length) * 100);
  return (
    <div ref={root} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Apresentação: ${title}`} className="fixed inset-0 z-[60] flex flex-col bg-navy text-white outline-none">
      <header className="flex items-center gap-3 px-4 py-3 sm:px-6">
        <p className="min-w-0 flex-1 truncate font-display text-sm font-bold uppercase tracking-wide">{title}</p>
        <p className="num text-sm text-white/80" aria-live="polite">Capítulo {at + 1} de {sections.length}</p>
        <button type="button" aria-expanded={index} aria-label="Índice dos capítulos" onClick={() => setIndex(!index)} className="inline-flex h-9 items-center gap-1.5 border border-white/25 px-3 text-sm font-semibold hover:bg-white/10"><List size={16} aria-hidden /><span className="hidden sm:inline">Índice</span></button>
        <button type="button" aria-label="Sair da apresentação (Esc)" onClick={onClose} className="inline-flex h-9 w-9 items-center justify-center border border-white/25 hover:bg-white/10"><X size={16} aria-hidden /></button>
      </header>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-0 sm:px-6">
        {index && (
          <nav aria-label="Capítulos" className="absolute right-4 top-0 z-10 max-h-full w-[min(360px,calc(100%-2rem))] overflow-y-auto border border-line bg-surface text-ink shadow-lg sm:right-6">
            <ol>{sections.map((x, i) => <li key={x.id}><button type="button" onClick={() => go(i)} className={clsx('flex w-full items-start gap-2 border-b border-line px-4 py-2.5 text-left text-sm last:border-b-0 hover:bg-surface-2', i === at && 'bg-primary-soft font-semibold')}>
              <span className={clsx('num mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center text-[11px]', done.includes(x.id) ? 'bg-success text-white' : 'border border-line text-muted')}>{i + 1}</span>{x.title}
            </button></li>)}</ol>
          </nav>
        )}
        {/* palco 16:9 no computador; no celular, a tela toda */}
        <div ref={stage} key={s.id} className="h-full w-full overflow-y-auto bg-bg text-ink motion-safe:animate-[abmIn_300ms_ease-out] sm:aspect-video sm:h-auto sm:max-h-full sm:w-[min(100%,calc((100vh-9rem)*16/9))]">
          <div className="mx-auto max-w-5xl space-y-5 px-5 py-6 sm:px-10 sm:py-8">
            {blocks.slice(s.start, s.end).map((b) => <BlockView key={b.id} b={b} />)}
          </div>
        </div>
      </div>
      <footer className="px-4 pb-4 pt-3 sm:px-6">
        <div className="mb-3 h-1 bg-white/15" aria-hidden><div className="h-1 bg-lime transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${pct}%` }} /></div>
        <div className="flex items-center justify-between gap-3">
          <button type="button" disabled={at === 0} onClick={() => go(at - 1)} className="inline-flex h-10 items-center gap-2 border border-white/25 px-4 text-sm font-semibold hover:bg-white/10 disabled:opacity-40"><ArrowLeft size={16} aria-hidden />Anterior</button>
          <p className="hidden min-w-0 truncate text-sm text-white/80 sm:block">{s.title}</p>
          {at < sections.length - 1
            ? <button type="button" onClick={() => go(at + 1)} className="inline-flex h-10 items-center gap-2 bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover">Próximo<ArrowRight size={16} aria-hidden /></button>
            : <button type="button" onClick={() => { onSection(s.id, s.id); onClose(); }} className="inline-flex h-10 items-center gap-2 bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover">Concluir</button>}
        </div>
      </footer>
    </div>
  );
}
