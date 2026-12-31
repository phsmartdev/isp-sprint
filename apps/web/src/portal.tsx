import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes, useParams } from 'react-router-dom';
import { ToastProvider } from './components/ui/overlay';
import { PublicShell } from './components/layout/PublicShell';
import { LoadingRows } from './components/ui/primitives';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { enableExternalApi } from './lib/api';
import './styles/index.css';

enableExternalApi();
// pesquisa: módulo isolado (sem a camada de API e sem componentes do sistema)
const Survey = lazy(() => import('./survey-portal/SurveyLanding').then(m => ({ default: m.SurveyLandingPage })));
const Kickoff = lazy(() => import('./pages/cs/Journey').then(m => ({ default: m.PublicKickoffPage })));
const Journey = lazy(() => import('./pages/cs/JourneyTrailTab').then(m => ({ default: m.PublicJourneyPage })));
const Notice = lazy(() => import('./pages/PublicNotice').then(m => ({ default: m.PublicNoticePage })));
const Presentation = lazy(() => import('./pages/playbooks/Institutional').then(m => ({ default: function View() { const { token } = useParams(); return <m.InstitutionalPresentation publicToken={token} />; } })));
const unavailable = <PublicShell><h1 className="text-xl font-bold text-ink">Link indisponível</h1><p className="mt-2 text-muted">Solicite um novo link à equipe BKT.</p></PublicShell>;
const query = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={query}><BrowserRouter><ToastProvider><AppErrorBoundary><Suspense fallback={<LoadingRows/>}><Routes><Route path="/p/:token" element={<Survey/>}/><Route path="/u/:slug" element={<Survey/>}/><Route path="/u/:slug/:key" element={<Survey/>}/><Route path="/k/:token" element={<Kickoff/>}/><Route path="/j/:token" element={<Journey/>}/><Route path="/r/:token" element={<Notice/>}/><Route path="/a/:token" element={<Presentation/>}/><Route path="*" element={unavailable}/></Routes></Suspense></AppErrorBoundary></ToastProvider></BrowserRouter></QueryClientProvider></StrictMode>);
