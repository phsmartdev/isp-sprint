import { MeasurementTab } from '../features/measurement/MeasurementTab';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, MapPin, Phone, RefreshCw, UserRound } from 'lucide-react';
import { TIER_LABELS, ixcDocumentVariants, type CustomerLifecycle, type Segment, type Tier } from '@isp/domain';
import { api, ApiError, qs } from '../lib/api';
import { fmtBRL, fmtDate, fmtDateTime, fmtRelative } from '../lib/format';
import type { Activity, LookupField, Opportunity, Paged } from '../lib/types';
import { CustomFieldsEditor, type CustomValues } from '../features/DealFields';
import { useToast } from '../components/ui/overlay';
import { useAuth } from '../auth/AuthProvider';
import { Account360 } from '../features/cs/Account360';
import { AccountTasks } from '../features/cs/AccountTasks';
import { AccountPresentationViewer, ContractsHealth, useAccountPresentation } from '../features/cs/AccountPresentation';
import { AddToAbmButton } from '../features/abm/shared';
import { AccountEvolution } from '../features/account/AccountEvolution';
import { Avatar, Breadcrumb, Button, Chip, EmptyState, ErrorState, Input, LoadingRows, Notice, Tabs } from '../components/ui/primitives';
import { StakeholdersPanel } from '../features/abm/stakeholders';
import { AccountGifts } from '../features/gifts/AccountGifts';
import { AccountRelationsPanel } from '../features/accounts/AccountRelations';
import { AccountJourneys } from '../features/cs/AccountJourneys';
import { LifecycleChip, StageChip, productLabel } from '../components/badges';
import { ActivityRow } from '../features/ActivityRow';
import { ClassificationSection } from '../features/Classification';
import { AccountContracts } from '../features/contracts/AccountContracts';
import { IxcFinance, IxcOrders, IxcTickets } from '../features/ixc/IxcPanels';
import { GlpiTicketsPanel } from '../features/GlpiTickets';
import { GlpiEntityPanel } from '../features/GlpiEntityPanel';
import { EntitySupport } from '../features/support/EntitySupport';
import { AccountEditButtons } from '../features/accounts/AccountEdit';
import { AccountAddresses, InlineAccountField } from '../features/accounts/SummaryFields';

type Detail = {
  id: string;
  name: string;
  document: string | null;
  contactSource: string;
  phone: string | null;
  email: string | null;
  segment: Segment;
  city: string | null;
  nature?: 'publica' | 'privada' | null;
  isProvisional: boolean;
  custom: CustomValues;
  createdAt: string;
  ownerId: string | null;
  ownerName: string | null;
  customerId: string | null;
  lifecycle: CustomerLifecycle;
  sourceSystem: string | null;
  externalId: string | null;
  contractStart: string | null;
  nextDueOn: string | null;
  planName: string | null;
  planLine: string | null;
  planPriceCents: number | null;
  externalIds: { system: string; externalId: string }[];
  addresses: { id: string; street: string | null; number: string | null; district: string | null; city: string | null; state: string | null; validFrom: string; validTo: string | null }[];
  freshness: { ingestedAt: string; stale: boolean } | null;
  opportunities: Opportunity[];
  /** Tier pelo valor anual consolidado (ACV) e Score IPC, calculados pelo Sucesso do Cliente. null = ainda não é conta (sem venda ganha nem contrato). */
  strategic: null | {
    tier: Tier | null; acvCents: number | null; ownAcvCents: number | null; groupContacts: number;
    acvParts: { recorrente: number; medicao: number; frequente: number; semContrato: number } | null;
    acvExcluded: { count: number; cents: number } | null; classKey: string | null;
    provisioned?: { totalCents: number; consumedCents: number } | null; committed?: { year: number; cents: number; consumedCents: number } | null; objects?: string[];
    ipc: { total: number | null; partial: number; pending: number }; computedAt: string;
  };
};

const TIER_TONE: Record<Tier, 'neutral' | 'blue' | 'green'> = { small: 'neutral', middle: 'blue', large: 'green' };

/** CNPJ/CPF da conta no Resumo, com edição (conta vinda de integração mantém o da origem). */
function DocumentField({ c }: { c: Detail }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAuth();
  const [edit, setEdit] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api<{ document: string | null }>(`/contacts/${c.id}/document`, { method: 'PATCH', body: { document: edit?.trim() || null } }),
    onSuccess: () => { setEdit(null); void qc.invalidateQueries({ queryKey: ['contact', c.id] }); void qc.invalidateQueries({ queryKey: ['ixc'] }); toast({ tone: 'success', message: 'CNPJ/CPF salvo' }); },
    onError: (e) => toast({ tone: 'error', message: e instanceof ApiError ? e.problem.detail ?? e.message : (e as Error).message }),
  });
  const editable = c.contactSource === 'crm' && can('clientes');
  const shown = c.document ? ixcDocumentVariants(c.document)[0] ?? c.document : null;
  return (
    <div>
      <dt className="text-sm text-muted"><label htmlFor="ct-doc">CNPJ/CPF</label></dt>
      {edit === null ? (
        <dd className="num flex items-center gap-2 text-ink">{shown ?? <span className="text-muted">Não informado</span>}{editable && <button type="button" className="text-sm font-semibold text-primary hover:underline" onClick={() => setEdit(c.document ?? '')}>{c.document ? 'Editar' : 'Informar'}</button>}</dd>
      ) : (
        <dd className="mt-1 flex flex-wrap items-center gap-2">
          <Input id="ct-doc" inputMode="numeric" className="h-9 w-48" value={edit} placeholder="00.000.000/0000-00" onChange={(e) => setEdit(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save.mutate()} />
          <Button size="sm" variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Salvar</Button>
          <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>Cancelar</Button>
        </dd>
      )}
    </div>
  );
}

/** Tier, valor anual consolidado e IPC no resumo da conta, ao lado da classe estratégica. */
function StrategicSummary({ st }: { st: NonNullable<Detail['strategic']> }) {
  const p = st.acvParts;
  const parts = p ? [['Recorrente', p.recorrente], ['Medição', p.medicao], ['Frequente', p.frequente], ['Ganha sem contrato', p.semContrato]].filter(([, v]) => (v as number) > 0) as [string, number][] : [];
  return (
    <section aria-labelledby="tier-h" className="mb-5 border-b border-line pb-5">
      <h2 id="tier-h" className="mb-3 font-bold text-ink">Tier e potencial da conta</h2>
      <dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
        <div><dt className="text-sm text-muted">Tier</dt><dd className="mt-0.5">{st.tier ? <Chip tone={TIER_TONE[st.tier]}>{TIER_LABELS[st.tier]}</Chip> : '—'}</dd></div>
        <div>
          <dt className="text-sm text-muted">Valor anual consolidado (ACV)</dt>
          <dd className="num font-semibold text-ink">{fmtBRL(st.acvCents)}<span className="font-normal text-muted">/ano</span></dd>
          {st.committed && <dd className="text-xs text-muted">Empenhado em {st.committed.year} (base do ACV): <span className="num font-semibold text-text">{fmtBRL(st.committed.cents)}</span> · consumido <span className="num font-semibold text-text">{fmtBRL(st.committed.consumedCents)}</span> ({st.committed.cents ? Math.round((st.committed.consumedCents / st.committed.cents) * 100) : 0}%)</dd>}
          {st.provisioned && <dd className="text-xs text-muted">Produtos provisionados nos contratos: <span className="num font-semibold text-text">{fmtBRL(st.provisioned.totalCents)}</span> · consumido <span className="num font-semibold text-text">{fmtBRL(st.provisioned.consumedCents)}</span> ({st.provisioned.totalCents ? Math.round((st.provisioned.consumedCents / st.provisioned.totalCents) * 100) : 0}%)</dd>}
          {st.groupContacts > 1 && <dd className="text-xs text-muted">Grupo econômico: {st.groupContacts} contas somadas</dd>}
        </div>
        <div>
          <dt className="text-sm text-muted">Composição</dt>
          <dd className="text-sm text-ink">{parts.length ? parts.map(([l, v]) => <span key={l} className="mr-3 inline-block">{l} <span className="num font-semibold">{fmtBRL(v)}</span></span>) : '—'}</dd>
          {!!st.acvExcluded?.count && <dd className="text-xs text-muted">Fora da soma: {st.acvExcluded.count} oportunidade(s) de consumo de medição (<span className="num">{fmtBRL(st.acvExcluded.cents)}</span>), já previstas no contrato.</dd>}
        </div>
        <div>
          <dt className="text-sm text-muted">Score IPC</dt>
          <dd className="num font-semibold text-ink">{st.ipc.total !== null ? `${st.ipc.total} de 100` : `${st.ipc.partial} parcial`}</dd>
          {st.ipc.total === null && st.ipc.pending > 0 && <dd className="text-xs text-muted">{st.ipc.pending} critério(s) a avaliar no Sucesso do Cliente</dd>}
        </div>
      </dl>
      <p className="mt-3 text-xs text-muted">Tier pelo valor anual dos produtos lançados nos contratos (anualizado pela vigência; contrato sem produtos vale pelo cadastro). Small até R$ 120 mil/ano · Middle de R$ 120 mil a R$ 500 mil · Large acima de R$ 500 mil. Calculado em {fmtDateTime(st.computedAt)}.</p>
    </section>
  );
}

function CustomerCustomFields({ contactId, initial }: { contactId: string; initial: CustomValues }) {
  const qc = useQueryClient();
  const toast = useToast();
  const fq = useQuery({ queryKey: ['customer-fields'], queryFn: () => api<{ items: LookupField[] }>('/customer-fields'), staleTime: 60_000 });
  const [vals, setVals] = useState<CustomValues>(initial ?? {});
  const [dirty, setDirty] = useState<Record<string, true>>({});
  const save = useMutation({
    mutationFn: () => api<{ custom: CustomValues }>(`/contacts/${contactId}/custom`, { method: 'PATCH', body: { custom: Object.fromEntries(Object.keys(dirty).map((k) => [k, vals[k] ?? null])) } }),
    onSuccess: (r) => { setVals(r.custom); setDirty({}); qc.invalidateQueries({ queryKey: ['contact', contactId] }); toast({ tone: 'success', message: 'Campos salvos' }); },
    onError: (e) => toast({ tone: 'error', message: e instanceof ApiError ? e.problem.detail ?? e.message : (e as Error).message }),
  });
  const fields = fq.data?.items ?? [];
  if (!fields.length) return null;
  const missing = fields.some((f) => f.required && (vals[f.key] === undefined || vals[f.key] === null || vals[f.key] === ''));
  return (
    <section className="mt-6 border-t border-line pt-5" aria-labelledby="cust-cf">
      <h2 id="cust-cf" className="mb-3 font-bold text-ink">Campos personalizados</h2>
      <CustomFieldsEditor fields={fields} value={vals} idPrefix="cust-cf" onChange={(k, v) => { setVals((x) => ({ ...x, [k]: v })); setDirty((d) => ({ ...d, [k]: true })); }} />
      <div className="mt-3 flex items-center gap-3">
        <Button variant="primary" disabled={!Object.keys(dirty).length} loading={save.isPending} onClick={() => save.mutate()}>Salvar campos</Button>
        {missing && <span className="text-sm text-warning">Há campos obrigatórios em branco.</span>}
      </div>
    </section>
  );
}

const FUTURE_TABS: Record<string, string> = {};

/**
 * Ficha da conta em dois contextos (06/12/2026):
 * - Comercial (/customers/:id): Resumo, Oportunidades, Contratos, Medição, Evolução, Atendimento/OS, Stakeholders,
 *   Contas relacionadas e Comentários e apoio.
 * - Sucesso do Cliente (/sucesso/contas/:id): Resumo (a visão 360° do CS, com o andamento e a saúde dos contratos e as
 *   tarefas da conta), Contratos, Medição, Evolução, Financeiro, Atendimento/OS, Stakeholders, Contas relacionadas,
 *   Brindes e Comentários.
 */
export function CustomerDetailPage({ area = 'comercial' }: { area?: 'comercial' | 'cs' }) {
  const { id = '' } = useParams();
  // link antigo da aba Sucesso do Cliente na ficha comercial → a conta no Sucesso do Cliente
  if (area === 'comercial' && new URLSearchParams(window.location.search).get('t') === 'sucesso') return <Navigate to={`/sucesso/contas/${id}`} replace />;
  return <CustomerDetail key={`${area}-${id}`} id={id} area={area} />;
}

function CustomerDetail({ id, area }: { id: string; area: 'comercial' | 'cs' }) {
  const { can, feature, action, me } = useAuth();
  // a conta é da empresa (todos leem); alterar segue o nível: no Próprio, só a do próprio responsável
  const mayEdit = (c: { ownerId: string | null }) => can('clientes', 'equipe') || (can('clientes') && c.ownerId === me?.user.id);
  const nav = useNavigate();
  const [tab, setTab] = useState(() => new URLSearchParams(window.location.search).get('t') ?? 'resumo');
  const [presenting, setPresenting] = useState(false);
  const cs = area === 'cs';
  const q = useQuery({ queryKey: ['contact', id], queryFn: () => api<Detail>(`/contacts/${id}`) });
  const acts = useQuery({
    queryKey: ['activities', 'contact', id],
    enabled: can('atividades'),
    queryFn: () => api<Paged<Activity>>(`/activities${qs({ contactId: id, status: 'todas', scope: can('atividades', 'equipe') ? 'equipe' : 'minhas' })}`),
  });
  if (q.isLoading) return <div className="card"><LoadingRows rows={8} /></div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const c = q.data!;
  const open = c.opportunities.filter((o) => o.stage !== 'ganha' && o.stage !== 'perdida');
  const fict = c.sourceSystem === 'seed_ficticio';

  return (
    <div className="w-full">
      <Breadcrumb items={cs ? [{ label: 'Sucesso do Cliente', to: '/sucesso' }, { label: 'Funil', to: '/sucesso/funil' }, { label: c.name }] : [{ label: 'Contas', to: '/customers' }, { label: c.name }]} />
      {presenting && <AccountPresentationViewer contactId={c.id} onClose={() => setPresenting(false)} />}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <span className="flex h-14 w-14 items-center justify-center rounded-circle bg-primary-soft text-primary"><UserRound className="h-7 w-7" /></span>
          <div>
            <h1 className="text-xl font-extrabold text-ink">{c.name}</h1>
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <LifecycleChip s={c.lifecycle} />
              <span>{productLabel(c.segment)}</span>
              {c.externalIds.map((e) => <span key={e.system + e.externalId} className="num">{e.system === 'seed_ficticio' ? 'Código (fictício)' : e.system}: {e.externalId}</span>)}
              {c.isProvisional && <span>Contato provisório</span>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {cs ? <Link to={`/customers/${c.id}`} className="text-sm font-semibold text-primary hover:underline">Ver no Comercial</Link>
            : feature('crm.sucesso_cliente') && <Link to={`/sucesso/contas/${c.id}`} className="text-sm font-semibold text-primary hover:underline">Ver no Sucesso do Cliente</Link>}
          {mayEdit(c) && <AccountEditButtons account={c} />}
          {feature('marketing.abm') && <AddToAbmButton contactId={id} contactName={c.name} />}
          {!cs && can('oportunidades') && <Button variant="primary" size="lg" onClick={() => nav('/opportunities/new')}>+ Nova oportunidade</Button>}
          {cs && <Button variant="primary" size="lg" onClick={() => setPresenting(true)}>Apresentar contratos</Button>}
        </div>
      </div>
      {c.freshness?.stale && (
        <div className="mb-4">
          <Notice tone="warning"><span className="inline-flex items-center gap-1"><RefreshCw className="h-3.5 w-3.5" aria-hidden />Dados desatualizados: última sincronização {fmtRelative(c.freshness.ingestedAt)}. Confirme no sistema de origem antes de decidir.</span></Notice>
        </div>
      )}
      {c.lifecycle !== 'prospect' && open.length === 0 && (
        <div className="mb-4"><Notice>Cliente existente. Antes de nova contratação, confira os contratos ativos no IXC — a aba Contratos será preenchida na Fase 3.</Notice></div>
      )}
      <div className="card">
        <div className="px-5 pt-2">
          <Tabs label={cs ? 'Conta no Sucesso do Cliente' : 'Ficha do cliente'} value={tab} onChange={setTab} tabs={cs ? [
            { key: 'resumo', label: 'Resumo' },
            ...(can('contratos') ? [{ key: 'contratos', label: 'Contratos' }, { key: 'medicao', label: 'Medição' }] : []),
            { key: 'jornada', label: 'Jornada' },
            { key: 'evolucao', label: 'Evolução' },
            ...(feature('crm.conta_financeiro') ? [{ key: 'financeiro', label: 'Financeiro' }] : []),
            { key: 'atendimentos', label: 'Atendimento/OS' },
            { key: 'stakeholders', label: 'Stakeholders' }, { key: 'relacoes', label: 'Contas relacionadas' },
            ...(feature('crm.conta_brindes') ? [{ key: 'brindes', label: 'Brindes' }] : []),
            { key: 'apoio', label: 'Comentários' },
          ] : [
            { key: 'resumo', label: 'Resumo' },
            ...(can('oportunidades') ? [{ key: 'oportunidades', label: 'Oportunidades', count: c.opportunities.length }] : []),
            ...(can('contratos') ? [{ key: 'contratos', label: 'Contratos' }, { key: 'medicao', label: 'Medição' }] : []),
            ...(feature('crm.sucesso_cliente') ? [{ key: 'jornada', label: 'Jornada' }] : []),
            { key: 'evolucao', label: 'Evolução' },
            { key: 'atendimentos', label: 'Atendimento/OS' },
            { key: 'stakeholders', label: 'Stakeholders' }, { key: 'relacoes', label: 'Contas relacionadas' },
            { key: 'apoio', label: 'Comentários e apoio' },
          ]} />
        </div>
        <div className="p-5" role="tabpanel">
          {cs && tab === 'resumo' && <CsSummary contactId={c.id} onPresent={() => setPresenting(true)} />}
          {!cs && tab === 'resumo' && c.strategic && <StrategicSummary st={c.strategic} />}
          {!cs && tab === 'resumo' && (
            <dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
              <DocumentField c={c} />
              <InlineAccountField contactId={c.id} field="phone" label="Telefone" type="tel" value={c.phone} editable={can('clientes')} icon={<Phone className="h-4 w-4 text-success" aria-hidden />} />
              <InlineAccountField contactId={c.id} field="email" label="E-mail" type="email" value={c.email} editable={can('clientes')} icon={<Mail className="h-4 w-4 text-primary" aria-hidden />} />
              <InlineAccountField contactId={c.id} field="city" label="Cidade" value={c.city} editable={can('clientes')} icon={<MapPin className="h-4 w-4 text-purple" aria-hidden />} />
              <div><dt className="text-sm text-muted">{c.strategic?.objects?.length ? 'Plano (objeto do contrato)' : 'Plano'}</dt>{c.strategic?.objects?.length ? <dd className="text-ink">{c.strategic.objects.map((o) => <span key={o} className="block">{o}</span>)}</dd> : <dd className="text-ink">{c.planName ? `${c.planName}${c.planLine ? ` · ${c.planLine}` : ''}` : '—'}{c.planPriceCents !== null && <span className="num text-sm text-muted"> · {fmtBRL(c.planPriceCents)}/mês</span>}</dd>}</div>
              <div><dt className="text-sm text-muted">Início do contrato</dt><dd className="num text-ink">{fmtDate(c.contractStart)}{fict && c.contractStart && <span className="text-xs text-muted"> (fictício)</span>}</dd></div>
              <div><dt className="text-sm text-muted">Próximo vencimento</dt><dd className="num text-ink">{fmtDate(c.nextDueOn)}</dd></div>
              <div><dt className="text-sm text-muted">Responsável</dt><dd className="flex items-center gap-2 text-ink">{c.ownerName ? <><Avatar name={c.ownerName} userId={c.ownerId} size={22} />{c.ownerName}</> : 'Sem responsável'}</dd></div>
              <div><dt className="text-sm text-muted">Cadastro no CRM</dt><dd className="num text-ink">{fmtDate(c.createdAt)}</dd></div>
              <div><dt className="text-sm text-muted">Fonte do cadastro</dt><dd className="text-ink">{fict ? 'Dados fictícios de demonstração' : c.sourceSystem ?? 'CRM'}{c.freshness && <span className="text-sm text-muted"> · sincronizado {fmtDateTime(c.freshness.ingestedAt)}</span>}</dd></div>
              <AccountAddresses contactId={c.id} addresses={c.addresses} editable={can('clientes')} />
            </dl>
          )}
          {tab === 'contratos' && <AccountContracts contactId={c.id} />}
          {tab === 'medicao' && <MeasurementTab contactId={c.id} />}
          {tab === 'evolucao' && <AccountEvolution contactId={c.id} />}
          {!cs && tab === 'resumo' && <ClassificationSection contactId={c.id} />}
          {!cs && tab === 'resumo' && <CustomerCustomFields key={c.id} contactId={c.id} initial={c.custom} />}
          {!cs && tab === 'resumo' && can('atividades') && !!acts.data?.items.length && (
            <section className="mt-6 border-t border-line pt-5" aria-label="Últimas interações">
              <h2 className="mb-2 font-bold text-ink">Últimas interações</h2>
              <ul className="divide-y divide-line">{acts.data.items.slice(0, 5).map((a) => <ActivityRow key={a.id} a={a} showOwner compact />)}</ul>
            </section>
          )}
          {!cs && tab === 'oportunidades' && (c.opportunities.length === 0 ? <EmptyState title="Nenhuma oportunidade visível" /> : (
            <ul className="divide-y divide-line">
              {c.opportunities.map((o) => (
                <li key={o.id}>
                  <Link to={`/opportunities/${o.id}`} className="flex flex-wrap items-center justify-between gap-2 px-2 py-3 hover:bg-surface-2">
                    <span><span className="block font-semibold text-ink">{o.planName ?? o.title}</span><span className="num block text-sm text-muted">OP-{o.code} · {o.ownerName} · {fmtDate(o.createdAt)}</span></span>
                    <span className="flex items-center gap-3"><span className="num text-sm font-bold text-ink">{fmtBRL(o.valueCents)}</span><StageChip stage={o.stage} /></span>
                  </Link>
                </li>
              ))}
            </ul>
          ))}
          {cs && tab === 'financeiro' && feature('crm.conta_financeiro') && (action('ver_financeiro') ? <IxcFinance contactId={c.id} /> : <EmptyState title="Sem acesso aos valores financeiros" description="Seu perfil não vê valores financeiros. Fale com a administração." />)}
          {tab === 'atendimentos' && (
            <div className="space-y-6">
              <section aria-label="Atendimentos do IXC"><h3 className="mb-2 font-bold text-ink">Atendimentos do IXC</h3><IxcTickets contactId={c.id} /></section>
              <section aria-label="Ordens de serviço do IXC"><h3 className="mb-2 font-bold text-ink">Ordens de serviço do IXC</h3><IxcOrders contactId={c.id} /></section>
              <GlpiEntityPanel contactId={c.id} canEdit={mayEdit(c)} />
              <GlpiTicketsPanel origin={{ kind: 'conta', id: c.id }} listQuery={`contactId=${c.id}`} contactName={c.name}
                intro="Chamados do GLPI desta conta: os abertos aqui e os das oportunidades dela. Situação e retornos voltam sozinhos."
                empty="Abra um chamado para o suporte ou para a equipe técnica, já na entidade do cliente (ou interno)." />
            </div>
          )}
          {tab === 'stakeholders' && <StakeholdersPanel contactId={c.id} />}
          {cs && tab === 'brindes' && feature('crm.conta_brindes') && <AccountGifts contactId={c.id} name={c.name} />}
          {tab === 'relacoes' && <AccountRelationsPanel contactId={c.id} />}
          {tab === 'jornada' && <AccountJourneys contactId={c.id} />}
          {tab === 'apoio' && <EntitySupport entityType="conta" entityId={c.id} />}
          {FUTURE_TABS[tab] && <EmptyState title="Ainda sem dados" description={FUTURE_TABS[tab]} />}
        </div>
      </div>
    </div>
  );
}

/** Resumo da conta no Sucesso do Cliente: andamento e saúde dos contratos, tarefas da conta e a visão 360° do CS. */
function CsSummary({ contactId, onPresent }: { contactId: string; onPresent: () => void }) {
  const p = useAccountPresentation(contactId);
  return (
    <div className="space-y-4">
      <ContractsHealth contactId={contactId} onPresent={onPresent} />
      <AccountTasks contactId={contactId} cardId={p.data?.account.card?.id ?? null} />
      <Account360 contactId={contactId} />
    </div>
  );
}
