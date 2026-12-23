import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { RISKS, SENTIMENTS, type MentionCategory, type MentionState, type MktPriority, type Relevance, type Risk, type Sentiment, type SourceKind, type TermScope } from '@isp/domain';
import { show } from '../studio/Chart';
import { br, Tag, type Activity, type CardLink, type Range, type Tone } from '../seo/parts';

export const REP_API = '/marketing/digital/reputacao', REP_KEY = ['marketing', 'reputacao'];
export type Base = { year: number; seeded: boolean; brands: { brand: string; scope: TermScope }[]; rivals: { name: string; segment: string }[]; topics: string[]; sources: { active: number; working: number; failing: number; collecting: boolean }; social: boolean; lastAt: string | null; since: string | null; people: { id: string; name: string }[] };
export type Filters = Range & { brand: string; source: string; compare: 'anterior' | 'ano'; category: string; topic: string };
export type RepActivity = { kind: 'mencao' | 'alerta'; id: string } & Activity;
export type Ctx = { base: Base; filters: Filters; canEdit: boolean; canConfigure: boolean; act: (a: RepActivity) => void; go: (tab: string, extra?: Record<string, string>) => void };
export type Mention = { id: string; brand: string; scope: TermScope; day: string; kind: SourceKind; sourceName: string; title: string; url: string | null; foundAt: string; publishedAt: string | null; excerpt: string; terms: string[]; sentiment: Sentiment; relevance: Relevance; category: MentionCategory; risk: Risk; state: MentionState; ownerId: string | null; owner: string | null; topic: string | null; reviewed: boolean; copies: number; link: CardLink };
export const SOURCES = [['imprensa', 'Imprensa'], ['governo', 'Governo'], ['redes', 'Redes sociais'], ['web', 'Blogs e busca']] as const;
const S: Record<Sentiment, Tone> = { positivo: 'green', neutro: 'blue', negativo: 'red', indeterminado: 'gray' }, R: Record<Risk, Tone> = { critico: 'red', alto: 'orange', medio: 'blue', baixo: 'gray', sem_risco: 'gray', indeterminado: 'gray' };
export const Mood = ({ v }: { v: Sentiment }) => <Tag tone={S[v]}>{SENTIMENTS[v]}</Tag>;
export const RiskTag = ({ v }: { v: Risk }) => <Tag tone={R[v]}>{['critico', 'alto', 'medio', 'baixo'].includes(v) ? `Risco ${RISKS[v].toLowerCase()}` : v === 'indeterminado' ? 'Risco a revisar' : RISKS[v]}</Tag>;
/** Data e hora de Brasília, do jeito curto. */
export const stamp = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Maceio', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
export const ago = (day: string) => { const n = Math.round((Date.parse(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Maceio' })) - Date.parse(day)) / 86400000); return n <= 0 ? 'hoje' : n === 1 ? 'ontem' : n < 30 ? `há ${n} dias` : br(day); };
/** Destaca o termo que trouxe a menção. O texto vem de fora e entra sempre como texto, nunca como HTML. */
export function Quote({ text, terms, className }: { text: string; terms: string[]; className?: string }) {
  const list = terms.filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s-]+/g, '[\\s-]+')).sort((a, b) => b.length - a.length); if (!list.length) return <span className={clsx('block', className)}>“{text}”</span>;
  return <span className={clsx('block', className)}>“{text.split(new RegExp(`(${list.join('|')})`, 'gi')).map((p, i) => (i % 2 ? <b key={i} className="font-semibold text-ink">{p}</b> : p))}”</span>;
}
export const asActivity = (m: Pick<Mention, 'id' | 'title' | 'excerpt' | 'sourceName' | 'url' | 'day' | 'risk' | 'brand'>): RepActivity => ({ kind: 'mencao', id: m.id, key: m.id, title: `Tratar menção: ${m.title}`.slice(0, 200), briefing: `${m.sourceName}, ${br(m.day)}. Marca: ${m.brand}.\n"${m.excerpt}"${m.url ? `\n\n${m.url}` : ''}\n\nPronto quando: a resposta estiver definida e a menção marcada como tratada.`, priority: (m.risk === 'critico' ? 'critica' : m.risk === 'alto' ? 'alta' : 'media') as MktPriority });

const COLORS = ['', '#D9720B', '#6F7D8B', '#A9B4BE', '#2F8F83'];
/** Participação de cada marca ao longo do tempo. Uma escala só, em porcentagem. */
export function Shares({ data }: { data: { brand: string; points: { date: string; value: number | null }[] }[] }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(600), [at, setAt] = useState<number | null>(null), H = 210, L = 42, Rr = 12, T = 12, B = 24, n = data[0]?.points.length ?? 0;
  useEffect(() => { const el = box.current; if (!el || typeof ResizeObserver === 'undefined') return; const o = new ResizeObserver(([e]) => setW(Math.max(240, e!.contentRect.width))); o.observe(el); return () => o.disconnect(); }, []);
  const vals = data.flatMap((d) => d.points.map((p) => p.value).filter((v): v is number => v !== null)); if (!vals.length) return <p className="py-16 text-center text-sm text-muted">O gráfico aparece quando houver menções para comparar.</p>;
  const hi = Math.max(...vals), step = hi > 60 ? 25 : hi > 30 ? 20 : 10, top = Math.min(100, Math.ceil(hi / step) * step) || 10, iw = w - L - Rr, ih = H - T - B, x = (i: number) => L + (n > 1 ? (iw * i) / (n - 1) : iw / 2), y = (v: number) => T + ih - (ih * v) / top, every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 62)))), ticks: number[] = []; for (let v = 0; v <= top; v += step) ticks.push(v);
  const path = (pts: { value: number | null }[]) => { let d = '', pen = false; pts.forEach((p, i) => { if (p.value === null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`; pen = true; }); return d; }, move = (cx: number) => { const r = box.current!.getBoundingClientRect(); setAt(Math.max(0, Math.min(n - 1, Math.round(((cx - r.left - L) / iw) * (n - 1))))); };
  return <div><div ref={box} className="relative" onMouseMove={(e) => move(e.clientX)} onMouseLeave={() => setAt(null)} onTouchStart={(e) => move(e.touches[0]!.clientX)}><svg width={w} height={H} role="img" className="block" aria-label={'Participação por período. ' + data.map((d) => `${d.brand}: ${show(d.points.filter((p) => p.value !== null).at(-1)?.value, 'pct')}`).join('. ')}>
    {ticks.map((t) => <g key={t}><line x1={L} x2={w - Rr} y1={y(t)} y2={y(t)} className="stroke-line" /><text x={L - 7} y={y(t) + 4} textAnchor="end" className="fill-muted text-[11px]">{t}%</text></g>)}{data[0]!.points.map((p, i) => i % every === 0 && <text key={p.date} x={x(i)} y={H - 6} textAnchor={i && x(i) > w - Rr - 16 ? 'end' : 'middle'} className="fill-muted text-[11px]">{p.date.slice(8)}/{p.date.slice(5, 7)}</text>)}{at !== null && <line x1={x(at)} x2={x(at)} y1={T} y2={T + ih} className="stroke-line-strong" />}
    {data.map((d, s) => <g key={d.brand} className={s === 0 ? 'text-primary' : undefined} style={s ? { color: COLORS[s] } : undefined}><path d={path(d.points)} fill="none" stroke="currentColor" strokeWidth={s ? 2 : 2.5} strokeLinejoin="round" />{d.points.map((p, i) => p.value !== null && ((d.points[i - 1]?.value ?? null) === null && (d.points[i + 1]?.value ?? null) === null || i === at) && <circle key={i} cx={x(i)} cy={y(p.value)} r={4} fill="currentColor" />)}</g>)}</svg>
    {at !== null && <div className="pointer-events-none absolute top-1 z-10 border border-line bg-surface px-2.5 py-1.5 text-xs shadow-overlay" style={x(at) > w / 2 ? { right: w - x(at) + 10 } : { left: x(at) + 10 }}><span className="text-muted">A partir de {br(data[0]!.points[at]!.date)}</span>{data.map((d) => <p key={d.brand} className="num flex justify-between gap-3"><span>{d.brand}</span><b className="text-ink">{d.points[at]!.value === null ? '—' : show(Math.round(d.points[at]!.value!)) + '%'}</b></p>)}</div>}</div>
    <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">{data.map((d, s) => <span key={d.brand}><b className={clsx(s === 0 && 'text-primary-text')} style={s ? { color: COLORS[s] } : undefined}>━</b> {d.brand}</span>)}</p></div>;
}
export const barColor = (i: number) => COLORS[i] ?? '#A9B4BE';
