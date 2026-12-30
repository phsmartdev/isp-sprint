/**
 * Configurações → Central de notificações (ADR-145): tudo o que o sistema avisa, em todos os canais.
 * Liga e desliga cada aviso, pausa até uma data, programa os dias, cria e exclui notificações próprias e mostra a estatística.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { NOTIFICATION_CHANNEL_LABELS, NOTIFICATION_KIND_LABELS, type CentralChannel, type CustomSchedule, type NotificationKind } from '@isp/domain';
import { api } from '../../lib/api';
import { Button, EmptyState, ErrorState, FormField, Input, LoadingRows, Notice, Select, Tabs, Textarea } from '../../components/ui/primitives';
import { ConfirmDialog, Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from '../../features/contracts/shared';

type Stats = { sent: number; delivered: number; failed: number; read: number; suppressed: number };
type Item = {
  key: string; label: string; area: string; channel: CentralChannel; kind: NotificationKind; mandatory: boolean; schedule?: string; discovered?: boolean;
  enabled: boolean; pausedUntil: string | null; weekdays: number[] | null; state: 'ligada' | 'desligada' | 'pausada' | 'programada'; stats: Stats; updatedAt: string | null;
};
type Custom = {
  id: string; name: string; title: string; body: string | null; link: string; channels: CentralChannel[]; everyone: boolean; userIds: string[]; sectors: string[];
  schedule: CustomSchedule; active: boolean; nextRunAt: string | null; lastRunAt: string | null; runs: number;
  recent: { ranAt: string; manual: boolean; recipients: number; result: Record<string, number> }[];
};
type StatsResp = {
  days: number; series: { day: string; interna: number; email: number; whatsapp: number; falhas: number; barradas: number }[];
  totals: { interna: number; email: number; whatsapp: number; falhas: number; barradas: number }; readRate: number | null;
  top: ({ key: string; label: string; area: string; channel: CentralChannel } & Stats)[]; areas: { area: string; sent: number }[];
  states: { ligadas: number; desligadas: number; pausadas: number; programadas: number };
};
type Hist = { at: string; channel: CentralChannel; key: string; label: string; title: string; to: string; status: string; detail: string | null };

type Tab = 'avisos' | 'personalizadas' | 'estatisticas' | 'historico';
const WEEK = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const nf = new Intl.NumberFormat('pt-BR');
const dt = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const dOnly = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');
const SERIES: { key: 'interna' | 'email' | 'whatsapp'; label: string; color: string }[] = [
  { key: 'interna', label: 'Sino', color: 'rgb(var(--primary))' },
  { key: 'email', label: 'E-mail', color: 'rgb(var(--chart-out))' },
  { key: 'whatsapp', label: 'WhatsApp', color: 'rgb(var(--purple))' },
];

export function NotificationCenterPage() {
  const [tab, setTab] = useState<Tab>('avisos');
  const [histKey, setHistKey] = useState<string | null>(null);
  const counts = useQuery({ queryKey: ['central-notif', 'catalog', 30], queryFn: () => api<{ items: Item[] }>('/admin/notificacoes?days=30') });
  const customs = useQuery({ queryKey: ['central-notif', 'custom'], queryFn: () => api<{ items: Custom[]; people: { id: string; name: string }[]; sectors: string[] }>('/admin/notificacoes/personalizadas') });
  return (
    <div className="space-y-4">
      <Tabs label="Central de notificações" value={tab} onChange={(k) => { setTab(k); if (k !== 'historico') setHistKey(null); }} tabs={[
        { key: 'avisos', label: 'Avisos do sistema', count: counts.data?.items.length },
        { key: 'personalizadas', label: 'Personalizadas', count: customs.data?.items.length },
        { key: 'estatisticas', label: 'Estatísticas' },
        { key: 'historico', label: 'Histórico' },
      ]} />
      {tab === 'avisos' && <Catalog onHistory={(k) => { setHistKey(k); setTab('historico'); }} />}
      {tab === 'personalizadas' && <Customs q={customs} />}
      {tab === 'estatisticas' && <StatsView />}
      {tab === 'historico' && <History keyFilter={histKey} onClear={() => setHistKey(null)} />}
    </div>
  );
}

// ------------------------------------------------------------------ peças
function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={clsx('relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50',
        on ? 'border-primary bg-primary' : 'border-line-strong bg-surface-2')}>
      <span className={clsx('inline-block h-4 w-4 rounded-full bg-surface shadow transition-transform', on ? 'translate-x-6' : 'translate-x-1')} />
    </button>
  );
}

const CH_STYLE: Record<CentralChannel, string> = { interna: 'bg-primary-soft text-primary-text', email: 'bg-warning-soft text-warning-text', whatsapp: 'bg-success-soft text-success-text' };
function ChannelTag({ c }: { c: CentralChannel }) {
  return <span className={clsx('inline-flex items-center px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide', CH_STYLE[c])}>{c === 'interna' ? 'Sino' : NOTIFICATION_CHANNEL_LABELS[c]}</span>;
}
const STATE_STYLE: Record<Item['state'], string> = { ligada: 'text-success-text', desligada: 'text-danger-text', pausada: 'text-warning-text', programada: 'text-sky-text' };

function Kpi({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: string }) {
  return (
    <div className="card flex min-w-0 flex-col gap-1 p-4">
      <span className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</span>
      <span className={clsx('text-2xl font-extrabold tabular-nums text-ink', tone)}>{value}</span>
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </div>
  );
}

// ------------------------------------------------------------------ avisos do sistema
function Catalog({ onHistory }: { onHistory: (key: string) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [days, setDays] = useState(30);
  const [f, setF] = useState({ q: '', channel: '' as '' | CentralChannel, area: '', state: '' });
  const [edit, setEdit] = useState<Item | null>(null);
  const q = useQuery({ queryKey: ['central-notif', 'catalog', days], queryFn: () => api<{ items: Item[] }>(`/admin/notificacoes?days=${days}`) });
  const save = useMutation({
    mutationFn: (b: { key: string; enabled?: boolean; pausedUntil?: string | null; weekdays?: number[] | null }) => api('/admin/notificacoes/regra', { method: 'PUT', body: b }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['central-notif'] }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const items = q.data?.items ?? [];
  const areas = useMemo(() => [...new Set(items.map((i) => i.area))], [items]);
  const shown = items.filter((i) => (!f.channel || i.channel === f.channel) && (!f.area || i.area === f.area) && (!f.state || i.state === f.state)
    && (!f.q || `${i.label} ${i.key} ${i.area}`.toLowerCase().includes(f.q.toLowerCase())));
  const groups = areas.map((a) => ({ area: a, rows: shown.filter((i) => i.area === a) })).filter((g) => g.rows.length);
  const sent = items.reduce((a, i) => a + i.stats.sent, 0);
  if (q.isLoading) return <LoadingRows rows={8} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label="Avisos" value={nf.format(items.length)} hint={`${items.filter((i) => i.mandatory).length} obrigatórios`} />
        <Kpi label="Ligados" value={nf.format(items.filter((i) => i.state === 'ligada').length)} tone="text-success-text" />
        <Kpi label="Desligados" value={nf.format(items.filter((i) => i.state === 'desligada').length)} tone="text-danger-text" />
        <Kpi label="Pausados ou programados" value={nf.format(items.filter((i) => i.state === 'pausada' || i.state === 'programada').length)} tone="text-warning-text" />
        <Kpi label={`Saíram em ${days} dias`} value={nf.format(sent)} hint={`${nf.format(items.reduce((a, i) => a + i.stats.suppressed, 0))} barrados pela Central`} />
      </div>
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <FormField label="Buscar" htmlFor="nc-q" className="min-w-[200px] flex-1"><Input id="nc-q" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Nome ou código do aviso" /></FormField>
        <FormField label="Canal" htmlFor="nc-ch"><Select id="nc-ch" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value as '' | CentralChannel })}>
          <option value="">Todos</option><option value="interna">Sino</option><option value="email">E-mail</option><option value="whatsapp">WhatsApp</option>
        </Select></FormField>
        <FormField label="Área" htmlFor="nc-area"><Select id="nc-area" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })}><option value="">Todas</option>{areas.map((a) => <option key={a}>{a}</option>)}</Select></FormField>
        <FormField label="Estado" htmlFor="nc-st"><Select id="nc-st" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })}>
          <option value="">Todos</option><option value="ligada">Ligado</option><option value="desligada">Desligado</option><option value="pausada">Pausado</option><option value="programada">Programado</option>
        </Select></FormField>
        <FormField label="Período" htmlFor="nc-days"><Select id="nc-days" value={String(days)} onChange={(e) => setDays(Number(e.target.value))}><option value="7">7 dias</option><option value="30">30 dias</option><option value="90">90 dias</option></Select></FormField>
      </div>
      {!groups.length ? <EmptyState title="Nenhum aviso com esses filtros" /> : groups.map((g) => (
        <section key={g.area} className="card overflow-hidden" aria-label={g.area}>
          <h2 className="border-b border-line bg-surface-2 px-4 py-2 text-sm font-bold text-ink">{g.area} <span className="font-normal text-muted">· {g.rows.length}</span></h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-4 py-2 font-semibold">Aviso</th><th className="px-2 py-2 font-semibold">Canal</th><th className="px-2 py-2 font-semibold">Quando</th>
                <th className="px-2 py-2 text-right font-semibold">Saíram</th><th className="px-2 py-2 text-right font-semibold">Lidas</th><th className="px-2 py-2 text-right font-semibold">Falhas</th><th className="px-2 py-2 text-right font-semibold">Barradas</th>
                <th className="px-2 py-2 font-semibold">Estado</th><th className="px-4 py-2" />
              </tr></thead>
              <tbody>
                {g.rows.map((i) => (
                  <tr key={i.key} className="border-t border-line">
                    <td className="px-4 py-2.5"><div className="font-semibold text-ink">{i.label}</div><div className="font-mono text-[11px] text-faint">{i.key}{i.discovered ? ' · encontrado nos registros' : ''}</div></td>
                    <td className="px-2 py-2.5"><ChannelTag c={i.channel} /></td>
                    <td className="px-2 py-2.5 text-xs text-text">{NOTIFICATION_KIND_LABELS[i.kind]}{i.schedule ? <div className="text-muted">{i.schedule}</div> : null}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{nf.format(i.stats.sent)}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{i.channel === 'interna' ? nf.format(i.stats.read) : '—'}</td>
                    <td className={clsx('px-2 py-2.5 text-right tabular-nums', i.stats.failed && 'text-danger-text')}>{nf.format(i.stats.failed)}</td>
                    <td className={clsx('px-2 py-2.5 text-right tabular-nums', i.stats.suppressed && 'text-warning-text')}>{nf.format(i.stats.suppressed)}</td>
                    <td className="px-2 py-2.5">
                      {i.mandatory ? <span className="text-xs font-semibold text-muted" title="Acesso, segurança ou comunicação urgente: não desliga">Obrigatório</span> : (
                        <div className="flex items-center gap-2">
                          <Switch on={i.enabled} label={`${i.enabled ? 'Desligar' : 'Ligar'} ${i.label}`} disabled={save.isPending} onChange={(v) => save.mutate({ key: i.key, enabled: v }, { onSuccess: () => toast({ tone: 'success', message: `${i.label}: ${v ? 'ligado' : 'desligado'}` }) })} />
                          <span className={clsx('text-xs font-semibold capitalize', STATE_STYLE[i.state])}>{i.state === 'ligada' ? 'Ligado' : i.state === 'desligada' ? 'Desligado' : i.state === 'pausada' ? `Pausado até ${dOnly(i.pausedUntil!)}` : `${i.weekdays!.map((d) => WEEK[d]).join(', ')}`}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="flex justify-end gap-1">
                        {!i.mandatory && <Button size="sm" variant="ghost" onClick={() => setEdit(i)}>Programar</Button>}
                        <Button size="sm" variant="ghost" onClick={() => onHistory(i.key)}>Histórico</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {edit && <ScheduleDialog item={edit} saving={save.isPending} onClose={() => setEdit(null)} onSave={(b) => save.mutate({ key: edit.key, ...b }, { onSuccess: () => { toast({ tone: 'success', message: `${edit.label}: programação salva` }); setEdit(null); } })} />}
    </div>
  );
}

function ScheduleDialog({ item, onClose, onSave, saving }: { item: Item; onClose: () => void; onSave: (b: { enabled: boolean; pausedUntil: string | null; weekdays: number[] | null }) => void; saving: boolean }) {
  const [pause, setPause] = useState(item.pausedUntil ? item.pausedUntil.slice(0, 10) : '');
  const [days, setDays] = useState<number[]>(item.weekdays ?? [0, 1, 2, 3, 4, 5, 6]);
  const [enabled, setEnabled] = useState(item.enabled);
  const allDays = days.length === 7;
  return (
    <Modal open onClose={onClose} title={`Programar: ${item.label}`} footer={<>
      <Button variant="ghost" onClick={() => onSave({ enabled: true, pausedUntil: null, weekdays: null })} disabled={saving}>Voltar ao normal</Button>
      <Button variant="secondary" onClick={onClose}>Cancelar</Button>
      <Button variant="primary" loading={saving} disabled={!days.length} onClick={() => onSave({ enabled, pausedUntil: pause ? new Date(`${pause}T23:59:59`).toISOString() : null, weekdays: allDays ? null : days })}>Salvar</Button>
    </>}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3"><span className="text-sm font-semibold text-ink">Aviso ligado</span><Switch on={enabled} onChange={setEnabled} label="Aviso ligado" /></div>
        <FormField label="Pausar até" htmlFor="nc-pause" hint="Nada sai até o fim desse dia; depois volta sozinho. Deixe em branco para não pausar.">
          <Input id="nc-pause" type="date" value={pause} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setPause(e.target.value)} />
        </FormField>
        <fieldset>
          <legend className="text-sm font-semibold text-ink">Dias em que pode sair</legend>
          <p className="mb-2 text-xs text-muted">Nos outros dias o aviso é barrado (e contado). {item.kind === 'rotina' && item.schedule ? `A rotina roda: ${item.schedule}.` : ''}</p>
          <div className="flex flex-wrap gap-2">
            {WEEK.map((w, d) => { const on = days.includes(d); return (
              <button key={w} type="button" aria-pressed={on} onClick={() => setDays(on ? days.filter((x) => x !== d) : [...days, d].sort())}
                className={clsx('min-w-[52px] border px-3 py-1.5 text-sm font-semibold', on ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink hover:bg-surface-2')}>{w}</button>
            ); })}
          </div>
          {!days.length && <p className="mt-2 text-xs text-danger-text">Escolha ao menos um dia, ou desligue o aviso.</p>}
        </fieldset>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ personalizadas
const scheduleText = (s: CustomSchedule) =>
  s.kind === 'unica' ? `Uma vez, ${new Date(s.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`
  : s.kind === 'diaria' ? `Todo dia às ${s.time}`
  : s.kind === 'semanal' ? `${s.days.map((d) => WEEK[d]).join(', ')} às ${s.time}`
  : `Todo dia ${s.day} às ${s.time}`;

function Customs({ q }: { q: ReturnType<typeof useQuery<{ items: Custom[]; people: { id: string; name: string }[]; sectors: string[] }>> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<Custom | 'new' | null>(null);
  const [del, setDel] = useState<Custom | null>(null);
  const done = (msg: string) => { void qc.invalidateQueries({ queryKey: ['central-notif'] }); toast({ tone: 'success', message: msg }); };
  const toggle = useMutation({ mutationFn: (c: { id: string; active: boolean }) => api(`/admin/notificacoes/personalizadas/${c.id}/ativa`, { method: 'POST', body: { active: c.active } }), onSuccess: (_r, c) => done(c.active ? 'Programada' : 'Desprogramada'), onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const send = useMutation({ mutationFn: (id: string) => api<{ recipients: number; interna: number; email: number; whatsapp: number; falhas: number }>(`/admin/notificacoes/personalizadas/${id}/enviar`, { method: 'POST', body: {} }), onSuccess: (r) => done(`Enviada para ${r.recipients} pessoa(s): ${r.interna} no sino, ${r.email} e-mail(s), ${r.whatsapp} WhatsApp${r.falhas ? `, ${r.falhas} falha(s)` : ''}`), onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const remove = useMutation({ mutationFn: (id: string) => api(`/admin/notificacoes/personalizadas/${id}`, { method: 'DELETE' }), onSuccess: () => { setDel(null); done('Notificação excluída'); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  if (q.isLoading) return <LoadingRows rows={4} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  const audience = (c: Custom) => c.everyone ? 'Todos os usuários ativos' : [
    c.userIds.length ? `${c.userIds.length} pessoa(s)` : '', c.sectors.length ? `setores: ${c.sectors.join(', ')}` : '',
  ].filter(Boolean).join(' · ');
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted">Avisos que você escreve: lembretes, comunicados e rotinas da empresa. Escolha quem recebe, por quais canais e quando. O agendador confere a cada 5 minutos.</p>
        <Button variant="primary" onClick={() => setForm('new')}>Nova notificação</Button>
      </div>
      {!d.items.length ? <EmptyState title="Nenhuma notificação personalizada" description="Crie um aviso com público, canais e programação." action={<Button variant="primary" onClick={() => setForm('new')}>Nova notificação</Button>} /> : (
        <div className="grid gap-3 lg:grid-cols-2">
          {d.items.map((c) => (
            <article key={c.id} className="card flex min-w-0 flex-col gap-3 p-4" aria-label={c.name}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0"><h3 className="truncate font-bold text-ink">{c.name}</h3><p className="truncate text-sm text-text">{c.title}</p></div>
                <div className="flex items-center gap-2"><span className={clsx('text-xs font-semibold', c.active ? 'text-success-text' : 'text-muted')}>{c.active ? 'Programada' : 'Desprogramada'}</span><Switch on={c.active} label={c.active ? `Desprogramar ${c.name}` : `Programar ${c.name}`} disabled={toggle.isPending} onChange={(v) => toggle.mutate({ id: c.id, active: v })} /></div>
              </div>
              <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
                <dt className="text-muted">Quando</dt><dd className="text-ink">{scheduleText(c.schedule)}</dd>
                <dt className="text-muted">Próxima</dt><dd className="text-ink">{c.nextRunAt ? dt(c.nextRunAt) : '—'}</dd>
                <dt className="text-muted">Para</dt><dd className="text-ink">{audience(c)}</dd>
                <dt className="text-muted">Canais</dt><dd className="flex flex-wrap gap-1">{c.channels.map((ch) => <ChannelTag key={ch} c={ch} />)}</dd>
                <dt className="text-muted">Envios</dt><dd className="text-ink">{c.runs}{c.lastRunAt ? ` · último em ${dt(c.lastRunAt)}` : ''}</dd>
              </dl>
              {c.recent.length > 0 && <ul className="space-y-0.5 border-t border-line pt-2 text-xs text-muted">{c.recent.slice(0, 3).map((r) => <li key={r.ranAt}>{dt(r.ranAt)} · {r.manual ? 'manual' : 'programado'} · {r.recipients} pessoa(s){r.result.falhas ? ` · ${r.result.falhas} falha(s)` : ''}</li>)}</ul>}
              <div className="mt-auto flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" loading={send.isPending && send.variables === c.id} onClick={() => send.mutate(c.id)}>Enviar agora</Button>
                <Button size="sm" variant="ghost" onClick={() => setForm(c)}>Editar</Button>
                <Button size="sm" variant="ghost" className="text-danger-text" onClick={() => setDel(c)}>Excluir</Button>
              </div>
            </article>
          ))}
        </div>
      )}
      {form && <CustomForm initial={form === 'new' ? null : form} people={d.people} sectors={d.sectors} onClose={() => setForm(null)} onSaved={(m) => { setForm(null); done(m); }} />}
      <ConfirmDialog open={!!del} title="Excluir notificação" tone="danger" confirmLabel="Excluir" loading={remove.isPending} onCancel={() => setDel(null)} onConfirm={() => del && remove.mutate(del.id)}>
        <p className="text-sm text-text">“{del?.name}” deixa de ser enviada. Os avisos que já saíram continuam no histórico.</p>
      </ConfirmDialog>
    </div>
  );
}

function CustomForm({ initial, people, sectors, onClose, onSaved }: { initial: Custom | null; people: { id: string; name: string }[]; sectors: string[]; onClose: () => void; onSaved: (msg: string) => void }) {
  const toast = useToast();
  const s0 = initial?.schedule;
  const [f, setF] = useState({
    name: initial?.name ?? '', title: initial?.title ?? '', body: initial?.body ?? '', link: initial?.link ?? '/',
    channels: initial?.channels ?? (['interna'] as CentralChannel[]), audience: initial ? (initial.everyone ? 'todos' : initial.sectors.length && !initial.userIds.length ? 'setores' : 'pessoas') : 'pessoas',
    userIds: initial?.userIds ?? [], sectors: initial?.sectors ?? [], active: initial?.active ?? true,
    kind: (s0?.kind ?? 'semanal') as CustomSchedule['kind'], at: s0?.kind === 'unica' ? s0.at.slice(0, 16) : '', time: s0 && s0.kind !== 'unica' ? s0.time : '08:00',
    days: s0?.kind === 'semanal' ? s0.days : [1], day: s0?.kind === 'mensal' ? s0.day : 1,
  });
  const [who, setWho] = useState('');
  const schedule = (): CustomSchedule => f.kind === 'unica' ? { kind: 'unica', at: f.at } : f.kind === 'diaria' ? { kind: 'diaria', time: f.time } : f.kind === 'semanal' ? { kind: 'semanal', time: f.time, days: f.days } : { kind: 'mensal', time: f.time, day: f.day };
  const save = useMutation({
    mutationFn: () => api(initial ? `/admin/notificacoes/personalizadas/${initial.id}` : '/admin/notificacoes/personalizadas', { method: initial ? 'PUT' : 'POST', body: {
      name: f.name, title: f.title, body: f.body || null, link: f.link || '/', channels: f.channels, active: f.active,
      everyone: f.audience === 'todos', userIds: f.audience === 'pessoas' ? f.userIds : [], sectors: f.audience === 'setores' ? f.sectors : [], schedule: schedule(),
    } }),
    onSuccess: () => onSaved(initial ? 'Notificação salva' : 'Notificação criada'),
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const toggleIn = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const missingAudience = f.audience === 'pessoas' ? !f.userIds.length : f.audience === 'setores' ? !f.sectors.length : false;
  const invalid = f.name.trim().length < 2 || f.title.trim().length < 2 || !f.channels.length || missingAudience || (f.kind === 'unica' && !f.at) || (f.kind === 'semanal' && !f.days.length);
  const filteredPeople = people.filter((p) => !who || p.name.toLowerCase().includes(who.toLowerCase()));
  return (
    <Modal open size="lg" onClose={onClose} title={initial ? `Editar: ${initial.name}` : 'Nova notificação'} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancelar</Button>
      <Button variant="primary" loading={save.isPending} disabled={invalid} onClick={() => save.mutate()}>{initial ? 'Salvar' : 'Criar'}</Button>
    </>}>
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Nome (só na Central)" htmlFor="ncf-name" required><Input id="ncf-name" value={f.name} maxLength={120} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Lembrete do fechamento" /></FormField>
          <FormField label="Link ao abrir" htmlFor="ncf-link" hint="Caminho do sistema, ex.: /orcamento"><Input id="ncf-link" value={f.link} maxLength={500} onChange={(e) => setF({ ...f, link: e.target.value })} /></FormField>
        </div>
        <FormField label="Título do aviso" htmlFor="ncf-title" required><Input id="ncf-title" value={f.title} maxLength={200} onChange={(e) => setF({ ...f, title: e.target.value })} /></FormField>
        <FormField label="Mensagem" htmlFor="ncf-body"><Textarea id="ncf-body" rows={3} value={f.body} maxLength={2000} onChange={(e) => setF({ ...f, body: e.target.value })} /></FormField>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-ink">Canais</legend>
          <div className="flex flex-wrap gap-4">{(['interna', 'email', 'whatsapp'] as CentralChannel[]).map((c) => (
            <label key={c} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.channels.includes(c)} onChange={() => setF({ ...f, channels: toggleIn(f.channels, c) })} />{c === 'interna' ? 'Sino (no sistema)' : NOTIFICATION_CHANNEL_LABELS[c]}</label>
          ))}</div>
          {(f.channels.includes('email') || f.channels.includes('whatsapp')) && <p className="mt-1 text-xs text-muted">E-mail e WhatsApp saem pelo SMTP e pela Z-API configurados em Integrações; quem não tem contato cadastrado aparece como “sem contato” no histórico.</p>}
        </fieldset>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-ink">Quem recebe</legend>
          <div className="mb-2 flex flex-wrap gap-4">{[['pessoas', 'Pessoas'], ['setores', 'Setores'], ['todos', 'Todos os usuários ativos']].map(([k, l]) => (
            <label key={k} className="flex items-center gap-2 text-sm"><input type="radio" name="ncf-aud" checked={f.audience === k} onChange={() => setF({ ...f, audience: k! })} />{l}</label>
          ))}</div>
          {f.audience === 'pessoas' && (
            <div className="space-y-2">
              <Input aria-label="Buscar pessoa" placeholder="Buscar pessoa" value={who} onChange={(e) => setWho(e.target.value)} />
              <ul className="scroll-thin grid max-h-48 gap-1 overflow-y-auto border border-line p-2 sm:grid-cols-2" aria-label="Pessoas">
                {filteredPeople.map((p) => <li key={p.id}><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.userIds.includes(p.id)} onChange={() => setF({ ...f, userIds: toggleIn(f.userIds, p.id) })} />{p.name}</label></li>)}
              </ul>
              <p className="text-xs text-muted">{f.userIds.length} selecionada(s)</p>
            </div>
          )}
          {f.audience === 'setores' && (!sectors.length ? <p className="text-sm text-muted">Nenhum setor nos cadastros de usuários.</p> : (
            <div className="flex flex-wrap gap-x-4 gap-y-2">{sectors.map((s) => <label key={s} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.sectors.includes(s)} onChange={() => setF({ ...f, sectors: toggleIn(f.sectors, s) })} />{s.replace(/_/g, ' ')}</label>)}</div>
          ))}
        </fieldset>
        <fieldset className="space-y-3">
          <legend className="mb-1 text-sm font-semibold text-ink">Programação</legend>
          <div className="flex flex-wrap items-end gap-3">
            <FormField label="Repetir" htmlFor="ncf-kind"><Select id="ncf-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as CustomSchedule['kind'] })}>
              <option value="unica">Uma vez</option><option value="diaria">Todo dia</option><option value="semanal">Toda semana</option><option value="mensal">Todo mês</option>
            </Select></FormField>
            {f.kind === 'unica' ? <FormField label="Data e hora" htmlFor="ncf-at"><Input id="ncf-at" type="datetime-local" value={f.at} onChange={(e) => setF({ ...f, at: e.target.value })} /></FormField>
              : <FormField label="Hora" htmlFor="ncf-time"><Input id="ncf-time" type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></FormField>}
            {f.kind === 'mensal' && <FormField label="Dia do mês" htmlFor="ncf-day" hint="31 = último dia nos meses curtos"><Input id="ncf-day" type="number" min={1} max={31} value={f.day} onChange={(e) => setF({ ...f, day: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} /></FormField>}
          </div>
          {f.kind === 'semanal' && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Dias da semana">
              {WEEK.map((w, d) => { const on = f.days.includes(d); return <button key={w} type="button" aria-pressed={on} onClick={() => setF({ ...f, days: toggleIn(f.days, d).sort() })} className={clsx('min-w-[52px] border px-3 py-1.5 text-sm font-semibold', on ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink hover:bg-surface-2')}>{w}</button>; })}
            </div>
          )}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Programada (desmarque para salvar sem enviar)</label>
        </fieldset>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ estatísticas
function StatsView() {
  const [days, setDays] = useState(30);
  const q = useQuery({ queryKey: ['central-notif', 'stats', days], queryFn: () => api<StatsResp>(`/admin/notificacoes/estatisticas?days=${days}`) });
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><FormField label="Período" htmlFor="ncs-days"><Select id="ncs-days" value={String(days)} onChange={(e) => setDays(Number(e.target.value))}><option value="7">7 dias</option><option value="30">30 dias</option><option value="90">90 dias</option></Select></FormField></div>
      {q.isLoading ? <LoadingRows rows={6} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (() => {
        const d = q.data!;
        const total = d.totals.interna + d.totals.email + d.totals.whatsapp;
        return (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <Kpi label="Total" value={nf.format(total)} hint={`em ${d.days} dias`} />
              <Kpi label="Sino" value={nf.format(d.totals.interna)} hint={d.readRate === null ? undefined : `${d.readRate}% lidas`} />
              <Kpi label="E-mail" value={nf.format(d.totals.email)} />
              <Kpi label="WhatsApp" value={nf.format(d.totals.whatsapp)} />
              <Kpi label="Falhas" value={nf.format(d.totals.falhas)} tone={d.totals.falhas ? 'text-danger-text' : undefined} />
              <Kpi label="Barradas" value={nf.format(d.totals.barradas)} hint="pela Central" tone={d.totals.barradas ? 'text-warning-text' : undefined} />
            </div>
            <section className="card p-4" aria-label="Avisos por dia">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-ink">Avisos por dia e canal</h2>
                <ul className="flex flex-wrap gap-4 text-xs text-text" aria-label="Legenda">{SERIES.map((s) => <li key={s.key} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5" style={{ background: s.color }} />{s.label}</li>)}</ul>
              </div>
              {total + d.totals.falhas + d.totals.barradas === 0 ? <p className="py-8 text-center text-sm text-muted">Nenhum aviso no período.</p> : <DayBars series={d.series} />}
            </section>
            <div className="grid gap-4 lg:grid-cols-2">
              <section className="card overflow-hidden" aria-label="Os que mais saíram">
                <h2 className="border-b border-line px-4 py-2 text-sm font-bold text-ink">Os que mais saíram</h2>
                {!d.top.length ? <p className="p-4 text-sm text-muted">Nada no período.</p> : (
                  <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm">
                    <thead><tr className="text-left text-xs uppercase tracking-wide text-muted"><th className="px-4 py-2 font-semibold">Aviso</th><th className="px-2 py-2 font-semibold">Canal</th><th className="px-2 py-2 text-right font-semibold">Saíram</th><th className="px-2 py-2 text-right font-semibold">Falhas</th><th className="px-4 py-2 text-right font-semibold">Barradas</th></tr></thead>
                    <tbody>{d.top.map((t) => <tr key={t.key} className="border-t border-line"><td className="px-4 py-2"><div className="font-semibold text-ink">{t.label}</div><div className="text-xs text-muted">{t.area}</div></td><td className="px-2 py-2"><ChannelTag c={t.channel} /></td><td className="px-2 py-2 text-right tabular-nums">{nf.format(t.sent)}</td><td className="px-2 py-2 text-right tabular-nums">{nf.format(t.failed)}</td><td className="px-4 py-2 text-right tabular-nums">{nf.format(t.suppressed)}</td></tr>)}</tbody>
                  </table></div>
                )}
              </section>
              <section className="card p-4" aria-label="Por área">
                <h2 className="mb-3 text-sm font-bold text-ink">Por área</h2>
                {!d.areas.length ? <p className="text-sm text-muted">Nada no período.</p> : (
                  <ul className="space-y-2">{d.areas.map((a) => { const max = d.areas[0]!.sent || 1; return (
                    <li key={a.area} className="grid grid-cols-[minmax(0,10rem),1fr,auto] items-center gap-3 text-sm">
                      <span className="truncate text-text" title={a.area}>{a.area}</span>
                      <span className="h-2.5 bg-surface-2"><span className="block h-full bg-primary" style={{ width: `${Math.max(2, (a.sent / max) * 100)}%` }} /></span>
                      <span className="tabular-nums text-ink">{nf.format(a.sent)}</span>
                    </li>
                  ); })}</ul>
                )}
                <div className="mt-4 grid grid-cols-2 gap-2 border-t border-line pt-3 text-sm sm:grid-cols-4">
                  <span><b className="text-success-text">{d.states.ligadas}</b> ligados</span><span><b className="text-danger-text">{d.states.desligadas}</b> desligados</span>
                  <span><b className="text-warning-text">{d.states.pausadas}</b> pausados</span><span><b className="text-sky-text">{d.states.programadas}</b> programados</span>
                </div>
              </section>
            </div>
          </>
        );
      })()}
    </div>
  );
}

function DayBars({ series }: { series: StatsResp['series'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 720, H = 200, P = { l: 36, r: 8, t: 8, b: 22 };
  const max = Math.max(1, ...series.map((r) => r.interna + r.email + r.whatsapp));
  const step = (W - P.l - P.r) / Math.max(1, series.length);
  const bw = Math.max(2, Math.min(18, step - 2));
  const y = (v: number) => P.t + (H - P.t - P.b) * (1 - v / max);
  const ticks = [0, Math.round(max / 2), max];
  const h = hover === null ? null : series[hover];
  return (
    <div className="relative">
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[480px]" role="img" aria-label={`Avisos por dia: ${series.reduce((a, r) => a + r.interna + r.email + r.whatsapp, 0)} no período`} onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => <g key={t}><line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} className="stroke-line" strokeWidth={1} /><text x={P.l - 6} y={y(t) + 3} textAnchor="end" className="fill-muted text-[10px]">{t}</text></g>)}
          {series.map((r, i) => {
            const x = P.l + i * step + (step - bw) / 2;
            let acc = 0;
            return (
              <g key={r.day} onMouseEnter={() => setHover(i)}>
                <rect x={P.l + i * step} y={P.t} width={step} height={H - P.t - P.b} fill="transparent" />
                {SERIES.map((s) => { const v = r[s.key]; if (!v) return null; const y1 = y(acc + v), y0 = y(acc); acc += v; return <rect key={s.key} x={x} y={y1} width={bw} height={Math.max(0, y0 - y1)} fill={s.color} stroke="rgb(var(--surface))" strokeWidth={1} />; })}
                {(series.length - 1 - i) % Math.ceil(series.length / 8) === 0 && <text x={x + bw / 2} y={H - 6} textAnchor="middle" className="fill-muted text-[10px]">{r.day.slice(8, 10)}/{r.day.slice(5, 7)}</text>}
              </g>
            );
          })}
        </svg>
      </div>
      {h && (
        <div className="pointer-events-none absolute right-2 top-0 border border-line bg-surface px-3 py-2 text-xs shadow-overlay" role="status">
          <div className="font-semibold text-ink">{h.day.slice(8, 10)}/{h.day.slice(5, 7)}/{h.day.slice(0, 4)}</div>
          {SERIES.map((s) => <div key={s.key} className="flex justify-between gap-4 text-text"><span>{s.label}</span><span className="tabular-nums">{h[s.key]}</span></div>)}
          <div className="flex justify-between gap-4 text-muted"><span>Falhas</span><span className="tabular-nums">{h.falhas}</span></div>
          <div className="flex justify-between gap-4 text-muted"><span>Barradas</span><span className="tabular-nums">{h.barradas}</span></div>
        </div>
      )}
      <details className="mt-2 text-xs text-muted"><summary className="cursor-pointer">Ver em tabela</summary>
        <div className="overflow-x-auto"><table className="mt-2 w-full min-w-[420px] text-xs"><thead><tr className="text-left"><th className="py-1">Dia</th>{SERIES.map((s) => <th key={s.key} className="py-1 text-right">{s.label}</th>)}<th className="py-1 text-right">Falhas</th><th className="py-1 text-right">Barradas</th></tr></thead>
          <tbody>{series.map((r) => <tr key={r.day} className="border-t border-line text-text"><td className="py-1">{r.day.split('-').reverse().join('/')}</td>{SERIES.map((s) => <td key={s.key} className="py-1 text-right tabular-nums">{r[s.key]}</td>)}<td className="py-1 text-right tabular-nums">{r.falhas}</td><td className="py-1 text-right tabular-nums">{r.barradas}</td></tr>)}</tbody></table></div>
      </details>
    </div>
  );
}

// ------------------------------------------------------------------ histórico
const STATUS_TONE: Record<string, string> = { enviado: 'text-success-text', entregue: 'text-success-text', lida: 'text-success-text', falhou: 'text-danger-text', ignorado: 'text-warning-text', nao_configurado: 'text-warning-text', sem_contato: 'text-warning-text', desativado: 'text-muted', 'não lida': 'text-text' };
function History({ keyFilter, onClear }: { keyFilter: string | null; onClear: () => void }) {
  const [channel, setChannel] = useState<'' | CentralChannel>('');
  const params = new URLSearchParams({ limit: '200' });
  if (channel) params.set('channel', channel);
  if (keyFilter) params.set('key', keyFilter);
  const q = useQuery({ queryKey: ['central-notif', 'hist', channel, keyFilter], queryFn: () => api<{ items: Hist[] }>(`/admin/notificacoes/historico?${params.toString()}`) });
  return (
    <div className="space-y-3">
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <FormField label="Canal" htmlFor="nch-ch"><Select id="nch-ch" value={channel} onChange={(e) => setChannel(e.target.value as '' | CentralChannel)}><option value="">Todos</option><option value="interna">Sino</option><option value="email">E-mail</option><option value="whatsapp">WhatsApp</option></Select></FormField>
        {keyFilter && <div className="flex items-center gap-2 text-sm"><span className="text-muted">Aviso:</span><span className="font-mono text-ink">{keyFilter}</span><Button size="sm" variant="ghost" onClick={onClear}>Ver todos</Button></div>}
      </div>
      {q.isLoading ? <LoadingRows rows={8} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data!.items.length ? <EmptyState title="Nada registrado" description="Os avisos aparecem aqui assim que saem." /> : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide text-muted"><th className="px-4 py-2 font-semibold">Quando</th><th className="px-2 py-2 font-semibold">Canal</th><th className="px-2 py-2 font-semibold">Aviso</th><th className="px-2 py-2 font-semibold">Para</th><th className="px-4 py-2 font-semibold">Resultado</th></tr></thead>
            <tbody>{q.data!.items.map((h, i) => (
              <tr key={`${h.at}-${i}`} className="border-t border-line align-top">
                <td className="whitespace-nowrap px-4 py-2 tabular-nums text-text">{dt(h.at)}</td>
                <td className="px-2 py-2"><ChannelTag c={h.channel} /></td>
                <td className="px-2 py-2"><div className="text-ink">{h.title}</div><div className="text-xs text-muted">{h.label}</div></td>
                <td className="px-2 py-2 text-text">{h.to}</td>
                <td className="px-4 py-2"><span className={clsx('text-xs font-semibold', STATUS_TONE[h.status] ?? 'text-text')}>{h.status.replace(/_/g, ' ')}</span>{h.detail && <div className="max-w-xs text-xs text-muted">{h.detail}</div>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <Notice>Sino: o que aparece para cada pessoa. E-mail: todo envio do sistema. WhatsApp: avisos registrados por pessoa e escalonamentos de contratos.</Notice>
    </div>
  );
}
