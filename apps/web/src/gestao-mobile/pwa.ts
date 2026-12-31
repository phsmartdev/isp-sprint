/**
 * RevOps Gestão no celular (ADR-148): instalação e service worker.
 * - O manifesto e os metadados de "app" só entram nas páginas /gestao-mobile/ (o RevOps completo continua igual).
 * - O service worker tem escopo /gestao-mobile/ e só guarda a tela offline e os ícones; nada de dados.
 * - Instalação: Android/Chromium pelo evento `beforeinstallprompt` (usado só num toque da pessoa); iPhone/iPad por
 *   instrução manual (Compartilhar → Adicionar à Tela de Início), porque o Safari não tem esse evento.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';

export const MOBILE_ROOT = '/gestao-mobile/';
const DISMISS_KEY = 'revops:gestao-mobile:install-dismissed';

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
let deferred: BIPEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as BIPEvent; emit(); });
  window.addEventListener('appinstalled', () => { installed = true; deferred = null; emit(); });
}

export type Platform = 'ios' | 'android' | 'desktop';
export function platform(): Platform {
  const ua = navigator.userAgent;
  // iPadOS se apresenta como Mac: toque múltiplo denuncia
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}
/** Navegador dentro de outro app (WhatsApp, Instagram, Facebook, LinkedIn...): não instala; pedir para abrir no navegador. */
export const inAppBrowser = () => /FBAN|FBAV|Instagram|Line\/|WhatsApp|LinkedInApp|Twitter|GSA\//i.test(navigator.userAgent);
export const iosNonSafari = () => platform() === 'ios' && /CriOS|FxiOS|EdgiOS|OPiOS/i.test(navigator.userAgent);
export function standalone(): boolean {
  try {
    return window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  } catch { return false; }
}

/** Estado da instalação: se dá para pedir ao navegador, se já está instalado, e o pedido em si. */
export function useInstall() {
  const snap = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => `${!!deferred}|${installed}`, () => 'false|false');
  const [canPrompt, isInstalled] = snap.split('|').map((x) => x === 'true') as [boolean, boolean];
  return {
    canPrompt,
    installed: isInstalled || standalone(),
    async prompt(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
      if (!deferred) return 'unavailable';
      const e = deferred;
      deferred = null; emit();
      await e.prompt();
      const r = await e.userChoice.catch(() => ({ outcome: 'dismissed' as const }));
      return r.outcome;
    },
  };
}

export const installDismissed = () => { try { return localStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; } };
export const dismissInstall = () => { try { localStorage.setItem(DISMISS_KEY, '1'); } catch { /* sem armazenamento */ } };

/** URL canônica para levar ao celular (QR): só o endereço, nunca sessão, token ou id. */
export const canonicalMobileUrl = () => new URL(MOBILE_ROOT, window.location.origin).href;

/** Põe o manifesto e os metadados de app nas páginas do RevOps Gestão e tira ao sair (o RevOps completo não vira app). */
export function useMobileHead() {
  useEffect(() => {
    const added: HTMLElement[] = [];
    const add = (tag: 'link' | 'meta', attrs: Record<string, string>) => { const el = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); el.dataset.gestaoMobile = '1'; document.head.appendChild(el); added.push(el); };
    add('link', { rel: 'manifest', href: '/gestao-mobile/manifest.webmanifest' });
    add('link', { rel: 'apple-touch-icon', href: '/gestao-mobile/apple-touch-icon.png' });
    add('meta', { name: 'apple-mobile-web-app-capable', content: 'yes' });
    add('meta', { name: 'mobile-web-app-capable', content: 'yes' });
    add('meta', { name: 'apple-mobile-web-app-title', content: 'RevOps Gestão' });
    add('meta', { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' });
    const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const prevTheme = theme?.content;
    if (theme) theme.content = '#072039'; else add('meta', { name: 'theme-color', content: '#072039' });
    const prevTitle = document.title;
    document.title = 'RevOps Gestão';
    return () => { added.forEach((el) => el.remove()); if (theme && prevTheme != null) theme.content = prevTheme; document.title = prevTitle; };
  }, []);
}

/** Registra o service worker (escopo /gestao-mobile/) e avisa quando há versão nova esperando. */
export function useServiceWorker() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    let alive = true;
    navigator.serviceWorker.register('/gestao-mobile/sw.js', { scope: MOBILE_ROOT }).then((reg) => {
      const check = () => { if (alive && reg.waiting && navigator.serviceWorker.controller) setWaiting(reg.waiting); };
      check();
      reg.addEventListener('updatefound', () => { reg.installing?.addEventListener('statechange', check); });
      // revalida ao voltar para o app, no máximo a cada 30 min
      let last = Date.now();
      const onVis = () => { if (document.visibilityState === 'visible' && Date.now() - last > 30 * 60_000) { last = Date.now(); void reg.update().catch(() => undefined); } };
      document.addEventListener('visibilitychange', onVis);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return {
    waiting: !!waiting,
    /** ativa a versão nova e recarrega (chamar só quando não houver texto sendo escrito) */
    apply() {
      if (!waiting) return;
      navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
      waiting.postMessage('skip-waiting');
    },
  };
}
