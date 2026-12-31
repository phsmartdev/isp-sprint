/**
 * Chamados GLPI no celular (ADR-148): duas visões separadas (Recebidos e Requisitados) lidas da fila sincronizada,
 * detalhe com a linha do tempo lida agora no GLPI pela API do RevOps e resposta com trava de duplo envio.
 * O navegador nunca fala com o GLPI e nunca recebe token dele.
 */
import { useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowLeft, ExternalLink, Lock } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { fmtDateTime, fmtRelative } from '../lib/format';
import type { Boot } from './MobileApp';
import { BlockView, Card, blockOf } from './ui';
import { DealChip, TicketDeals, type DealSummary } from '../features/deals/Deals';

type Row = { deal?: { count: number; valueCents: number | null; hidden: number } | null; id: string; glpiId: number; title: string; client: string | null; groups: string[]; situation: string; situationLabel: string; assignees: string[]; unassigned: boolean; due: string | null; dueText: string };
type Queue = { configured: { enabled: boolean; glpi: boolean }; lastSyncAt: string | null; lastError: string | null; pending: Row[]; kpi: { open: number; late: number; unassigned: number } };
type Detail = {
  id: string; glpiId: number; title: string; entity: string | null; category: string | null; requester: string | null; statusName: string | null; priority: number | null;
  groups: string[]; assignees: string[]; unassigned: boolean; openedAt: string | null; due: string | null; situation: string | null; situationLabel: string | null;
  firstResponse: { at: string; by: string | null } | null; lastSyncAt: string | null; approvalsPending: number;
  timeline: { state: 'available' | 'unavailable'; items: { id: string; kind: string; author: string | null; text: string; isPrivate: boolean; at: string | null }[]; error?: string };
  canReply: boolean; canPrivate: boolean; glpiUrl: string | null;
  deal: DealSummary;
};
type SendResult = { status: 'enviando' | 'confirmado' | 'falhou' | 'incerto'; duplicate: boolean; externalId: string | null };

const SIT_TONE: Record<string, string> = { atrasado: 'bg-danger-soft text-danger-text', a_vencer: 'bg-warning-soft text-warning-text', no_prazo: 'bg-success-soft text-success-text' };
const FILTERS = [{ key: '', label: 'Todos' }, { key: 'atrasado', label: 'Atrasados' }, { key: 'a_vencer', label: 'A vencer' }, { key: 'sem_executor', label: 'Sem executor' }] as const;
const KIND_LABEL: Record<string, string> = { followup: 'Acompanhamento', task: 'Tarefa', solution: 'Solução', validation: 'Aprovação', document: 'Documento' };

export function ChamadosScreen({ boot }: { boot: Boot }) {
  const [sp, setSp] = useSearchParams();
  const view = sp.get('visao') === 'requisitados' ? 'requisitados' : 'atribuidos';
  const filter = sp.get('filtro') ?? '';
  const q = useQuery({ queryKey: ['gestao-mobile', 'planned', view], enabled: boot.sections.chamados, retry: false, queryFn: () => api<Queue>(`/dados-planejados?view=${view}`) });
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const stale = (d: Queue) => (d.lastError ? `última sincronização com erro (${fmtRelative(d.lastSyncAt)})` : null);
  const offline = (d: Queue) => (!d.configured.glpi || !d.configured.enabled ? 'integração GLPI não configurada ou pausada' : null);
  return (
    <>
      <h1 className="px-1 text-lg font-extrabold text-ink">Chamados</h1>
      <div role="tablist" aria-label="Visão dos chamados" className="grid grid-cols-2 border border-line bg-surface">
        {([['atribuidos', 'Recebidos'], ['requisitados', 'Requisitados']] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={view === k} type="button" onClick={() => set('visao', k === 'atribuidos' ? '' : k)} className={clsx('min-h-11 text-sm font-semibold', view === k ? 'bg-primary text-on-primary' : 'text-text')}>{l}</button>
        ))}
      </div>
      <p className="px-1 text-xs text-muted">{view === 'atribuidos' ? 'Chamados com você ou com os grupos que você integra no GLPI.' : 'Chamados que você abriu ou acompanha como requerente.'}</p>
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label="Filtro">
        {FILTERS.map((f) => <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => set('filtro', f.key)} className={clsx('min-h-11 shrink-0 border px-3 text-sm font-semibold', filter === f.key ? 'border-primary bg-primary-soft text-primary-text' : 'border-line bg-surface text-text')}>{f.label}</button>)}
      </div>
      <Card title={view === 'atribuidos' ? 'Recebidos' : 'Requisitados'} source="Fila sincronizada do GLPI" updatedAt={q.data?.lastSyncAt}>
        <BlockView b={boot.sections.chamados ? blockOf(q, stale, offline) : { state: 'restricted' }}>
          {(d) => {
            const rows = d.pending.filter((r) => !filter || (filter === 'sem_executor' ? r.unassigned : r.situation === filter));
            return rows.length ? (
              <ul className="divide-y divide-line">
                {rows.map((r) => (
                  <li key={r.id}>
                    <Link to={`/gestao-mobile/chamados/${r.id}`} className="block min-h-11 py-3">
                      <div className="flex items-start justify-between gap-2">
                        <p className="min-w-0 font-semibold text-ink">#{r.glpiId} · {r.title}</p>
                        <span className={clsx('shrink-0 px-1.5 py-0.5 text-[11px] font-bold', SIT_TONE[r.situation] ?? 'bg-surface-2 text-text')}>{r.situationLabel}</span>
                      </div>
                      <p className="text-xs text-text">{r.client ?? 'sem cliente'} · {r.dueText}</p>
                      {r.deal && <DealChip d={r.deal} className="mt-1" />}
                      <p className="text-xs text-muted">{r.unassigned ? <b className="text-danger-text">sem executor</b> : r.assignees.join(', ')}{r.groups.length ? ` · ${r.groups.join(', ')}` : ''}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">Nenhum chamado {filter ? 'neste filtro' : 'em aberto nesta visão'}.</p>;
          }}
        </BlockView>
      </Card>
    </>
  );
}

export function ChamadoScreen() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['gestao-mobile', 'chamado', id], retry: false, queryFn: () => api<Detail>(`/gestao-mobile/chamados/${id}`) });
  return (
    <>
      <Link to="/gestao-mobile/chamados" className="inline-flex min-h-11 items-center gap-1 px-1 text-sm font-semibold text-primary"><ArrowLeft className="h-4 w-4" aria-hidden />Chamados</Link>
      <BlockView b={blockOf(q)} empty="Chamado não encontrado ou fora do seu acesso.">
        {(d) => (
          <>
            <Card title={`Chamado #${d.glpiId}`} source="Fila sincronizada do GLPI" updatedAt={d.lastSyncAt}>
              <p className="font-bold text-ink">{d.title}</p>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                <dt className="text-muted">Situação</dt><dd className="min-w-0 font-semibold">{d.situationLabel ?? d.statusName ?? 'N/D'}</dd>
                <dt className="text-muted">Prazo</dt><dd className="min-w-0">{d.due ? fmtDateTime(d.due) : 'sem prazo'}</dd>
                <dt className="text-muted">Cliente</dt><dd className="min-w-0">{d.entity ?? 'N/D'}</dd>
                <dt className="text-muted">Requerente</dt><dd className="min-w-0">{d.requester ?? 'N/D'}</dd>
                <dt className="text-muted">Executor</dt><dd className="min-w-0">{d.unassigned ? <b className="text-danger-text">sem executor</b> : d.assignees.join(', ')}</dd>
                <dt className="text-muted">Grupo</dt><dd className="min-w-0">{d.groups.join(', ') || 'N/D'}</dd>
                <dt className="text-muted">1ª resposta</dt><dd className="min-w-0">{d.firstResponse ? `${fmtDateTime(d.firstResponse.at)}${d.firstResponse.by ? ` · ${d.firstResponse.by}` : ''}` : 'ainda não'}</dd>
              </dl>
              {d.approvalsPending > 0 && <p className="mt-2 border-l-4 border-warning bg-warning-soft px-2 py-1 text-xs font-semibold text-warning-text">{d.approvalsPending} aprovação(ões) pendente(s) no GLPI: aprove no GLPI, onde a sua identidade é conferida.</p>}
              {d.glpiUrl && <a href={d.glpiUrl} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary">Abrir no GLPI (assumir, encaminhar, status)<ExternalLink className="h-4 w-4" aria-hidden /></a>}
            </Card>
            <Card title="Quanto vale para a BK" source="Oportunidades vinculadas no RevOps"><TicketDeals queueId={d.id} initial={d.deal} /></Card>
            {d.canReply ? <Reply d={d} /> : <Card title="Responder"><p className="text-sm text-muted">{d.timeline.state === 'unavailable' && d.timeline.error ? d.timeline.error : 'Este chamado não aceita resposta por aqui (fechado ou sem integração).'}</p></Card>}
            <Card title="Histórico" source="GLPI, lido agora">
              {d.timeline.state === 'unavailable'
                ? <p className="text-sm text-warning-text">Indisponível: {d.timeline.error ?? 'não foi possível ler o GLPI.'}</p>
                : d.timeline.items.length ? (
                  <ol className="space-y-3">
                    {d.timeline.items.map((e) => (
                      <li key={e.id} className={clsx('border-l-4 pl-3', e.isPrivate ? 'border-warning' : 'border-line')}>
                        <p className="text-xs text-muted">{KIND_LABEL[e.kind] ?? e.kind}{e.isPrivate ? ' · privado' : ''} · {e.author ?? 'GLPI'} · {e.at ? fmtDateTime(e.at) : ''}</p>
                        <p className="whitespace-pre-wrap break-words text-sm text-ink">{e.text}</p>
                      </li>
                    ))}
                  </ol>
                ) : <p className="text-sm text-muted">Sem registros no histórico.</p>}
            </Card>
          </>
        )}
      </BlockView>
    </>
  );
}

function Reply({ d }: { d: Detail }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [priv, setPriv] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // a mesma chave enquanto o texto é o mesmo: reenviar depois de uma falha de rede não duplica no GLPI
  const keyRef = useRef<{ text: string; priv: boolean; key: string } | null>(null);
  const key = useMemo(() => () => {
    if (!keyRef.current || keyRef.current.text !== text || keyRef.current.priv !== priv) keyRef.current = { text, priv, key: crypto.randomUUID() };
    return keyRef.current.key;
  }, [text, priv]);
  const m = useMutation({
    mutationFn: () => api<SendResult>(`/gestao-mobile/chamados/${d.id}/acompanhamentos`, { method: 'POST', body: { text, isPrivate: priv, idempotencyKey: key() } }),
    onSuccess: (r) => {
      setConfirming(false);
      if (r.status === 'confirmado') { setText(''); keyRef.current = null; void qc.invalidateQueries({ queryKey: ['gestao-mobile', 'chamado', d.id] }); }
    },
    onError: () => setConfirming(false),
  });
  const res = m.data;
  const err = m.error instanceof ApiError ? m.error.message : m.error ? 'Sem conexão. Nada foi confirmado; tente de novo (não duplica).' : null;
  return (
    <Card title="Responder">
      {d.canPrivate && (
        <div role="radiogroup" aria-label="Tipo de resposta" className="mb-2 grid grid-cols-2 border border-line">
          <button type="button" role="radio" aria-checked={!priv} onClick={() => setPriv(false)} className={clsx('min-h-11 text-sm font-semibold', !priv ? 'bg-primary text-on-primary' : 'text-text')}>Resposta ao cliente</button>
          <button type="button" role="radio" aria-checked={priv} onClick={() => setPriv(true)} className={clsx('inline-flex min-h-11 items-center justify-center gap-1 text-sm font-semibold', priv ? 'bg-warning text-white' : 'text-text')}><Lock className="h-4 w-4" aria-hidden />Nota privada</button>
        </div>
      )}
      <label className="block text-xs font-semibold text-muted" htmlFor="gm-reply">{priv ? 'Nota privada (só a equipe vê)' : 'Acompanhamento público (o requerente vê)'}</label>
      <textarea id="gm-reply" value={text} onChange={(e) => { setText(e.target.value); setConfirming(false); }} rows={4} maxLength={10000} className="mt-1 w-full border border-line bg-bg p-2 text-base text-ink" />
      {res && <p role="status" className={clsx('mt-2 text-sm font-semibold', res.status === 'confirmado' ? 'text-success-text' : res.status === 'incerto' || res.status === 'enviando' ? 'text-warning-text' : 'text-danger-text')}>
        {res.status === 'confirmado' ? `Registrado no GLPI${res.duplicate ? ' (já tinha sido enviado)' : ''}.` : res.status === 'incerto' ? 'Enviado, mas o GLPI não confirmou ainda. Confira o histórico antes de reenviar; reenviar o mesmo texto não duplica.' : res.status === 'enviando' ? 'Ainda enviando. Aguarde e confira o histórico.' : 'O GLPI recusou. Nada foi registrado.'}
      </p>}
      {err && <p role="alert" className="mt-2 text-sm font-semibold text-danger-text">{err}</p>}
      {!confirming
        ? <button type="button" disabled={text.trim().length < 3 || m.isPending} onClick={() => setConfirming(true)} className="mt-2 min-h-11 w-full bg-primary font-semibold text-on-primary disabled:opacity-50">Revisar e enviar</button>
        : <div className="mt-2 border border-line p-3">
            <p className="text-sm text-ink">Enviar {priv ? <b>nota privada</b> : <b>resposta ao cliente</b>} no chamado #{d.glpiId}?</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setConfirming(false)} className="min-h-11 border border-line font-semibold text-ink">Voltar</button>
              <button type="button" disabled={m.isPending} onClick={() => m.mutate()} className="min-h-11 bg-primary font-semibold text-on-primary disabled:opacity-50">{m.isPending ? 'Enviando…' : 'Confirmar envio'}</button>
            </div>
          </div>}
    </Card>
  );
}
