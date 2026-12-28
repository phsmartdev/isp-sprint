/** Configurações → Módulos e liberação → Contratos: abas por perfil, liberação por usuário, Painel, comunicação (canais por tipo), prazos, e-mails, assuntos e ofício. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp } from 'lucide-react';
import {
  CONTRACT_COMM_GROUPS, CONTRACT_COMM_LABELS, CONTRACT_TABS, CONTRACT_TAB_LABELS, DASHBOARD_SECTION_LABELS, NOTICE_CHANNELS, NOTICE_CHANNEL_HINTS, NOTICE_CHANNEL_LABELS, PROFILE_KEYS, PROFILE_LABELS,
  commChannelsAllowed, type ContractCommConfig, type ContractCommType, type ContractTab, type DashboardConfig, type NoticeChannel,
} from '@isp/domain';
import { api } from '../../lib/api';
import { Button, ErrorState, FormField, Input, LoadingRows, Notice, Select, Textarea } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/overlay';
import { errMsg } from '../../features/contracts/shared';
import { UserContractAccess, type ContractViewAdmin } from '../../features/contracts/UserAccess';

type S = {
  renewalAlertDays: number; closureNoticeDays: number; closureFinalDays: number; guaranteeAlertDays: number; adjustmentAlertDays: number;
  provisioningSlaDays: number; implantationSlaDays: number; signatureSlaDays: number;
  ccEmail: string; financeEmail: string | null; deliveryEmail: string | null; renewalSubject: string; closureSubject: string; oficioTemplate: string; oficioTemplateId: string | null; dailyDigest: boolean;
};
const DAYS: [keyof S, string, string][] = [
  ['renewalAlertDays', 'Alerta de renovação (dias antes do término)', 'Abre a renovação e cria tarefas para Inteligência Comercial.'],
  ['closureNoticeDays', 'Primeiro aviso de encerramento (dias)', 'E-mail para Comercial e Financeiro.'],
  ['closureFinalDays', 'Segundo aviso de encerramento (dias)', 'Validação com Sucesso do Cliente e tarefas de desmobilização e faturamento final.'],
  ['guaranteeAlertDays', 'Vencimento da garantia (dias antes)', ''],
  ['adjustmentAlertDays', 'Reajuste (dias antes da data-base)', ''],
  ['provisioningSlaDays', 'Prazo do provisionamento (dias)', 'Depois disso, o Financeiro recebe alerta.'],
  ['implantationSlaDays', 'Prazo da implantação (dias)', 'Até a ativação técnica.'],
  ['signatureSlaDays', 'Prazo das assinaturas (dias)', ''],
];
const VARS = ['cidade', 'data_hoje', 'data_extenso', 'data_mes_ano', 'data_mes_abrev', 'data_local', 'oficio_numero', 'cliente.nome', 'cliente.documento', 'cliente.endereco', 'contrato.numero', 'contrato.objeto', 'contrato.inicio', 'contrato.termino', 'contrato.valor_mensal', 'contrato.valor_global', 'contrato.orgao', 'contrato.processo', 'renovacao.meses', 'responsavel.nome', 'empresa.nome'];

export function AdminContractSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'contract-settings'], queryFn: () => api<S>('/admin/contract-settings') });
  const tpls = useQuery({ queryKey: ['admin', 'proposal-templates', 'contrato'], queryFn: () => api<{ items: { id: string; name: string }[] }>('/admin/proposal-templates?purpose=contrato') });
  const [f, setF] = useState<S | null>(null);
  useEffect(() => { if (q.data && !f) setF(q.data); }, [q.data, f]);
  const runAlerts = useMutation({
    mutationFn: () => api<{ created?: number; contractAlerts?: number }>('/contracts/alerts/run', { method: 'POST' }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['contracts'] }); toast({ tone: 'success', message: `Monitoramento rodado${typeof r.contractAlerts === 'number' ? `: ${r.contractAlerts} alerta(s) novo(s)` : ''}` }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const save = useMutation({ mutationFn: () => api('/admin/contract-settings', { method: 'PUT', body: { ...f, financeEmail: f!.financeEmail || null, deliveryEmail: f!.deliveryEmail || null } }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['admin', 'contract-settings'] }); toast({ tone: 'success', message: 'Parâmetros de contratos salvos' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!f) return <div className="card"><LoadingRows /></div>;
  const set = (p: Partial<S>) => setF({ ...f, ...p });
  return (
    <div className="space-y-4">
      <ContractViewSettings />
      <section className="card p-5" aria-label="Liberação por usuário">
        <h2 className="text-lg font-bold text-ink">Liberação por usuário</h2>
        <p className="mb-4 max-w-3xl text-sm text-muted">Libere ou retire cada subitem do menu para uma pessoa e escolha as informações do Painel dela (inclusive Relatórios e Comunicações). Sem liberação própria, vale a regra por perfil e o Painel da empresa. Também abre pelo botão “Liberação por usuário” no Painel.</p>
        <UserContractAccess />
      </section>
      <ContractCommSettings />
      <ZenithLists />
      <section className="card p-5">
        <h2 className="text-lg font-bold text-ink">Contratos</h2>
        <p className="mb-4 max-w-3xl text-sm text-muted">Prazos dos alertas automáticos, destinatários e textos. Quem recebe as tarefas de cada etapa sai dos <Link className="link" to="/settings/users">setores dos usuários</Link> (Comercial, Inteligência Comercial, Financeiro, Jurídico, Sucesso do Cliente, Diretoria, Administração e Implantação).</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {DAYS.map(([k, label, hint]) => <FormField key={k} label={label} htmlFor={`cs-${k}`} hint={hint || undefined}><Input id={`cs-${k}`} inputMode="numeric" value={String(f[k])} onChange={(e) => set({ [k]: Number(e.target.value.replace(/\D/g, '')) || 0 } as Partial<S>)} /></FormField>)}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <Button loading={runAlerts.isPending} onClick={() => runAlerts.mutate()}>Rodar monitoramento agora</Button>
          <p className="text-sm text-muted">A rotina diária roda sozinha às 7h. Use aqui depois de mudar os prazos ou corrigir datas de contratos.</p>
        </div>
      </section>
      <section className="card p-5">
        <h2 className="mb-3 text-md font-bold text-ink">E-mails</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <FormField label="Cópia dos ofícios" htmlFor="cs-cc"><Input id="cs-cc" type="email" value={f.ccEmail} onChange={(e) => set({ ccEmail: e.target.value })} /></FormField>
          <FormField label="E-mail do Financeiro" htmlFor="cs-fin" hint="Em branco: usuários do setor Financeiro."><Input id="cs-fin" type="email" value={f.financeEmail ?? ''} onChange={(e) => set({ financeEmail: e.target.value })} /></FormField>
          <FormField label="E-mail da implantação e entrega" htmlFor="cs-del" hint="Em branco: usuários do setor Implantação."><Input id="cs-del" type="email" value={f.deliveryEmail ?? ''} onChange={(e) => set({ deliveryEmail: e.target.value })} /></FormField>
          <FormField label="Assunto do ofício de renovação" htmlFor="cs-rs" className="md:col-span-3" hint="[Nº] e [Nome] viram o número do contrato e o cliente."><Input id="cs-rs" value={f.renewalSubject} onChange={(e) => set({ renewalSubject: e.target.value })} /></FormField>
          <FormField label="Assunto do aviso de encerramento" htmlFor="cs-cs" className="md:col-span-3"><Input id="cs-cs" value={f.closureSubject} onChange={(e) => set({ closureSubject: e.target.value })} /></FormField>
        </div>
      </section>
      <section className="card p-5">
        <h2 className="mb-1 text-md font-bold text-ink">Ofício de renovação</h2>
        <p className="mb-3 max-w-3xl text-sm text-muted">Texto do ofício com variáveis. Para usar o papel timbrado institucional, crie um modelo em <Link className="link" to="/settings/modelos?aba=contratos">Modelos de contrato</Link> com a arte e um campo {'{{oficio.corpo}}'} e escolha abaixo.</p>
        <FormField label="Modelo institucional (papel timbrado)" htmlFor="cs-tpl" className="mb-3 max-w-md">
          <Select id="cs-tpl" value={f.oficioTemplateId ?? ''} onChange={(e) => set({ oficioTemplateId: e.target.value || null })}><option value="">Sem arte (PDF simples com o nome da empresa)</option>{tpls.data?.items.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
        </FormField>
        <FormField label="Texto do ofício" htmlFor="cs-of"><Textarea id="cs-of" className="min-h-[320px] font-mono text-sm" value={f.oficioTemplate} onChange={(e) => set({ oficioTemplate: e.target.value })} /></FormField>
        <p className="mt-2 text-xs text-muted">Variáveis: {VARS.map((v) => `{{${v}}}`).join(' ')}</p>
      </section>
      <Notice>A integração automática com o ERP não está configurada: as etapas de ERP viram tarefas e pedem o código informado por uma pessoa.</Notice>
      <div className="flex justify-end"><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Salvar parâmetros</Button></div>
    </div>
  );
}

type View = ContractViewAdmin;

/** Cada aba da Gestão de Contratos é uma permissão por perfil; e a ordem e as seções do Painel. Salvos juntos, com auditoria. */
function ContractViewSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'contract-view'], queryFn: () => api<View>('/admin/contract-view') });
  const [v, setV] = useState<View | null>(null);
  useEffect(() => { if (q.data && !v) setV(q.data); }, [q.data, v]);
  const save = useMutation({
    mutationFn: () => api<View>('/admin/contract-view', { method: 'PUT', body: { tabAccess: v!.tabAccess, dashboard: v!.dashboard } }),
    onSuccess: (r) => { setV(r); qc.setQueryData(['admin', 'contract-view'], r); void qc.invalidateQueries({ queryKey: ['contracts', 'view'] }); toast({ tone: 'success', message: 'Abas e painel salvos' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!v) return <div className="card"><LoadingRows rows={4} /></div>;
  const denied = (p: string) => v.tabAccess[p] ?? [];
  const toggleTab = (p: string, t: ContractTab, on: boolean) => setV({ ...v, tabAccess: { ...v.tabAccess, [p]: on ? denied(p).filter((x) => x !== t) : [...denied(p), t] } });
  const dash = v.dashboard;
  const setDash = (p: Partial<DashboardConfig>) => setV({ ...v, dashboard: { ...dash, ...p } });
  const move = (i: number, by: -1 | 1) => { const o = [...dash.order]; [o[i], o[i + by]] = [o[i + by]!, o[i]!]; setDash({ order: o }); };
  const pick = (x: View | undefined) => (x ? { tabAccess: x.tabAccess, dashboard: x.dashboard } : null);
  const changed = JSON.stringify(pick(v)) !== JSON.stringify(pick(q.data));
  const saveBar = (
    <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
      {changed && <span className="mr-auto text-sm font-semibold text-[#C2610C]">Alterações não salvas</span>}
      {changed && <Button onClick={() => setV({ ...v, tabAccess: q.data!.tabAccess, dashboard: q.data!.dashboard })}>Desfazer</Button>}
      <Button variant="primary" disabled={!changed} loading={save.isPending} onClick={() => save.mutate()}>Salvar abas e painel</Button>
    </div>
  );
  return (
    <>
      <section className="card p-5" aria-label="Abas por perfil">
        <h2 className="text-lg font-bold text-ink">Abas da Gestão de Contratos por perfil</h2>
        <p className="mb-3 max-w-3xl text-sm text-muted">Cada aba é uma permissão. Quem tem mais de um perfil vê a aba se qualquer um deles liberar. Vale para todos os perfis, inclusive a administração; aba desmarcada some do menu e da tela. O Painel (com Relatórios e Comunicações) e a Central de atenção também recusam os dados na API para quem não tem a aba. A liberação própria de um usuário, logo abaixo, vale no lugar desta regra.</p>
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="border-b border-line text-left text-muted"><th className="py-2 pr-3 font-semibold">Aba</th>{PROFILE_KEYS.map((p) => <th key={p} className="px-2 py-2 text-center font-semibold">{PROFILE_LABELS[p]}</th>)}</tr></thead>
            <tbody>{CONTRACT_TABS.map((t) => (
              <tr key={t} className="border-b border-line last:border-0">
                <td className="py-2 pr-3 text-ink">{CONTRACT_TAB_LABELS[t]}</td>
                {PROFILE_KEYS.map((p) => <td key={p} className="px-2 py-2 text-center"><input type="checkbox" className="h-4 w-4 accent-primary" aria-label={`${CONTRACT_TAB_LABELS[t]} para ${PROFILE_LABELS[p]}`} checked={!denied(p).includes(t)} onChange={(e) => toggleTab(p, t, e.target.checked)} /></td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>
        {saveBar}
      </section>
      <section className="card p-5" aria-label="Configuração do painel">
        <h2 className="text-lg font-bold text-ink">Painel</h2>
        <p className="mb-3 max-w-3xl text-sm text-muted">Ordem e seções do Painel de contratos para toda a empresa (padrão de quem não tem painel próprio). Relatórios e Comunicações também são seções. Desmarque para esconder; use as setas para mudar a posição.</p>
        <ol className="divide-y divide-line rounded-md border border-line">{dash.order.map((k, i) => (
          <li key={k} className="flex items-center gap-3 px-3 py-2">
            <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" aria-label={`Mostrar ${DASHBOARD_SECTION_LABELS[k]}`} checked={!dash.hidden.includes(k)} onChange={(e) => setDash({ hidden: e.target.checked ? dash.hidden.filter((x) => x !== k) : [...dash.hidden, k] })} />
            <span className={`min-w-0 flex-1 text-sm ${dash.hidden.includes(k) ? 'text-muted line-through' : 'text-ink'}`}>{DASHBOARD_SECTION_LABELS[k]}</span>
            <Button size="sm" variant="ghost" aria-label={`Subir ${DASHBOARD_SECTION_LABELS[k]}`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
            <Button size="sm" variant="ghost" aria-label={`Descer ${DASHBOARD_SECTION_LABELS[k]}`} disabled={i === dash.order.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
          </li>
        ))}</ol>
        <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={dash.compactValues} onChange={(e) => setDash({ compactValues: e.target.checked })} /><span><b className="text-ink">Valores resumidos nos cartões</b><span className="block text-muted">A partir de R$ 10 mil, o valor aparece em mil, mi ou bi (R$ 151,1 mil · R$ 1,77 mi). O valor completo aparece ao passar o mouse.</span></span></label>
        {saveBar}
      </section>
    </>
  );
}

/** Tipos de SLA do cadastro Zenith: lidos do próprio Zenith (só leitura aqui). A empresa detentora vem da filial. */
function ZenithLists() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['contracts', 'zenith-lists'], queryFn: () => api<ZenithListsData>('/contracts/zenith-lists') });
  const reload = useMutation({
    mutationFn: () => api<ZenithListsData>('/contracts/zenith-lists?fresh=1'),
    onSuccess: (d) => { qc.setQueryData(['contracts', 'zenith-lists'], d); toast(d.slaSource === 'zenith' ? { tone: 'success', message: 'Tipos de SLA atualizados a partir do Zenith' } : { tone: 'error', message: 'Não foi possível consultar o Zenith: confira a integração em Configurações → Integrações' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  if (!q.data) return <div className="card"><LoadingRows /></div>;
  return (
    <section className="card p-5" aria-label="Cadastro Zenith">
      <h2 className="text-lg font-bold text-ink">Cadastro Zenith</h2>
      <p className="mb-3 max-w-3xl text-sm text-muted">Os tipos de SLA do contrato vêm do Zenith; para mudar a lista, altere lá. A empresa detentora do contrato é a filial da oportunidade (Configurações → Filiais).</p>
      <p className="text-sm font-semibold text-ink">Tipos de SLA {q.data.slaSource === 'zenith' ? 'no Zenith' : '(lista padrão: o Zenith não respondeu)'}</p>
      <ul className="mt-1 list-disc pl-5 text-sm text-ink">{q.data.slaTypes.map((t) => <li key={t.value}>{t.label} <span className="text-xs text-muted">({t.value})</span></li>)}</ul>
      <div className="mt-3 flex justify-end"><Button loading={reload.isPending} onClick={() => reload.mutate()}>Atualizar do Zenith</Button></div>
    </section>
  );
}
type ZenithListsData = { holders: string[]; slaTypes: { value: string; label: string }[]; slaSource: 'zenith' | 'padrao' };

/**
 * Parametrização da comunicação: para cada tipo de alerta e notificação, os canais que a ferramenta usa
 * (aviso no sistema, e-mail, WhatsApp pela Z-API e tarefa). Canal sem configuração aparece marcado como indisponível.
 */
function ContractCommSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'contract-comm'], queryFn: () => api<{ channels: ContractCommConfig; available: Record<NoticeChannel, boolean> }>('/admin/contract-comm') });
  const [v, setV] = useState<ContractCommConfig | null>(null);
  useEffect(() => { if (q.data && !v) setV(q.data.channels); }, [q.data, v]);
  const save = useMutation({
    mutationFn: () => api<{ channels: ContractCommConfig }>('/admin/contract-comm', { method: 'PUT', body: { channels: v } }),
    onSuccess: (r) => { setV(r.channels); qc.setQueryData(['admin', 'contract-comm'], { ...q.data!, channels: r.channels }); toast({ tone: 'success', message: 'Comunicação de contratos salva' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!v || !q.data) return <div className="card"><LoadingRows rows={6} /></div>;
  const avail = q.data.available;
  const toggle = (t: ContractCommType, c: NoticeChannel, on: boolean) => setV({ ...v, [t]: on ? NOTICE_CHANNELS.filter((x) => x === c || v[t].includes(x)) : v[t].filter((x) => x !== c) });
  const setColumn = (types: readonly ContractCommType[], c: NoticeChannel, on: boolean) => {
    const next = { ...v };
    for (const t of types) if (commChannelsAllowed(t).includes(c)) next[t] = on ? NOTICE_CHANNELS.filter((x) => x === c || next[t].includes(x)) : next[t].filter((x) => x !== c);
    setV(next);
  };
  const changed = JSON.stringify(v) !== JSON.stringify(q.data.channels);
  return (
    <section className="card p-5" aria-label="Parametrização da comunicação">
      <h2 className="text-lg font-bold text-ink">Comunicação: tipos de alerta e notificação por canal</h2>
      <p className="mb-3 max-w-3xl text-sm text-muted">Escolha por quais canais sai cada alerta e cada aviso da Gestão de Contratos. Quem recebe continua vindo dos setores, dos responsáveis do contrato e da matriz de responsabilidades. As esteiras e os modelos de mensagem para clientes ficam em <Link className="link" to="/settings/contratos-comunicacao">Comunicação de contratos</Link>.</p>
      <ul className="mb-4 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2 xl:grid-cols-4">
        {NOTICE_CHANNELS.map((c) => (
          <li key={c} className="border border-line p-3">
            <span className="flex items-center justify-between gap-2"><b className="text-ink">{NOTICE_CHANNEL_LABELS[c]}</b><span className={avail[c] ? 'text-xs font-semibold text-success' : 'text-xs font-semibold text-danger'}>{avail[c] ? 'Disponível' : 'Não configurado'}</span></span>
            <span className="block text-xs text-muted">{NOTICE_CHANNEL_HINTS[c]}</span>
            {!avail[c] && <Link className="link text-xs" to="/settings/integrations">Configurar</Link>}
          </li>
        ))}
      </ul>
      {CONTRACT_COMM_GROUPS.map((g) => (
        <div key={g.key} className="mb-4">
          <h3 className="font-bold text-ink">{g.label}</h3>
          {g.hint && <p className="mb-2 text-xs text-muted">{g.hint}</p>}
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead><tr className="border-b border-line text-left text-muted">
                <th className="py-2 pr-3 font-semibold">Tipo</th>
                {NOTICE_CHANNELS.map((c) => {
                  const usable = g.types.filter((t) => commChannelsAllowed(t).includes(c));
                  const all = usable.length > 0 && usable.every((t) => v[t].includes(c));
                  return <th key={c} className="px-2 py-2 text-center font-semibold">{NOTICE_CHANNEL_LABELS[c]}{usable.length > 1 && <label className="mt-1 flex items-center justify-center gap-1 text-[11px] font-normal"><input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked={all} onChange={(e) => setColumn(g.types, c, e.target.checked)} />todos</label>}</th>;
                })}
              </tr></thead>
              <tbody>{g.types.map((t) => (
                <tr key={t} className="border-b border-line last:border-0">
                  <td className="py-2 pr-3 text-ink">{CONTRACT_COMM_LABELS[t]}{!v[t].length && <span className="ml-2 text-xs text-[#C2610C]">sem aviso</span>}</td>
                  {NOTICE_CHANNELS.map((c) => <td key={c} className="px-2 py-2 text-center">{commChannelsAllowed(t).includes(c)
                    ? <input type="checkbox" className="h-4 w-4 accent-primary" aria-label={`${CONTRACT_COMM_LABELS[t]} por ${NOTICE_CHANNEL_LABELS[c]}`} checked={v[t].includes(c)} onChange={(e) => toggle(t, c, e.target.checked)} />
                    : <span className="text-muted" aria-label="não se aplica">—</span>}</td>)}
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {changed && <span className="mr-auto text-sm font-semibold text-[#C2610C]">Alterações não salvas</span>}
        {changed && <Button onClick={() => setV(q.data!.channels)}>Desfazer</Button>}
        <Button variant="primary" disabled={!changed} loading={save.isPending} onClick={() => save.mutate()}>Salvar comunicação</Button>
      </div>
    </section>
  );
}
