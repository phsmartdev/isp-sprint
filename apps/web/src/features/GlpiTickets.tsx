/**
 * Chamados no GLPI: abrir (da negociação, da conta, do orçamento ou interno), acompanhar o retorno e responder.
 * Sem entidade de cliente o chamado é interno (entidade da própria empresa). Anexos vão junto para o GLPI.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChevronDown, ExternalLink, Paperclip, Plus, RefreshCw, EyeOff, Send, X } from 'lucide-react';
import { GLPI_KIND_LABELS, GLPI_TYPE_LABELS, GLPI_URGENCY_LABELS, GLPI_VALIDATION_LABELS, pendingValidations, renderGlpiTemplate, type GlpiTimelineKind, type GlpiValidationDecision } from '@isp/domain';
import { api, qs } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { useDebounced } from '../lib/hooks';
import { Button, Chip, EmptyState, ErrorState, FormField, Input, LoadingRows, Notice, Select, Textarea } from '../components/ui/primitives';
import { Modal, useToast } from '../components/ui/overlay';
import { errMsg } from './contracts/shared';

type Ev = { id: string; kind: GlpiTimelineKind | 'Abertura'; direction: 'entrada' | 'saida'; author: string | null; text: string; isPrivate: boolean; occurredAt: string; validationId: number | null; validationStatus: number | null };
type Ticket = {
  id: string; glpiId: number; title: string; entityName: string | null; categoryName: string | null; groupName: string | null; type: number; urgency: number;
  status: number | null; statusName: string; open: boolean; lastSyncAt: string | null; syncError: string | null; unseen: number; openedByName: string; createdAt: string; url: string | null; events: Ev[];
  origin?: 'oportunidade' | 'conta' | 'orcamento' | 'interno'; internal?: boolean; opportunityId?: string | null; billable?: boolean;
  attachments?: { name: string; size: number; glpiDocumentId: number | null; error: string | null; status?: string }[];
};
export type GlpiOrigin = { kind: 'oportunidade'; id: string } | { kind: 'conta'; id: string } | { kind: 'orcamento'; id: string; payableId?: string | null } | { kind: 'interno' };
const ORIGIN_LABEL: Record<NonNullable<Ticket['origin']>, string> = { oportunidade: 'Oportunidade', conta: 'Conta', orcamento: 'Pagamento (orçamento)', interno: 'Interno' };
type Opt = { id: number; name: string };
const STATUS_TONE = (s: number | null) => (s === 5 ? 'green' : s === 6 ? 'neutral' : s === 4 ? 'orange' : 'blue') as 'green' | 'neutral' | 'orange' | 'blue';
const VAL_TONE = (st: number | null) => (st === 3 ? 'green' : st === 4 ? 'red' : 'yellow') as 'green' | 'red' | 'yellow';
const KIND = (k: Ev['kind']) => (k === 'Abertura' ? 'Abertura' : GLPI_KIND_LABELS[k]);

export function GlpiTickets({ oppId, contactName, hasCustomer }: { oppId: string; contactName: string; hasCustomer: boolean }) {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['glpi', 'status'], queryFn: () => api<{ ready: boolean; message: string | null }>('/glpi/status'), staleTime: 60_000 });
  const list = useQuery({ queryKey: ['glpi', 'tickets', oppId], queryFn: () => api<{ items: Ticket[] }>(`/opportunities/${oppId}/glpi-tickets`) });
  useEffect(() => { if (list.data) void qc.invalidateQueries({ queryKey: ['glpi', 'unseen', oppId] }); }, [list.data, qc, oppId]);
  const [opening, setOpening] = useState(false);
  const ready = status.data?.ready;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Chamados abertos no GLPI para esta negociação. Situação, acompanhamentos e solução voltam para cá sozinhos. Cada chamado aberto daqui cria uma tarefa de acompanhamento com SLA de 48h, concluída quando o chamado é solucionado.</p>
        {ready && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setOpening(true)}>Abrir chamado no GLPI</Button>}
      </div>
      {status.data && !ready && <Notice tone="warning">{status.data.message}</Notice>}
      {list.isLoading ? <LoadingRows rows={3} /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : !list.data?.items.length ? (
        <EmptyState title="Nenhum chamado aberto" description={ready ? 'Precisa de viabilidade técnica, visita ou apoio do suporte? Abra o chamado daqui, já na entidade do cliente.' : undefined} />
      ) : (
        <ul className="space-y-3">{list.data.items.map((t) => <TicketCard key={t.id} t={t} refreshKey={['glpi', 'tickets', oppId]} />)}</ul>
      )}
      {ready && opening && <OpenGlpiTicket origin={{ kind: 'oportunidade', id: oppId }} onClose={() => setOpening(false)} contactName={contactName} canRemember={hasCustomer} />}
    </div>
  );
}

function TicketCard({ t, refreshKey }: { t: Ticket; refreshKey: unknown[] }) {
  const toast = useToast();
  const qc = useQueryClient();
  const refresh = () => { void qc.invalidateQueries({ queryKey: refreshKey }); void qc.invalidateQueries({ queryKey: ['glpi', 'unseen'] }); };
  const [reply, setReply] = useState('');
  const [priv, setPriv] = useState(false);
  const sync = useMutation({ mutationFn: () => api<{ added: number }>(`/glpi-tickets/${t.id}/sync`, { method: 'POST' }), onSuccess: (r) => { refresh(); toast({ tone: 'success', message: r.added ? `${r.added} retorno(s) novo(s)` : 'Chamado atualizado' }); }, onError: (e) => { refresh(); toast({ tone: 'error', message: errMsg(e) }); } });
  // recolhido por padrão: o histórico só abre ao clicar no chamado
  const [open, setOpen] = useState(false);
  const pending = new Set(pendingValidations(t.events).map((e) => e.id));
  // pedidos já respondidos (no GLPI ou aqui): o pedido vira histórico e a resposta aparece logo abaixo, sem botão
  const decided = new Set(t.events.filter((e) => e.validationId != null && (e.validationStatus === 3 || e.validationStatus === 4)).map((e) => e.validationId));
  const [answer, setAnswer] = useState<{ ev: Ev; decision: GlpiValidationDecision } | null>(null);
  const [comment, setComment] = useState('');
  const decide = useMutation({
    mutationFn: () => api(`/glpi-tickets/${t.id}/validations/${answer!.ev.validationId}`, { method: 'POST', body: { decision: answer!.decision, comment: comment || undefined } }),
    onSuccess: () => { toast({ tone: 'success', message: answer!.decision === 'aprovar' ? 'Aprovação registrada no GLPI' : 'Recusa registrada no GLPI' }); setAnswer(null); setComment(''); refresh(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const send = useMutation({ mutationFn: () => api(`/glpi-tickets/${t.id}/followups`, { method: 'POST', body: { text: reply, isPrivate: priv } }), onSuccess: () => { setReply(''); setPriv(false); refresh(); toast({ tone: 'success', message: priv ? 'Acompanhamento privado enviado ao GLPI' : 'Acompanhamento enviado ao GLPI' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <li className="rounded-md border border-line" aria-label={`Chamado ${t.glpiId}`}>
      <div className={clsx('flex flex-wrap items-start gap-3 p-4', open && 'border-b border-line')}>
        <button type="button" className="mt-0.5 shrink-0 rounded-sm p-0.5 text-muted hover:bg-surface-2" aria-expanded={open} aria-controls={`glpi-h-${t.id}`} aria-label={`${open ? 'Fechar' : 'Abrir'} histórico do chamado ${t.glpiId}`} onClick={() => setOpen(!open)}>
          <ChevronDown className={clsx('h-5 w-5 transition-transform', !open && '-rotate-90')} aria-hidden />
        </button>
        <div className="min-w-0 flex-1">
          <button type="button" className="text-left font-semibold text-ink hover:text-primary" aria-expanded={open} aria-controls={`glpi-h-${t.id}`} onClick={() => setOpen(!open)}><span className="num text-muted">#{t.glpiId}</span> {t.title}</button>
          {t.billable && <Chip tone="blue" className="ml-2 align-middle">Para faturamento</Chip>}
          <p className="mt-1 text-xs text-muted">{[t.entityName, t.categoryName, t.groupName && `Grupo ${t.groupName}`, GLPI_TYPE_LABELS[t.type], `Urgência ${GLPI_URGENCY_LABELS[t.urgency]?.toLowerCase()}`].filter(Boolean).join(' · ')}</p>
          <p className="text-xs text-muted">{t.origin && t.origin !== 'oportunidade' ? `${ORIGIN_LABEL[t.origin]} · ` : ''}Aberto por {t.openedByName} em {fmtDateTime(t.createdAt)}{t.lastSyncAt ? ` · lido no GLPI em ${fmtDateTime(t.lastSyncAt)}` : ''}</p>
          {/* texto principal do chamado à vista; as interações abrem no histórico */}
          {!open && (() => { const ab = t.events.find((e) => e.kind === 'Abertura')?.text; const last = [...t.events].reverse().find((e) => e.kind !== 'Abertura' && e.kind !== 'Status' && e.text); return <>
            {ab && <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-text">{ab}</p>}
            {last && <p className="mt-1 line-clamp-2 text-xs text-muted"><b className="text-ink">Última interação</b> · {last.author ?? 'GLPI'} · {fmtDateTime(last.occurredAt)}: {last.text}</p>}
          </>; })()}
          {!!t.attachments?.length && <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs"><Paperclip className="h-3.5 w-3.5 text-muted" aria-hidden />{t.attachments.map((a, i) => <span key={i} className={clsx('rounded-sm px-1.5 py-0.5', a.error ? 'bg-danger-soft text-danger' : a.status === 'enviando' ? 'bg-warning-soft text-[#C2610C]' : 'bg-surface-2 text-text')} title={a.error ?? (a.status === 'enviando' ? 'Ainda sendo enviado ao GLPI' : 'Enviado ao GLPI')}>{a.name}{a.error ? ' (não enviado)' : a.status === 'enviando' ? ' (enviando…)' : ''}</span>)}</p>}
        </div>
        <Chip tone={STATUS_TONE(t.status)}>{t.statusName}</Chip>
        {t.unseen > 0 && <Chip tone="red">{t.unseen} novo(s)</Chip>}
        {pending.size > 0 && <Chip tone="yellow">{pending.size} aprovação(ões) pendente(s)</Chip>}
        <span className="flex gap-1.5">
          <Button size="sm" variant="secondary" icon={<RefreshCw className="h-4 w-4" />} loading={sync.isPending} onClick={() => sync.mutate()}>Atualizar</Button>
          {t.url && <a href={t.url} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-line px-3 text-sm font-semibold text-primary hover:bg-surface-2"><ExternalLink className="h-4 w-4" />Abrir no GLPI</a>}
        </span>
      </div>
      {open && <div id={`glpi-h-${t.id}`}>
      {t.syncError && <div className="px-4 pt-3"><Notice tone="warning">Última leitura falhou: {t.syncError}</Notice></div>}
      <ol className="space-y-3 p-4" aria-label={`Retornos do chamado ${t.glpiId}`}>
        {t.events.map((e) => (
          <li key={e.id} className={clsx('rounded-md p-3 text-sm', e.direction === 'saida' ? 'ml-6' : e.kind !== 'Status' && e.kind !== 'Solution' && 'mr-6',
            // privado (como no GLPI): fundo amarelo, para ninguém confundir com o que o solicitante vê
            e.isPrivate ? 'border border-warning/50 bg-warning-soft' : e.direction === 'saida' ? 'bg-primary-soft' : e.kind === 'Solution' ? 'border border-success/40 bg-success-soft' : e.kind === 'Status' ? 'bg-surface-2' : e.kind === 'Validation' && pending.has(e.id) ? 'border border-warning/50' : 'border border-line')}>
            <p className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted">
              <span className="font-semibold text-ink">{KIND(e.kind)}</span>
              {e.isPrivate && <Chip tone="yellow"><EyeOff className="mr-1 inline h-3 w-3" aria-hidden />{e.direction === 'saida' ? 'Privado' : 'Privado do suporte'}</Chip>}
              {e.kind === 'Validation' && (e.validationStatus === 2 && decided.has(e.validationId) ? <Chip tone="neutral">Pedido de aprovação</Chip> : <Chip tone={VAL_TONE(e.validationStatus)}>{GLPI_VALIDATION_LABELS[e.validationStatus ?? 1]}</Chip>)}
              <span>{e.author ?? (e.direction === 'entrada' ? 'GLPI' : '')}</span>
              <span className="num">{fmtDateTime(e.occurredAt)}</span>
            </p>
            {e.kind === 'Status' ? <p>Situação mudou para <span className="font-semibold text-ink">{e.text}</span></p> : e.text ? <p className="whitespace-pre-line">{e.text}</p> : null}
            {pending.has(e.id) && (
              <span className="mt-2 flex flex-wrap gap-1.5">
                <Button size="sm" variant="primary" onClick={() => { setComment(''); setAnswer({ ev: e, decision: 'aprovar' }); }}>Aprovar</Button>
                <Button size="sm" variant="secondary" onClick={() => { setComment(''); setAnswer({ ev: e, decision: 'recusar' }); }}>Recusar</Button>
              </span>
            )}
          </li>
        ))}
      </ol>
      {t.status !== 6 && (
        <div className="flex flex-wrap items-end gap-2 border-t border-line p-4">
          <FormField label="Responder no chamado" htmlFor={`glpi-r-${t.id}`} className="min-w-[240px] flex-1" hint={priv ? 'Privado: só a equipe do GLPI vê; o solicitante não recebe' : 'Público: a equipe do GLPI e o solicitante veem'}>
            <Textarea id={`glpi-r-${t.id}`} rows={2} value={reply} onChange={(e) => setReply(e.target.value)} />
          </FormField>
          <label className="flex h-10 items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={priv} onChange={(e) => setPriv(e.target.checked)} /><EyeOff className="h-4 w-4 text-muted" aria-hidden />Privado</label>
          <Button variant="primary" icon={<Send className="h-4 w-4" />} disabled={reply.trim().length < 3} loading={send.isPending} onClick={() => send.mutate()}>Enviar ao GLPI</Button>
        </div>
      )}
      </div>}
      <Modal open={!!answer} onClose={() => setAnswer(null)} title={answer?.decision === 'aprovar' ? 'Aprovar no GLPI' : 'Recusar no GLPI'}
        footer={<><Button variant="secondary" onClick={() => setAnswer(null)}>Cancelar</Button><Button variant={answer?.decision === 'aprovar' ? 'primary' : 'danger'} disabled={answer?.decision === 'recusar' && comment.trim().length < 5} loading={decide.isPending} onClick={() => decide.mutate()}>{answer?.decision === 'aprovar' ? 'Aprovar' : 'Recusar'}</Button></>}>
        <div className="space-y-4">
          {answer?.ev.text && <div className="rounded-md bg-surface-2 p-3 text-sm"><p className="font-semibold text-ink">Pedido de aprovação{answer.ev.author ? ` de ${answer.ev.author}` : ''}</p><p className="mt-1 whitespace-pre-line">{answer.ev.text}</p></div>}
          <FormField label={answer?.decision === 'recusar' ? 'Motivo da recusa' : 'Comentário (opcional)'} htmlFor={`glpi-v-${t.id}`} required={answer?.decision === 'recusar'} hint="Vai para o GLPI com o seu nome: “Aprovado/Recusado no RevOps por …”">
            <Textarea id={`glpi-v-${t.id}`} rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
          </FormField>
        </div>
      </Modal>
    </li>
  );
}


/** Lista de chamados de uma conta, de um lançamento do orçamento ou os internos, com o botão de abrir. */
export function GlpiTicketsPanel({ origin, listQuery, intro, empty, payables, contactName }: {
  origin: GlpiOrigin; listQuery: string; intro?: string; empty?: string;
  /** orçamento: títulos (contas a pagar) do lançamento para escolher */
  payables?: { id: string; label: string }[]; contactName?: string;
}) {
  const status = useQuery({ queryKey: ['glpi', 'status'], queryFn: () => api<{ ready: boolean; message: string | null }>('/glpi/status'), staleTime: 60_000 });
  const key = ['glpi', 'list', listQuery];
  const list = useQuery({ queryKey: key, queryFn: () => api<{ items: Ticket[] }>(`/glpi-tickets?${listQuery}`) });
  const [opening, setOpening] = useState(false);
  const ready = status.data?.ready;
  return (
    <section className="space-y-3" aria-label="Chamados do GLPI">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h3 className="font-bold text-ink">Chamados do GLPI</h3>{intro && <p className="text-sm text-muted">{intro}</p>}</div>
        {ready && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setOpening(true)}>{origin.kind === 'orcamento' ? 'Abrir chamado de pagamento' : 'Abrir chamado no GLPI'}</Button>}
      </div>
      {status.data && !ready && <Notice tone="warning">{status.data.message}</Notice>}
      {list.isLoading ? <LoadingRows rows={2} /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : !list.data?.items.length ? (
        <EmptyState title="Nenhum chamado" description={ready ? empty : undefined} />
      ) : <ul className="space-y-3">{list.data.items.map((t) => <TicketCard key={t.id} t={t} refreshKey={key} />)}</ul>}
      {ready && opening && <OpenGlpiTicket origin={origin} payables={payables} contactName={contactName} onClose={() => setOpening(false)} />}
    </section>
  );
}

type Tpl = { id: string; name: string; purpose: 'pagamento' | 'geral'; title: string; content: string; categoryId: number | null; categoryName: string | null; groupId: number | null; groupName: string | null; type: number; urgency: number; entityMode: 'interno' | 'cliente' | 'escolher' };
type Ctx = { vars: Record<string, string | null>; linked: Opt | null; docs: { id: string; kind: string; name: string; size: number }[]; maxUploadBytes: number; maxFiles: number };
const mb = (n: number) => (n >= 1024 * 1024 * 1024 ? `${(n / 1024 / 1024 / 1024).toFixed(1)} GB` : `${Math.round(n / 1024 / 1024)} MB`);
const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * Abrir chamado no GLPI de qualquer origem. "Para quem": interno (entidade da própria empresa) ou a entidade do cliente.
 * Modelo de chamado preenche título, descrição, categoria e grupo com os dados da origem; anexos vão para o GLPI.
 */
export function OpenGlpiTicket({ origin, onClose, payables, contactName, canRemember }: { origin: GlpiOrigin; onClose: () => void; payables?: { id: string; label: string }[]; contactName?: string; canRemember?: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [payableId, setPayableId] = useState(origin.kind === 'orcamento' ? origin.payableId ?? payables?.[0]?.id ?? '' : '');
  const ctxQ = useQuery({
    queryKey: ['glpi', 'context', origin, payableId],
    queryFn: () => api<Ctx>(`/glpi/context${qs({ kind: origin.kind, id: 'id' in origin ? origin.id : undefined, payableId: payableId || undefined })}`),
  });
  const purpose = origin.kind === 'orcamento' ? 'pagamento' : 'geral';
  const tpls = useQuery({ queryKey: ['glpi', 'templates', purpose], staleTime: 60_000, queryFn: () => api<{ items: Tpl[] }>(`/glpi/templates?purpose=${purpose}`) });
  const [tplId, setTplId] = useState('');
  const [who, setWho] = useState<'interno' | 'cliente'>(origin.kind === 'oportunidade' || origin.kind === 'conta' ? 'cliente' : 'interno');
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 300);
  const [f, setF] = useState({ entityId: '', categoryId: '', groupId: '', type: '2', urgency: '3', title: '', content: '', remember: true, billable: false });
  const [files, setFiles] = useState<File[]>([]);
  const [docIds, setDocIds] = useState<string[]>([]);
  const ents = useQuery({ queryKey: ['glpi', 'entities', dq], enabled: who === 'cliente', queryFn: () => api<{ items: Opt[] }>(`/glpi/entities${qs({ q: dq || undefined })}`) });
  const cats = useQuery({ queryKey: ['glpi', 'categories'], staleTime: 5 * 60_000, queryFn: () => api<{ items: Opt[] }>('/glpi/categories') });
  const groups = useQuery({ queryKey: ['glpi', 'groups'], staleTime: 5 * 60_000, queryFn: () => api<{ items: Opt[] }>('/glpi/groups') });
  const linked = ctxQ.data?.linked ?? null;
  useEffect(() => { if (linked && !f.entityId) setF((x) => ({ ...x, entityId: String(linked.id) })); }, [linked]); // eslint-disable-line react-hooks/exhaustive-deps
  // orçamento: o modelo de pagamento já vem escolhido e os documentos do lançamento já vêm marcados
  useEffect(() => { if (!tplId && purpose === 'pagamento' && tpls.data?.items.length) setTplId(tpls.data.items.find((x) => x.purpose === 'pagamento')?.id ?? ''); }, [tpls.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ctxQ.data?.docs.length && !docIds.length) setDocIds(ctxQ.data.docs.filter((d) => ['nota_fiscal', 'comprovante', 'pedido', 'anexo'].includes(d.kind)).map((d) => d.id)); }, [ctxQ.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const tpl = tpls.data?.items.find((x) => x.id === tplId) ?? null;
  // aplicar o modelo (e reaplicar quando muda o título a pagar): preenche com os dados reais; o que faltar fica "—"
  const [missing, setMissing] = useState<string[]>([]);
  useEffect(() => {
    if (!tpl || !ctxQ.data) return;
    const t1 = renderGlpiTemplate(tpl.title, ctxQ.data.vars), t2 = renderGlpiTemplate(tpl.content, ctxQ.data.vars);
    setMissing([...new Set([...t1.missing, ...t2.missing])]);
    setF((x) => ({ ...x, title: t1.text.slice(0, 250), content: t2.text, type: String(tpl.type), urgency: String(tpl.urgency), categoryId: tpl.categoryId ? String(tpl.categoryId) : x.categoryId, groupId: tpl.groupId ? String(tpl.groupId) : x.groupId }));
    if (tpl.entityMode === 'interno') setWho('interno'); else if (tpl.entityMode === 'cliente') setWho('cliente');
  }, [tplId, ctxQ.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const entityOpts = [...(linked && !ents.data?.items.some((e) => e.id === linked.id) ? [{ id: linked.id, name: linked.name ?? `Entidade ${linked.id}` }] : []), ...(ents.data?.items ?? [])];
  const nameOf = (list: Opt[] | undefined, id: string) => list?.find((x) => String(x.id) === id)?.name ?? (tpl && String(tpl.categoryId) === id ? tpl.categoryName : tpl && String(tpl.groupId) === id ? tpl.groupName : null);
  const maxBytes = ctxQ.data?.maxUploadBytes ?? 500 * 1024 * 1024, maxFiles = ctxQ.data?.maxFiles ?? 20;
  const [progress, setProgress] = useState<{ sent: number; total: number } | null>(null);
  const addFiles = (list: FileList | null) => {
    const add = [...(list ?? [])];
    const big = add.find((x) => x.size > maxBytes);
    if (big) { toast({ tone: 'error', message: `“${big.name}” passa de ${mb(maxBytes)}. O limite é ajustável na integração do GLPI.` }); return; }
    if (files.length + docIds.length + add.length > maxFiles) { toast({ tone: 'error', message: `No máximo ${maxFiles} anexos por chamado.` }); return; }
    setFiles([...files, ...add]);
  };
  // arquivos vão em partes de 8 MB antes de abrir o chamado (cabem no limite do proxy e não estouram a memória)
  const uploadAll = async () => {
    const total = files.reduce((n, x) => n + x.size, 0);
    let sent = 0;
    setProgress({ sent, total });
    const ids: string[] = [];
    for (const x of files) {
      const u = await api<{ id: string; chunkBytes: number; chunks: number }>('/glpi/uploads', { method: 'POST', body: { name: x.name, mime: x.type || 'application/octet-stream', size: x.size } });
      for (let n = 0; n < u.chunks; n++) {
        const part = x.slice(n * u.chunkBytes, Math.min(x.size, (n + 1) * u.chunkBytes));
        let tries = 0;
        for (;;) {
          try { await api(`/glpi/uploads/${u.id}/chunks/${n}`, { method: 'PUT', binary: part }); break; }
          catch (e) { if (++tries >= 3) throw e; await new Promise((r) => setTimeout(r, 1500 * tries)); }
        }
        sent += part.size;
        setProgress({ sent, total });
      }
      ids.push(u.id);
    }
    return ids;
  };
  const mut = useMutation({
    mutationFn: async () => { const uploadIds = files.length ? await uploadAll() : []; return api<{ glpiId: number; warning: string | null; attachments: number; sending: number; internal: boolean }>('/glpi-tickets', {
      method: 'POST',
      body: {
        origin: origin.kind === 'orcamento' ? { ...origin, payableId: payableId || null } : origin,
        entityId: who === 'interno' ? null : Number(f.entityId), entityName: who === 'interno' ? null : nameOf(entityOpts, f.entityId),
        categoryId: f.categoryId ? Number(f.categoryId) : null, categoryName: nameOf(cats.data?.items, f.categoryId),
        groupId: f.groupId ? Number(f.groupId) : null, groupName: nameOf(groups.data?.items, f.groupId),
        type: Number(f.type), urgency: Number(f.urgency), title: f.title, content: f.content, rememberEntity: f.remember, templateId: tplId || null,
        billable: who !== 'interno' && (origin.kind === 'oportunidade' || origin.kind === 'conta') && f.billable,
        uploadIds,
        budgetDocumentIds: docIds,
      },
    }); },
    onSettled: () => setProgress(null),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['glpi'] });
      for (const k of ['tasks', 'activities', 'timeline', 'opp-tasks', 'budget']) void qc.invalidateQueries({ queryKey: [k] });
      toast({ tone: r.warning ? 'error' : 'success', message: r.warning ?? `Chamado #${r.glpiId} aberto no GLPI${r.internal ? ' (interno)' : ''}${r.attachments ? ` com ${r.attachments} anexo(s)` : ''}${r.sending ? `; ${r.sending} anexo(s) grande(s) seguem sendo enviados ao GLPI` : ''}. Tarefa de acompanhamento com SLA de 48h criada.` });
      onClose();
    },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const valid = (who === 'interno' || f.entityId !== '') && f.title.trim().length >= 5 && f.content.trim().length >= 10;
  const where = origin.kind === 'oportunidade' ? 'O código da negociação' : origin.kind === 'conta' ? 'A conta' : origin.kind === 'orcamento' ? 'O lançamento do orçamento' : 'Seu nome';
  return (
    <Modal open onClose={onClose} title={origin.kind === 'orcamento' ? 'Abrir chamado de pagamento no GLPI' : 'Abrir chamado no GLPI'} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!valid} loading={mut.isPending} onClick={() => mut.mutate()}>Abrir chamado</Button></>}>
      <div className="space-y-4">
        {(ents.isError || cats.isError || ctxQ.isError) && <Notice tone="warning">{errMsg(ents.error ?? cats.error ?? ctxQ.error)}</Notice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Modelo de chamado" htmlFor="gl-tpl" hint={purpose === 'pagamento' ? 'Preenche com os dados do lançamento e do título' : undefined}>
            <Select id="gl-tpl" value={tplId} onChange={(e) => setTplId(e.target.value)}><option value="">Sem modelo</option>{tpls.data?.items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
          </FormField>
          {origin.kind === 'orcamento' && !!payables?.length && (
            <FormField label="Título a pagar" htmlFor="gl-pay"><Select id="gl-pay" value={payableId} onChange={(e) => setPayableId(e.target.value)}>{payables.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></FormField>
          )}
        </div>
        <fieldset className="rounded-md border border-line p-3">
          <legend className="px-1 text-sm font-semibold text-ink">Para quem é o chamado</legend>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="radio" name="gl-who" className="accent-primary" checked={who === 'interno'} onChange={() => setWho('interno')} />Interno (para a própria empresa)</label>
            <label className="flex items-center gap-2"><input type="radio" name="gl-who" className="accent-primary" checked={who === 'cliente'} onChange={() => setWho('cliente')} />Entidade de um cliente</label>
          </div>
          {who === 'interno' ? <p className="mt-2 text-xs text-muted">Sem entidade de cliente: o chamado é aberto na entidade da própria empresa no GLPI.</p> : (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <FormField label="Buscar entidade" htmlFor="gl-q" hint={linked ? 'Já usada para este cliente; busque para trocar' : contactName ? `Ex.: ${contactName}` : undefined}><Input id="gl-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome do cliente no GLPI" /></FormField>
              <FormField label="Entidade do cliente" htmlFor="gl-ent" required>
                <Select id="gl-ent" value={f.entityId} onChange={(e) => setF({ ...f, entityId: e.target.value })}>
                  <option value="">{ents.isLoading ? 'Carregando…' : entityOpts.length ? 'Escolha' : 'Nenhuma entidade encontrada'}</option>
                  {entityOpts.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </Select>
              </FormField>
              {canRemember !== false && origin.kind !== 'interno' && origin.kind !== 'orcamento' && <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="h-4 w-4 accent-primary" checked={f.remember} onChange={(e) => setF({ ...f, remember: e.target.checked })} />Lembrar esta entidade para o cliente</label>}
            </div>
          )}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Categoria" htmlFor="gl-cat"><Select id="gl-cat" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}><option value="">Sem categoria</option>{tpl?.categoryId && !cats.data?.items.some((c) => c.id === tpl.categoryId) && <option value={tpl.categoryId}>{tpl.categoryName}</option>}{cats.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></FormField>
          <FormField label="Grupo técnico" htmlFor="gl-grp"><Select id="gl-grp" value={f.groupId} onChange={(e) => setF({ ...f, groupId: e.target.value })}><option value="">Deixar para a triagem do GLPI</option>{tpl?.groupId && !groups.data?.items.some((g) => g.id === tpl.groupId) && <option value={tpl.groupId}>{tpl.groupName}</option>}{groups.data?.items.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select></FormField>
          <FormField label="Tipo" htmlFor="gl-type"><Select id="gl-type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{Object.entries(GLPI_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
          <FormField label="Urgência" htmlFor="gl-urg"><Select id="gl-urg" value={f.urgency} onChange={(e) => setF({ ...f, urgency: e.target.value })}>{Object.entries(GLPI_URGENCY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
        </div>
        {/* demanda do cliente que vai ser medida e faturada: entra nas entregas da Execução do contrato da conta */}
        {who !== 'interno' && (origin.kind === 'oportunidade' || origin.kind === 'conta') && (
          <label className={clsx('flex items-start gap-3 rounded-md border p-3 text-sm', f.billable ? 'border-primary bg-primary-soft' : 'border-line')}>
            <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-primary" checked={f.billable} onChange={(e) => setF({ ...f, billable: e.target.checked })} />
            <span><b className="text-ink">Para faturamento</b><span className="block text-muted">Demanda do cliente que será medida e faturada: aparece em Contrato → Execução → Entregas para faturamento.</span></span>
          </label>
        )}
        {!!missing.length && <Notice tone="warning">O modelo pede dados que esta origem não tem ({missing.join(', ')}): ficaram como “—”. Complete no texto se precisar.</Notice>}
        <FormField label="Título" htmlFor="gl-title" required><Input id="gl-title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex.: Viabilidade de link dedicado 200 Mb" /></FormField>
        <FormField label="Descrição" htmlFor="gl-content" required hint={`${where} e o seu nome vão junto no chamado`}><Textarea id="gl-content" rows={7} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} /></FormField>
        <div>
          <p className="mb-1 text-sm font-semibold text-ink">Anexos</p>
          {!!ctxQ.data?.docs.length && (
            <ul className="mb-2 space-y-1 text-sm">{ctxQ.data.docs.map((d) => <li key={d.id}><label className="flex items-center gap-2"><input type="checkbox" className="accent-primary" checked={docIds.includes(d.id)} onChange={(e) => setDocIds(e.target.checked ? [...docIds, d.id] : docIds.filter((x) => x !== d.id))} /><Paperclip className="h-3.5 w-3.5 text-muted" aria-hidden />{d.name}<span className="text-xs text-muted">· documento do lançamento · {kb(d.size)}</span></label></li>)}</ul>
          )}
          {!!files.length && <ul className="mb-2 space-y-1 text-sm">{files.map((x, i) => <li key={i} className="flex items-center gap-2"><Paperclip className="h-3.5 w-3.5 text-muted" aria-hidden />{x.name}<span className="text-xs text-muted">· {kb(x.size)}</span><button type="button" className="text-muted hover:text-danger" aria-label={`Tirar ${x.name}`} onClick={() => setFiles(files.filter((_, k) => k !== i))}><X className="h-4 w-4" /></button></li>)}</ul>}
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-sm border border-dashed border-line-strong px-3 py-2 text-sm font-semibold text-primary hover:bg-surface-2">
            <Paperclip className="h-4 w-4" />Incluir arquivos
            <input type="file" multiple className="sr-only" aria-label="Incluir anexos" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          </label>
          <span className="ml-2 text-xs text-muted">Até {maxFiles} arquivos de {mb(maxBytes)} cada (editais e documentos grandes cabem)</span>
          {progress && <div className="mt-2" role="status" aria-live="polite"><div className="h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full bg-primary transition-all" style={{ width: `${progress.total ? Math.round((progress.sent / progress.total) * 100) : 100}%` }} /></div><p className="mt-1 text-xs text-muted">Enviando anexos: {mb(progress.sent)} de {mb(progress.total)}</p></div>}
        </div>
      </div>
    </Modal>
  );
}
