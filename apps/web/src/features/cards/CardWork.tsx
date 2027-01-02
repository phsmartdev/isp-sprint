/**
 * Execução do cartão (tarefas de qualquer quadro e cartões do Marketing): checklist com responsável, prazo,
 * custo previsto × realizado e situação; evidências (arquivos e vínculos); setores marcados (dependência externa).
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, Download, ExternalLink, Link2, Lock, Paperclip, Pencil, Trash2 } from 'lucide-react';
import { BOARD_KEYS, BOARD_LABELS, CHECKLIST_STATUS_LABELS, CHECKLIST_STATUSES, type BoardKey, type CardType, type ChecklistStatus } from '@isp/domain';
import { api, qs } from '../../lib/api';
import { fmtBRL, fmtDate } from '../../lib/format';
import { useDebounced, useLookups } from '../../lib/hooks';
import { fileToBase64, fmtBytes, MAX_UPLOAD_BYTES } from '../../lib/files';
import { Button, FormField, Input, Notice, Select } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/overlay';
import { MoneyInput } from '../DealFields';
import { errMsg } from '../contracts/shared';

export type CardSummary = { type: CardType; id: string; ref: string; title: string; boardLabel: string | null; ownerName: string; dueOn: string | null; statusLabel: string; done: boolean; canOpen: boolean; url: string | null };
type Item = { id: string; text: string; done: boolean; status: ChecklistStatus; ownerId: string | null; dueOn: string | null; plannedCents: number | null; actualCents: number | null; late: boolean; mine: boolean; doneAt?: string | null };
export type Work = {
  card: { type: CardType; id: string; ref: string; title: string; board: BoardKey | null; boardLabel: string | null };
  can: { edit: boolean; tick: boolean };
  checklist: Item[];
  totals: { total: number; done: number; doing: number; overdue: number; plannedCents: number | null; actualCents: number | null };
  people: string[] | null;
  files: { id: string; name: string; sizeBytes: number; uploadedBy: string | null; uploadedByName: string | null; createdAt: string }[];
  links: { id: string; kind: 'url' | 'oportunidade' | 'tarefa' | 'mkt'; url: string | null; label: string; note: string | null; createdBy: string | null; createdByName: string | null; card: CardSummary | null; oppUrl: string | null }[];
  sectors: { id: string; board: BoardKey; label: string; reason: string | null; createdByName: string | null; createdAt: string; mine: boolean }[];
  mySectors: BoardKey[];
};

export const workKey = (type: CardType, id: string) => ['card-work', type, id];
export const useCardWork = (type: CardType, id: string | null) => useQuery({ queryKey: workKey(type, id ?? ''), enabled: !!id, queryFn: () => api<Work>(`/cards/${type}/${id}/work`) });

const STATUS_TONE: Record<ChecklistStatus, string> = { a_fazer: 'border-line-strong bg-surface text-ink', em_andamento: 'border-primary bg-primary-soft text-primary-text', feito: 'border-success bg-success-soft text-success-text' };

export function CardWork({ type, id, sections = ['checklist', 'evidencias', 'setores'] }: { type: CardType; id: string; sections?: ('checklist' | 'evidencias' | 'setores')[] }) {
  const w = useCardWork(type, id);
  if (w.isError) return <Notice tone="warning">{errMsg(w.error)}</Notice>;
  if (!w.data) return <p className="text-sm text-muted">Carregando…</p>;
  return (
    <div className="space-y-6">
      {sections.includes('checklist') && <Checklist w={w.data} />}
      {sections.includes('evidencias') && <Evidences w={w.data} />}
      {sections.includes('setores') && <Sectors w={w.data} />}
    </div>
  );
}

function useWorkMutation<B>(w: Work, path: string, method: 'POST' | 'DELETE' = 'POST') {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (body: B) => api<Work>(`/cards/${w.card.type}/${w.card.id}/${path}`, { method, body: method === 'DELETE' ? undefined : body }),
    onSuccess: (r) => { if (r && 'checklist' in r) qc.setQueryData(workKey(w.card.type, w.card.id), r); else void qc.invalidateQueries({ queryKey: workKey(w.card.type, w.card.id) }); void qc.invalidateQueries({ queryKey: ['tasks'] }); void qc.invalidateQueries({ queryKey: ['marketing'] }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
}

// ------------------------------------------------------------------ checklist
function Checklist({ w }: { w: Work }) {
  const users = useLookups().data?.users ?? [];
  const people = users.filter((u) => !w.people || w.people.includes(u.id));
  const run = useWorkMutation<Record<string, unknown>>(w, 'checklist');
  const [draft, setDraft] = useState({ text: '', ownerId: '', dueOn: '', planned: null as number | null });
  const t = w.totals;
  const add = () => {
    if (!draft.text.trim()) return;
    run.mutate({ op: 'add', text: draft.text.trim(), ownerId: draft.ownerId || null, dueOn: draft.dueOn || null, plannedCents: draft.planned === null ? null : Math.round(draft.planned * 100) }, { onSuccess: () => setDraft({ text: '', ownerId: draft.ownerId, dueOn: '', planned: null }) });
  };
  const name = (id: string | null) => users.find((u) => u.id === id)?.name ?? '—';

  return (
    <section aria-labelledby={`ck-${w.card.id}`}>
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
        <h3 id={`ck-${w.card.id}`} className="text-base font-bold text-ink">Checklist</h3>
        {t.total > 0 && <p className="num text-sm text-muted">{t.done} de {t.total} feitos{t.doing ? ` · ${t.doing} em andamento` : ''}{t.overdue ? <span className="font-semibold text-danger"> · {t.overdue} atrasado(s)</span> : ''}</p>}
      </div>
      {t.total > 0 && (
        <div className="mb-3 space-y-2">
          <div className="h-1.5 bg-line" aria-hidden><div className="h-1.5 bg-success" style={{ width: `${Math.round((t.done / t.total) * 100)}%` }} /></div>
          {(t.plannedCents !== null || t.actualCents !== null) && (
            <dl className="grid grid-cols-3 gap-2 text-sm">
              <div className="bg-surface-2 px-3 py-2"><dt className="text-xs text-muted">Custo previsto</dt><dd className="num font-semibold text-ink">{fmtBRL(t.plannedCents ?? 0)}</dd></div>
              <div className="bg-surface-2 px-3 py-2"><dt className="text-xs text-muted">Custo realizado</dt><dd className="num font-semibold text-ink">{t.actualCents === null ? '—' : fmtBRL(t.actualCents)}</dd></div>
              <div className="bg-surface-2 px-3 py-2"><dt className="text-xs text-muted">Realizado − previsto</dt>{t.actualCents === null ? <dd className="text-sm text-muted">Sem custo realizado</dd> : <dd className={clsx('num font-semibold', t.actualCents > (t.plannedCents ?? 0) ? 'text-danger' : 'text-success-text')}>{t.actualCents > (t.plannedCents ?? 0) ? '+' : ''}{fmtBRL(t.actualCents - (t.plannedCents ?? 0))}</dd>}</div>
            </dl>
          )}
        </div>
      )}
      {!w.checklist.length ? <p className="rounded-md border border-dashed border-line-strong px-4 py-5 text-center text-sm text-muted">Nenhum item. Quebre o trabalho em passos com responsável e prazo.</p> : (
        <ol className="space-y-2" aria-label="Itens do checklist">
          {w.checklist.map((i, n) => (
            <ChecklistRow key={i.id} i={i} n={n} last={n === w.checklist.length - 1} w={w} people={people} name={name} busy={run.isPending}
              upd={(patch, done) => run.mutate({ op: 'update', itemId: i.id, ...patch }, { onSuccess: done })}
              move={(to) => run.mutate({ op: 'move', itemId: i.id, to })} remove={() => run.mutate({ op: 'remove', itemId: i.id })} />
          ))}
        </ol>
      )}
      {w.can.edit && (
        <form aria-label="Incluir no checklist" className="mt-3 grid grid-cols-1 gap-2 rounded-md border border-line bg-surface-2/50 p-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <FormField label="Novo item" htmlFor={`ck-new-${w.card.id}`} className="sm:col-span-4"><Input id={`ck-new-${w.card.id}`} value={draft.text} maxLength={200} placeholder="O que fazer" onChange={(e) => setDraft({ ...draft, text: e.target.value })} /></FormField>
          <FormField label="Responsável" htmlFor={`ck-new-o-${w.card.id}`}><Select id={`ck-new-o-${w.card.id}`} value={draft.ownerId} onChange={(e) => setDraft({ ...draft, ownerId: e.target.value })}><option value="">Sem responsável</option>{people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></FormField>
          <FormField label="Prazo" htmlFor={`ck-new-d-${w.card.id}`}><Input id={`ck-new-d-${w.card.id}`} type="date" value={draft.dueOn} onChange={(e) => setDraft({ ...draft, dueOn: e.target.value })} /></FormField>
          <FormField label="Custo previsto" htmlFor={`ck-new-p-${w.card.id}`}><MoneyInput id={`ck-new-p-${w.card.id}`} value={draft.planned} onChange={(v) => setDraft({ ...draft, planned: v })} /></FormField>
          <Button type="submit" variant="primary" disabled={!draft.text.trim()} loading={run.isPending}>Incluir</Button>
        </form>
      )}
      {w.people && <p className="mt-1 text-xs text-muted">Responsáveis: só pessoas com acesso a {w.card.boardLabel}.</p>}
    </section>
  );
}

/**
 * Item do checklist: em leitura por padrão (texto, responsável, prazo e custos), com a situação sempre à mão para quem
 * executa e o botão Editar ao lado; editar abre o formulário do item e Salvar volta para a leitura (pedido do Paulo, 01/01/2027).
 */
function ChecklistRow({ i, n, last, w, people, name, busy, upd, move, remove }: {
  i: Item; n: number; last: boolean; w: Work; people: { id: string; name: string }[]; name: (id: string | null) => string; busy: boolean;
  upd: (patch: Record<string, unknown>, done?: () => void) => void; move: (to: number) => void; remove: () => void;
}) {
  const exec = w.can.tick || i.mine;
  const canEdit = w.can.edit || exec;
  const [editing, setEditing] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [f, setF] = useState({ text: i.text, ownerId: i.ownerId ?? '', dueOn: i.dueOn ?? '', planned: i.plannedCents === null ? null : i.plannedCents / 100, actual: i.actualCents === null ? null : i.actualCents / 100 });
  const open = () => { setF({ text: i.text, ownerId: i.ownerId ?? '', dueOn: i.dueOn ?? '', planned: i.plannedCents === null ? null : i.plannedCents / 100, actual: i.actualCents === null ? null : i.actualCents / 100 }); setEditing(true); };
  const cents = (v: number | null) => (v === null ? null : Math.round(v * 100));
  const save = () => {
    const patch: Record<string, unknown> = {};
    if (w.can.edit) {
      if (f.text.trim() && f.text.trim() !== i.text) patch.text = f.text.trim();
      if ((f.ownerId || null) !== i.ownerId) patch.ownerId = f.ownerId || null;
      if ((f.dueOn || null) !== i.dueOn) patch.dueOn = f.dueOn || null;
      if (cents(f.planned) !== i.plannedCents) patch.plannedCents = cents(f.planned);
    }
    if (exec && cents(f.actual) !== i.actualCents) patch.actualCents = cents(f.actual);
    if (!Object.keys(patch).length) { setEditing(false); return; }
    upd(patch, () => setEditing(false));
  };
  const meta = [
    i.ownerId ? name(i.ownerId) : 'Sem responsável',
    i.dueOn ? `até ${fmtDate(i.dueOn)}` : 'sem prazo',
    ...(i.plannedCents !== null ? [`previsto ${fmtBRL(i.plannedCents)}`] : []),
    ...(i.actualCents !== null ? [`realizado ${fmtBRL(i.actualCents)}`] : []),
  ];
  return (
    <li className={clsx('rounded-md border bg-surface transition-colors', editing ? 'border-primary/60 shadow-sm' : 'border-line hover:border-line-strong', i.done && !editing && 'bg-surface-2/60')}>
      <div className="flex items-start gap-3 px-3 py-2.5">
        <span className="num mt-1 w-5 shrink-0 text-right text-xs font-semibold text-faint" aria-hidden>{n + 1}</span>
        <div className="min-w-0 flex-1">
          <p className={clsx('break-words text-sm font-semibold [overflow-wrap:anywhere]', i.done ? 'text-muted line-through' : 'text-ink')}>{i.text}</p>
          <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted">
            {meta.map((m, k) => <span key={k} className={clsx(k === 1 && i.late && 'font-semibold text-danger')}>{k > 0 && <span aria-hidden className="mr-2 text-faint">·</span>}{m}</span>)}
          </p>
          {i.late && <p className="mt-0.5 text-xs font-semibold text-danger">Prazo vencido em {fmtDate(i.dueOn!)}</p>}
        </div>
        <Select aria-label={`Situação: ${i.text}`} value={i.status} disabled={!exec || busy} onChange={(e) => upd({ status: e.target.value })}
          className={clsx('h-8 w-36 shrink-0 rounded-full border text-xs font-semibold', STATUS_TONE[i.status])}>
          {CHECKLIST_STATUSES.map((s) => <option key={s} value={s}>{CHECKLIST_STATUS_LABELS[s]}</option>)}
        </Select>
        {canEdit && !editing && <Button size="sm" variant="ghost" icon={<Pencil className="h-3.5 w-3.5" />} aria-label={`Editar ${i.text}`} onClick={open}>Editar</Button>}
      </div>
      {editing && (
        <div className="space-y-3 border-t border-line px-3 pb-3 pt-3">
          {w.can.edit && <FormField label="Item" htmlFor={`ck-t-${i.id}`}><Input id={`ck-t-${i.id}`} value={f.text} maxLength={200} onChange={(e) => setF({ ...f, text: e.target.value })} /></FormField>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <FormField label="Responsável" htmlFor={`ck-o-${i.id}`}>
              {w.can.edit ? <Select id={`ck-o-${i.id}`} className="h-9" value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })}><option value="">Sem responsável</option>{people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>
                : <p className="py-2 text-sm text-ink">{name(i.ownerId)}</p>}
            </FormField>
            <FormField label="Prazo" htmlFor={`ck-d-${i.id}`}>
              {w.can.edit ? <Input id={`ck-d-${i.id}`} type="date" className="h-9" value={f.dueOn} onChange={(e) => setF({ ...f, dueOn: e.target.value })} /> : <p className="py-2 text-sm text-ink">{i.dueOn ? fmtDate(i.dueOn) : '—'}</p>}
            </FormField>
            <FormField label="Previsto" htmlFor={`ck-p-${i.id}`}>
              {w.can.edit ? <MoneyInput id={`ck-p-${i.id}`} value={f.planned} onChange={(v) => setF({ ...f, planned: v })} /> : <p className="num py-2 text-sm text-ink">{i.plannedCents === null ? '—' : fmtBRL(i.plannedCents)}</p>}
            </FormField>
            <FormField label="Realizado" htmlFor={`ck-a-${i.id}`}>
              {exec ? <MoneyInput id={`ck-a-${i.id}`} value={f.actual} onChange={(v) => setF({ ...f, actual: v })} /> : <p className="num py-2 text-sm text-ink">{i.actualCents === null ? '—' : fmtBRL(i.actualCents)}</p>}
            </FormField>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {w.can.edit && (
              <span className="flex items-center">
                <button type="button" className="p-1.5 text-muted hover:text-ink disabled:opacity-30" aria-label={`Subir ${i.text}`} disabled={n === 0} onClick={() => move(n - 1)}><ArrowUp className="h-4 w-4" /></button>
                <button type="button" className="p-1.5 text-muted hover:text-ink disabled:opacity-30" aria-label={`Descer ${i.text}`} disabled={last} onClick={() => move(n + 1)}><ArrowDown className="h-4 w-4" /></button>
                {confirmDel
                  ? <span className="ml-1 flex items-center gap-1"><Button size="sm" variant="danger" onClick={remove}>Retirar item</Button><Button size="sm" variant="ghost" onClick={() => setConfirmDel(false)}>Não</Button></span>
                  : <button type="button" className="p-1.5 text-danger hover:bg-danger-soft" aria-label={`Retirar ${i.text}`} onClick={() => setConfirmDel(true)}><Trash2 className="h-4 w-4" /></button>}
              </span>
            )}
            <span className="ml-auto flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancelar</Button>
              <Button size="sm" variant="primary" loading={busy} disabled={w.can.edit && !f.text.trim()} onClick={save}>Salvar</Button>
            </span>
          </div>
        </div>
      )}
    </li>
  );
}


// ------------------------------------------------------------------ evidências
function Evidences({ w }: { w: Work }) {
  const qc = useQueryClient();
  const toast = useToast();
  const canAdd = w.can.tick;
  const base = `/cards/${w.card.type}/${w.card.id}`;
  const refresh = () => qc.invalidateQueries({ queryKey: workKey(w.card.type, w.card.id) });
  const up = useMutation({
    mutationFn: async (file: File) => { if (file.size > MAX_UPLOAD_BYTES) throw new Error('Arquivo maior que 3 MB.'); return api(`${base}/files`, { method: 'POST', body: { name: file.name, mime: file.type, data: await fileToBase64(file) } }); },
    onSuccess: () => { void refresh(); toast({ tone: 'success', message: 'Evidência anexada.' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const delFile = useMutation({ mutationFn: (fid: string) => api(`${base}/files/${fid}`, { method: 'DELETE' }), onSuccess: () => void refresh(), onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const delLink = useMutation({ mutationFn: (lid: string) => api<Work>(`${base}/links/${lid}`, { method: 'DELETE' }), onSuccess: (r) => qc.setQueryData(workKey(w.card.type, w.card.id), r), onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const [adding, setAdding] = useState<null | 'url' | 'ref'>(null);
  const empty = !w.files.length && !w.links.length;

  return (
    <section aria-labelledby={`ev-${w.card.id}`}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 id={`ev-${w.card.id}`} className="text-base font-bold text-ink">Evidências</h3>
        {canAdd && (
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 border border-line-strong bg-surface px-3 text-sm font-semibold text-ink hover:bg-surface-2 focus-within:ring-2 focus-within:ring-primary">
              <Paperclip className="h-4 w-4" aria-hidden />{up.isPending ? 'Enviando…' : 'Anexar arquivo'}
              <input type="file" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) up.mutate(f); e.target.value = ''; }} />
            </label>
            <Button size="sm" variant="secondary" icon={<Link2 className="h-4 w-4" />} onClick={() => setAdding(adding === 'url' ? null : 'url')}>Link</Button>
            <Button size="sm" variant="secondary" onClick={() => setAdding(adding === 'ref' ? null : 'ref')}>Negociação ou tarefa</Button>
          </div>
        )}
      </div>
      {adding === 'url' && <AddUrl w={w} onDone={() => setAdding(null)} />}
      {adding === 'ref' && <AddRef w={w} onDone={() => setAdding(null)} />}
      {empty ? <p className="text-sm text-muted">Nenhuma evidência. Anexe fotos, documentos, links ou vincule a negociação e tarefas de outros setores.</p> : (
        <ul className="divide-y divide-line border border-line">
          {w.files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="w-24 shrink-0 text-xs font-semibold uppercase text-muted">Arquivo</span>
              <a className="min-w-0 flex-1 truncate font-semibold text-primary hover:underline" href={`/api/v1${base}/files/${f.id}`} download><Download className="mr-1 inline h-4 w-4" aria-hidden />{f.name}</a>
              <span className="text-xs text-muted">{fmtBytes(f.sizeBytes)} · {f.uploadedByName ?? '—'}</span>
              {w.can.edit && <button type="button" className="p-1 text-danger hover:bg-danger-soft" aria-label={`Retirar ${f.name}`} onClick={() => delFile.mutate(f.id)}><Trash2 className="h-4 w-4" /></button>}
            </li>
          ))}
          {w.links.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="w-24 shrink-0 text-xs font-semibold uppercase text-muted">{l.kind === 'url' ? 'Link' : l.kind === 'oportunidade' ? 'Negociação' : l.card?.boardLabel ?? 'Tarefa'}</span>
              <div className="min-w-0 flex-1">
                {l.kind === 'url' ? <a className="font-semibold text-primary hover:underline" href={l.url!} target="_blank" rel="noreferrer noopener"><ExternalLink className="mr-1 inline h-4 w-4" aria-hidden />{l.label}</a>
                  : l.kind === 'oportunidade' ? <a className="font-semibold text-primary hover:underline" href={l.oppUrl!}>{l.label}</a>
                    : l.card ? <RefCard c={l.card} /> : <span className="text-muted">{l.label} (indisponível)</span>}
                {l.note && <p className="text-xs text-muted">{l.note}</p>}
              </div>
              {(w.can.edit) && <button type="button" className="p-1 text-danger hover:bg-danger-soft" aria-label={`Retirar ${l.label}`} onClick={() => delLink.mutate(l.id)}><Trash2 className="h-4 w-4" /></button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function RefCard({ c }: { c: CardSummary }) {
  return (
    <span className="block">
      {c.url ? <a href={c.url} className="font-semibold text-primary hover:underline">{c.ref} · {c.title}</a>
        : <span className="font-semibold text-ink" title="Você não abre este quadro; vê o resumo porque o seu setor foi marcado"><Lock className="mr-1 inline h-3.5 w-3.5 text-muted" aria-label="Sem acesso ao quadro" />{c.ref} · {c.title}</span>}
      <span className="block text-xs text-muted">{c.boardLabel ?? 'Sem setor'} · {c.ownerName} · {c.dueOn ? `prazo ${fmtDate(c.dueOn)}` : 'sem prazo'} · <span className={clsx(c.done && 'text-success-text')}>{c.statusLabel}</span></span>
    </span>
  );
}

function AddUrl({ w, onDone }: { w: Work; onDone: () => void }) {
  const [f, setF] = useState({ url: '', label: '', note: '' });
  const add = useWorkMutation<Record<string, unknown>>(w, 'links');
  return (
    <form className="mb-3 grid grid-cols-1 gap-2 border border-line bg-surface-2 p-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); add.mutate({ kind: 'url', url: f.url, label: f.label || undefined, note: f.note || undefined }, { onSuccess: onDone }); }}>
      <FormField label="Endereço" htmlFor={`ev-u-${w.card.id}`}><Input id={`ev-u-${w.card.id}`} type="url" required placeholder="https://" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></FormField>
      <FormField label="Nome" htmlFor={`ev-l-${w.card.id}`}><Input id={`ev-l-${w.card.id}`} placeholder="Ex.: Fotos da fachada" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></FormField>
      <Button type="submit" variant="primary" loading={add.isPending} disabled={!f.url.trim()}>Vincular</Button>
    </form>
  );
}

function AddRef({ w, onDone }: { w: Work; onDone: () => void }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 300);
  const add = useWorkMutation<Record<string, unknown>>(w, 'links');
  const refs = useQuery({ queryKey: ['card-refs', w.card.type, w.card.id, dq], queryFn: () => api<{ opportunities: { kind: 'oportunidade'; id: string; label: string }[]; cards: { kind: CardType; id: string; label: string; summary: CardSummary; viaMark: boolean }[] }>(`/cards/${w.card.type}/${w.card.id}/referencias${qs({ q: dq })}`) });
  const linked = new Set(w.links.map((l) => `${l.kind}:${l.card?.id ?? ''}`));
  return (
    <div className="mb-3 space-y-2 border border-line bg-surface-2 p-3">
      <FormField label="Buscar negociação, tarefa ou cartão" htmlFor={`ev-q-${w.card.id}`} hint="Aparecem os que você abre e os de outros setores em que o seu setor foi marcado.">
        <Input id={`ev-q-${w.card.id}`} value={q} placeholder="Título ou código (MKT-12)" onChange={(e) => setQ(e.target.value)} />
      </FormField>
      {refs.isLoading ? <p className="text-sm text-muted">Buscando…</p> : (
        <ul className="max-h-64 divide-y divide-line overflow-y-auto bg-surface">
          {refs.data?.opportunities.map((o) => (
            <li key={o.id} className="flex items-center gap-2 px-3 py-2 text-sm"><span className="w-24 shrink-0 text-xs font-semibold uppercase text-muted">Negociação</span><span className="min-w-0 flex-1 truncate">{o.label}</span>
              <Button size="sm" variant="secondary" disabled={add.isPending} onClick={() => add.mutate({ kind: 'oportunidade', targetId: o.id }, { onSuccess: onDone })}>Vincular</Button></li>
          ))}
          {refs.data?.cards.map((c) => (
            <li key={`${c.kind}:${c.id}`} className="flex items-center gap-2 px-3 py-2 text-sm"><span className="w-24 shrink-0 text-xs font-semibold uppercase text-muted">{c.viaMark ? 'Setor marcado' : c.summary.boardLabel ?? 'Tarefa'}</span>
              <span className="min-w-0 flex-1"><RefCard c={c.summary} /></span>
              <Button size="sm" variant="secondary" disabled={add.isPending || linked.has(`${c.kind}:${c.id}`)} onClick={() => add.mutate({ kind: c.kind, targetId: c.id }, { onSuccess: onDone })}>{linked.has(`${c.kind}:${c.id}`) ? 'Vinculado' : 'Vincular'}</Button></li>
          ))}
          {!refs.data?.opportunities.length && !refs.data?.cards.length && <li className="px-3 py-2 text-sm text-muted">Nada encontrado.</li>}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ setores marcados
function Sectors({ w }: { w: Work }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ board: '', reason: '' });
  const add = useWorkMutation<Record<string, unknown>>(w, 'setores');
  const del = useMutation({ mutationFn: (b: BoardKey) => api<Work>(`/cards/${w.card.type}/${w.card.id}/setores/${b}`, { method: 'DELETE' }), onSuccess: (r) => qc.setQueryData(workKey(w.card.type, w.card.id), r), onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const free = BOARD_KEYS.filter((b) => b !== w.card.board && !w.sectors.some((s) => s.board === b));
  return (
    <section aria-labelledby={`st-${w.card.id}`}>
      <h3 id={`st-${w.card.id}`} className="text-base font-bold text-ink">Setores envolvidos</h3>
      <p className="mb-2 text-sm text-muted">Marque outro setor quando o cartão depende dele. O cartão aparece no quadro desse setor e a liderança é avisada.</p>
      {!w.sectors.length ? <p className="text-sm text-muted">Nenhum setor marcado.</p> : (
        <ul className="flex flex-wrap gap-2" aria-label="Setores marcados">
          {w.sectors.map((s) => (
            <li key={s.id} className="flex items-center gap-2 border border-warning bg-warning-soft px-3 py-1.5 text-sm">
              <span><b className="text-warning-text">{s.label}</b>{s.reason && <span className="text-warning-text"> · {s.reason}</span>}<span className="block text-xs text-warning-text/80">marcado por {s.createdByName ?? '—'} em {fmtDate(s.createdAt)}</span></span>
              {w.can.edit && <button type="button" className="text-xs font-semibold text-danger hover:underline" onClick={() => del.mutate(s.board)} aria-label={`Desmarcar ${s.label}`}>Desmarcar</button>}
            </li>
          ))}
        </ul>
      )}
      {w.can.edit && free.length > 0 && (
        <form className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[220px_1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); if (f.board) add.mutate({ board: f.board, reason: f.reason || undefined }, { onSuccess: () => setF({ board: '', reason: '' }) }); }}>
          <FormField label="Setor" htmlFor={`st-b-${w.card.id}`}><Select id={`st-b-${w.card.id}`} value={f.board} onChange={(e) => setF({ ...f, board: e.target.value })}><option value="">Escolha</option>{free.map((b) => <option key={b} value={b}>{BOARD_LABELS[b]}</option>)}</Select></FormField>
          <FormField label="Do que depende" htmlFor={`st-r-${w.card.id}`}><Input id={`st-r-${w.card.id}`} maxLength={300} placeholder="Ex.: aprovação do cliente pelo Comercial" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></FormField>
          <Button type="submit" variant="secondary" disabled={!f.board} loading={add.isPending}>Marcar setor</Button>
        </form>
      )}
    </section>
  );
}

/** Faixa do quadro: cartões de outros setores que marcaram este (dependência externa). */
export function MarkedLane({ board }: { board: BoardKey }) {
  const q = useQuery({ queryKey: ['card-marked', board], queryFn: () => api<{ items: { markId: string; reason: string | null; markedAt: string; markedBy: string | null; card: CardSummary }[] }>(`/quadros/${board}/marcados`) });
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  return (
    <section aria-labelledby={`lane-${board}`} className="border border-warning bg-warning-soft/60 p-4">
      <h2 id={`lane-${board}`} className="text-base font-bold text-warning-text">Marcados por outros setores · {items.length}</h2>
      <p className="mb-3 text-sm text-warning-text">Cartões de outros setores que dependem de {BOARD_LABELS[board]}. Você vê o resumo e pode vincular cada um como evidência nas suas tarefas.</p>
      <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
        {items.map((x) => (
          <li key={x.markId} className="border border-line bg-surface p-3 text-sm">
            <RefCard c={x.card} />
            {x.reason && <p className="mt-1 text-text"><b>Depende de:</b> {x.reason}</p>}
            <p className="mt-1 text-xs text-muted">Marcado por {x.markedBy ?? '—'} em {fmtDate(x.markedAt)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
