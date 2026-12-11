import { useLayoutEffect, useRef, type ReactNode } from 'react';

const VISIBLE_ROWS = 12;

export function ContractTableScroll({ label, resetKey, children }: { label: string; resetKey: string | boolean; children: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (viewport.current) viewport.current.scrollTop = 0;
  }, [resetKey]);

  useLayoutEffect(() => {
    const scroll = viewport.current;
    const table = scroll?.querySelector('table');
    const rows = table?.tBodies[0]?.rows;
    if (!scroll || !table || !rows || rows.length <= VISIBLE_ROWS) return;
    const lastVisibleRow = rows[VISIBLE_ROWS - 1]!;
    const resize = () => {
      const height = lastVisibleRow.getBoundingClientRect().bottom - table.getBoundingClientRect().top;
      scroll.style.maxHeight = `min(70vh, ${Math.ceil(height)}px)`;
    };
    resize();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    // O cabeçalho e as linhas mudam de altura conforme o conteúdo e a largura.
    for (const row of Array.from(table.rows).slice(0, VISIBLE_ROWS + 1)) observer?.observe(row);
    return () => {
      observer?.disconnect();
      scroll.style.maxHeight = '';
    };
  }, [children]);

  return <div ref={viewport} role="region" aria-label={label} tabIndex={0} className="max-h-[70vh] overflow-auto">{children}</div>;
}
