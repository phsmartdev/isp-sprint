/**
 * Estrutura organizacional da conta (ABM 360). Organograma: a organização no topo, os cargos políticos (prefeito, vice),
 * e abaixo a estrutura administrativa agrupada em blocos. A lista serve para conferir a hierarquia e desativar.
 */
import { createContext, useContext, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { MessageSquareText, Pencil } from 'lucide-react';
import { CITY_HALL_TEMPLATE, INTEREST_LABELS, ORG_UNIT_KIND_GROUPS, ORG_UNIT_KIND_LABELS, STAKEHOLDER_ROLE_LABELS, STAKEHOLDER_ROLES, STANCE_LABELS, type Interest, type OrgUnitKind, type Stance, type StakeholderRole } from '@isp/domain';
import { api } from '../../lib/api';
import { Button, FormField, Input, Select, Textarea } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { StakeholderDrawerFor } from './stakeholders';
import { errMsg } from '../contracts/shared';

export type Holder = { id: string; name: string; title: string | null; roles: string[]; stance: string; interest: string; notes: string | null; history: string | null; resistance: string | null; sources: number };
export type OrgUnit = { id: string; name: string; kind: OrgUnitKind; parentId: string | null; notes: string | null; active: boolean; depth: number; rowVersion: number; holderName?: string | null; holderTitle?: string | null; holders?: Holder[] };
type Props = { abmId: string; contactId: string; orgName: string; isPublic: boolean; units: OrgUnit[] };
/** O que dá para fazer a partir de uma caixa do organograma: ver o que o marketing mapeou, editar a unidade, marcar o ocupante como stakeholder, abrir o stakeholder. */
type Act = { info: (x: { title: string; h?: Holder; unit?: OrgUnit }) => void; edit: (u: OrgUnit) => void; mark: (u: OrgUnit) => void; open: (stakeholderId: string) => void };
const Acts = createContext<Act | null>(null);
/** O stakeholder tem algo mapeado além do nome: classificação, papéis, observações, histórico, resistências ou fontes. */
const mapped = (h: Holder) => !!(h.notes || h.history || h.resistance || h.sources || h.roles.length || h.stance !== 'desconhecido' || h.interest !== 'desconhecido');

const PILL = 'min-h-9 px-3 text-sm font-semibold', ON = 'bg-primary text-white', OFF = 'border border-line bg-surface text-ink hover:bg-surface-2';

export function OrgStructure({ abmId, contactId, orgName, isPublic, units }: Props) {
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
  const [info, setInfo] = useState<{ title: string; h?: Holder; unit?: OrgUnit } | null>(null), [editing, setEditing] = useState<OrgUnit | null>(null), [marking, setMarking] = useState<OrgUnit | null>(null), [stake, setStake] = useState<string | null>(null);
  const acts: Act = { info: setInfo, edit: setEditing, mark: setMarking, open: setStake };
  return (
    <Acts.Provider value={acts}>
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
    {info && <InfoModal x={info} onClose={() => setInfo(null)} onOpen={(id) => { setInfo(null); setStake(id); }} />}
    {editing && <EditUnit abmId={abmId} u={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); refresh(); }} />}
    {marking && <MarkStakeholder abmId={abmId} contactId={contactId} u={marking} onClose={() => setMarking(null)} onDone={(id) => { setMarking(null); refresh(); setStake(id); }} />}
    <StakeholderDrawerFor id={stake} contactId={contactId} onClose={() => { setStake(null); refresh(); }} />
    </Acts.Provider>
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
                  <UnitHead u={p} strong dark={i === 0} /><People u={p} dark={i === 0} />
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
/** Nome da unidade, com o balão (informações da unidade) e o lápis (editar). */
function UnitHead({ u, strong, dark, small }: { u: OrgUnit; strong?: boolean; dark?: boolean; small?: boolean }) {
  const act = useContext(Acts)!;
  return <div className="group flex items-start justify-center gap-1">
    <p className={clsx(small ? 'text-xs text-ink' : strong ? 'font-bold' : 'font-semibold text-ink')}>{u.name}</p>
    {u.notes && <Balloon label={`Informações da unidade ${u.name}`} dark={dark} onClick={() => act.info({ title: u.name, unit: u })} />}
    <button type="button" aria-label={`Editar ${u.name}`} title="Editar unidade e ocupante" onClick={() => act.edit(u)} className={clsx('shrink-0 rounded p-0.5 opacity-60 hover:opacity-100 focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-70', dark ? 'text-white' : 'text-muted')}><Pencil size={13} aria-hidden /></button>
  </div>;
}
function Balloon({ label, dark, onClick }: { label: string; dark?: boolean; onClick: () => void }) {
  return <button type="button" aria-label={label} title="Ver o que o marketing mapeou" onClick={onClick} className={clsx('inline-flex shrink-0 items-center rounded-full p-0.5', dark ? 'text-white hover:bg-white/15' : 'text-primary hover:bg-primary-soft')}><MessageSquareText size={14} aria-hidden /></button>;
}
/** Quem ocupa a unidade: os stakeholders ligados a ela e, se ainda não for stakeholder, o ocupante (com o botão para marcar). */
function People({ u, dark }: { u: OrgUnit; dark?: boolean }) {
  const act = useContext(Acts)!, hs = u.holders ?? [];
  const plain = u.holderName && !hs.some((h) => h.name.trim().toLowerCase() === u.holderName!.trim().toLowerCase()) ? u.holderName : null;
  if (!hs.length && !plain) return null;
  const tone = dark ? 'text-white/85' : 'text-muted';
  return <ul className={clsx('mt-1 space-y-0.5 text-xs', tone)}>
    {hs.map((h) => <li key={h.id} className="flex items-center justify-center gap-1">
      <button type="button" className={clsx('font-semibold hover:underline', dark ? 'text-white' : 'text-ink')} onClick={() => act.open(h.id)}>{h.name}</button>
      <span className={clsx('px-1 text-[10px] font-bold uppercase tracking-wide', dark ? 'bg-white/15 text-white' : 'bg-primary-soft text-primary-text')}>Stakeholder</span>
      {mapped(h) && <Balloon label={`Informações mapeadas de ${h.name}`} dark={dark} onClick={() => act.info({ title: h.name, h, unit: u })} />}
    </li>)}
    {plain && <li className="flex flex-wrap items-center justify-center gap-x-1.5">
      <span className={dark ? 'text-white' : 'text-ink'}>{plain}{u.holderTitle ? <span className={tone}> · {u.holderTitle}</span> : null}</span>
      <button type="button" className={clsx('font-semibold hover:underline', dark ? 'text-white' : 'text-primary')} onClick={() => act.mark(u)}>Marcar como stakeholder</button>
    </li>}
  </ul>;
}
/** Nome da unidade, quem ocupa e as unidades abaixo dela (recuadas). */
function UnitText({ u, kids, level = 0 }: { u: OrgUnit; kids: (id: string) => OrgUnit[]; level?: number }): ReactNode {
  const sub = kids(u.id);
  return <>
    <UnitHead u={u} small={level > 0} /><People u={u} />
    {sub.length > 0 && level < 3 && <ul className="mt-1.5 space-y-1 border-t border-line pt-1.5 text-left">{sub.map((k) => <li key={k.id} className="pl-2" style={{ marginLeft: level * 8 }}><UnitText u={k} kids={kids} level={level + 1} /></li>)}</ul>}
  </>;
}

/** O que o marketing já mapeou sobre a pessoa (stakeholder) ou a unidade. */
function InfoModal({ x, onClose, onOpen }: { x: { title: string; h?: Holder; unit?: OrgUnit }; onClose: () => void; onOpen: (id: string) => void }) {
  const h = x.h, rows: [string, ReactNode][] = [];
  if (h) {
    if (h.title) rows.push(['Cargo', h.title]);
    if (h.roles.length) rows.push(['Papéis', h.roles.map((r) => STAKEHOLDER_ROLE_LABELS[r as StakeholderRole] ?? r).join(', ')]);
    if (h.stance !== 'desconhecido') rows.push(['Posição', STANCE_LABELS[h.stance as Stance] ?? h.stance]);
    if (h.interest !== 'desconhecido') rows.push(['Interesse', INTEREST_LABELS[h.interest as Interest] ?? h.interest]);
    if (h.notes) rows.push(['Observações', h.notes]);
    if (h.history) rows.push(['Histórico institucional', h.history]);
    if (h.resistance) rows.push(['Pontos de resistência', h.resistance]);
    if (h.sources) rows.push(['Fontes', `${h.sources} registrada(s) no perfil`]);
  }
  if (x.unit?.notes && (!h || x.unit.notes !== h.notes)) rows.push([h ? `Sobre ${x.unit.name}` : 'Sobre a unidade', x.unit.notes]);
  return <Modal open onClose={onClose} title={`Mapeado pelo marketing · ${x.title}`}
    footer={<><Button variant="ghost" onClick={onClose}>Fechar</Button>{h && <Button variant="primary" onClick={() => onOpen(h.id)}>Abrir o stakeholder</Button>}</>}>
    {!rows.length ? <p className="text-sm text-muted">Nada mapeado ainda.</p> : <dl className="divide-y divide-line text-sm">{rows.map(([k, v]) => <div key={k} className="grid gap-1 py-2.5 sm:grid-cols-[180px_1fr]"><dt className="text-muted">{k}</dt><dd className="whitespace-pre-line text-ink">{v}</dd></div>)}</dl>}
  </Modal>;
}

/** Editar a unidade: nome, ocupante (nome e cargo) e o que o marketing mapeou sobre ela. */
function EditUnit({ abmId, u, onClose, onDone }: { abmId: string; u: OrgUnit; onClose: () => void; onDone: () => void }) {
  const toast = useToast(), [f, setF] = useState({ name: u.name, holderName: u.holderName ?? '', holderTitle: u.holderTitle ?? '', notes: u.notes ?? '' });
  const save = useMutation({
    mutationFn: () => api(`/abm/units/${u.id}`, { method: 'PATCH', body: { abmId, rowVersion: u.rowVersion, name: f.name.trim(), holderName: f.holderName.trim() || null, holderTitle: f.holderTitle.trim() || null, notes: f.notes.trim() || null } }),
    onSuccess: () => { toast({ tone: 'success', message: 'Unidade atualizada' }); onDone(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  return <Modal open onClose={onClose} title={`Editar · ${u.name}`} footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={save.isPending} disabled={f.name.trim().length < 2} onClick={() => save.mutate()}>Salvar</Button></>}>
    <div className="space-y-3">
      <FormField label="Nome da unidade" htmlFor="eu-n" required><Input id="eu-n" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></FormField>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Quem ocupa" htmlFor="eu-h" hint="Ainda sem ser stakeholder"><Input id="eu-h" value={f.holderName} onChange={(e) => setF({ ...f, holderName: e.target.value })} placeholder="Ex.: Maria da Silva" /></FormField>
        <FormField label="Cargo" htmlFor="eu-t"><Input id="eu-t" value={f.holderTitle} onChange={(e) => setF({ ...f, holderTitle: e.target.value })} placeholder={u.kind === 'cargo_politico' ? u.name : 'Ex.: Secretária'} /></FormField>
      </div>
      <FormField label="O que o marketing mapeou sobre a unidade" htmlFor="eu-i" hint="Aparece no balão ao lado do nome."><Textarea id="eu-i" rows={4} maxLength={1000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></FormField>
    </div>
  </Modal>;
}

/** Marcar o ocupante como stakeholder: nome, cargo e unidade já preenchidos; o resto do perfil é completado em seguida. */
function MarkStakeholder({ abmId, contactId, u, onClose, onDone }: { abmId: string; contactId: string; u: OrgUnit; onClose: () => void; onDone: (stakeholderId: string) => void }) {
  const toast = useToast(), [f, setF] = useState({ name: u.holderName ?? '', title: u.holderTitle ?? (u.kind === 'cargo_politico' ? u.name : ''), roles: [] as StakeholderRole[] });
  const save = useMutation({
    mutationFn: async () => {
      const st = await api<{ id: string }>(`/accounts/${contactId}/stakeholders`, { method: 'POST', body: { person: { name: f.name.trim() }, title: f.title.trim() || null, unitId: u.id, roles: f.roles } });
      // o ocupante virou stakeholder: sai da caixa como texto e entra como stakeholder (se falhar, a caixa não duplica: o nome é o mesmo)
      await api(`/abm/units/${u.id}`, { method: 'PATCH', body: { abmId, rowVersion: u.rowVersion, holderName: null, holderTitle: null } }).catch(() => null);
      return st.id;
    },
    onSuccess: (id) => { toast({ tone: 'success', message: 'Stakeholder criado. Complete o perfil.' }); onDone(id); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const flip = (r: StakeholderRole) => setF({ ...f, roles: f.roles.includes(r) ? f.roles.filter((x) => x !== r) : [...f.roles, r] });
  return <Modal open onClose={onClose} title={`Marcar como stakeholder · ${u.name}`} footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={save.isPending} disabled={f.name.trim().length < 2} onClick={() => save.mutate()}>Marcar e completar o perfil</Button></>}>
    <div className="space-y-3">
      <p className="text-sm text-muted">Entra nos stakeholders da conta ligado a <b className="text-ink">{u.name}</b>. Em seguida abre o perfil para completar o resto, e ele já fica disponível nas Plays.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Nome" htmlFor="ms-n" required><Input id="ms-n" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></FormField>
        <FormField label="Cargo" htmlFor="ms-t"><Input id="ms-t" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></FormField>
      </div>
      <fieldset><legend className="text-sm font-semibold text-ink">Papéis (opcional)</legend>
        <div className="mt-1.5 flex flex-wrap gap-1.5">{STAKEHOLDER_ROLES.map((r) => <button key={r} type="button" aria-pressed={f.roles.includes(r)} onClick={() => flip(r)} className={clsx('min-h-8 px-2.5 text-xs font-semibold', f.roles.includes(r) ? ON : OFF)}>{STAKEHOLDER_ROLE_LABELS[r]}</button>)}</div>
      </fieldset>
    </div>
  </Modal>;
}

/** Incluir uma unidade ou várias de uma vez (uma por linha), na ordem digitada. */
function AddUnits({ abmId, isPublic, units, onDone }: { abmId: string; isPublic: boolean; units: OrgUnit[]; onDone: () => void }) {
  const toast = useToast(), [many, setMany] = useState(false);
  const [f, setF] = useState({ name: '', names: '', holderName: '', holderTitle: '', kind: (isPublic ? 'secretaria' : 'departamento') as OrgUnitKind, parentId: '' });
  const lines = f.names.split('\n').map((x) => x.trim()).filter((x) => x.length >= 2);
  const add = useMutation({
    mutationFn: () => many
      ? api<{ created: number; skipped: number }>(`/abm/${abmId}/units/bulk`, { method: 'POST', body: { names: lines, kind: f.kind, parentId: f.parentId || null } })
      : api(`/abm/${abmId}/units`, { method: 'POST', body: { name: f.name, kind: f.kind, parentId: f.parentId || null, holderName: f.holderName.trim() || null, holderTitle: f.holderTitle.trim() || null } }),
    onSuccess: (r) => {
      setF({ ...f, name: '', names: '', holderName: '', holderTitle: '' }); onDone();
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
        : <><FormField label="Nome" htmlFor="un-n" required><Input id="un-n" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></FormField>
          {f.kind !== 'bloco' && <div className="grid grid-cols-2 gap-2"><FormField label="Quem ocupa" htmlFor="un-h"><Input id="un-h" value={f.holderName} onChange={(e) => setF({ ...f, holderName: e.target.value })} /></FormField><FormField label="Cargo" htmlFor="un-t"><Input id="un-t" value={f.holderTitle} onChange={(e) => setF({ ...f, holderTitle: e.target.value })} /></FormField></div>}</>}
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
