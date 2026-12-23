import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { useAuth } from '../../../auth/AuthProvider';

/** Peças que dependem de mim: para aprovar e as minhas que voltaram para ajustes. Fica no menu, sem precisar abrir a tela. */
export function usePendingPieces() {
  const { me, can, feature } = useAuth(), on = !!me && can('campanhas') && feature('marketing.studio');
  const q = useQuery({ queryKey: ['marketing', 'studio', me?.user.id, 'pending'], queryFn: () => api<{ approve: number; adjust: number }>('/marketing/studio/pending'), enabled: on, refetchInterval: 60_000, retry: false });
  return on && q.data ? q.data.approve + q.data.adjust : 0;
}
