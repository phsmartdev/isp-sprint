/** Um módulo por dentro: disponibilidade, funcionalidades, regras, dependências e histórico. As mudanças ficam pendentes até a revisão do impacto. */
import { lazy, Suspense, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowLeft, CheckCircle2, CircleSlash, Link2 } from 'lucide-react';
import { MODULE_LABELS, RELEASE_MODES, RELEASE_MODE_LABELS, type BusinessModule } from '@isp/domain';
import { api, qs } from '../../../lib/api';
import { fmtDateTime } from '../../../lib/format';
import { Button, Chip, ErrorState, LoadingRows, Notice, Pagination, Tabs } from '../../../components/ui/primitives';
import { Modal, useToast } from '../../../components/ui/overlay';
import { errMsg } from '../../../features/contracts/shared';
import { Rules } from './Rules';
import { ImpactView, MIN_NOTE, NoteField, PendingBar, SituationChip, configOf, nameOf, sameConfig, shortLabel, useDirty, useImpact, useLeave, useRefreshPolicies, type Config, type Feature, type ModuleRow } from './shared';

const ContractSettings = lazy(() => import('../ContractSettings').then((m) => ({ default: m.AdminContractSettings })));
const BudgetAccess = lazy(() => import('./BudgetAccess').then((m) => ({ default: m.BudgetAccess })));
/** Módulos com configuração própria (os links antigos `?cfg=<módulo>` abrem aqui). */
export const OWN_SETTINGS: readonly BusinessModule[] = ['contratos', 'orcamento'];
export type SectionKey = 'disponibilidade' | 'funcionalidades' | 'regras' | 'dependencias' | 'historico' | 'config';

export function Detail({ m, items, section, onSection, onBack }: { m: ModuleRow; items: ModuleRow[]; section: SectionKey; onSection: (s: SectionKey) => void; onBack: () => void }) {
  const toast = useToast(), refresh = useRefreshPolicies(), leave = useLeave();
  // `base`: como estava quando a edição começou. O servidor recusa se outra pessoa tiver mudado no meio.
  const [edit, setEdit] = useState<{ base: Config; next: Config } | null>(null), [review, setReview] = useState(false), [note, setNote] = useState('');
  const saved = configOf(m), v = edit?.next ?? saved, diff = edit ? +(v.enabled !== edit.base.enabled) + +(v.mode !== edit.base.mode) + [...new Set([...v.disabledFeatures, ...edit.base.disabledFeatures])].filter((k) => v.disabledFeatures.includes(k) !== edit.base.disabledFeatures.includes(k)).length : 0;
  const set = (p: Partial<Config>) => { const base = edit?.base ?? saved, next = { ...v, ...p }; setEdit(sameConfig(base, next) ? null : { base, next }); };
  useDirty(diff > 0);
  const impact = useImpact(m.key, review ? { type: 'modulo', ...v } : null);
  const save = useMutation({ mutationFn: () => api(`/admin/modules/${m.key}`, { method: 'PUT', body: { ...v, note, expected: edit!.base } }), onSuccess: () => { setEdit(null); setNote(''); setReview(false); refresh(); toast({ tone: 'success', message: `${m.label}: alteração salva` }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const rules = m.grants.filter((g) => !g.expired).length, tabs = [{ key: 'disponibilidade' as const, label: 'Disponibilidade' }, { key: 'funcionalidades' as const, label: 'Funcionalidades' }, { key: 'regras' as const, label: 'Liberações e bloqueios', count: rules }, { key: 'dependencias' as const, label: 'Dependências' }, { key: 'historico' as const, label: 'Histórico' }, ...(OWN_SETTINGS.includes(m.key) ? [{ key: 'config' as const, label: 'Configurações do módulo' }] : [])];
  return <div role="region" aria-label={`Módulo ${m.label}`} className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><button type="button" onClick={() => leave(onBack)} className="mb-2 inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"><ArrowLeft size={16} aria-hidden />Catálogo de módulos</button><h2 className="text-xl font-bold text-ink">{m.label}</h2><p className="max-w-3xl text-sm text-muted">{m.hint}</p></div><SituationChip of={m} /></div>
    <Tabs label={`Seções de ${m.label}`} tabs={tabs} value={section} onChange={onSection} />
    {section === 'disponibilidade' && <Availability m={m} v={v} set={set} onSection={onSection} rules={rules} />}
    {section === 'funcionalidades' && <Features m={m} v={v} set={set} />}
    {section === 'regras' && <Rules items={items} module={m} />}
    {section === 'dependencias' && <Dependencies m={m} items={items} />}
    {section === 'historico' && <History m={m} />}
    {section === 'config' && <Suspense fallback={<div className="card"><LoadingRows /></div>}><div id={`cfg-${m.key}`} role="region" aria-label={`Configuração do módulo ${m.label}`}>{m.key === 'orcamento' ? <BudgetAccess /> : <ContractSettings />}</div></Suspense>}
    <PendingBar count={diff}><Button onClick={() => { setEdit(null); setNote(''); }}>Desfazer</Button><Button variant="primary" onClick={() => setReview(true)}>Revisar e salvar</Button></PendingBar>
    {review && edit && <Modal open size="lg" onClose={() => setReview(false)} title={`Revisar mudança em ${m.label}`} footer={<><Button onClick={() => setReview(false)}>Voltar</Button><Button variant="primary" disabled={note.trim().length < MIN_NOTE || !impact.data} loading={save.isPending} onClick={() => save.mutate()}>Salvar {m.label}</Button></>}><div className="space-y-4"><ImpactView q={impact} /><NoteField id="md-note" value={note} onChange={setNote} /></div></Modal>}
  </div>;
}

type EditProps = { m: ModuleRow; v: Config; set: (p: Partial<Config>) => void };
function Availability({ m, v, set, rules, onSection }: EditProps & { rules: number; onSection: (s: SectionKey) => void }) {
  const on = m.features.filter((f) => !v.disabledFeatures.includes(f.key)).length;
  const effect = !v.enabled ? `${m.label} some do menu e das abas de outros módulos, e o servidor recusa o acesso de todos, inclusive de quem administra. Nenhuma liberação individual passa por cima. Nada é apagado.` : v.mode === 'todos' ? 'Todas as pessoas com nível no perfil acessam, menos quem tiver bloqueio.' : 'Só acessa quem tem liberação, própria ou da equipe, e nível no perfil.';
  const box = 'flex cursor-pointer items-start gap-3 border p-4';
  return <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]"><div className="card space-y-5 p-4 sm:p-5">
    <label className="flex items-start gap-3"><input type="checkbox" className="mt-0.5 h-5 w-5 accent-primary" checked={v.enabled} onChange={(e) => set({ enabled: e.target.checked })} /><span><b className="block text-ink">Ligado na empresa</b><span className="text-sm text-muted">Desligado, ninguém acessa.</span></span></label>
    <fieldset disabled={!v.enabled} className={clsx(!v.enabled && 'opacity-60')}><legend className="mb-2 text-sm font-semibold text-ink">Quem recebe acesso</legend><div className="grid gap-3 sm:grid-cols-2">{RELEASE_MODES.map((x) => <label key={x} className={clsx(box, v.mode === x ? 'border-primary bg-primary-soft' : 'border-line hover:border-line-strong')}><input type="radio" name={`modo-${m.key}`} className="mt-1 accent-primary" checked={v.mode === x} onChange={() => set({ mode: x })} /><span><b className="block text-sm text-ink">{RELEASE_MODE_LABELS[x]}</b><span className="text-[13px] text-muted">{x === 'todos' ? 'O nível de cada perfil decide.' : 'As regras de liberação decidem.'}</span></span></label>)}</div></fieldset>
    <Notice tone={v.enabled ? 'info' : 'warning'}>{effect}</Notice></div>
    <dl className="card divide-y divide-line text-sm">{([['Funcionalidades ligadas', `${on} de ${m.features.length}`, 'funcionalidades'], ['Regras vigentes', String(rules), 'regras'], ['Funcionalidades paradas', String(m.features.filter((f) => f.state === 'dependencia').length), 'dependencias']] as [string, string, SectionKey][]).map(([k, x, to]) => <div key={k} className="flex items-center justify-between gap-3 px-4 py-3"><dt className="text-text">{k}</dt><dd><button type="button" className="num font-semibold text-primary hover:underline" onClick={() => onSection(to)}>{x}</button></dd></div>)}<div className="px-4 py-3"><dt className="text-text">Última alteração</dt><dd className="text-ink">{m.updatedAt ? `${fmtDateTime(m.updatedAt)}${m.updatedByName ? `, por ${m.updatedByName}` : ''}` : 'Nunca alterado: vale o padrão'}</dd></div></dl></div>;
}

const needsText = (f: Feature) => [f.requires.length ? `Precisa de ${f.requires.map(nameOf).join(' e ')} ligado` : '', f.within ? `Faz parte de ${nameOf(f.within)}` : '', `Abre com nível em ${f.levels.map((l) => MODULE_LABELS[l]).join(' ou ')}`].filter(Boolean).join(' · ');
function Features({ m, v, set }: EditProps) {
  return <div className="card"><p className="px-4 py-3.5 text-sm text-muted">Vale para a empresa toda. Para liberar ou bloquear por pessoa ou equipe, use as regras do módulo.</p><ul>{m.features.map((f) => { const on = !v.disabledFeatures.includes(f.key); return <li key={f.key} className="border-t border-line"><label className={clsx('flex items-start gap-3 px-4 py-3.5', v.enabled && 'cursor-pointer')}><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-primary" disabled={!v.enabled} checked={on} onChange={(e) => set({ disabledFeatures: e.target.checked ? v.disabledFeatures.filter((x) => x !== f.key) : [...v.disabledFeatures, f.key] })} /><span className="min-w-0 flex-1 text-sm"><b className="block font-semibold text-ink">{f.label}</b><span className="block text-[13px] text-muted">{needsText(f)}</span>{!f.enforced && <span className="block text-[13px] text-warning-text">Desligar aqui esconde as telas. Para o servidor também recusar, desligue o módulo ou tire o nível do perfil.</span>}</span>{on && f.state === 'dependencia' && <Chip tone="orange">Parada por {nameOf(f.blockedBy)}</Chip>}</label></li>; })}</ul></div>;
}

function Dependencies({ m, items }: { m: ModuleRow; items: ModuleRow[] }) {
  const needs = m.features.filter((f) => f.requires.length || f.within), all = items.flatMap((x) => x.features), okay = (f: Feature) => f.state === 'ligada';
  const list = (title: string, empty: string, rows: { f: Feature; text: string }[]) => <div className="card"><p className="px-4 py-3.5 font-semibold text-ink">{title}</p>{rows.length ? <ul>{rows.map(({ f, text }) => <li key={f.key} className="flex items-start gap-3 border-t border-line px-4 py-3 text-sm">{okay(f) ? <CheckCircle2 size={18} aria-hidden className="mt-0.5 shrink-0 text-success-text" /> : <CircleSlash size={18} aria-hidden className="mt-0.5 shrink-0 text-muted" />}<span className="min-w-0"><b className="block font-semibold text-ink">{shortLabel(f.label)}</b><span className="text-muted">{text}</span></span></li>)}</ul> : <p className="border-t border-line px-4 py-4 text-sm text-muted">{empty}</p>}</div>;
  const state = (f: Feature) => ({ ligada: 'Funcionando', desligada: 'Desligada na empresa', dependencia: `Parada: ${nameOf(f.blockedBy)} está desligado`, modulo_desligado: `Parada: ${nameOf(f.module)} está desligado` })[f.state];
  return <div className="space-y-4"><div className="grid items-start gap-4 lg:grid-cols-2">
    {list('O que este módulo precisa', 'Nenhuma funcionalidade daqui depende de outro módulo.', needs.map((f) => ({ f, text: `${f.within ? `Faz parte de ${nameOf(f.within)}` : `Precisa de ${f.requires.map(nameOf).join(' e ')}`}. ${state(f)}.` })))}
    {list(`O que para se ${m.label} for desligado`, 'Nenhum outro módulo depende deste.', m.dependents.map((f) => ({ f: all.find((x) => x.key === f.key) ?? f, text: `Em ${nameOf(f.module)}. ${state(f)}.` })))}</div>
    <div className="card flex items-start gap-3 p-4 text-sm"><Link2 size={18} aria-hidden className="mt-0.5 shrink-0 text-muted" /><p className="text-text"><b className="text-ink">Continua disponível:</b> contas e pessoas, agenda e tarefas, catálogo, usuários, auditoria, notificações e integrações são da base e não dependem deste módulo. Usar os mesmos dados não cria dependência; a lista acima vem do catálogo do sistema.</p></div></div>;
}

function History({ m }: { m: ModuleRow }) {
  const [page, setPage] = useState(1), q = useQuery({ queryKey: ['admin', 'module-log', m.key, page], queryFn: () => api<{ items: { id: string; createdAt: string; actorName: string | null; label: string; details: string }[]; total: number; pageSize: number }>(`/admin/logs${qs({ module: m.key, page, pageSize: 15 })}`) });
  if (q.isPending) return <div className="card"><LoadingRows /></div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return <div className="card"><ul aria-label="Histórico do módulo">{q.data.items.map((x) => <li key={x.id} className="grid gap-x-4 gap-y-1 border-b border-line px-4 py-3 text-sm md:grid-cols-[190px_minmax(0,1fr)]"><span className="text-muted"><span className="num block">{fmtDateTime(x.createdAt)}</span>{x.actorName ?? 'Sistema'}</span><span className="min-w-0"><b className="block text-ink">{x.label}</b><span className="break-words text-text">{x.details}</span></span></li>)}</ul>{!q.data.items.length && <p className="px-4 py-10 text-center text-sm text-muted">Nenhuma alteração registrada.</p>}{q.data.total > q.data.pageSize && <Pagination noun="alterações" page={page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />}</div>;
}
