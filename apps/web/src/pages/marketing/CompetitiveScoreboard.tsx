/**
 * Concorrentes › Placar de vantagem: a nossa marca contra a média e o líder dos concorrentes, o comparativo por perfil
 * com a nossa vantagem em cada número, as estatísticas das nossas redes e a saúde da coleta de cada perfil.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { RefreshCw } from 'lucide-react';
import { advantage, collectHealth, scoreboard, SCORE_METRICS, MIN_POSTS_SAMPLE, type ScoreMetric } from '@isp/domain';
import { api, ApiError } from '../../lib/api';
import { Button, Chip, Input } from '../../components/ui/primitives';

type Prof = {
  profileId: string; scope: 'proprio' | 'concorrente'; brand: string; name: string; handle: string | null; url: string;
  followers: number | null; followersOn: string | null; growthPct: number | null; posts: number; postsPerWeek: number | null;
  likesPerPost: number | null; commentsPerPost: number | null; interactionsPerPost: number | null; engagementPct: number | null;
  lastCollectAt: string | null; lastCollectStatus: string | null; lastCollectMessage: string | null; postsCollected: boolean; issues?: { metrics: string[]; reason: string }[];
};
type Own = { profileId: string; channel: string; brand: string; name: string; startOn: string | null; endOn: string | null; stats: { metric: string; value: number; previous: number | null }[] };
type Board = { channel: string; from: string; to: string; profiles: Prof[]; own: Own[] };
type CollectResult = { profileId: string; name: string; status: 'ok' | 'erro'; message: string };

const CHANNELS: Record<string, string> = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', spotify: 'Spotify' };
const STAT_LABEL: Record<string, string> = { curtidas: 'Curtidas', comentarios: 'Comentários', compartilhamentos: 'Compartilhamentos', salvamentos: 'Salvamentos', mencoes: 'Menções', alcance: 'Alcance', visualizacoes: 'Visualizações', impressoes: 'Impressões' };
const day = (offset = 0) => new Date(Date.now() + offset * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Maceio' });
const dt = (s: string | null) => (s ? new Date(s.length === 10 ? s + 'T12:00:00' : s).toLocaleDateString('pt-BR', { timeZone: 'America/Maceio', day: '2-digit', month: '2-digit' }) : '—');
const when = (s: string | null) => (s ? new Date(s).toLocaleString('pt-BR', { timeZone: 'America/Maceio', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'nunca');
const n = (v: number | null | undefined, d = 1) => (v == null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: d }));
const compact = (v: number | null) => (v == null ? '—' : v >= 10000 ? n(v / 1000, 1) + ' mil' : n(v, 0));
function fmtValue(key: ScoreMetric, v: number | null) {
  if (v == null) return '—';
  if (key === 'growthPct') return (v > 0 ? '+' : '') + n(v, 1) + '%';
  if (key === 'engagementPct') return n(v, 2) + '%';
  if (key === 'followers') return compact(v);
  return n(v, 1);
}
/** Vantagem com sinal: % para contagens, p.p. para taxas. */
const SHORT_LABEL: Record<ScoreMetric, string> = { followers: 'Seguidores', growthPct: 'Crescimento', interactionsPerPost: 'Interações/post', engagementPct: 'Engajamento', postsPerWeek: 'Posts/semana', likesPerPost: 'Curtidas/post', commentsPerPost: 'Coment./post' };
/** Na tabela, cada coluna usa sempre o mesmo número de casas, para os números ficarem alinhados. */
function fmtCell(key: ScoreMetric, v: number | null) {
  if (v === null) return '—';
  const digits = key === 'followers' ? 0 : key === 'engagementPct' ? 2 : 1, n = v.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return key === 'growthPct' ? `${v >= 0.05 ? '+' : ''}${n.replace('-0,0', '0,0')}%` : key === 'engagementPct' ? `${n}%` : n;
}
function Adv({ v, kind, className }: { v: number | null; kind: 'count' | 'rate'; className?: string }) {
  if (v == null) return <span className={clsx('text-muted', className)}>—</span>;
  const unit = kind === 'rate' ? ' p.p.' : '%';
  const tone = Math.abs(v) < (kind === 'rate' ? 0.005 : 0.5) ? 'text-muted' : v > 0 ? 'text-success-text' : 'text-danger-text';
  return <span className={clsx('num font-semibold', tone, className)}>{v > 0 ? '+' : ''}{n(v, kind === 'rate' ? 2 : 0)}{unit}</span>;
}
/** Motivo da falha em vez de um aviso genérico. 404 na rota = tela nova com a API ainda na versão anterior. */
const reason = (e: unknown) => !(e instanceof ApiError) ? 'Sem resposta do servidor. Verifique a conexão e tente de novo.'
  : e.status === 404 ? 'O servidor ainda está na versão anterior à desta tela. Conclua a atualização do RevOps (a API precisa reiniciar).'
  : e.status === 429 ? 'Limite de três coletas por minuto. Aguarde um minuto e tente de novo.'
  : e.status >= 500 ? `Erro interno do servidor (${e.status}). Confira se as migrações do banco foram aplicadas.` : e.message;
const label = (p: Prof) => (p.scope === 'proprio' ? p.brand + ' (nós)' : p.brand);

export function CompetitiveScoreboard({ channel, canCollect, from, to, onPeriod }: { channel: string; canCollect: boolean; from: string; to: string; onPeriod: (from: string, to: string) => void }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState({ from, to });
  const [result, setResult] = useState<CollectResult[] | null>(null);
  const q = useQuery({ queryKey: ['marketing', 'scoreboard', channel, from, to], queryFn: () => api<Board>('/marketing/studio/registry/scoreboard?' + new URLSearchParams({ channel, from, to })), retry: false, staleTime: 60000 });
  const collect = useMutation({
    mutationFn: () => api<{ results: CollectResult[] }>('/marketing/studio/registry/collect?' + new URLSearchParams({ channel }), { method: 'POST' }),
    onSuccess: (r) => { setResult(r.results); void qc.invalidateQueries({ queryKey: ['marketing'] }); },
  });
  const quick = (days: number) => { const f = day(-(days - 1)), t = day(); setDraft({ from: f, to: t }); onPeriod(f, t); };
  const d = q.data;
  const profiles = d?.profiles ?? [];
  const own = profiles.find((p) => p.scope === 'proprio');
  const rivals = profiles.filter((p) => p.scope === 'concorrente');
  const lines = scoreboard(profiles.map((p) => ({ ...p, postsPerWeek: p.postsPerWeek })), own?.profileId);
  const shown = lines.filter((l) => l.ours !== null && l.average !== null);
  const smallSample = channel === 'instagram' && profiles.some((p) => p.posts > 0 && p.posts < MIN_POSTS_SAMPLE);
  const cols = SCORE_METRICS.filter((m) => profiles.some((p) => p[m.key] !== null));
  const ownStats = d?.own ?? [];

  return (
    <div className="space-y-3">
      <section className="card p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-ink">{own ? own.brand : 'Nossa marca'} × concorrentes · {CHANNELS[channel] ?? channel}</h2>
            <p className="text-xs text-muted">{dt(from)} a {dt(to)} · a nossa vantagem sobre a média dos concorrentes e sobre o líder de cada indicador</p>
          </div>
          <form className="flex flex-wrap items-end gap-2" onSubmit={(ev) => { ev.preventDefault(); if (draft.from && draft.to && draft.from <= draft.to) onPeriod(draft.from, draft.to); }}>
            <Button size="sm" variant="secondary" onClick={() => quick(7)}>7 dias</Button>
            <Button size="sm" variant="secondary" onClick={() => quick(30)}>30 dias</Button>
            <Button size="sm" variant="secondary" onClick={() => quick(90)}>90 dias</Button>
            <Input aria-label="De" type="date" className="!h-8 w-36" value={draft.from} max={draft.to} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
            <Input aria-label="Até" type="date" className="!h-8 w-36" value={draft.to} min={draft.from} max={day()} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
            <Button size="sm" type="submit">Aplicar</Button>
            {canCollect && <Button size="sm" variant="primary" icon={<RefreshCw size={14} />} loading={collect.isPending} onClick={() => collect.mutate()}>Coletar agora</Button>}
          </form>
        </div>
        {collect.isError && <p role="alert" className="mt-3 text-sm text-danger">Não foi possível coletar agora. {reason(collect.error)}</p>}
        {result && (
          <ul aria-live="polite" className="mt-3 divide-y divide-line border border-line text-sm">
            {result.map((r) => <li key={r.profileId} className="flex gap-2 px-3 py-2"><Chip tone={r.status === 'ok' ? 'green' : 'red'}>{r.status === 'ok' ? 'Coletado' : 'Falhou'}</Chip><span className="min-w-0"><b className="text-ink">{r.name}</b> <span className="text-muted">{r.message}</span></span></li>)}
          </ul>
        )}
      </section>

      {q.isError ? <p role="alert" className="card p-4 text-sm text-danger">Não foi possível montar o placar. {reason(q.error)} <button className="underline" onClick={() => void q.refetch()}>Tentar novamente</button></p>
        : q.isLoading ? <p className="card p-4 text-sm text-muted">Montando o placar…</p>
        : !own ? <p className="card p-4 text-sm text-muted">Cadastre o perfil da nossa marca nesta rede (Gerenciar perfis) para comparar com os concorrentes.</p>
        : !rivals.length ? <p className="card p-4 text-sm text-muted">Nenhum concorrente ativo nesta rede. Use "Adicionar concorrente".</p>
        : (
          <>
            <section aria-label="Placar de vantagem" className="grid grid-cols-2 border border-line bg-surface sm:grid-cols-3 xl:grid-cols-5">
              {(shown.length ? shown.slice(0, 5) : lines.slice(0, 5)).map((l) => (
                <div key={l.key} className="border-b border-r border-line p-4">
                  <p className="text-2xs font-semibold uppercase tracking-wide text-muted">{l.label}</p>
                  <p className="num mt-1 text-xl font-bold text-ink">{fmtValue(l.key, l.ours)}</p>
                  {l.of > 2 ? (
                    <>
                      <p className="mt-1 text-xs"><Adv v={l.vsAverage} kind={l.kind} /> <span className="text-muted">vs média ({fmtValue(l.key, l.average)})</span></p>
                      <p className="text-xs text-muted">{l.vsLeader !== null ? <><Adv v={l.vsLeader} kind={l.kind} /> vs líder, {rivals.find((r) => r.profileId === l.leader?.profileId)?.brand}</> : 'Somos o líder'}</p>
                    </>
                  ) : (
                    <p className="mt-1 text-xs"><Adv v={l.vsAverage} kind={l.kind} /> <span className="text-muted">vs {rivals.find((r) => r.profileId === l.leader?.profileId)?.brand ?? 'concorrente'} ({fmtValue(l.key, l.average)})</span></p>
                  )}
                  {l.rank && <p className="mt-1 text-2xs font-semibold text-muted">{l.rank}º de {l.of}</p>}
                </div>
              ))}
            </section>

            <section className="card p-4">
              <h2 className="font-bold text-ink">Comparativo por perfil</h2>
              <p className="mb-3 text-xs text-muted">Ao lado de cada número do concorrente, a nossa vantagem (verde) ou desvantagem (vermelho) sobre ele{smallSample ? `. Perfis com menos de ${MIN_POSTS_SAMPLE} posts no período têm médias por post pouco confiáveis.` : '.'}</p>
              <div className="overflow-x-auto">
                {/* Colunas da mesma largura e uma linha por perfil: o valor termina no eixo da coluna e a vantagem começa nele. */}
                <table className="w-full min-w-[1120px] table-fixed whitespace-nowrap text-[13px]">
                  <colgroup><col className="w-[196px]" />{cols.map((c) => <col key={c.key} />)}{channel === 'instagram' && <col className="w-[64px]" />}</colgroup>
                  <thead className="bg-surface-2 text-xs text-muted"><tr className="h-10"><th className="px-3 text-left">Perfil</th>{cols.map((c) => <th key={c.key} title={c.label} className="px-1 text-center">{SHORT_LABEL[c.key]}</th>)}{channel === 'instagram' && <th title="Posts no período" className="px-1 text-center">Posts</th>}</tr></thead>
                  <tbody className="divide-y divide-line">
                    {[own, ...rivals].map((p) => (
                      <tr key={p.profileId} className={clsx('h-12', p.scope === 'proprio' && 'bg-primary-soft/60')}>
                        <td className="truncate px-3" title={`${label(p)}${p.handle ? ' · @' + p.handle : ''}`}><a href={p.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink hover:text-primary">{label(p)}</a>{p.handle && <span className="ml-2 text-xs text-muted">@{p.handle}</span>}</td>
                        {cols.map((c) => (
                          <td key={c.key} className="px-1">
                            <span className="grid grid-cols-2 items-baseline gap-2"><span className="num text-right text-ink">{fmtCell(c.key, p[c.key])}</span>{p.scope === 'concorrente' ? <Adv v={advantage(own[c.key], p[c.key], c.kind)} kind={c.kind} className="text-xs" /> : <span aria-hidden />}</span>
                          </td>
                        ))}
                        {channel === 'instagram' && <td title={p.posts > 0 && p.posts < MIN_POSTS_SAMPLE ? 'Poucos posts: médias pouco confiáveis' : undefined} className={clsx('num px-1 text-center', p.posts > 0 && p.posts < MIN_POSTS_SAMPLE ? 'font-semibold text-warning-text' : 'text-ink')}>{p.posts}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-muted">Engajamento = interações médias por post (curtidas + comentários) ÷ seguidores. Crescimento = seguidores no fim do período ÷ início. Só dados públicos dos concorrentes.</p>
            </section>
          </>
        )}

      {d && (
        <div className="grid gap-3 xl:grid-cols-[3fr_2fr]">
          <section className="card p-4">
            <h2 className="font-bold text-ink">Nossas redes</h2>
            <p className="mb-3 text-xs text-muted">Só da nossa marca: compartilhamentos, salvamentos e menções não são públicos nos perfis dos concorrentes. Variação contra o período anterior de mesmo tamanho. No Facebook, os números somam as publicações feitas no período.</p>
            {!ownStats.length ? <p className="py-6 text-center text-sm text-muted">Nenhum indicador de período recebido das nossas contas. Confira as conexões oficiais em Canais.</p> : (
              <div className="space-y-4">
                {ownStats.map((o) => (
                  <div key={o.profileId}>
                    <p className="mb-1.5 text-xs font-semibold text-ink">{CHANNELS[o.channel] ?? o.channel}{o.name !== (CHANNELS[o.channel] ?? o.channel) ? ' · ' + o.name : ''} <span className="font-normal text-muted">{dt(o.startOn)} a {dt(o.endOn)}</span></p>
                    <div className={clsx('grid grid-cols-2 border border-line', o.stats.length % 4 === 0 ? 'sm:grid-cols-4' : 'sm:grid-cols-3')}>
                      {o.stats.map((s) => (
                        <div key={s.metric} className="border-b border-r border-line px-3 py-2">
                          <p className="text-2xs font-semibold text-muted">{STAT_LABEL[s.metric] ?? s.metric}</p>
                          <p className="num text-base font-bold text-ink">{compact(s.value)}</p>
                          <p className="text-xs">{s.previous === null ? <span className="text-muted">sem período anterior</span> : <Adv v={advantage(s.value, s.previous, 'count')} kind="count" />}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
          <section className="card p-4">
            <h2 className="font-bold text-ink">Saúde da coleta</h2>
            <p className="mb-3 text-xs text-muted">O que entrou de cada perfil e o que falta para o comparativo ser confiável.</p>
            {!profiles.length ? <p className="text-sm text-muted">Nenhum perfil ativo nesta rede.</p> : (
              <ul className="divide-y divide-line border border-line">
                {profiles.map((p) => {
                  const h = collectHealth({ posts: p.posts, postsCollected: p.postsCollected, lastCollectAt: p.lastCollectAt, lastStatus: p.lastCollectStatus, lastMessage: p.lastCollectMessage, channel, missing: p.issues?.length ?? 0 });
                  const tone = h.level === 'ok' ? 'green' : h.level === 'pequena' || h.level === 'parcial' ? 'orange' : h.level === 'nunca' ? 'neutral' : 'red';
                  const tag = { ok: 'Ok', parcial: 'Incompleta', pequena: 'Amostra pequena', sem_dados: 'Sem posts', erro: 'Falhou', nunca: 'Não coletado' }[h.level];
                  return (
                    <li key={p.profileId} className="px-3 py-2.5 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2"><b className="text-ink">{label(p)}{p.handle && <span className="font-normal text-muted"> · @{p.handle}</span>}</b><Chip tone={tone}>{tag}</Chip></div>
                      {h.level === 'parcial' && <ul className="mt-1 space-y-1 text-xs">{p.issues!.map((x) => <li key={x.reason}>{x.metrics.length > 0 && <b className="text-ink">{x.metrics.map((k) => STAT_LABEL[k] ?? k).join(', ')}: </b>}<span className="text-muted">{x.reason}</span></li>)}</ul>}
                      <p className="mt-0.5 text-xs text-muted">{h.level === 'parcial' ? (p.posts ? `${p.posts} posts no período. ` : '') : h.text + ' '}Última coleta: {when(p.lastCollectAt)}{p.followersOn ? ` · seguidores de ${dt(p.followersOn)}` : ''}.</p>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
