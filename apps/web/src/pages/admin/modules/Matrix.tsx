/** Matriz de acesso efetivo: módulos nas linhas; pessoas, perfis ou equipes nas colunas. Uma consulta por página. */
import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { BUSINESS_MODULES, BUSINESS_MODULE_LABELS, LEVEL_LABELS, MODULE_LABELS, PROFILE_KEYS, PROFILE_LABELS, type AccessLevel, type BusinessModule, type Module } from '@isp/domain';
import { api, qs } from '../../../lib/api';
import { useLookups } from '../../../lib/hooks';
import { Button, ErrorState, FormField, Input, LoadingRows, Pagination, Select } from '../../../components/ui/primitives';
import { Drawer, Modal, useToast } from '../../../components/ui/overlay';
import { MIN_NOTE, NoteField, REASON_TEXT, causeText, shortLabel, useModules, useRefreshPolicies, type FeatureResult } from './shared';
import { useMutation } from '@tanstack/react-query';
import { errMsg } from '../../../features/contracts/shared';
import { GrantDialog, RevokeDialog } from './Rules';
import { usePreview } from './Preview';

type Kind = 'integral' | 'parcial' | 'sem' | 'bloqueado';
type Cell = { kind: Kind; on: number; total: number; reason?: string; rule?: string | null };
type Column = { id: string; name: string; detail: string; cells: Record<BusinessModule, Cell>; levels?: Record<BusinessModule, { module: Module; level: AccessLevel }[]>; features?: FeatureResult[] };
type Data = { view: View; columns: Column[]; page?: number; pageSize?: number; total?: number };
type View = 'pessoa' | 'perfil' | 'equipe';
const KIND: Record<Kind, { label: string; cls: string }> = { integral: { label: 'Integral', cls: 'bg-success-soft text-success-text' }, parcial: { label: 'Parcial', cls: 'bg-warning-soft text-warning-text' }, sem: { label: 'Sem acesso', cls: 'bg-surface-2 text-muted' }, bloqueado: { label: 'Bloqueado', cls: 'bg-danger-soft text-danger-text' } };
const VIEWS: { key: View; label: string }[] = [{ key: 'pessoa', label: 'Por pessoa' }, { key: 'perfil', label: 'Por perfil' }, { key: 'equipe', label: 'Por equipe' }];

export function Matrix() {
  const [sp, setSp] = useSearchParams(), view = (VIEWS.find((x) => x.key === sp.get('ver'))?.key ?? 'pessoa') as View, page = Math.max(1, Number(sp.get('pagina')) || 1), profile = sp.get('perfil') ?? '', team = sp.get('equipe') ?? '', term = sp.get('busca') ?? '';
  const teams = useLookups().data?.teams ?? [], [text, setText] = useState(term), [cell, setCell] = useState<{ column: Column; module: BusinessModule } | null>(null);
  const set = (p: Record<string, string>) => setSp((s) => { s.delete('pagina'); for (const [k, v] of Object.entries(p)) if (v) s.set(k, v); else s.delete(k); return s; }, { replace: true });
  useEffect(() => { if (text === term) return; const t = setTimeout(() => set({ busca: text.trim() }), 350); return () => clearTimeout(t); }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = useQuery({ queryKey: ['admin', 'access-matrix', view, page, term, profile, team], placeholderData: keepPreviousData, queryFn: () => api<Data>(`/admin/access-matrix${qs({ view, page, pageSize: 10, q: view === 'perfil' ? undefined : term || undefined, profile: view === 'pessoa' ? profile || undefined : undefined, team: view === 'pessoa' ? team || undefined : undefined })}`) });
  const d = q.data?.view === view ? q.data : undefined;
  return <div className="card overflow-hidden"><div className="flex flex-wrap items-center gap-3 p-4"><div role="group" aria-label="Forma de ver" className="flex border border-line">{VIEWS.map((x) => <button key={x.key} type="button" aria-pressed={view === x.key} onClick={() => { setText(''); set({ ver: x.key === 'pessoa' ? '' : x.key, busca: '', perfil: '', equipe: '' }); }} className={clsx('h-10 px-4 text-sm font-semibold', view === x.key ? 'bg-primary text-on-primary' : 'bg-surface text-ink hover:bg-surface-2')}>{x.label}</button>)}</div>
      {view !== 'perfil' && <div className="min-w-[200px] flex-1"><Input aria-label={view === 'pessoa' ? 'Buscar pessoa' : 'Buscar equipe'} placeholder={view === 'pessoa' ? 'Buscar pessoa' : 'Buscar equipe'} value={text} onChange={(e) => setText(e.target.value)} /></div>}
      {view === 'pessoa' && <><div className="w-full sm:w-[180px]"><Select aria-label="Perfil" value={profile} onChange={(e) => set({ perfil: e.target.value })}><option value="">Todos os perfis</option>{PROFILE_KEYS.map((k) => <option key={k} value={k}>{PROFILE_LABELS[k]}</option>)}</Select></div><div className="w-full sm:w-[200px]"><Select aria-label="Equipe" value={team} onChange={(e) => set({ equipe: e.target.value })}><option value="">Todas as equipes</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></div></>}</div>
    <ul aria-label="Legenda" className="flex flex-wrap gap-x-5 gap-y-2 border-t border-line px-4 py-3 text-[13px] text-text">{(Object.keys(KIND) as Kind[]).map((k) => <li key={k} className="flex items-center gap-2"><span aria-hidden className={clsx('h-4 w-4 border border-current', KIND[k].cls)} />{KIND[k].label}</li>)}{view !== 'perfil' && <li className="ml-auto text-muted">Clique numa célula para dar ou retirar o acesso.</li>}</ul>
    {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !d ? <LoadingRows rows={9} /> : !d.columns.length ? <p className="border-t border-line px-4 py-10 text-center text-sm text-muted">Ninguém com este filtro.</p> : <div className={clsx('scroll-thin overflow-x-auto', q.isPlaceholderData && 'opacity-60')}><table className="w-full border-collapse text-sm"><caption className="sr-only">Acesso efetivo por módulo</caption>
      <thead><tr className="border-y border-line bg-surface-2"><th scope="col" className="sticky left-0 z-[1] min-w-[150px] bg-surface-2 px-4 py-2.5 text-left text-xs font-medium text-muted">Módulo</th>{d.columns.map((c) => <th key={c.id} scope="col" className="min-w-[112px] max-w-[150px] px-2 py-2.5 text-center align-bottom font-normal"><b className="line-clamp-2 text-[13px] leading-tight text-ink" title={c.name}>{c.name}</b><span className="block truncate text-xs text-muted" title={c.detail}>{c.detail}</span></th>)}</tr></thead>
      <tbody>{BUSINESS_MODULES.map((m) => <tr key={m} className="border-b border-line"><th scope="row" className="sticky left-0 z-[1] bg-surface px-4 py-2 text-left font-semibold text-ink">{BUSINESS_MODULE_LABELS[m]}</th>{d.columns.map((c) => { const x = c.cells[m]; return <td key={c.id} className="p-1.5"><button type="button" onClick={() => setCell({ column: c, module: m })} aria-label={`${BUSINESS_MODULE_LABELS[m]}, ${c.name}: ${KIND[x.kind].label}, ${x.on} de ${x.total}`} className={clsx('num flex h-10 w-full items-center justify-center text-sm font-semibold hover:outline hover:outline-1 hover:outline-primary', KIND[x.kind].cls)}>{x.kind === 'sem' && !x.on ? '–' : `${x.on}/${x.total}`}</button></td>; })}</tr>)}</tbody></table></div>}
    {d && d.total !== undefined && d.total > (d.pageSize ?? 10) && <Pagination noun={view === 'equipe' ? 'equipes' : 'pessoas'} page={page} pageSize={d.pageSize!} total={d.total} onPage={(n) => setSp((s) => { s.set('pagina', String(n)); return s; }, { replace: true })} />}
    <p className="border-t border-line px-4 py-3 text-[13px] text-muted">{view === 'equipe' ? 'O número é quantas pessoas da equipe acessam o módulo. Pessoas da mesma equipe podem ter acessos diferentes.' : view === 'perfil' ? 'Como ficaria alguém só com este perfil, sem equipe e sem regra própria.' : 'O número é quantas funcionalidades ligadas na empresa a pessoa abre. O que ela vê dentro de cada uma depende do nível do perfil e do registro.'}</p>
    {cell && <CellDrawer {...cell} view={view} onClose={() => setCell(null)} />}</div>;
}

/** Funcionalidades da pessoa. Com `userId`, cada item ganha Liberar (com nível), Fechar e Desfazer o ajuste, só para a pessoa. */
export function FeatureList({ items, userId, userName }: { items: FeatureResult[]; userId?: string; userName?: string }) {
  const [edit, setEdit] = useState<{ f: FeatureResult; effect: 'liberar' | 'fechar' | 'desfazer' } | null>(null);
  return <><ul className="divide-y divide-line border border-line text-sm">{items.map((f) => {
    const blocked = f.cause === 'modulo' || f.cause === 'desligada' || f.cause === 'funcionalidade_maior' || f.cause === 'dependencia';
    return <li key={f.key} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-3 py-2.5">
      <span className="min-w-0 flex-1"><span className="block text-ink">{shortLabel(f.label)}</span>
        {!f.on && f.override?.effect !== 'fechar' && <span className="text-[13px] text-muted">{causeText(f)}</span>}
        {f.override && <span className="block text-[13px] text-primary">{f.override.effect === 'liberar' ? `Liberada para a pessoa (${LEVEL_LABELS[f.override.level ?? 'proprio']})` : 'Fechada para a pessoa'}{f.override.validUntil ? ` até ${f.override.validUntil.split('-').reverse().join('/')}` : ''}</span>}</span>
      <span className="flex shrink-0 items-center gap-2"><span className={clsx('text-[13px] font-semibold', f.on ? 'text-success-text' : 'text-muted')}>{f.on ? LEVEL_LABELS[f.level] : 'Fechada'}</span>
        {userId && !blocked && <>
          {(!f.on || f.override?.effect === 'liberar') && <Button size="sm" variant={f.on ? 'secondary' : 'primary'} aria-label={`${f.on ? 'Mudar nível de' : 'Liberar'} ${shortLabel(f.label)}`} onClick={() => setEdit({ f, effect: 'liberar' })}>{f.on ? 'Nível' : 'Liberar'}</Button>}
          {f.on && <Button size="sm" aria-label={`Fechar ${shortLabel(f.label)}`} onClick={() => setEdit({ f, effect: 'fechar' })}>Fechar</Button>}
          {f.override?.id && <Button size="sm" aria-label={`Desfazer ajuste de ${shortLabel(f.label)}`} onClick={() => setEdit({ f, effect: 'desfazer' })}>Desfazer</Button>}
        </>}
        {userId && blocked && f.cause === 'desligada' && <span className="text-[11px] text-muted">ligar na empresa</span>}
      </span></li>;
  })}</ul>
  {edit && userId && <ItemDialog {...edit} userId={userId} userName={userName ?? ''} onClose={() => setEdit(null)} />}</>;
}

/** Liberar (com nível), fechar ou desfazer o ajuste de um item para a pessoa: motivo obrigatório, validade opcional, auditoria. */
function ItemDialog({ f, effect, userId, userName, onClose }: { f: FeatureResult; effect: 'liberar' | 'fechar' | 'desfazer'; userId: string; userName: string; onClose: () => void }) {
  const toast = useToast(), refresh = useRefreshPolicies();
  const [level, setLevel] = useState<'proprio' | 'equipe' | 'total'>((f.override?.level as 'proprio' | 'equipe' | 'total' | null) ?? 'proprio');
  const [until, setUntil] = useState(f.override?.validUntil ?? ''), [note, setNote] = useState('');
  const name = shortLabel(f.label);
  const save = useMutation({
    mutationFn: () => effect === 'desfazer'
      ? api(`/admin/user-features/${f.override!.id}/revoke`, { method: 'POST', body: { note } })
      : api(`/admin/users/${userId}/features`, { method: 'POST', body: { feature: f.key, effect, level: effect === 'liberar' ? level : null, reason: note, validUntil: until || null } }),
    onSuccess: () => { refresh(); toast({ tone: 'success', message: effect === 'desfazer' ? 'Ajuste desfeito' : effect === 'liberar' ? `${name} liberada para ${userName}` : `${name} fechada para ${userName}` }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const title = effect === 'desfazer' ? `Desfazer o ajuste de ${name}` : effect === 'liberar' ? `Liberar ${name} para ${userName}` : `Fechar ${name} para ${userName}`;
  return <Modal open size="md" onClose={onClose} title={title} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={note.trim().length < MIN_NOTE} loading={save.isPending} onClick={() => save.mutate()}>{effect === 'desfazer' ? 'Desfazer' : effect === 'liberar' ? 'Liberar' : 'Fechar'}</Button></>}>
    <div className="space-y-4">
      <p className="text-sm text-text">{effect === 'desfazer' ? 'Volta a valer o nível do perfil e a regra do módulo.' : effect === 'liberar' ? 'Só esta pessoa ganha acesso a este item. Os outros itens que dependem do mesmo nível continuam como estão para ela.' : 'Só esta pessoa perde o acesso a este item; o perfil e as outras pessoas não mudam.'}</p>
      {effect === 'liberar' && <FormField label="Nível" htmlFor="it-l"><Select id="it-l" value={level} onChange={(e) => setLevel(e.target.value as typeof level)}><option value="proprio">Próprio (o que é dela)</option><option value="equipe">Equipe (o da equipe dela)</option><option value="total">Total (tudo)</option></Select></FormField>}
      {effect !== 'desfazer' && <FormField label="Válido até (opcional)" htmlFor="it-v"><Input id="it-v" type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></FormField>}
      <NoteField id="it-n" value={note} onChange={setNote} />
    </div>
  </Modal>;
}
function CellDrawer({ column: c, module: m, view, onClose }: { column: Column; module: BusinessModule; view: View; onClose: () => void }) {
  const x = c.cells[m], q = usePreview(view === 'pessoa' ? c.id : '');
  // dar ou retirar o acesso daqui: a mesma regra da aba Regras (motivo obrigatório, impacto antes de gravar, auditoria)
  const mods = useModules().data?.items ?? [], row = mods.find((r) => r.key === m);
  const subjectType = view === 'pessoa' ? 'usuario' as const : 'equipe' as const;
  const grant = view === 'perfil' ? undefined : row?.grants.find((g) => g.subjectType === subjectType && g.subjectId === c.id && !g.expired);
  const [act, setAct] = useState<'liberar' | 'bloquear' | 'retirar' | null>(null);
  const hasAccess = x.kind === 'integral' || x.kind === 'parcial';
  const change = view !== 'perfil' && row && <section aria-label="Mudar acesso" className="space-y-2 border border-line p-3">
    <p className="text-sm font-semibold text-ink">Mudar o acesso de {c.name} a {BUSINESS_MODULE_LABELS[m]}</p>
    {grant && <p className="text-sm text-text">Regra atual: <b className="text-ink">{grant.effect === 'liberar' ? 'liberado' : 'bloqueado'}</b>{grant.validUntil ? ` até ${grant.validUntil.split('-').reverse().join('/')}` : ''} · {grant.reason}</p>}
    <div className="flex flex-wrap gap-2">
      {(!hasAccess || grant?.effect === 'bloquear') && <Button size="sm" variant="primary" onClick={() => setAct('liberar')}>Liberar {BUSINESS_MODULE_LABELS[m]}</Button>}
      {hasAccess && grant?.effect !== 'bloquear' && <Button size="sm" onClick={() => setAct('bloquear')}>Retirar acesso (bloquear)</Button>}
      {grant && <Button size="sm" onClick={() => setAct('retirar')}>Desfazer a regra</Button>}
    </div>
    {x.kind === 'parcial' && <p className="text-xs text-muted">Parcial = só alguns itens abertos. Libere ou feche item por item abaixo, só para esta pessoa, ou ajuste o nível do perfil em Perfis e permissões.</p>}
    {view === 'pessoa' && <p className="text-xs text-muted">A regra da pessoa vale acima da regra da equipe; o bloqueio vale acima da liberação. Item fechado por falta de nível no perfil: libere item por item na lista abaixo.</p>}
  </section>;
  const dialogs = row && <>{(act === 'liberar' || act === 'bloquear') && <GrantDialog items={mods} module={row} preset={{ subjectType, subjectId: c.id, effect: act }} onClose={() => setAct(null)} />}
    {act === 'retirar' && grant && <RevokeDialog g={{ ...grant, module: row }} onClose={() => setAct(null)} />}</>;
  const team = useQuery({ queryKey: ['admin', 'access-matrix', 'equipe-pessoas', c.id], enabled: view === 'equipe', queryFn: () => api<Data>(`/admin/access-matrix${qs({ view: 'pessoa', team: c.id, pageSize: 50 })}`) });
  return <Drawer open onClose={onClose} title={`${BUSINESS_MODULE_LABELS[m]}: ${c.name}`}><div className="space-y-4">{change}<p className="flex flex-wrap items-center gap-2 text-sm"><span className={clsx('px-2.5 py-1 text-xs font-semibold', KIND[x.kind].cls)}>{KIND[x.kind].label}</span><span className="text-text">{view === 'equipe' ? `${x.on} de ${x.total} pessoas acessam` : REASON_TEXT[x.reason ?? ''] ?? ''}</span></p>
    {view === 'pessoa' && (q.isPending ? <LoadingRows rows={5} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <>{q.data.rules.filter((r) => r.module === m).map((r) => <p key={r.id} className="border border-line p-3 text-sm text-text"><b className="text-ink">{r.effect === 'liberar' ? 'Liberação' : 'Bloqueio'} {r.subjectType === 'equipe' ? `da equipe ${r.subjectName}` : 'da pessoa'}{r.expired ? ' (vencida, sem efeito)' : ''}.</b> {r.reason}</p>)}<FeatureList items={q.data.features.filter((f) => f.module === m)} userId={c.id} userName={c.name} /></>)}
    {view === 'perfil' && <><dl className="divide-y divide-line border border-line text-sm">{c.levels![m].map((l) => <div key={l.module} className="flex justify-between gap-3 px-3 py-2.5"><dt className="text-ink">Nível em {MODULE_LABELS[l.module]}</dt><dd className="font-semibold text-text">{LEVEL_LABELS[l.level]}</dd></div>)}</dl><FeatureList items={c.features!.filter((f) => f.module === m)} /></>}
    {view === 'equipe' && <>{x.rule && <p className="border border-line p-3 text-sm text-text">A equipe tem {x.rule === 'liberar' ? 'uma liberação' : 'um bloqueio'} deste módulo.</p>}{team.isPending ? <LoadingRows rows={5} /> : team.isError ? <ErrorState error={team.error} onRetry={() => team.refetch()} /> : team.data.columns.length ? <><ul className="divide-y divide-line border border-line text-sm">{team.data.columns.map((p) => { const y = p.cells[m]; return <li key={p.id} className="flex items-start justify-between gap-3 px-3 py-2.5"><span className="min-w-0"><span className="block text-ink">{p.name}</span><span className="text-[13px] text-muted">{REASON_TEXT[y.reason ?? '']}</span></span><span className={clsx('num shrink-0 px-2 py-0.5 text-[13px] font-semibold', KIND[y.kind].cls)}>{y.on}/{y.total}</span></li>; })}</ul>{(team.data.total ?? 0) > team.data.columns.length && <p className="text-sm text-muted">Mostrando {team.data.columns.length} de {team.data.total}. Para ver todas, use a matriz por pessoa com o filtro desta equipe.</p>}</> : <p className="text-sm text-muted">Equipe sem pessoas ativas.</p>}</>}
  </div>{dialogs}</Drawer>;
}
