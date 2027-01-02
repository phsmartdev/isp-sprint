/**
 * Apresentação da Gamificação colaborativa (pedido do Paulo, 01/01/2027): animada, interativa, em tela cheia 16:9.
 * Tudo vem da regra aprovada no momento (/playbooks/gamification-rule): tarefas da jornada, bônus, ganho por tipo de
 * venda, divisão entre vendedor e participantes, apoio, cursos e livros, badges e faixas. Nada fixo aqui além do roteiro.
 * Setas ← → (ou toque) navegam; Esc sai. Movimento respeita "reduzir movimento" do sistema.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Award, BookOpen, ChevronLeft, ChevronRight, Clock3, GraduationCap, HandHeart, Maximize2, Minimize2, Rocket, ShieldCheck, Sparkles, Target, Trophy, Users, X } from 'lucide-react';
import { SALE_TYPE_KEYS, SALE_TYPE_LABELS, type SaleTypeKey } from '@isp/shared';
import { DEFAULT_BADGES } from '@isp/domain';
import { api } from '../../lib/api';
import { Stage } from '../Tour';

type Journey = { key: string; name: string; wonPoints: number; wonBySaleKind?: Record<string, number>; winOwnerShareBp?: number | null; tasks: { key: string; name: string; points: number; dueDays: number; levelName: string | null }[] };
type Rule =
  | { approved: false }
  | {
    approved: true; version: number;
    myLevel: { key: string; name: string; expectedMonthlyPoints: number };
    bonuses: { onTimeBp: number; adherenceBp: number; extraPerLevelBp: number; extraCapPoints?: number };
    journeys: Journey[];
    support: { helperMultiplierBp: number; basePoints: number; requesterPoints: number; monthlyCapPoints: number } | null;
    certificates?: { pointsPerCertificate: number; pointsPerHourTenths: number; maxHoursCounted: number; monthlyCapPoints: number } | null;
    badges?: { key: string; name: string; tiers?: { name: string; minPoints: number }[] }[] | null;
    yearBands: { name: string; minPoints: number }[];
  };
type Approved = Extract<Rule, { approved: true }>;

const n1 = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const pct = (bp: number) => `${n1(bp / 100)}%`;
const SLIDES = ['Abertura', 'Como se ganha', 'Venda não é toda igual', 'A venda é do time', 'Crescer também conta', 'Badges e faixas', 'Sua meta'] as const;
const NAVY = '#072039', LIME = '#B6D94C', SKY = '#4FA3E0';

/** Número que sobe até o valor quando aparece. */
function CountUp({ to, ms = 1100, className }: { to: number; ms?: number; className?: string }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setV(to); return; }
    let raf = 0; const t0 = performance.now();
    const step = (t: number) => { const k = Math.min(1, (t - t0) / ms); setV(to * (1 - Math.pow(1 - k, 3))); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, ms]);
  return <span className={clsx('num', className)}>{n1(Math.round(v * 10) / 10)}</span>;
}

export function GamificationShow() {
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['playbooks', 'gamification-rule'], queryFn: () => api<Rule>('/playbooks/gamification-rule'), staleTime: 60_000 });
  const [at, setAt] = useState(0);
  const [full, setFull] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const go = useCallback((n: number) => setAt((c) => Math.max(0, Math.min(SLIDES.length - 1, typeof n === 'number' ? n : c))), []);
  useEffect(() => {
    root.current?.focus();
    const onFs = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);
  // teclado na janela: o foco pode estar num botão que ficou desabilitado (último slide)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea')) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); setAt((c) => Math.min(SLIDES.length - 1, c + 1)); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); setAt((c) => Math.max(0, c - 1)); }
      if (e.key === 'Escape' && !document.fullscreenElement) nav(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav]);
  const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen())?.catch(() => undefined);
  const r = q.data?.approved ? q.data : null;
  const Current = SLIDE_VIEWS[at]!;

  return (
    <div ref={root} tabIndex={-1} role="region" aria-roledescription="apresentação" aria-label="Apresentação da Gamificação colaborativa" className="fixed inset-0 z-50 flex flex-col bg-[#03101E] text-white outline-none">
      <style>{CSS}</style>
      <header className="flex items-center gap-3 px-4 py-2" style={{ paddingTop: 'max(8px, env(safe-area-inset-top, 0px))' }}>
        <Trophy className="h-5 w-5 text-[#B6D94C]" aria-hidden />
        <p className="font-display text-sm font-bold">Gamificação colaborativa</p>
        {r && <span className="text-xs text-white/60">regra vigente · versão {r.version}</span>}
        <span className="ml-auto flex items-center gap-1">
          <button type="button" className="rounded p-2 text-white/70 hover:bg-white/10 hover:text-white" aria-label={full ? 'Sair da tela cheia' : 'Tela cheia'} onClick={toggleFull}>{full ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>
          <button type="button" className="rounded p-2 text-white/70 hover:bg-white/10 hover:text-white" aria-label="Fechar apresentação" onClick={() => nav(-1)}><X className="h-5 w-5" /></button>
        </span>
      </header>
      <Stage>
        <div className="gs-stage relative h-full w-full overflow-hidden text-white" style={{ background: `radial-gradient(1200px 700px at 80% 10%, #0E3A63 0%, ${NAVY} 55%, #020B16 100%)` }}>
          <Backdrop />
          {q.isLoading ? <Center><p className="text-3xl text-white/70">Carregando a regra vigente…</p></Center>
            : !r ? <Center><div className="max-w-3xl text-center"><Trophy className="mx-auto h-20 w-20 text-[#B6D94C]" aria-hidden /><h1 className="mt-6 font-display text-6xl font-bold">Gamificação colaborativa</h1><p className="mt-6 text-3xl text-white/75">A regra ainda não foi aprovada. A apresentação usa a regra vigente e abre assim que uma versão for aprovada em Gestão de Times → Gamificação.</p></div></Center>
            : <div key={at} className="gs-enter absolute inset-0"><Current r={r} next={() => go(at + 1)} /></div>}
        </div>
      </Stage>
      <footer className="flex items-center gap-3 px-4 py-3" style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom, 0px))' }}>
        <button type="button" className="inline-flex h-11 items-center gap-1 rounded-full border border-white/20 px-4 text-sm font-semibold hover:bg-white/10 disabled:opacity-30" disabled={at === 0} onClick={() => go(at - 1)}><ChevronLeft className="h-4 w-4" />Anterior</button>
        <nav aria-label="Slides" className="flex flex-1 items-center justify-center gap-2">
          {SLIDES.map((s, i) => (
            <button key={s} type="button" aria-label={`${i + 1}. ${s}`} aria-current={i === at ? 'step' : undefined} onClick={() => go(i)}
              className={clsx('h-2.5 rounded-circle transition-all duration-500', i === at ? 'w-10 bg-[#B6D94C]' : i < at ? 'w-2.5 bg-white/70' : 'w-2.5 bg-white/25 hover:bg-white/50')} />
          ))}
        </nav>
        <span className="hidden text-xs text-white/60 sm:inline">{at + 1}/{SLIDES.length} · {SLIDES[at]}</span>
        <button type="button" className="inline-flex h-11 items-center gap-1 rounded-full bg-[#B6D94C] px-5 text-sm font-bold text-[#072039] hover:brightness-110 disabled:opacity-30" disabled={at === SLIDES.length - 1} onClick={() => go(at + 1)}>Próximo<ChevronRight className="h-4 w-4" /></button>
      </footer>
    </div>
  );
}

const SLIDE_VIEWS = [Cover, HowSlide, SaleKindSlide, SplitSlide, GrowthSlide, BadgesSlide, GoalSlide];
const Center = ({ children }: { children: ReactNode }) => <div className="absolute inset-0 flex items-center justify-center p-20">{children}</div>;
function Title({ kicker, children, sub }: { kicker: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="gs-rise">
      <p className="text-xl font-bold uppercase tracking-[0.25em] text-[#B6D94C]">{kicker}</p>
      <h2 className="mt-3 font-display text-[64px] font-bold leading-[1.05]">{children}</h2>
      {sub && <p className="mt-4 max-w-[1100px] text-[26px] leading-snug text-white/75">{sub}</p>}
    </div>
  );
}

/** Fundo vivo: partículas de pontos subindo devagar (decorativo). */
function Backdrop() {
  const dots = useMemo(() => Array.from({ length: 36 }, (_, i) => ({ x: (i * 137.5) % 100, d: 8 + (i % 7) * 2.5, s: 3 + (i % 4) * 2, o: 0.08 + (i % 5) * 0.04, delay: -(i * 0.9) })), []);
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      {dots.map((p, i) => <span key={i} className="gs-float absolute bottom-[-20px] rounded-circle" style={{ left: `${p.x}%`, width: p.s, height: p.s, background: i % 3 ? SKY : LIME, opacity: p.o, animationDuration: `${p.d}s`, animationDelay: `${p.delay}s` }} />)}
    </div>
  );
}

type SlideProps = { r: Approved; next: () => void };

// ------------------------------------------------------------------ 1. abertura
function Cover({ r, next }: SlideProps) {
  const tasks = r.journeys.reduce((a, j) => a + j.tasks.length, 0);
  return (
    <div className="absolute inset-0 grid grid-cols-[1fr_600px] items-center gap-10 px-[110px]">
      <div className="gs-rise">
        <p className="text-xl font-bold uppercase tracking-[0.3em] text-[#B6D94C]">BKT · Gestão de Times</p>
        <h1 className="mt-5 font-display text-[104px] font-bold leading-[0.95]">Ninguém<br />vende <span className="gs-shine">sozinho.</span></h1>
        <p className="mt-8 max-w-[760px] text-[30px] leading-snug text-white/80">A gamificação colaborativa mostra, em pontos, o trabalho de todo mundo que faz o cliente fechar, ficar e crescer.</p>
        <button type="button" onClick={next} className="gs-pulse mt-12 inline-flex h-16 items-center gap-3 rounded-full bg-[#B6D94C] px-10 text-2xl font-bold text-[#072039]">Vamos lá <ChevronRight className="h-7 w-7" /></button>
      </div>
      <div className="relative mx-auto h-[560px] w-[560px]">
        <div className="gs-spin absolute inset-0 rounded-circle border-2 border-dashed border-white/15" />
        <div className="gs-spin-rev absolute inset-[70px] rounded-circle border border-[#4FA3E0]/30" />
        <div className="absolute inset-[150px] flex flex-col items-center justify-center rounded-circle bg-gradient-to-br from-[#B6D94C] to-[#7FAF1F] text-[#072039] shadow-[0_0_120px_rgba(182,217,76,0.45)]">
          <Trophy className="h-20 w-20" aria-hidden />
          <p className="mt-2 text-xl font-bold">regra v{r.version}</p>
        </div>
        {[{ i: Target, t: `${tasks} tarefas que pontuam`, a: 0 }, { i: Users, t: 'venda dividida com o time', a: 120 }, { i: GraduationCap, t: 'cursos e livros validados', a: 240 }].map(({ i: Icon, t, a }, k) => (
          <div key={t} className="gs-orbit absolute left-1/2 top-1/2" style={{ ['--a' as string]: `${a}deg`, animationDelay: `${k * 0.15}s` }}>
            <div className="flex w-[230px] -translate-x-1/2 -translate-y-1/2 items-center gap-3 rounded-2xl border border-white/15 bg-[#0B2A48]/90 px-4 py-3 shadow-xl backdrop-blur">
              <Icon className="h-7 w-7 shrink-0 text-[#B6D94C]" aria-hidden /><span className="text-lg font-semibold leading-tight">{t}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ 2. como se ganha
function HowSlide({ r }: SlideProps) {
  const [ji, setJi] = useState(0);
  const j = r.journeys[ji];
  const max = Math.max(1, ...(j?.tasks ?? []).map((t) => t.points));
  const base = 10;
  const steps = [
    { icon: Target, label: 'Tarefa da jornada concluída', val: base, note: 'pontos da tarefa' },
    { icon: Clock3, label: 'No prazo', val: (base * r.bonuses.onTimeBp) / 10_000, note: `+${pct(r.bonuses.onTimeBp)}` },
    { icon: ShieldCheck, label: 'Aprovada pela gerência', val: (base * r.bonuses.adherenceBp) / 10_000, note: `+${pct(r.bonuses.adherenceBp)}` },
    { icon: Rocket, label: 'Acima da sua alçada', val: (base * r.bonuses.extraPerLevelBp) / 10_000, note: `+${pct(r.bonuses.extraPerLevelBp)} por nível` },
  ];
  const total = steps.reduce((a, s) => a + s.val, 0);
  return (
    <div className="absolute inset-0 px-[110px] py-[70px]">
      <Title kicker="Como se ganha ponto" sub="Cada etapa do funil gera tarefas com peso. Concluir pontua quem concluiu; prazo e qualidade aumentam; reabrir ou excluir tira os pontos.">Fez, pontuou. Fez bem, pontuou mais.</Title>
      <div className="mt-8 grid grid-cols-[640px_1fr] gap-12">
        <div>
          <p className="mb-4 text-lg font-semibold text-white/70">Uma tarefa de 10 pontos pode valer:</p>
          <ol className="space-y-3">
            {steps.map((s, i) => (
              <li key={s.label} className="gs-slide-in flex items-center gap-4 border border-white/10 bg-white/5 px-5 py-3" style={{ animationDelay: `${0.15 + i * 0.18}s` }}>
                <s.icon className="h-7 w-7 shrink-0 text-[#B6D94C]" aria-hidden />
                <span className="flex-1 whitespace-nowrap text-xl font-semibold">{s.label}</span>
                <span className="text-lg text-white/60">{s.note}</span>
                <span className="num w-24 text-right text-3xl font-bold text-[#B6D94C]">+{n1(s.val)}</span>
              </li>
            ))}
          </ol>
          <p className="mt-5 text-right text-2xl">Até <CountUp to={total} className="text-5xl font-bold text-[#B6D94C]" /> pontos</p>
        </div>
        <div className="rounded-3xl border border-white/10 bg-[#0B2A48]/70 p-7">
          <div className="mb-4 flex flex-wrap gap-2">
            {r.journeys.map((x, i) => <button key={x.key} type="button" onClick={() => setJi(i)} className={clsx('rounded-full px-5 py-2 text-lg font-semibold transition', i === ji ? 'bg-[#B6D94C] text-[#072039]' : 'bg-white/10 hover:bg-white/20')}>{x.name}</button>)}
          </div>
          {!j ? <p className="text-2xl text-white/60">Nenhuma jornada na regra.</p> : (
            <ul key={j.key} className="space-y-2.5">
              {j.tasks.slice(0, 9).map((t, i) => (
                <li key={t.key} className="gs-slide-in" style={{ animationDelay: `${i * 0.07}s` }}>
                  <div className="flex items-baseline justify-between text-xl"><span className="truncate pr-4">{t.name}{t.levelName ? <span className="ml-2 text-base text-white/50">· {t.levelName}</span> : null}</span><span className="num font-bold">{n1(t.points)}</span></div>
                  <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-white/10"><div className="gs-grow h-full rounded-full bg-gradient-to-r from-[#4FA3E0] to-[#B6D94C]" style={{ width: `${(t.points / max) * 100}%`, animationDelay: `${0.2 + i * 0.07}s` }} /></div>
                </li>
              ))}
              {j.tasks.length > 9 && <li className="text-lg text-white/50">+{j.tasks.length - 9} tarefas</li>}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ 3. venda não é toda igual
function SaleKindSlide({ r }: SlideProps) {
  const j = r.journeys[0];
  const rows = SALE_TYPE_KEYS.map((k) => ({ k, pts: j ? j.wonBySaleKind?.[k] ?? j.wonPoints : 0 }));
  const max = Math.max(1, ...rows.map((x) => x.pts));
  const [pick, setPick] = useState<SaleTypeKey>('venda_consultiva');
  const sel = rows.find((x) => x.k === pick)!;
  const segmented = !!j && Object.keys(j.wonBySaleKind ?? {}).length > 0;
  return (
    <div className="absolute inset-0 px-[110px] py-[70px]">
      <Title kicker="Venda não é toda igual" sub={segmented ? 'Consumo de contrato é manutenção do que já foi vendido; venda consultiva é conquista nova. Cada tipo vale o que representa para o negócio.' : 'A regra atual ainda dá o mesmo peso a todos os tipos. A gestão pode diferenciar cada tipo na regra de pontuação.'}>Cada tipo de venda tem o seu peso.</Title>
      <div className="mt-8 grid grid-cols-[1fr_440px] gap-14">
        <ul className="space-y-2" aria-label="Pontos do ganho por tipo de venda">
          {rows.map((x, i) => (
            <li key={x.k}>
              <button type="button" onClick={() => setPick(x.k)} className={clsx('gs-slide-in flex w-full items-center gap-5 px-5 py-2 text-left transition', pick === x.k ? 'bg-white/15 ring-2 ring-[#B6D94C]' : 'bg-white/5 hover:bg-white/10')} style={{ animationDelay: `${i * 0.06}s` }}>
                <span className="w-[240px] whitespace-nowrap text-xl font-semibold">{SALE_TYPE_LABELS[x.k]}</span>
                <span className="relative h-5 flex-1 overflow-hidden rounded-full bg-white/10"><span className="gs-grow absolute inset-y-0 left-0 rounded-full" style={{ width: `${(x.pts / max) * 100}%`, background: x.pts ? `linear-gradient(90deg, ${SKY}, ${LIME})` : 'transparent', animationDelay: `${0.2 + i * 0.06}s` }} /></span>
                <span className="num w-20 text-right text-2xl font-bold">{n1(x.pts)}</span>
              </button>
            </li>
          ))}
        </ul>
        <div key={pick} className="gs-pop flex flex-col items-center justify-center rounded-3xl border border-white/10 bg-gradient-to-br from-[#0E3A63] to-[#072039] p-10 text-center">
          <p className="text-2xl text-white/70">{SALE_TYPE_LABELS[pick]}</p>
          <p className="mt-4 text-[120px] font-bold leading-none text-[#B6D94C]"><CountUp to={sel.pts} ms={700} /></p>
          <p className="mt-2 text-2xl text-white/70">pontos no negócio ganho</p>
          <p className="mt-6 text-xl text-white/60">{sel.pts === 0 ? 'Não pontua como venda.' : sel.pts < (j?.wonPoints ?? 0) ? 'Vale menos que uma venda nova: é manutenção da base.' : 'Conquista nova para a BKT.'}</p>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ 4. a venda é do time
function SplitSlide({ r }: SlideProps) {
  const j = r.journeys[0];
  const share = j?.winOwnerShareBp ?? 7000;
  const configured = j?.winOwnerShareBp != null;
  const [kind, setKind] = useState<SaleTypeKey>('venda_consultiva');
  const [people, setPeople] = useState(2);
  const pts = j ? j.wonBySaleKind?.[kind] ?? j.wonPoints : 30;
  const seller = people ? (pts * share) / 10_000 : pts;
  const each = people ? (pts - seller) / people : 0;
  const R = 250;
  return (
    <div className="absolute inset-0 px-[110px] py-[70px]">
      <Title kicker="A venda é do time" sub={configured ? `Quem vende fica com ${pct(share)} do ganho. O restante vai, por igual, para quem participou do processo: proposta, análise, contrato, implantação.` : 'Simulação com 70% para o vendedor: a regra atual ainda divide o ganho pelos pontos das tarefas de cada um.'}>Todo mundo que fez acontecer pontua.</Title>
      <div className="mt-6 grid grid-cols-[640px_1fr] items-center gap-10">
        <div className="relative mx-auto h-[600px] w-[600px]" aria-label={`${n1(seller)} pontos para o vendedor e ${n1(each)} para cada um de ${people} participantes`}>
          <svg viewBox="-300 -300 600 600" className="absolute inset-0" aria-hidden>
            {Array.from({ length: people }, (_, i) => {
              const a = (-90 + (360 / Math.max(1, people + 1)) * (i + 1)) * (Math.PI / 180);
              return <line key={`${people}-${i}`} x1={0} y1={0} x2={Math.cos(a) * R} y2={Math.sin(a) * R} stroke={SKY} strokeWidth={3} strokeDasharray="8 10" className="gs-dash" />;
            })}
            <line x1={0} y1={0} x2={0} y2={-R} stroke={LIME} strokeWidth={4} strokeDasharray="8 10" className="gs-dash" />
          </svg>
          <div className="absolute left-1/2 top-1/2 flex h-[190px] w-[190px] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-circle bg-gradient-to-br from-[#B6D94C] to-[#7FAF1F] text-[#072039] shadow-[0_0_90px_rgba(182,217,76,0.5)]">
            <p className="text-lg font-bold">negócio ganho</p>
            <p className="text-6xl font-bold"><CountUp key={`${kind}-${pts}`} to={pts} ms={600} /></p>
            <p className="text-lg font-semibold">pontos</p>
          </div>
          <Bubble x={0} y={-R} tone="lime" label="Vendedor" value={seller} k={`s-${people}-${kind}`} />
          {Array.from({ length: people }, (_, i) => {
            const a = (-90 + (360 / Math.max(1, people + 1)) * (i + 1)) * (Math.PI / 180);
            return <Bubble key={`${people}-${i}`} x={Math.cos(a) * R} y={Math.sin(a) * R} tone="sky" label={`Participante ${i + 1}`} value={each} k={`p-${people}-${kind}-${i}`} delay={0.1 + i * 0.08} />;
          })}
        </div>
        <div className="space-y-8">
          <div>
            <p className="mb-3 text-xl font-semibold text-white/70">Tipo de venda</p>
            <div className="flex flex-wrap gap-2">
              {SALE_TYPE_KEYS.map((k) => <button key={k} type="button" onClick={() => setKind(k)} className={clsx('rounded-full px-4 py-2 text-lg font-semibold transition', k === kind ? 'bg-[#B6D94C] text-[#072039]' : 'bg-white/10 hover:bg-white/20')}>{SALE_TYPE_LABELS[k]}</button>)}
            </div>
          </div>
          <div>
            <p className="mb-3 text-xl font-semibold text-white/70">Quantas pessoas participaram além do vendedor?</p>
            <div className="flex gap-2">
              {[0, 1, 2, 3, 4].map((n) => <button key={n} type="button" onClick={() => setPeople(n)} aria-pressed={n === people} className={clsx('h-16 w-16 rounded-2xl text-3xl font-bold transition', n === people ? 'bg-[#4FA3E0] text-white' : 'bg-white/10 hover:bg-white/20')}>{n}</button>)}
            </div>
          </div>
          <p className="rounded-2xl border border-white/10 bg-white/5 px-6 py-5 text-2xl leading-snug">
            {people ? <>{SALE_TYPE_LABELS[kind]} de <b className="num">{n1(pts)}</b> pts: <b className="num text-[#B6D94C]">{n1(seller)}</b> para quem vendeu e <b className="num text-[#4FA3E0]">{n1(each)}</b> para cada participante.</> : <>Sem participantes, <b className="num text-[#B6D94C]">{n1(pts)}</b> pts ficam com quem vendeu.</>}
          </p>
        </div>
      </div>
    </div>
  );
}
function Bubble({ x, y, tone, label, value, k, delay = 0 }: { x: number; y: number; tone: 'lime' | 'sky'; label: string; value: number; k: string; delay?: number }) {
  return (
    <div key={k} className="gs-pop absolute left-1/2 top-1/2" style={{ transform: `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))`, animationDelay: `${delay}s` }}>
      <div className={clsx('flex h-[112px] w-[112px] flex-col items-center justify-center rounded-circle border-4 bg-[#0B2A48] shadow-xl', tone === 'lime' ? 'border-[#B6D94C]' : 'border-[#4FA3E0]')}>
        <span className={clsx('num text-4xl font-bold', tone === 'lime' ? 'text-[#B6D94C]' : 'text-[#4FA3E0]')}>{n1(Math.round(value * 10) / 10)}</span>
        <span className="text-sm text-white/70">{label}</span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ 5. crescer também conta
function GrowthSlide({ r }: SlideProps) {
  const c = r.certificates;
  const [hours, setHours] = useState(8);
  const certPts = c ? c.pointsPerCertificate + (Math.min(hours, c.maxHoursCounted) * c.pointsPerHourTenths) / 10 : 0;
  const cards = [
    { icon: GraduationCap, title: 'Curso complementar', body: c ? `${n1(c.pointsPerCertificate)} pts + ${n1(c.pointsPerHourTenths / 10)} por hora (até ${c.maxHoursCounted} h), teto de ${n1(c.monthlyCapPoints)} no mês.` : 'Validado pela liderança, entra no seu histórico. A regra atual ainda não dá pontos.' },
    { icon: BookOpen, title: 'Livro lido', body: 'Registre o livro e conte como ele soma à sua função. A liderança valida e ele entra no seu histórico de desenvolvimento.' },
    { icon: HandHeart, title: 'Pedido de apoio', body: r.support ? `Quem ajuda ganha ${pct(r.support.helperMultiplierBp)} da tarefa (${n1(r.support.basePoints)} pts na base); quem pede ganha ${n1(r.support.requesterPoints)}.` : 'Peça e dê apoio pelo RevOps: a regra pode pontuar quem ajuda.' },
  ];
  return (
    <div className="absolute inset-0 px-[110px] py-[70px]">
      <Title kicker="Crescer também conta" sub="Só vale o que soma às suas funções ou às habilidades de que o negócio precisa: no envio, você explica como usa no trabalho, e a liderança confere.">Aprender é parte do jogo.</Title>
      <div className="mt-10 grid grid-cols-3 gap-6">
        {cards.map((x, i) => (
          <div key={x.title} className="gs-flip rounded-3xl border border-white/10 bg-gradient-to-b from-white/10 to-white/[0.03] p-8" style={{ animationDelay: `${0.1 + i * 0.15}s` }}>
            <x.icon className="h-14 w-14 text-[#B6D94C]" aria-hidden />
            <h3 className="mt-5 text-3xl font-bold">{x.title}</h3>
            <p className="mt-3 text-xl leading-snug text-white/75">{x.body}</p>
          </div>
        ))}
      </div>
      {c && (
        <div className="gs-rise mt-8 flex items-center gap-8 rounded-3xl border border-white/10 bg-[#0B2A48]/70 px-8 py-6" style={{ animationDelay: '0.5s' }}>
          <label htmlFor="gs-hours" className="text-2xl font-semibold">Curso de <span className="num text-[#B6D94C]">{hours} h</span></label>
          <input id="gs-hours" type="range" min={1} max={Math.max(40, c.maxHoursCounted)} value={hours} onChange={(e) => setHours(Number(e.target.value))} className="gs-range flex-1" />
          <p className="text-2xl">vale <span className="num text-5xl font-bold text-[#B6D94C]">{n1(certPts)}</span> pts</p>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ 6. badges e faixas
function BadgesSlide({ r }: SlideProps) {
  const bands = [...r.yearBands].sort((a, b) => a.minPoints - b.minPoints);
  // sem badges na regra: as sugeridas (a tela de pontos usa as mesmas como prévia)
  const badges = (r.badges?.length ? r.badges : DEFAULT_BADGES).slice(0, 6);
  return (
    <div className="absolute inset-0 px-[110px] py-[70px]">
      <Title kicker="Badges e faixas" sub="Os pontos do ano formam a sua faixa. Os badges reconhecem como você contribui: cada um soma pontos de origens diferentes.">Reconhecimento que se vê.</Title>
      <div className="mt-10 grid grid-cols-[1fr_620px] gap-12">
        <div className="grid grid-cols-2 gap-5">
          {badges.map((b, i) => (
            <div key={b.key} className="gs-flip flex items-center gap-5 rounded-3xl border border-white/10 bg-white/5 p-6" style={{ animationDelay: `${i * 0.12}s` }}>
              <div className="gs-glow flex h-20 w-20 shrink-0 items-center justify-center rounded-circle bg-gradient-to-br from-[#B6D94C] to-[#4FA3E0] text-[#072039]"><Award className="h-10 w-10" aria-hidden /></div>
              <div className="min-w-0"><p className="text-xl font-bold">{b.name}</p>{(b as { description?: string }).description ? <p className="mt-1 text-base leading-snug text-white/60">{(b as { description?: string }).description}</p> : null}</div>
            </div>
          ))}
        </div>
        <ol className="flex flex-col-reverse justify-center gap-3 self-center" aria-label="Faixas do ano">
          {bands.map((b, i) => (
            <li key={b.name} className="gs-slide-in flex items-center gap-4" style={{ animationDelay: `${0.2 + i * 0.12}s` }}>
              <span className="h-14 rounded-2xl bg-gradient-to-r from-[#4FA3E0] to-[#B6D94C]" style={{ width: `${30 + (i / Math.max(1, bands.length - 1)) * 60}%`, opacity: 0.35 + (i / Math.max(1, bands.length)) * 0.65 }} />
              <span className="text-2xl font-bold">{b.name}</span>
              <span className="num text-xl text-white/60">a partir de {n1(b.minPoints)}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ 7. sua meta
function GoalSlide({ r }: SlideProps) {
  const goal = r.myLevel.expectedMonthlyPoints || 100;
  const j = r.journeys[0];
  const avg = j?.tasks.length ? j.tasks.reduce((a, t) => a + t.points, 0) / j.tasks.length : 10;
  const [tasks, setTasks] = useState(Math.ceil(goal / Math.max(1, avg) / 2));
  const [wins, setWins] = useState(1);
  const winPts = j ? ((j.wonBySaleKind?.venda_consultiva ?? j.wonPoints) * (j.winOwnerShareBp ?? 10_000)) / 10_000 : 0;
  const got = tasks * avg + wins * winPts;
  const p = Math.min(1, got / goal);
  const C = 2 * Math.PI * 160;
  return (
    <div className="absolute inset-0 px-[110px] py-[70px]">
      <Title kicker="Sua meta" sub={`No nível ${r.myLevel.name}, a expectativa é de ${n1(goal)} pontos por mês. Brinque com os números e veja o caminho.`}>Quanto falta para chegar lá?</Title>
      <div className="mt-8 grid grid-cols-[520px_1fr] items-center gap-16">
        <div className="relative mx-auto h-[420px] w-[420px]">
          <svg viewBox="-210 -210 420 420" className="absolute inset-0 -rotate-90" aria-hidden>
            <circle r={160} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth={34} />
            <circle r={160} fill="none" stroke="url(#gsg)" strokeWidth={34} strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - p)} style={{ transition: 'stroke-dashoffset 700ms cubic-bezier(.2,.8,.2,1)' }} />
            <defs><linearGradient id="gsg" x1="0" x2="1"><stop offset="0" stopColor={SKY} /><stop offset="1" stopColor={LIME} /></linearGradient></defs>
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <p className="num text-[84px] font-bold leading-none">{n1(Math.round(got))}</p>
            <p className="text-2xl text-white/70">de {n1(goal)} pts</p>
            {p >= 1 && <p className="gs-pop mt-3 flex items-center gap-2 text-2xl font-bold text-[#B6D94C]"><Sparkles className="h-6 w-6" aria-hidden />Meta batida!</p>}
          </div>
        </div>
        <div className="space-y-10">
          <Slider id="gs-tasks" label="Tarefas da jornada concluídas no mês" value={tasks} max={60} onChange={setTasks} hint={`≈ ${n1(avg)} pts cada`} />
          <Slider id="gs-wins" label="Vendas consultivas ganhas (sua parte)" value={wins} max={10} onChange={setWins} hint={`${n1(winPts)} pts cada`} />
          <p className="text-xl text-white/60">Conta com os pesos da regra vigente; bônus de prazo e aprovação entram por cima. A conta oficial é a de “Meus pontos”.</p>
        </div>
      </div>
    </div>
  );
}
function Slider({ id, label, value, max, onChange, hint }: { id: string; label: string; value: number; max: number; onChange: (v: number) => void; hint: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between"><label htmlFor={id} className="text-2xl font-semibold">{label}</label><span className="num text-4xl font-bold text-[#B6D94C]">{value}</span></div>
      <input id={id} type="range" min={0} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="gs-range mt-3 w-full" />
      <p className="mt-1 text-lg text-white/50">{hint}</p>
    </div>
  );
}

const CSS = `
.gs-enter{animation:gs-fade .55s cubic-bezier(.2,.8,.2,1) both}
.gs-rise{animation:gs-rise .8s cubic-bezier(.2,.8,.2,1) both}
.gs-slide-in{animation:gs-slide .6s cubic-bezier(.2,.8,.2,1) both}
.gs-pop{animation:gs-pop .5s cubic-bezier(.3,1.4,.5,1) both}
.gs-flip{animation:gs-flip .8s cubic-bezier(.2,.8,.2,1) both;transform-origin:50% 100%}
.gs-grow{animation:gs-grow 1s cubic-bezier(.2,.8,.2,1) both;transform-origin:left}
.gs-float{animation:gs-float linear infinite}
.gs-spin{animation:gs-spin 40s linear infinite}
.gs-spin-rev{animation:gs-spin 28s linear infinite reverse}
.gs-orbit{animation:gs-orbit-in 1s cubic-bezier(.2,.8,.2,1) both;transform:rotate(var(--a)) translate(250px) rotate(calc(-1 * var(--a)))}
.gs-dash{animation:gs-dash 1.2s linear infinite}
.gs-pulse{animation:gs-pulse 2.2s ease-in-out infinite}
.gs-glow{animation:gs-glow 3s ease-in-out infinite}
.gs-shine{background:linear-gradient(90deg,#B6D94C,#4FA3E0,#B6D94C);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:gs-shine 4s linear infinite}
.gs-range{accent-color:#B6D94C;height:10px}
@keyframes gs-fade{from{opacity:0;transform:scale(.985)}to{opacity:1;transform:none}}
@keyframes gs-rise{from{opacity:0;transform:translateY(34px)}to{opacity:1;transform:none}}
@keyframes gs-slide{from{opacity:0;transform:translateX(-40px)}to{opacity:1;transform:none}}
@keyframes gs-pop{from{opacity:0;scale:.6}to{opacity:1;scale:1}}
@keyframes gs-flip{from{opacity:0;transform:perspective(900px) rotateX(-70deg)}to{opacity:1;transform:none}}
@keyframes gs-grow{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@keyframes gs-float{from{transform:translateY(0)}to{transform:translateY(-980px)}}
@keyframes gs-spin{to{transform:rotate(360deg)}}
@keyframes gs-orbit-in{from{opacity:0;transform:rotate(var(--a)) translate(60px) rotate(calc(-1 * var(--a)))}to{opacity:1}}
@keyframes gs-dash{to{stroke-dashoffset:-36}}
@keyframes gs-pulse{0%,100%{box-shadow:0 0 0 0 rgba(182,217,76,.55)}50%{box-shadow:0 0 0 22px rgba(182,217,76,0)}}
@keyframes gs-glow{0%,100%{box-shadow:0 0 18px rgba(182,217,76,.35)}50%{box-shadow:0 0 42px rgba(79,163,224,.55)}}
@keyframes gs-shine{to{background-position:-200% 0}}
@media (prefers-reduced-motion: reduce){.gs-stage *{animation-duration:1ms!important;animation-iteration-count:1!important;transition:none!important}}
`;
