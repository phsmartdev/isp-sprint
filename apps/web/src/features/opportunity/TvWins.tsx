/**
 * Modo TV: comemora na tela cada venda fechada pelo time (o mesmo parabéns da tela de Oportunidades).
 * Pergunta ao servidor a cada 20 s pelas vendas fechadas desde que a TV entrou e mostra uma por vez.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../../lib/api';
import { OutcomeCelebration, type Outcome } from './Outcome';

type Win = { id: string; title: string; ownerName: string; wonAt: string };

export function TvWinCelebrations({ container }: { container: HTMLElement | null }) {
  const [since] = useState(() => new Date().toISOString());
  const seen = useRef(new Set<string>());
  const [queue, setQueue] = useState<NonNullable<Outcome>[]>([]);
  const q = useQuery({
    queryKey: ['tv', 'recent-wins', since],
    queryFn: () => api<{ items: Win[] }>(`/opportunities/recent-wins${qs({ since })}`),
    refetchInterval: 20_000,
    refetchIntervalInBackground: true,
    retry: false,
  });
  useEffect(() => {
    const fresh = (q.data?.items ?? []).filter((w) => !seen.current.has(w.id));
    if (!fresh.length) return;
    fresh.forEach((w) => seen.current.add(w.id));
    setQueue((cur) => [...cur, ...fresh.map((w) => ({ kind: 'won' as const, who: w.ownerName.split(' ')[0] || 'time', deal: w.title, oppId: w.id }))]);
  }, [q.data]);
  const close = useCallback(() => setQueue((cur) => cur.slice(1)), []);
  return <OutcomeCelebration outcome={queue[0] ?? null} onClose={close} container={container} />;
}
