/** Ficha individual do contrato. */
import { GlpiEntityPanel } from '../../features/GlpiEntityPanel';
import { useAuth } from '../../auth/AuthProvider';
import { DeliveryList } from '../../features/contracts/DeliveryAddresses';
import { WorkLinks } from '../../features/tasks/WorkLinks';
import { EntityPeoplePanel } from '../../features/abm/EntityPeoplePanel';
import { useState } from 'react';
import { ContractJourney } from '../../features/cs/ContractJourney';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileSignature, FileText, Pencil, Trash2 } from 'lucide-react';
import { cents, CONTRACT_STAGES, CONTRACT_STAGE_LABELS, LEGAL_REGIME_LABELS, type ContractStage, CONTRACT_ITEM_KIND_LABELS, itemKindOf, isMeasured } from '@isp/domain';
import { api, ApiError, qs } from '../../lib/api';
import { useDebounced } from '../../lib/hooks';
import { fmtBRL, fmtDate, fmtDateTime } from '../../lib/format';
import { Breadcrumb, Button, Chip, EmptyState, ErrorState, FormField, Input, LoadingRows, Notice, Select, Tabs, Textarea } from '../../components/ui/primitives';
import { Drawer, Modal, useToast } from '../../components/ui/overlay';
import { EntitySupport } from '../../features/support/EntitySupport';
import { ContractForm, formFrom, payloadOf, type FormState } from '../../features/contracts/ContractForm';
import { ProcessPanel } from '../../features/contracts/ProcessPanel';
import { CommitmentControl } from '../../features/contracts/CommitmentControl';
import { commitmentControlQuery, executedCommitmentValue, useRefresh } from '../../features/contracts/commitmentShared';
import { ContractProducts } from '../../features/contracts/ContractProducts';
import { AmendmentsPanel } from '../../features/contracts/AmendmentsPanel';
import { ExecutionPanel, executionSubs } from '../../features/contracts/ExecutionPanel';
import { ErpPanel } from '../../features/contracts/ErpPanel';
import { ZenithPanel } from '../../features/contracts/Zenith';
import { CONTRACT_SERVICE_LABELS, needsZenith } from '@isp/domain';
import { ContractCommRuns } from '../../features/contracts/CommApprovals';
import { ReportNotices, ReportTermsText } from '../../features/contracts/ReportNotices';
import { ContractJourneySteps } from '../../features/contracts/ContractJourneySteps';
import { GenerateModal, SignModal } from '../../features/contracts/SignaturePanels';
import { IssueOfficeModal, OfficesList } from '../../features/offices/ContractOffices';
import { AlertsPanel, DocumentsPanel, TimelinePanel, UploadModal, VersionsPanel } from '../../features/contracts/ContractPanels';
import { DaysLeft, KIND_LABEL, PendBadge, StageChip, TypeChip, errMsg, type ContractDetail } from '../../features/contracts/shared';

type Tab = 'resumo' | 'zenith' | 'empenhos' | 'execucao' | 'aditivos' | 'processos' | 'erp' | 'documentos' | 'versoes' | 'notificacoes' | 'projetos' | 'pessoas' | 'apoio' | 'historico' | 'chamados';

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt className="text-sm text-muted">{label}</dt><dd className="text-ink">{children}</dd></div>;
}

type SourceOpportunity = { id: string; code: number; title: string; wonAt: string | null; accountName: string };

function LinkSourceOpportunity({ c, onClose }: { c: ContractDetail; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<SourceOpportunity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const term = useDebounced(search.trim(), 250);
  const candidates = useQuery({
    queryKey: ['contract-source-opportunities', c.id, term, page],
    queryFn: () => api<{ items: SourceOpportunity[]; hasMore: boolean }>(`/contracts/${c.id}/source-opportunity/candidates${qs({ q: term, page })}`),
    enabled: !selected && term === search.trim(),
  });
  const save = useMutation({
    mutationFn: (opportunityId: string) => api(`/contracts/${c.id}/source-opportunity`, { method: 'PUT', body: { opportunityId } }),
    onSuccess: (_, opportunityId) => {
      for (const queryKey of [['contract', c.id], ['contracts'], ['contract-timeline', c.id], ['opportunity', opportunityId], ['opportunity-contracts', opportunityId], ['timeline', opportunityId]]) {
        void qc.invalidateQueries({ queryKey });
      }
      toast({ tone: 'success', message: 'Oportunidade de origem vinculada' });
      onClose();
    },
    onError: (e) => {
      setError(errMsg(e));
      if (e instanceof ApiError && e.problem.status === 409) void qc.invalidateQueries({ queryKey: ['contract', c.id] });
    },
  });

  return (
    <Modal open onClose={save.isPending ? () => undefined : onClose} title="Vincular oportunidade" size="lg"
      footer={selected ? <>
        <Button disabled={save.isPending} onClick={() => { setSelected(null); setError(null); }}>Voltar</Button>
        <Button variant="primary" loading={save.isPending} disabled={!!c.opportunityId && c.opportunityId !== selected.id}
          onClick={() => { setError(null); save.mutate(selected.id); }}>Confirmar vínculo</Button>
      </> : <Button onClick={onClose}>Cancelar</Button>}>
      {error && <p role="alert" className="mb-3 text-sm font-semibold text-danger">{error}</p>}
      {selected ? (
        <div className="space-y-2">
          <p className="font-semibold">Vincular a oportunidade OP-{selected.code} ao contrato CT-{c.code}?</p>
          <p className="text-sm text-text">OP-{selected.code} · {selected.title} · {selected.accountName}</p>
          <p className="text-sm text-text">CT-{c.code} · {c.current.number} · {c.contact.name}</p>
        </div>
      ) : (
        <div className="space-y-3">
          <FormField label="Buscar por código ou título" htmlFor="contract-source-search">
            <Input id="contract-source-search" type="search" maxLength={120} placeholder="Ex.: OP-124" value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          </FormField>
          {term !== search.trim() || candidates.isPending ? <LoadingRows rows={3} />
            : candidates.isError ? <ErrorState error={candidates.error} onRetry={() => void candidates.refetch()} />
            : candidates.data?.items.length ? (
              <ul className="max-h-[45vh] divide-y divide-line overflow-auto rounded-md border border-line">
                {candidates.data.items.map((o) => (
                  <li key={o.id}>
                    <button type="button" className="w-full px-3 py-2 text-left hover:bg-surface-2"
                      onClick={() => { setError(null); setSelected(o); }}>
                      <span className="block break-words font-semibold">OP-{o.code} · {o.title}</span>
                      <span className="block text-sm text-muted">{o.accountName} · {o.wonAt ? `Ganha em ${fmtDate(o.wonAt)}` : 'Data de ganho não registrada'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <EmptyState title={term ? 'Nenhuma oportunidade corresponde à busca' : 'Nenhuma oportunidade ganha disponível'} />}
          {(page > 1 || candidates.data?.hasMore) && (
            <div className="flex items-center justify-end gap-2">
              <Button size="sm" disabled={page === 1 || candidates.isFetching} onClick={() => setPage(page - 1)}>Anterior</Button>
              <span className="text-sm text-muted">Página {page}</span>
              <Button size="sm" disabled={!candidates.data?.hasMore || candidates.isFetching} onClick={() => setPage(page + 1)}>Próxima</Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function EditDrawer({ c, onClose }: { c: ContractDetail; onClose: () => void }) {
  const qc = useQueryClient();
  const refresh = useRefresh(c.id);
  const toast = useToast();
  const [f, setF] = useState<FormState>(() => formFrom(c, c.current));
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => { const p = payloadOf(f, { allowNoService: !c.current.serviceType }); return api<{ version: number }>(`/contracts/${c.id}`, { method: 'PUT', body: { ...p.header, version: p.version, reason: f.reason || undefined, ...(f.correction ? { correction: true } : {}) } }); },
    onSuccess: (r) => { refresh(); qc.invalidateQueries({ queryKey: ['contracts'] }); toast({ tone: 'success', message: r.version !== c.currentVersion ? `Salvo como versão ${r.version}` : 'Salvo' }); onClose(); },
    onError: (e) => setError(errMsg(e)),
  });
  return (
    <Drawer open onClose={onClose} title={`Editar contrato ${c.current.number}`} width="lg" footer={<>{error && <p role="alert" className="mr-auto max-w-md text-sm font-semibold text-danger">{error}</p>}<Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={save.isPending} onClick={() => { setError(null); save.mutate(); }}>Salvar</Button></>}>
      <ContractForm value={f} contactId={c.contactId} onChange={(p) => setF((x) => ({ ...x, ...p }))} editing validated={!!c.validatedAt} />
    </Drawer>
  );
}

function ValidateModal({ c, open, onClose }: { c: ContractDetail; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [result, setResult] = useState<null | { provisioning: { emails: { to: string; status: string }[]; tasks: number }; delivery: { emails: { to: string; status: string }[]; tasks: number }; erp: { tasks: number }; credited?: number; later?: string[] }>(null);
  // contrato por medição: o saldo é opcional na validação (a importação inicial pode lançar depois)
  const measured = isMeasured(c.billingType);
  const [credit, setCredit] = useState(() => (measured && c.current.totalCents ? (c.current.totalCents / 100).toFixed(2).replace('.', ',') : ''));
  const creditCents = Math.round(Number(credit.replace(/\./g, '').replace(',', '.')) * 100) || 0;
  const [error, setError] = useState<string | null>(null);
  const v = useMutation({ mutationFn: () => api<NonNullable<typeof result>>(`/contracts/${c.id}/validate`, { method: 'POST', body: measured && creditCents > 0 ? { initialCreditCents: creditCents } : {} }), onSuccess: (r) => { setResult(r); qc.invalidateQueries({ queryKey: ['contract', c.id] }); qc.invalidateQueries({ queryKey: ['contracts'] }); }, onError: (e) => setError(errMsg(e)) });
  const mails = (list: { to: string; status: string }[]) => (list.length ? list.map((m) => `${m.to} (${m.status === 'enviado' ? 'enviado' : m.status === 'nao_configurado' ? 'não enviado: SMTP não configurado' : 'falhou'})`).join(', ') : 'nenhum destinatário — configure em Configurações → Módulos e liberação → Contratos ou os setores dos usuários');
  return (
    <Modal open={open} onClose={onClose} title="Validar cadastro" size="md" footer={result ? <Button variant="primary" onClick={onClose}>Ver o contrato</Button> : <><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={v.isPending} onClick={() => { setError(null); v.mutate(); }}>Validar e iniciar implantação</Button></>}>
      {error && <p role="alert" className="mb-3 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
      {!result ? (
        <div className="space-y-2 text-sm text-text">
          <p>Ao validar:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>abre a implantação e cria a tarefa de cadastro no ERP (a integração automática com o ERP ainda não está configurada);</li>
            <li>pede ao Financeiro o provisionamento do faturamento, por tarefa e e-mail;</li>
            <li>avisa o time de implantação e entrega;</li>
            <li>registra tudo no histórico da negociação e passa a oportunidade para Sucesso do Cliente.</li>
          </ul>
          {measured && <FormField label="Saldo do contrato: crédito inicial (opcional)" htmlFor="val-credit" hint="Se o contrato ainda não tem saldo no extrato, entra como crédito. Deixe em branco para lançar depois em Execução → Extrato."><Input id="val-credit" inputMode="decimal" placeholder="0,00" value={credit} onChange={(e) => setCredit(e.target.value)} /></FormField>}
          <p className="text-xs text-muted">Saldo e notas de empenho não impedem a validação: o que faltar fica como pendência para lançar depois.</p>
        </div>
      ) : (
        <div className="space-y-2 text-sm">
          <p className="flex items-center gap-2 font-semibold text-success"><CheckCircle2 className="h-5 w-5" />Cadastro validado</p>
          <p><strong>ERP:</strong> {result.erp.tasks} tarefa(s) de cadastro criada(s). Registre o código na etapa da implantação.</p>
          <p><strong>Financeiro:</strong> {result.provisioning.tasks} tarefa(s). E-mails: {mails(result.provisioning.emails)}.</p>
          <p><strong>Implantação:</strong> {result.delivery.tasks} tarefa(s). E-mails: {mails(result.delivery.emails)}.</p>
          {!!result.credited && <p><strong>Saldo:</strong> crédito inicial de {fmtBRL(result.credited)} lançado no extrato.</p>}
          {!!result.later?.length && <p className="rounded-md bg-warning-soft px-3 py-2 text-warning-text"><strong>Para lançar depois:</strong> {result.later.join('; ')}.</p>}
        </div>
      )}
    </Modal>
  );
}

/** Exclusão definitiva: digitar o código e o motivo. Apaga o contrato e o que pertence a ele; não dá para desfazer. */
function DeleteContract({ c, onClose }: { c: ContractDetail; onClose: () => void }) {
  const qc = useQueryClient(), toast = useToast(), nav = useNavigate();
  const code = `CT-${c.code}`;
  const [confirm, setConfirm] = useState(''), [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => api(`/contracts/${c.id}/excluir`, { method: 'POST', body: { confirm, reason } }),
    onSuccess: () => { qc.removeQueries({ queryKey: ['contract', c.id] }); qc.invalidateQueries({ queryKey: ['contracts'] }); toast({ tone: 'success', message: `${code} excluído` }); nav('/contracts'); },
    onError: (e) => toast({ tone: 'error', message: e instanceof ApiError ? e.message : 'Não foi possível excluir' }),
  });
  const ready = confirm.trim().toUpperCase() === code && reason.trim().length >= 10;
  return (
    <Modal open onClose={onClose} title={`Excluir ${code} de forma definitiva`} size="md" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="danger" disabled={!ready} loading={m.isPending} onClick={() => m.mutate()}>Excluir definitivamente</Button></>}>
      <div className="space-y-4">
        <Notice tone="warning"><b>Não dá para desfazer.</b> Apaga o contrato {c.current.number} de {c.contact.name} com tudo o que pertence a ele: itens, medições, faturamento, documentos, versões, histórico e processos. O faturamento dele some dos relatórios. Ficam o cliente, as oportunidades, os projetos e os e-mails (só sem o vínculo); as tarefas só deste contrato vão para a lixeira. Fica na auditoria um registro da exclusão, com o motivo.</Notice>
        <FormField label={`Digite ${code} para confirmar`} htmlFor="del-code" required><Input id="del-code" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></FormField>
        <FormField label="Motivo" htmlFor="del-reason" required hint="Fica na auditoria. Pelo menos 10 caracteres."><Textarea id="del-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></FormField>
      </div>
    </Modal>
  );
}

function MoveModal({ c, open, onClose }: { c: ContractDetail; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [stage, setStage] = useState<ContractStage>(c.stage);
  const [reason, setReason] = useState('');
  const [closureAt, setClosureAt] = useState(c.current.endAt ?? '');
  const m = useMutation({ mutationFn: () => api(`/contracts/${c.id}/stage`, { method: 'POST', body: { stage, reason: reason || undefined, closureAt: stage === 'encerramento' ? closureAt || undefined : undefined } }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['contract', c.id] }); qc.invalidateQueries({ queryKey: ['contracts'] }); toast({ tone: 'success', message: `Contrato em ${CONTRACT_STAGE_LABELS[stage]}` }); onClose(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const options = CONTRACT_STAGES.filter((s) => s !== 'cadastro_validacao' && s !== 'arquivado');
  return (
    <Modal open={open} onClose={onClose} title="Mover no funil" size="sm" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={m.isPending} disabled={stage === c.stage || (stage === 'encerramento' && reason.trim().length < 3)} onClick={() => m.mutate()}>Mover</Button></>}>
      <div className="space-y-3">
        <FormField label="Etapa" htmlFor="mv-stage"><Select id="mv-stage" value={stage} onChange={(e) => setStage(e.target.value as ContractStage)}>{options.map((s) => <option key={s} value={s}>{CONTRACT_STAGE_LABELS[s]}</option>)}</Select></FormField>
        {['renovacao', 'reajuste', 'encerramento'].includes(stage) && <p className="text-sm text-muted">Abre o processo de {CONTRACT_STAGE_LABELS[stage].toLowerCase()} com o roteiro de etapas.</p>}
        {stage === 'encerramento' && <FormField label="Data prevista do encerramento" htmlFor="mv-at"><Input id="mv-at" type="date" value={closureAt} onChange={(e) => setClosureAt(e.target.value)} /></FormField>}
        <FormField label="Motivo" htmlFor="mv-reason" required={stage === 'encerramento'}><Textarea id="mv-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></FormField>
        <p className="text-xs text-muted">Arquivar acontece só ao concluir o encerramento, com as validações.</p>
      </div>
    </Modal>
  );
}

export function ContractDetailPage() {
  const { id = '' } = useParams();
  const { can, feature } = useAuth();
  // links antigos (?aba=consumo / ?aba=extrato) abrem a Execução na parte de consumo
  const [tab, setTab] = useState<Tab>(() => { const a = new URLSearchParams(window.location.search).get('aba'); return (a === 'consumo' || a === 'extrato' ? 'execucao' : a as Tab | null) ?? 'resumo'; });
  const [edit, setEdit] = useState(false);
  const [remove, setRemove] = useState(false);
  const [linkSource, setLinkSource] = useState(false);
  const [validate, setValidate] = useState(false);
  const [move, setMove] = useState(false);
  const [office, setOffice] = useState(false);
  const [generate, setGenerate] = useState(false);
  const [sign, setSign] = useState<{ id: string; name: string } | null>(null);
  const [upload, setUpload] = useState<null | { category?: string; processId?: string; newVersionOf?: Parameters<typeof UploadModal>[0]['newVersionOf'] }>(null);
  const q = useQuery({ queryKey: ['contract', id], queryFn: () => api<ContractDetail>(`/contracts/${id}`) });
  const executed = useQuery({
    ...commitmentControlQuery(id),
    enabled: isMeasured(q.data?.billingType),
    select: (data) => cents(executedCommitmentValue(data.totals)),
  });
  if (q.isLoading) return <div className="card"><LoadingRows rows={8} /></div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const c = q.data!;
  const v = c.current;
  const openProcs = c.processes.filter((p) => p.status === 'aberto');
  const openAlerts = c.alerts.filter((a) => a.status === 'aberto');
  return (
    <div className="w-full">
      <Breadcrumb items={[{ label: 'Gestão de Contratos', to: '/contracts' }, { label: `${v.number} · ${c.contact.name}` }]} />
      <header className="mb-4 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="num text-sm text-muted">CT-{c.code} · versão {c.currentVersion}</p>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink">Contrato {v.number}</h1>
          <p className="text-md text-text"><Link to={`/customers/${c.contactId}`} className="link font-semibold">{c.contact.name}</Link>{c.contact.document ? ` · ${c.contact.document}` : ''}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <StageChip stage={c.stage} />
            <TypeChip type={c.billingType} />
            <Chip tone={c.kind === 'publico' ? 'purple' : 'neutral'}>{KIND_LABEL[c.kind]}{c.kind === 'publico' ? ` · ${LEGAL_REGIME_LABELS[c.legalRegime]}` : ''}</Chip>
            {c.renewed && <Chip tone="green">Contrato Renovado</Chip>}
            {c.closureExpected && c.stage !== 'arquivado' && <Chip tone="red">Encerramento previsto {fmtDate(c.closureAt)}</Chip>}
            {openProcs.map((p) => <Chip key={p.id} tone="blue">{p.kind === 'implantacao' ? 'Implantação' : p.kind === 'renovacao' ? 'Renovação' : p.kind === 'reajuste' ? 'Reajuste' : 'Encerramento'} em andamento</Chip>)}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {c.permissions.validate && <Button variant="primary" icon={<FileSignature className="h-4 w-4" />} onClick={() => setValidate(true)}>Validar cadastro</Button>}
          {c.permissions.edit && c.stage !== 'arquivado' && <Button icon={<Pencil className="h-4 w-4" />} onClick={() => setEdit(true)}>Editar</Button>}
          {c.permissions.edit && c.validatedAt && c.stage !== 'arquivado' && <Button onClick={() => setMove(true)}>Mover no funil</Button>}
          {c.stage !== 'arquivado' && <Button icon={<FileText className="h-4 w-4" />} onClick={() => setOffice(true)}>Emitir ofício</Button>}
          {c.permissions.delete && <Button variant="danger" icon={<Trash2 className="h-4 w-4" />} onClick={() => setRemove(true)}>Excluir contrato</Button>}
        </div>
      </header>
      {linkSource && <LinkSourceOpportunity key={c.id} c={c} onClose={() => setLinkSource(false)} />}
      {remove && <DeleteContract c={c} onClose={() => setRemove(false)} />}

      <ContractJourneySteps stage={c.stage} nextAction={c.nextAction} />
      <div className="mb-4"><OfficesList contractId={c.id} /></div>
      {office && <IssueOfficeModal contractId={c.id} open={office} onClose={() => setOffice(false)} />}

      <section aria-label="Situação" className="card mb-4 grid grid-cols-2 gap-4 p-4 sm:grid-cols-3 xl:grid-cols-6">
        <Info label="Vigência">{fmtDate(v.startAt)} a {fmtDate(v.endAt)}</Info>
        <Info label="Dias restantes"><DaysLeft days={c.daysLeft} archived={c.stage === 'arquivado'} /></Info>
        <Info label={isMeasured(c.billingType) ? 'Saldo contratado' : c.billingType === 'frequente' ? 'Valor mensal estimado' : 'Valor mensal'}><span className="num font-semibold" title={isMeasured(c.billingType) ? 'Executado no Controle de Empenhos' : undefined}>{fmtBRL(isMeasured(c.billingType) ? executed.data : v.monthlyCents)}</span></Info>
        <Info label="Responsável">{c.commercialOwnerName ?? '—'}</Info>
        <Info label="Pendências"><PendBadge p={c.pendencies} /></Info>
        <Info label="Próxima ação">{c.nextAction ?? '—'}{c.nextActionAt ? <span className="block text-xs text-muted">{fmtDate(c.nextActionAt)}</span> : null}</Info>
      </section>

      {c.stage === 'cadastro_validacao' && <div className="mb-4"><Notice tone="warning">Cadastro aguardando validação. Confira os dados; a validação inicia ERP, provisionamento, implantação e o pós-venda.</Notice></div>}
      {c.stage === 'arquivado' && <div className="mb-4"><Notice>Encerrado em {fmtDateTime(c.closedAt)}. Arquivo: {c.archiveLocation} · responsável {c.archiveResponsibleName ?? '—'}. Nota final: {c.finalNote}</Notice></div>}

      <div className="card">
        <div className="px-5 pt-2">
          <Tabs<Tab> label="Ficha do contrato" value={tab} onChange={setTab} tabs={[
            { key: 'resumo', label: 'Resumo' },
            ...(isMeasured(c.billingType) || c.kind === 'publico' ? [{ key: 'empenhos' as Tab, label: 'Controle de Empenhos' }] : []),
            // consumo, saldo e extrato ficam dentro de Execução (pedido do Paulo, 14/12/2026)
            ...(executionSubs(c).length ? [{ key: 'execucao' as Tab, label: 'Execução' }] : []),
            ...(c.stage !== 'cadastro_validacao' ? [{ key: 'aditivos' as Tab, label: 'Aditivos' }] : []),
            ...(needsZenith(v.serviceType) ? [{ key: 'zenith' as Tab, label: 'Zenith' }] : []),
            { key: 'processos', label: 'Processos', count: openProcs.length },
            ...(c.stage !== 'cadastro_validacao' && feature('contratos.cadastro_erp') ? [{ key: 'erp' as Tab, label: 'Cadastro ERP' }] : []),
            { key: 'documentos', label: 'Documentos' },
            { key: 'versoes', label: 'Versões', count: c.versions.length },
            { key: 'notificacoes', label: 'Notificações', count: openAlerts.length },
            ...(can('projetos') ? [{ key: 'projetos' as Tab, label: 'Tarefas e projetos' }] : []),
            ...(feature('marketing.abm') ? [{ key: 'pessoas' as Tab, label: 'Pessoas e ABM' }] : []),
            ...(can('clientes') ? [{ key: 'chamados' as Tab, label: 'Chamados (GLPI)' }] : []),
            { key: 'apoio', label: 'Comentários e apoio' },
            { key: 'historico', label: 'Linha do tempo' },
          ]} />
        </div>
        <div className="p-5" role="tabpanel">
          {tab === 'resumo' && (
            <div className="space-y-6">
              <dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
                <Info label="Serviço">{v.serviceType ? CONTRACT_SERVICE_LABELS[v.serviceType as keyof typeof CONTRACT_SERVICE_LABELS] ?? v.serviceType : <span className="text-[#C2610C]">Não informado</span>}</Info>
                <Info label="Objeto"><span className="whitespace-pre-line">{v.object}</span></Info>
                <Info label="Assinatura">{fmtDate(v.signedAt)}</Info>
                <Info label="Ativação técnica">{v.activationAt ? fmtDate(v.activationAt) : <span className="text-[#C2610C]">Pendente</span>}</Info>
                <Info label="Início do faturamento">{v.billingStartAt ? fmtDate(v.billingStartAt) : <span className="text-[#C2610C]">Pendente</span>}</Info>
                <Info label="Prazo">{v.termMonths ? `${v.termMonths} meses` : '—'}</Info>
                <Info label="Renovação prevista">{fmtDate(v.renewalAt)}</Info>
                <Info label="Valor global">{fmtBRL(v.totalCents)}</Info>
                <Info label="Faturamento">{v.billingDay ? `Dia ${v.billingDay}` : '—'}{v.billingTerms ? <span className="block text-sm text-muted">{v.billingTerms}</span> : null}</Info>
                <Info label="Reajuste">{v.adjustmentIndex ?? '—'}{v.adjustmentBaseDate ? ` · data-base ${fmtDate(v.adjustmentBaseDate)}` : ''}{v.adjustmentRule ? <span className="block text-sm text-muted">{v.adjustmentRule}</span> : null}{!v.adjustmentBaseDate && c.stage !== 'arquivado' && <span className="mt-1 block text-sm font-semibold text-warning">Sem data-base: o alerta de reajuste não dispara. Preencha em Editar.</span>}</Info>
                <Info label="Responsável operacional">{c.operationalOwnerName ?? '—'}</Info>
                <Info label="Sucesso do Cliente">{c.csmName ?? '—'}{c.validatedAt && <span className="block"><ContractJourney contractId={c.id} /></span>}</Info>
                <Info label="ERP">{c.erpRef ?? <span className="text-[#C2610C]">Cadastro pendente</span>}</Info>
                <Info label="Responsável administrativo">{c.adminOwnerName ?? <span className="text-muted">Em aberto</span>}</Info>
                {c.kind === 'publico' && <Info label="Órgão / processo">{v.publicTerms?.agency ?? '—'}{v.publicTerms?.processNumber ? ` · ${v.publicTerms.processNumber}` : ''}{v.publicTerms?.modality ? <span className="block text-sm text-muted">{v.publicTerms.modality}{v.publicTerms.commitmentNote ? ` · empenho ${v.publicTerms.commitmentNote}` : ''}</span> : null}</Info>}
                {c.kind === 'publico' && <Info label="Limite total de vigência">{c.legalLimitAt ? fmtDate(c.legalLimitAt) : 'Não informado'}</Info>}
                <Info label="Relatórios"><ReportTermsText t={v.reportTerms} /></Info>
                <Info label="Garantia">{v.guarantee ? `${v.guarantee.type}${v.guarantee.amountCents ? ` · ${fmtBRL(v.guarantee.amountCents)}` : ''}${v.guarantee.expiresAt ? ` · vence ${fmtDate(v.guarantee.expiresAt)}` : ''}` : 'Sem garantia'}</Info>
                <Info label="Oportunidade de origem">
                {c.opportunity ? <Link className="link" to={`/opportunities/${c.opportunity.id}`}>OP-{c.opportunity.code} · {c.opportunity.title}</Link>
                  : c.opportunityId ? <span className="text-muted">Vinculada · acesso restrito</span>
                    : <span className="flex flex-wrap items-center gap-2"><span className="text-muted">Sem vínculo</span>
                      {c.permissions.edit && c.stage !== 'arquivado' && <Button size="sm" onClick={() => setLinkSource(true)}>Vincular oportunidade</Button>}
                    </span>}
              </Info>
                <Info label="Validado">{c.validatedAt ? `${fmtDateTime(c.validatedAt)} · ${c.validatedByName ?? ''}` : 'Ainda não'}</Info>
              </dl>
              <ContractProducts contractId={c.id} items={v.items} termMonths={v.termMonths} validated={!!c.validatedAt} withCommitments={isMeasured(c.billingType) || c.kind === 'publico'} onOpenControl={() => setTab('empenhos')} />
              <DeliveryList value={v.deliveryAddresses} />
              {v.specialConditions && <div><h2 className="mb-1 font-bold text-ink">Condições específicas</h2><p className="whitespace-pre-line text-sm text-text">{v.specialConditions}</p></div>}
              <div><h2 className="mb-1 font-bold text-ink">Cliente</h2><p className="text-sm text-text">{c.contact.name}{c.contact.email ? ` · ${c.contact.email}` : ''}{c.contact.phone ? ` · ${c.contact.phone}` : ''}{c.address ? ` · ${[c.address.street, c.address.number, c.address.district, c.address.city, c.address.state].filter(Boolean).join(', ')}` : ''}</p><p className="text-xs text-muted">Dados do cadastro do cliente no CRM (não são copiados para o contrato).</p></div>
            </div>
          )}
          {tab === 'processos' && (
            <div className="space-y-4">
              {!c.processes.length ? <EmptyState title="Nenhum processo" description={c.validatedAt ? 'Renovação, reajuste e encerramento abrem pelos alertas automáticos ou pelo botão Mover no funil.' : 'A implantação abre na validação do cadastro.'} /> : c.processes.map((p) => <ProcessPanel key={p.id} c={c} p={p} onUpload={(category, processId) => setUpload({ category, processId })} />)}
            </div>
          )}
          {tab === 'erp' && feature('contratos.cadastro_erp') && <ErpPanel c={c} />}
          {tab === 'zenith' && <ZenithPanel contractId={c.id} />}
          {tab === 'empenhos' && <CommitmentControl contractId={c.id} />}
          {tab === 'aditivos' && <AmendmentsPanel c={c} />}
          {tab === 'execucao' && <ExecutionPanel c={c} />}
          {tab === 'documentos' && <DocumentsPanel c={c} onUpload={(o) => setUpload({ newVersionOf: o.newVersionOf })} onGenerate={() => setGenerate(true)} onSign={setSign} />}
          {tab === 'versoes' && <VersionsPanel c={c} />}
          {tab === 'notificacoes' && <div className="space-y-6"><ContractCommRuns contractId={c.id} /><ReportNotices contractId={c.id} /><AlertsPanel c={c} /></div>}
          {tab === 'chamados' && <GlpiEntityPanel contactId={c.contactId} contractId={c.id} contractCode={`CT-${c.code}`} canEdit={can('clientes', 'equipe') || can('contratos', 'equipe')} />}
          {tab === 'apoio' && <EntitySupport entityType="contrato" entityId={c.id} />}
          {tab === 'historico' && <TimelinePanel c={c} />}
          {tab === 'pessoas' && <EntityPeoplePanel entity="contrato" entityId={c.id} compact />}
          {tab === 'projetos' && <WorkLinks prefill={{ contractId: c.id, contactId: c.contactId, label: `CT-${c.code} · ${c.contact.name}`, kind: 'implantacao', name: `Implantação ${c.contact.name}` }} />}
        </div>
      </div>
      {edit && <EditDrawer c={c} onClose={() => setEdit(false)} />}
      <ValidateModal c={c} open={validate} onClose={() => setValidate(false)} />
      {move && <MoveModal c={c} open onClose={() => setMove(false)} />}
      {generate && <GenerateModal c={c} open onClose={() => setGenerate(false)} />}
      {sign && <SignModal c={c} doc={sign} open onClose={() => setSign(null)} />}
      {upload && <UploadModal c={c} open onClose={() => setUpload(null)} category={upload.category} processId={upload.processId} newVersionOf={upload.newVersionOf ?? null} />}
    </div>
  );
}
