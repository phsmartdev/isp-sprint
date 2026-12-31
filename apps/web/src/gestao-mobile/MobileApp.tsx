/**
 * RevOps Gestão no celular (ADR-148): casca e rotas. Antes de buscar qualquer dado, confere no servidor
 * (/gestao-mobile/bootstrap) se a pessoa é Gestão, Direção ou Administrador; fora disso, tela de acesso restrito e
 * nenhuma consulta. Cada aba lê as rotas que o RevOps já tem (com o RBAC de sempre) e mostra o estado de cada bloco.
 */
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { BarChart3, ClipboardCheck, Download, Headset, LayoutGrid, LogOut, Monitor, Sun, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../auth/AuthProvider';
import { dismissInstall, installDismissed, platform, standalone, useInstall, useMobileHead, useServiceWorker } from './pwa';
import { IosSteps } from './InstallDialog';

const Hoje = lazy(() => import('./screens').then((m) => ({ default: m.HojeScreen })));
const Resultados = lazy(() => import('./screens').then((m) => ({ default: m.ResultadosScreen })));
const Setores = lazy(() => import('./screens').then((m) => ({ default: m.SetoresScreen })));
const Chamados = lazy(() => import('./chamados').then((m) => ({ default: m.ChamadosScreen })));
const Chamado = lazy(() => import('./chamados').then((m) => ({ default: m.ChamadoScreen })));
const Decisoes = lazy(() => import('./screens').then((m) => ({ default: m.DecisoesScreen })));

export type Boot = { user: { id: string; name: string | null }; tenant: { id: string; timezone: string }; sections: Record<'resultados' | 'comercial' | 'carteira' | 'intervencoes' | 'quadros' | 'chamados' | 'aprovacoes', boolean> };

const TABS = [
  { to: '/gestao-mobile/', label: 'Hoje', icon: Sun, end: true },
  { to: '/gestao-mobile/resultados', label: 'Resultados', icon: BarChart3 },
  { to: '/gestao-mobile/setores', label: 'Setores', icon: LayoutGrid },
  { to: '/gestao-mobile/chamados', label: 'Chamados', icon: Headset },
  { to: '/gestao-mobile/decisoes', label: 'Decisões', icon: ClipboardCheck },
];

export default function MobileApp() {
  useMobileHead();
  const { me, logout } = useAuth();
  const boot = useQuery({ queryKey: ['gestao-mobile', 'boot', me?.user.id, me?.tenant.id], retry: false, staleTime: 60_000, queryFn: () => api<Boot>('/gestao-mobile/bootstrap') });
  const sw = useServiceWorker();

  if (boot.isLoading) return <Frame><div className="p-6 text-sm text-muted" aria-busy="true">Conferindo acesso…</div></Frame>;
  if (boot.isError) {
    const ipBlocked = boot.error instanceof ApiError && boot.error.problem.type === 'urn:isp:ip-bloqueado';
    const restricted = !ipBlocked && boot.error instanceof ApiError && boot.error.status === 403;
    if (ipBlocked) return (
      <Frame>
        <main className="mx-auto flex max-w-md flex-col gap-4 p-6" role="alert">
          <h1 className="text-xl font-bold text-ink">Fora da rede autorizada</h1>
          <p className="text-sm text-text">{(boot.error as ApiError).problem.detail}</p>
          <p className="text-sm text-text">A empresa liga o acesso por IP. Fora da rede da BK (no 4G, por exemplo), só entra quem tem a exceção "Pode entrar de qualquer IP" no cadastro de usuários.</p>
          <button type="button" onClick={() => void boot.refetch()} className="min-h-11 border border-line px-4 font-semibold text-ink">Tentar de novo</button>
        </main>
      </Frame>
    );
    return (
      <Frame>
        <main className="mx-auto flex max-w-md flex-col gap-4 p-6" role="alert">
          <h1 className="text-xl font-bold text-ink">{restricted ? 'Acesso restrito' : 'Não foi possível abrir'}</h1>
          <p className="text-sm text-text">{restricted ? 'O RevOps Gestão é para Gestão, Direção e Administração. Sua conta e suas permissões no RevOps continuam iguais.' : 'Verifique a conexão e tente de novo.'}</p>
          <div className="flex flex-wrap gap-2">
            <Link to="/" className="inline-flex min-h-11 items-center bg-primary px-4 font-semibold text-on-primary">Abrir o RevOps completo</Link>
            {!restricted && <button type="button" onClick={() => void boot.refetch()} className="min-h-11 border border-line px-4 font-semibold text-ink">Tentar de novo</button>}
          </div>
        </main>
      </Frame>
    );
  }
  const b = boot.data!;
  return (
    <Frame>
      <header className="sticky top-0 z-20 bg-[#072039] text-white" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
        <div className="flex items-center gap-3 py-2.5" style={{ paddingLeft: 'max(16px, env(safe-area-inset-left, 0px))', paddingRight: 'max(16px, env(safe-area-inset-right, 0px))' }}>
          <img src="/gestao-mobile/icon-192.png" alt="" className="h-8 w-8" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold">RevOps Gestão</p>
            <p className="truncate text-xs text-white/70">{me?.tenant.name} · {b.user.name}</p>
          </div>
          <Link to="/" aria-label="Abrir o RevOps completo" title="RevOps completo" className="inline-flex h-11 w-11 items-center justify-center text-white/80 hover:text-white"><Monitor className="h-5 w-5" /></Link>
          <button type="button" aria-label="Sair" title="Sair" onClick={() => void logout()} className="inline-flex h-11 w-11 items-center justify-center text-white/80 hover:text-white"><LogOut className="h-5 w-5" /></button>
        </div>
      </header>
      {sw.waiting && <UpdateBar onApply={sw.apply} />}
      <InstallBar />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-3 py-3" style={{ paddingLeft: 'max(12px, env(safe-area-inset-left, 0px))', paddingRight: 'max(12px, env(safe-area-inset-right, 0px))', paddingBottom: 'calc(80px + env(safe-area-inset-bottom, 0px))' }}>
        <Suspense fallback={<div className="h-24 animate-pulse bg-surface-2" />}>
          <Routes>
            <Route index element={<Hoje boot={b} />} />
            <Route path="resultados" element={<Resultados boot={b} />} />
            <Route path="setores" element={<Setores boot={b} />} />
            <Route path="chamados" element={<Chamados boot={b} />} />
            <Route path="chamados/:id" element={<Chamado />} />
            <Route path="decisoes" element={<Decisoes boot={b} />} />
            <Route path="*" element={<Navigate to="/gestao-mobile/" replace />} />
          </Routes>
        </Suspense>
      </main>
      <nav aria-label="Seções do RevOps Gestão" className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)', paddingLeft: 'env(safe-area-inset-left, 0px)', paddingRight: 'env(safe-area-inset-right, 0px)' }}>
        <ul className="mx-auto grid max-w-2xl grid-cols-5">
          {TABS.map((t) => (
            <li key={t.to}>
              <NavLink to={t.to} end={t.end} className={({ isActive }) => clsx('flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-semibold', isActive ? 'text-primary' : 'text-muted')}>
                {({ isActive }) => <><t.icon className="h-5 w-5" aria-hidden /><span>{t.label}</span>{isActive && <span className="sr-only">(aba atual)</span>}<span className={clsx('mt-0.5 h-0.5 w-6', isActive ? 'bg-primary' : 'bg-transparent')} aria-hidden /></>}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </Frame>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return <div className="flex min-h-[100dvh] flex-col bg-bg text-ink">{children}</div>;
}

function UpdateBar({ onApply }: { onApply: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 bg-primary-soft px-4 py-2 text-sm text-primary-text">
      <span className="flex-1">{msg ?? 'Nova versão disponível.'}</span>
      <button type="button" className="min-h-11 bg-primary px-3 font-semibold text-on-primary" onClick={() => {
        // não troca de versão com texto sendo escrito (a página recarrega)
        const typing = [...document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, input[type="text"]')].some((el) => el.value.trim());
        if (typing) setMsg('Envie ou apague o texto em edição e toque em Atualizar.'); else onApply();
      }}>Atualizar</button>
    </div>
  );
}

/** Chamada discreta para instalar: só no navegador (não instalado), só se não dispensada. */
function InstallBar() {
  const inst = useInstall();
  const [hidden, setHidden] = useState(installDismissed());
  const [help, setHelp] = useState(false);
  const p = platform();
  if (hidden || inst.installed || standalone() || p === 'desktop') return null;
  return (
    <div className="border-b border-line bg-surface px-4 py-2 text-sm">
      <div className="flex items-center gap-2">
        <Download className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        <span className="flex-1 text-ink">Instale o RevOps Gestão na tela inicial.</span>
        {inst.canPrompt
          ? <button type="button" className="min-h-11 px-3 font-semibold text-primary" onClick={() => void inst.prompt()}>Instalar</button>
          : <button type="button" className="min-h-11 px-3 font-semibold text-primary" aria-expanded={help} onClick={() => setHelp((v) => !v)}>Como instalar</button>}
        <button type="button" aria-label="Dispensar" className="inline-flex h-11 w-11 items-center justify-center text-muted" onClick={() => { dismissInstall(); setHidden(true); }}><X className="h-4 w-4" /></button>
      </div>
      {help && <div className="pb-2 pt-1">{p === 'ios' ? <IosSteps /> : <p className="text-sm text-text">No Chrome, toque no menu <b>⋮</b> e escolha <b>Instalar aplicativo</b> ou <b>Adicionar à tela inicial</b>.</p>}</div>}
    </div>
  );
}

