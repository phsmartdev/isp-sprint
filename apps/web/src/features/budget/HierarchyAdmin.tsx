/**
 * Hierarquia do orçamento (administrador): Área → Setores → centros dos times.
 * Área: Diretoria e Gestores. Setor: Diretoria, Gestores (vêm da área) e Liderança Responsável.
 * Gestores da área valem em todos os setores dela; a liderança planeja e lança só no próprio setor.
 */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Building2, ChevronRight, Layers, Pencil, Plus, Users } from 'lucide-react';
import { api } from '../../lib/api';
import { Button, FormField, Input, Select } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { errMsg, type CostCenter, type Structure } from './shared';

type CC = CostCenter & { visible?: boolean };
type Draft = { id?: string; kind: 'area' | 'setor'; code: string; name: string; parentId: string | null; ownerIds: string[]; executorIds: string[]; directorId: string | null; active: boolean };

const GESTOR = ['gerencia', 'diretoria', 'administrador'];
const LIDER = ['supervisor', 'gerencia', 'diretoria', 'administrador'];

function People({ label, hint, users, value, onChange }: { label: string; hint: string; users: { id: string; name: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset className="sm:col-span-2">
      <legend className="text-sm font-semibold text-ink">{label}</legend>
      <p className="mb-1.5 text-xs text-muted">{hint}</p>
      {!users.length ? <p className="text-xs text-muted">Ninguém com o perfil exigido.</p> : (
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">{users.map((u) => (
          <label key={u.id} className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[rgb(var(--primary))]" checked={value.includes(u.id)} onChange={(e) => onChange(e.target.checked ? [...value, u.id] : value.filter((x) => x !== u.id))} />{u.name}</label>
        ))}</div>
      )}
    </fieldset>
  );
}

const names = (ids: string[] | undefined, st: Structure) => (ids ?? []).map((i) => st.users.find((u) => u.id === i)?.name).filter(Boolean).join(', ');

export function HierarchyAdmin({ st, onEditCenter }: { st: Structure; onEditCenter: (c: CC) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const all = (st.allCostCenters ?? st.costCenters) as CC[];
  const areas = all.filter((c) => c.kind === 'area');
  const sectorsOf = (id: string) => all.filter((c) => c.kind === 'setor' && c.parentId === id).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const teamsOf = (id: string) => all.filter((c) => c.kind !== 'area' && c.kind !== 'setor' && c.parentId === id);
  const loose = all.filter((c) => (c.kind ?? 'centro') === 'centro' && !c.parentId && c.active);
  const sectors = all.filter((c) => c.kind === 'setor' && c.active);
  const [d, setD] = useState<Draft | null>(null);
  const done = (m: string) => { qc.invalidateQueries({ queryKey: ['budget'] }); toast({ tone: 'success', message: m }); };
  const setup = useMutation({ mutationFn: () => api('/budget/setup', { method: 'POST' }), onSuccess: () => done('Área Comercial e setores criados'), onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const move = useMutation({ mutationFn: ({ id, parentId }: { id: string; parentId: string | null }) => api(`/budget/cost-centers/${id}`, { method: 'PATCH', body: { parentId } }), onSuccess: () => done('Centro movido'), onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const save = useMutation({
    mutationFn: (x: Draft) => {
      const people = { ownerIds: x.ownerIds, executorIds: x.kind === 'setor' ? x.executorIds : [], leaderId: x.kind === 'setor' ? x.executorIds[0] ?? null : null, directorId: x.directorId };
      return x.id
        ? api(`/budget/cost-centers/${x.id}`, { method: 'PATCH', body: { name: x.name, parentId: x.parentId, active: x.active, ...people } })
        : api('/budget/cost-centers', { method: 'POST', body: { code: x.code, name: x.name, kind: x.kind, parentId: x.parentId, memberIds: [], ...people } });
    },
    onSuccess: () => { setD(null); done('Hierarquia salva'); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const open = (c: CC) => setD({ id: c.id, kind: c.kind as 'area' | 'setor', code: c.code, name: c.name, parentId: c.parentId ?? null, ownerIds: c.ownerIds ?? [], executorIds: [...new Set([...(c.leaderId ? [c.leaderId] : []), ...(c.executorIds ?? [])])], directorId: c.directorId ?? null, active: c.active });
  const directors = st.users.filter((u) => u.profiles?.includes('diretoria'));
  const area = d?.parentId ? all.find((c) => c.id === d.parentId) : null;

  return (
    <section className="card p-0" aria-label="Hierarquia do orçamento">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-md font-bold text-ink">Hierarquia do orçamento</h2>
          <p className="text-xs text-muted">A <b>área</b> soma os setores e é acompanhada pela Diretoria e pelos Gestores. Cada <b>setor</b> planeja e lança o seu orçamento: Gestores da área valem em todos os setores; a Liderança Responsável, só no próprio. A Diretoria vê tudo.</p>
        </div>
        <Button size="sm" variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => setD({ kind: 'area', code: '', name: '', parentId: null, ownerIds: [], executorIds: [], directorId: null, active: true })}>Nova área</Button>
      </header>

      {!areas.length && (
        <div className="m-4 border border-line bg-surface-2 p-4 text-sm">
          <p className="mb-2 text-ink">Ainda não há área. Crie a área <b>Comercial</b> com os setores Comercial, Marketing, Sucesso do Cliente, Produto e Yepnet (os centros que já existem com esses nomes passam para dentro dela).</p>
          <Button variant="primary" loading={setup.isPending} onClick={() => setup.mutate()}>Criar área Comercial e setores</Button>
        </div>
      )}

      {areas.map((a) => (
        <div key={a.id} className={clsx('border-b border-line', !a.active && 'opacity-60')}>
          <div className="flex flex-wrap items-start justify-between gap-3 bg-surface-2/60 px-4 py-3">
            <div className="flex min-w-0 items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary text-white"><Building2 className="h-5 w-5" aria-hidden /></span>
              <div className="min-w-0">
                <p className="font-bold text-ink">Área · {a.name} <span className="text-xs font-normal text-muted">{a.code}</span></p>
                <p className="text-xs text-text"><b>Diretoria:</b> {a.directorId ? names([a.directorId], st) : 'todo o perfil Diretoria'} · <b>Gestores:</b> {names(a.ownerIds, st) || <span className="text-danger">nenhum definido</span>}</p>
              </div>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" icon={<Pencil className="h-4 w-4" />} onClick={() => open(a)}>Editar área</Button>
              <Button size="sm" variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => setD({ kind: 'setor', code: '', name: '', parentId: a.id, ownerIds: [], executorIds: [], directorId: null, active: true })}>Novo setor</Button>
            </div>
          </div>
          <ul className="divide-y divide-line">
            {sectorsOf(a.id).map((sct) => {
              const leads = [...new Set([...(sct.leaderId ? [sct.leaderId] : []), ...(sct.executorIds ?? [])])];
              const teams = teamsOf(sct.id);
              return (
                <li key={sct.id} className={clsx('flex flex-wrap items-start justify-between gap-3 py-2.5 pl-8 pr-4', !sct.active && 'opacity-60')}>
                  <div className="flex min-w-0 items-start gap-2">
                    <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden />
                    <div className="min-w-0">
                      <p className="font-semibold text-ink">Setor · {sct.name} <span className="text-xs font-normal text-muted">{sct.code}</span></p>
                      <p className="text-xs text-text"><b>Liderança responsável:</b> {names(leads, st) || <span className="text-danger">nenhuma definida</span>}</p>
                      <p className="text-xs text-muted"><b>Gestores:</b> {[names(a.ownerIds, st) && `${names(a.ownerIds, st)} (da área)`, names(sct.ownerIds, st)].filter(Boolean).join(' · ') || '—'}</p>
                      {teams.length > 0 && <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted"><Users className="h-3.5 w-3.5" aria-hidden />Times: {teams.map((t) => t.name).join(', ')}</p>}
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" icon={<Pencil className="h-4 w-4" />} onClick={() => open(sct)}>Editar setor</Button>
                </li>
              );
            })}
            {!sectorsOf(a.id).length && <li className="py-3 pl-8 text-sm text-muted">Nenhum setor nesta área.</li>}
          </ul>
        </div>
      ))}

      {loose.length > 0 && (
        <div className="px-4 py-3">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink"><Layers className="h-4 w-4" aria-hidden />Centros fora da hierarquia ({loose.length})</h3>
          <p className="mb-2 text-xs text-muted">Centros dos times e outros soltos. Coloque cada um no setor a que pertence: a liderança e os gestores passam a valer nele.</p>
          <ul className="divide-y divide-line border border-line">
            {loose.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0"><b className="text-ink">{c.code} · {c.name}</b>{c.teamId && <span className="ml-1 text-xs text-muted">(time)</span>}</span>
                <span className="flex flex-wrap items-center gap-2">
                  {sectors.length > 0 && (
                    <Select aria-label={`Setor de ${c.name}`} className="h-9 w-auto" value="" onChange={(e) => e.target.value && move.mutate({ id: c.id, parentId: e.target.value })}>
                      <option value="">Colocar no setor…</option>
                      {sectors.map((x) => <option key={x.id} value={x.id}>{all.find((y) => y.id === x.parentId)?.name ?? ''} › {x.name}</option>)}
                    </Select>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => onEditCenter(c)}>Editar</Button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {d && (
        <Modal open onClose={() => setD(null)} title={d.id ? `${d.kind === 'area' ? 'Área' : 'Setor'} ${d.name}` : d.kind === 'area' ? 'Nova área' : 'Novo setor'} footer={<><Button variant="ghost" onClick={() => setD(null)}>Cancelar</Button><Button variant="primary" disabled={!d.name.trim() || (!d.id && d.code.trim().length < 2)} loading={save.isPending} onClick={() => save.mutate(d)}>Salvar</Button></>}>
          <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
            <FormField label="Código" htmlFor="h-code" required><Input id="h-code" disabled={!!d.id} value={d.code} onChange={(e) => setD({ ...d, code: e.target.value.toUpperCase() })} placeholder={d.kind === 'area' ? 'A-COM' : 'MKT'} /></FormField>
            <FormField label="Nome" htmlFor="h-name" required><Input id="h-name" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder={d.kind === 'area' ? 'Comercial' : 'Marketing'} /></FormField>
            {d.kind === 'setor' && (
              <FormField label="Área" htmlFor="h-area" required className="sm:col-span-2"><Select id="h-area" value={d.parentId ?? ''} onChange={(e) => setD({ ...d, parentId: e.target.value || null })}>{areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></FormField>
            )}
            {d.kind === 'area' ? (
              <>
                <FormField label="Diretoria responsável" htmlFor="h-dir" hint="Quem tem perfil Diretoria vê tudo; aqui você indica quem responde por esta área." className="sm:col-span-2"><Select id="h-dir" value={d.directorId ?? ''} onChange={(e) => setD({ ...d, directorId: e.target.value || null })}><option value="">Toda a Diretoria</option>{directors.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></FormField>
                <People label="Gestores da área" hint="Valem em todos os setores da área: veem, planejam e aprovam na etapa da Gerência. Perfis Gerência ou Diretoria." users={st.users.filter((u) => u.profiles?.some((p) => GESTOR.includes(p)))} value={d.ownerIds} onChange={(ownerIds) => setD({ ...d, ownerIds })} />
              </>
            ) : (
              <>
                <People label="Liderança responsável" hint="Planeja e lança o orçamento deste setor (só deste). A primeira marcada aparece como líder. Perfis Supervisão ou Gerência." users={st.users.filter((u) => u.profiles?.some((p) => LIDER.includes(p)))} value={d.executorIds} onChange={(executorIds) => setD({ ...d, executorIds })} />
                <p className="text-xs text-muted sm:col-span-2"><b>Gestores que já valem aqui (da área):</b> {names(area?.ownerIds, st) || 'nenhum — defina na área'}</p>
                <People label="Gestores só deste setor (opcional)" hint="Além dos gestores da área." users={st.users.filter((u) => u.profiles?.some((p) => GESTOR.includes(p)) && !(area?.ownerIds ?? []).includes(u.id))} value={d.ownerIds} onChange={(ownerIds) => setD({ ...d, ownerIds })} />
              </>
            )}
            {d.id && <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="h-4 w-4 accent-[rgb(var(--primary))]" checked={d.active} onChange={(e) => setD({ ...d, active: e.target.checked })} />{d.kind === 'area' ? 'Área ativa' : 'Setor ativo'}</label>}
          </div>
        </Modal>
      )}
    </section>
  );
}
