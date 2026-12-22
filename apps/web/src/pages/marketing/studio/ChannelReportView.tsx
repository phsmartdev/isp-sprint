import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { api, qs } from '../../../lib/api';
import { Button } from '../../../components/ui/primitives';
import { Chart, Delta, show, type Fmt } from './Chart';

type Report = { channel: string; from: string; to: string; status: 'ready' | 'empty' | 'not_configured' | 'error'; message: string | null; kpis: { key: string; label: string; value: number | null; previous: number | null; format: Fmt; lowerIsBetter?: boolean; note: string }[]; series: { label: string; format: Fmt; points: { date: string; value: number }[] }[]; tables: { title: string; note?: string; columns: { label: string; format?: Fmt }[]; rows: (string | number | null)[][]; links?: (string | null)[] }[] };
const br = (d: string) => d.split('-').reverse().join('/');

export function ChannelReportView({ channel, from, to, profile, canConfigure }: { channel: string; from: string; to: string; profile?: string; canConfigure: boolean }) {
  const q = useQuery({ queryKey: ['marketing', 'channel-report', channel, from, to, profile], queryFn: () => api<Report>('/marketing/studio/channel-report' + qs({ channel, from, to, profile })), retry: false, placeholderData: (old) => (old?.channel === channel ? old : undefined) });
  const [which, setWhich] = useState(0), d = q.data, serie = d?.series[Math.min(which, d.series.length - 1)];
  if (q.isError) return <p role="alert" className="card p-4 text-sm text-danger-text">{q.error.message} <button type="button" className="font-semibold underline" onClick={() => void q.refetch()}>Tentar de novo</button></p>;
  if (!d) return <div className="skeleton h-40" aria-label="Carregando indicadores" />;
  const notice = d.message && <div className="card flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-ink"><p>{d.message}</p>{canConfigure && <Link className="font-semibold text-primary-text" to="/settings/integrations#social-integrations">Abrir integrações</Link>}</div>;
  if (!d.kpis.length) return <>{notice}</>;
  return <div className={clsx('space-y-3', q.isFetching && 'opacity-70')}>
    {notice}
    <div className={clsx('grid grid-cols-2 gap-3 md:grid-cols-3', d.kpis.length % 4 === 0 ? 'xl:grid-cols-4' : d.kpis.length === 6 ? 'xl:grid-cols-6' : 'xl:grid-cols-5')}>{d.kpis.map((k) => <div key={k.key} className="card p-3.5"><p className="text-[13px] leading-tight text-text">{k.label}</p><p className="num mt-1.5 text-2xl font-bold leading-tight text-ink">{show(k.value, k.format)}</p>{k.value !== null && k.previous !== null && <p className="mt-1"><Delta now={k.value} before={k.previous} lowerIsBetter={k.lowerIsBetter} points={['pct', 'pos'].includes(k.format)} suffix={k.format === 'pct' ? 'p.p. vs anterior' : k.format === 'pos' ? 'posições vs anterior' : 'vs anterior'} /></p>}<p className="mt-1 text-xs text-muted">{k.note}</p></div>)}</div>
    {serie && <section className="card p-4"><div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold text-ink">{serie.label}</h2>{d.series.length > 1 && <div className="flex gap-1">{d.series.map((s, i) => <Button key={s.label} size="sm" variant={s === serie ? 'primary' : 'secondary'} onClick={() => setWhich(i)}>{s.label.replace(/ \(.*/, '')}</Button>)}</div>}</div><Chart label={serie.label} format={serie.format} points={serie.points} /></section>}
    <div className="grid gap-3 xl:grid-cols-2">{d.tables.filter((t) => t.rows.length).map((t) => <section key={t.title} className="card p-4"><h2 className="font-bold text-ink">{t.title}</h2>{t.note && <p className="mt-0.5 text-xs text-muted">{t.note}</p>}<div className="scroll-thin mt-2 overflow-x-auto"><table className="w-full text-left text-[13px] text-ink"><thead className="bg-surface-2 text-xs text-muted"><tr>{t.columns.map((c, i) => <th key={c.label} className={clsx('px-2 py-1.5', i && c.format && 'text-right')}>{c.label}</th>)}</tr></thead><tbody className="divide-y divide-line">{t.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className={clsx('px-2 py-2', j ? 'num whitespace-nowrap' : 'max-w-[300px] truncate', j && t.columns[j]?.format && 'text-right')} title={j ? undefined : String(v ?? '')}>{!j && t.links?.[i] ? <a href={t.links[i]!} target="_blank" rel="noopener noreferrer" className="text-primary-text hover:underline">{v}</a> : typeof v === 'number' ? show(v, t.columns[j]?.format) : v ?? '—'}</td>)}</tr>)}</tbody></table></div></section>)}</div>
    <p className="text-xs text-muted">Período de {br(d.from)} a {br(d.to)}, comparado com o anterior de mesmo tamanho.{d.to !== to && ' O Google fecha os números de busca com três dias de atraso.'}</p>
  </div>;
}
