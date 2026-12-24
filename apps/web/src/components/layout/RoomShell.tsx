/** TV de sala (perfil Relatórios): mostra um relatório por vez, parado, e troca para o próximo no tempo definido, com os avisos no rodapé. Só leitura. */
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, Bell, ChevronLeft, ChevronRight, Info, LogOut, Maximize2, Minimize2, MonitorOff, Pause, Play } from 'lucide-react';
import { roomScreens } from '@isp/domain';
import { api } from '../../lib/api';
import { RoomContext } from '../../lib/room';
import { useRoomFit } from '../../lib/roomFit';
import { useAuth } from '../../auth/AuthProvider';
import { LoadingRows } from '../ui/primitives';
import { AppErrorBoundary } from '../AppErrorBoundary';
import { Logo } from '../brand';
import { TvWinCelebrations } from '../../features/opportunity/TvWins';

type Alert = { key: string; tone: 'critico' | 'atencao' | 'info'; text: string };
const MINUTE = 60_000, CTRL = 'grid h-11 w-11 place-items-center text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white';
const TONE = { critico: { icon: AlertTriangle, cls: 'text-[#FF8A8A]' }, atencao: { icon: Bell, cls: 'text-[#FFC46B]' }, info: { icon: Info, cls: 'text-lime' } };

export function RoomShell() {
  const { me, refresh, logout } = useAuth(), room = me!.room!, qc = useQueryClient(), nav = useNavigate(), loc = useLocation();
  const screens = roomScreens(room.screens), here = loc.pathname + loc.search, at = Math.max(0, screens.findIndex((x) => x.path === here)), cur = screens[at], ready = !!cur && cur.path === here;
  const [paused, setPaused] = useState(false), [round, setRound] = useState(0), [now, setNow] = useState(() => new Date()), [awake, setAwake] = useState(true), [full, setFull] = useState(false), [readAt, setReadAt] = useState(() => new Date());
  const root = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), sleep = useRef<number>();
  // relatório que não cabe inteiro aparece em partes paradas, antes de passar para o próximo
  const parts = useRoomFit(frame, body, here), [wanted, setPart] = useState(0), part = Math.min(wanted, parts.length - 1), cut = parts[part]!, count = parts.length;
  const go = useCallback((d: number) => { if (part + d >= 0 && part + d < count) return setPart(part + d); const to = screens[(at + d + screens.length) % screens.length]; if (to) nav(to.path, { replace: true }); setPart(0); setRound((r) => r + 1); }, [screens, at, nav, part, count]);

  // qualquer endereço fora das telas liberadas volta para a primeira
  useEffect(() => { if (cur && !ready) nav(cur.path, { replace: true }); }, [cur, ready, nav]);
  const next = useRef(go); next.current = go;
  // cada volta busca de novo o que está na tela; com uma tela só, o ciclo serve para atualizar
  useEffect(() => { if (paused || !ready) return; const t = window.setTimeout(() => next.current(1), room.seconds * 1000); return () => window.clearTimeout(t); }, [paused, ready, room.seconds, round, part]);
  useEffect(() => { if (!ready) return; void qc.invalidateQueries({ predicate: (q) => !['me', 'lookups', 'sala', 'tv'].includes(String(q.queryKey[0])) }); setReadAt(new Date()); }, [round, ready, qc]);
  // relógio, e o que a administração mudar nas telas chega sozinho
  useEffect(() => { const a = window.setInterval(() => setNow(new Date()), 10_000), b = window.setInterval(() => void refresh(), MINUTE); return () => { window.clearInterval(a); window.clearInterval(b); }; }, [refresh]);
  useEffect(() => { if (!room.screens.some((k) => k.startsWith('chamados'))) return; const tick = () => void api('/dados-planejados/tick', { method: 'POST' }).catch(() => undefined), t = window.setInterval(tick, 5 * MINUTE); tick(); return () => window.clearInterval(t); }, [room.screens]);
  // controles e cursor somem quando ninguém mexe
  const wake = useCallback(() => { setAwake(true); window.clearTimeout(sleep.current); sleep.current = window.setTimeout(() => setAwake(false), 5_000); }, []);
  useEffect(() => { wake(); window.addEventListener('mousemove', wake); window.addEventListener('keydown', wake); return () => { window.clearTimeout(sleep.current); window.removeEventListener('mousemove', wake); window.removeEventListener('keydown', wake); }; }, [wake]);
  useEffect(() => { const on = () => setFull(!!document.fullscreenElement); document.addEventListener('fullscreenchange', on); return () => document.removeEventListener('fullscreenchange', on); }, []);
  // impede a TV de apagar a tela, quando o navegador permite
  useEffect(() => { let lock: { release: () => Promise<void> } | undefined; const ask = async () => { try { if (document.visibilityState === 'visible') lock = await (navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen'); } catch { /* sem suporte */ } }; void ask(); document.addEventListener('visibilitychange', ask); return () => { document.removeEventListener('visibilitychange', ask); void lock?.release().catch(() => undefined); }; }, []);

  return <RoomContext.Provider value><div ref={root} className={clsx('sala flex h-screen flex-col overflow-hidden bg-bg', !awake && 'cursor-none')}>
    <header className="flex shrink-0 items-center gap-x-6 gap-y-2 bg-navy px-6 py-3 text-white max-sm:px-4"><span className="hidden sm:block"><Logo /></span>
      <div className="min-w-0 flex-1 sm:border-l sm:border-white/25 sm:pl-6"><h1 className="truncate font-display text-xl font-bold tracking-wide lg:text-2xl">{cur?.label ?? 'Relatórios'}</h1><p className="truncate text-sm text-white/70">{[cur?.group, me!.user.name, count > 1 && `parte ${part + 1} de ${count}`, ready && `atualizado às ${hour(readAt)}`].filter(Boolean).join(' · ')}</p></div>
      <div className={clsx('flex items-center transition-opacity', awake ? 'opacity-100' : 'pointer-events-none opacity-0 focus-within:opacity-100')} role="group" aria-label="Controles da tela">
        {(screens.length > 1 || count > 1) && <><button type="button" className={CTRL} aria-label="Tela anterior" onClick={() => go(-1)}><ChevronLeft size={22} aria-hidden /></button><button type="button" className={CTRL} aria-label={paused ? 'Continuar' : 'Pausar'} onClick={() => setPaused((v) => !v)}>{paused ? <Play size={20} aria-hidden /> : <Pause size={20} aria-hidden />}</button><button type="button" className={CTRL} aria-label="Próxima tela" onClick={() => go(1)}><ChevronRight size={22} aria-hidden /></button></>}
        <button type="button" className={CTRL} aria-label={full ? 'Sair da tela cheia' : 'Tela cheia'} onClick={() => void (full ? document.exitFullscreen() : root.current?.requestFullscreen({ navigationUI: 'hide' }))?.catch(() => undefined)}>{full ? <Minimize2 size={20} aria-hidden /> : <Maximize2 size={20} aria-hidden />}</button>
        <button type="button" className={CTRL} aria-label="Sair" onClick={() => void logout()}><LogOut size={20} aria-hidden /></button></div>
      <time className="num shrink-0 text-2xl font-extrabold tabular-nums lg:text-4xl" aria-label="Hora atual">{hour(now)}</time></header>
    {screens.length > 1 && <div className="flex shrink-0 gap-1 bg-navy px-6 pb-2 max-sm:px-4" aria-hidden>{screens.map((x, i) => <span key={x.key} className="h-1 flex-1 overflow-hidden bg-white/20">{i < at && <span className="block h-full bg-white/60" />}{i === at && <span className="flex h-full gap-px">{parts.map((_, n) => <span key={n} className="h-full flex-1">{n < part && <span className="block h-full bg-lime" />}{n === part && <span key={`${here}-${round}-${paused}`} className="block h-full bg-lime" style={paused ? { width: '100%' } : { animation: `sala-avanco ${room.seconds}s linear forwards` }} />}</span>)}</span>}</span>)}</div>}
    <main className="min-h-0 flex-1 overflow-hidden p-6 max-sm:p-4">{!cur ? <Empty /> : <div ref={frame} className="h-full overflow-hidden"><div className="overflow-hidden" style={count > 1 ? { height: cut.height } : undefined}>
      <div style={{ marginTop: count > 1 ? -cut.top : 0 }}><div ref={body} className="flow-root" {...{ inert: '' }}>
        <AppErrorBoundary resetKey={here}><Suspense fallback={<div className="card"><LoadingRows rows={8} /></div>}>{ready && <Outlet key={here} />}</Suspense></AppErrorBoundary></div></div></div></div>}</main>
    <Ticker />
    {room.alerts.includes('vendas') && <TvWinCelebrations container={root.current} />}
  </div></RoomContext.Provider>;
}

const hour = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const Empty = () => <div className="grid h-full place-items-center p-8 text-center"><div><MonitorOff size={48} aria-hidden className="mx-auto text-muted" /><p className="mt-4 text-xl font-bold text-ink">Nenhum relatório liberado para esta sala</p><p className="mt-1 text-md text-muted">Quem administra escolhe as telas em Configurações, Usuários. Esta TV atualiza sozinha.</p></div></div>;

/** Avisos do rodapé, um por vez: legível de longe, sem texto correndo e sempre da mesma altura (a troca de aviso não mexe no relatório). */
function Ticker() {
  const q = useQuery({ queryKey: ['sala', 'alertas'], queryFn: () => api<{ items: Alert[] }>('/sala/alertas'), refetchInterval: MINUTE, refetchIntervalInBackground: true }), items = q.data?.items ?? [];
  const [i, setI] = useState(0); useEffect(() => { if (items.length < 2) return; const t = window.setInterval(() => setI((v) => v + 1), 8_000); return () => window.clearInterval(t); }, [items.length]);
  const a = items[i % (items.length || 1)]; if (!a) return null;
  const { icon: Icon, cls } = TONE[a.tone];
  return <footer role="status" aria-label="Avisos da sala" className="flex h-[5.5rem] shrink-0 items-center gap-4 overflow-hidden bg-navy px-6 text-white max-sm:px-4 lg:h-24"><Icon size={26} aria-hidden className={clsx('shrink-0', cls)} /><p className="line-clamp-2 min-w-0 flex-1 text-lg font-semibold leading-snug lg:text-2xl">{a.text}</p>{items.length > 1 && <span className="num shrink-0 text-md text-white/60">{(i % items.length) + 1}/{items.length}</span>}</footer>;
}
