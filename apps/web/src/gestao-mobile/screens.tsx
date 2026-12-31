/**
 * Abas Hoje, Resultados, Setores e Decisões (ADR-148). Só leitura das rotas que já existem, cada uma com o seu RBAC:
 * o que a pessoa não pode ver chega 403 e aparece como "fora do seu acesso", nunca como zero.
 */
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { INTERVENTION_STATUS_LABELS, type InterventionStatus } from '@isp/domain';
import { api } from '../lib/api';
import { fmtBRL, fmtDate, fmtRelative } from '../lib/format';
import { fmtIndicator } from '../features/performance/format';
import type { Boot } from './MobileApp';
import { BlockView, Card, ExceptionRow, Metric, blockOf, pctText, type Exception } from './ui';

// ---- formatos (o que estas telas leem das rotas existentes) ----
type Home = { goal: { sales: number; target: number; progress: number | null; delta: number | null; formula: string } };
type Planned = {
  configured: { enabled: boolean; glpi: boolean }; lastSyncAt: string | null; lastError: string | null;
  sla: { goalPct: number | null } | null;
  kpi: { open: number; ok: number; soon: number; late: number; unassigned: number; serviceLevel: number | null; approvalsPending?: number };
  pending: { deal?: { count: number; valueCents: number | null } | null; id: string; glpiId: number; title: string; client: string | null; situation: string; situationLabel: string; assignees: string[]; unassigned: boolean; due: string | null; dueText: string; glpiUrl: string | null }[];
  bySector?: { key?: string; label?: string; name?: string; open?: number; late?: number; serviceLevel?: number | null }[];
};
type Approval = { id: string; oppId: string; code: number; title: string; contactName: string; requesterName: string; requiredLabel: string; exceptional: boolean; createdAt: string; status: string; canDecide: boolean; proposedMonthlyCents: number; discountBp: number };
type Approvals = { items: Approval[]; toDecide: number; myLevelLabel?: string };
type Intervention = { id: string; status: InterventionStatus; goalTitle: string; ownerName: string; subjectName: string | null; teamName: string | null; dueOn: string; overdue: boolean; escalationLevel: number };
type Interventions = { today: string; counts: { abertas: number; atrasadas: number; escaladas: number }; items: Intervention[] };
type Goal = { id: string; title: string; scope: string; periodStart: string; periodEnd: string; target: number; manualUnit: string | null; progress: { value: number | null; attainment: number | null; expected: number | null; closed: boolean; partial?: boolean; direction: 'maior' | 'menor'; unit: string; color: string } };
type Dept = { key: string; label: string; sprint: { status: string; progressPct: number | null } | null; overdue: number; blocked: number; pendingApprovals: { id: string }[]; furaFilas: number };
type Overview = { today: string; departments: Dept[]; dependencies: { state: string }[] };
type Health = { summary?: { revenueCents?: number | null; marginPct?: number | null } };

const STALE_MS = 2 * 60 * 60 * 1000;
const plannedOff = (d: Planned) => (!d.configured.glpi || !d.configured.enabled ? 'integração GLPI não configurada ou pausada' : null);
const plannedStale = (d: Planned) => (d.lastError ? `última sincronização com erro (${fmtRelative(d.lastSyncAt)})` : !d.lastSyncAt ? 'fila ainda não sincronizada' : Date.now() - new Date(d.lastSyncAt).getTime() > STALE_MS ? `última sincronização ${fmtRelative(d.lastSyncAt)}` : null);

const usePlanned = (enabled: boolean, view: 'atribuidos' | 'requisitados' = 'atribuidos') => useQuery({ queryKey: ['gestao-mobile', 'planned', view], enabled, retry: false, queryFn: () => api<Planned>(`/dados-planejados?view=${view}`) });
const useApprovals = (enabled: boolean) => useQuery({ queryKey: ['gestao-mobile', 'approvals'], enabled, retry: false, queryFn: () => api<Approvals>('/approvals?status=pendentes') });
const useInterventions = (enabled: boolean) => useQuery({ queryKey: ['gestao-mobile', 'interventions'], enabled, retry: false, queryFn: () => api<Interventions>('/interventions?status=abertas') });
/** Seção que o bootstrap já disse estar fora do acesso: estado restrito, sem consulta. */
const restricted = { state: 'restricted' } as const;

const toneOf = (color: string) => (color === 'verde' ? 'ok' : color === 'amarelo' ? 'warn' : color === 'vermelho' ? 'bad' : undefined);
const unitText = (v: number | null, unit: string) => fmtIndicator(v, unit);

// ---------------------------------------------------------------- Hoje
export function HojeScreen({ boot }: { boot: Boot }) {
  const s = boot.sections;
  const home = useQuery({ queryKey: ['gestao-mobile', 'home'], enabled: s.comercial, retry: false, queryFn: () => api<Home>('/home') });
  const planned = usePlanned(s.chamados);
  const appr = useApprovals(s.aprovacoes);
  const iv = useInterventions(s.intervencoes);

  // Exceções: no máximo três, sem repetir o mesmo registro, pela ordem de gravidade.
  const ex: Exception[] = [];
  for (const a of (appr.data?.items ?? []).filter((x) => x.canDecide)) ex.push({ key: `ap:${a.id}`, origin: 'Aprovação', ref: `#${a.code}`, reason: `${a.title} aguarda sua decisão`, owner: a.requesterName, due: null, impact: a.exceptional ? 'pedido excepcional' : null, next: 'Abrir e decidir', to: `/opportunities/${a.oppId}/aprovacao`, weight: a.exceptional ? 90 : 70 });
  for (const t of (planned.data?.pending ?? []).filter((x) => x.situation === 'atrasado')) ex.push({ key: `gl:${t.glpiId}`, origin: 'Chamado', ref: `#${t.glpiId}`, reason: `${t.title} — ${t.dueText}`, owner: t.assignees[0] ?? null, due: t.due ? fmtDate(t.due) : null, impact: [t.client, t.deal?.count ? (t.deal.valueCents == null ? 'oportunidade vinculada' : `${fmtBRL(t.deal.valueCents)} em jogo`) : null].filter(Boolean).join(' · ') || null, next: t.unassigned ? 'Definir responsável' : 'Cobrar retorno', to: `/gestao-mobile/chamados/${t.id}`, weight: (t.unassigned ? 85 : 60) + (t.deal?.valueCents ? 5 : 0) });
  for (const i of (iv.data?.items ?? []).filter((x) => x.overdue)) ex.push({ key: `iv:${i.id}`, origin: 'Intervenção', ref: i.goalTitle, reason: `${INTERVENTION_STATUS_LABELS[i.status]} com prazo vencido`, owner: i.ownerName, due: fmtDate(i.dueOn), impact: i.subjectName ?? i.teamName, next: 'Cobrar o plano', to: '/gestao-mobile/decisoes', weight: 50 + Math.min(20, i.escalationLevel * 10) });
  const top = [...new Map(ex.map((x) => [x.key, x])).values()].sort((a, b) => b.weight - a.weight).slice(0, 3);
  const missing = [
    s.aprovacoes && appr.isError && 'aprovações',
    s.chamados && (planned.isError || (planned.data && plannedOff(planned.data))) && 'chamados',
    s.intervencoes && iv.isError && 'intervenções',
  ].filter(Boolean) as string[];
  const loadingAny = (s.aprovacoes && appr.isLoading) || (s.chamados && planned.isLoading) || (s.intervencoes && iv.isLoading);

  return (
    <>
      <h1 className="px-1 text-lg font-extrabold text-ink">Hoje</h1>
      <Card title="Exige atenção">
        {loadingAny ? <BlockView b={{ state: 'loading' }}>{() => null}</BlockView>
          : top.length ? <ul>{top.map((x) => <ExceptionRow key={x.key} x={x} />)}</ul>
          : <p className="text-sm text-text">{missing.length ? 'Nada fora do combinado nas fontes disponíveis.' : 'Nada fora do combinado nas fontes que você acessa.'}</p>}
        {!loadingAny && missing.length > 0 && <p className="mt-2 text-xs font-semibold text-warning-text">Sem leitura agora: {missing.join(', ')}. O que não foi lido não entra nesta lista.</p>}
      </Card>
      <Card title="Meta comercial do mês" source="Início do RevOps (oportunidades ganhas)">
        <BlockView b={s.comercial ? blockOf(home) : restricted}>
          {(d) => d.goal.target > 0
            ? <div className="grid grid-cols-2 gap-3"><Metric label="Vendas" value={d.goal.sales.toLocaleString('pt-BR')} hint={`meta ${d.goal.target.toLocaleString('pt-BR')}`} /><Metric label="Atingimento" value={pctText(d.goal.progress == null ? null : d.goal.progress * 100)} tone={d.goal.progress == null ? undefined : d.goal.progress >= 1 ? 'ok' : d.goal.progress >= 0.7 ? 'warn' : 'bad'} /></div>
            : <p className="text-sm text-muted">Sem meta de vendas cadastrada para o período.</p>}
        </BlockView>
      </Card>
      <Card title="Nível de serviço GLPI" source="Fila sincronizada do GLPI" updatedAt={planned.data?.lastSyncAt}>
        <BlockView b={s.chamados ? blockOf(planned, plannedStale, plannedOff) : restricted}>
          {(d) => (
            <div className="grid grid-cols-3 gap-3">
              <Metric label="NS (resolvidos)" value={pctText(d.kpi.serviceLevel)} hint={d.sla?.goalPct != null ? `meta ${pctText(d.sla.goalPct)}` : 'sem meta'} tone={d.kpi.serviceLevel == null || d.sla?.goalPct == null ? undefined : d.kpi.serviceLevel >= d.sla.goalPct ? 'ok' : 'bad'} />
              <Metric label="Atrasados" value={d.kpi.late} tone={d.kpi.late ? 'bad' : 'ok'} />
              <Metric label="Sem executor" value={d.kpi.unassigned} tone={d.kpi.unassigned ? 'warn' : 'ok'} />
            </div>
          )}
        </BlockView>
      </Card>
      <Card title="Decisões pendentes" action={<Link to="/gestao-mobile/decisoes" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary">Ver</Link>}>
        <div className="grid grid-cols-2 gap-3">
          <BlockView b={s.aprovacoes ? blockOf(appr) : restricted}>{(d) => <Metric label="Aprovações para você" value={d.toDecide} tone={d.toDecide ? 'warn' : 'ok'} />}</BlockView>
          <BlockView b={s.intervencoes ? blockOf(iv) : restricted}>{(d) => <Metric label="Intervenções atrasadas" value={d.counts.atrasadas} tone={d.counts.atrasadas ? 'bad' : 'ok'} />}</BlockView>
        </div>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- Resultados
export function ResultadosScreen({ boot }: { boot: Boot }) {
  const s = boot.sections;
  const goals = useQuery({ queryKey: ['gestao-mobile', 'goals'], enabled: s.resultados, retry: false, queryFn: () => api<{ items: Goal[] }>('/performance/goals?current=true') });
  const health = useQuery({ queryKey: ['gestao-mobile', 'health'], enabled: s.carteira, retry: false, queryFn: () => api<Health>('/intelligence/business-health') });
  return (
    <>
      <h1 className="px-1 text-lg font-extrabold text-ink">Resultados</h1>
      <Card title="Metas do período" source="Metas e indicadores do RevOps">
        <BlockView b={s.resultados ? blockOf(goals) : restricted}>
          {(d) => d.items.length ? (
            <ul className="divide-y divide-line">
              {d.items.slice(0, 12).map((g) => (
                <li key={g.id} className="py-3">
                  <div className="flex items-baseline justify-between gap-2"><p className="min-w-0 font-semibold text-ink">{g.title}</p><span className="num shrink-0 text-sm font-bold">{pctText(g.progress.attainment == null ? null : g.progress.attainment * 100)}</span></div>
                  <p className="text-xs text-muted">Realizado {unitText(g.progress.value, g.progress.unit)} · meta {unitText(g.target, g.progress.unit)} · {fmtDate(g.periodStart)} a {fmtDate(g.periodEnd)}{g.progress.partial ? ' · parcial' : ''}</p>
                  <div className="mt-1 h-1.5 bg-surface-2" aria-hidden><div className={toneOf(g.progress.color) === 'ok' ? 'h-full bg-success' : toneOf(g.progress.color) === 'warn' ? 'h-full bg-warning' : 'h-full bg-danger'} style={{ width: `${Math.max(0, Math.min(100, (g.progress.attainment ?? 0) * 100))}%` }} /></div>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">Nenhuma meta vigente no seu escopo.</p>}
        </BlockView>
      </Card>
      <Card title="Carteira" source="Inteligência → Saúde do negócio">
        <BlockView b={s.carteira ? blockOf(health) : restricted}>
          {(d) => <div className="grid grid-cols-2 gap-3"><Metric label="Receita recorrente" value={d.summary?.revenueCents == null ? 'N/D' : fmtBRL(d.summary.revenueCents)} /><Metric label="Margem" value={pctText(d.summary?.marginPct ?? null)} /></div>}
        </BlockView>
      </Card>
      <Card title="Previsão (forecast)">
        <p className="text-sm text-muted">Não disponível: o RevOps ainda não tem uma previsão consolidada aprovada. Nenhum número é estimado aqui.</p>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- Setores
export function SetoresScreen({ boot }: { boot: Boot }) {
  const s = boot.sections;
  const ov = useQuery({ queryKey: ['gestao-mobile', 'overview'], enabled: s.quadros, retry: false, queryFn: () => api<Overview>('/quadros/visao-geral') });
  const planned = usePlanned(s.chamados);
  return (
    <>
      <h1 className="px-1 text-lg font-extrabold text-ink">Setores</h1>
      <Card title="Quadros de tarefas" source="Visão da gestão dos quadros" action={<Link to="/quadro/gestao" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary">Abrir</Link>}>
        <BlockView b={s.quadros ? blockOf(ov) : restricted} empty="Visão dos quadros fora do seu acesso (pede gestão de departamento ou visão ampla).">
          {(d) => d.departments.length ? (
            <ul className="divide-y divide-line">
              {d.departments.map((x) => (
                <li key={x.key} className="py-3">
                  <p className="font-semibold text-ink">{x.label}</p>
                  <p className="text-xs text-text">Sprint {x.sprint ? `${pctText(x.sprint.progressPct)} concluída` : 'não aberta'} · <b className={x.overdue ? 'text-danger-text' : ''}>{x.overdue} atrasada(s)</b> · {x.blocked} bloqueada(s) · {x.pendingApprovals.length} aprovação(ões)</p>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">Nenhum departamento sob sua gestão.</p>}
        </BlockView>
        <p className="mt-2 text-xs text-faint">O Marketing não entra nesta visão do RevOps.</p>
      </Card>
      <Card title="Chamados por setor" source="Fila sincronizada do GLPI" updatedAt={planned.data?.lastSyncAt}>
        <BlockView b={s.chamados ? blockOf(planned, plannedStale, plannedOff) : restricted}>
          {(d) => d.bySector?.length ? (
            <ul className="divide-y divide-line">
              {d.bySector.map((x, i) => <li key={x.key ?? i} className="flex items-baseline justify-between gap-2 py-2.5"><span className="min-w-0 font-semibold text-ink">{x.label ?? x.name ?? 'Setor'}</span><span className="num shrink-0 text-sm">{x.open ?? 'N/D'} abertos · <b className={x.late ? 'text-danger-text' : ''}>{x.late ?? 'N/D'} atrasados</b> · NS {pctText(x.serviceLevel ?? null)}</span></li>)}
            </ul>
          ) : <p className="text-sm text-muted">Sem divisão por setor nesta fila.</p>}
        </BlockView>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- Decisões
export function DecisoesScreen({ boot }: { boot: Boot }) {
  const s = boot.sections;
  const appr = useApprovals(s.aprovacoes);
  const iv = useInterventions(s.intervencoes);
  return (
    <>
      <h1 className="px-1 text-lg font-extrabold text-ink">Decisões</h1>
      <Card title="Aprovações comerciais" source="Aprovações do RevOps">
        <BlockView b={s.aprovacoes ? blockOf(appr) : restricted}>
          {(d) => d.items.length ? (
            <ul className="divide-y divide-line">
              {d.items.map((a) => (
                <li key={a.id}>
                  <Link to={`/opportunities/${a.oppId}/aprovacao`} className="block min-h-11 py-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">#{a.code} · alçada {a.requiredLabel}{a.exceptional ? ' · excepcional' : ''}</p>
                    <p className="font-semibold text-ink">{a.title}</p>
                    <p className="text-xs text-text">{a.contactName} · pedido por {a.requesterName} · {fmtRelative(a.createdAt)} · {fmtBRL(a.proposedMonthlyCents)}/mês</p>
                    <p className="mt-1 text-xs font-semibold text-primary">{a.canDecide ? 'Abrir análise e decidir' : 'Ver (aguarda outra alçada)'}</p>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">Nenhuma aprovação aguardando.</p>}
        </BlockView>
        <p className="mt-2 text-xs text-faint">A decisão é tomada na tela da análise econômica, que mostra as mudanças desde o pedido e registra a alçada e a auditoria.</p>
      </Card>
      <Card title="Intervenções em metas" source="Acompanhamento de times" action={<Link to="/times/acompanhamento?aba=intervencoes" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary">Abrir</Link>}>
        <BlockView b={s.intervencoes ? blockOf(iv) : restricted}>
          {(d) => d.items.length ? (
            <ul className="divide-y divide-line">
              {[...d.items].sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.dueOn.localeCompare(b.dueOn)).slice(0, 15).map((i) => (
                <li key={i.id} className="py-3">
                  <p className="font-semibold text-ink">{i.goalTitle}</p>
                  <p className="text-xs text-text">{INTERVENTION_STATUS_LABELS[i.status]} · {i.ownerName} · <span className={i.overdue ? 'font-bold text-danger-text' : ''}>prazo {fmtDate(i.dueOn)}{i.overdue ? ' (vencido)' : ''}</span>{i.escalationLevel ? ` · escalada ${i.escalationLevel}×` : ''}</p>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">Nenhuma intervenção aberta.</p>}
        </BlockView>
      </Card>
    </>
  );
}


