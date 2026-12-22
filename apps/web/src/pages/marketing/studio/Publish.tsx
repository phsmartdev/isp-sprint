import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Eye, Globe } from 'lucide-react';
import { api } from '../../../lib/api';
import { fmtDateTime } from '../../../lib/format';
import { Button, Chip } from '../../../components/ui/primitives';
import { Modal } from '../../../components/ui/overlay';
import { PORTALS, publicationState, type PortalTarget, type Publication } from './shared';

/** Mostra a página exatamente como o pacote de publicação a monta: só o que já foi liberado. */
export function PortalPreview({ target, onClose }: { target: PortalTarget | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['marketing', 'portal-preview', target], enabled: !!target, gcTime: 0, retry: false, queryFn: () => api<{ html: string }>('/marketing/studio/portal-preview?target=' + target) });
  if (!target) return null;
  return <Modal open onClose={onClose} size={target === 'bio-public' ? 'md' : 'full'} title={`Prévia · ${PORTALS[target].title}`}>
    {q.isError ? <p role="alert" className="p-5 text-danger-text">{q.error.message}</p> : q.data ? <iframe title={`Prévia · ${PORTALS[target].title}`} sandbox="" srcDoc={q.data.html} className={target === 'bio-public' ? 'h-[72vh] w-full border border-line' : 'block h-full min-h-[70vh] w-full border-0'} /> : <p className="p-5 text-muted">Montando a página…</p>}
  </Modal>;
}

export function PublishPanel({ target, publication, canPublish, released, pending, onPublish, onPreview }: { target: PortalTarget; publication?: Publication; canPublish: boolean; released: number; pending: boolean; onPublish: () => void; onPreview: () => void }) {
  const [sure, setSure] = useState(false); const p = PORTALS[target], state = publicationState(publication, target), t = publication?.targets.find((x) => x.target === target);
  return <div className="space-y-4 text-sm text-text">
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3"><div><dt className="text-muted">Situação</dt><dd className="mt-1"><Chip tone={state.live ? 'green' : 'neutral'} className="!whitespace-normal">{state.label}</Chip></dd></div><div><dt className="text-muted">Itens liberados</dt><dd className="num mt-1 text-lg font-bold text-ink">{released}</dd></div><div><dt className="text-muted">Última entrega</dt><dd className="mt-1 text-ink">{t?.lastDeliveryAt ? fmtDateTime(t.lastDeliveryAt) : 'Nunca'}</dd></div></dl>
    <p>Endereço previsto: <b className="break-all text-ink">{p.url}</b></p>
    {!publication?.configured && canPublish && <p className="bg-warning-soft p-3 text-ink">A página ainda não está na internet: falta ativar o servidor externo isolado. Até lá, tudo pode ser preparado, aprovado e conferido na prévia.</p>}
    <p>Só entram revisões liberadas. Depois da primeira publicação, novas liberações e revogações atualizam a página sozinhas.</p>
    {canPublish && <label className="flex items-start gap-2 text-ink"><input type="checkbox" className="mt-1" checked={sure} disabled={!publication?.configured} onChange={(e) => setSure(e.target.checked)} />Confirmo a publicação para {p.audience === 'externo' ? 'o público externo' : 'os colaboradores'}.</label>}
    <div className="flex flex-wrap gap-2"><Button icon={<Eye size={17} />} onClick={onPreview}>Ver prévia</Button>{canPublish ? <Button variant="primary" icon={<Globe size={17} />} disabled={!sure || !publication?.configured} loading={pending} onClick={() => { onPublish(); setSure(false); }}>Publicar</Button> : <p className="self-center text-muted">Publicar exige acesso total de Marketing.</p>}</div>
  </div>;
}
