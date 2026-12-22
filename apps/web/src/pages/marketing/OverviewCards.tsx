import type { LucideIcon } from 'lucide-react';
import { Eye, Globe, Layers, MessageSquare, MousePointerClick, Users } from 'lucide-react';
import { Delta, show } from './studio/Chart';

export type OverviewPart = { channel: string; label?: string; value: number; previous: number | null; note: string };
export type OverviewCard = { value: number | null; previous: number | null; parts: OverviewPart[]; missing: string[] };
type CardKey = 'audiencia' | 'impressoes' | 'engajamento' | 'sessoes' | 'publicacoes' | 'cliques';
export type Overview = { from: string; to: string; cards: Record<CardKey, OverviewCard> };

const NAMES: Record<string, string> = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', spotify: 'Spotify', newsletter: 'Newsletter', wordpress: 'Site', ga4: 'Google Analytics' };
/** Cada indicador diz em uma frase o que conta. */
const CARDS: { key: CardKey; label: string; about: string; Icon: LucideIcon; pct?: boolean }[] = [
  { key: 'audiencia', label: 'Audiência', about: 'Seguidores e inscritos de todas as redes, mais a newsletter.', Icon: Users },
  { key: 'impressoes', label: 'Impressões', about: 'Vezes que nossas publicações foram vistas, em todas as redes.', Icon: Eye },
  { key: 'publicacoes', label: 'Publicações', about: 'Tudo que publicamos nas redes, no site e na newsletter.', Icon: Layers },
  { key: 'sessoes', label: 'Visitas ao site', about: 'Sessões: quantas vezes entraram no site. A mesma pessoa pode voltar e contar de novo.', Icon: Globe },
  { key: 'engajamento', label: 'Engajamento no site', about: 'De cada 100 visitas, quantas ficaram mais de 10 segundos, abriram outra página ou fizeram contato.', Icon: MessageSquare, pct: true },
  { key: 'cliques', label: 'Cliques de interesse', about: 'Cliques em botões, links e arquivos baixados do site, mais os links das redes.', Icon: MousePointerClick },
];

export function OverviewCards({ data, loading }: { data?: Overview; loading: boolean }) {
  return <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{CARDS.map(({ key, label, about, Icon, pct }) => {
    const c = data?.cards[key], missing = c?.missing.map((x) => NAMES[x] ?? x) ?? [];
    return <section key={key} aria-label={label} className="card flex min-w-0 flex-col p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-ink"><Icon size={18} className="shrink-0 text-muted" />{label}</h2>
      <p className="mt-1 text-xs leading-snug text-muted xl:min-h-[33px]">{about}</p>
      {loading ? <div className="skeleton mt-3 h-9 w-28" aria-label="Carregando" /> : <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1"><span className="num text-[28px] font-bold leading-tight text-ink">{show(c?.value ?? null, pct ? 'pct' : 'int')}</span>{c && c.value !== null && c.previous !== null && <Delta now={c.value} before={c.previous} points={pct} suffix={pct ? 'p.p. vs 30 dias antes' : 'vs 30 dias antes'} />}</div>}
      {!!c?.parts.length && <dl className="mt-3 space-y-1.5 border-t border-line pt-3 text-[13px]">{c.parts.map((p) => <div key={p.channel + (p.label ?? '')} className="flex items-baseline justify-between gap-3" title={p.note}><dt className="min-w-0 truncate text-text">{p.label ?? NAMES[p.channel] ?? p.channel}</dt><dd className="num font-semibold text-ink">{show(p.value)}</dd></div>)}</dl>}
      {!loading && (missing.length > 0 || c?.value == null) && <p className="mt-auto pt-3 text-xs text-muted">{missing.length ? `Ainda sem número: ${missing.join(', ')}` : key === 'cliques' ? 'Nenhum clique recebido ainda' : 'Ainda sem dados'}</p>}
    </section>;
  })}</div>;
}
