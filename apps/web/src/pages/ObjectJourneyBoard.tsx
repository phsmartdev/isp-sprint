/** Jornadas de leads, contratos, atividades, contas e chamados: quadro por etapa (incluir, mover e tirar itens). */
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KanbanSquare, Plus, Search, X } from 'lucide-react';
import { JOURNEY_OBJECT_LABELS, JOURNEY_OBJECT_ONE, OBJECT_STAGE_KIND_LABELS, type JourneyObject, type ObjectStageKind } from '@isp/shared';
import { api, ApiError, qs } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { PageHeader } from '../components/layout/PageHeader';
import { Button, Chip, EmptyState, ErrorState, Input, LoadingRows, Select } from '../components/ui/primitives';
import { Modal, useToast } from '../components/ui/overlay';

type JItem = { id: string; key?: string; objectId: string; stage: string; since: string; title: string; sub: string | null; path: string; owner: string | null };
type Board = { journey: { id: string; name: string; object: JourneyObject; description: string | null; autoEnter: boolean; active: boolean }; stages: { key: string; name: string; kind: ObjectStageKind; color: string | null }[]; items: JItem[] };
const errMsg = (e: unknown) => (e instanceof ApiError ? e.problem.detail ?? e.message : (e as Error).message);
const days = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));

export function ObjectJourneysPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const list = useQuery({ queryKey: ['object-journeys'], queryFn: () => api<{ items: { id: string; object: JourneyObject; name: string; description: string | null }[] }>('/object-journeys') });
  const current = id ?? list.data?.items[0]?.id;
  return (
    <div className="space-y-4">
      <PageHeader icon={<KanbanSquare className="h-6 w-6" />} title="Jornadas" subtitle="Leads, contratos, atividades, contas e chamados acompanhados por etapa, com as automações configuradas em Configurações → Jornadas." />
      {list.isLoading ? <LoadingRows /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : !list.data!.items.length ? (
        <EmptyState title="Nenhuma jornada disponível" description="A administração cria jornadas em Configurações → Jornadas. Aqui aparecem as dos módulos a que você tem acesso." />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="oj-pick" className="text-sm font-semibold text-ink">Jornada</label>
            <Select id="oj-pick" value={current} onChange={(e) => navigate(`/jornadas/${e.target.value}`)}>
              {list.data!.items.map((j) => <option key={j.id} value={j.id}>{j.name} · {JOURNEY_OBJECT_LABELS[j.object]}</option>)}
            </Select>
          </div>
          {current && <BoardView key={current} id={current} />}
        </>
      )}
    </div>
  );
}

function BoardView({ id }: { id: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: ['object-journeys', id, 'board'], queryFn: () => api<Board>(`/object-journeys/${id}/board`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['object-journeys', id] });
  const move = useMutation({
    mutationFn: ({ item, stage }: { item: string; stage: string }) => api(`/object-journey-items/${item}`, { method: 'PATCH', body: { stage } }),
    onSuccess: () => { refresh(); setTimeout(refresh, 1500); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const remove = useMutation({
    mutationFn: (item: string) => api(`/object-journey-items/${item}`, { method: 'DELETE' }),
    onSuccess: () => refresh(),
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  if (q.isLoading) return <LoadingRows />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const b = q.data!;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">{b.journey.description ?? JOURNEY_OBJECT_LABELS[b.journey.object]}{b.journey.autoEnter ? ' · todo novo entra sozinho na primeira etapa' : ''}</p>
        <Button size="sm" variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>Incluir {JOURNEY_OBJECT_ONE[b.journey.object].toLowerCase()}</Button>
      </div>
      <div className="scroll-thin flex gap-3 overflow-x-auto pb-2">
        {b.stages.map((st) => {
          const items = b.items.filter((i) => i.stage === st.key);
          return (
            <section key={st.key} aria-label={st.name} className="w-72 shrink-0 rounded-md border border-line bg-surface-2 p-2">
              <header className="mb-2 flex items-center justify-between gap-2 px-1">
                <h2 className="flex items-center gap-2 text-sm font-bold text-ink"><span className="h-2.5 w-2.5 rounded-full" style={{ background: st.color ?? '#3885D3' }} aria-hidden />{st.name}</h2>
                <span className="text-xs text-muted">{items.length}{st.kind !== 'open' ? ` · ${OBJECT_STAGE_KIND_LABELS[st.kind]}` : ''}</span>
              </header>
              <ul className="space-y-2">
                {items.map((i) => (
                  <li key={i.id} className="rounded-md border border-line bg-surface p-2 text-sm">
                    <div className="flex items-start justify-between gap-1">
                      <Link to={i.path} className="link font-semibold">{i.title}</Link>
                      <Button size="sm" variant="ghost" aria-label={`Tirar ${i.title} da jornada`} icon={<X className="h-3.5 w-3.5" />} onClick={() => { if (confirm(`Tirar ${i.title} da jornada?`)) remove.mutate(i.id); }} />
                    </div>
                    <p className="text-xs text-muted">{[i.sub, i.owner].filter(Boolean).join(' · ')}</p>
                    <p className="text-xs text-muted" title={fmtDateTime(i.since)}>Na etapa há {days(i.since)} dia(s)</p>
                    <Select aria-label={`Mover ${i.title}`} className="mt-1 w-full" value={i.stage} disabled={move.isPending} onChange={(e) => move.mutate({ item: i.id, stage: e.target.value })}>
                      {b.stages.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
                    </Select>
                  </li>
                ))}
                {!items.length && <li className="px-1 text-xs text-muted">Nenhum item.</li>}
              </ul>
            </section>
          );
        })}
      </div>
      <AddItem open={adding} board={b} onClose={() => setAdding(false)} onAdded={() => { refresh(); setTimeout(refresh, 1500); }} />
    </>
  );
}

function AddItem({ open, board, onClose, onAdded }: { open: boolean; board: Board; onClose: () => void; onAdded: () => void }) {
  const toast = useToast();
  const [term, setTerm] = useState('');
  const [stage, setStage] = useState('');
  const found = useQuery({
    queryKey: ['object-journeys', board.journey.id, 'candidates', term],
    queryFn: () => api<{ items: (JItem & { inJourney: boolean })[] }>(`/object-journeys/${board.journey.id}/candidates${qs({ q: term })}`),
    enabled: open && term.trim().length >= 2,
  });
  const add = useMutation({
    mutationFn: (objectId: string) => api(`/object-journeys/${board.journey.id}/items`, { method: 'POST', body: { objectId, stage: stage || null } }),
    onSuccess: () => { toast({ tone: 'success', message: 'Incluído na jornada' }); onAdded(); found.refetch(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  return (
    <Modal open={open} onClose={onClose} title={`Incluir ${JOURNEY_OBJECT_ONE[board.journey.object].toLowerCase()} na jornada`} footer={<Button onClick={onClose}>Fechar</Button>}>
      <div className="space-y-3">
        <div className="flex gap-2">
          <Input aria-label="Buscar pelo nome" className="flex-1" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Buscar pelo nome (mín. 2 letras)" data-autofocus />
          <Select aria-label="Etapa" value={stage} onChange={(e) => setStage(e.target.value)}>
            <option value="">Primeira etapa</option>
            {board.stages.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
          </Select>
        </div>
        {found.isFetching ? <LoadingRows rows={2} /> : (
          <ul className="max-h-80 space-y-1 overflow-y-auto">
            {(found.data?.items ?? []).map((x) => (
              <li key={x.objectId} className="flex items-center justify-between gap-2 rounded-md border border-line p-2 text-sm">
                <div><p className="font-semibold text-ink">{x.title}</p><p className="text-xs text-muted">{[x.sub, x.owner].filter(Boolean).join(' · ')}</p></div>
                {x.inJourney ? <Chip>Já está</Chip> : <Button size="sm" loading={add.isPending && add.variables === x.objectId} onClick={() => add.mutate(x.objectId)}>Incluir</Button>}
              </li>
            ))}
            {term.trim().length >= 2 && found.data && !found.data.items.length && <li className="flex items-center gap-2 text-sm text-muted"><Search className="h-4 w-4" aria-hidden />Nada encontrado.</li>}
          </ul>
        )}
      </div>
    </Modal>
  );
}
