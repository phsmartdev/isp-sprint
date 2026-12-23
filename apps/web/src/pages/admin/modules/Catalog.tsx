/** Catálogo de módulos: a situação de cada um, com os indicadores servindo de filtro, e a revisão de acessos. */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Info, Layers, Power, ShieldAlert, UserCheck } from 'lucide-react';
import type { BusinessModule } from '@isp/domain';
import { api } from '../../../lib/api';
import { fmtDateTime } from '../../../lib/format';
import { Button, ErrorState, Input, LoadingRows, Select } from '../../../components/ui/primitives';
import { SituationChip, situationOf, type ModuleRow } from './shared';

const CARDS = [{ key: '', label: 'Módulos de negócio', icon: Layers }, { key: 'ligado', label: 'Ligados para todos', icon: CheckCircle2 }, { key: 'liberados', label: 'Só liberados', icon: UserCheck }, { key: 'desligado', label: 'Desligados', icon: Power }] as const;
const plain = (v: string) => v.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const live = (m: ModuleRow) => m.grants.filter((g) => !g.expired).length, expired = (m: ModuleRow) => m.grants.length - live(m), stopped = (m: ModuleRow) => m.features.filter((f) => f.state === 'dependencia').length;

export function Catalog({ items, onOpen }: { items: ModuleRow[]; onOpen: (m: BusinessModule, section?: string) => void }) {
  const [sp, setSp] = useSearchParams(), sit = sp.get('situacao') ?? '', only = sp.get('filtro') ?? '', text = sp.get('busca') ?? '';
  const set = (k: string, v: string) => setSp((p) => { if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });
  const rows = items.filter((m) => (!sit || situationOf(m) === sit) && (!text || plain(`${m.label} ${m.hint}`).includes(plain(text))) && (only !== 'vigentes' || live(m)) && (only !== 'vencidas' || expired(m)) && (only !== 'dependencia' || stopped(m)));
  return <div className="space-y-4">
    <div role="group" aria-label="Situação dos módulos" className="grid grid-cols-2 gap-3 lg:grid-cols-4">{CARDS.map(({ key, label, icon: Icon }) => { const on = sit === key; return <button key={key} type="button" aria-pressed={on} onClick={() => set('situacao', key)} className={clsx('card flex items-center gap-3 px-4 py-3.5 text-left', on ? '!border-primary bg-primary-soft' : 'hover:border-line-strong')}><span className={clsx('flex h-10 w-10 shrink-0 items-center justify-center text-ink', on ? 'bg-surface' : 'bg-primary-soft')}><Icon size={20} aria-hidden /></span><span className="min-w-0"><b className="num block text-[22px] leading-tight text-ink">{key ? items.filter((m) => situationOf(m) === key).length : items.length}</b><span className="block text-[13px] leading-tight text-ink">{label}</span></span></button>; })}</div>
    <div className="card overflow-hidden"><div className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_260px]"><Input aria-label="Buscar módulo" placeholder="Buscar por nome ou descrição" value={text} onChange={(e) => set('busca', e.target.value)} /><Select aria-label="Mostrar" value={only} onChange={(e) => set('filtro', e.target.value)}><option value="">Todos os módulos</option><option value="vigentes">Com regras vigentes</option><option value="vencidas">Com regras vencidas</option><option value="dependencia">Com funcionalidade parada</option></Select></div>
      <table className="w-full text-left text-sm"><caption className="sr-only">Módulos de negócio</caption>
        <thead className="bg-surface-2 text-xs text-muted max-md:sr-only"><tr><th scope="col" className="px-4 py-2.5 font-medium">Módulo</th><th scope="col" className="w-[130px] px-4 py-2.5 font-medium">Situação</th><th scope="col" className="w-[190px] px-4 py-2.5 font-medium">Funcionalidades ligadas</th><th scope="col" className="w-[150px] px-4 py-2.5 font-medium">Regras vigentes</th><th scope="col" className="w-[130px] px-4 py-2.5 font-medium"><span className="sr-only">Ação</span></th></tr></thead>
        <tbody>{rows.map((m) => { const on = m.features.filter((f) => f.state !== 'desligada').length; return <tr key={m.key} className="border-t border-line max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-2 max-md:px-4 max-md:py-3.5">
          <th scope="row" className="px-4 py-3.5 font-normal max-md:col-span-2 max-md:p-0"><b className="block text-[15px] text-ink">{m.label}</b><span className="block text-[13px] text-muted">{m.hint}</span></th>
          <td className="px-4 py-3.5 max-md:p-0"><SituationChip of={m} /></td>
          <td className="px-4 py-3.5 max-md:p-0 max-md:text-right"><span className="num font-semibold text-ink">{on}/{m.features.length}</span><span className="text-muted md:hidden"> funcionalidades</span>{stopped(m) > 0 && <span className="block text-xs text-warning-text">{stopped(m)} parada por dependência</span>}</td>
          <td className="px-4 py-3.5 max-md:p-0"><span className="num font-semibold text-ink">{live(m)}</span><span className="text-muted md:hidden"> regras vigentes</span>{expired(m) > 0 && <span className="block text-xs text-warning-text">{expired(m) === 1 ? '1 vencida' : `${expired(m)} vencidas`}</span>}</td>
          <td className="px-4 py-3.5 text-right max-md:p-0"><Button size="sm" aria-label={`Configurar ${m.label}`} onClick={() => onOpen(m.key)}>Configurar</Button></td></tr>; })}</tbody></table>
      {!rows.length && <p className="border-t border-line px-4 py-10 text-center text-sm text-muted">Nenhum módulo com este filtro.</p>}</div>
    <p className="text-sm text-muted">Usuários, contas e pessoas, catálogo, auditoria, notificações e integrações são a base do sistema e ficam sempre ligados. Desligar um módulo não apaga nada.</p>
    <Review onOpen={onOpen} />
  </div>;
}

type Finding = { code: string; kind: 'intencional' | 'possivel_excesso' | 'inconsistencia'; title: string; detail: string; module?: BusinessModule; items?: { id: string; name: string }[] };
const KIND = { inconsistencia: { label: 'Para corrigir', icon: AlertTriangle, tone: 'text-warning-text' }, possivel_excesso: { label: 'Possível excesso', icon: ShieldAlert, tone: 'text-warning-text' }, intencional: { label: 'Só para conferir', icon: Info, tone: 'text-muted' } } as const;
/** Só consulta quando a pessoa abre; nunca muda permissão. */
function Review({ onOpen }: { onOpen: (m: BusinessModule, section?: string) => void }) {
  const [open, setOpen] = useState(false), q = useQuery({ queryKey: ['admin', 'access-review'], enabled: open, queryFn: () => api<{ checkedAt: string; evaluated: number; items: Finding[] }>('/admin/access-review') });
  return <div className="card"><button type="button" aria-expanded={open} aria-controls="revisao-acessos" onClick={() => setOpen(!open)} className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left"><span><b className="block text-[15px] text-ink">Revisão de acessos</b><span className="text-[13px] text-muted">Regras vencidas, liberações sem efeito, dependências e quem administra. Só aponta, não muda nada.</span></span><ChevronDown size={20} aria-hidden className={clsx('shrink-0 text-muted transition-transform', open && 'rotate-180')} /></button>
    {open && <div id="revisao-acessos" className="border-t border-line">{q.isPending ? <LoadingRows rows={4} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <>
      {!q.data.items.some((x) => x.kind !== 'intencional') && <p className="flex items-center gap-2 px-4 py-3 text-sm text-ink"><CheckCircle2 size={18} aria-hidden className="text-success-text" />Nada para corrigir.</p>}
      {(['inconsistencia', 'possivel_excesso', 'intencional'] as const).map((k) => { const list = q.data.items.filter((x) => x.kind === k), { label, icon: Icon, tone } = KIND[k]; return list.length ? <div key={k}><p className="bg-surface-2 px-4 py-2 text-xs font-semibold text-muted">{label}</p><ul>{list.map((x, i) => <li key={x.code + i} className="flex items-start gap-3 border-t border-line px-4 py-3 text-sm first:border-t-0"><Icon size={18} aria-hidden className={clsx('mt-0.5 shrink-0', tone)} /><span className="min-w-0 flex-1"><b className="block text-ink">{x.title}</b><span className="text-text">{x.detail}</span>{x.items && x.items.length > 0 && <span className="block text-muted">{x.items.slice(0, 12).map((y) => y.name).join(', ')}{x.items.length > 12 ? ` e mais ${x.items.length - 12}` : ''}</span>}</span>{x.module && <Button size="sm" variant="ghost" aria-label={`Abrir ${x.title}`} onClick={() => onOpen(x.module!, x.code === 'dependencia' ? 'dependencias' : 'regras')}><ChevronRight size={18} aria-hidden /></Button>}</li>)}</ul></div> : null; })}
      <p className="border-t border-line px-4 py-2.5 text-xs text-muted">{q.data.evaluated} pessoas avaliadas em {fmtDateTime(q.data.checkedAt)}.</p></>}</div>}</div>;
}
