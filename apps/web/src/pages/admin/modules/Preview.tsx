/** Prévia de acesso: pergunta ao servidor o que a pessoa pode e mostra de onde vem a decisão. Não entra como ela nem mostra dados dela. */
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { Check, Minus, ShieldCheck, ShieldX, X } from 'lucide-react';
import { BUSINESS_MODULES, BUSINESS_MODULE_LABELS, HOME_LABELS, LEVEL_LABELS, MODULE_LABELS, PROFILE_LABELS, SENSITIVE_ACTIONS, SENSITIVE_ACTION_LABELS, type AccessLevel, type BusinessModule, type HomeModel, type Module, type SensitiveAction } from '@isp/domain';
import { api } from '../../../lib/api';
import { fmtDate } from '../../../lib/format';
import { useLookups } from '../../../lib/hooks';
import { ErrorState, FormField, LoadingRows, Select } from '../../../components/ui/primitives';
import { REASON_TEXT, causeText, shortLabel, type FeatureResult, type ModuleRow } from './shared';
import { FeatureList } from './Matrix';

type Rule = { id: string; module: BusinessModule; subjectType: 'equipe' | 'usuario'; subjectName: string; effect: 'liberar' | 'bloquear'; reason: string; validUntil: string | null; expired: boolean };
export type PreviewData = {
  profiles: string[]; modules: Record<BusinessModule, { enabled: boolean; reason: string }>; access: Record<Module, AccessLevel>; profileAccess: Record<Module, AccessLevel>; actions: Record<SensitiveAction, boolean>;
  features: FeatureResult[]; teams: { id: string; name: string; lead: boolean }[]; rules: Rule[];
  home: { primary: HomeModel; available: HomeModel[]; scopes: Record<'comercial' | 'abm' | 'sprint' | 'sucesso_cliente' | 'geral', AccessLevel>; finance: boolean };
};
export const usePreview = (id: string) => useQuery({ queryKey: ['admin', 'access-preview', id], enabled: !!id, queryFn: () => api<PreviewData>(`/admin/access-preview/${id}`) });
const SCOPE: Record<AccessLevel, string> = { nenhum: 'não abre', proprio: 'só a própria carteira', equipe: 'os times que lidera', total: 'todos os registros da empresa' };

export function Preview({ items }: { items: ModuleRow[] }) {
  const [sp, setSp] = useSearchParams(), users = useLookups().data?.users ?? [], id = sp.get('pessoa') ?? '', mod = (BUSINESS_MODULES.find((m) => m === sp.get('mod')) ?? '') as BusinessModule | '', feat = sp.get('func') ?? '', action = (SENSITIVE_ACTIONS.find((a) => a === sp.get('acao')) ?? '') as SensitiveAction | '';
  const set = (p: Record<string, string>) => setSp((s) => { for (const [k, v] of Object.entries(p)) if (v) s.set(k, v); else s.delete(k); return s; }, { replace: true }), q = usePreview(id), d = q.data;
  return <div className="space-y-4"><div className="card grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-4">
      <FormField label="Usuário" htmlFor="ap-u"><Select id="ap-u" value={id} onChange={(e) => set({ pessoa: e.target.value })}><option value="">Escolha um usuário</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></FormField>
      <FormField label="Módulo" htmlFor="ap-m"><Select id="ap-m" value={mod} onChange={(e) => set({ mod: e.target.value, func: '' })}><option value="">Todos</option>{BUSINESS_MODULES.map((m) => <option key={m} value={m}>{BUSINESS_MODULE_LABELS[m]}</option>)}</Select></FormField>
      <FormField label="Funcionalidade" htmlFor="ap-f"><Select id="ap-f" value={feat} disabled={!mod} onChange={(e) => set({ func: e.target.value })}><option value="">{mod ? 'Todas' : 'Escolha o módulo antes'}</option>{items.find((m) => m.key === mod)?.features.map((f) => <option key={f.key} value={f.key}>{shortLabel(f.label)}</option>)}</Select></FormField>
      <FormField label="Ação sensível" htmlFor="ap-a"><Select id="ap-a" value={action} onChange={(e) => set({ acao: e.target.value })}><option value="">Nenhuma</option>{SENSITIVE_ACTIONS.map((a) => <option key={a} value={a}>{shortLabel(SENSITIVE_ACTION_LABELS[a])}</option>)}</Select></FormField></div>
    {!id ? <p className="card px-4 py-12 text-center text-sm text-muted">Escolha um usuário para ver o que ele acessa e por quê.</p> : q.isPending ? <div className="card"><LoadingRows /></div> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : d && <>
      {(mod || action) && <Verdict d={d} mod={mod} feat={d.features.find((f) => f.key === feat && f.module === mod)} action={action} company={items.find((m) => m.key === mod)} />}
      <Person d={d} />
      <div className="grid items-start gap-4 lg:grid-cols-2">{mod ? <div className="card space-y-3 p-4"><p className="font-semibold text-ink">Funcionalidades de {BUSINESS_MODULE_LABELS[mod]}</p><FeatureList items={d.features.filter((f) => f.module === mod)} /></div> : <div className="card"><p className="px-4 py-3.5 font-semibold text-ink">Módulos</p><ul>{BUSINESS_MODULES.map((m) => { const on = d.features.filter((f) => f.module === m && f.on).length; return <li key={m} className="border-t border-line"><button type="button" onClick={() => set({ mod: m })} className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-surface-2">{on ? <Check size={18} aria-hidden className="shrink-0 text-success-text" /> : <X size={18} aria-hidden className="shrink-0 text-muted" />}<span className="min-w-0 flex-1"><b className="block text-ink">{BUSINESS_MODULE_LABELS[m]}</b><span className="text-muted">{d.modules[m].enabled && !on ? 'Módulo liberado, mas o perfil não tem nível para abrir' : REASON_TEXT[d.modules[m].reason]}</span></span><span className="num shrink-0 text-muted">{on}/{d.features.filter((f) => f.module === m).length}</span></button></li>; })}</ul></div>}
        <div className="space-y-4"><div className="card"><p className="px-4 py-3.5 font-semibold text-ink">Nível por área</p><dl>{(Object.keys(d.access) as Module[]).map((t) => <div key={t} className="flex justify-between gap-3 border-t border-line px-4 py-2.5 text-sm"><dt className="text-ink">{MODULE_LABELS[t]}</dt><dd className="text-right text-text">{LEVEL_LABELS[d.access[t]]}{d.access[t] !== d.profileAccess[t] && <span className="block text-[13px] text-muted">O perfil daria {LEVEL_LABELS[d.profileAccess[t]]}, mas o módulo está fechado</span>}</dd></div>)}</dl></div>
          <div className="card"><p className="px-4 py-3.5 font-semibold text-ink">Ações sensíveis</p><ul>{SENSITIVE_ACTIONS.map((a) => <li key={a} className="flex items-start gap-3 border-t border-line px-4 py-2.5 text-sm">{d.actions[a] ? <Check size={18} aria-label="Permitida" className="shrink-0 text-success-text" /> : <X size={18} aria-label="Negada" className="shrink-0 text-muted" />}<span className="text-ink">{SENSITIVE_ACTION_LABELS[a]}</span></li>)}</ul></div></div></div></>}
  </div>;
}

function Person({ d }: { d: PreviewData }) {
  const leads = d.teams.filter((t) => t.lead), h = d.home, row = (k: string, v: string) => <div className="min-w-0"><dt className="text-xs text-muted">{k}</dt><dd className="break-words text-sm text-ink">{v}</dd></div>;
  return <dl className="card grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-4">{row('Perfis', d.profiles.map((p) => PROFILE_LABELS[p as keyof typeof PROFILE_LABELS] ?? p).join(', ') || 'Nenhum')}{row('Equipes', d.teams.map((t) => t.name).join(', ') || 'Nenhuma')}{row('Equipes que lidera', leads.map((t) => t.name).join(', ') || 'Nenhuma')}{row('Valores financeiros', h.finance ? 'Liberados' : 'Ocultos')}{row('Home principal', h.available.length ? HOME_LABELS[h.primary] : 'Sem acesso ao Início')}{row('Homes disponíveis', h.available.map((x) => HOME_LABELS[x]).join(', ') || 'Nenhuma')}<div className="min-w-0 sm:col-span-2"><dt className="text-xs text-muted">Abrangência no Início</dt><dd className="text-sm text-ink">{h.available.map((x) => (x === 'marketing' ? `ABM: ${LEVEL_LABELS[h.scopes.abm]}, Sprint: ${LEVEL_LABELS[h.scopes.sprint]}` : `${HOME_LABELS[x]}: ${LEVEL_LABELS[h.scopes[x]]}`)).join(' · ') || 'Nenhuma'}</dd></div></dl>;
}

type Step = { label: string; text: string; state: 'ok' | 'no' | 'none' };
/** Resultado e o caminho da decisão, na ordem em que o servidor decide. */
function Verdict({ d, mod, feat, action, company }: { d: PreviewData; mod: BusinessModule | ''; feat?: FeatureResult; action: SensitiveAction | ''; company?: ModuleRow }) {
  const on = mod ? d.features.filter((f) => f.module === mod && f.on) : [], opens = !mod || (feat ? feat.on : on.length > 0), allowed = opens && (!action || d.actions[action]), reason = mod ? d.modules[mod].reason : '', steps: Step[] = [];
  const rule = (type: 'usuario' | 'equipe'): Step => { const list = d.rules.filter((r) => r.module === mod && r.subjectType === type), live = list.filter((r) => !r.expired), hit = live.find((r) => r.effect === 'bloquear') ?? live[0], used = reason.startsWith(type === 'usuario' ? 'pessoa_' : 'equipe_'); return { label: type === 'usuario' ? 'Regra da pessoa' : 'Regra da equipe', state: used ? (hit?.effect === 'bloquear' ? 'no' : 'ok') : 'none', text: hit ? `${hit.effect === 'liberar' ? 'Liberado' : 'Bloqueado'}${type === 'equipe' ? ` pela equipe ${hit.subjectName}` : ''}${hit.validUntil ? ` até ${fmtDate(hit.validUntil)}` : ''}: ${hit.reason}${used ? '' : ' (outra regra decidiu antes)'}` : list.length ? 'Só regra vencida, sem efeito' : 'Nenhuma' }; };
  if (mod) {
    const decided = reason === 'todos' || reason === 'nao_liberado' || reason === 'perfil_liberado', level = feat ? feat.level : on.map((f) => f.level).sort((a, b) => Object.keys(LEVEL_LABELS).indexOf(b) - Object.keys(LEVEL_LABELS).indexOf(a))[0] ?? 'nenhum';
    steps.push({ label: 'Módulo na empresa', state: reason === 'empresa_desligou' ? 'no' : 'ok', text: reason === 'empresa_desligou' ? 'Desligado: ninguém acessa' : 'Ligado' }, rule('usuario'), rule('equipe'), { label: 'Quem recebe', state: decided ? (d.modules[mod].enabled ? 'ok' : 'no') : 'none', text: reason === 'perfil_liberado' ? REASON_TEXT.perfil_liberado! : company?.mode === 'liberados' ? 'Só equipes e pessoas liberadas' : 'Todos os perfis com acesso' });
    if (feat) steps.push({ label: 'Funcionalidade', state: feat.on ? 'ok' : feat.cause === 'modulo' || feat.cause === 'perfil' ? 'none' : 'no', text: feat.on ? 'Ligada na empresa' : causeText(feat).replace(/^./, (c) => c.toUpperCase()) });
    if (d.modules[mod].enabled) steps.push({ label: 'Nível do perfil', state: level === 'nenhum' ? (feat && feat.cause !== 'perfil' ? 'none' : 'no') : 'ok', text: level === 'nenhum' ? 'Sem nível para abrir' : `${LEVEL_LABELS[level]}: vê ${SCOPE[level]}` });
  }
  if (action) steps.push({ label: 'Ação sensível', state: d.actions[action] ? 'ok' : 'no', text: `${shortLabel(SENSITIVE_ACTION_LABELS[action])}: ${d.actions[action] ? 'permitida por um dos perfis' : 'nenhum perfil permite'}` });
  return <div role="status" className="card overflow-hidden"><p className={clsx('flex items-center gap-3 px-4 py-3.5 text-lg font-bold', allowed ? 'bg-success-soft text-success-text' : 'bg-danger-soft text-danger-text')}>{allowed ? <ShieldCheck size={24} aria-hidden /> : <ShieldX size={24} aria-hidden />}{allowed ? (mod && !feat && on.length < d.features.filter((f) => f.module === mod).length ? 'Acesso permitido em parte' : 'Acesso permitido') : 'Acesso bloqueado'}</p>
    <ol aria-label="Origem da decisão">{steps.map((s) => <li key={s.label} className="grid grid-cols-[20px_minmax(0,1fr)] items-start gap-x-3 border-t border-line px-4 py-2.5 text-sm sm:grid-cols-[20px_170px_minmax(0,1fr)]">{s.state === 'ok' ? <Check size={18} aria-hidden className="text-success-text" /> : s.state === 'no' ? <X size={18} aria-hidden className="text-danger-text" /> : <Minus size={18} aria-hidden className="text-muted" />}<b className="font-semibold text-ink">{s.label}</b><span className="text-text max-sm:col-start-2">{s.text}</span></li>)}</ol>
    {allowed && <p className="border-t border-line px-4 py-3 text-[13px] text-muted">Dentro da tela, cada registro ainda confere dono, equipe, setor, centro de custo ou área privada. Isso depende do registro e não entra nesta prévia.</p>}</div>;
}
