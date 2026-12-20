import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { APP_VERSION, RELEASE_HISTORY, UNKNOWN_BUILD, compareBuilds, releaseChangesBetween, type BuildIdentity, type ReleaseCategory, type ReleaseNote } from '@isp/shared';
import { Button, Chip, Notice, Select, type Tone } from '../components/ui/primitives';
import { api } from '../lib/api';

declare const __REVOPS_BUILD__: BuildIdentity | undefined;
const build = typeof __REVOPS_BUILD__ === 'undefined' ? UNKNOWN_BUILD : __REVOPS_BUILD__;
const labels: Record<ReleaseCategory, { label: string; tone: Tone }> = {
  novidade: { label: 'Novidade', tone: 'blue' },
  melhoria: { label: 'Melhoria', tone: 'green' },
  correcao: { label: 'Correção', tone: 'orange' },
  seguranca: { label: 'Segurança', tone: 'purple' },
};
const dateText = (day: string) => day.split('-').reverse().join('/');
const timestamp = (v: string | null) => {
  if (!v || !Number.isFinite(Date.parse(v))) return 'Não identificada';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Maceio' }).format(new Date(v));
};

function ReleaseChanges({ release }: { release: ReleaseNote }) {
  return (
    <article className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div><div className="flex flex-wrap items-center gap-2"><h2 className="font-display text-lg font-bold text-ink">v{release.version}</h2>{release.version === APP_VERSION && <Chip tone="blue">Versão desta interface</Chip>}</div><p className="mt-1 font-semibold text-ink">{release.title}</p></div>
        {release.recordedOn && <span className="text-xs text-muted">Notas registradas em {dateText(release.recordedOn)}</span>}
      </div>
      {release.changes.length ? <ul className="divide-y divide-line">{release.changes.map((change, i) => (
        <li key={`${release.version}-${i}`} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:gap-4">
          <div className="flex shrink-0 items-center gap-2 sm:w-28 sm:flex-col sm:items-start"><Chip tone={labels[change.category].tone}>{labels[change.category].label}</Chip><span className="text-xs font-medium text-muted">{change.module}</span></div>
          <div className="min-w-0"><h3 className="font-semibold text-ink">{change.title}</h3><p className="mt-1 text-sm leading-relaxed text-text">{change.detail}</p></div>
        </li>
      ))}</ul> : <p className="px-5 py-4 text-sm text-muted">Versão anterior ao início do catálogo. As mudanças históricas não foram registradas retroativamente.</p>}
    </article>
  );
}

export function ReleaseHistoryPage() {
  const server = useQuery({ queryKey: ['system-version'], queryFn: () => api<{ version: string; build: BuildIdentity }>('/meta/version'), retry: false, staleTime: 0 });
  const [from, setFrom] = useState(RELEASE_HISTORY[1]?.version ?? '');
  const [to, setTo] = useState(APP_VERSION);
  const [showAll, setShowAll] = useState(true);
  const compare = server.data ? compareBuilds(APP_VERSION, build, server.data.version, server.data.build) : 'unknown';
  const entries = showAll ? RELEASE_HISTORY : releaseChangesBetween(from, to);
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="font-display text-2xl font-bold text-ink">Histórico de versões</h1><p className="mt-1 text-sm text-muted">Veja o que mudou no RevOps em cada atualização.</p></div>
      </header>
      <section aria-label="Identificação da versão" className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm text-muted">Versão da interface em uso</p><p className="num mt-1 font-display text-3xl font-bold text-ink">v{APP_VERSION}</p></div>
        {compare === 'aligned' ? <Chip tone="green">Interface e API alinhadas</Chip> : compare === 'different' ? <Chip tone="orange">Versões diferentes</Chip> : compare === 'modified' ? <Chip tone="orange">Build com alterações locais</Chip> : <Chip tone="neutral">{server.isLoading ? 'Verificando API…' : 'Build não verificado'}</Chip>}</div>
        <dl className="mt-5 grid grid-cols-1 gap-4 border-t border-line pt-4 sm:grid-cols-2">
          <div><dt className="text-xs font-semibold text-muted">Interface · compilação</dt><dd className="mt-1 text-sm text-ink">{timestamp(build.builtAt)}</dd><dd className="mt-1 text-xs font-mono text-muted">Revisão: {build.commit?.slice(0, 12) ?? 'não identificada'}</dd></div>
          <div><dt className="text-xs font-semibold text-muted">API em execução</dt><dd className="mt-1 text-sm text-ink">{server.data ? `v${server.data.version} · ${timestamp(server.data.build.builtAt)}` : server.isLoading ? 'Verificando…' : 'Não foi possível identificar'}</dd><dd className="mt-1 text-xs font-mono text-muted">Revision: {server.data?.build.commit?.slice(0, 12) ?? 'não identificada'}</dd></div>
        </dl>
        {compare === 'different' && <div className="mt-4"><Notice tone="warning">A interface e o servidor estão em revisões diferentes. Atualize a página após a publicação ou informe a TI se continuar.</Notice></div>}
        {compare === 'modified' && <div className="mt-4"><Notice tone="warning">A compilação contém alterações rastreadas não registradas em commit. O hash não identifica sozinho todo o código compilado.</Notice></div>}
        {server.isError && <div className="mt-4"><Notice>Não foi possível consultar a versão da API. As notas abaixo correspondem à interface carregada.</Notice></div>}
        <p className="mt-4 text-xs text-muted">Horários de compilação, não de publicação. As notas correspondem às versões incluídas neste build.</p>
      </section>
      <section aria-label="Comparar versões" className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold text-ink">Comparar versões</h2><button className="text-sm font-semibold text-primary hover:underline" onClick={() => setShowAll(true)}>Ver histórico completo</button></div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="text-sm text-muted">De<Select aria-label="Versão inicial" value={from} onChange={(e) => { setFrom(e.target.value); setShowAll(false); }} className="mt-1">{RELEASE_HISTORY.map((r) => <option key={r.version} value={r.version}>v{r.version}</option>)}</Select></label>
          <label className="text-sm text-muted">Até<Select aria-label="Versão final" value={to} onChange={(e) => { setTo(e.target.value); setShowAll(false); }} className="mt-1">{RELEASE_HISTORY.map((r) => <option key={r.version} value={r.version}>v{r.version}</option>)}</Select></label>
          <Button variant="primary" onClick={() => setShowAll(false)}>Comparar</Button>
        </div>
        {!showAll && <p className="mt-3 text-xs text-muted">{entries.length ? `${entries.reduce((sum, r) => sum + r.changes.length, 0)} mudanças registradas entre v${from} e v${to}.` : 'Selecione uma versão inicial anterior à versão final.'}</p>}
      </section>
      <div className="space-y-4">{entries.map((release) => <ReleaseChanges key={release.version} release={release} />)}</div>
    </div>
  );
}
