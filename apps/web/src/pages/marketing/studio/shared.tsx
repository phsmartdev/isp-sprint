import { useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Globe, Mail, MoreHorizontal, type LucideIcon } from 'lucide-react';
import type { MarketingClassification } from '@isp/domain';

export type StudioEntry = {
  id: string; kind: 'editorial' | 'material' | 'bio' | 'trafego'; audience: string; state: string; title: string; description: string; channel: string; link: string | null;
  scheduledOn: string | null; publishedOn: string | null; taskId: string | null; ownerId: string; supervisorId: string | null; managerId: string | null; revision: number; position: number;
  fileName: string | null; fileMime?: string | null; reviewNote: string | null; updatedAt: string; approvalStage: string; classification: MarketingClassification | null;
  bioDetails?: { block: string; buttonLabel: string } | null; mediaIds?: string[]; campaignId?: string | null; hidden?: boolean; displayFrom?: string | null; displayUntil?: string | null; approvedAt?: string | null;
};
export type StudioTask = { id: string; title: string; code: number; sprint?: string | null };
export type Person = { id: string; name: string };
export type Publication = { configured: boolean; targets: { target: string; enabled: boolean; generation: number; deliveredGeneration: number; withdrawPending: boolean; lastDeliveryAt: string | null; leaseExpiresAt: string | null; lastError: string | null }[] };

export const channelNames: Record<string, string> = { wordpress: 'WordPress', ga4: 'GA4', search_console: 'Search Console', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', spotify: 'Spotify', newsletter: 'Newsletter', institucional: 'Institucional' };
export const stageNames: Record<string, string> = { operacao: 'Operação', supervisor: 'Supervisor', gestor: 'Gestor', concluida: 'Concluída' };
export const actionNames: Record<string, string> = { enviar: 'Enviar para revisão', aprovar: 'Aprovar revisão', devolver: 'Solicitar ajustes', liberar: 'Liberar', revogar: 'Revogar', reabrir: 'Reabrir', registrar: 'Registrar publicação' };

/** Situação na linguagem do calendário e das aprovações. */
export const STATUS: Record<string, { label: string; tone: 'gray' | 'orange' | 'green' | 'red' }> = {
  rascunho: { label: 'Planejado', tone: 'gray' }, ajustes: { label: 'Ajustes solicitados', tone: 'orange' }, revisao: { label: 'Em aprovação', tone: 'orange' },
  aprovado: { label: 'Aprovado', tone: 'green' }, liberado: { label: 'Liberado', tone: 'green' }, publicado: { label: 'Publicado', tone: 'green' }, revogado: { label: 'Revogado', tone: 'red' },
};
const DOT = { gray: 'bg-[#7B8590]', orange: 'bg-[#F97316]', green: 'bg-[#2E9E2A]', red: 'bg-danger' };
const SOFT = { gray: 'bg-surface-2 text-text', orange: 'bg-warning-soft text-ink', green: 'bg-success-soft text-ink', red: 'bg-danger-soft text-ink' };
export const Dot = ({ state, className }: { state: string; className?: string }) => <span aria-hidden className={clsx('h-2 w-2 shrink-0 rounded-circle', DOT[STATUS[state]?.tone ?? 'gray'], className)} />;
export const StatusChip = ({ state, label, className }: { state: string; label?: string; className?: string }) => (
  <span className={clsx('inline-flex items-center gap-2 px-2.5 py-1 text-xs font-medium', SOFT[STATUS[state]?.tone ?? 'gray'], className)}><Dot state={state} />{label ?? STATUS[state]?.label ?? state}</span>
);

/** Logotipos simplificados das redes, nas cores de cada uma. */
export function ChannelIcon({ channel, size = 20, className }: { channel: string; size?: number; className?: string }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true, className: clsx('shrink-0', className) } as const;
  switch (channel) {
    case 'instagram': return <svg {...p} fill="none" strokeWidth="2"><defs><linearGradient id="ig-grad" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#FDB022" /><stop offset=".5" stopColor="#E1306C" /><stop offset="1" stopColor="#7B2FF7" /></linearGradient></defs><rect x="3" y="3" width="18" height="18" rx="5" stroke="url(#ig-grad)" /><circle cx="12" cy="12" r="4.2" stroke="url(#ig-grad)" /><circle cx="17.2" cy="6.8" r="1.2" fill="#C13584" /></svg>;
    case 'linkedin': return <svg {...p}><rect x="2" y="2" width="20" height="20" rx="2" fill="#0A66C2" /><path fill="#fff" d="M5.4 9.6h2.8V18H5.4zM6.8 5.7a1.6 1.6 0 1 1 0 3.2 1.6 1.6 0 0 1 0-3.2zM10 9.6h2.7v1.2c.5-.8 1.4-1.4 2.7-1.4 2.5 0 3.2 1.6 3.2 3.8V18h-2.8v-4.3c0-1.1-.2-1.9-1.3-1.9-1.2 0-1.7.9-1.7 1.9V18H10z" /></svg>;
    case 'youtube': return <svg {...p}><rect x="1.5" y="5" width="21" height="14" rx="4" fill="#E02424" /><path d="M10 9v6l5-3z" fill="#fff" /></svg>;
    case 'facebook': return <svg {...p}><circle cx="12" cy="12" r="10" fill="#1877F2" /><path fill="#fff" d="M13.5 20v-6.8h2.3l.4-2.7h-2.7V8.9c0-.8.3-1.4 1.5-1.4h1.3V5.2a16 16 0 0 0-2-.1c-2 0-3.5 1.2-3.5 3.5v1.9H8.5v2.7h2.3V20z" /></svg>;
    case 'tiktok': return <svg {...p}><path fill="currentColor" d="M16 3c.3 2.3 1.7 3.8 4 4v3.1a7.4 7.4 0 0 1-4-1.2v6.3a5.8 5.8 0 1 1-5.8-5.8l.9.1v3.2a2.7 2.7 0 1 0 1.8 2.5V3z" /></svg>;
    case 'spotify': return <svg {...p}><circle cx="12" cy="12" r="10" fill="#1DB954" /><g fill="none" stroke="#fff" strokeLinecap="round" strokeWidth="1.7"><path d="M6.5 9.3c3.7-1 7.6-.7 11 1.1M7.2 12.4c3-.8 6.2-.5 9 1M8 15.3c2.4-.6 4.7-.4 6.9.8" /></g></svg>;
    case 'newsletter': return <Mail aria-hidden size={size} className={clsx('shrink-0', className)} />;
    default: return <Globe aria-hidden size={size} className={clsx('shrink-0', className)} />;
  }
}

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
/** Datas puras (AAAA-MM-DD) ficam como estão; instantes viram o dia local. */
const dayOf = (d: string) => (d.length > 10 ? localDay(new Date(d)) : d);
export const longDate = (d: string) => { const [y, m, n] = dayOf(d).split('-'); return `${Number(n)} de ${SHORT[Number(m) - 1]}. de ${y}`; };
export const shortDate = (d: string) => { const [, m, n] = dayOf(d).split('-'); return `${Number(n)} de ${SHORT[Number(m) - 1]}.`; };
export const addMonth = (m: string, n: number) => { const d = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1); return localDay(d).slice(0, 7); };

const SQUARE = 'flex h-11 w-12 items-center justify-center border border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2';
export function MonthNav({ month, onChange, onStep }: { month: string; onChange: (m: string) => void; onStep?: (n: number) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const step = onStep ?? ((n: number) => onChange(addMonth(month, n)));
  return (
    <div className="flex items-center">
      <button type="button" aria-label="Anterior" className={clsx(SQUARE, 'mr-2')} onClick={() => step(-1)}><ChevronLeft size={18} /></button>
      <button type="button" className="relative flex h-11 min-w-[190px] items-center justify-center gap-2.5 border border-line bg-surface px-4 text-[15px] text-ink hover:border-line-strong" onClick={() => { try { ref.current?.showPicker(); } catch { ref.current?.focus(); } }}>
        <CalendarDays size={19} aria-hidden />{monthLabel(month)}
        <input ref={ref} type="month" tabIndex={-1} aria-label="Escolher mês" value={month} onChange={(e) => e.target.value && onChange(e.target.value)} className="pointer-events-none absolute inset-0 opacity-0" />
      </button>
      <button type="button" aria-label="Próximo" className={clsx(SQUARE, '-ml-px')} onClick={() => step(1)}><ChevronRight size={18} /></button>
    </div>
  );
}

export function OutlineButton({ children, icon, tone = 'ink', className, ...rest }: { children: ReactNode; icon?: ReactNode; tone?: 'ink' | 'orange' | 'navy' } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...rest} className={clsx('inline-flex h-11 items-center justify-center gap-3 whitespace-nowrap border px-5 text-[15px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
    tone === 'ink' ? 'border-ink bg-surface text-ink hover:bg-surface-2' : tone === 'orange' ? 'border-[#F97316] bg-surface text-[#C2410C] hover:bg-warning-soft dark:text-[#FDBA74]' : 'border-[#2B4058] bg-[#2B4058] text-white hover:bg-[#1F3147]', className)}>{icon}{children}</button>;
}

export function Tabs({ items, className }: { items: { label: string; active?: boolean; onClick?: () => void; to?: string }[]; className?: string }) {
  const cls = (on?: boolean) => clsx('-mb-px whitespace-nowrap border-b-[3px] px-5 pb-2.5 pt-2 text-[15px]', on ? 'border-primary font-semibold text-primary-text' : 'border-transparent font-medium text-ink hover:text-primary-text');
  return <div className={clsx('scroll-thin flex overflow-x-auto', className)}>{items.map((i) => i.to ? <Link key={i.label} to={i.to} aria-current={i.active ? 'page' : undefined} className={cls(i.active)}>{i.label}</Link> : <button key={i.label} type="button" aria-pressed={!!i.active} onClick={i.onClick} className={cls(i.active)}>{i.label}</button>)}</div>;
}
export const BOARD_TABS = (active: 'quadro' | 'review' | 'editorial', board = true) => [...(board ? [{ label: 'Quadro', to: '/marketing/quadro', active: active === 'quadro' }] : []), { label: 'Aprovações', to: '/marketing/studio?tab=review', active: active === 'review' }, { label: 'Calendário', to: '/marketing/studio?tab=editorial', active: active === 'editorial' }];

export function FilterSelect({ icon: Icon, className, children, ...rest }: { icon: LucideIcon } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <div className={clsx('relative min-w-0', className)}><Icon size={19} aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink" /><select {...rest} className="h-10 w-full appearance-none truncate border border-line bg-surface pl-11 pr-9 text-sm text-ink hover:border-line-strong">{children}</select><ChevronDown size={16} aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink" /></div>;
}

export function Kpis({ items }: { items: { label: string; value: ReactNode; icon: LucideIcon }[] }) {
  return <div className={clsx('grid grid-cols-2 gap-3', items.length === 3 ? 'lg:grid-cols-3' : 'xl:grid-cols-4')}>{items.map(({ label, value, icon: Icon }) => (
    <div key={label} className="card flex items-center gap-4 px-4 py-3.5"><span className="flex h-11 w-11 shrink-0 items-center justify-center bg-primary-soft text-ink"><Icon size={24} aria-hidden /></span><div className="min-w-0"><p className="num text-[22px] font-bold leading-tight text-ink">{value}</p><p className="text-sm leading-tight text-ink">{label}</p></div></div>
  ))}</div>;
}

export const mediaUrl = (r: StudioEntry, id: string) => `/api/v1/marketing/studio/entries/${r.id}/media/${id}`;
export const imagesOf = (r: StudioEntry) => [...(r.mediaIds ?? []).map((id) => mediaUrl(r, id)), ...(r.fileName && r.fileMime?.startsWith('image/') ? [`/api/v1/marketing/studio/entries/${r.id}/image`] : [])];
/** Capa real do conteúdo; sem imagem anexada, um quadro da marca com o canal (nunca uma foto que não é dele). */
export function Thumb({ entry, className }: { entry: StudioEntry; className?: string }) {
  const [failed, setFailed] = useState(false); const src = imagesOf(entry)[0];
  if (src && !failed) return <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className={clsx('shrink-0 object-cover', className)} />;
  return <span className={clsx('flex shrink-0 items-center justify-center bg-gradient-to-br from-[#07131F] via-[#0D3A63] to-[#125A8E] text-white', className)}>{entry.kind === 'editorial' && entry.channel !== 'institucional' ? <span className="flex items-center justify-center bg-white p-1.5 text-[#14283d]"><ChannelIcon channel={entry.channel} size={20} /></span> : <img src="/brand/bkt-logo-white.png" alt="" className="h-auto w-[58%] max-w-[90px]" />}</span>;
}

export function MoreMenu({ label, items }: { label: string; items: { label: string; onClick: () => void; danger?: boolean }[] }) {
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  if (!items.length) return <span className="inline-block w-8" />;
  return <><button type="button" aria-label={label} aria-haspopup="menu" aria-expanded={!!at} className="p-1.5 text-ink hover:bg-surface-2" onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setAt({ top: Math.min(b.bottom + 4, window.innerHeight - items.length * 40 - 12), right: window.innerWidth - b.right }); }}><MoreHorizontal size={19} /></button>
    {at && createPortal(<div className="fixed inset-0 z-40" onClick={() => setAt(null)} onKeyDown={(e) => e.key === 'Escape' && setAt(null)}><div role="menu" style={at} className="absolute min-w-[200px] border border-line bg-surface py-1 shadow-overlay">{items.map((i, n) => <button key={i.label} autoFocus={n === 0} role="menuitem" type="button" onClick={i.onClick} className={clsx('block w-full px-4 py-2 text-left text-sm hover:bg-surface-2', i.danger ? 'text-danger-text' : 'text-ink')}>{i.label}</button>)}</div></div>, document.body)}</>;
}

/** Endereços previstos no conceito; a publicação externa ainda depende do host isolado. */
export const PORTALS = {
  'brand-staff': { audience: 'colaborador', title: 'Portal de colaboradores', url: 'marca.grupobkt.com.br/equipe' },
  'brand-public': { audience: 'externo', title: 'Portal de clientes', url: 'marca.grupobkt.com.br/clientes' },
  'bio-public': { audience: 'externo', title: 'Link na Bio', url: 'bio.grupobkt.com.br' },
} as const;
export type PortalTarget = keyof typeof PORTALS;
export function publicationState(p: Publication | undefined, target: PortalTarget): { label: string; live: boolean } {
  const t = p?.targets.find((x) => x.target === target);
  if (!p) return { label: 'Situação visível para quem publica', live: false };
  if (!p.configured) return { label: 'Ambiente externo ainda não ativado', live: false };
  if (t?.lastError) return { label: 'Falha de entrega, a página expira sozinha', live: false };
  if (t?.withdrawPending) return { label: 'Revogação em andamento', live: false };
  if (!t?.enabled) return { label: 'Não publicado', live: false };
  if (t.generation !== t.deliveredGeneration) return { label: 'Publicação em andamento', live: false };
  return t.leaseExpiresAt && new Date(t.leaseExpiresAt).getTime() > Date.now() ? { label: 'Publicado', live: true } : { label: 'Publicação expirada', live: false };
}
