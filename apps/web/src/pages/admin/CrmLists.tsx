/**
 * Listas do CRM cadastradas pela empresa (ADR-150): motivos de perda e medidas dos itens (ex.: UST).
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { ITEM_UNITS, ITEM_UNIT_LABELS } from '@isp/domain';
import { api } from '../../lib/api';
import { Button, Chip, ErrorState, Input, LoadingRows } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/overlay';

type Reason = { id: string; key: string; label: string; position: number; active: boolean; used: number };

export function AdminLossReasons() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'loss-reasons'], queryFn: () => api<{ items: Reason[] }>('/admin/loss-reasons') });
  const [label, setLabel] = useState('');
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null);
  const done = (r: { items: Reason[]; deactivated?: boolean }, msg?: string) => {
    qc.setQueryData(['admin', 'loss-reasons'], r); void qc.invalidateQueries({ queryKey: ['lookups'] });
    if (r.deactivated) toast({ tone: 'success', message: 'Motivo em uso: foi desativado (o histórico das oportunidades continua com ele).' });
    else if (msg) toast({ tone: 'success', message: msg });
  };
  const fail = (e: unknown) => toast({ tone: 'error', message: (e as Error).message });
  const create = useMutation({ mutationFn: () => api<{ items: Reason[] }>('/admin/loss-reasons', { method: 'POST', body: { label: label.trim() } }), onSuccess: (r) => { setLabel(''); done(r, 'Motivo cadastrado'); }, onError: fail });
  const patch = useMutation({ mutationFn: (b: { id: string; label?: string; active?: boolean; position?: number }) => api<{ items: Reason[] }>(`/admin/loss-reasons/${b.id}`, { method: 'PATCH', body: { label: b.label, active: b.active, position: b.position } }), onSuccess: (r) => { setEditing(null); done(r); }, onError: fail });
  const del = useMutation({ mutationFn: (id: string) => api<{ items: Reason[]; deactivated: boolean }>(`/admin/loss-reasons/${id}`, { method: 'DELETE' }), onSuccess: (r) => done(r, 'Motivo excluído'), onError: fail });
  const items = q.data?.items ?? [];
  // trocar de posição com o vizinho (a lista na perda segue esta ordem)
  const move = (i: number, d: -1 | 1) => { const a = items[i]!, b = items[i + d]!; patch.mutate({ id: a.id, position: b.position === a.position ? a.position + d : b.position }); if (b.position !== a.position) patch.mutate({ id: b.id, position: a.position }); };
  return (
    <section className="card p-5" aria-label="Motivos de perda">
      <h2 className="text-lg font-bold text-ink">Motivos de perda</h2>
      <p className="mb-4 text-sm text-muted">A lista que aparece ao marcar uma oportunidade como perdida. Motivo em uso não é apagado: ele é desativado e some da lista, mas o histórico e os relatórios continuam com ele.</p>
      <form className="mb-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (label.trim().length >= 2) create.mutate(); }}>
        <Input aria-label="Novo motivo de perda" className="max-w-sm" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} placeholder="Ex.: Prazo de instalação" />
        <Button type="submit" variant="primary" icon={<Plus className="h-4 w-4" />} loading={create.isPending} disabled={label.trim().length < 2}>Cadastrar</Button>
      </form>
      {q.isLoading ? <LoadingRows /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <ul className="divide-y divide-line border border-line">
          {items.map((r, i) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
              <span className="flex">
                <button type="button" className="p-1 text-muted hover:text-ink disabled:opacity-30" aria-label={`Subir ${r.label}`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></button>
                <button type="button" className="p-1 text-muted hover:text-ink disabled:opacity-30" aria-label={`Descer ${r.label}`} disabled={i === items.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></button>
              </span>
              {editing?.id === r.id
                ? <form className="flex min-w-0 flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); if (editing.label.trim().length >= 2) patch.mutate({ id: r.id, label: editing.label.trim() }); }}>
                    <Input aria-label={`Novo nome de ${r.label}`} className="h-9 min-w-0 flex-1" value={editing.label} maxLength={60} autoFocus onChange={(e) => setEditing({ id: r.id, label: e.target.value })} />
                    <Button size="sm" type="submit" variant="primary">Salvar</Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancelar</Button>
                  </form>
                : <button type="button" className={clsx('min-w-0 flex-1 text-left font-medium', r.active ? 'text-ink' : 'text-muted line-through')} title="Renomear" onClick={() => setEditing({ id: r.id, label: r.label })}>{r.label}</button>}
              {r.used > 0 && <Chip tone="neutral">{r.used} oportunidade(s)</Chip>}
              <label className="flex items-center gap-2 text-sm text-muted"><input type="checkbox" checked={r.active} onChange={() => patch.mutate({ id: r.id, active: !r.active })} />Ativo</label>
              <button type="button" className="p-1.5 text-danger hover:bg-danger-soft" aria-label={`Excluir ${r.label}`} title={r.used ? 'Em uso: será desativado' : 'Excluir'} onClick={() => del.mutate(r.id)}><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type Unit = { id: string; label: string; description: string | null };

export function AdminItemUnits() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'item-units'], queryFn: () => api<{ items: Unit[] }>('/admin/item-units') });
  const [f, setF] = useState({ label: '', description: '' });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['admin', 'item-units'] }); void qc.invalidateQueries({ queryKey: ['lookups'] }); };
  const create = useMutation({ mutationFn: () => api('/item-units', { method: 'POST', body: { label: f.label.trim(), description: f.description.trim() || null } }), onSuccess: () => { setF({ label: '', description: '' }); refresh(); toast({ tone: 'success', message: 'Medida cadastrada' }); }, onError: (e) => toast({ tone: 'error', message: (e as Error).message }) });
  const del = useMutation({ mutationFn: (id: string) => api(`/admin/item-units/${id}`, { method: 'DELETE' }), onSuccess: refresh, onError: (e) => toast({ tone: 'error', message: (e as Error).message }) });
  return (
    <section className="card p-5" aria-label="Medidas dos itens">
      <h2 className="text-lg font-bold text-ink">Medidas dos itens</h2>
      <p className="mb-4 text-sm text-muted">Além de {ITEM_UNITS.map((u) => ITEM_UNIT_LABELS[u]).join(', ')}, as medidas que os contratos usam, como UST (Unidade de Serviço Técnico). Aparecem na coluna Medida dos produtos da proposta. Quem lança produtos também pode cadastrar uma medida na hora.</p>
      <form className="mb-4 grid gap-2 sm:grid-cols-[10rem_1fr_auto]" onSubmit={(e) => { e.preventDefault(); if (f.label.trim()) create.mutate(); }}>
        <Input aria-label="Sigla da medida" value={f.label} maxLength={20} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="Ex.: UST" />
        <Input aria-label="Descrição da medida" value={f.description} maxLength={120} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Ex.: Unidade de Serviço Técnico" />
        <Button type="submit" variant="primary" icon={<Plus className="h-4 w-4" />} loading={create.isPending} disabled={!f.label.trim()}>Cadastrar</Button>
      </form>
      {q.isLoading ? <LoadingRows /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data?.items.length ? <p className="text-sm text-muted">Nenhuma medida própria ainda.</p> : (
        <ul className="divide-y divide-line border border-line">
          {q.data.items.map((u) => (
            <li key={u.id} className="flex items-center gap-3 px-4 py-2.5">
              <span className="num w-24 shrink-0 font-bold text-ink">{u.label}</span>
              <span className="min-w-0 flex-1 text-sm text-muted">{u.description ?? '—'}</span>
              <button type="button" className="p-1.5 text-danger hover:bg-danger-soft" aria-label={`Tirar ${u.label} da lista`} onClick={() => del.mutate(u.id)}><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
