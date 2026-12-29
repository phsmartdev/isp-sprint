/**
 * Gráficos simples do Sucesso do Cliente, em SVG e com as cores do tema (claro e escuro).
 * Cada um leva rótulo de valor visível e descrição para leitor de tela; sem dado, quem chama mostra "indisponível".
 */
import clsx from 'clsx';

export type Bar = { label: string; value: number; tone?: 'primary' | 'muted' | 'danger' | 'warning' | 'success'; text?: string };
const FILL: Record<NonNullable<Bar['tone']>, string> = { primary: 'fill-primary', muted: 'fill-line-strong', danger: 'fill-danger', warning: 'fill-warning', success: 'fill-success' };

/** Barras horizontais: uma linha por categoria, valor no fim da barra. */
export function HBars({ items, ariaLabel }: { items: Bar[]; ariaLabel: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  const rowH = 30, w = 300, labelW = 128, barMax = w - labelW - 34;
  return (
    <svg viewBox={`0 0 ${w} ${items.length * rowH}`} width="100%" role="img" aria-label={`${ariaLabel}: ${items.map((i) => `${i.label} ${i.text ?? i.value}`).join(', ')}`}>
      {items.map((it, k) => {
        const y = k * rowH, bw = it.value ? Math.max(3, (it.value / max) * barMax) : 0;
        return (
          <g key={it.label}>
            <text x={0} y={y + 19} className="fill-text" fontSize={12}>{it.label.length > 20 ? `${it.label.slice(0, 19)}…` : it.label}</text>
            <rect x={labelW} y={y + 8} width={bw} height={14} className={FILL[it.tone ?? 'primary']} />
            <text x={labelW + bw + 6} y={y + 19} className="fill-ink" fontSize={12} fontWeight={700}>{it.text ?? it.value}</text>
          </g>
        );
      })}
    </svg>
  );
}

/** Anel de uma parte sobre o total, com o número no meio. */
export function Donut({ part, total, center, sub, ariaLabel }: { part: number; total: number; center: string; sub: string; ariaLabel: string }) {
  const r = 46, c = 2 * Math.PI * r, share = total ? Math.min(1, part / total) : 0;
  return (
    <svg viewBox="0 0 120 120" width={120} height={120} role="img" aria-label={ariaLabel} className="shrink-0">
      <circle cx={60} cy={60} r={r} fill="none" strokeWidth={16} className="stroke-surface-2" />
      {share > 0 && <circle cx={60} cy={60} r={r} fill="none" strokeWidth={16} className="stroke-primary" strokeDasharray={`${share * c} ${c}`} transform="rotate(-90 60 60)" />}
      <text x={60} y={60} textAnchor="middle" className="fill-ink" fontSize={18} fontWeight={700}>{center}</text>
      <text x={60} y={77} textAnchor="middle" className="fill-muted" fontSize={10}>{sub}</text>
    </svg>
  );
}

/** Colunas verticais com o valor em cima e o rótulo embaixo. */
export function Columns({ items, ariaLabel }: { items: Bar[]; ariaLabel: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  const w = 300, h = 170, base = 140, top = 22, slot = w / items.length, bw = Math.min(46, slot * 0.6);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label={`${ariaLabel}: ${items.map((i) => `${i.label} ${i.text ?? i.value}`).join(', ')}`}>
      <line x1={0} y1={base} x2={w} y2={base} className="stroke-line" />
      {items.map((it, k) => {
        const bh = it.value ? Math.max(2, (it.value / max) * (base - top)) : 2, x = k * slot + (slot - bw) / 2;
        return (
          <g key={it.label}>
            <rect x={x} y={base - bh} width={bw} height={bh} className={FILL[it.tone ?? 'primary']} />
            <text x={x + bw / 2} y={base - bh - 6} textAnchor="middle" className="fill-ink" fontSize={12} fontWeight={700}>{it.text ?? it.value}</text>
            <text x={x + bw / 2} y={base + 18} textAnchor="middle" className="fill-muted" fontSize={11}>{it.label}</text>
          </g>
        );
      })}
    </svg>
  );
}

export type StackKey = { key: string; label: string; className: string };
/** Colunas empilhadas por tipo, com "feitos de previstos" em cima de cada uma. */
export function StackedColumns({ cols, keys, ariaLabel }: { cols: { label: string; parts: Record<string, number>; planned: number }[]; keys: StackKey[]; ariaLabel: string }) {
  const totals = cols.map((c) => keys.reduce((a, k) => a + (c.parts[k.key] ?? 0), 0));
  const max = Math.max(1, ...totals, ...cols.map((c) => c.planned));
  const w = 620, h = 220, base = 190, top = 28, slot = w / Math.max(1, cols.length), bw = Math.min(70, slot * 0.55);
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-3 text-xs text-text">{keys.map((k) => <span key={k.key} className="flex items-center gap-1.5"><span className={clsx('inline-block h-2.5 w-2.5', k.className.replace('fill-', 'bg-'))} />{k.label}</span>)}</div>
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label={`${ariaLabel}: ${cols.map((c, i) => `${c.label}, ${totals[i]} feitos de ${c.planned} previstos`).join('; ')}`}>
        <line x1={0} y1={base} x2={w} y2={base} className="stroke-line" />
        {cols.map((c, i) => {
          const x = i * slot + (slot - bw) / 2;
          let y = base;
          return (
            <g key={c.label}>
              {keys.map((k) => {
                const v = c.parts[k.key] ?? 0; if (!v) return null;
                const hh = (v / max) * (base - top); y -= hh;
                return <rect key={k.key} x={x} y={y} width={bw} height={Math.max(1, hh - 1.5)} className={k.className} />;
              })}
              <text x={x + bw / 2} y={y - 7} textAnchor="middle" className="fill-ink" fontSize={13} fontWeight={700}>{c.planned ? `${totals[i]} de ${c.planned}` : totals[i]}</text>
              <text x={x + bw / 2} y={base + 18} textAnchor="middle" className="fill-muted" fontSize={12}>{c.label}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
