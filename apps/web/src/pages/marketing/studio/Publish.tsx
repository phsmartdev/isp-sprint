import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { Modal } from '../../../components/ui/overlay';
import { PORTALS, type PortalTarget } from './shared';

/** Mostra a página como ela é entregue ao visitante: só o que já foi liberado. */
export function PortalPreview({ target, onClose }: { target: PortalTarget | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['marketing', 'portal-preview', target], enabled: !!target, gcTime: 0, retry: false, queryFn: () => api<{ html: string }>('/marketing/studio/portal-preview?target=' + target) });
  if (!target) return null;
  return <Modal open onClose={onClose} size={target === 'bio-public' ? 'md' : 'full'} title={`Prévia · ${PORTALS[target].title}`}>
    {q.isError ? <p role="alert" className="p-5 text-danger-text">{q.error.message}</p> : q.data ? <iframe title={`Prévia · ${PORTALS[target].title}`} sandbox="" srcDoc={q.data.html} className={target === 'bio-public' ? 'h-[72vh] w-full border border-line' : 'block h-full min-h-[70vh] w-full border-0'} /> : <p className="p-5 text-muted">Montando a página…</p>}
  </Modal>;
}
