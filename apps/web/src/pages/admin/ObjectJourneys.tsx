/** Configurações → Jornadas: jornadas de leads, contratos, atividades, contas e chamados (etapas e automações próprias). */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, KanbanSquare, Plus, Trash2, Zap } from 'lucide-react';
import {
  JOURNEY_OBJECTS, JOURNEY_OBJECT_LABELS, OBJECT_ACTION_LABELS, OBJECT_ACTION_TYPES, OBJECT_EMAIL_VARIABLES, OBJECT_STAGE_KINDS, OBJECT_STAGE_KIND_LABELS, OBJECT_TRIGGERS,
  ASSIGNABLE_OBJECTS, TRIGGER_VALUE_OPTIONS, describeObjectTrigger, objectTrigger,
  type JourneyObject, type ObjectAction, type ObjectAutomation, type ObjectStageKind,
} from '@isp/shared';
import { api, ApiError } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { useLookups } from '../../lib/hooks';
import { Button, Chip, ErrorState, FormField, Input, LoadingRows, Notice, Select, Tabs, Textarea } from '../../components/ui/primitives';
import { Drawer, Modal, useToast } from '../../components/ui/overlay';

type OStage = { id?: string; key?: string; name: string; kind: ObjectStageKind; color: string | null; count?: number };
type OAuto = ObjectAutomation & { id: string; runs: { n: number; errors: number; last: string } | null };
export type ObjectJourney = {
  id: string; key: string; object: JourneyObject; name: string; description: string | null; autoEnter: boolean;
  stages: (OStage & { id: string; key: string; count: number })[];
  automations: OAuto[]; items: number; deletable: boolean;
};
type ORun = { id: string; status: string; detail: { title?: string; reason?: string; actions?: { action: string; error?: string; skipped?: string }[] } | null; createdAt: string; object: JourneyObject; automation: string; journey: string };

const errMsg = (e: unknown) => (e instanceof ApiError ? [e.problem.detail ?? e.message, ...(e.problem.errors ?? []).map((x) => x.message)].filter((v, i, a) => a.indexOf(v) === i).join(' ') : (e as Error).message);
const KEY = ['admin', 'object-journeys'];
const useObjectJourneys = () => useQuery({ queryKey: KEY, queryFn: () => api<{ items: ObjectJourney[] }>('/admin/object-journeys') });
function useInvalidate() {
  const qc = useQueryClient();
  return () => { qc.invalidateQueries({ queryKey: KEY }); qc.invalidateQueries({ queryKey: ['object-journeys'] }); qc.invalidateQueries({ queryKey: ['admin', 'object-journey-runs'] }); };
}

export function ObjectJourneysAdmin() {
  const q = useObjectJourneys();
  const runs = useQuery({ queryKey: ['admin', 'object-journey-runs'], queryFn: () => api<{ items: ORun[] }>('/admin/object-journey-runs') });
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const current = q.data?.items.find((j) => j.id === editing) ?? null;

  return (
    <section className="card p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-ink">Jornadas de leads, contratos, atividades, contas e chamados</h2>
          <p className="max-w-3xl text-sm text-muted">Cada jornada tem etapas e automações próprias: quando algo acontece (lead criado, contrato mudou de fase, tarefa atrasada, chamado com SLA estourado…), a automação cria tarefa, avisa, manda e-mail ou move de etapa. Os itens são acompanhados em <Link className="link" to="/jornadas">Jornadas</Link>.</p>
        </div>
        <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>Nova jornada de objeto</Button>
      </div>
      {q.isLoading ? <LoadingRows /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data!.items.length ? (
        <p className="text-sm text-muted">Nenhuma jornada ainda. Crie uma para leads, contratos, atividades, contas do Sucesso do Cliente ou chamados do GLPI.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {q.data!.items.map((j) => (
            <li key={j.id} className="flex flex-col rounded-md border border-line p-4">
              <div className="mb-2 flex items-start justify-between gap-2">
                <div>
                  <p className="flex items-center gap-2 font-bold text-ink"><KanbanSquare className="h-4 w-4 text-primary" aria-hidden />{j.name}</p>
                  {j.description && <p className="text-sm text-muted">{j.description}</p>}
                </div>
                <Chip tone="blue">{JOURNEY_OBJECT_LABELS[j.object]}</Chip>
              </div>
              <ol className="mb-3 flex flex-wrap gap-1" aria-label="Etapas">
                {j.stages.map((s) => <li key={s.id} className="rounded-full px-2 py-0.5 text-xs font-semibold" style={{ background: `${s.color ?? '#3885D3'}22`, color: s.color ?? '#3885D3' }}>{s.name}{s.count ? ` · ${s.count}` : ''}</li>)}
              </ol>
              <dl className="mb-3 grid grid-cols-2 gap-1 text-sm">
                <dt className="text-muted">Itens</dt><dd className="num text-ink">{j.items}</dd>
                <dt className="text-muted">Entrada</dt><dd className="text-ink">{j.autoEnter ? 'Automática (todo novo)' : 'Manual ou por automação'}</dd>
                <dt className="text-muted">Automações</dt><dd className="num text-ink">{j.automations.filter((a) => a.ativo).length} ativa(s)</dd>
              </dl>
              <div className="mt-auto flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setEditing(j.id)}>Configurar</Button>
                <Link className="inline-flex items-center rounded-md border border-line px-3 py-1 text-sm font-semibold text-ink hover:bg-surface-2" to={`/jornadas/${j.id}`}>Abrir quadro</Link>
              </div>
            </li>
          ))}
        </ul>
      )}

      {!!runs.data?.items.length && (
        <div className="mt-5">
          <h3 className="mb-2 font-bold text-ink">Últimas execuções</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-surface-2 text-xs text-muted"><tr>{['Quando', 'Jornada', 'Automação', 'Item', 'Resultado'].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {runs.data.items.map((r) => (
                  <tr key={r.id} className="border-t border-line">
                    <td className="num whitespace-nowrap px-4 py-2">{fmtDateTime(r.createdAt)}</td>
                    <td className="px-4 py-2">{r.journey}</td>
                    <td className="px-4 py-2 font-medium text-ink">{r.automation}</td>
                    <td className="px-4 py-2">{r.detail?.title ?? JOURNEY_OBJECT_LABELS[r.object]}</td>
                    <td className="px-4 py-2">
                      <Chip tone={r.status === 'ok' ? 'green' : r.status === 'erro' ? 'red' : 'neutral'}>{r.status === 'ok' ? 'Executada' : r.status === 'erro' ? 'Falhou' : 'Não rodou'}</Chip>
                      {r.detail?.reason ? <span className="ml-2 text-xs text-muted">{r.detail.reason}</span> : null}
                      {r.detail?.actions?.length ? <span className="ml-2 text-xs text-muted">{r.detail.actions.map((x) => `${OBJECT_ACTION_LABELS[x.action as ObjectAction['tipo']] ?? x.action}${x.error ? `: ${x.error}` : x.skipped ? ` (${x.skipped})` : ''}`).join(' · ')}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <CreateObjectJourney open={creating} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setEditing(id); }} />
      {current && <ObjectJourneyEditor key={current.id} journey={current} onClose={() => setEditing(null)} />}
    </section>
  );
}

function CreateObjectJourney({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast();
  const invalidate = useInvalidate();
  const [form, setForm] = useState({ object: 'lead' as JourneyObject, name: '', description: '', autoEnter: false });
  useEffect(() => { if (open) setForm({ object: 'lead', name: '', description: '', autoEnter: false }); }, [open]);
  const m = useMutation({
    mutationFn: () => api<{ id: string }>('/admin/object-journeys', { method: 'POST', body: { object: form.object, name: form.name, description: form.description || null, autoEnter: form.autoEnter } }),
    onSuccess: (r) => { invalidate(); toast({ tone: 'success', message: 'Jornada criada' }); onCreated(r.id); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  return (
    <Modal open={open} onClose={onClose} title="Nova jornada de objeto" size="sm" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={m.isPending} disabled={form.name.trim().length < 2} onClick={() => m.mutate()}>Criar jornada</Button></>}>
      <div className="space-y-3">
        <FormField label="Jornada de" htmlFor="oj-object" required hint="Começa com etapas sugeridas para o tipo; você ajusta depois.">
          <Select id="oj-object" value={form.object} onChange={(e) => setForm({ ...form, object: e.target.value as JourneyObject })}>
            {JOURNEY_OBJECTS.map((o) => <option key={o} value={o}>{JOURNEY_OBJECT_LABELS[o]}</option>)}
          </Select>
        </FormField>
        <FormField label="Nome" htmlFor="oj-name" required><Input id="oj-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Renovação de contratos" data-autofocus /></FormField>
        <FormField label="Descrição" htmlFor="oj-desc"><Input id="oj-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></FormField>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.autoEnter} onChange={(e) => setForm({ ...form, autoEnter: e.target.checked })} />Todo {JOURNEY_OBJECT_LABELS[form.object].toLowerCase()} novo entra na primeira etapa</label>
      </div>
    </Modal>
  );
}

function ObjectJourneyEditor({ journey, onClose }: { journey: ObjectJourney; onClose: () => void }) {
  const [tab, setTab] = useState<'geral' | 'etapas' | 'automacoes'>('geral');
  return (
    <Drawer open onClose={onClose} title={`Jornada ${journey.name} · ${JOURNEY_OBJECT_LABELS[journey.object]}`} width="lg">
      <Tabs label="Partes da jornada" value={tab} onChange={setTab} className="mb-4" tabs={[
        { key: 'geral', label: 'Geral' },
        { key: 'etapas', label: 'Etapas', count: journey.stages.length },
        { key: 'automacoes', label: 'Automações', count: journey.automations.filter((a) => a.ativo).length },
      ]} />
      {tab === 'geral' && <GeneralTab journey={journey} onClose={onClose} />}
      {tab === 'etapas' && <StagesTab journey={journey} />}
      {tab === 'automacoes' && <AutomationsTab journey={journey} />}
    </Drawer>
  );
}

function GeneralTab({ journey, onClose }: { journey: ObjectJourney; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidate();
  const [form, setForm] = useState({ name: journey.name, description: journey.description ?? '', autoEnter: journey.autoEnter });
  const save = useMutation({
    mutationFn: () => api(`/admin/object-journeys/${journey.id}`, { method: 'PATCH', body: { name: form.name, description: form.description || null, autoEnter: form.autoEnter } }),
    onSuccess: () => { invalidate(); toast({ tone: 'success', message: 'Jornada salva' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const deactivate = useMutation({
    mutationFn: () => api(`/admin/object-journeys/${journey.id}/deactivate`, { method: 'POST' }),
    onSuccess: () => { invalidate(); toast({ tone: 'success', message: 'Jornada desativada' }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const remove = useMutation({
    mutationFn: () => api(`/admin/object-journeys/${journey.id}`, { method: 'DELETE' }),
    onSuccess: () => { invalidate(); toast({ tone: 'success', message: 'Jornada excluída' }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  return (
    <div className="space-y-4">
      <FormField label="Nome" htmlFor="ojg-name" required><Input id="ojg-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></FormField>
      <FormField label="Descrição" htmlFor="ojg-desc"><Input id="ojg-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></FormField>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.autoEnter} onChange={(e) => setForm({ ...form, autoEnter: e.target.checked })} />Todo {JOURNEY_OBJECT_LABELS[journey.object].toLowerCase()} novo entra na primeira etapa</label>
      {!journey.deletable && <Notice tone="info">Esta jornada já teve itens ou automações executadas: o histórico fica guardado. Para tirá-la de uso, desative.</Notice>}
      <div className="flex flex-wrap justify-between gap-2 border-t border-line pt-4">
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" disabled={deactivate.isPending} onClick={() => { if (confirm(`Desativar a jornada ${journey.name}? Ela some do quadro e as automações param; o histórico fica.`)) deactivate.mutate(); }}>Desativar jornada</Button>
          <Button variant="ghost" icon={<Trash2 className="h-4 w-4" />} disabled={!journey.deletable || remove.isPending} title="Só jornada que nunca teve itens nem execuções" onClick={() => { if (confirm(`Excluir de vez a jornada ${journey.name}?`)) remove.mutate(); }}>Excluir jornada</Button>
        </div>
        <Button variant="primary" loading={save.isPending} disabled={form.name.trim().length < 2} onClick={() => save.mutate()}>Salvar</Button>
      </div>
    </div>
  );
}

function StagesTab({ journey }: { journey: ObjectJourney }) {
  const toast = useToast();
  const invalidate = useInvalidate();
  const [stages, setStages] = useState<OStage[]>(() => journey.stages.map((s) => ({ ...s })));
  const set = (i: number, patch: Partial<OStage>) => setStages(stages.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const move = (i: number, d: -1 | 1) => { const n = [...stages]; [n[i], n[i + d]] = [n[i + d]!, n[i]!]; setStages(n); };
  const save = useMutation({
    mutationFn: () => api(`/admin/object-journeys/${journey.id}/stages`, { method: 'PUT', body: { stages: stages.map((s) => ({ key: s.key, name: s.name, kind: s.kind, color: s.color || null })) } }),
    onSuccess: () => { invalidate(); toast({ tone: 'success', message: 'Etapas salvas' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">A primeira etapa é onde os itens entram. Etapa com itens só sai depois de movê-los.</p>
      <ol className="space-y-2">
        {stages.map((s, i) => (
          <li key={s.key ?? `novo-${i}`} className="flex flex-wrap items-center gap-2 rounded-md border border-line p-2">
            <input type="color" aria-label={`Cor de ${s.name}`} value={s.color ?? '#3885D3'} onChange={(e) => set(i, { color: e.target.value })} className="h-8 w-8 rounded" />
            <Input aria-label="Nome da etapa" className="min-w-[160px] flex-1" value={s.name} onChange={(e) => set(i, { name: e.target.value })} />
            <Select aria-label="Tipo da etapa" value={s.kind} onChange={(e) => set(i, { kind: e.target.value as ObjectStageKind })}>
              {OBJECT_STAGE_KINDS.map((k) => <option key={k} value={k}>{OBJECT_STAGE_KIND_LABELS[k]}</option>)}
            </Select>
            {s.count ? <Chip>{s.count} item(ns)</Chip> : null}
            <Button size="sm" variant="ghost" aria-label="Subir" disabled={i === 0} onClick={() => move(i, -1)} icon={<ArrowUp className="h-4 w-4" />} />
            <Button size="sm" variant="ghost" aria-label="Descer" disabled={i === stages.length - 1} onClick={() => move(i, 1)} icon={<ArrowDown className="h-4 w-4" />} />
            <Button size="sm" variant="ghost" aria-label={`Remover ${s.name}`} disabled={stages.length === 1 || !!s.count} onClick={() => setStages(stages.filter((_, k) => k !== i))} icon={<Trash2 className="h-4 w-4" />} />
          </li>
        ))}
      </ol>
      <div className="flex justify-between gap-2">
        <Button size="sm" icon={<Plus className="h-4 w-4" />} disabled={stages.length >= 15} onClick={() => setStages([...stages, { name: 'Nova etapa', kind: 'open', color: '#3885D3' }])}>Adicionar etapa</Button>
        <Button variant="primary" loading={save.isPending} disabled={stages.some((s) => !s.name.trim())} onClick={() => save.mutate()}>Salvar etapas</Button>
      </div>
    </div>
  );
}

function AutomationsTab({ journey }: { journey: ObjectJourney }) {
  const toast = useToast();
  const invalidate = useInvalidate();
  const [editing, setEditing] = useState<OAuto | 'new' | null>(null);
  const stageName = (k: string) => journey.stages.find((s) => s.key === k)?.name ?? k;
  const del = useMutation({
    mutationFn: (id: string) => api(`/admin/object-automations/${id}`, { method: 'DELETE' }),
    onSuccess: () => { invalidate(); toast({ tone: 'success', message: 'Automação removida' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  if (editing) return <AutomationEditor journey={journey} automation={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />;
  return (
    <div className="space-y-3">
      <div className="flex justify-between gap-2">
        <p className="text-sm text-muted">Gatilho → ações. Falhas ficam registradas e não desfazem a ação de quem trabalhou no item.</p>
        <Button size="sm" variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing('new')}>Nova automação</Button>
      </div>
      {!journey.automations.length ? <p className="text-sm text-muted">Nenhuma automação.</p> : (
        <ul className="space-y-2">
          {journey.automations.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line p-3">
              <div>
                <p className="flex items-center gap-2 font-semibold text-ink"><Zap className="h-4 w-4 text-primary" aria-hidden />{a.nome}{!a.ativo && <Chip>Pausada</Chip>}</p>
                <p className="text-sm text-muted">{describeObjectTrigger(journey.object, a.gatilho, stageName)} → {a.acoes.map((x) => OBJECT_ACTION_LABELS[x.tipo]).join(', ')}</p>
                {a.runs && <p className="text-xs text-muted">{a.runs.n} execução(ões){a.runs.errors ? `, ${a.runs.errors} com falha` : ''} · última {fmtDateTime(a.runs.last)}</p>}
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => setEditing(a)}>Editar</Button>
                <Button size="sm" variant="ghost" aria-label={`Remover ${a.nome}`} icon={<Trash2 className="h-4 w-4" />} onClick={() => { if (confirm(`Remover a automação ${a.nome}?`)) del.mutate(a.id); }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function defaultAction(tipo: ObjectAction['tipo'], journey: ObjectJourney): ObjectAction {
  if (tipo === 'criar_tarefa') return { tipo, titulo: '', tipoAtividade: 'tarefa', prazoDias: 1, responsavel: 'dono' };
  if (tipo === 'notificar') return { tipo, mensagem: '{{objeto.nome}} chegou em {{etapa.nome}}', canais: ['sistema'] };
  if (tipo === 'enviar_email') return { tipo, para: 'responsavel', assunto: '', corpo: '' };
  if (tipo === 'mover_etapa') return { tipo, etapa: journey.stages[0]?.key ?? '' };
  return { tipo, responsavel: '' };
}

function AutomationEditor({ journey, automation, onClose }: { journey: ObjectJourney; automation: OAuto | null; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidate();
  const lookups = useLookups();
  const triggers = OBJECT_TRIGGERS[journey.object];
  const [a, setA] = useState<ObjectAutomation>(() => automation ? { nome: automation.nome, ativo: automation.ativo, gatilho: automation.gatilho, acoes: automation.acoes } : { nome: '', ativo: true, gatilho: { tipo: triggers[0]!.tipo }, acoes: [defaultAction('criar_tarefa', journey)] });
  const t = objectTrigger(journey.object, a.gatilho.tipo);
  const valueOpts = TRIGGER_VALUE_OPTIONS[journey.object]?.[a.gatilho.tipo] ?? [];
  const actions = OBJECT_ACTION_TYPES.filter((x) => x !== 'atribuir' || ASSIGNABLE_OBJECTS.includes(journey.object));
  const setAction = (i: number, v: ObjectAction) => setA({ ...a, acoes: a.acoes.map((x, k) => (k === i ? v : x)) });
  const save = useMutation({
    mutationFn: () => api(automation ? `/admin/object-automations/${automation.id}` : `/admin/object-journeys/${journey.id}/automations`, { method: automation ? 'PUT' : 'POST', body: a }),
    onSuccess: () => { invalidate(); toast({ tone: 'success', message: 'Automação salva' }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const users = lookups.data?.users ?? [];
  const personSelect = (id: string, value: string, onChange: (v: string) => void, allowOwner: boolean) => (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {allowOwner ? <option value="dono">O responsável do item</option> : <option value="">Escolha…</option>}
      {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
    </Select>
  );

  return (
    <div className="space-y-4">
      <FormField label="Nome" htmlFor="oa-nome" required><Input id="oa-nome" value={a.nome} onChange={(e) => setA({ ...a, nome: e.target.value })} placeholder="Ex.: Contrato vencendo → tarefa de renovação" /></FormField>
      <fieldset className="space-y-3 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold text-ink">Quando</legend>
        <FormField label="Gatilho" htmlFor="oa-gatilho" hint={t?.hint}>
          <Select id="oa-gatilho" value={a.gatilho.tipo} onChange={(e) => setA({ ...a, gatilho: { tipo: e.target.value } })}>
            {triggers.map((x) => <option key={x.tipo} value={x.tipo}>{x.label}{x.timed ? ' (agendado)' : ''}</option>)}
          </Select>
        </FormField>
        {(t?.params.includes('etapa') || t?.params.includes('etapa_opcional')) && (
          <FormField label="Etapa" htmlFor="oa-etapa">
            <Select id="oa-etapa" value={a.gatilho.etapa ?? ''} onChange={(e) => setA({ ...a, gatilho: { ...a.gatilho, etapa: e.target.value || null } })}>
              <option value="">{t.params.includes('etapa') ? 'Escolha…' : 'Qualquer etapa em andamento'}</option>
              {journey.stages.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
            </Select>
          </FormField>
        )}
        {t?.params.includes('dias') && <FormField label="Dias" htmlFor="oa-dias"><Input id="oa-dias" type="number" min={1} max={365} value={a.gatilho.dias ?? ''} onChange={(e) => setA({ ...a, gatilho: { ...a.gatilho, dias: e.target.value ? Number(e.target.value) : null } })} /></FormField>}
        {t?.params.includes('valor') && (
          <FormField label="Situação" htmlFor="oa-valor">
            <Select id="oa-valor" value={a.gatilho.valor ?? ''} onChange={(e) => setA({ ...a, gatilho: { ...a.gatilho, valor: e.target.value || null } })}>
              <option value="">Escolha…</option>
              {valueOpts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </FormField>
        )}
        {t?.params.includes('nota') && <FormField label="NPS até (em branco: qualquer resposta)" htmlFor="oa-nota"><Input id="oa-nota" type="number" min={0} max={10} value={a.gatilho.nota ?? ''} onChange={(e) => setA({ ...a, gatilho: { ...a.gatilho, nota: e.target.value === '' ? null : Number(e.target.value) } })} /></FormField>}
      </fieldset>

      <fieldset className="space-y-3 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold text-ink">Então</legend>
        {a.acoes.map((ac, i) => (
          <div key={i} className="space-y-2 rounded-md bg-surface-2 p-3">
            <div className="flex items-end gap-2">
              <FormField label={`Ação ${i + 1}`} htmlFor={`oa-acao-${i}`} className="flex-1">
                <Select id={`oa-acao-${i}`} value={ac.tipo} onChange={(e) => setAction(i, defaultAction(e.target.value as ObjectAction['tipo'], journey))}>
                  {actions.map((x) => <option key={x} value={x}>{OBJECT_ACTION_LABELS[x]}</option>)}
                </Select>
              </FormField>
              <Button size="sm" variant="ghost" aria-label="Remover ação" disabled={a.acoes.length === 1} onClick={() => setA({ ...a, acoes: a.acoes.filter((_, k) => k !== i) })} icon={<Trash2 className="h-4 w-4" />} />
            </div>
            {ac.tipo === 'criar_tarefa' && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <FormField label="Título" htmlFor={`oa-t-${i}`} className="sm:col-span-2"><Input id={`oa-t-${i}`} value={ac.titulo} onChange={(e) => setAction(i, { ...ac, titulo: e.target.value })} /></FormField>
                <FormField label="Prazo (dias; 0 = em 2 horas)" htmlFor={`oa-p-${i}`}><Input id={`oa-p-${i}`} type="number" min={0} max={365} value={ac.prazoDias} onChange={(e) => setAction(i, { ...ac, prazoDias: Number(e.target.value) })} /></FormField>
                <FormField label="Responsável" htmlFor={`oa-r-${i}`}>{personSelect(`oa-r-${i}`, ac.responsavel, (v) => setAction(i, { ...ac, responsavel: v }), true)}</FormField>
              </div>
            )}
            {ac.tipo === 'notificar' && (
              <>
                <FormField label="Mensagem" htmlFor={`oa-m-${i}`} hint={`Variáveis: ${OBJECT_EMAIL_VARIABLES.map((v) => `{{${v}}}`).join(' ')}`}><Textarea id={`oa-m-${i}`} rows={2} value={ac.mensagem} onChange={(e) => setAction(i, { ...ac, mensagem: e.target.value })} /></FormField>
                <div className="flex gap-4 text-sm">
                  {(['sistema', 'email'] as const).map((c) => (
                    <label key={c} className="flex items-center gap-2"><input type="checkbox" checked={ac.canais.includes(c)} onChange={(e) => setAction(i, { ...ac, canais: e.target.checked ? [...ac.canais, c] : ac.canais.filter((x) => x !== c) })} />{c === 'sistema' ? 'No sistema (sino)' : 'Por e-mail'}</label>
                  ))}
                </div>
              </>
            )}
            {ac.tipo === 'enviar_email' && (
              <>
                <FormField label="Para" htmlFor={`oa-para-${i}`}>
                  <Select id={`oa-para-${i}`} value={ac.para} onChange={(e) => setAction(i, { ...ac, para: e.target.value as typeof ac.para })}>
                    <option value="responsavel">O responsável do item</option>
                    <option value="cliente">O cliente (e-mail do cadastro)</option>
                    <option value="gerencia">Gerência e administradores</option>
                  </Select>
                </FormField>
                <FormField label="Assunto" htmlFor={`oa-as-${i}`}><Input id={`oa-as-${i}`} value={ac.assunto} onChange={(e) => setAction(i, { ...ac, assunto: e.target.value })} /></FormField>
                <FormField label="Texto" htmlFor={`oa-co-${i}`} hint={`Variáveis: ${OBJECT_EMAIL_VARIABLES.map((v) => `{{${v}}}`).join(' ')}`}><Textarea id={`oa-co-${i}`} rows={4} value={ac.corpo} onChange={(e) => setAction(i, { ...ac, corpo: e.target.value })} /></FormField>
              </>
            )}
            {ac.tipo === 'mover_etapa' && (
              <FormField label="Etapa" htmlFor={`oa-e-${i}`} hint="Se o item ainda não está na jornada, ele entra nesta etapa.">
                <Select id={`oa-e-${i}`} value={ac.etapa} onChange={(e) => setAction(i, { ...ac, etapa: e.target.value })}>
                  {journey.stages.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
                </Select>
              </FormField>
            )}
            {ac.tipo === 'atribuir' && <FormField label="Novo responsável" htmlFor={`oa-at-${i}`}>{personSelect(`oa-at-${i}`, ac.responsavel, (v) => setAction(i, { ...ac, responsavel: v }), false)}</FormField>}
          </div>
        ))}
        <Button size="sm" icon={<Plus className="h-4 w-4" />} disabled={a.acoes.length >= 10} onClick={() => setA({ ...a, acoes: [...a.acoes, defaultAction('notificar', journey)] })}>Adicionar ação</Button>
      </fieldset>

      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={a.ativo} onChange={(e) => setA({ ...a, ativo: e.target.checked })} />Ativa</label>
      <div className="flex justify-between gap-2 border-t border-line pt-4">
        <Button onClick={onClose}>Voltar</Button>
        <Button variant="primary" loading={save.isPending} disabled={a.nome.trim().length < 1} onClick={() => save.mutate()}>Salvar automação</Button>
      </div>
    </div>
  );
}
