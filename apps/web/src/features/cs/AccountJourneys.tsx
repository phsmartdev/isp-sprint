/** Aba Jornada da conta: a jornada do cliente dentro da própria conta (uma por contrato; escolhe quando há mais de uma). */
import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { fmtDate } from '../../lib/format';
import { EmptyState, ErrorState, LoadingRows } from '../../components/ui/primitives';

const JourneyBody = lazy(() => import('../../pages/cs/Journey').then((m) => ({ default: m.JourneyBody })));
type J = { id: string; templateName: string; status: string; startedAt: string; progress: number; done: number; total: number; late: number; contractId: string | null };

export function AccountJourneys({ contactId }: { contactId: string }) {
  const q = useQuery({ queryKey: ['cs-journeys', 'account', contactId], queryFn: () => api<{ items: J[] }>(`/cs/journeys?contactId=${contactId}`) });
  const [sel, setSel] = useState<string | null>(null);
  if (q.isLoading) return <LoadingRows rows={4} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data!.items;
  if (!items.length) return <EmptyState title="Nenhuma jornada nesta conta" description="A jornada começa quando a conta entra na etapa configurada do funil Sucesso do Cliente, ou pelo contrato (Iniciar jornada)." />;
  const cur = items.find((j) => j.id === sel) ?? items.find((j) => j.status === 'ativa') ?? items[0]!;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {items.length > 1 && items.map((j) => (
          <button key={j.id} type="button" aria-pressed={cur.id === j.id} onClick={() => setSel(j.id)}
            className={clsx('rounded-sm border px-2.5 py-1 text-xs font-semibold', cur.id === j.id ? 'border-primary bg-primary text-white' : 'border-line text-ink hover:bg-surface-2')}>
            {j.templateName} · {fmtDate(j.startedAt)} · {j.done}/{j.total}{j.late ? ` · ${j.late} atrasado(s)` : ''}
          </button>
        ))}
        <Link className="ml-auto text-xs font-semibold text-primary hover:underline" to="/sucesso?t=jornadas">Todas as jornadas</Link>
      </div>
      <Suspense fallback={<LoadingRows rows={6} />}><JourneyBody key={cur.id} id={cur.id} embedded /></Suspense>
    </div>
  );
}
