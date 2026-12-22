import { useEffect, useRef, useState } from 'react';

export type Fmt = 'int' | 'pct' | 'pos' | 'dec' | 'dur' | 'brl';
export function show(v: number | null | undefined, f: Fmt = 'int') {
  if (v == null || !Number.isFinite(v)) return '—';
  const n = (d: number, min = 0) => v.toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: min });
  if (f === 'brl') return (v / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: Math.abs(v) >= 1_000_000 ? 0 : 2 });
  if (f === 'pct') return n(2) + '%'; if (f === 'pos' || f === 'dec') return n(1, 1);
  if (f === 'dur') { const t = Math.round(v); return t >= 60 ? `${Math.floor(t / 60)} min ${String(t % 60).padStart(2, '0')} s` : `${t} s`; }
  return n(0);
}
const day = (d: string) => d.split('-').reverse().slice(0, 2).join('/');

/** Um indicador por gráfico, uma escala só. Passar o mouse ou tocar mostra o valor do dia. */
export function Chart({ points, format = 'int', kind = 'line', label, height = 190, previous }: { points: { date: string; value: number | null }[]; previous?: { date: string; value: number | null }[]; format?: Fmt; kind?: 'line' | 'bar'; label: string; height?: number }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(600), [at, setAt] = useState<number | null>(null);
  useEffect(() => { const el = box.current; if (!el || typeof ResizeObserver === 'undefined') return; const o = new ResizeObserver(([e]) => setW(Math.max(240, e!.contentRect.width))); o.observe(el); return () => o.disconnect(); }, []);
  const values = points.map((p) => p.value).filter((v): v is number => v !== null), old = (previous ?? []).slice(0, points.length), scale = [...values, ...old.map((p) => p.value).filter((v): v is number => v !== null)]; if (!values.length) return <p className="py-10 text-center text-sm text-muted">Sem dados no período.</p>;
  const hi = Math.max(...scale), lo = Math.min(...scale), zero = kind === 'bar' || hi === lo || lo < hi * 0.6, min = zero ? 0 : lo - (hi - lo || hi * 0.05 || 1) * 0.25, step = nice((hi - min) / 3 || 1), top = Math.ceil((hi - 1e-9) / step) * step || step, base = zero ? 0 : Math.floor(min / step) * step;
  const L = 8 + Math.max(...[top, base].map((v) => show(v, format).length)) * 7, R = 10, T = 12, B = 24, iw = w - L - R, ih = height - T - B, x = (i: number) => L + (kind === 'bar' ? (iw * (i + 0.5)) / points.length : points.length > 1 ? (iw * i) / (points.length - 1) : iw / 2), y = (v: number) => T + ih - (ih * (v - base)) / (top - base || 1);
  const ticks: number[] = []; for (let v = base; v <= top + step / 1e6; v += step) ticks.push(v); const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(iw / 62)))), bw = Math.min(24, Math.max(2, (iw / points.length) * 0.66));
  let path = '', pen = false; points.forEach((p, i) => { if (p.value === null) { pen = false; return; } path += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`; pen = true; });
  let past = ''; pen = false; old.forEach((p, i) => { if (p.value === null) { pen = false; return; } past += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`; pen = true; });
  const move = (cx: number) => { const r = box.current!.getBoundingClientRect(), p = (cx - r.left - L) / iw; setAt(Math.max(0, Math.min(points.length - 1, kind === 'bar' ? Math.floor(p * points.length) : Math.round(p * (points.length - 1))))); }, hit = at === null ? null : points[at] ?? null;
  return <div ref={box} className="relative" onMouseLeave={() => setAt(null)} onMouseMove={(e) => move(e.clientX)} onTouchStart={(e) => move(e.touches[0]!.clientX)}>
    <svg width={w} height={height} role="img" aria-label={`${label}: de ${show(values[0], format)} a ${show(values.at(-1), format)}, máximo ${show(Math.max(...values), format)}`} className="block text-primary">
      {ticks.map((t) => <g key={t}><line x1={L} x2={w - R} y1={y(t)} y2={y(t)} className="stroke-line" /><text x={L - 7} y={y(t) + 4} textAnchor="end" className="fill-muted text-[11px]">{show(t, format)}</text></g>)}
      {points.map((p, i) => (i % every === 0 ? <text key={p.date} x={x(i)} y={height - 6} textAnchor={i && kind === 'line' && x(i) > w - R - 16 ? 'end' : 'middle'} className="fill-muted text-[11px]">{day(p.date)}</text> : null))}
      {at !== null && kind === 'line' && <line x1={x(at)} x2={x(at)} y1={T} y2={T + ih} className="stroke-line-strong" />}
      {kind === 'bar' ? points.map((p, i) => p.value ? <rect key={p.date} x={x(i) - bw / 2} width={bw} y={y(p.value)} height={Math.max(1, y(0) - y(p.value))} fill="currentColor" opacity={at === null || at === i ? 1 : 0.45} /> : null)   : <>{past && <path d={past} fill="none" className="stroke-muted" opacity={0.7} strokeWidth={1.5} strokeDasharray="5 5" strokeLinejoin="round" />}<path d={path} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" />{points.map((p, i) => p.value !== null && (points[i - 1]?.value ?? null) === null && (points[i + 1]?.value ?? null) === null && <circle key={i} cx={x(i)} cy={y(p.value)} r={4} fill="currentColor" />)}</>}
      {hit?.value != null && kind === 'line' && <circle cx={x(at!)} cy={y(hit.value)} r={5} fill="currentColor" className="stroke-surface" strokeWidth={2} />}
    </svg>
    {hit && <div className="pointer-events-none absolute top-1 z-10 border border-line bg-surface px-2.5 py-1.5 text-xs shadow-overlay" style={x(at!) > w / 2 ? { right: w - x(at!) + 10 } : { left: x(at!) + 10 }}><span className="text-muted">{day(hit.date)}</span><b className="num block text-sm text-ink">{show(hit.value, format)}</b>{old[at!]?.value != null && <span className="num block text-muted">Antes: {show(old[at!]!.value, format)}</span>}</div>}
  </div>;
}
function nice(v: number) { const p = 10 ** Math.floor(Math.log10(v)), n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }

/** Variação contra o período anterior. A cor segue o que é bom para aquele número. */
export function Delta({ now, before, lowerIsBetter, neutral, points, suffix = 'vs anterior' }: { now: number | null; before: number | null; lowerIsBetter?: boolean; neutral?: boolean; points?: boolean; suffix?: string }) {
  if (now === null || before === null || (!points && !before)) return <span className="text-xs text-muted">Sem período anterior</span>;
  const d = points ? now - before : (100 * (now - before)) / Math.abs(before), flat = Math.abs(d) < (points ? 0.05 : 0.5), good = lowerIsBetter ? d < 0 : d > 0;
  return <span className="whitespace-nowrap text-xs text-muted"><b className={'num font-semibold ' + (flat || neutral ? 'text-ink' : good ? 'text-success-text' : 'text-danger-text')}>{d > 0 ? '+' : ''}{d.toLocaleString('pt-BR', { maximumFractionDigits: points ? 1 : 0 })}{points ? '' : '%'}</b> {suffix}</span>;
}
