/** Sucesso do Cliente: Minha Carteira, Contas que precisam de atenção, Cobertura, Gestão (capacidade e scorecards) e Jornadas. */
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, HeartHandshake } from 'lucide-react';
import { CS_LEVELS, CS_LEVEL_LABELS, TIER_LABELS, type CsLevel, type Tier } from '@isp/domain';
import { api, qs } from '../../lib/api';
import { fmtBRL, fmtBRLCompact, fmtDate, fmtPct } from '../../lib/format';
import { useLookups, useUrlState } from '../../lib/hooks';
import { useAuth } from '../../auth/AuthProvider';
import { Button, EmptyState, ErrorState, FormField, Input, LoadingRows, Notice, Select, Tabs } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from '../../features/contracts/shared';
import { PageHeader } from '../../components/layout/PageHeader';
import { SurveysTab } from './Surveys';
import { FollowUpDialog, PlanDialog, VisitDialog } from '../../features/cs/Account360';
import { HealthBadge, LevelChip, TierChip, covText, useCsms, type Coverage } from '../../features/cs/shared';
import { FitText } from '../../components/ui/FitText';
import { Columns, Donut, HBars, StackedColumns } from '../../features/cs/charts';

type Acc = {
  contactId: string; name: string; csmId: string | null; csmName: string | null; tier: Tier | null; acvCents: number; ipc: number | null; ipcPending: number; classKey: string | null;
  health: number | null; healthLabel: string; criticality: CsLevel; effective: { level: CsLevel; source: 'calculada' | 'manual' }; lastContactAt: string | null; nextContactAt: string | null;
  daysToEnd: number | null; overdueDays: number; satisfaction: number | null; reason: string; alerts: { key: string; level: string; text: string }[]; coverage: Coverage; expansion: { openCount: number; openValueCents: number };
  tickets?: { open: number; overdue: number; linked: boolean };
};
type Portfolio = {
  period: { from: string; to: string }; accounts: Acc[]; coverage: Coverage;
  totals: { accounts: number; acvCents: number; byTier: Record<string, number>; byLevel: Record<string, number>; byClass: Record<string, number>; byIpc: Record<string, number>; withoutContact: number; alerts: number; atRisk: number; renewals90: number; openExpansion: number; glpi?: { linkedAccounts: number; open: number; overdue: number } };
  criticalLate: { count: number; ofCritical: number; share: number | null; accounts: { contactId: string; name: string; csmName: string | null; overdueDays: number; lastContactAt: string | null; nextContactAt: string | null; reason: string }[] };
  priorities: { id: string; title: string; dueAt: string | null; contactId: string | null; kind: string | null; plannedAt: string | null; account: string; level: CsLevel; why: string; late: boolean }[];
  canManage: boolean;
};
const monthStart = () => `${new Date().toISOString().slice(0, 7)}-01`;
const Kpi = ({ label, value, hint, tone, title }: { label: string; value: string | number; hint?: string; tone?: 'danger'; title?: string }) => <li className="card p-4"><p className="text-sm text-muted">{label}</p><span title={title} className="block"><FitText className={clsx('num mt-1 text-xl font-bold', tone === 'danger' ? 'text-danger' : 'text-ink')}>{value}</FitText></span>{hint && <p className="text-xs text-muted">{hint}</p>}</li>;
const Dist = ({ title, data, label }: { title: string; data: Record<string, number>; label?: (k: string) => string }) => (
  <div className="card p-4"><p className="mb-2 text-sm font-semibold text-ink">{title}</p><ul className="space-y-1 text-sm">{Object.entries(data).sort().map(([k, v]) => <li key={k} className="flex justify-between gap-3"><span>{label ? label(k) : k === 'sem' ? 'Não definido' : k}</span><span className="num font-semibold">{v}</span></li>)}</ul></div>
);

const LEVEL_RANK: Record<string, number> = { critica: 4, alta: 3, media: 2, baixa: 1 };
const daysSince = (iso: string | null) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 86_400_000) : null);
type Work = {
  period: { from: string; to: string }; scope: 'csm' | 'time'; accounts: number;
  followUps: { done: number; previous: number; planned: number }; accountsServed: number;
  alertsResolved: { count: number; avgDays: number | null }; surveys: { answered: number; accounts: number }; opportunities: { count: number; valueCents: number };
  weeks: { from: string; to: string; visita: number; reuniao: number; ligacao: number; mensagem: number; outro: number; planned: number }[];
  recent: { at: string; kind: string; text: string; account: string | null; contactId: string | null }[]; source: string;
};
type Todo = { key: string; contactId: string; account: string; kind: 'acompanhamento' | 'alerta' | 'chamado' | 'sem_contato'; detail: string; level: string; acv: number; activity?: Portfolio['priorities'][number] };
const TODO_LABEL: Record<Todo['kind'], string> = { acompanhamento: 'Acompanhamento', alerta: 'Alerta', chamado: 'Chamado atrasado', sem_contato: 'Sem contato' };
const TODO_TONE: Record<Todo['kind'], string> = { acompanhamento: 'bg-primary-soft text-primary-text', alerta: 'bg-warning-soft text-warning-text', chamado: 'bg-danger-soft text-danger-text', sem_contato: 'bg-danger-soft text-danger-text' };
const KIND_LABEL: Record<string, string> = { visita: 'Visita', reuniao: 'Reunião', ligacao: 'Ligação', mensagem: 'Mensagem', outro: 'Tarefa', alerta: 'Alerta resolvido', pesquisa: 'Pesquisa', oportunidade: 'Oportunidade' };

function Signal({ label, value, sub, tone, action }: { label: string; value: string; sub: string; tone: 'danger' | 'warning' | 'ok' | 'neutral'; action?: { label: string; onClick: () => void } }) {
  return (
    <div className={clsx('flex flex-col gap-1 border-t-[3px] bg-white/10 px-4 py-3', tone === 'danger' ? 'border-[#F97066]' : tone === 'warning' ? 'border-[#FDB022]' : tone === 'ok' ? 'border-[#47CD89]' : 'border-white/30')}>
      <span className="text-sm text-white/75">{label}</span>
      <span className="num font-display text-2xl font-bold text-white">{value}</span>
      {action ? <button type="button" className="self-start text-sm font-semibold text-lime hover:underline" onClick={action.onClick}>{action.label} →</button> : <span className="text-sm text-white/75">{sub}</span>}
    </div>
  );
}

function Carteira({ p, onAct, setTab, params }: { p: Portfolio; onAct: (a: { kind: 'followup' | 'visit' | 'plan'; contactId: string; activity?: Portfolio['priorities'][number] }) => void; setTab: (t: Tab) => void; params: { csmId?: string; from?: string; to?: string } }) {
  const t = p.totals, accts = p.accounts;
  const [filter, setFilter] = useState<'tudo' | Todo['kind']>('tudo');
  const [tableFilter, setTableFilter] = useState<'todas' | 'sem_ipc' | 'sem_tier' | 'sem_contato' | 'chamados'>('todas');
  const [qText, setQText] = useState('');
  const [all, setAll] = useState(false);
  const work = useQuery({ queryKey: ['cs-work', params], placeholderData: keepPreviousData, queryFn: () => api<Work>(`/cs/work${qs(params)}`) });
  const toTable = (f: typeof tableFilter) => { setTableFilter(f); setAll(true); document.getElementById('cs-contas')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

  // dados da carteira: sem Tier, score e cadência o painel não sabe o que é urgente
  const ipcDone = accts.filter((a) => a.ipc !== null).length, tierDone = accts.filter((a) => a.tier).length, cadence = p.coverage.planned > 0;
  const dataGaps = accts.length > 0 && (ipcDone < accts.length || tierDone < accts.length || !cadence);

  // o que fazer agora: acompanhamentos vencidos, alertas, chamados atrasados e contas sem contato (uma linha por conta)
  const todos: Todo[] = [];
  const used = new Set<string>();
  const byId = new Map(accts.map((a) => [a.contactId, a]));
  for (const x of p.priorities) if (x.contactId && !used.has(x.contactId)) { used.add(x.contactId); todos.push({ key: `f-${x.id}`, contactId: x.contactId, account: x.account, kind: 'acompanhamento', detail: x.late ? `Atrasado desde ${fmtDate(x.plannedAt)} · ${x.title}` : x.title, level: x.level, acv: byId.get(x.contactId)?.acvCents ?? 0, activity: x }); }
  for (const a of accts) if (a.alerts.length && !used.has(a.contactId)) { used.add(a.contactId); todos.push({ key: `a-${a.contactId}`, contactId: a.contactId, account: a.name, kind: 'alerta', detail: a.alerts.length > 1 ? `${a.alerts[0]!.text} · +${a.alerts.length - 1}` : a.alerts[0]!.text, level: a.effective.level, acv: a.acvCents }); }
  for (const a of accts) if (a.tickets?.overdue && !used.has(a.contactId)) { used.add(a.contactId); todos.push({ key: `c-${a.contactId}`, contactId: a.contactId, account: a.name, kind: 'chamado', detail: `${a.tickets.overdue} chamado(s) do GLPI com prazo vencido · ${a.tickets.open} aberto(s)`, level: a.effective.level, acv: a.acvCents }); }
  for (const a of accts) if (!a.lastContactAt && !used.has(a.contactId)) { used.add(a.contactId); todos.push({ key: `s-${a.contactId}`, contactId: a.contactId, account: a.name, kind: 'sem_contato', detail: `Nenhum contato registrado${a.classKey ? ` · ${a.classKey}` : ''}`, level: a.effective.level, acv: a.acvCents }); }
  const order: Record<Todo['kind'], number> = { acompanhamento: 4, alerta: 3, chamado: 2, sem_contato: 1 };
  todos.sort((x, y) => order[y.kind] - order[x.kind] || (LEVEL_RANK[y.level] ?? 0) - (LEVEL_RANK[x.level] ?? 0) || y.acv - x.acv);
  const count = (k: Todo['kind']) => todos.filter((x) => x.kind === k).length;
  const shown = todos.filter((x) => filter === 'tudo' || x.kind === filter);

  // situação da carteira
  const classOrder = ['Expansão', 'Potencial', 'Reputação', 'Aposta Estratégica'];
  const classBars = [...classOrder.filter((k) => t.byClass[k]).map((k) => ({ label: k, value: t.byClass[k]! })), ...Object.keys(t.byClass).filter((k) => k !== 'sem' && !classOrder.includes(k)).map((k) => ({ label: k, value: t.byClass[k]! })), ...(t.byClass.sem ? [{ label: 'Não classificada', value: t.byClass.sem, tone: 'muted' as const }] : [])];
  const lastBuckets = [
    { label: 'até 30', value: accts.filter((a) => { const d = daysSince(a.lastContactAt); return d !== null && d <= 30; }).length, tone: 'success' as const },
    { label: '31–60', value: accts.filter((a) => { const d = daysSince(a.lastContactAt); return d !== null && d > 30 && d <= 60; }).length, tone: 'warning' as const },
    { label: '60+', value: accts.filter((a) => { const d = daysSince(a.lastContactAt); return d !== null && d > 60; }).length, tone: 'danger' as const },
    { label: 'nunca', value: accts.filter((a) => !a.lastContactAt).length, tone: 'danger' as const },
  ];
  const renew = [[0, 90, '0–3 m'], [91, 180, '3–6 m'], [181, 270, '6–9 m'], [271, 365, '9–12 m']].map(([a, b, l]) => {
    const xs = accts.filter((x) => x.daysToEnd !== null && x.daysToEnd >= (a as number) && x.daysToEnd <= (b as number));
    const cents = xs.reduce((s2, x) => s2 + x.acvCents, 0);
    return { label: l as string, value: cents, text: cents ? fmtBRLCompact(cents) : '0' };
  });
  const renewCount = accts.filter((x) => x.daysToEnd !== null && x.daysToEnd >= 0 && x.daysToEnd <= 365).length;

  // tabela
  const q2 = qText.trim().toLowerCase();
  const rows = accts.filter((a) => (!q2 || a.name.toLowerCase().includes(q2)) && (tableFilter === 'todas' || (tableFilter === 'sem_ipc' && a.ipc === null) || (tableFilter === 'sem_tier' && !a.tier) || (tableFilter === 'sem_contato' && !a.lastContactAt) || (tableFilter === 'chamados' && (a.tickets?.open ?? 0) > 0)))
    .sort((x, y) => y.acvCents - x.acvCents);
  const w = work.data;

  return (
    <div className="space-y-5">
      {/* resumo da carteira */}
      <section aria-label="Resumo da carteira" className="grid gap-6 bg-navy px-6 py-5 text-white lg:grid-cols-[minmax(240px,1fr)_3fr]">
        <div className="flex min-w-0 flex-col justify-center gap-1">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-lime">Carteira · {fmtDate(p.period.from)} a {fmtDate(p.period.to)}</p>
          <p className="num font-display text-3xl font-bold">{t.accounts} conta{t.accounts === 1 ? '' : 's'}</p>
          <p className="text-sm text-white/80">{fmtBRL(t.acvCents)} de ACV administrado{t.openExpansion ? ` · expansão em aberto de ${fmtBRL(t.openExpansion)}/mês` : ''}</p>
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          <Signal label="Sem contato registrado" value={`${t.withoutContact}`} sub={`de ${t.accounts}`} tone={t.withoutContact ? 'danger' : 'ok'} action={t.withoutContact ? { label: 'Ver contas', onClick: () => toTable('sem_contato') } : undefined} />
          <Signal label="Alertas abertos" value={`${t.alerts}`} sub="nenhum" tone={t.alerts ? 'warning' : 'ok'} action={t.alerts ? { label: 'Ver alertas', onClick: () => setFilter('alerta') } : undefined} />
          <Signal label="Chamados abertos (GLPI)" value={t.glpi?.linkedAccounts ? `${t.glpi.open}` : '—'} sub={t.glpi?.linkedAccounts ? `${t.glpi.overdue} com prazo vencido` : 'nenhuma conta com entidade vinculada'} tone={!t.glpi?.linkedAccounts ? 'neutral' : t.glpi.overdue ? 'danger' : t.glpi.open ? 'warning' : 'ok'} action={t.glpi?.linkedAccounts && t.glpi.open ? { label: 'Ver contas', onClick: () => toTable('chamados') } : undefined} />
          <Signal label="Em risco (saúde < 50)" value={`${t.atRisk}`} sub={t.atRisk ? 'contas em risco' : 'nenhuma conta'} tone={t.atRisk ? 'danger' : 'ok'} />
          <Signal label="Renovações em 90 dias" value={`${t.renewals90}`} sub={t.renewals90 ? 'contratos vencendo' : 'nada vencendo'} tone={t.renewals90 ? 'warning' : 'ok'} />
        </div>
      </section>

      {dataGaps && (
        <section aria-label="Dados da carteira" className="grid items-center gap-5 border border-warning bg-warning-soft px-5 py-4 lg:grid-cols-[1fr_2fr]">
          <div className="min-w-0">
            <p className="font-bold text-warning-text">A carteira ainda não dá para priorizar por completo</p>
            <p className="mt-1 text-sm text-warning-text">Sem Tier, score IPC e cadência, o painel não sabe o que é urgente. Complete os três para a cobertura e as prioridades funcionarem.</p>
          </div>
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-3">
            {[
              { label: 'Score IPC completo', done: ipcDone, act: <button type="button" className="text-sm font-semibold text-primary hover:underline" onClick={() => toTable('sem_ipc')}>Ver contas sem IPC</button> },
              { label: 'Com Tier', done: tierDone, act: <button type="button" className="text-sm font-semibold text-primary hover:underline" onClick={() => toTable('sem_tier')}>Ver contas sem Tier</button> },
            ].map((x) => (
              <div key={x.label} className="flex flex-col gap-1.5">
                <span className="text-sm text-warning-text">{x.label} · <b>{x.done} de {accts.length}</b></span>
                <div className="h-1.5 bg-white/70" aria-hidden><div className="h-1.5 bg-warning" style={{ width: `${accts.length ? Math.max(2, (x.done / accts.length) * 100) : 0}%` }} /></div>
                {x.act}
              </div>
            ))}
            <div className="flex flex-col gap-1.5">
              <span className="text-sm text-warning-text">Cadência de acompanhamento · <b>{cadence ? 'definida' : 'não definida'}</b></span>
              <div className="h-1.5 bg-white/70" aria-hidden><div className="h-1.5 bg-warning" style={{ width: cadence ? '100%' : '0%' }} /></div>
              {!cadence && <Link to="/settings/customer-success" className="text-sm font-semibold text-primary hover:underline">Definir cadência por criticidade</Link>}
            </div>
          </div>
        </section>
      )}

      {/* o que fazer agora + cobertura, mesma altura */}
      <div className="flex flex-wrap items-stretch gap-5">
        <section aria-labelledby="todo-title" className="card min-w-0 flex-[999_1_560px] p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
            <div><h2 id="todo-title" className="text-lg font-bold text-ink">O que fazer agora</h2><p className="text-sm text-muted">Acompanhamentos vencidos, alertas, chamados atrasados e contas sem contato, por gravidade e valor.</p></div>
            <div role="group" aria-label="Filtrar" className="flex flex-wrap border border-line">
              {(['tudo', 'acompanhamento', 'alerta', 'chamado', 'sem_contato'] as const).filter((k) => k === 'tudo' || count(k)).map((k) => (
                <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={clsx('h-9 px-3 text-sm', filter === k ? 'bg-navy font-semibold text-white' : 'bg-surface text-ink hover:bg-surface-2')}>{k === 'tudo' ? `Tudo · ${todos.length}` : `${TODO_LABEL[k]} · ${count(k)}`}</button>
              ))}
            </div>
          </div>
          {!shown.length ? <p className="px-5 py-6 text-sm text-muted">Nada pendente: nenhum acompanhamento vencido, alerta, chamado atrasado ou conta sem contato.</p> : (
            <ul className="divide-y divide-line">{shown.slice(0, 6).map((x) => (
              <li key={x.key} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <span className={clsx('px-2 py-0.5 text-xs font-bold uppercase', TODO_TONE[x.kind])}>{TODO_LABEL[x.kind]}</span>
                <div className="min-w-0 flex-1"><Link to={`/sucesso/contas/${x.contactId}`} className="font-semibold text-ink hover:underline">{x.account}</Link><p className="truncate text-xs text-muted">{x.detail}</p></div>
                <LevelChip level={x.level as CsLevel} />
                <span className="num w-28 text-right text-sm text-muted">{x.acv ? fmtBRLCompact(x.acv) : '—'}</span>
                {x.kind === 'chamado' ? <Link to={`/sucesso/contas/${x.contactId}?t=atendimentos`} className="inline-flex h-9 items-center border border-primary px-3 text-sm font-semibold text-primary hover:bg-primary-soft">Ver chamados</Link>
                  : x.kind === 'alerta' ? <Link to={`/sucesso/contas/${x.contactId}`} className="inline-flex h-9 items-center border border-primary px-3 text-sm font-semibold text-primary hover:bg-primary-soft">Tratar alerta</Link>
                    : <Button size="sm" variant="secondary" onClick={() => onAct({ kind: 'followup', contactId: x.contactId, activity: x.activity })}>{x.kind === 'acompanhamento' ? 'Registrar' : 'Registrar contato'}</Button>}
              </li>
            ))}</ul>
          )}
          {shown.length > 6 && <div className="border-t border-line px-5 py-3"><button type="button" className="text-sm font-semibold text-primary hover:underline" onClick={() => setTab('atencao')}>Ver todas as contas que precisam de atenção →</button></div>}
        </section>

        <section aria-labelledby="cov-title" className="card flex min-w-0 flex-[1_1_320px] flex-col p-5">
          <h2 id="cov-title" className="text-lg font-bold text-ink">Cobertura do período</h2>
          <p className="mb-3 text-sm text-muted">Acompanhamentos feitos no prazo sobre os previstos pela cadência.</p>
          {p.coverage.planned === 0 ? (
            <div className="flex flex-col gap-3 border border-dashed border-line-strong bg-surface-2 p-4">
              <p className="text-sm text-ink"><b>Sem cadência prevista no período.</b> Sem ela não há o que medir: defina de quanto em quanto tempo cada criticidade recebe contato.</p>
              <Link to="/settings/customer-success" className="inline-flex h-10 items-center self-start bg-primary px-4 text-sm font-semibold text-on-primary hover:bg-primary-hover">Definir cadência</Link>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {([['Simples', 'simple'], ['Ponderada pela criticidade', 'weighted']] as const).map(([l, k]) => (
                <div key={k} className="bg-surface-2 p-3"><p className="text-xs text-muted">{l}</p><p className="num font-display text-2xl font-bold text-ink">{covText(p.coverage, k)}</p>
                  <div className="mt-2 h-1.5 bg-line" aria-hidden><div className="h-1.5 bg-primary" style={{ width: `${Math.round((p.coverage[k] ?? 0) * 100)}%` }} /></div></div>
              ))}
            </div>
          )}
          <p className="mt-auto pt-3 text-xs text-muted">{p.coverage.planned ? `${p.coverage.onTime} de ${p.coverage.planned} no prazo${p.coverage.extra ? ` · ${p.coverage.extra} extras` : ''}. Detalhe por CSM, Tier e classe na aba Cobertura.` : 'Depois de definida, a cobertura simples e a ponderada aparecem aqui, lado a lado.'}</p>
        </section>
      </div>

      {/* situação da carteira */}
      <section aria-labelledby="sit-title" className="space-y-3">
        <div><h2 id="sit-title" className="text-lg font-bold text-ink">Situação da carteira</h2><p className="text-sm text-muted">Como as {t.accounts} contas estão hoje.</p></div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="card p-4"><h3 className="text-sm font-semibold text-ink">Classe estratégica</h3><p className="mb-2 text-xs text-muted">contas por classe</p>
            {classBars.length ? <HBars items={classBars} ariaLabel="Contas por classe estratégica" /> : <p className="text-sm text-muted">Sem contas.</p>}</div>
          <div className="card p-4"><h3 className="text-sm font-semibold text-ink">Tier</h3><p className="mb-2 text-xs text-muted">contas por nível de atenção</p>
            <div className="flex items-center gap-4">
              <Donut part={tierDone} total={accts.length} center={`${tierDone}/${accts.length}`} sub="com Tier" ariaLabel={`Tier: ${tierDone} de ${accts.length} contas com Tier`} />
              <ul className="space-y-1 text-sm text-text">{(['large', 'middle', 'small'] as Tier[]).filter((k) => t.byTier[k]).map((k) => <li key={k} className="flex items-center gap-2"><span className="h-2.5 w-2.5 bg-primary" />{TIER_LABELS[k]} · {t.byTier[k]}</li>)}
                {t.byTier.sem ? <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 bg-surface-2 ring-1 ring-line" />Sem Tier · {t.byTier.sem}</li> : null}</ul>
            </div></div>
          <div className="card p-4"><h3 className="text-sm font-semibold text-ink">Tempo desde o último contato</h3><p className="mb-2 text-xs text-muted">contas por faixa de dias</p>
            <Columns items={lastBuckets} ariaLabel="Contas por tempo desde o último contato" /></div>
          <div className="card p-4"><h3 className="text-sm font-semibold text-ink">Renovações nos próximos 12 meses</h3><p className="mb-2 text-xs text-muted">ACV que vence, por trimestre · {renewCount} conta(s)</p>
            <Columns items={renew} ariaLabel="ACV com contrato vencendo por trimestre" /></div>
        </div>
      </section>

      {/* trabalho do CSM no período */}
      <section aria-labelledby="work-title" className="card p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div><h2 id="work-title" className="text-lg font-bold text-ink">{w?.scope === 'time' ? 'Trabalho do time no período' : 'Meu trabalho no período'}</h2>
            <p className="text-sm text-muted">{w ? `De ${fmtDate(w.period.from)} a ${fmtDate(w.period.to)}, comparado ao período anterior de mesmo tamanho.` : 'Carregando…'}</p></div>
        </div>
        {work.isError ? <div className="p-5"><ErrorState error={work.error} onRetry={() => work.refetch()} /></div> : !w ? <div className="p-5"><LoadingRows rows={3} /></div> : (
          <div className="space-y-5 p-5">
            <ul className="grid grid-cols-2 gap-3 md:grid-cols-5">
              {[
                ['Acompanhamentos feitos', `${w.followUps.done}`, w.followUps.done === w.followUps.previous ? 'igual ao período anterior' : `${w.followUps.done > w.followUps.previous ? '▲ +' : '▼ '}${w.followUps.done - w.followUps.previous} sobre o anterior`],
                ['Contas atendidas', `${w.accountsServed} de ${w.accounts}`, `${Math.max(0, w.accounts - w.accountsServed)} sem atividade no período`],
                ['Alertas resolvidos', `${w.alertsResolved.count}`, w.alertsResolved.avgDays === null ? 'tempo médio indisponível' : `média de ${w.alertsResolved.avgDays.toLocaleString('pt-BR')} dia(s)`],
                ['Pesquisas respondidas', `${w.surveys.answered}`, `${w.surveys.accounts} conta(s)`],
                ['Oportunidades geradas', `${w.opportunities.count}`, w.opportunities.count ? fmtBRL(w.opportunities.valueCents) : 'nenhuma no período'],
              ].map(([l, v, h]) => <li key={l} className="bg-surface-2 p-3"><p className="text-xs text-muted">{l}</p><p className="num font-display text-2xl font-bold text-ink">{v}</p><p className="text-xs text-muted">{h}</p></li>)}
            </ul>
            <div className="flex flex-wrap gap-6">
              <div className="min-w-0 flex-[3_1_480px]">
                <h3 className="mb-1 text-sm font-semibold text-ink">Acompanhamentos por semana, por tipo</h3>
                <p className="mb-2 text-xs text-muted">feitos{w.followUps.planned ? ' de previstos pela cadência' : ''}</p>
                {w.followUps.done || w.followUps.planned ? (
                  <StackedColumns ariaLabel="Acompanhamentos por semana" cols={w.weeks.map((x, i) => ({ label: `Sem. ${i + 1}`, parts: { visita: x.visita, reuniao: x.reuniao, ligacao: x.ligacao, mensagem: x.mensagem, outro: x.outro }, planned: x.planned }))}
                    keys={[{ key: 'visita', label: 'Visita', className: 'fill-navy' }, { key: 'reuniao', label: 'Reunião', className: 'fill-primary' }, { key: 'ligacao', label: 'Ligação', className: 'fill-sky' }, { key: 'mensagem', label: 'E-mail e WhatsApp', className: 'fill-purple' }, { key: 'outro', label: 'Tarefa', className: 'fill-line-strong' }]} />
                ) : <p className="border border-dashed border-line p-4 text-sm text-muted">Nenhuma atividade concluída nas contas da carteira neste período.</p>}
              </div>
              <div className="min-w-0 flex-[2_1_300px]">
                <h3 className="mb-2 text-sm font-semibold text-ink">Últimas atividades</h3>
                {!w.recent.length ? <p className="text-sm text-muted">Nada registrado no período.</p> : (
                  <ol className="divide-y divide-line">{w.recent.map((r, i) => (
                    <li key={i} className="flex gap-3 py-2 text-sm"><span className="w-12 shrink-0 text-xs text-muted">{fmtDate(r.at).slice(0, 5)}</span>
                      <span className="min-w-0"><b className="text-ink">{KIND_LABEL[r.kind] ?? r.kind}</b>{r.account ? <> · {r.contactId ? <Link to={`/sucesso/contas/${r.contactId}`} className="hover:underline">{r.account}</Link> : r.account}</> : null} · <span className="text-text">{r.text}</span></span></li>
                  ))}</ol>
                )}
              </div>
            </div>
            <p className="text-xs text-muted">Fonte: {w.source}</p>
          </div>
        )}
      </section>

      {/* contas da carteira */}
      <section id="cs-contas" aria-labelledby="ct-title" className="card scroll-mt-4 p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div><h2 id="ct-title" className="text-lg font-bold text-ink">Contas da carteira</h2><p className="text-sm text-muted">Uma linha por conta, pelo ACV. Clique para abrir a conta.</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <Select aria-label="Filtrar contas" value={tableFilter} onChange={(e) => setTableFilter(e.target.value as typeof tableFilter)} className="w-60">
              <option value="todas">Todas</option><option value="sem_ipc">Sem score IPC</option><option value="sem_tier">Sem Tier</option><option value="sem_contato">Sem contato</option><option value="chamados">Com chamados abertos</option>
            </Select>
            <Input aria-label="Buscar conta" placeholder="Buscar conta" value={qText} onChange={(e) => setQText(e.target.value)} className="w-56" />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-sm">
            <thead className="bg-surface-2 text-left text-xs uppercase tracking-wide text-muted"><tr>
              <th scope="col" className="px-4 py-2.5">Conta</th><th scope="col" className="px-4 py-2.5">Classe</th><th scope="col" className="px-4 py-2.5">Tier</th><th scope="col" className="px-4 py-2.5">Saúde</th>
              <th scope="col" className="px-4 py-2.5">Último contato</th><th scope="col" className="px-4 py-2.5">Chamados</th><th scope="col" className="px-4 py-2.5 text-right">ACV</th><th scope="col" className="px-4 py-2.5">Renovação</th>
            </tr></thead>
            <tbody className="divide-y divide-line">{(all ? rows : rows.slice(0, 10)).map((a) => (
              <tr key={a.contactId}>
                <th scope="row" className="px-4 py-2.5 text-left font-semibold"><Link to={`/sucesso/contas/${a.contactId}`} className="text-ink hover:underline">{a.name}</Link></th>
                <td className={clsx('px-4 py-2.5', !a.classKey && 'text-muted')}>{a.classKey ?? 'Não classificada'}</td>
                <td className="px-4 py-2.5">{a.tier ? <TierChip tier={a.tier} /> : <span className="text-muted">Sem Tier</span>}</td>
                <td className="px-4 py-2.5"><HealthBadge score={a.health} label={a.healthLabel} /></td>
                <td className={clsx('px-4 py-2.5', !a.lastContactAt && 'font-semibold text-danger')}>{a.lastContactAt ? fmtDate(a.lastContactAt) : 'Sem contato'}</td>
                <td className="px-4 py-2.5">{!a.tickets?.linked ? <span className="text-muted" title="Sem entidade do GLPI vinculada">—</span> : <Link to={`/sucesso/contas/${a.contactId}?t=atendimentos`} className={clsx('hover:underline', a.tickets.overdue ? 'font-semibold text-danger' : 'text-ink')}>{a.tickets.open} aberto(s){a.tickets.overdue ? ` · ${a.tickets.overdue} vencido(s)` : ''}</Link>}</td>
                <td className="num px-4 py-2.5 text-right">{fmtBRL(a.acvCents)}</td>
                <td className="px-4 py-2.5">{a.daysToEnd === null ? <span className="text-muted">—</span> : a.daysToEnd < 0 ? <span className="text-danger">vencido</span> : `em ${a.daysToEnd} dia(s)`}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <div className="border-t border-line px-5 py-3 text-sm text-muted">{!rows.length ? 'Nenhuma conta neste filtro.' : <>Mostrando {all ? rows.length : Math.min(10, rows.length)} de {rows.length}{rows.length > 10 && <> · <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setAll(!all)}>{all ? 'mostrar menos' : 'ver todas'}</button></>}</>}</div>
      </section>
    </div>
  );
}

function Atencao({ p, onAct }: { p: Portfolio; onAct: (a: { kind: 'followup' | 'visit' | 'plan'; contactId: string }) => void }) {
  const nav = useNavigate();
  if (!p.accounts.length) return <div className="card"><EmptyState title="Nenhuma conta na carteira" description="As contas entram com contrato validado ou jornada iniciada." /></div>;
  return (
    <div className="space-y-4">
      {p.criticalLate.count > 0 && (
        <section className="card border-danger/40 p-5" aria-labelledby="cl-title">
          <h2 id="cl-title" className="mb-2 flex items-center gap-2 text-lg font-bold text-danger"><AlertTriangle className="h-5 w-5" aria-hidden />Contas críticas sem acompanhamento no prazo: {p.criticalLate.count} de {p.criticalLate.ofCritical} ({fmtPct(p.criticalLate.share)})</h2>
          <ul className="divide-y divide-line text-sm">{p.criticalLate.accounts.map((a) => <li key={a.contactId} className="flex flex-wrap items-center gap-3 py-2"><Link className="font-semibold text-ink hover:underline" to={`/sucesso/contas/${a.contactId}`}>{a.name}</Link><span className="text-muted">{a.csmName ?? 'sem CSM'} · {a.overdueDays ? `${a.overdueDays} dia(s) de atraso` : 'sem contato no prazo'} · último contato {a.lastContactAt ? fmtDate(a.lastContactAt) : 'nenhum'} · próximo {a.nextContactAt ? fmtDate(a.nextContactAt) : '—'}</span><button className="ml-auto font-semibold text-primary hover:underline" onClick={() => onAct({ kind: 'followup', contactId: a.contactId })}>Registrar contato</button></li>)}</ul>
        </section>
      )}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1180px] text-left text-sm">
            <thead className="bg-surface-2 text-xs text-muted"><tr>{['Conta', 'Prioridade', 'Motivo', 'Tier', 'IPC', 'Classe', 'Saúde', 'Último contato', 'Vencimento', 'Ações'].map((h) => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}</tr></thead>
            <tbody>{p.accounts.map((a) => (
              <tr key={a.contactId} className="border-t border-line align-top">
                <td className="px-3 py-3"><button className="text-left font-semibold text-ink hover:underline" onClick={() => nav(`/sucesso/contas/${a.contactId}`)}>{a.name}</button><span className="block text-xs text-muted">{a.csmName ?? 'sem CSM'}</span></td>
                <td className="px-3 py-3"><LevelChip level={a.effective.level} manual={a.effective.source === 'manual'} />{a.effective.source === 'manual' && <span className="mt-1 block text-xs text-muted">calculada: {CS_LEVEL_LABELS[a.criticality]}</span>}</td>
                <td className="max-w-[300px] px-3 py-3 text-xs">{a.reason}{a.alerts.length > 0 && <span className="mt-1 block font-semibold text-danger">{a.alerts.length} alerta(s): {a.alerts.slice(0, 2).map((x) => x.text).join(' ')}</span>}</td>
                <td className="px-3 py-3"><TierChip tier={a.tier} /></td>
                <td className="num px-3 py-3">{a.ipc ?? <span className="text-xs text-muted">incompleto</span>}</td>
                <td className="px-3 py-3">{a.classKey ?? '—'}</td>
                <td className="px-3 py-3"><HealthBadge score={a.health} /></td>
                <td className="num px-3 py-3">{a.lastContactAt ? fmtDate(a.lastContactAt) : <span className="text-danger">nenhum</span>}{a.overdueDays > 0 && <span className="block text-xs text-danger">{a.overdueDays} dia(s) de atraso</span>}</td>
                <td className="num px-3 py-3">{a.daysToEnd === null ? '—' : a.daysToEnd < 0 ? <span className="text-danger">vencido</span> : `${a.daysToEnd} dias`}</td>
                <td className="whitespace-nowrap px-3 py-3 text-xs font-semibold">
                  <button className="mr-3 text-primary hover:underline" onClick={() => onAct({ kind: 'followup', contactId: a.contactId })}>Contato</button>
                  <button className="mr-3 text-primary hover:underline" onClick={() => onAct({ kind: 'visit', contactId: a.contactId })}>Visita</button>
                  <button className="mr-3 text-primary hover:underline" onClick={() => onAct({ kind: 'plan', contactId: a.contactId })}>Plano</button>
                  <Link className="text-muted hover:underline" to={`/sucesso/contas/${a.contactId}`}>360°</Link>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Cobertura({ csmId }: { csmId: string }) {
  const [f, setF] = useState({ groupBy: 'csm', from: new Date(Date.now() - 180 * 86_400_000).toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10) });
  const q = useQuery({ queryKey: ['cs-coverage', f, csmId], placeholderData: keepPreviousData, queryFn: () => api<{ overall: Coverage; groups: ({ key: string } & Coverage)[]; withoutFollowUp: { contactId: string; name: string; csmName: string | null; level: CsLevel }[]; weights: Record<CsLevel, number>; tolerance: number }>(`/cs/coverage${qs({ ...f, csmId: csmId || undefined })}`) });
  const G: Record<string, string> = { csm: 'CSM', equipe: 'Equipe', tier: 'Tier', classe: 'Classe estratégica', criticidade: 'Criticidade', conta: 'Conta', mes: 'Mês' };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <FormField label="Agrupar por" htmlFor="cv-g"><Select id="cv-g" value={f.groupBy} onChange={(e) => setF({ ...f, groupBy: e.target.value })}>{Object.entries(G).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></FormField>
        <FormField label="De" htmlFor="cv-from"><Input id="cv-from" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></FormField>
        <FormField label="Até" htmlFor="cv-to"><Input id="cv-to" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></FormField>
      </div>
      {q.isLoading ? <div className="card"><LoadingRows /></div> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (<>
        <p className="text-sm text-muted">Cobertura = acompanhamentos realizados <strong>com resultado registrado</strong> até a data prevista (+{q.data!.tolerance} dia(s)) ÷ previstos. Reagendar não conta como execução; ações além da cadência aparecem como extras e não passam de 100%. Ponderada: pesos {CS_LEVELS.map((l) => `${CS_LEVEL_LABELS[l]} ${q.data!.weights[l]}`).join(', ')} (o peso da época fica gravado).</p>
        <div className="card overflow-hidden"><div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-surface-2 text-xs text-muted"><tr>{[G[f.groupBy], 'Previstos', 'No prazo', 'Extras', 'Cobertura simples', 'Cobertura ponderada'].map((h) => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}</tr></thead>
            <tbody>
              {q.data!.groups.map((g) => <tr key={g.key} className="border-t border-line"><td className="px-3 py-2.5 font-semibold text-ink">{f.groupBy === 'criticidade' ? CS_LEVEL_LABELS[g.key as CsLevel] ?? g.key : g.key}</td><td className="num px-3 py-2.5">{g.planned}</td><td className="num px-3 py-2.5">{g.onTime}</td><td className="num px-3 py-2.5">{g.extra}</td><td className="num px-3 py-2.5">{covText(g)}</td><td className="num px-3 py-2.5 font-semibold">{covText(g, 'weighted')}</td></tr>)}
              <tr className="border-t-2 border-line font-semibold"><td className="px-3 py-2.5">Total</td><td className="num px-3 py-2.5">{q.data!.overall.planned}</td><td className="num px-3 py-2.5">{q.data!.overall.onTime}</td><td className="num px-3 py-2.5">{q.data!.overall.extra}</td><td className="num px-3 py-2.5">{covText(q.data!.overall)}</td><td className="num px-3 py-2.5">{covText(q.data!.overall, 'weighted')}</td></tr>
            </tbody>
          </table>
        </div></div>
        {!!q.data!.withoutFollowUp.length && <section className="card p-5"><h3 className="mb-2 font-bold text-ink">Contas sem acompanhamento realizado no período ({q.data!.withoutFollowUp.length})</h3><ul className="grid grid-cols-1 gap-1 text-sm md:grid-cols-2">{q.data!.withoutFollowUp.map((a) => <li key={a.contactId} className="flex items-center gap-2"><LevelChip level={a.level} /><Link className="text-primary hover:underline" to={`/sucesso/contas/${a.contactId}`}>{a.name}</Link><span className="text-muted">· {a.csmName ?? 'sem CSM'}</span></li>)}</ul></section>}
      </>)}
    </div>
  );
}

type TeamRow = {
  csmId: string | null; name: string; accounts: number; acvCents: number; byLevel: Record<CsLevel, number>; coverage: Coverage; criticalCoverage: Coverage; visits: { planned: number; done: number; late: number }; contacts: number; withoutContact: number;
  satisfaction: number | null; renewals: number; newBusiness: number; additionalCents: number; openExpansionCents: number; capacity: { demandHours: number; capacityHours: number; load: number | null };
  scorecard: { operacional: number | null; comercial: number | null; qualidade: number | null; risco: number | null; total: number | null; weights: Record<string, number> }; gamification: { points: number; rule: string };
};
type DistPreview = { accounts: number; changes: number; outside: number; applied: boolean; csms: { id: string; name: string; accounts: number; acvCents: number }[] };

/** Divide a carteira entre os CSMs escolhidos, equilibrando o valor anual e a quantidade. Sempre mostra a prévia antes. */
function DistributeDialog({ onClose }: { onClose: () => void }) {
  const users = useCsms();
  const qc = useQueryClient();
  const toast = useToast();
  const [v, setV] = useState({ csmIds: [] as string[], scope: 'todas' as 'todas' | 'sem_csm', keep: true, justification: '' });
  const [preview, setPreview] = useState<DistPreview | null>(null);
  const body = (dryRun: boolean) => ({ ...v, dryRun });
  const prev = useMutation({ mutationFn: () => api<DistPreview>('/cs/distribute', { method: 'POST', body: body(true) }), onSuccess: setPreview, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const apply = useMutation({
    mutationFn: () => api<DistPreview>('/cs/distribute', { method: 'POST', body: body(false) }),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['cs-team'] }); void qc.invalidateQueries({ queryKey: ['cs-portfolio'] }); toast({ tone: 'success', message: `Carteira distribuída: ${r.changes} conta(s) mudaram de CSM` }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const set = (p: Partial<typeof v>) => { setV({ ...v, ...p }); setPreview(null); };
  return (
    <Modal open onClose={onClose} title="Distribuir carteira" size="md" footer={<>
      <Button onClick={onClose}>Cancelar</Button>
      <Button disabled={!v.csmIds.length} loading={prev.isPending} onClick={() => prev.mutate()}>Ver prévia</Button>
      <Button variant="primary" disabled={!preview || v.justification.trim().length < 10} loading={apply.isPending} onClick={() => apply.mutate()}>Distribuir</Button>
    </>}>
      <div className="space-y-4">
        <fieldset>
          <legend className="mb-1 text-sm font-semibold text-ink">CSMs que recebem as contas</legend>
          {!users.length && <p className="text-sm text-muted">Nenhum usuário com o setor Sucesso do Cliente. Marque o setor no cadastro em Configurações → Usuários.</p>}
          <div className="scroll-thin grid max-h-48 grid-cols-1 gap-1 overflow-y-auto rounded-md border border-line p-2 sm:grid-cols-2">{users.map((u) => (
            <label key={u.id} className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={v.csmIds.includes(u.id)} onChange={(e) => set({ csmIds: e.target.checked ? [...v.csmIds, u.id] : v.csmIds.filter((x) => x !== u.id) })} />{u.name}</label>
          ))}</div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Quais contas" htmlFor="ds-scope"><Select id="ds-scope" value={v.scope} onChange={(e) => set({ scope: e.target.value as typeof v.scope })}><option value="todas">Toda a carteira</option><option value="sem_csm">Só as contas sem CSM</option></Select></FormField>
          <label className="flex items-start gap-2 pt-6 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={v.keep} onChange={(e) => set({ keep: e.target.checked })} /><span>Manter as contas que já estão com um dos CSMs escolhidos</span></label>
        </div>
        {preview && (
          <div className="rounded-md border border-line p-3">
            <p className="mb-2 text-sm text-ink"><b>{preview.changes}</b> de {preview.accounts} conta(s) mudam de CSM{preview.outside ? ` · ${preview.outside} já com CSM ficam como estão` : ''}.</p>
            <table className="w-full text-sm"><thead className="text-xs text-muted"><tr><th className="py-1 text-left font-medium">CSM</th><th className="py-1 text-right font-medium">Contas</th><th className="py-1 text-right font-medium">Valor anual</th></tr></thead>
              <tbody>{preview.csms.map((c) => <tr key={c.id} className="border-t border-line"><td className="py-1.5">{c.name}</td><td className="num py-1.5 text-right">{c.accounts}</td><td className="num py-1.5 text-right">{fmtBRL(c.acvCents)}</td></tr>)}</tbody></table>
          </div>
        )}
        <FormField label="Motivo" htmlFor="ds-why" required><Input id="ds-why" value={v.justification} onChange={(e) => setV({ ...v, justification: e.target.value })} placeholder="Ex.: carteira dividida entre os dois executivos de Sucesso do Cliente" /></FormField>
        <Notice>As maiores contas são distribuídas primeiro, sempre para quem está com menos valor anual somado. Os acompanhamentos em aberto passam para o novo CSM e tudo fica no histórico da conta.</Notice>
      </div>
    </Modal>
  );
}

function Gestao() {
  const [distributing, setDistributing] = useState(false);
  const [f, setF] = useState({ from: monthStart(), to: new Date().toISOString().slice(0, 10) });
  const q = useQuery({ queryKey: ['cs-team', f], placeholderData: keepPreviousData, queryFn: () => api<{ csms: TeamRow[]; note: string }>(`/cs/team${qs(f)}`) });
  const pct = (v: number | null) => (v === null ? '—' : fmtPct(v));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <FormField label="De" htmlFor="tm-from"><Input id="tm-from" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></FormField>
        <FormField label="Até" htmlFor="tm-to"><Input id="tm-to" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></FormField>
        <Button variant="primary" className="ml-auto" onClick={() => setDistributing(true)}>Distribuir carteira</Button>
      </div>
      {distributing && <DistributeDialog onClose={() => setDistributing(false)} />}
      {q.isLoading ? <div className="card"><LoadingRows /></div> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (<>
        <section className="card overflow-hidden" aria-labelledby="cap-title">
          <h2 id="cap-title" className="px-5 pt-4 text-lg font-bold text-ink">Carteiras e capacidade</h2>
          <p className="px-5 pb-3 text-sm text-muted">{q.data!.note}</p>
          <div className="overflow-x-auto"><table className="w-full min-w-[1100px] text-left text-sm">
            <thead className="bg-surface-2 text-xs text-muted"><tr>{['CSM', 'Contas', 'ACV', 'Críticas/altas', 'Carga mensal', 'Cobertura', 'Ponderada', 'Críticas no prazo', 'Visitas', 'Sem contato', 'Satisfação'].map((h) => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}</tr></thead>
            <tbody>{q.data!.csms.map((c) => (
              <tr key={c.csmId ?? 'none'} className="border-t border-line">
                <td className="px-3 py-2.5 font-semibold text-ink">{c.name}</td><td className="num px-3 py-2.5">{c.accounts}</td><td className="num px-3 py-2.5">{fmtBRL(c.acvCents)}</td>
                <td className="num px-3 py-2.5">{c.byLevel.critica} / {c.byLevel.alta}</td>
                <td className="px-3 py-2.5"><div className="flex items-center gap-2"><div className="h-2 w-24 rounded-full bg-surface-2"><div className={clsx('h-2 rounded-full', (c.capacity.load ?? 0) > 1 ? 'bg-danger' : (c.capacity.load ?? 0) > 0.85 ? 'bg-[#F59E0B]' : 'bg-success')} style={{ width: `${Math.min(100, (c.capacity.load ?? 0) * 100)}%` }} /></div><span className="num text-xs">{c.capacity.demandHours}h / {c.capacity.capacityHours}h</span></div>{(c.capacity.load ?? 0) > 1 && <span className="text-xs font-semibold text-danger">sobrecarga</span>}</td>
                <td className="num px-3 py-2.5">{covText(c.coverage)}</td><td className="num px-3 py-2.5 font-semibold">{covText(c.coverage, 'weighted')}</td><td className="num px-3 py-2.5">{covText(c.criticalCoverage, 'weighted')}</td>
                <td className="num px-3 py-2.5">{c.visits.done}/{c.visits.planned}{c.visits.late ? <span className="text-danger"> ({c.visits.late} atrasada)</span> : ''}</td>
                <td className="num px-3 py-2.5">{c.withoutContact}</td><td className="num px-3 py-2.5">{c.satisfaction ?? '—'}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </section>
        <section className="card overflow-hidden" aria-labelledby="sc-title">
          <h2 id="sc-title" className="px-5 pt-4 text-lg font-bold text-ink">Scorecard dos CSMs</h2>
          <p className="px-5 pb-3 text-sm text-muted">Resultado operacional (cobertura ponderada), comercial (contas com expansão ou novo negócio), qualidade (registros com resultado detalhado) e gestão de risco (contas críticas no prazo). Componente sem dado fica fora da média. A gamificação só pontua o que foi realizado e comprovado.</p>
          <div className="overflow-x-auto"><table className="w-full min-w-[1000px] text-left text-sm">
            <thead className="bg-surface-2 text-xs text-muted"><tr>{['CSM', 'Operacional', 'Comercial', 'Qualidade', 'Risco', 'Scorecard', 'Renovações', 'Novos negócios', 'Receita adicional', 'Pontos'].map((h) => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}</tr></thead>
            <tbody>{q.data!.csms.map((c) => <tr key={c.csmId ?? 'none'} className="border-t border-line"><td className="px-3 py-2.5 font-semibold text-ink">{c.name}</td><td className="num px-3 py-2.5">{pct(c.scorecard.operacional)}</td><td className="num px-3 py-2.5">{pct(c.scorecard.comercial)}</td><td className="num px-3 py-2.5">{pct(c.scorecard.qualidade)}</td><td className="num px-3 py-2.5">{pct(c.scorecard.risco)}</td><td className="num px-3 py-2.5 font-bold">{pct(c.scorecard.total)}</td><td className="num px-3 py-2.5">{c.renewals}</td><td className="num px-3 py-2.5">{c.newBusiness}</td><td className="num px-3 py-2.5">{fmtBRL(c.additionalCents)}</td><td className="num px-3 py-2.5" title={c.gamification.rule}>{c.gamification.points}</td></tr>)}</tbody>
          </table></div>
        </section>
      </>)}
    </div>
  );
}

function Jornadas() {
  const q = useQuery({ queryKey: ['cs-journeys'], queryFn: () => api<{ items: { id: string; client: string; csmName: string | null; templateName: string; status: string; startedAt: string; progress: number; done: number; total: number; late: number; next: { title: string; plannedAt: string | null } | null }[] }>('/cs/journeys') });
  if (q.isLoading) return <div className="card"><LoadingRows /></div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data!.items.length) return <div className="card"><EmptyState title="Nenhuma jornada" description="A jornada começa quando a negociação entra na etapa configurada (padrão: Planejamento, no funil Sucesso do Cliente)." /></div>;
  return (
    <div className="card overflow-hidden"><div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm">
      <thead className="bg-surface-2 text-xs text-muted"><tr>{['Cliente', 'Modelo', 'CSM', 'Início', 'Progresso', 'Próximo marco', 'Atrasados'].map((h) => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}</tr></thead>
      <tbody>{q.data!.items.map((j) => <tr key={j.id} className="border-t border-line"><td className="px-3 py-2.5"><Link className="font-semibold text-ink hover:underline" to={`/sucesso/jornadas/${j.id}`}>{j.client}</Link></td><td className="px-3 py-2.5">{j.templateName}</td><td className="px-3 py-2.5">{j.csmName ?? '—'}</td><td className="num px-3 py-2.5">{fmtDate(j.startedAt)}</td><td className="px-3 py-2.5"><div className="flex items-center gap-2"><div className="h-2 w-24 rounded-full bg-surface-2"><div className="h-2 rounded-full bg-primary" style={{ width: `${j.progress * 100}%` }} /></div><span className="num text-xs">{j.done}/{j.total}</span></div></td><td className="px-3 py-2.5">{j.next ? `${j.next.title}${j.next.plannedAt ? ` · ${fmtDate(j.next.plannedAt)}` : ''}` : 'Concluída'}</td><td className={clsx('num px-3 py-2.5', j.late && 'font-semibold text-danger')}>{j.late}</td></tr>)}</tbody>
    </table></div></div>
  );
}

type Tab = 'carteira' | 'atencao' | 'cobertura' | 'gestao' | 'jornadas' | 'pesquisas';
export function CustomerSuccessPage() {
  const { me } = useAuth();
  const csms = useCsms();
  const [f, setF] = useUrlState({ t: 'carteira', csm: '', tier: '', level: '', from: '', to: '' });
  const params = { csmId: f.csm || undefined, tier: f.tier || undefined, level: f.level || undefined, from: f.from || undefined, to: f.to || undefined };
  const q = useQuery({ queryKey: ['cs-portfolio', params], placeholderData: keepPreviousData, queryFn: () => api<Portfolio>(`/cs/portfolio${qs(params)}`) });
  const cfg = useQuery({ queryKey: ['cs-config'], queryFn: () => api<{ config: { visitTypes: string[] } }>('/cs/config') });
  const [act, setAct] = useState<null | { kind: 'followup' | 'visit' | 'plan'; contactId: string; activity?: Portfolio['priorities'][number] }>(null);
  const manage = q.data?.canManage;
  const tabs: { key: Tab; label: string }[] = [{ key: 'carteira', label: 'Minha carteira' }, { key: 'atencao', label: 'Contas que precisam de atenção' }, { key: 'cobertura', label: 'Cobertura' }, ...(manage ? [{ key: 'gestao' as Tab, label: 'Gestão' }] : []), { key: 'jornadas', label: 'Jornadas' }, { key: 'pesquisas', label: 'Pesquisas' }];
  const tab = (tabs.some((t) => t.key === f.t) ? f.t : 'carteira') as Tab;
  return (
    <div className="w-full">
      <PageHeader icon={<HeartHandshake className="h-9 w-9" strokeWidth={2.2} />} title="Sucesso do Cliente" subtitle={`Carteira, prioridades e cobertura${me ? ` · ${me.user.name}` : ''}`} actions={<Link to="/sucesso/jornada/teste" className="inline-flex items-center gap-2 border border-line bg-white px-3 py-2 text-sm font-semibold text-ink hover:bg-surface-2">Testar jornada do cliente</Link>} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        {manage && <FormField label="CSM" htmlFor="cs-f-csm"><Select id="cs-f-csm" value={f.csm} onChange={(e) => setF({ csm: e.target.value })}><option value="">Todos</option>{csms.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></FormField>}
        <FormField label="Tier" htmlFor="cs-f-tier"><Select id="cs-f-tier" value={f.tier} onChange={(e) => setF({ tier: e.target.value })}><option value="">Todos</option>{(['small', 'middle', 'large'] as Tier[]).map((t) => <option key={t} value={t}>{TIER_LABELS[t]}</option>)}</Select></FormField>
        <FormField label="Criticidade" htmlFor="cs-f-level"><Select id="cs-f-level" value={f.level} onChange={(e) => setF({ level: e.target.value })}><option value="">Todas</option>{CS_LEVELS.map((l) => <option key={l} value={l}>{CS_LEVEL_LABELS[l]}</option>)}</Select></FormField>
        {tab === 'carteira' && <><FormField label="Cobertura de" htmlFor="cs-f-from"><Input id="cs-f-from" type="date" value={f.from || monthStart()} onChange={(e) => setF({ from: e.target.value })} /></FormField><FormField label="até" htmlFor="cs-f-to"><Input id="cs-f-to" type="date" value={f.to || new Date().toISOString().slice(0, 10)} onChange={(e) => setF({ to: e.target.value })} /></FormField></>}
      </div>
      <Tabs<Tab> label="Sucesso do Cliente" className="mb-5" value={tab} onChange={(t) => setF({ t })} tabs={tabs} />
      {tab === 'cobertura' ? <Cobertura csmId={f.csm} /> : tab === 'gestao' ? <Gestao /> : tab === 'jornadas' ? <Jornadas /> : tab === 'pesquisas' ? <SurveysTab /> : q.isLoading ? <div className="card"><LoadingRows /></div> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : tab === 'carteira' ? <Carteira p={q.data!} onAct={setAct} setTab={(t) => setF({ t })} params={params} /> : <Atencao p={q.data!} onAct={setAct} />}
      {act?.kind === 'followup' && <FollowUpDialog contactId={act.contactId} activity={act.activity ? { id: act.activity.id, title: act.activity.title, kind: act.activity.kind, dueAt: act.activity.dueAt, plannedAt: act.activity.plannedAt, completedAt: null, result: null, cadence: null, ownerName: null } : null} open onClose={() => setAct(null)} />}
      {act?.kind === 'visit' && <VisitDialog contactId={act.contactId} types={cfg.data?.config.visitTypes ?? ['Relacionamento']} open onClose={() => setAct(null)} />}
      {act?.kind === 'plan' && <PlanDialog contactId={act.contactId} open onClose={() => setAct(null)} />}
    </div>
  );
}
