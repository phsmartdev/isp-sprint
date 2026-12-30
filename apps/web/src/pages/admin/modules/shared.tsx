/** Peças comuns da central de módulos: tipos da API, situação, saída com alterações pendentes e a prévia de impacto. */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Users } from 'lucide-react';
import { BUSINESS_MODULE_LABELS, FEATURES, RELEASE_MODE_LABELS, type AccessLevel, type BusinessModule, type FeatureCause, type Module, type ReleaseMode } from '@isp/domain';
import { api } from '../../../lib/api';
import { fmtDate } from '../../../lib/format';
import { Chip, ErrorState, FormField, LoadingRows, Notice, Textarea, type Tone } from '../../../components/ui/primitives';
import { ConfirmDialog } from '../../../components/ui/overlay';

export type Grant = { id: string; subjectType: 'equipe' | 'usuario'; subjectId: string; subjectName: string; effect: 'liberar' | 'bloquear'; reason: string; validUntil: string | null; expired: boolean; createdAt: string; createdByName: string | null };
export type Feature = { key: string; module: BusinessModule; label: string; requires: BusinessModule[]; within: string | null; levels: Module[]; enforced: boolean; state: 'ligada' | 'desligada' | 'dependencia' | 'modulo_desligado'; blockedBy: string | null };
export type Config = { enabled: boolean; mode: ReleaseMode; disabledFeatures: string[] };
export type ModuleRow = Config & { key: BusinessModule; label: string; hint: string; saved: boolean; updatedAt: string | null; updatedByName: string | null; technical: Module[]; features: Feature[]; dependents: Feature[]; grants: Grant[] };
export type FeatureResult = { key: string; module: BusinessModule; label: string; on: boolean; level: AccessLevel; cause: FeatureCause | null; blockedBy: string | null; override?: { id: string | null; effect: 'liberar' | 'fechar'; level: AccessLevel | null; validUntil: string | null } | null };

export const MIN_NOTE = 10;
export const useModules = () => useQuery({ queryKey: ['admin', 'modules'], queryFn: () => api<{ items: ModuleRow[] }>('/admin/modules') });
/** Só o que uma mudança de política afeta; o resto do sistema não é recarregado. */
export function useRefreshPolicies() {
  const qc = useQueryClient();
  return useCallback(() => { for (const k of ['modules', 'access-matrix', 'access-review', 'access-preview', 'module-log', 'logs', 'actions']) void qc.invalidateQueries({ queryKey: ['admin', k] }); void qc.invalidateQueries({ queryKey: ['me'] }); }, [qc]);
}
export const configOf = (m: Config): Config => ({ enabled: m.enabled, mode: m.mode, disabledFeatures: m.disabledFeatures });
export const sameConfig = (a: Config, b: Config) => a.enabled === b.enabled && a.mode === b.mode && [...a.disabledFeatures].sort().join() === [...b.disabledFeatures].sort().join();
export type Situation = 'ligado' | 'liberados' | 'desligado';
export const situationOf = (c: Pick<Config, 'enabled' | 'mode'>): Situation => (!c.enabled ? 'desligado' : c.mode === 'liberados' ? 'liberados' : 'ligado');
const SITUATION: Record<Situation, { tone: Tone; label: string }> = { ligado: { tone: 'green', label: 'Ligado' }, liberados: { tone: 'orange', label: 'Só liberados' }, desligado: { tone: 'neutral', label: 'Desligado' } };
export const SituationChip = ({ of }: { of: Pick<Config, 'enabled' | 'mode'> }) => { const s = SITUATION[situationOf(of)]; return <Chip tone={s.tone}>{s.label}</Chip>; };
export const shortLabel = (label: string) => label.replace(/ \(.*\)$/, '');
export const nameOf = (key: string | null) => (key ? BUSINESS_MODULE_LABELS[key as BusinessModule] ?? shortLabel(FEATURES.find((f) => f.key === key)?.label ?? key) : '');
export const REASON_TEXT: Record<string, string> = {
  todos: 'Liberado para todos os perfis com acesso', nao_liberado: 'Só para liberados, e não há liberação', empresa_desligou: 'Desligado na empresa',
  pessoa_bloqueada: 'Bloqueado para a pessoa', pessoa_liberada: 'Liberado para a pessoa', perfil_liberado: 'Sempre liberado para o perfil (Diretoria e Administrador)', equipe_bloqueada: 'Bloqueado para a equipe', equipe_liberada: 'Liberado para a equipe',
};
export const causeText = (f: Pick<FeatureResult, 'cause' | 'blockedBy'>) => ({ modulo: 'módulo sem acesso', desligada: 'desligada na empresa', dependencia: `depende de ${nameOf(f.blockedBy)}, sem acesso`, funcionalidade_maior: `depende de ${nameOf(f.blockedBy)}, desligada`, perfil: 'perfil sem nível para abrir', pessoa: 'fechada para a pessoa' })[f.cause as FeatureCause] ?? '';

// ------------------------------------------------------------------ alterações pendentes
const LeaveCtx = createContext<{ setDirty: (v: boolean) => void; leave: (go: () => void) => void }>({ setDirty: () => {}, leave: (go) => go() });
/** Avisa a central que há alteração não salva enquanto o componente estiver na tela. */
export function useDirty(dirty: boolean) {
  const { setDirty } = useContext(LeaveCtx);
  useEffect(() => { setDirty(dirty); return () => setDirty(false); }, [dirty, setDirty]);
}
export const useLeave = () => useContext(LeaveCtx).leave;
/** Trocar de aba, clicar em qualquer link do sistema ou fechar a página pede confirmação antes de perder o que foi mudado. */
export function LeaveGuard({ children }: { children: ReactNode }) {
  const nav = useNavigate(), [dirty, setDirty] = useState(false), [next, setNext] = useState<{ go: () => void } | null>(null);
  useEffect(() => {
    if (!dirty) return;
    const unload = (e: BeforeUnloadEvent) => e.preventDefault();
    const click = (e: MouseEvent) => {
      const a = (e.target as Element).closest?.<HTMLAnchorElement>('a[href]');
      if (!a || a.target === '_blank' || a.origin !== location.origin || e.button || e.metaKey || e.ctrlKey || e.shiftKey || a.getAttribute('href')!.startsWith('#')) return;
      e.preventDefault(); e.stopPropagation(); setNext({ go: () => nav(a.pathname + a.search + a.hash) });
    };
    window.addEventListener('beforeunload', unload); document.addEventListener('click', click, true);
    return () => { window.removeEventListener('beforeunload', unload); document.removeEventListener('click', click, true); };
  }, [dirty, nav]);
  const leave = useCallback((go: () => void) => (dirty ? setNext({ go }) : go()), [dirty]), value = useMemo(() => ({ setDirty, leave }), [leave]);
  return <LeaveCtx.Provider value={value}>{children}
    <ConfirmDialog open={!!next} title="Descartar as alterações?" confirmLabel="Descartar" tone="danger" onCancel={() => setNext(null)} onConfirm={() => { const go = next!.go; setDirty(false); setNext(null); go(); }}><p>O que você mudou nesta tela ainda não foi salvo.</p></ConfirmDialog>
  </LeaveCtx.Provider>;
}

/** Barra que aparece só quando há algo a salvar. */
export function PendingBar({ count, children }: { count: number; children: ReactNode }) {
  if (!count) return null;
  return <div role="region" aria-label="Alterações não salvas" className="card sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 border-primary px-4 py-3 shadow-overlay"><span className="text-sm font-semibold text-ink">{count === 1 ? '1 alteração não salva' : `${count} alterações não salvas`}</span><div className="flex flex-wrap gap-2">{children}</div></div>;
}

export function NoteField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return <FormField label="Motivo" htmlFor={id} required hint={`Fica na auditoria. Pelo menos ${MIN_NOTE} caracteres.`}><Textarea id={id} rows={2} maxLength={500} value={value} onChange={(e) => onChange(e.target.value)} /></FormField>;
}

// ------------------------------------------------------------------ impacto
type Who = { total: number; items: { id: string; name: string; service?: boolean; whole?: boolean; features?: number }[] };
type Impact = {
  current: Config; proposed: Config; evaluated: number;
  confirmed: { affected: number; lose: Who; gain: Who; teams: { id: string; name: string; people: number; affected: number }[]; features: { key: string; label: string; external: boolean; lose: number; gain: number }[] };
  estimated: { silent: Who; expiring: number }; rules: { id: string; subjectType: string; subjectName: string; effect: string; validUntil: string | null }[];
};
export type Change = ({ type: 'modulo' } & Config) | { type: 'regra'; subjectType: 'equipe' | 'usuario'; subjectId: string; effect: 'liberar' | 'bloquear'; validUntil: string | null } | { type: 'retirar'; grantId: string };
export const useImpact = (module: string, change: Change | null) => useQuery({ queryKey: ['admin', 'impact', module, change], enabled: !!change, staleTime: 0, gcTime: 0, queryFn: () => api<Impact>(`/admin/modules/${module}/impact`, { method: 'POST', body: change }) });

export function People({ label, tone, who }: { label: string; tone: 'gain' | 'lose'; who: Who }) {
  const [all, setAll] = useState(false), shown = all ? who.items : who.items.slice(0, 8), Icon = tone === 'gain' ? ArrowUp : ArrowDown;
  return <div className="min-w-0 border border-line p-3"><p className="flex items-center gap-2 text-sm font-semibold text-ink"><Icon size={16} aria-hidden className={tone === 'gain' ? 'text-success-text' : 'text-danger-text'} />{label}: <span className="num">{who.total}</span></p>
    {who.total > 0 && <p className="mt-1.5 break-words text-sm text-text">{shown.map((p) => p.name + (p.service ? ' (integração)' : p.features && !p.whole ? ' (em parte)' : '')).join(', ')}{who.total > shown.length && (all ? ` e mais ${who.total - shown.length}` : <> <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setAll(true)}>e mais {who.total - shown.length}</button></>)}</p>}</div>;
}

/** O que muda e para quem, antes de confirmar. O servidor calcula com a mesma decisão da sessão e não grava nada. */
export function ImpactView({ q }: { q: ReturnType<typeof useImpact> }) {
  if (q.isPending) return <LoadingRows rows={4} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data, c = d.confirmed, outside = c.features.filter((f) => f.external && f.lose);
  const line = (x: Config) => <><SituationChip of={x} /><span className="text-sm text-muted">{x.enabled ? RELEASE_MODE_LABELS[x.mode] : 'Ninguém acessa'}</span></>;
  return <div className="space-y-4">
    {(d.current.enabled !== d.proposed.enabled || d.current.mode !== d.proposed.mode) && <dl className="grid gap-3 sm:grid-cols-2"><div className="border border-line p-3"><dt className="mb-1.5 text-xs font-semibold text-muted">Hoje</dt><dd className="flex flex-wrap items-center gap-2">{line(d.current)}</dd></div><div className="border border-primary p-3"><dt className="mb-1.5 text-xs font-semibold text-muted">Depois</dt><dd className="flex flex-wrap items-center gap-2">{line(d.proposed)}</dd></div></dl>}
    <div role="group" aria-label="Impacto confirmado" className="space-y-3"><p className="text-sm text-text"><b className="text-ink">Confirmado.</b> {c.affected ? `Muda o acesso de ${c.affected} de ${d.evaluated} pessoas, calculado uma a uma com as regras de hoje.` : `Nenhuma das ${d.evaluated} pessoas avaliadas ganha ou perde acesso agora.`}</p>
      {c.affected > 0 && <div className="grid gap-3 sm:grid-cols-2"><People label="Perdem acesso" tone="lose" who={c.lose} /><People label="Ganham acesso" tone="gain" who={c.gain} /></div>}
      {c.teams.length > 0 && <p className="flex items-start gap-2 text-sm text-text"><Users size={16} aria-hidden className="mt-0.5 shrink-0 text-muted" /><span><b className="text-ink">Equipes:</b> {c.teams.map((t) => `${t.name} (${t.affected} de ${t.people})`).join(', ')}</span></p>}
      {c.features.length > 0 && <ul className="divide-y divide-line border border-line text-sm">{c.features.map((f) => <li key={f.key} className="flex items-center justify-between gap-3 px-3 py-2"><span className="min-w-0 text-ink">{shortLabel(f.label)}{f.external && <span className="text-muted"> (outro módulo)</span>}</span><span className="num shrink-0 text-muted">{[f.lose && `−${f.lose}`, f.gain && `+${f.gain}`].filter(Boolean).join(' / ')}</span></li>)}</ul>}
      {outside.length > 0 && <Notice tone="warning">Também para em outro módulo: {outside.map((f) => shortLabel(f.label)).join(', ')}.</Notice>}</div>
    {(d.estimated.silent.total > 0 || d.estimated.expiring > 0) && <p role="group" aria-label="Impacto estimado" className="text-sm text-text"><b className="text-ink">Estimado.</b> {[d.estimated.silent.total > 0 && `A regra também muda para ${d.estimated.silent.total === 1 ? '1 pessoa' : `${d.estimated.silent.total} pessoas`} cujo perfil hoje não abre este módulo; elas só sentem se o perfil mudar.`, d.estimated.expiring > 0 && `${d.estimated.expiring === 1 ? '1 regra tem' : `${d.estimated.expiring} regras têm`} validade: o resultado muda quando vencer.`].filter(Boolean).join(' ')}</p>}
    {d.rules.length > 0 && <details className="text-sm"><summary className="cursor-pointer font-semibold text-ink">Regras que continuam ({d.rules.length})</summary><ul className="mt-2 space-y-1 text-text">{d.rules.map((r) => <li key={r.id}>{r.effect === 'liberar' ? 'Liberado' : 'Bloqueado'}: {r.subjectName}{r.validUntil ? `, até ${fmtDate(r.validUntil)}` : ''}</li>)}</ul></details>}
  </div>;
}
