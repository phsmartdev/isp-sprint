import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { MKT_COLUMN_LABELS, MKT_PRIORITY_LABELS, MKT_PRIORITIES, SEO_SEVERITIES, type MktColumn, type MktPriority, type SeoArea, type SeoSeverity, type SeoWeights } from '@isp/domain';
import { api } from '../../../lib/api';
import { Button, Input, Select, Textarea } from '../../../components/ui/primitives';
import { Modal } from '../../../components/ui/overlay';
import { localDay } from '../studio/shared';

export const SEO_API = '/marketing/digital/seo', SEO_KEY = ['marketing', 'seo'];
export type Site = { id: string; host: string; brand: string; active: boolean; scProperty: string; important: string[]; weights: SeoWeights | null };
export type Run = { source: string; name: string; running: boolean; queued: boolean; nextAt: string; lastSuccessAt: string | null; error: string | null; errorKind: 'config' | 'credencial' | 'quota' | 'fonte' | 'coleta' | null; detail: string | null };
export type Numbers = { clicks: number; impressions: number; position: number | null };
export type CardLink = { cardId: string; code: number; column: MktColumn; title: string } | null;
export type Health = { score: number | null; areas: Record<SeoArea, number | null>; weights: SeoWeights; checked: number; known: number; at: string };
export type Range = { from: string; to: string };
export type Filters = Range & { compare: 'anterior' | 'ano'; device: string; country: string; text: string };
export type Ctx = { site: Site; people: { id: string; name: string }[]; filters: Filters; canEdit: boolean; canConfigure: boolean; act: (a: Activity) => void; grant: () => void };
export type Activity = { key: string; title: string; briefing: string; priority: MktPriority };
export const br = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—');
/** Termo ou título vindo de fora não pode virar fórmula ao abrir a planilha. */
export const plain = (v: string | null | undefined) => (/^[=+\-@\t]/.test(v ?? '') ? "'" + v : v ?? '');
export const query = (c: Ctx, extra: object = {}) => ({ site: c.site.id, ...c.filters, ...extra });

const TONE = { red: 'bg-danger-soft text-danger-text', orange: 'bg-warning-soft text-warning-text', blue: 'bg-primary-soft text-primary-text', green: 'bg-success-soft text-success-text', gray: 'bg-surface-2 text-text' } as const;
export type Tone = keyof typeof TONE;
export const Tag = ({ tone = 'gray', children }: { tone?: Tone; children: ReactNode }) => <span className={clsx('inline-block whitespace-nowrap px-2.5 py-1 text-xs font-semibold', TONE[tone])}>{children}</span>;
const SEVERITY: Record<SeoSeverity, Tone> = { critico: 'red', alto: 'orange', medio: 'blue', baixo: 'gray', informativo: 'gray' };
export const Severity = ({ v }: { v: SeoSeverity }) => <Tag tone={SEVERITY[v]}>{SEO_SEVERITIES[v]}</Tag>;

export function Card({ title, sub, action, children, className }: { title: ReactNode; sub?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={clsx('card flex min-w-0 flex-col gap-3 p-4', className)}><div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><h2 className="font-bold text-ink">{title}</h2>{sub && <p className="text-xs text-muted">{sub}</p>}</div>{action && <div className="min-w-0 max-w-full">{action}</div>}</div>{children}</section>;
}
export function Bar({ label, value, width, tone = 'bg-primary' }: { label: ReactNode; value: ReactNode; width: number; tone?: string }) {
  return <div><div className="flex justify-between gap-2 text-[13px] text-text"><span className="truncate">{label}</span><b className="num whitespace-nowrap text-ink">{value}</b></div><div className="mt-1 h-[7px] bg-surface-2"><div className={clsx('h-full', tone)} style={{ width: Math.max(0, Math.min(100, width)) + '%' }} /></div></div>;
}
export function Pick<T extends string>({ items, value, onChange, label }: { items: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void; label: string }) {
  return <div role="group" aria-label={label} className="scroll-thin flex min-w-0 max-w-full overflow-x-auto">{items.map(([k, t]) => <button key={k} type="button" aria-pressed={k === value} onClick={() => onChange(k)} className={clsx('-ml-px h-8 shrink-0 whitespace-nowrap border px-3 text-xs font-semibold first:ml-0', k === value ? 'relative z-10 border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface text-ink hover:bg-surface-2')}>{t}</button>)}</div>;
}
export type Col = { label: string; right?: boolean; className?: string };
export function Table({ cols, rows, min = 460, empty }: { cols: Col[]; rows: { key: string; cells: ReactNode[]; on?: boolean }[]; min?: number; empty: string }) {
  if (!rows.length) return <p className="py-8 text-center text-sm text-muted">{empty}</p>;
  return <div className="scroll-thin relative overflow-x-auto"><table className="w-full text-left text-[13px] text-ink" style={{ minWidth: min }}><thead className="bg-surface-2 text-xs text-muted"><tr>{cols.map((c, i) => <th key={i} scope="col" className={clsx('whitespace-nowrap px-2.5 py-2 font-semibold', c.right && 'text-right', c.className)}>{c.label || <span className="sr-only">Ações</span>}</th>)}</tr></thead><tbody className="divide-y divide-line">{rows.map((r) => <tr key={r.key} className={clsx(r.on && 'bg-primary-soft/50')}>{r.cells.map((c, i) => <td key={i} className={clsx('px-2.5 py-2.5 align-middle', cols[i]?.right && 'num whitespace-nowrap text-right', cols[i]?.className)}>{c}</td>)}</tr>)}</tbody></table></div>;
}
export const Filter = ({ label, children }: { label: string; children: ReactNode }) => <label className="block min-w-0 text-xs font-semibold text-ink">{label}<div className="mt-1">{children}</div></label>;

/** Cada fonte com problema diz o que houve e o que fazer. O que está parado por falta de cadastro leva à configuração. */
export function Sources({ runs, only, canConfigure, onGrant }: { runs: Run[]; only: string[]; canConfigure: boolean; onGrant?: () => void }) {
  const list = runs.filter((r) => only.includes(r.source) && (r.error || ((r.running || r.queued) && !r.lastSuccessAt))); if (!list.length) return null;
  const KIND = { config: ['gray', 'Falta configurar'], credencial: ['red', 'Acesso recusado'], quota: ['orange', 'Limite atingido'], fonte: ['orange', 'Fonte fora do ar'], coleta: ['red', 'Erro na coleta'] } as const;
  return <section className="card divide-y divide-line px-4 py-1" aria-label="Situação das fontes">{list.map((r) => { const [tone, name] = r.error && r.errorKind ? KIND[r.errorKind] : (['blue', 'Coletando'] as const); return <div key={r.source} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm"><Tag tone={tone}>{name}</Tag><p className="min-w-[220px] flex-1 text-text"><b className="text-ink">{r.name}.</b> {r.error ?? 'Primeira coleta em andamento. Os números aparecem aqui sozinhos.'}{r.error && r.lastSuccessAt && ` Mostrando os dados de ${br(r.lastSuccessAt)}.`}</p>{canConfigure && onGrant && r.source === 'busca' && r.errorKind === 'credencial' && <Button size="sm" variant="primary" onClick={onGrant}>Liberar acesso</Button>}{canConfigure && r.errorKind && ['config', 'credencial'].includes(r.errorKind) && <Link className="font-semibold text-primary-text" to="/settings/integrations">Abrir integrações</Link>}</div>; })}</section>;
}

/** Mostra a tarefa já criada ou o botão que cria. A mesma origem nunca gera duas tarefas abertas. */
export function Act({ link, onClick, label = 'Criar atividade', primary }: { link: CardLink; onClick: () => void; label?: string; primary?: boolean }) {
  if (link && link.column !== 'concluido') return <Link to={`/marketing/quadro?tarefa=${link.cardId}`} className="inline-flex h-8 items-center whitespace-nowrap text-xs font-semibold text-primary-text hover:underline" title={link.title}>MKT-{link.code} · {MKT_COLUMN_LABELS[link.column]}</Link>;
  return <Button size="sm" variant={primary ? 'primary' : 'secondary'} className="!text-xs" onClick={onClick}>{label}</Button>;
}
/** `send` permite usar o mesmo formulário a partir de outra origem, como uma menção ou um alerta. */
export function ActivityModal({ site, people, activity, me, onClose, send }: { site?: Site; send?: { path: string; body: object; key: string[] }; people: { id: string; name: string }[]; activity: Activity; me: string; onClose: (code?: number) => void }) {
  const qc = useQueryClient(), [f, setF] = useState({ title: activity.title.slice(0, 200), briefing: activity.briefing, ownerId: people.some((p) => p.id === me) ? me : '', dueOn: '', priority: activity.priority }), set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({ mutationFn: () => api<{ code: number }>(send?.path ?? `${SEO_API}/atividade`, { method: 'POST', body: { ...f, ...(send ? send.body : { site: site!.id, key: activity.key }), dueOn: f.dueOn || null } }), onSuccess: (r) => { void qc.invalidateQueries({ queryKey: send?.key ?? SEO_KEY }); onClose(r.code); } });
  return <Modal open onClose={() => onClose()} title="Nova atividade" footer={<><Button onClick={() => onClose()}>Cancelar</Button><Button variant="primary" loading={save.isPending} disabled={!f.ownerId || f.title.trim().length < 2} onClick={() => save.mutate()}>Enviar para o quadro</Button></>}>
    <div className="space-y-3 text-sm"><p className="text-muted">Entra no backlog do Quadro do Marketing. A liderança planeja na Sprint.</p>{save.isError && <p role="alert" className="text-danger-text">{save.error.message}</p>}
      <Filter label="Título"><Input value={f.title} maxLength={200} onChange={set('title')} /></Filter><Filter label="O que foi encontrado e quando está pronto"><Textarea rows={7} value={f.briefing} maxLength={8000} onChange={set('briefing')} /></Filter>
      <div className="grid gap-3 sm:grid-cols-3"><Filter label="Responsável"><Select value={f.ownerId} onChange={set('ownerId')}><option value="">Escolher</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Filter><Filter label="Prazo"><Input type="date" min={localDay()} value={f.dueOn} onChange={set('dueOn')} /></Filter><Filter label="Prioridade"><Select value={f.priority} onChange={set('priority')}>{MKT_PRIORITIES.map((p) => <option key={p} value={p}>{MKT_PRIORITY_LABELS[p]}</option>)}</Select></Filter></div></div></Modal>;
}
