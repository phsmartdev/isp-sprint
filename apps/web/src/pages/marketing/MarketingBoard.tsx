/**
 * Marketing dentro do Quadro de Tarefas (ADR-147): a tela separada "Cartões e orçamento" saiu. O que só o cartão do
 * Marketing tinha (verticais, etiquetas, quem pediu, orçamento, brindes, relacionados e histórico) aparece na própria
 * tarefa, e o endereço antigo leva para o quadro (abrindo a tarefa, quando o link aponta para um cartão).
 */
import { useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Gift, Link2, Tag, Trash2, Wallet } from 'lucide-react';
import { MKT_LINK_LABELS, MKT_VERTICALS, MKT_VERTICAL_LABELS, type MktColumn, type MktVertical } from '@isp/domain';
import { api, qs } from '../../lib/api';
import { fmtBRL, fmtDate, fmtDateTime } from '../../lib/format';
import { Button, FormField, Input, LoadingRows, Select, Textarea } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from '../../features/contracts/shared';

type Due = 'atrasada' | 'vence_hoje' | 'vence_em_breve' | 'no_prazo' | 'sem_prazo' | 'concluida';
type Card = {
  id: string; code: number; title: string; column: MktColumn; position: number; ownerId: string; ownerName: string; observerIds: string[]; dueOn: string | null; due: Due;
  priority: string; verticals: MktVertical[]; allocation: string | null; sprintId: string | null; requester: string | null; furaFila: boolean; furaFilaStatus: string | null;
  tagIds: string[]; links: number; budgetCents: number | null; giftCents: number; giftQty: number; rowVersion: number; canEdit: boolean; checklist?: { done: number; total: number };
};
type Sprint = { id: string; name: string; startOn: string; endOn: string; status: 'planejamento' | 'aberta' | 'encerrada'; objective: string | null; highlights: string | null };
type TagT = { id: string; name: string; color: string };
type Board = {
  today: string; wipLimit: number; canLead: boolean; me: string; sprints: Sprint[]; sprint: Sprint | null; tags: TagT[]; users: { id: string; name: string }[]; assignable: string[]; cards: Card[];
  stats: { total: number; done: number; donePct: number; overdue: number; dueToday: number; dueSoon: number; inProgress: number; furaFila: number; daysLeft: number | null; elapsedPct: number | null;
    overLimit: { ownerId: string; n: number; name: string }[]; wip: { ownerId: string; n: number; name: string }[]; allocation: { key: string; label: string; n: number; pct: number; target: number }[] };
};
type Detail = Card & {
  activityId: string | null;
  briefing: string | null; costCenterId: string | null; budgetLineId: string | null; gifts: { itemId: string; name: string; qty: number; unitCostCents: number }[]; createdBy: string | null;
  furaFilaCriterion: string | null; furaFilaReason: string | null; canLead: boolean;
  links: { id: string; entityType: string; entityId: string; label: string; url: string }[];
  tagLinks: { id: string; tagId: string; entityType: string; label: string; url: string }[];
  budgetLine: { what: string; amountCents: number; month: string } | null;
  events: { id: string; type: string; text: string | null; createdAt: string; actor: string | null }[];
};

const VERTICAL_STYLE: Record<MktVertical, string> = {
  arte: 'bg-[#F3E8FF] text-[#6B21A8]', ciencia: 'bg-[#DBEAFE] text-[#1E3A8A]', disciplina: 'bg-[#CCFBF1] text-[#115E59]', interno: 'bg-[#E2E8F0] text-[#334155]', trafego: 'bg-[#FFEDD5] text-[#9A3412]',
};
const DUE_STYLE: Record<Due, { label: (d: string | null) => string; cls: string } | null> = {
  atrasada: { label: (d) => `Atrasada · ${fmtDate(d)}`, cls: 'bg-danger text-white' },
  vence_hoje: { label: () => 'Vence hoje', cls: 'bg-[#B45309] text-white' },
  vence_em_breve: { label: (d) => `Vence ${fmtDate(d)}`, cls: 'bg-[#FEF3C7] text-[#92400E]' },
  no_prazo: { label: (d) => fmtDate(d), cls: 'bg-surface-2 text-muted' },
  sem_prazo: { label: () => 'Sem prazo', cls: 'bg-surface-2 text-muted' },
  concluida: null,
};
const PRIO_DOT: Record<string, string> = { alta: 'bg-danger', media: 'bg-[#B45309]', baixa: 'bg-[#94A3B8]' };
const KEY = ['marketing', 'board'];


function Related({ c }: { c: Detail }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const found = useQuery({ queryKey: ['marketing', 'relacionaveis', q], enabled: q.trim().length >= 2, queryFn: () => api<{ items: { entityType: string; entityId: string; label: string }[] }>(`/marketing/quadro/relacionaveis${qs({ q })}`) });
  const add = useMutation({ mutationFn: (x: { entityType: string; entityId: string }) => api('/marketing/quadro/links', { method: 'POST', body: { cardId: c.id, ...x } }), onSuccess: () => { setQ(''); void qc.invalidateQueries({ queryKey: ['marketing'] }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const del = useMutation({ mutationFn: (id: string) => api(`/marketing/quadro/links/${id}`, { method: 'DELETE' }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['marketing'] }) });
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">Relacione oportunidades, contas, leads, campanhas, contratos e tarefas da ferramenta a esta ação. As etiquetas do cartão também trazem o que está relacionado a elas.</p>
      {c.canEdit && (
        <div>
          <Input aria-label="Buscar para relacionar" placeholder="Buscar oportunidade, conta, lead, campanha, contrato ou tarefa" value={q} onChange={(e) => setQ(e.target.value)} />
          {!!found.data?.items.length && (
            <ul className="mt-1 max-h-56 overflow-auto border border-line">{found.data.items.map((x) => (
              <li key={`${x.entityType}${x.entityId}`}><button type="button" className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-surface-2" onClick={() => add.mutate(x)}><span className="w-24 shrink-0 text-xs text-muted">{MKT_LINK_LABELS[x.entityType as keyof typeof MKT_LINK_LABELS]}</span>{x.label}</button></li>
            ))}</ul>
          )}
        </div>
      )}
      <ul aria-label="Relacionados" className="divide-y divide-line border border-line">
        {!c.links.length && !c.tagLinks.length && <li className="px-3 py-3 text-muted">Nada relacionado ainda.</li>}
        {c.links.map((l) => (
          <li key={l.id} className="flex items-center gap-2 px-3 py-2"><span className="w-24 shrink-0 text-xs text-muted">{MKT_LINK_LABELS[l.entityType as keyof typeof MKT_LINK_LABELS]}</span><a className="flex-1 font-semibold text-primary hover:underline" href={l.url}>{l.label}</a>{c.canEdit && <button type="button" aria-label={`Desfazer ${l.label}`} className="text-muted hover:text-danger" onClick={() => del.mutate(l.id)}><Trash2 className="h-4 w-4" /></button>}</li>
        ))}
        {c.tagLinks.map((l) => (
          <li key={`t${l.id}`} className="flex items-center gap-2 px-3 py-2"><span className="w-24 shrink-0 text-xs text-muted">{MKT_LINK_LABELS[l.entityType as keyof typeof MKT_LINK_LABELS]}</span><a className="flex-1 text-primary hover:underline" href={l.url}>{l.label}</a><span className="text-2xs text-muted">pela etiqueta</span></li>
        ))}
      </ul>
    </div>
  );
}

function History({ c }: { c: Detail }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState('');
  const add = useMutation({ mutationFn: () => api(`/marketing/quadro/cards/${c.id}/comentarios`, { method: 'POST', body: { text } }), onSuccess: () => { setText(''); void qc.invalidateQueries({ queryKey: ['marketing', 'card', c.id] }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <div className="space-y-3 text-sm">
      <div className="flex gap-2"><Textarea aria-label="Comentário" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Comente, sinalize bloqueios e riscos" /><Button variant="primary" disabled={!text.trim()} loading={add.isPending} onClick={() => add.mutate()}>Comentar</Button></div>
      <ul className="space-y-2">{c.events.map((e) => (
        <li key={e.id} className="border-l-2 border-line pl-3"><p className="text-xs text-muted">{fmtDateTime(e.createdAt)} · {e.actor ?? 'Sistema'} · {e.type.replace('_', ' ')}</p>{e.text && <p className="whitespace-pre-line text-ink">{e.text}</p>}</li>
      ))}</ul>
    </div>
  );
}

function TagsModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['marketing', 'tags'], queryFn: () => api<{ items: (TagT & { links: { id: string; entityType: string; label: string; url: string }[]; cards: { id: string; code: number; title: string }[] })[] }>('/marketing/quadro/tags') });
  const [name, setName] = useState('');
  const [color, setColor] = useState('#2F5986');
  const [linking, setLinking] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const found = useQuery({ queryKey: ['marketing', 'relacionaveis', search], enabled: !!linking && search.trim().length >= 2, queryFn: () => api<{ items: { entityType: string; entityId: string; label: string }[] }>(`/marketing/quadro/relacionaveis${qs({ q: search })}`) });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['marketing'] });
  const create = useMutation({ mutationFn: () => api('/marketing/quadro/tags', { method: 'POST', body: { name, color } }), onSuccess: () => { setName(''); refresh(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const del = useMutation({ mutationFn: (id: string) => api(`/marketing/quadro/tags/${id}`, { method: 'DELETE' }), onSuccess: refresh });
  const link = useMutation({ mutationFn: (x: { entityType: string; entityId: string }) => api('/marketing/quadro/links', { method: 'POST', body: { tagId: linking, ...x } }), onSuccess: () => { setSearch(''); refresh(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const unlink = useMutation({ mutationFn: (id: string) => api(`/marketing/quadro/links/${id}`, { method: 'DELETE' }), onSuccess: refresh });
  return (
    <Modal open onClose={onClose} size="lg" title="Etiquetas do Marketing" footer={<Button onClick={onClose}>Fechar</Button>}>
      <p className="mb-3 text-sm text-muted">Uma etiqueta junta tarefas do quadro e atividades da ferramenta (oportunidades, contas, leads, campanhas, contratos e tarefas) sob a mesma ação de Marketing.</p>
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <FormField label="Nova etiqueta" htmlFor="tg-n"><Input id="tg-n" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Campanha Hexa" /></FormField>
        <FormField label="Cor" htmlFor="tg-c"><input id="tg-c" type="color" className="h-10 w-14 border border-line" value={color} onChange={(e) => setColor(e.target.value)} /></FormField>
        <Button variant="primary" disabled={name.trim().length < 2} loading={create.isPending} onClick={() => create.mutate()}>Criar</Button>
      </div>
      {!q.data ? <LoadingRows /> : !q.data.items.length ? <p className="text-sm text-muted">Nenhuma etiqueta ainda.</p> : (
        <ul className="space-y-3">{q.data.items.map((t) => (
          <li key={t.id} aria-label={`Etiqueta ${t.name}`} className="border border-line p-3">
            <div className="flex items-center gap-2"><span className="h-3 w-3" style={{ background: t.color }} /><b className="flex-1 text-ink">{t.name}</b>
              <Button size="sm" variant="ghost" icon={<Link2 className="h-4 w-4" />} onClick={() => { setLinking(linking === t.id ? null : t.id); setSearch(''); }}>Relacionar</Button>
              <button type="button" aria-label={`Excluir etiqueta ${t.name}`} className="text-muted hover:text-danger" onClick={() => del.mutate(t.id)}><Trash2 className="h-4 w-4" /></button>
            </div>
            {linking === t.id && (
              <div className="mt-2">
                <Input aria-label={`Buscar para relacionar a ${t.name}`} placeholder="Buscar oportunidade, conta, lead, campanha, contrato ou tarefa" value={search} onChange={(e) => setSearch(e.target.value)} />
                {!!found.data?.items.length && <ul className="mt-1 max-h-48 overflow-auto border border-line">{found.data.items.map((x) => (
                  <li key={`${x.entityType}${x.entityId}`}><button type="button" className="flex w-full gap-2 px-3 py-1.5 text-left text-sm hover:bg-surface-2" onClick={() => link.mutate(x)}><span className="w-24 shrink-0 text-xs text-muted">{MKT_LINK_LABELS[x.entityType as keyof typeof MKT_LINK_LABELS]}</span>{x.label}</button></li>
                ))}</ul>}
              </div>
            )}
            <div className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
              <div><p className="text-xs font-semibold text-muted">Tarefas do quadro ({t.cards.length})</p><ul>{t.cards.map((c) => <li key={c.id}>MKT-{c.code} · {c.title}</li>)}</ul></div>
              <div><p className="text-xs font-semibold text-muted">Atividades relacionadas ({t.links.length})</p><ul>{t.links.map((l) => <li key={l.id} className="flex items-center gap-1"><a className="flex-1 text-primary hover:underline" href={l.url}>{MKT_LINK_LABELS[l.entityType as keyof typeof MKT_LINK_LABELS]}: {l.label}</a><button type="button" aria-label={`Desfazer ${l.label}`} className="text-muted hover:text-danger" onClick={() => unlink.mutate(l.id)}><Trash2 className="h-3.5 w-3.5" /></button></li>)}</ul></div>
            </div>
          </li>
        ))}</ul>
      )}
    </Modal>
  );
}

/** Endereço antigo (/marketing/quadro): vai para o Quadro de Tarefas do Marketing; com ?tarefa=<cartão>, abre a tarefa. */
export function MarketingBoardRedirect() {
  const [search] = useSearchParams();
  const card = search.get('tarefa');
  const q = useQuery({ queryKey: ['marketing', 'card', card], enabled: !!card, retry: false, queryFn: () => api<Detail>(`/marketing/quadro/cards/${card}`) });
  if (!card) return <Navigate to="/quadro/marketing" replace />;
  if (q.isLoading) return <div className="card"><LoadingRows rows={4} /></div>;
  return <Navigate to={q.data?.activityId ? `/quadro/marketing?tarefa=${q.data.activityId}` : '/quadro/marketing'} replace />;
}

/** Botão "Etiquetas" do Quadro de Tarefas do Marketing. */
export function MarketingTagsButton() {
  const [open, setOpen] = useState(false);
  return <><Button icon={<Tag className="h-4 w-4" />} onClick={() => setOpen(true)}>Etiquetas</Button>{open && <TagsModal onClose={() => setOpen(false)} />}</>;
}

type Res = { costCenters: { id: string; code: string; name: string }[]; lines: { id: string; costCenterId: string; what: string; month: string; amountCents: number }[]; gifts: { id: string; name: string; unitCostCents: number }[] };

/** O que é do Marketing na tarefa: verticais, etiquetas, quem pediu, orçamento, brindes, relacionados e histórico. */
export function MarketingCardSection({ cardId }: { cardId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const det = useQuery({ queryKey: ['marketing', 'card', cardId], queryFn: () => api<Detail>(`/marketing/quadro/cards/${cardId}`) });
  const tags = useQuery({ queryKey: ['marketing', 'tags'], queryFn: () => api<{ items: TagT[] }>('/marketing/quadro/tags') });
  const res = useQuery({ queryKey: ['marketing', 'recursos'], queryFn: () => api<Res>('/marketing/quadro/recursos') });
  const [tab, setTab] = useState<'dados' | 'recursos' | 'relacionados' | 'historico'>('dados');
  const [f, setF] = useState({ verticals: [] as MktVertical[], tagIds: [] as string[], requester: '', costCenterId: '', budgetLineId: '', budget: '', gifts: [] as { itemId: string; qty: number }[] });
  const [tagsOpen, setTagsOpen] = useState(false);
  const c = det.data;
  useEffect(() => {
    if (c) setF({ verticals: c.verticals, tagIds: c.tagIds, requester: c.requester ?? '', costCenterId: c.costCenterId ?? '', budgetLineId: c.budgetLineId ?? '', budget: c.budgetCents != null ? (c.budgetCents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '', gifts: c.gifts.map((g) => ({ itemId: g.itemId, qty: g.qty })) });
  }, [c]);
  const cents = (v: string) => (v.trim() ? Math.round(Number(v.replace(/\./g, '').replace(',', '.')) * 100) : null);
  const save = useMutation({
    mutationFn: () => api(`/marketing/quadro/cards/${cardId}`, { method: 'PATCH', body: { rowVersion: c!.rowVersion, verticals: f.verticals, tagIds: f.tagIds, requester: f.requester || null, costCenterId: f.costCenterId || null, budgetLineId: f.budgetLineId || null, budgetCents: cents(f.budget), gifts: f.gifts } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['marketing'] }); void qc.invalidateQueries({ queryKey: ['quadro'] }); toast({ tone: 'success', message: 'Dados do Marketing salvos' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  if (det.isLoading || !c) return <section aria-label="Marketing" className="border border-line p-3"><LoadingRows rows={2} /></section>;
  const editable = c.canEdit;
  const giftCost = f.gifts.reduce((t, g) => t + g.qty * (res.data?.gifts.find((x) => x.id === g.itemId)?.unitCostCents ?? 0), 0);
  const allTags = tags.data?.items ?? [];
  const invalidBudget = !!f.budget.trim() && Number.isNaN(cents(f.budget));
  return (
    <section aria-label="Marketing" className="space-y-3 border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-bold text-ink">Marketing <span className="num text-sm font-normal text-muted">MKT-{c.code}</span></h3>
        <div role="tablist" aria-label="Marketing da tarefa" className="flex flex-wrap gap-1">
          {(['dados', 'recursos', 'relacionados', 'historico'] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={clsx('px-2.5 py-1 text-xs font-semibold', tab === k ? 'bg-primary text-on-primary' : 'border border-line text-muted hover:text-ink')}>
              {{ dados: 'Verticais e etiquetas', recursos: 'Orçamento e brindes', relacionados: 'Relacionados', historico: 'Histórico' }[k]}
            </button>
          ))}
        </div>
      </div>
      {tab === 'dados' && (
        <fieldset disabled={!editable} className="space-y-3">
          <fieldset><legend className="mb-1 text-sm font-semibold text-ink">Verticais</legend>
            <div className="flex flex-wrap gap-1.5">{MKT_VERTICALS.map((v) => { const on = f.verticals.includes(v); return <button key={v} type="button" aria-pressed={on} className={clsx('px-2 py-1 text-xs font-semibold', on ? VERTICAL_STYLE[v] : 'border border-line text-muted')} onClick={() => setF({ ...f, verticals: on ? f.verticals.filter((x) => x !== v) : [...f.verticals, v] })}>{MKT_VERTICAL_LABELS[v]}</button>; })}</div>
          </fieldset>
          <fieldset><legend className="mb-1 flex items-center gap-2 text-sm font-semibold text-ink">Etiquetas <button type="button" className="text-xs font-normal text-primary hover:underline" onClick={() => setTagsOpen(true)}>gerenciar</button></legend>
            {!allTags.length ? <p className="text-xs text-muted">Nenhuma etiqueta ainda. Use “gerenciar” para criar.</p> : (
              <div className="flex flex-wrap gap-1.5">{allTags.map((tg) => { const on = f.tagIds.includes(tg.id); return <button key={tg.id} type="button" aria-pressed={on} className={clsx('inline-flex items-center gap-1.5 border px-2 py-1 text-xs', on ? 'border-ink font-semibold text-ink' : 'border-line text-muted')} onClick={() => setF({ ...f, tagIds: on ? f.tagIds.filter((x) => x !== tg.id) : [...f.tagIds, tg.id] })}><span className="h-2.5 w-2.5" style={{ background: tg.color }} />{tg.name}</button>; })}</div>
            )}
          </fieldset>
          <FormField label="Quem pediu" htmlFor="mcs-r" hint="Comercial, CS, RH, Diretoria…"><Input id="mcs-r" value={f.requester} maxLength={120} onChange={(e) => setF({ ...f, requester: e.target.value })} /></FormField>
        </fieldset>
      )}
      {tab === 'recursos' && (
        <fieldset disabled={!editable} className="space-y-4">
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-sm font-bold text-ink"><Wallet className="h-4 w-4 text-primary" aria-hidden />Consumo de orçamento</p>
            {!res.data?.costCenters.length ? <p className="text-xs text-muted">Você não tem centro de custo no módulo Recursos e Orçamento. Informe só o valor previsto.</p> : (
              <div className="grid gap-2 sm:grid-cols-2">
                <FormField label="Centro de custo" htmlFor="mcs-cc"><Select id="mcs-cc" value={f.costCenterId} onChange={(e) => setF({ ...f, costCenterId: e.target.value, budgetLineId: '' })}><option value="">Sem vínculo</option>{res.data.costCenters.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</Select></FormField>
                <FormField label="Item aprovado do orçamento" htmlFor="mcs-bl"><Select id="mcs-bl" value={f.budgetLineId} onChange={(e) => setF({ ...f, budgetLineId: e.target.value })}><option value="">Sem item</option>{res.data.lines.filter((l) => !f.costCenterId || l.costCenterId === f.costCenterId).map((l) => <option key={l.id} value={l.id}>{l.what} · {l.month} · {fmtBRL(l.amountCents)}</option>)}</Select></FormField>
              </div>
            )}
            <FormField label="Valor previsto para esta ação (R$)" htmlFor="mcs-bv"><Input id="mcs-bv" inputMode="decimal" className="num w-48" value={f.budget} aria-invalid={invalidBudget} onChange={(e) => setF({ ...f, budget: e.target.value })} /></FormField>
            {c.budgetLine && <p className="text-xs text-muted">Item do orçamento: {c.budgetLine.what} ({c.budgetLine.month}) · aprovado {fmtBRL(c.budgetLine.amountCents)}</p>}
          </div>
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-sm font-bold text-ink"><Gift className="h-4 w-4 text-primary" aria-hidden />Brindes da ação</p>
            {!res.data?.gifts.length ? <p className="text-xs text-muted">Nenhum brinde no catálogo (Marketing → Brindes).</p> : (
              <>
                <ul className="space-y-1">{f.gifts.map((g, i) => { const it = res.data!.gifts.find((x) => x.id === g.itemId); return (
                  <li key={g.itemId} className="flex items-center gap-2 text-sm">
                    <span className="flex-1">{it?.name}</span>
                    <Input aria-label={`Quantidade de ${it?.name}`} inputMode="numeric" className="num w-20" value={String(g.qty)} onChange={(e) => setF({ ...f, gifts: f.gifts.map((x, k) => (k === i ? { ...x, qty: Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1) } : x)) })} />
                    <span className="num w-24 text-right text-muted">{fmtBRL((it?.unitCostCents ?? 0) * g.qty)}</span>
                    <button type="button" aria-label={`Tirar ${it?.name}`} className="text-muted hover:text-danger" onClick={() => setF({ ...f, gifts: f.gifts.filter((_, k) => k !== i) })}><Trash2 className="h-4 w-4" /></button>
                  </li>
                ); })}</ul>
                <Select aria-label="Adicionar brinde" value="" onChange={(e) => e.target.value && setF({ ...f, gifts: [...f.gifts, { itemId: e.target.value, qty: 1 }] })}>
                  <option value="">Adicionar brinde…</option>{res.data.gifts.filter((g) => !f.gifts.some((x) => x.itemId === g.id)).map((g) => <option key={g.id} value={g.id}>{g.name} · {fmtBRL(g.unitCostCents)}</option>)}
                </Select>
                {!!f.gifts.length && <p className="text-sm text-ink">Custo dos brindes: <b className="num">{fmtBRL(giftCost)}</b></p>}
              </>
            )}
          </div>
        </fieldset>
      )}
      {tab === 'relacionados' && <Related c={c} />}
      {tab === 'historico' && <History c={c} />}
      {editable && (tab === 'dados' || tab === 'recursos') && <Button size="sm" variant="primary" loading={save.isPending} disabled={invalidBudget} onClick={() => save.mutate()}>Salvar dados do Marketing</Button>}
      {tagsOpen && <TagsModal onClose={() => { setTagsOpen(false); void qc.invalidateQueries({ queryKey: ['marketing', 'tags'] }); }} />}
    </section>
  );
}
