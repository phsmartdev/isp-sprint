/** Ações sensíveis por perfil: as mudanças ficam pendentes e são salvas juntas, com motivo e impacto. */
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { api } from '../../../lib/api';
import { Button, ErrorState, LoadingRows } from '../../../components/ui/primitives';
import { Modal, useToast } from '../../../components/ui/overlay';
import { errMsg } from '../../../features/contracts/shared';
import { MIN_NOTE, NoteField, PendingBar, People, shortLabel, useDirty, useRefreshPolicies } from './shared';

type Data = { actions: { key: string; label: string }[]; profiles: { key: string; label: string }[]; matrix: Record<string, Record<string, boolean>> };
type Edit = { profile: string; action: string; allowed: boolean };
type Who = Parameters<typeof People>[0]['who'];
export function Actions() {
  const toast = useToast(), refresh = useRefreshPolicies(), q = useQuery({ queryKey: ['admin', 'actions'], queryFn: () => api<Data>('/admin/actions') });
  const [edits, setEdits] = useState<Edit[]>([]), [review, setReview] = useState(false), [note, setNote] = useState('');
  useDirty(edits.length > 0);
  const impact = useQuery({ queryKey: ['admin', 'action-impact', edits], enabled: review && edits.length > 0, staleTime: 0, gcTime: 0, queryFn: () => api<{ evaluated: number; items: { action: string; label: string; lose: Who; gain: Who }[] }>('/admin/actions/impact', { method: 'POST', body: { changes: edits } }) });
  const save = useMutation({ mutationFn: () => api('/admin/actions/batch', { method: 'PUT', body: { changes: edits, note } }), onSuccess: () => { setEdits([]); setNote(''); setReview(false); refresh(); toast({ tone: 'success', message: 'Permissões atualizadas' }); }, onError: (e) => { toast({ tone: 'error', message: errMsg(e) }); void q.refetch(); } });
  if (q.isPending) return <div className="card"><LoadingRows rows={6} /></div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data, same = (e: Edit, p: string, a: string) => e.profile === p && e.action === a;
  const toggle = (profile: string, action: string, allowed: boolean) => setEdits((l) => { const rest = l.filter((e) => !same(e, profile, action)); return allowed === (d.matrix[profile]?.[action] ?? false) ? rest : [...rest, { profile, action, allowed }]; });
  return <div className="space-y-4" role="region" aria-label="Ações sensíveis por perfil"><div className="card overflow-hidden"><p className="p-4 text-sm text-muted">Quem tem mais de um perfil pode fazer o que qualquer um deles permitir. Sem "Ver valores financeiros", o servidor oculta os valores em R$ em telas, relatórios e indicadores e recusa as planilhas com valores.</p>
    <div className="scroll-thin overflow-x-auto"><table className="w-full min-w-[720px] text-sm"><thead className="bg-surface-2 text-xs text-muted"><tr><th scope="col" className="px-4 py-2.5 text-left font-medium">Ação</th>{d.profiles.map((p) => <th key={p.key} scope="col" className="w-[118px] px-2 py-2.5 text-center font-medium">{p.label}</th>)}</tr></thead>
      <tbody>{d.actions.map((a) => <tr key={a.key} className="border-t border-line"><th scope="row" className="px-4 py-3 text-left font-normal text-ink">{a.label}</th>{d.profiles.map((p) => { const e = edits.find((x) => same(x, p.key, a.key)); return <td key={p.key} className={clsx('px-2 py-3 text-center', e && 'bg-primary-soft')}><input type="checkbox" className="h-5 w-5 accent-primary" aria-label={`${a.label} para ${p.label}`} checked={e?.allowed ?? d.matrix[p.key]?.[a.key] ?? false} onChange={(x) => toggle(p.key, a.key, x.target.checked)} /></td>; })}</tr>)}</tbody></table></div></div>
    <PendingBar count={edits.length}><Button onClick={() => setEdits([])}>Desfazer</Button><Button variant="primary" onClick={() => setReview(true)}>Revisar e salvar</Button></PendingBar>
    {review && edits.length > 0 && <Modal open size="lg" onClose={() => setReview(false)} title="Revisar ações sensíveis" footer={<><Button onClick={() => setReview(false)}>Voltar</Button><Button variant="primary" disabled={note.trim().length < MIN_NOTE || !impact.data} loading={save.isPending} onClick={() => save.mutate()}>Salvar permissões</Button></>}><div className="space-y-4">
      <ul className="space-y-1 text-sm text-text">{edits.map((e) => <li key={e.profile + e.action}><b className="text-ink">{d.profiles.find((p) => p.key === e.profile)?.label}:</b> {e.allowed ? 'passa a poder' : 'deixa de poder'} {shortLabel(d.actions.find((a) => a.key === e.action)?.label ?? '').toLocaleLowerCase('pt-BR')}</li>)}</ul>
      {impact.isPending ? <LoadingRows rows={3} /> : impact.isError ? <ErrorState error={impact.error} onRetry={() => impact.refetch()} /> : impact.data.items.map((x) => <div key={x.action} className="space-y-2"><p className="text-sm font-semibold text-ink">{shortLabel(x.label)}</p>{x.lose.total + x.gain.total ? <div className="grid gap-3 sm:grid-cols-2"><People label="Deixam de poder" tone="lose" who={x.lose} /><People label="Passam a poder" tone="gain" who={x.gain} /></div> : <p className="text-sm text-muted">Ninguém muda: não há pessoas neste perfil ou outro perfil delas já decide.</p>}</div>)}
      <NoteField id="ac-note" value={note} onChange={setNote} /></div></Modal>}</div>;
}
