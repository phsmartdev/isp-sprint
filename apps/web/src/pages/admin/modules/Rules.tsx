/** Liberações e bloqueios por equipe ou pessoa: a lista geral, a de cada módulo e os diálogos de criar e retirar. */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import type { BusinessModule } from '@isp/domain';
import { api } from '../../../lib/api';
import { fmtDate } from '../../../lib/format';
import { useLookups } from '../../../lib/hooks';
import { Button, Chip, FormField, Input, Pagination, Select } from '../../../components/ui/primitives';
import { Modal, useToast } from '../../../components/ui/overlay';
import { errMsg } from '../../../features/contracts/shared';
import { ImpactView, MIN_NOTE, NoteField, useImpact, useRefreshPolicies, type Change, type Grant, type ModuleRow } from './shared';

type Row = Grant & { module: ModuleRow };
export function Rules({ items, module }: { items: ModuleRow[]; module?: ModuleRow }) {
  const [adding, setAdding] = useState(false), [revoking, setRevoking] = useState<Row | null>(null), [text, setText] = useState(''), [mod, setMod] = useState(''), [kind, setKind] = useState(''), [when, setWhen] = useState(''), [page, setPage] = useState(1);
  const all: Row[] = (module ? [module] : items).flatMap((m) => m.grants.map((g) => ({ ...g, module: m }))), plain = (v: string) => v.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase(), size = 20;
  const rows = all.filter((g) => (!mod || g.module.key === mod) && (!kind || g.effect === kind || g.subjectType === kind) && (!when || (when === 'vencida') === g.expired) && (!text || plain(`${g.subjectName} ${g.reason}`).includes(plain(text)))), shown = rows.slice((page - 1) * size, page * size), first = (f: () => void) => { f(); setPage(1); };
  return <div className="card overflow-hidden"><div className="flex flex-wrap items-center justify-between gap-3 p-4"><p className="max-w-2xl text-sm text-muted">A regra da pessoa vale acima da regra da equipe, e o bloqueio vale acima da liberação. Nenhuma regra aumenta o nível do perfil nem abre um módulo desligado.</p><Button variant="primary" icon={<Plus size={17} />} onClick={() => setAdding(true)}>Nova regra</Button></div>
    {(all.length > 5 || !module) && <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2 lg:grid-cols-4"><Input aria-label="Buscar regra" placeholder="Buscar por nome ou motivo" value={text} onChange={(e) => first(() => setText(e.target.value))} />{!module && <Select aria-label="Módulo da regra" value={mod} onChange={(e) => first(() => setMod(e.target.value))}><option value="">Todos os módulos</option>{items.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</Select>}<Select aria-label="Tipo de regra" value={kind} onChange={(e) => first(() => setKind(e.target.value))}><option value="">Todos os tipos</option><option value="liberar">Liberações</option><option value="bloquear">Bloqueios</option><option value="equipe">De equipe</option><option value="usuario">De pessoa</option></Select><Select aria-label="Validade da regra" value={when} onChange={(e) => first(() => setWhen(e.target.value))}><option value="">Vigentes e vencidas</option><option value="vigente">Vigentes</option><option value="vencida">Vencidas</option></Select></div>}
    <ul aria-label="Regras">{shown.map((g) => <li key={g.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-4 py-3.5 text-sm md:flex-nowrap">
      <span className="w-[92px] shrink-0"><Chip tone={g.expired ? 'neutral' : g.effect === 'liberar' ? 'green' : 'red'}>{g.effect === 'liberar' ? 'Liberado' : 'Bloqueado'}</Chip></span>
      <span className="min-w-0 flex-1 basis-[200px]"><b className="text-ink">{g.subjectName}</b><span className="text-muted"> · {g.subjectType === 'equipe' ? 'equipe' : 'pessoa'}{!module && ` · ${g.module.label}`}</span><span className="block break-words text-[13px] text-text">{g.reason}</span></span>
      <span className="shrink-0 text-[13px] text-muted md:w-[190px]">{g.expired ? <b className="font-semibold text-warning-text">Venceu em {fmtDate(g.validUntil!)}</b> : g.validUntil ? `Até ${fmtDate(g.validUntil)}` : 'Sem prazo'}<span className="block">{fmtDate(g.createdAt)}{g.createdByName ? `, por ${g.createdByName}` : ''}</span></span>
      <Button size="sm" aria-label={`Retirar regra de ${g.subjectName}`} onClick={() => setRevoking(g)}>Retirar</Button></li>)}</ul>
    {!rows.length && <p className="border-t border-line px-4 py-10 text-center text-sm text-muted">{all.length ? 'Nenhuma regra com este filtro.' : module?.mode === 'liberados' ? 'Ninguém liberado ainda.' : 'Nenhuma exceção: vale o nível de cada perfil.'}</p>}
    {rows.length > size && <Pagination noun="regras" page={page} pageSize={size} total={rows.length} onPage={setPage} />}
    {adding && <GrantDialog items={items} module={module} onClose={() => setAdding(false)} />}{revoking && <RevokeDialog g={revoking} onClose={() => setRevoking(null)} />}</div>;
}

/** preset: abre já com a pessoa ou equipe e a regra escolhidas (vindo da matriz de acesso). */
export function GrantDialog({ items, module, onClose, preset }: { items: ModuleRow[]; module?: ModuleRow; onClose: () => void; preset?: { subjectType: 'equipe' | 'usuario'; subjectId: string; effect: 'liberar' | 'bloquear' } }) {
  const toast = useToast(), refresh = useRefreshPolicies(), lk = useLookups().data;
  const [v, setV] = useState({ module: (module?.key ?? '') as BusinessModule | '', subjectType: (preset?.subjectType ?? 'equipe') as 'equipe' | 'usuario', subjectId: preset?.subjectId ?? '', effect: (preset?.effect ?? 'liberar') as 'liberar' | 'bloquear', validUntil: '' }), [reason, setReason] = useState(''), [step, setStep] = useState<'regra' | 'impacto'>('regra');
  const m = items.find((x) => x.key === v.module), old = m?.grants.find((g) => g.subjectType === v.subjectType && g.subjectId === v.subjectId), options = v.subjectType === 'equipe' ? lk?.teams ?? [] : lk?.users ?? [], change: Change = { type: 'regra', subjectType: v.subjectType, subjectId: v.subjectId, effect: v.effect, validUntil: v.validUntil || null };
  const impact = useImpact(v.module, step === 'impacto' ? change : null), ready = !!v.module && !!v.subjectId && reason.trim().length >= MIN_NOTE;
  const add = useMutation({ mutationFn: () => api(`/admin/modules/${v.module}/grants`, { method: 'POST', body: { subjectType: v.subjectType, subjectId: v.subjectId, effect: v.effect, reason, validUntil: v.validUntil || null } }), onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Regra registrada' }); onClose(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return <Modal open size="lg" onClose={onClose} title={step === 'regra' ? `Liberar ou bloquear${module ? ` ${module.label}` : ''}` : 'Impacto da regra'} footer={step === 'regra' ? <><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!ready} onClick={() => setStep('impacto')}>Ver impacto</Button></> : <><Button onClick={() => setStep('regra')}>Voltar</Button><Button variant="primary" disabled={!impact.data} loading={add.isPending} onClick={() => add.mutate()}>Registrar regra</Button></>}>
    {step === 'impacto' ? <ImpactView q={impact} /> : <div className="space-y-4"><div className="grid gap-4 sm:grid-cols-2">
      {!module && <FormField label="Módulo" htmlFor="gd-m" className="sm:col-span-2" required><Select id="gd-m" value={v.module} onChange={(e) => setV({ ...v, module: e.target.value as BusinessModule })}><option value="">Escolha</option>{items.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select></FormField>}
      <FormField label="Para" htmlFor="gd-t"><Select id="gd-t" value={v.subjectType} onChange={(e) => setV({ ...v, subjectType: e.target.value as 'equipe' | 'usuario', subjectId: '' })}><option value="equipe">Uma equipe</option><option value="usuario">Uma pessoa</option></Select></FormField>
      <FormField label={v.subjectType === 'equipe' ? 'Equipe' : 'Pessoa'} htmlFor="gd-s" required><Select id="gd-s" value={v.subjectId} onChange={(e) => setV({ ...v, subjectId: e.target.value })}><option value="">Escolha</option>{options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></FormField>
      <FormField label="Regra" htmlFor="gd-e"><Select id="gd-e" value={v.effect} onChange={(e) => setV({ ...v, effect: e.target.value as 'liberar' | 'bloquear' })}><option value="liberar">Liberar o módulo</option><option value="bloquear">Bloquear o módulo</option></Select></FormField>
      <FormField label="Válida até (opcional)" htmlFor="gd-v"><Input id="gd-v" type="date" value={v.validUntil} onChange={(e) => setV({ ...v, validUntil: e.target.value })} /></FormField></div>
      <NoteField id="gd-r" value={reason} onChange={setReason} />
      {old && <p className="text-sm text-warning-text">Já existe uma regra para {old.subjectName} ({old.effect === 'liberar' ? 'liberado' : 'bloqueado'}). A nova entra no lugar dela.</p>}</div>}
  </Modal>;
}

export function RevokeDialog({ g, onClose }: { g: Row; onClose: () => void }) {
  const toast = useToast(), refresh = useRefreshPolicies(), [note, setNote] = useState(''), impact = useImpact(g.module.key, { type: 'retirar', grantId: g.id });
  const r = useMutation({ mutationFn: () => api(`/admin/module-grants/${g.id}/revoke`, { method: 'POST', body: { note } }), onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Regra retirada' }); onClose(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return <Modal open size="lg" onClose={onClose} title="Retirar regra" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={note.trim().length < MIN_NOTE || !impact.data} loading={r.isPending} onClick={() => r.mutate()}>Retirar regra</Button></>}>
    <div className="space-y-4"><p className="text-sm text-text">{g.effect === 'liberar' ? 'Liberação' : 'Bloqueio'} de {g.module.label} para <b className="text-ink">{g.subjectName}</b>. Sem ela, volta a valer a configuração do módulo.</p><ImpactView q={impact} /><NoteField id="rv-n" value={note} onChange={setNote} /></div></Modal>;
}
