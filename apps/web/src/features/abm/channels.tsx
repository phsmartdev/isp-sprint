/**
 * Marketing → ABM → Canais: catálogo por grupo (o meio) e a matriz de prioridade por Tier.
 * Canal = meio; ativação = ação nesse meio; play = sequência de ativações. Nada aqui liga plataforma externa.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Pencil, Plus, Radio } from 'lucide-react';
import {
  ABM_CHANNEL_GROUP_KEYS, ABM_CHANNEL_GROUP_LABELS, ABM_CHANNEL_STATUS_LABELS, ABM_CHANNEL_STATUSES, CHANNEL_GROUPS, CHANNEL_PRIORITIES,
  type AbmChannelGroup, type AbmChannelStatus, type ChannelMatrix,
} from '@isp/domain';
import { api } from '../../lib/api';
import { fmtBRL } from '../../lib/format';
import { useLookups } from '../../lib/hooks';
import { Button, Chip, ErrorState, FormField, Input, LoadingRows, Notice, Select, Textarea, type Tone } from '../../components/ui/primitives';
import { Drawer, Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from '../contracts/shared';

type Channel = { id: string; group: AbmChannelGroup; name: string; status: AbmChannelStatus; ownerId: string | null; ownerName: string | null; audience: string | null; format: string | null; frequency: string | null; kpi: string | null; plannedCostCents: number | null; rules: string | null; integration: string | null; rowVersion: number };
type Data = { items: Channel[]; matrix: ChannelMatrix; matrixCustom: boolean; you: { manage: boolean } };
const STATUS_TONE: Record<AbmChannelStatus, Tone> = { ativo: 'green', em_avaliacao: 'yellow', inativo: 'neutral' };
const PRIO_TONE: Record<string, string> = { Alta: 'bg-navy text-white', 'Média': 'bg-primary-soft text-primary-text', Seletiva: 'bg-surface-2 text-muted' };

export function ChannelsCatalog() {
  const q = useQuery({ queryKey: ['abm-channels'], queryFn: () => api<Data>('/abm/channels') });
  const [edit, setEdit] = useState<Channel | 'new' | null>(null);
  const [matrixOpen, setMatrixOpen] = useState(false);
  if (q.isLoading) return <LoadingRows rows={6} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  return (
    <div className="space-y-4">
      <section className="card grid gap-4 p-5 md:grid-cols-3" aria-label="Canal, ativação e play">
        {[['Canal', 'O meio: LinkedIn, e-mail, evento, imprensa.'], ['Ativação', 'A ação nesse meio: um post, um convite, uma visita.'], ['Play', 'A sequência de ativações com objetivo, contas-alvo e resultado. Ação fora de play é avulsa e não conta nos indicadores de plays.']].map(([t, x]) => (
          <div key={t}><p className="font-display text-sm font-bold text-ink">{t}</p><p className="mt-1 text-sm text-muted">{x}</p></div>
        ))}
      </section>

      <section className="card p-5" aria-label="Matriz de prioridade por Tier">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h3 className="font-semibold text-ink">Prioridade dos grupos por Tier</h3>
          <span className="text-xs text-muted">{d.matrixCustom ? 'ajustada pela gestão' : 'sugestão do workshop'} · orienta, não obriga canal</span>
          {d.you.manage && <Button className="ml-auto" variant="secondary" onClick={() => setMatrixOpen(true)}>Editar matriz</Button>}
        </div>
        <div className="scroll-thin relative overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead><tr className="text-xs uppercase tracking-wide text-muted"><th className="py-2 text-left">Grupo</th>{[1, 2, 3].map((t) => <th key={t} className="py-2 text-center">Tier {t}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {CHANNEL_GROUPS.map((g) => (
                <tr key={g.key}>
                  <td className="py-2 pr-3"><p className="font-semibold text-ink">{g.label}</p><p className="text-xs text-muted">{g.purpose}</p></td>
                  {d.matrix[g.key].map((p, i) => <td key={i} className="px-1 py-2 text-center"><span className={clsx('inline-block w-24 rounded-sm px-2 py-1 text-xs font-bold', PRIO_TONE[p])}>{p}</span></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="flex items-center gap-2">
        <h3 className="font-semibold text-ink">Catálogo de canais</h3>
        <span className="text-xs text-muted">ativo exige responsável; em avaliação não é usado nas plays</span>
        {d.you.manage && <Button className="ml-auto" variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit('new')}>Novo canal</Button>}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {ABM_CHANNEL_GROUP_KEYS.map((g) => {
          const items = d.items.filter((c) => c.group === g);
          return (
            <section key={g} className="card overflow-hidden" aria-label={`Canais ${ABM_CHANNEL_GROUP_LABELS[g]}`}>
              <div className="flex items-center gap-2 border-b border-line px-4 py-3"><Radio className="h-4 w-4 text-primary" aria-hidden /><h4 className="font-semibold text-ink">{ABM_CHANNEL_GROUP_LABELS[g]}</h4><span className="num ml-auto text-xs text-muted">{items.filter((c) => c.status === 'ativo').length} ativo(s) de {items.length}</span></div>
              <ul className="divide-y divide-line">
                {items.map((c) => (
                  <li key={c.id} className="flex items-center gap-3 px-4 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{c.name}</p>
                      <p className="truncate text-xs text-muted">{[c.ownerName ? `resp.: ${c.ownerName}` : 'sem responsável', c.kpi, c.plannedCostCents != null ? fmtBRL(c.plannedCostCents) : null].filter(Boolean).join(' · ')}</p>
                    </div>
                    <Chip tone={STATUS_TONE[c.status]}>{ABM_CHANNEL_STATUS_LABELS[c.status]}</Chip>
                    {d.you.manage && <Button size="sm" variant="ghost" aria-label={`Editar ${c.name}`} icon={<Pencil className="h-4 w-4" />} onClick={() => setEdit(c)} />}
                  </li>
                ))}
                {!items.length && <li className="px-4 py-3 text-sm text-muted">Nenhum canal neste grupo.</li>}
              </ul>
            </section>
          );
        })}
      </div>
      <ChannelDrawer value={edit} onClose={() => setEdit(null)} />
      <MatrixModal open={matrixOpen} matrix={d.matrix} onClose={() => setMatrixOpen(false)} />
    </div>
  );
}

const blank = { group: 'proprios' as AbmChannelGroup, name: '', status: 'em_avaliacao' as AbmChannelStatus, ownerId: '', audience: '', format: '', frequency: '', kpi: '', cost: '', rules: '', integration: '' };
function ChannelDrawer({ value, onClose }: { value: Channel | 'new' | null; onClose: () => void }) {
  const users = useLookups().data?.users ?? [];
  const [f, setF] = useState(blank);
  const qc = useQueryClient(); const toast = useToast();
  useEffect(() => {
    if (!value) return;
    if (value === 'new') setF(blank);
    else setF({ group: value.group, name: value.name, status: value.status, ownerId: value.ownerId ?? '', audience: value.audience ?? '', format: value.format ?? '', frequency: value.frequency ?? '', kpi: value.kpi ?? '', cost: value.plannedCostCents != null ? String(value.plannedCostCents / 100) : '', rules: value.rules ?? '', integration: value.integration ?? '' });
  }, [value]);
  const n = (x: string) => (x.trim() ? x.trim() : null);
  const body = () => ({ group: f.group, name: f.name.trim(), status: f.status, ownerId: f.ownerId || null, audience: n(f.audience), format: n(f.format), frequency: n(f.frequency), kpi: n(f.kpi), plannedCostCents: f.cost.trim() ? Math.round(Number(f.cost.replace(',', '.')) * 100) : null, rules: n(f.rules), integration: n(f.integration) });
  const m = useMutation({
    mutationFn: () => (value === 'new' ? api('/abm/channels', { method: 'POST', body: body() }) : api(`/abm/channels/${(value as Channel).id}`, { method: 'PATCH', body: { ...body(), rowVersion: (value as Channel).rowVersion } })),
    onSuccess: () => { toast({ tone: 'success', message: 'Canal salvo.' }); qc.invalidateQueries({ queryKey: ['abm-channels'] }); onClose(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const needOwner = f.status === 'ativo' && !f.ownerId;
  return (
    <Drawer open={!!value} onClose={onClose} title={value === 'new' ? 'Novo canal' : `Canal · ${f.name}`} footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={m.isPending || f.name.trim().length < 2 || needOwner} onClick={() => m.mutate()}>Salvar</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Nome" htmlFor="ch-n" className="col-span-2" required><Input id="ch-n" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></FormField>
        <FormField label="Grupo" htmlFor="ch-g"><Select id="ch-g" value={f.group} onChange={(e) => setF({ ...f, group: e.target.value as AbmChannelGroup })}>{ABM_CHANNEL_GROUP_KEYS.map((g) => <option key={g} value={g}>{ABM_CHANNEL_GROUP_LABELS[g]}</option>)}</Select></FormField>
        <FormField label="Status" htmlFor="ch-s"><Select id="ch-s" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as AbmChannelStatus })}>{ABM_CHANNEL_STATUSES.map((x) => <option key={x} value={x}>{ABM_CHANNEL_STATUS_LABELS[x]}</option>)}</Select></FormField>
        <FormField label="Responsável" htmlFor="ch-o" className="col-span-2" error={needOwner ? 'Para ativar, defina o responsável.' : undefined}><Select id="ch-o" value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })}><option value="">Sem responsável</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></FormField>
        <FormField label="Público" htmlFor="ch-a" className="col-span-2"><Input id="ch-a" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })} /></FormField>
        <FormField label="Formato" htmlFor="ch-f"><Input id="ch-f" value={f.format} onChange={(e) => setF({ ...f, format: e.target.value })} /></FormField>
        <FormField label="Frequência" htmlFor="ch-q"><Input id="ch-q" value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })} /></FormField>
        <FormField label="KPI" htmlFor="ch-k"><Input id="ch-k" value={f.kpi} onChange={(e) => setF({ ...f, kpi: e.target.value })} /></FormField>
        <FormField label="Custo previsto (R$)" htmlFor="ch-c"><Input id="ch-c" inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} /></FormField>
        <FormField label="Regras de permissão" htmlFor="ch-r" className="col-span-2" hint="Ex.: opt-out, canais oficiais em B2G, quem aprova."><Textarea id="ch-r" rows={2} value={f.rules} onChange={(e) => setF({ ...f, rules: e.target.value })} /></FormField>
        <FormField label="Integração" htmlFor="ch-i" className="col-span-2" hint="Só anotação. Nenhuma plataforma é ligada por aqui."><Textarea id="ch-i" rows={2} value={f.integration} onChange={(e) => setF({ ...f, integration: e.target.value })} /></FormField>
      </div>
    </Drawer>
  );
}

function MatrixModal({ open, matrix, onClose }: { open: boolean; matrix: ChannelMatrix; onClose: () => void }) {
  const [m, setM] = useState(matrix); const [note, setNote] = useState('');
  useEffect(() => { if (open) { setM(matrix); setNote(''); } }, [open, matrix]);
  const qc = useQueryClient(); const toast = useToast();
  const save = useMutation({ mutationFn: () => api('/abm/channels/matrix', { method: 'PUT', body: { matrix: m, note: note.trim() } }), onSuccess: () => { toast({ tone: 'success', message: 'Matriz salva.' }); qc.invalidateQueries({ queryKey: ['abm-channels'] }); onClose(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Modal open={open} onClose={onClose} title="Matriz de prioridade" size="lg" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={save.isPending || note.trim().length < 5} onClick={() => save.mutate()}>Salvar nova versão</Button></>}>
      <div className="space-y-2">
        {CHANNEL_GROUPS.map((g) => (
          <div key={g.key} className="grid grid-cols-[minmax(0,1fr)_repeat(3,7rem)] items-center gap-2">
            <span className="text-sm font-semibold text-ink">{g.label}</span>
            {[0, 1, 2].map((i) => <Select key={i} aria-label={`${g.label} · Tier ${i + 1}`} value={m[g.key][i]} onChange={(e) => { const row = [...m[g.key]] as ChannelMatrix[AbmChannelGroup]; row[i] = e.target.value as ChannelMatrix[AbmChannelGroup][number]; setM({ ...m, [g.key]: row }); }}>{CHANNEL_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}</Select>)}
          </div>
        ))}
      </div>
      <FormField label="Motivo da mudança" htmlFor="mx-n" className="mt-4" required><Textarea id="mx-n" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></FormField>
      <Notice>A matriz orienta a escolha de canais nas plays. Nenhum canal fica obrigatório.</Notice>
    </Modal>
  );
}
