import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, ExternalLink, Eye, Globe } from 'lucide-react';
import { api } from '../../../lib/api';
import { Button, Input } from '../../../components/ui/primitives';
import { Modal } from '../../../components/ui/overlay';
import { PORTALS, type PortalTarget, type StudioEntry } from './shared';
import { useCopy } from './AccessLinks';

/** Mostra a página como ela é entregue ao visitante: só o que já foi liberado. */
export function PortalPreview({ target, onClose }: { target: PortalTarget | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['marketing', 'portal-preview', target], enabled: !!target, gcTime: 0, retry: false, queryFn: () => api<{ html: string }>('/marketing/studio/portal-preview?target=' + target) });
  if (!target) return null;
  return <Modal open onClose={onClose} size={target === 'bio-public' ? 'md' : 'full'} title={`Prévia · ${PORTALS[target].title}`}>
    {q.isError ? <p role="alert" className="p-5 text-danger-text">{q.error.message}</p> : q.data ? <iframe title={`Prévia · ${PORTALS[target].title}`} sandbox="" srcDoc={q.data.html} className={target === 'bio-public' ? 'h-[72vh] w-full border border-line' : 'block h-full min-h-[70vh] w-full border-0'} /> : <p className="p-5 text-muted">Montando a página…</p>}
  </Modal>;
}

/** Publicação da Bio: libera o que é da própria pessoa, põe no ar e entrega o link para o Instagram. */
export function BioPublish({ rows, mine, live, url, canPublish, pending, error, onPublish, onUnpublish, onPreview }: { rows: StudioEntry[]; mine: (r: StudioEntry) => boolean; live: boolean; url: string; canPublish: boolean; pending: boolean; error: string; onPublish: (rows: StudioEntry[]) => void; onUnpublish: () => void; onPreview: () => void }) {
  const copy = useCopy(), [sure, setSure] = useState(false);
  const released = rows.filter((r) => r.state === 'liberado' && !r.hidden), waiting = rows.filter((r) => ['rascunho', 'revisao', 'aprovado'].includes(r.state)), ready = waiting.filter(mine), others = waiting.length - ready.length, nothing = !released.length && !ready.length;
  return <div className="space-y-4 text-sm text-text">
    {error && <p role="alert" className="bg-danger-soft p-3 text-danger-text">{error}</p>}
    {live && <div className="space-y-3 border border-line p-4"><p className="font-semibold text-ink">Link para o Instagram</p><div className="flex gap-2"><Input readOnly aria-label="Link da Bio" value={url} onFocus={(e) => e.target.select()} /><Button variant="primary" icon={<Copy size={17} />} onClick={() => void copy(url)}>Copiar</Button></div><p>No Instagram: Editar perfil › Links › Adicionar link externo, e cole.</p><a className="inline-flex items-center gap-2 font-semibold text-primary-text" href={url} target="_blank" rel="noopener noreferrer">Abrir a página<ExternalLink size={15} /></a></div>}
    <p><b className="num text-ink">{released.length}</b> {released.length === 1 ? 'bloco no ar ou pronto' : 'blocos no ar ou prontos'} para entrar.{others > 0 && ` ${others} ${others === 1 ? 'depende' : 'dependem'} da aprovação de outra pessoa.`}</p>
    {ready.length > 0 && <div className="bg-primary-soft p-3 text-ink"><p className="font-semibold">Falta liberar {ready.length === 1 ? 'este bloco seu' : 'estes blocos seus'}:</p><p>{ready.map((r) => r.title).join(', ')}</p></div>}
    {canPublish && !nothing && (ready.length > 0 || !live) && <label className="flex items-start gap-2 text-ink"><input type="checkbox" className="mt-1" checked={sure} onChange={(e) => setSure(e.target.checked)} />Conferi os textos, os links e os direitos de uso das imagens.</label>}
    {nothing && <p className="bg-warning-soft p-3 text-ink">Crie e salve pelo menos um bloco antes de publicar.</p>}
    <div className="flex flex-wrap gap-2">{canPublish ? <>{(ready.length > 0 || !live) && <Button variant="primary" icon={<Globe size={17} />} disabled={!sure || nothing} loading={pending} onClick={() => { onPublish(ready); setSure(false); }}>{ready.length ? 'Aprovar e publicar' : 'Publicar'}</Button>}<Button icon={<Eye size={17} />} onClick={onPreview}>Ver prévia</Button>{live && <Button disabled={pending} onClick={onUnpublish}>Tirar do ar</Button>}</> : <p className="text-muted">Publicar exige acesso total de Marketing.</p>}</div>
    {live && <p className="text-muted">Novas liberações, ordem e blocos ocultos atualizam a página sozinhos.</p>}
  </div>;
}
