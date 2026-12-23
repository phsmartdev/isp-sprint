import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { Button, Textarea } from '../../../components/ui/primitives';
import { Modal } from '../../../components/ui/overlay';
import { Filter, Tag } from '../seo/parts';
import { REP_API, REP_KEY } from './parts';

type Result = { url: string; ok: boolean; title: string | null; message: string };
const MAX = 10;
/** Cola os endereços que a equipe já conhece. O portal passa a ser acompanhado sozinho. */
export function AddLinks({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient(), [text, setText] = useState(''), urls = [...new Set(text.split(/[\s,;]+/).filter(Boolean))], send = useMutation({ mutationFn: () => api<{ items: Result[] }>(`${REP_API}/mencoes/links`, { method: 'POST', body: { urls } }), onSuccess: () => { setText(''); void qc.invalidateQueries({ queryKey: REP_KEY }); } }), done = send.data?.items;
  return <Modal open onClose={onClose} title="Adicionar por link" footer={<><Button onClick={onClose}>{done ? 'Fechar' : 'Cancelar'}</Button><Button variant="primary" loading={send.isPending} disabled={!urls.length || urls.length > MAX} onClick={() => send.mutate()}>Adicionar</Button></>}><div className="space-y-3 text-sm">
    <Filter label="Endereços das publicações"><Textarea rows={5} value={text} placeholder="https://portal.com.br/materia" onChange={(e) => setText(e.target.value)} /></Filter>
    <p className="text-xs text-muted">Um por linha, até {MAX} por vez. O RevOps lê a matéria, classifica e passa a acompanhar o portal, pesquisando também o arquivo dele.</p>
    {urls.length > MAX && <p role="alert" className="text-danger-text">São {urls.length} endereços. Envie até {MAX} por vez.</p>}{send.isError && <p role="alert" className="text-danger-text">{send.error.message}</p>}
    {done && <ul role="status" className="divide-y divide-line border border-line">{done.map((x) => <li key={x.url} className="flex items-start justify-between gap-3 p-3"><span className="min-w-0"><b className="block break-words font-semibold text-ink">{x.title ?? x.url}</b><span className="text-[13px] text-muted">{x.message}</span></span><Tag tone={x.ok ? 'green' : 'orange'}>{x.ok ? 'Certo' : 'Não entrou'}</Tag></li>)}</ul>}
  </div></Modal>;
}
