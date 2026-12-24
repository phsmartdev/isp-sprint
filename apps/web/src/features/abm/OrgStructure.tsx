/**
 * Estrutura organizacional da conta (ABM 360). Organograma: a organização no topo, os cargos políticos (prefeito, vice),
 * e abaixo a estrutura administrativa agrupada em blocos. A lista serve para conferir a hierarquia e desativar.
 */
import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { CITY_HALL_TEMPLATE, ORG_UNIT_KIND_GROUPS, ORG_UNIT_KIND_LABELS, type OrgUnitKind } from '@isp/domain';
import { api } from '../../lib/api';
import { Button, FormField, Input, Select, Textarea } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/overlay';
import { errMsg } from '../contracts/shared';

export type OrgUnit = { id: string; name: string; kind: OrgUnitKind; parentId: string | null; notes: string | null; active: boolean; depth: number; rowVersion: number; holders?: { name: string; title: string | null }[] };
type Props = { abmId: string; orgName: string; isPublic: boolean; units: OrgUnit[] };

const PILL = 'min-h-9 px-3 text-sm font-semibold', ON = 'bg-primary text-white', OFF = 'border border-line bg-surface text-ink hover:bg-surface-2';

export function OrgStructure({ abmId, orgName, isPublic, units }: Props) {
  const toast = useToast(), qc = useQueryClient(), [view, setView] = useState<'organograma' | 'lista'>('organograma');
  const refresh = () => void qc.invalidateQueries({ queryKey: ['abm'] });
  const template = useMutation({
    mutationFn: () => api(`/abm/${abmId}/units/template`, { method: 'POST' }),
    onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Modelo de prefeitura criado. Inclua as secretarias em cada bloco.' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const toggle = useMutation({
    mutationFn: (u: OrgUnit) => api(`/abm/units/${u.id}`, { method: 'PATCH', body: { abmId, rowVersion: u.rowVersion, active: !u.active } }),
    onSuccess: () => refresh(), onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const live = units.filter((u) => u.active);
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
      <section className="card min-w-0 p-4" aria-label="Estrutura organizacional">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <p className="max-w-2xl text-sm text-muted">Hierarquia formal da organização (quem está abaixo de quem){isPublic ? ': primeiro os cargos políticos, depois a estrutura administrativa' : ''}. Ela não mede poder de influência; isso é avaliado nos stakeholders.</p>
          <div role="group" aria-label="Visão da estrutura" className="flex">
            {(['organograma', 'lista'] as const).map((k) => <button key={k} type="button" aria-pressed={view === k} className={clsx(PILL, view === k ? ON : OFF)} onClick={() => setView(k)}>{k === 'organograma' ? 'Organograma' : 'Lista'}</button>)}
          </div>
        </div>
        {!live.length && !units.length ? (
          <div className="grid place-items-center gap-3 border border-dashed border-line px-6 py-10 text-center">
            <p className="text-sm text-muted">Nenhuma unidade mapeada ainda.</p>
            {isPublic && <><Button variant="primary" loading={template.isPending} onClick={() => template.mutate()}>Começar pelo modelo de prefeitura</Button>
              <p className="max-w-md text-xs text-muted">Cria {CITY_HALL_TEMPLATE.filter((t) => t.kind === 'cargo_politico').map((t) => t.name).join(' e ')}, os gabinetes e três blocos para as secretarias. Tudo pode ser renomeado ou desativado depois.</p></>}
          </div>
        ) : view === 'organograma' ? <Chart orgName={orgName} units={live} /> : (
          <ul className="space-y-1">{units.map((u) => (
            <li key={u.id} className={clsx('flex items-center gap-2 px-2 py-1.5 text-sm', !u.active && 'text-muted')} style={{ marginLeft: u.depth * 20 }}>
              <span className="min-w-0 flex-1"><b className={clsx(!u.active && 'line-through')}>{u.name}</b> <span className="text-xs text-muted">· {ORG_UNIT_KIND_LABELS[u.kind]}{u.holders?.length ? ` · ${u.holders.map((h) => h.name).join(', ')}` : ''}</span></span>
              <button type="button" className="text-xs font-semibold text-muted hover:underline" onClick={() => toggle.mutate(u)}>{u.active ? 'Desativar' : 'Reativar'}</button>
            </li>
          ))}</ul>
        )}
      </section>
      <AddUnits abmId={abmId} isPublic={isPublic} units={live} onDone={refresh} />
    </div>
  );
}

/** Organograma: organização → cargos políticos → blocos administrativos com as unidades de cada um. */
function Chart({ orgName, units }: { orgName: string; units: OrgUnit[] }) {
  const ids = new Set(units.map((u) => u.id)), kids = (id: string) => units.filter((u) => u.parentId === id);
  const top = (u: OrgUnit) => !u.parentId || !ids.has(u.parentId);
  const political = units.filter((u) => u.kind === 'cargo_politico');
  const blocks = units.filter((u) => u.kind === 'bloco');
  const inBlock = new Set<string>(); const mark = (id: string) => { for (const k of kids(id)) { inBlock.add(k.id); mark(k.id); } }; blocks.forEach((b) => mark(b.id));
  const underPolitical = (p: OrgUnit) => kids(p.id).filter((k) => k.kind !== 'bloco' && k.kind !== 'cargo_politico');
  political.forEach((p) => underPolitical(p).forEach((k) => { inBlock.add(k.id); mark(k.id); }));
  const loose = units.filter((u) => u.kind !== 'cargo_politico' && u.kind !== 'bloco' && !inBlock.has(u.id) && (top(u) || political.some((p) => p.id === u.parentId)));
  const groups = [...blocks.map((b) => ({ id: b.id, title: b.name, items: kids(b.id).filter((k) => k.kind !== 'bloco') })), ...(loose.length ? [{ id: 'soltas', title: political.length || blocks.length ? 'Outras unidades' : 'Unidades', items: loose }] : [])];
  return (
    <div className="scroll-thin overflow-x-auto">
      <div className="mx-auto flex w-full flex-col items-center md:min-w-[640px]">
        <div className="max-w-full break-words bg-navy px-5 py-3 text-center font-display text-base font-bold uppercase tracking-wide text-white sm:px-8 sm:text-lg">{orgName}</div>
        {political.length > 0 && <>
          <Stem />
          <div className="relative flex w-full flex-wrap justify-center gap-4 pt-3" role="group" aria-label="Cargos políticos">
            {political.length > 1 && <span aria-hidden className="absolute left-[18%] right-[18%] top-0 h-px bg-line" />}
            {political.map((p, i) => (
              <div key={p.id} className="relative flex w-full flex-col sm:w-auto sm:min-w-[220px] sm:max-w-[320px] sm:flex-1">
                {political.length > 1 && <span aria-hidden className="absolute -top-3 left-1/2 h-3 w-px bg-line" />}
                <div className={clsx('px-4 py-3 text-center', i === 0 ? 'bg-primary text-white' : 'bg-primary-soft text-primary-text')}>
                  <p className="font-bold">{p.name}</p><Holders u={p} dark={i === 0} />
                </div>
                {underPolitical(p).length > 0 && <ul className="border border-t-0 border-line bg-surface">{underPolitical(p).map((k) => <li key={k.id} className="border-b border-line px-3 py-2 text-center text-sm last:border-b-0"><UnitText u={k} kids={kids} /></li>)}</ul>}
              </div>
            ))}
          </div>
        </>}
        {groups.length > 0 && <>
          <Stem />
          <div className={clsx('grid w-full items-start gap-4', groups.length === 1 ? 'grid-cols-1' : groups.length === 2 || groups.length === 4 ? 'md:grid-cols-2' : 'md:grid-cols-2 2xl:grid-cols-3')} role="group" aria-label="Estrutura administrativa">
            {groups.map((g) => (
              <section key={g.id} aria-label={g.title} className="border border-line bg-surface">
                <h3 className="bg-navy px-4 py-2.5 text-center text-xs font-bold uppercase tracking-wide text-white">{g.title}</h3>
                {!g.items.length ? <p className="px-4 py-4 text-center text-xs text-muted">Nenhuma unidade neste bloco ainda.</p> : (
                  <ul className="space-y-2 p-3">{g.items.map((k) => <li key={k.id} className="border border-line bg-surface-2 px-3 py-2 text-center text-sm"><UnitText u={k} kids={kids} /></li>)}</ul>
                )}
              </section>
            ))}
          </div>
        </>}
      </div>
    </div>
  );
}
const Stem = () => <span aria-hidden className="h-5 w-px bg-line" />;
function Holders({ u, dark }: { u: OrgUnit; dark?: boolean }) {
  if (!u.holders?.length) return null;
  return <p className={clsx('mt-0.5 text-xs', dark ? 'text-white/80' : 'text-muted')}>{u.holders.map((h) => h.name).join(', ')}</p>;
}
/** Nome da unidade, quem ocupa e as unidades abaixo dela (recuadas). */
function UnitText({ u, kids, level = 0 }: { u: OrgUnit; kids: (id: string) => OrgUnit[]; level?: number }): ReactNode {
  const sub = kids(u.id);
  return <>
    <p className={clsx(level ? 'text-xs text-ink' : 'font-semibold text-ink')}>{u.name}</p><Holders u={u} />
    {sub.length > 0 && level < 3 && <ul className="mt-1.5 space-y-1 border-t border-line pt-1.5 text-left">{sub.map((k) => <li key={k.id} className="pl-2" style={{ marginLeft: level * 8 }}><UnitText u={k} kids={kids} level={level + 1} /></li>)}</ul>}
  </>;
}

/** Incluir uma unidade ou várias de uma vez (uma por linha), na ordem digitada. */
function AddUnits({ abmId, isPublic, units, onDone }: { abmId: string; isPublic: boolean; units: OrgUnit[]; onDone: () => void }) {
  const toast = useToast(), [many, setMany] = useState(false);
  const [f, setF] = useState({ name: '', names: '', kind: (isPublic ? 'secretaria' : 'departamento') as OrgUnitKind, parentId: '' });
  const lines = f.names.split('\n').map((x) => x.trim()).filter((x) => x.length >= 2);
  const add = useMutation({
    mutationFn: () => many
      ? api<{ created: number; skipped: number }>(`/abm/${abmId}/units/bulk`, { method: 'POST', body: { names: lines, kind: f.kind, parentId: f.parentId || null } })
      : api(`/abm/${abmId}/units`, { method: 'POST', body: { name: f.name, kind: f.kind, parentId: f.parentId || null } }),
    onSuccess: (r) => {
      setF({ ...f, name: '', names: '' }); onDone();
      const b = r as { created?: number; skipped?: number };
      toast({ tone: 'success', message: many ? `${b.created} unidade(s) incluída(s)${b.skipped ? `; ${b.skipped} já existia(m) nesse nível` : ''}` : 'Unidade incluída na estrutura' });
    },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const kinds = ORG_UNIT_KIND_GROUPS.map((g) => ({ ...g, kinds: g.kinds.filter((k) => isPublic || k !== 'cargo_politico') })).filter((g) => g.kinds.length);
  return (
    <section className="card space-y-3 self-start p-4">
      <h2 className="font-bold text-ink">Incluir na estrutura</h2>
      <div role="group" aria-label="Quantas incluir" className="flex">{([[false, 'Uma'], [true, 'Várias']] as const).map(([k, l]) => <button key={l} type="button" aria-pressed={many === k} className={clsx(PILL, 'flex-1', many === k ? ON : OFF)} onClick={() => setMany(k)}>{l}</button>)}</div>
      {many
        ? <FormField label="Nomes (um por linha)" htmlFor="un-ns" required hint={lines.length ? `${lines.length} unidade(s), na ordem digitada` : 'Cole a lista: cada linha vira uma unidade'}><Textarea id="un-ns" rows={7} value={f.names} onChange={(e) => setF({ ...f, names: e.target.value })} placeholder={'Secretaria Municipal de Educação (SEMED)\nSecretaria Municipal de Saúde (SMS)'} /></FormField>
        : <FormField label="Nome" htmlFor="un-n" required><Input id="un-n" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></FormField>}
      <FormField label="Tipo" htmlFor="un-k" hint={f.kind === 'bloco' ? 'Agrupa unidades no organograma (ex.: Foco em desenvolvimento humano e social).' : f.kind === 'cargo_politico' ? 'Prefeito, vice-prefeito, governador… Aparecem no topo.' : undefined}>
        <Select id="un-k" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as OrgUnitKind })}>
          {kinds.map((g) => <optgroup key={g.label} label={g.label}>{g.kinds.map((k) => <option key={k} value={k}>{ORG_UNIT_KIND_LABELS[k]}</option>)}</optgroup>)}
        </Select>
      </FormField>
      <FormField label="Fica abaixo de" htmlFor="un-p"><Select id="un-p" value={f.parentId} onChange={(e) => setF({ ...f, parentId: e.target.value })}><option value="">Topo da organização</option>{units.map((u) => <option key={u.id} value={u.id}>{'— '.repeat(u.depth)}{u.name}</option>)}</Select></FormField>
      <Button variant="primary" disabled={many ? !lines.length : f.name.trim().length < 2} loading={add.isPending} onClick={() => add.mutate()}>{many && lines.length ? `Incluir ${lines.length}` : 'Incluir'}</Button>
    </section>
  );
}
