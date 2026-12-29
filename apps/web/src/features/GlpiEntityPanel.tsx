/**
 * Entidade do GLPI da conta ou do contrato: vincula, desvincula e mostra os chamados lidos dessa entidade
 * (abertos, com prazo vencido, abertos e resolvidos no período, tempo médio de solução).
 * A leitura roda sozinha a cada 30 minutos; "Atualizar agora" lê na hora.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { GLPI_STATUS_LABELS, glpiTicketUrl, solveTimeText } from '@isp/domain';
import { api, qs } from '../lib/api';
import { fmtDate, fmtDateTime } from '../lib/format';
import { useDebounced } from '../lib/hooks';
import { Button, FormField, Input, Notice, Select } from '../components/ui/primitives';
import { Modal, useToast } from '../components/ui/overlay';
import { errMsg } from './contracts/shared';

type Link = { id: string; entityId: number; entityName: string | null; contractId: string | null; contractCode: string | number | null; createdAt: string };
type Ticket = { id: string; glpiId: number; entityName: string | null; title: string; categoryName: string | null; status: number; priority: number | null; openedAt: string; dueSolveAt: string | null; solvedAt: string | null; closedAt: string | null };
type View = {
  links: Link[]; scope: { contractId: string | null; entityIds: number[]; usingAccountEntities: boolean }; period: { from: string; to: string };
  summary: { open: number; overdue: number; openedInPeriod: number; solvedInPeriod: number; avgSolveHours: number | null };
  tickets: Ticket[]; sync: { lastSyncAt: string | null; errors: { entityId: number; error: string }[] };
};

const isOpen = (t: Ticket) => t.status < 5;
const isLate = (t: Ticket) => isOpen(t) && !!t.dueSolveAt && Date.parse(t.dueSolveAt) < Date.now();

export function GlpiEntityPanel({ contactId, contractId, contractCode, canEdit }: { contactId: string; contractId?: string; contractCode?: string | null; canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const status = useQuery({ queryKey: ['glpi', 'status'], queryFn: () => api<{ ready: boolean; baseUrl: string | null; message: string | null }>('/glpi/status'), staleTime: 60_000 });
  const key = ['glpi-entities', contactId, contractId ?? null];
  const v = useQuery({ queryKey: key, queryFn: () => api<View>(`/contacts/${contactId}/glpi-entities${qs({ contractId })}`) });
  const [adding, setAdding] = useState(false);
  const [onlyOpen, setOnlyOpen] = useState(true);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['glpi-entities', contactId] }); qc.invalidateQueries({ queryKey: ['cs-portfolio'] }); };
  const sync = useMutation({
    mutationFn: () => api<{ items: { entityId: number; read?: number; error?: string }[] }>(`/contacts/${contactId}/glpi-entities/sync`, { method: 'POST', body: {} }),
    onSuccess: (r) => { refresh(); const bad = r.items.filter((x) => x.error); toast(bad.length ? { tone: 'error', message: `O GLPI não respondeu para ${bad.length} entidade(s): ${bad[0]!.error ?? ''}` } : { tone: 'success', message: 'Chamados atualizados.' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const unlink = useMutation({
    mutationFn: (id: string) => api(`/contacts/${contactId}/glpi-entities/${id}`, { method: 'DELETE' }),
    onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Entidade desvinculada. Os chamados dela saem desta tela.' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });

  const d = v.data;
  const mine = d ? (contractId ? d.links.filter((l) => l.contractId === contractId) : d.links) : [];
  const shownLinks = contractId && d?.scope.usingAccountEntities ? d.links.filter((l) => !l.contractId) : mine;
  const tickets = (d?.tickets ?? []).filter((t) => !onlyOpen || isOpen(t));
  const base = status.data?.baseUrl ?? null;

  return (
    <section className="card space-y-4 p-5" aria-labelledby={`glpi-ent-${contractId ?? 'conta'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`glpi-ent-${contractId ?? 'conta'}`} className="text-lg font-bold text-ink">Entidade no GLPI</h2>
          <p className="text-sm text-muted">{contractId
            ? 'Os chamados deste contrato vêm da entidade dele no GLPI. Sem entidade própria, valem as entidades da conta.'
            : 'Os chamados da conta vêm das entidades dela no GLPI (subentidades incluídas). A leitura é automática a cada 30 minutos.'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!!d?.scope.entityIds.length && <Button variant="secondary" onClick={() => sync.mutate()} disabled={sync.isPending || !status.data?.ready}>{sync.isPending ? 'Lendo…' : 'Atualizar agora'}</Button>}
          {canEdit && status.data?.ready && <Button variant="primary" onClick={() => setAdding(true)}>{contractId && mine.length ? 'Trocar entidade' : 'Vincular entidade'}</Button>}
        </div>
      </div>

      {status.data && !status.data.ready && <Notice tone="warning">{status.data.message ?? 'A integração com o GLPI não está pronta.'}</Notice>}
      {v.isError && <Notice tone="warning">{errMsg(v.error)}</Notice>}

      {d && (
        <>
          {shownLinks.length === 0 ? (
            <p className="border border-dashed border-line-strong bg-surface-2 p-4 text-sm text-ink">
              {contractId ? 'Nem o contrato nem a conta têm entidade do GLPI vinculada.' : 'Nenhuma entidade do GLPI vinculada a esta conta.'} Sem ela, os chamados do cliente não aparecem no RevOps.
            </p>
          ) : (
            <ul className="flex flex-wrap gap-2" aria-label="Entidades vinculadas">
              {shownLinks.map((l) => (
                <li key={l.id} className="flex items-center gap-2 border border-line bg-surface-2 px-3 py-1.5 text-sm">
                  <span className="font-semibold text-ink">{l.entityName ?? `Entidade ${l.entityId}`}</span>
                  <span className="text-xs text-muted">#{l.entityId}{l.contractCode ? ` · contrato CT-${l.contractCode}` : contractId ? ' · da conta' : ''}</span>
                  {canEdit && (!contractId || l.contractId === contractId) && (
                    <button type="button" className="text-xs font-semibold text-danger hover:underline" disabled={unlink.isPending} onClick={() => unlink.mutate(l.id)} aria-label={`Desvincular ${l.entityName ?? l.entityId}`}>Desvincular</button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {d.scope.entityIds.length > 0 && (
            <>
              <ul className="grid grid-cols-2 gap-3 md:grid-cols-5" aria-label="Resumo dos chamados">
                {[
                  ['Abertos agora', `${d.summary.open}`, d.summary.open ? 'em atendimento' : 'nenhum'],
                  ['Com prazo vencido', `${d.summary.overdue}`, d.summary.overdue ? 'passaram do prazo de solução' : 'nenhum'],
                  ['Abertos no período', `${d.summary.openedInPeriod}`, `de ${fmtDate(d.period.from)} a ${fmtDate(d.period.to)}`],
                  ['Resolvidos no período', `${d.summary.solvedInPeriod}`, 'solucionados ou fechados'],
                  ['Tempo médio de solução', d.summary.avgSolveHours === null ? '—' : solveTimeText(d.summary.avgSolveHours), d.summary.avgSolveHours === null ? 'nenhum resolvido no período' : 'dos resolvidos no período'],
                ].map(([l, val, h], i) => (
                  <li key={l} className="bg-surface-2 p-3"><p className="text-xs text-muted">{l}</p><p className={clsx('num font-display text-2xl font-bold', i === 1 && d.summary.overdue ? 'text-danger' : 'text-ink')}>{val}</p><p className="text-xs text-muted">{h}</p></li>
                ))}
              </ul>
              {d.sync.errors.length > 0 && <Notice tone="warning">A última leitura falhou em {d.sync.errors.length} entidade(s): {d.sync.errors[0]!.error}</Notice>}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted">{d.sync.lastSyncAt ? `Lido do GLPI em ${fmtDateTime(d.sync.lastSyncAt)}.` : 'Ainda não lido do GLPI.'}</p>
                <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> Só os abertos</label>
              </div>
              {!tickets.length ? <p className="text-sm text-muted">{onlyOpen ? 'Nenhum chamado aberto.' : 'Nenhum chamado lido.'}</p> : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-sm">
                    <thead className="bg-surface-2 text-left text-xs uppercase tracking-wide text-muted"><tr>
                      <th scope="col" className="px-3 py-2">Chamado</th><th scope="col" className="px-3 py-2">Situação</th><th scope="col" className="px-3 py-2">Aberto em</th><th scope="col" className="px-3 py-2">Prazo de solução</th><th scope="col" className="px-3 py-2">Entidade</th>
                    </tr></thead>
                    <tbody className="divide-y divide-line">{tickets.map((t) => (
                      <tr key={t.id}>
                        <th scope="row" className="px-3 py-2 text-left font-normal">
                          {base ? <a href={glpiTicketUrl(base, t.glpiId)} target="_blank" rel="noreferrer" className="font-semibold text-ink hover:underline">#{t.glpiId} · {t.title}</a> : <span className="font-semibold text-ink">#{t.glpiId} · {t.title}</span>}
                          {t.categoryName && <span className="block text-xs text-muted">{t.categoryName}</span>}
                        </th>
                        <td className="px-3 py-2">{GLPI_STATUS_LABELS[t.status] ?? `Situação ${t.status}`}</td>
                        <td className="px-3 py-2">{fmtDate(t.openedAt)}</td>
                        <td className={clsx('px-3 py-2', isLate(t) && 'font-semibold text-danger')}>{t.dueSolveAt ? `${fmtDateTime(t.dueSolveAt)}${isLate(t) ? ' · vencido' : ''}` : '—'}</td>
                        <td className="px-3 py-2 text-muted">{t.entityName ?? '—'}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}
      {adding && <LinkDialog contactId={contactId} contractId={contractId} contractCode={contractCode} onClose={() => setAdding(false)} onDone={refresh} />}
    </section>
  );
}

function LinkDialog({ contactId, contractId, contractCode, onClose, onDone }: { contactId: string; contractId?: string; contractCode?: string | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 300);
  const [sel, setSel] = useState('');
  const ents = useQuery({ queryKey: ['glpi', 'entities', dq], queryFn: () => api<{ items: { id: number; name: string }[] }>(`/glpi/entities${qs({ q: dq || undefined })}`) });
  const pick = ents.data?.items.find((e) => String(e.id) === sel) ?? null;
  const save = useMutation({
    mutationFn: () => api<{ id: string; warning: string | null }>(`/contacts/${contactId}/glpi-entities`, { method: 'POST', body: { entityId: pick!.id, entityName: pick!.name, contractId: contractId ?? null } }),
    onSuccess: (r) => { onDone(); toast(r.warning ? { tone: 'error', message: `Vinculada, mas a leitura dos chamados falhou: ${r.warning}` } : { tone: 'success', message: 'Entidade vinculada e chamados lidos.' }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  return (
    <Modal open title={contractId ? `Entidade do GLPI do contrato${contractCode ? ` ${contractCode}` : ''}` : 'Vincular entidade do GLPI à conta'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!pick || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Vinculando…' : 'Vincular'}</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-muted">{contractId ? 'O contrato fica com uma entidade só; vincular outra substitui a atual.' : 'A conta pode ter mais de uma entidade (por exemplo, uma por unidade). A primeira também passa a ser a sugerida ao abrir chamado.'}</p>
        <FormField label="Buscar entidade" htmlFor="glpi-ent-q"><Input id="glpi-ent-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome da entidade no GLPI" /></FormField>
        <FormField label="Entidade" htmlFor="glpi-ent-sel">
          <Select id="glpi-ent-sel" value={sel} onChange={(e) => setSel(e.target.value)}>
            <option value="">{ents.isLoading ? 'Carregando…' : ents.isError ? 'O GLPI não respondeu' : 'Escolha'}</option>
            {ents.data?.items.map((e) => <option key={e.id} value={e.id}>{e.name} (#{e.id})</option>)}
          </Select>
        </FormField>
        {ents.isError && <Notice tone="warning">{errMsg(ents.error)}</Notice>}
      </div>
    </Modal>
  );
}
