/** Peças da visão mobile (ADR-148): cartão, estado do dado, linha de exceção. Toque mínimo de 44 px. */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { ChevronRight, RefreshCw } from 'lucide-react';
import { fmtDateTime } from '../lib/format';
import { ApiError } from '../lib/api';

export type Block<T> = { state: 'loading' } | { state: 'available' | 'stale'; data: T; note?: string } | { state: 'unavailable'; note: string; retry?: () => void } | { state: 'restricted' };

/** Converte uma consulta do React Query no estado do bloco: sem permissão (403) vira "restrito", nunca zero. */
export function blockOf<T>(q: { isLoading: boolean; isError: boolean; error: unknown; data?: T; refetch: () => unknown }, stale?: (d: T) => string | null, unavailable?: (d: T) => string | null): Block<T> {
  if (q.isLoading) return { state: 'loading' };
  if (q.isError) {
    const e = q.error;
    if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return { state: 'restricted' };
    return { state: 'unavailable', note: 'Não foi possível carregar agora.', retry: () => void q.refetch() };
  }
  const off = unavailable && q.data !== undefined ? unavailable(q.data) : null;
  if (off) return { state: 'unavailable', note: off };
  const note = stale && q.data !== undefined ? stale(q.data) : null;
  return note ? { state: 'stale', data: q.data as T, note } : { state: 'available', data: q.data as T };
}

export function Card({ title, source, updatedAt, children, className, action }: { title: string; source?: string; updatedAt?: string | Date | null; children: ReactNode; className?: string; action?: ReactNode }) {
  return (
    <section aria-label={title} className={clsx('border border-line bg-surface p-4', className)}>
      <div className="mb-2 flex items-start justify-between gap-2">
        <h2 className="text-sm font-bold uppercase tracking-wide text-muted">{title}</h2>
        {action}
      </div>
      {children}
      {(source || updatedAt) && <p className="mt-3 text-xs text-faint">{source ? `Fonte: ${source}` : ''}{source && updatedAt ? ' · ' : ''}{updatedAt ? `atualizado ${fmtDateTime(updatedAt)}` : ''}</p>}
    </section>
  );
}

/** Mostra o conteúdo só quando há dado; estados explícitos para carregando, indisponível, desatualizado e restrito. */
export function BlockView<T>({ b, children, empty }: { b: Block<T>; children: (d: T) => ReactNode; empty?: string }) {
  if (b.state === 'loading') return <div className="space-y-2" aria-busy="true" aria-label="Carregando"><div className="h-5 w-2/3 animate-pulse bg-surface-2" /><div className="h-5 w-1/2 animate-pulse bg-surface-2" /></div>;
  if (b.state === 'restricted') return <p className="text-sm text-muted">{empty ?? 'Fora do seu acesso no RevOps.'}</p>;
  if (b.state === 'unavailable') return <div className="flex flex-wrap items-center gap-3 text-sm text-warning-text"><span>Indisponível: {b.note}</span>{b.retry && <button type="button" onClick={b.retry} className="inline-flex min-h-11 items-center gap-1 border border-line px-3 font-semibold text-ink"><RefreshCw className="h-4 w-4" aria-hidden />Tentar de novo</button>}</div>;
  return <>{b.state === 'stale' && <p className="mb-2 border-l-4 border-warning bg-warning-soft px-2 py-1 text-xs font-semibold text-warning-text">Desatualizado: {b.note}</p>}{children(b.data)}</>;
}

export const Metric = ({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'ok' | 'warn' | 'bad' }) => (
  <div className="min-w-0">
    <p className="text-xs text-muted">{label}</p>
    <p className={clsx('num break-words font-extrabold leading-tight', typeof value === 'string' && value.length > 9 ? 'text-lg' : 'text-2xl', tone === 'ok' ? 'text-success-text' : tone === 'warn' ? 'text-warning-text' : tone === 'bad' ? 'text-danger-text' : 'text-ink')}>{value}</p>
    {hint && <p className="text-xs text-muted">{hint}</p>}
  </div>
);

export type Exception = { key: string; origin: string; ref: string; reason: string; owner: string | null; due: string | null; impact?: string | null; next?: string | null; to: string; external?: boolean; weight: number };

export function ExceptionRow({ x }: { x: Exception }) {
  const inner = (
    <>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">{x.origin} · {x.ref}</p>
        <p className="font-semibold text-ink">{x.reason}</p>
        <p className="text-xs text-text">Responsável: {x.owner ?? <b className="text-danger-text">sem responsável</b>}{x.due ? ` · prazo ${x.due}` : ''}</p>
        {x.impact && <p className="text-xs text-text">Impacto: {x.impact}</p>}
        {x.next && <p className="text-xs text-text">Próximo passo: {x.next}</p>}
      </div>
      <ChevronRight className="h-5 w-5 shrink-0 text-faint" aria-hidden />
    </>
  );
  const cls = 'flex min-h-11 items-center gap-3 py-3';
  return <li className="border-t border-line first:border-t-0">{x.external ? <a href={x.to} className={cls}>{inner}</a> : <Link to={x.to} className={cls}>{inner}</Link>}</li>;
}

export const pctText = (v: number | null | undefined) => (v == null || Number.isNaN(v) ? 'N/D' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
