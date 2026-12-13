/**
 * Tarefas da conta no Sucesso do Cliente (Resumo da conta): tudo o que está em aberto para a conta — marcos da jornada,
 * acompanhamentos da cadência, revisão semestral do IPC e da Classe Estratégica e tarefas avulsas — com a criação rápida.
 * São as mesmas tarefas que o card da conta conta no Funil do Sucesso do Cliente.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api, qs } from '../../lib/api';
import type { Activity, Paged } from '../../lib/types';
import { useAuth } from '../../auth/AuthProvider';
import { Button, EmptyState, LoadingRows } from '../../components/ui/primitives';
import { Modal } from '../../components/ui/overlay';
import { ActivityRow } from '../ActivityRow';
import { ActivityComposer } from '../ActivityComposer';

export function AccountTasks({ contactId, cardId }: { contactId: string; /** card da conta no funil de CS: a tarefa nova fica nele também */ cardId?: string | null }) {
  const { can } = useAuth();
  const [view, setView] = useState<'abertas' | 'concluidas'>('abertas');
  const [adding, setAdding] = useState(false);
  const q = useQuery({
    queryKey: ['activities', 'contact', contactId, 'cs', view],
    enabled: can('atividades'),
    queryFn: () => api<Paged<Activity>>(`/activities${qs({ contactId, status: view, scope: can('atividades', 'equipe') ? 'equipe' : 'minhas', pageSize: 50 })}`),
  });
  if (!can('atividades')) return null;
  const items = q.data?.items ?? [];
  const late = view === 'abertas' ? items.filter((a) => a.dueAt && new Date(a.dueAt) < new Date()).length : 0;
  return (
    <section className="rounded-lg border border-line p-4" aria-label="Tarefas da conta">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="font-bold text-ink">Tarefas da conta</h3>
        {view === 'abertas' && !!q.data && <span className="text-sm text-muted">{q.data.total} em aberto{late ? <b className="ml-1 text-danger">· {late} atrasada(s)</b> : null}</span>}
        <span className="ml-auto flex flex-wrap gap-1">
          <Button size="sm" variant={view === 'abertas' ? 'primary' : 'ghost'} onClick={() => setView('abertas')}>Em aberto</Button>
          <Button size="sm" variant={view === 'concluidas' ? 'primary' : 'ghost'} onClick={() => setView('concluidas')}>Concluídas</Button>
          <Button size="sm" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>Nova tarefa</Button>
        </span>
      </div>
      <p className="mb-2 text-xs text-muted">Marcos da jornada, acompanhamentos, revisão do IPC e da Classe Estratégica (a cada 180 dias) e tarefas avulsas da conta.</p>
      {q.isLoading ? <LoadingRows rows={3} /> : !items.length ? <EmptyState title={view === 'abertas' ? 'Nenhuma tarefa em aberto' : 'Nenhuma tarefa concluída'} /> : <ul className="divide-y divide-line">{items.map((a) => <ActivityRow key={a.id} a={a} showOwner compact />)}</ul>}
      {adding && (
        <Modal open onClose={() => setAdding(false)} title="Nova tarefa da conta" size="lg">
          <ActivityComposer contactId={contactId} opportunityId={cardId ?? undefined} defaultType="tarefa" onDone={() => { setAdding(false); void q.refetch(); }} />
        </Modal>
      )}
    </section>
  );
}
