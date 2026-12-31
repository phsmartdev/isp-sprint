/**
 * Quanto um chamado ou uma tarefa vale para a BK (ADR-149): busca de oportunidade, valor em jogo e vínculos.
 * Serve à web (Dados Planejados, tarefa) e ao RevOps Gestão no celular. Alvos de toque de 44 px.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Link2, Search, X } from 'lucide-react';
import { api, ApiError, qs } from '../../lib/api';
import { fmtBRL } from '../../lib/format';

export type Deal = { id: string; code: number; title: string; stage: string; stageLabel: string; valueCents: number | null; contactName: string | null; ownerName: string | null; lost: boolean };
export type DealSummary = { deals: Deal[]; hidden: number; count: number; valueCents: number | null };
type OppHit = { id: string; code: number; title: string; contactName: string; stage: string; valueCents: number | null };

/** "Vale R$ 12.000" para listas; nada quando não há vínculo. Valor oculto (sem ver financeiro) não vira zero. */
export function DealChip({ d, className }: { d: { count: number; valueCents: number | null; hidden?: number } | null | undefined; className?: string }) {
  if (!d || !d.count) return null;
  const text = d.valueCents == null ? 'valor oculto' : d.valueCents > 0 ? `vale ${fmtBRL(d.valueCents)}` : 'sem valor informado';
  return <span title={`${d.count} oportunidade(s) vinculada(s)`} className={clsx('inline-flex items-center gap-1 rounded-sm bg-primary-soft px-1.5 py-0.5 text-[11px] font-bold text-primary-text', className)}><Link2 className="h-3 w-3" aria-hidden />{text}</span>;
}

export function DealSearch({ onPick, exclude = [], busy }: { onPick: (o: OppHit) => void; exclude?: string[]; busy?: boolean }) {
  const [q, setQ] = useState('');
  const term = q.trim();
  const r = useQuery({
    queryKey: ['deal-search', term], enabled: term.length >= 2, retry: false, staleTime: 30_000,
    queryFn: () => api<{ items: OppHit[] }>(`/opportunities${qs({ q: term, status: 'todas', pageSize: 8, sort: 'updated_at' })}`),
  });
  const items = (r.data?.items ?? []).filter((o) => !exclude.includes(o.id));
  return (
    <div>
      <label className="relative block">
        <span className="sr-only">Buscar oportunidade</span>
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por cliente, título ou OP-123" className="min-h-11 w-full border border-line bg-bg pl-8 pr-2 text-base text-ink" autoComplete="off" />
      </label>
      {term.length >= 2 && (
        <ul className="mt-1 max-h-72 divide-y divide-line overflow-y-auto border border-line bg-surface" aria-label="Oportunidades encontradas">
          {r.isLoading && <li className="p-3 text-sm text-muted">Buscando…</li>}
          {r.isError && <li className="p-3 text-sm text-danger-text">{r.error instanceof ApiError && r.error.status === 403 ? 'Seu perfil não vê oportunidades.' : 'Não foi possível buscar agora.'}</li>}
          {!r.isLoading && !r.isError && !items.length && <li className="p-3 text-sm text-muted">Nenhuma oportunidade encontrada no seu acesso.</li>}
          {items.map((o) => (
            <li key={o.id}>
              <button type="button" disabled={busy} onClick={() => onPick(o)} className="flex min-h-11 w-full flex-col items-start px-3 py-2 text-left hover:bg-surface-2 disabled:opacity-50">
                <span className="text-sm font-semibold text-ink">OP-{o.code} · {o.title}</span>
                <span className="text-xs text-muted">{o.contactName} · {o.valueCents == null ? 'valor oculto' : fmtBRL(o.valueCents)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Lista de oportunidades vinculadas, com o total em jogo. */
export function DealList({ s, onRemove, removing, linkTo = (d) => `/opportunities/${d.id}` }: { s: DealSummary; onRemove?: (d: Deal) => void; removing?: string | null; linkTo?: (d: Deal) => string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs text-muted">Em jogo (oportunidades não perdidas)</p>
        <p className="num text-xl font-extrabold text-ink">{s.valueCents == null ? 'oculto' : fmtBRL(s.valueCents)}</p>
      </div>
      <ul className="mt-1 divide-y divide-line">
        {s.deals.map((d) => (
          <li key={d.id} className="flex items-center gap-2 py-2">
            <Link to={linkTo(d)} className="min-w-0 flex-1">
              <p className={clsx('truncate text-sm font-semibold', d.lost ? 'text-muted line-through' : 'text-ink')}>OP-{d.code} · {d.title}</p>
              <p className="text-xs text-muted">{d.stageLabel} · {d.valueCents == null ? 'valor oculto' : fmtBRL(d.valueCents)}{d.contactName ? ` · ${d.contactName}` : ''}</p>
            </Link>
            {onRemove && <button type="button" aria-label={`Desvincular OP-${d.code}`} disabled={removing === d.id} onClick={() => onRemove(d)} className="inline-flex h-11 w-11 shrink-0 items-center justify-center text-muted hover:text-danger-text disabled:opacity-50"><X className="h-4 w-4" /></button>}
          </li>
        ))}
      </ul>
      {s.hidden > 0 && <p className="mt-1 text-xs text-muted">+{s.hidden} oportunidade(s) fora do seu acesso (não somam aqui).</p>}
    </div>
  );
}

/** Painel do chamado da fila do GLPI: vínculos, total e "Vincular oportunidade". Nada vai ao GLPI. */
export function TicketDeals({ queueId, initial }: { queueId: string; initial?: DealSummary }) {
  const qc = useQueryClient();
  const key = ['ticket-deals', queueId];
  const q = useQuery({ queryKey: key, initialData: initial, retry: false, queryFn: () => api<DealSummary & { glpiId: number }>(`/chamados-fila/${queueId}/oportunidades`) });
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const done = (d: DealSummary) => { qc.setQueryData(key, d); setErr(null); void qc.invalidateQueries({ queryKey: ['gestao-mobile'] }); void qc.invalidateQueries({ queryKey: ['planned'] }); void qc.invalidateQueries({ queryKey: ['dados-planejados'] }); };
  const fail = (e: unknown) => setErr(e instanceof ApiError ? e.message : 'Sem conexão. Tente de novo.');
  const add = useMutation({ mutationFn: (opportunityId: string) => api<DealSummary>(`/chamados-fila/${queueId}/oportunidades`, { method: 'POST', body: { opportunityId } }), onSuccess: (d) => { done(d); setAdding(false); }, onError: fail });
  const rm = useMutation({ mutationFn: (opportunityId: string) => api<DealSummary>(`/chamados-fila/${queueId}/oportunidades/${opportunityId}`, { method: 'DELETE' }), onSuccess: done, onError: fail });
  const s = q.data;
  return (
    <div className="space-y-2">
      {q.isError && !s && <p className="text-sm text-warning-text">Não foi possível ler os vínculos agora.</p>}
      {s && (s.count ? <DealList s={s} onRemove={(d) => rm.mutate(d.id)} removing={rm.isPending ? rm.variables : null} /> : <p className="text-sm text-muted">Nenhuma oportunidade vinculada. Vincule para saber quanto este chamado vale para a BK.</p>)}
      {err && <p role="alert" className="text-sm font-semibold text-danger-text">{err}</p>}
      {adding
        ? <div className="space-y-2"><DealSearch busy={add.isPending} exclude={s?.deals.map((d) => d.id)} onPick={(o) => add.mutate(o.id)} /><button type="button" className="min-h-11 text-sm font-semibold text-muted" onClick={() => setAdding(false)}>Cancelar</button></div>
        : <button type="button" onClick={() => setAdding(true)} className="inline-flex min-h-11 items-center gap-1.5 border border-line px-3 text-sm font-semibold text-primary"><Link2 className="h-4 w-4" aria-hidden />Vincular oportunidade</button>}
      <p className="text-xs text-faint">Vínculo interno do RevOps: o cliente e o GLPI não veem.</p>
    </div>
  );
}
