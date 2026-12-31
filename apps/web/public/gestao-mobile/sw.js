/*
 * Service worker do RevOps Gestão (ADR-148). Escopo: só /gestao-mobile/.
 * Guarda apenas a tela offline neutra e os ícones (arquivos públicos, sem dados). Tudo o mais vai direto à rede:
 * nada de HTML pessoal, JSON da API, anexos, cookies ou tokens no cache, e nenhum envio fica guardado para depois.
 */
const VERSION = 'gestao-mobile-v1';
const SHELL = ['/gestao-mobile/offline.html', '/gestao-mobile/icon-192.png', '/gestao-mobile/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
  // limpa só os caches deste app (nunca de outros)
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('gestao-mobile-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('message', (event) => {
  // a tela pede para ativar a versão nova só quando é seguro (sem formulário em edição)
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // envios nunca passam por aqui
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // API sempre na rede, sem cache
  if (req.mode === 'navigate') {
    // página: sempre da rede; sem rede, a tela offline (que não tem dados)
    event.respondWith(fetch(req).catch(() => caches.match('/gestao-mobile/offline.html')));
    return;
  }
  if (SHELL.includes(url.pathname)) {
    event.respondWith(fetch(req).catch(() => caches.match(url.pathname)));
  }
});
