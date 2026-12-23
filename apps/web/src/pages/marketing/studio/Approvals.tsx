import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Clock, Download, ExternalLink, FileText, Hourglass, ImageOff, Info, ListChecks, MessageSquare, Pencil, Plus, Send, Tag, Target, Users } from 'lucide-react';
import { api } from '../../../lib/api';
import { Button, Input, Textarea } from '../../../components/ui/primitives';
import { ConfirmDialog } from '../../../components/ui/overlay';
import { MarketingPageHeader } from '../MarketingPageHeader';
import { BOARD_TABS, ChannelIcon, MonthNav, OutlineButton, StatusChip, Tabs, Thumb, actionNames, doneNames, channelNames, imagesOf, localDay, longDate, shortDate, stageNames, type Person, type StudioEntry, type StudioTask } from './shared';

type Version = { revision: number; createdAt: string; actorId: string };
type Decision = { revision: number; stage: string; action: string; actorName: string; note: string; createdAt: string; toState: string };
export type Decide = (v: { row: StudioEntry; action: string; note?: string }) => Promise<unknown>;
/** A etapa de operação só aparece quando outra pessoa enviou no lugar do responsável. */
export const stagesOf = (r: StudioEntry) => ['operacao', 'supervisor', 'gestor'].filter((s) => (s !== 'supervisor' || r.supervisorId) && (s !== 'operacao' || (r.state === 'revisao' && r.approvalStage === 'operacao')));
export const turnOf = (r: StudioEntry) => (r.approvalStage === 'operacao' ? r.ownerId : r.approvalStage === 'supervisor' ? r.supervisorId : r.managerId);
const DAY = 86400000, days = (iso: string) => Math.floor((Date.parse(localDay()) - Date.parse(localDay(new Date(iso)))) / DAY);
/** Há quanto tempo a peça está parada nesta etapa. */
const since = (iso: string) => { const n = days(iso); return n <= 0 ? 'desde hoje' : n === 1 ? 'desde ontem' : `há ${n} dias`; };
const due = (r: StudioEntry) => { if (!r.scheduledOn) return { text: 'Sem data', late: false }; const n = Math.round((Date.parse(r.scheduledOn.slice(0, 10)) - Date.parse(localDay())) / DAY), open = !['liberado', 'publicado'].includes(r.state); return { text: !open || n > 14 ? shortDate(r.scheduledOn) : n < 0 ? `Atrasada: ${shortDate(r.scheduledOn)}` : n === 0 ? 'Publica hoje' : n === 1 ? 'Publica amanhã' : `Publica em ${n} dias`, late: open && n < 0 }; };

const GROUPS = [
  { key: 'minhas', label: 'Para eu aprovar', icon: Hourglass, empty: 'Nada depende da sua aprovação agora.' },
  { key: 'outros', label: 'Com outra pessoa', icon: Users, empty: 'Nenhuma peça aguarda outra pessoa.' },
  { key: 'ajustes', label: 'Em ajustes', icon: Pencil, empty: 'Nenhuma peça voltou para ajustes.' },
  { key: 'prontas', label: 'Prontas para sair', icon: Send, empty: 'Nenhuma peça aprovada esperando sair.' },
  { key: 'rascunhos', label: 'Ainda não enviadas', icon: FileText, empty: 'Nenhum rascunho parado.' },
  { key: 'aprovados', label: 'Aprovadas no mês', icon: CheckCircle2, empty: 'Nenhuma aprovação neste mês.' },
] as const;
type Group = (typeof GROUPS)[number]['key'];

export function Approvals({ rows, loaded, people, tasks, campaigns, accounts, canApprove, canBoard, decide, selectedId, onSelect, onNew, onEdit, extraActions, onAction }: {
  rows: StudioEntry[]; loaded: boolean; people: Person[]; tasks: StudioTask[]; campaigns: Person[]; accounts: Person[]; canApprove: (r: StudioEntry) => boolean; canBoard: boolean; decide: Decide;
  selectedId: string; onSelect: (id: string) => void; onNew: () => void; onEdit: (r: StudioEntry) => void; extraActions: (r: StudioEntry) => string[]; onAction: (r: StudioEntry, a: string) => void;
}) {
  const [month, setMonth] = useState(() => localDay().slice(0, 7)), [chosen, setChosen] = useState<Group | null>(null), [search, setSearch] = useState('');
  const is: Record<Group, (r: StudioEntry) => boolean> = {
    minhas: (r) => r.state === 'revisao' && canApprove(r), outros: (r) => r.state === 'revisao' && !canApprove(r), ajustes: (r) => r.state === 'ajustes',
    // Material liberado já está no ar; pauta liberada ainda precisa ser publicada na rede.
    prontas: (r) => r.state === 'aprovado' || (r.state === 'liberado' && r.kind === 'editorial'), rascunhos: (r) => r.state === 'rascunho' && r.kind !== 'bio',
    aprovados: (r) => !!r.approvedAt && localDay(new Date(r.approvedAt)).startsWith(month),
  };
  const count = (k: Group) => rows.filter(is[k]).length;
  // Um link que aponta para uma peça abre a peça e a lista onde ela está.
  const direct = rows.find((r) => r.id === selectedId), home = direct && GROUPS.find((g) => is[g.key](direct))?.key;
  const group: Group = chosen ?? home ?? GROUPS.find((g) => g.key !== 'rascunhos' && count(g.key) > 0)?.key ?? 'minhas', info = GROUPS.find((g) => g.key === group)!;
  const text = search.trim().toLocaleLowerCase('pt-BR');
  const queue = rows.filter(is[group]).filter((r) => !text || [r.title, channelNames[r.channel], people.find((p) => p.id === r.ownerId)?.name].join(' ').toLocaleLowerCase('pt-BR').includes(text)).sort((a, b) => (a.scheduledOn ?? '9').localeCompare(b.scheduledOn ?? '9'));
  const current = direct ?? queue[0], first = (id: string | null) => people.find((p) => p.id === id)?.name.split(' ')[0];
  const pick = (id: string) => { onSelect(id); if (window.innerWidth < 1280) setTimeout(() => document.getElementById('peca')?.scrollIntoView({ behavior: 'smooth' }), 50); };
  // Decidiu, a próxima da fila abre sozinha.
  const next: Decide = async (v) => { const r = await decide(v); setChosen('minhas'); onSelect(''); return r; };
  return (
    <div className="space-y-4">
      <MarketingPageHeader title="Quadro de Marketing" subtitle="Planejamento e execução da sprint." actions={<div className="flex flex-wrap items-center gap-x-6 gap-y-2">{group === 'aprovados' && <MonthNav month={month} onChange={setMonth} />}<OutlineButton icon={<Plus size={18} />} onClick={onNew}>Conteúdo</OutlineButton></div>} />
      <Tabs className="border-b border-line" items={BOARD_TABS('review', canBoard)} />
      <nav aria-label="Situação das peças" className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">{GROUPS.map(({ key, label, icon: Icon }) => { const n = count(key), on = group === key; return <button key={key} type="button" aria-pressed={on} onClick={() => { setChosen(key); onSelect(''); }} className={clsx('card flex items-center gap-3 px-3.5 py-3 text-left', on ? '!border-primary bg-primary-soft' : 'hover:border-line-strong')}><span className={clsx('flex h-10 w-10 shrink-0 items-center justify-center', key === 'minhas' && n > 0 ? 'bg-primary text-on-primary' : on ? 'bg-surface text-ink' : 'bg-primary-soft text-ink')}><Icon size={21} aria-hidden /></span><span className="min-w-0"><b className="num block text-[22px] leading-tight text-ink">{loaded ? n : '—'}</b><span className="block text-[13px] leading-tight text-ink">{label}</span></span></button>; })}</nav>
      <div className="grid items-start gap-3.5 xl:grid-cols-[minmax(340px,0.57fr)_minmax(0,1fr)]">
        <section aria-label={info.label} className="card p-3"><h2 className="px-1 py-1 text-lg font-bold text-ink">{info.label}</h2>
          <div className="mb-3 mt-2"><Input aria-label="Buscar peça" placeholder="Buscar por título, canal ou pessoa" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          <div className="space-y-3">{queue.map((r) => { const d = due(r), who = r.state === 'revisao' ? (canApprove(r) ? 'Falta você' : `Com ${first(turnOf(r)) ?? stageNames[r.approvalStage]?.toLowerCase()}`) : r.state === 'ajustes' || r.state === 'rascunho' ? `Com ${first(r.ownerId) ?? 'quem produziu'}` : null; return (
            <button key={r.id} type="button" aria-pressed={current?.id === r.id} onClick={() => pick(r.id)} className={clsx('flex w-full gap-3 border p-2 text-left', current?.id === r.id ? 'border-primary bg-primary-soft' : 'border-line bg-surface hover:border-line-strong')}>
              <Thumb entry={r} className="h-[76px] w-[76px]" />
              <span className="flex min-w-0 flex-1 flex-col justify-between gap-1.5 py-0.5"><span className="line-clamp-2 break-words text-[15px] font-semibold leading-snug text-ink">{r.title}</span>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-text"><span className="flex items-center gap-1.5"><ChannelIcon channel={r.channel} size={17} />{channelNames[r.channel]}</span><span className={clsx('flex items-center gap-1.5', d.late && 'font-semibold text-danger-text')}><CalendarDays size={15} aria-hidden />{d.text}</span></span>
                {who ? <span className="text-[13px] text-muted"><b className="font-semibold text-ink">{who}</b> {since(r.updatedAt)}</span> : <StatusChip state={r.state} className="self-start" />}</span>
            </button>); })}</div>
          {loaded && !queue.length && <p className="px-2 py-8 text-center text-sm text-muted">{text ? 'Nenhuma peça com esta busca.' : info.empty}</p>}
        </section>
        {current ? <Detail key={current.id + current.revision + current.approvalStage + current.state} row={current} people={people} task={tasks.find((t) => t.id === current.taskId)} campaign={campaigns.find((c) => c.id === current.campaignId)} account={accounts.find((a) => a.id === current.abmAccountId)} mine={current.state === 'revisao' && canApprove(current)} decide={next} onEdit={onEdit} extra={extraActions(current).filter((a) => !['aprovar', 'devolver'].includes(a) || current.state !== 'revisao')} onAction={onAction} /> : <section className="card flex min-h-[300px] items-center justify-center p-8 text-center text-muted">{loaded ? info.empty : 'Carregando…'}</section>}
      </div>
    </div>
  );
}

/** Onde a peça está, com quem e o que vem depois. */
function Path({ row, mine, name }: { row: StudioEntry; mine: boolean; name: (id: string | null) => string | undefined }) {
  const order = ['operacao', 'supervisor', 'gestor', 'concluida'], ended = ['aprovado', 'liberado', 'publicado', 'revogado'].includes(row.state), making = ['rascunho', 'ajustes'].includes(row.state), who = { operacao: row.ownerId, supervisor: row.supervisorId, gestor: row.managerId } as Record<string, string | null>, stages = stagesOf(row);
  const steps = [{ key: 'producao', label: 'Produção', who: name(row.ownerId), done: !making, now: making }, ...stages.map((s) => { const i = order.indexOf(s), at = order.indexOf(row.approvalStage); return { key: s, label: stageNames[s]!, who: name(who[s] ?? null) ?? 'A definir', done: ended || (row.state === 'revisao' && at > i), now: row.state === 'revisao' && at === i }; }), ...(row.kind === 'editorial' ? [{ key: 'saida', label: 'Publicação', who: row.publishedOn ? shortDate(row.publishedOn) : row.scheduledOn ? shortDate(row.scheduledOn) : 'Sem data', done: row.state === 'publicado', now: ['aprovado', 'liberado'].includes(row.state) }] : [{ key: 'saida', label: 'Liberação', who: '', done: row.state === 'liberado', now: row.state === 'aprovado' }])];
  const after = stages.map((s) => ({ s, i: order.indexOf(s) })).find((x) => x.i > order.indexOf(row.approvalStage)), wait = since(row.updatedAt), turn = name(turnOf(row)) ?? stageNames[row.approvalStage]?.toLowerCase();
  const text = row.state === 'revisao' ? `${mine ? 'Falta a sua aprovação' : `Está com ${turn}`} ${wait}. ${after ? `Depois vai para ${name(who[after.s] ?? null) ?? `a etapa ${stageNames[after.s]}`}.` : 'É a última aprovação.'}`
    : row.state === 'ajustes' ? `Voltou para ${name(row.ownerId) ?? 'quem produziu'} ajustar ${wait}.` : row.state === 'rascunho' ? 'Ainda não foi enviada para aprovação.' : row.state === 'aprovado' ? 'Aprovada. Falta quem administra o Marketing liberar.' : row.state === 'liberado' ? (row.kind === 'editorial' ? 'Liberada. Publique na rede e registre a publicação.' : 'Liberada e disponível.') : row.state === 'publicado' ? 'Publicada.' : 'Retirada do ar.';
  return <div className={clsx('mt-3 p-3.5', mine ? 'bg-primary-soft' : 'bg-surface-2')}><p className="font-semibold text-ink">{text}</p>
    <ol aria-label="Caminho da peça" className="mt-3 grid gap-2 sm:auto-cols-fr sm:grid-flow-col">{steps.map((s) => <li key={s.key} aria-current={s.now ? 'step' : undefined} className="flex min-w-0 items-center gap-2.5 sm:block"><span aria-hidden className={clsx('block h-1.5 w-6 shrink-0 sm:w-auto', s.done ? 'bg-[#2E9E2A]' : s.now ? 'bg-[#F97316]' : 'bg-line-strong')} /><span className={clsx('block truncate text-[13px] sm:mt-1.5', s.now || s.done ? 'font-semibold text-ink' : 'text-muted')}>{s.label}</span><span className="block truncate text-xs text-muted" title={s.who}>{s.who}</span></li>)}</ol></div>;
}

function Preview({ row, onEdit }: { row: StudioEntry; onEdit: () => void }) {
  const images = imagesOf(row), [at, setAt] = useState(0), src = images[at];
  const arrow = 'absolute top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center border border-line bg-surface text-ink hover:bg-surface-2';
  if (!src) return <div className="flex min-h-[270px] flex-col items-center justify-center gap-3 bg-surface-2 p-6 text-center text-sm text-muted">{row.fileName ? <FileText size={34} aria-hidden /> : <ImageOff size={34} aria-hidden />}<p>{row.fileName ? row.fileName : 'Este conteúdo ainda não tem imagem.'}</p>{row.fileName ? <a className="inline-flex items-center gap-2 font-semibold text-primary-text" href={`/api/v1/marketing/studio/entries/${row.id}/file`}><Download size={16} />Baixar para conferir</a> : ['rascunho', 'ajustes'].includes(row.state) && <Button size="sm" onClick={onEdit}>Anexar imagem</Button>}</div>;
  return <div><div className="relative flex h-[300px] items-center justify-center bg-surface-2"><img src={src} alt={`${row.title}, imagem ${at + 1} de ${images.length}`} className="h-full max-w-full object-contain" />{images.length > 1 && <><button type="button" aria-label="Imagem anterior" className={clsx(arrow, 'left-0')} onClick={() => setAt((at + images.length - 1) % images.length)}><ChevronLeft size={18} /></button><button type="button" aria-label="Próxima imagem" className={clsx(arrow, 'right-0')} onClick={() => setAt((at + 1) % images.length)}><ChevronRight size={18} /></button></>}</div>
    {images.length > 1 && <div className="mt-2.5 flex justify-center gap-2.5">{images.map((_, i) => <button key={i} type="button" aria-label={`Ver imagem ${i + 1}`} aria-pressed={i === at} onClick={() => setAt(i)} className={clsx('h-2.5 w-2.5 rounded-circle', i === at ? 'bg-primary' : 'bg-line-strong')} />)}</div>}</div>;
}

const Side = ({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) => <div className="flex gap-3 py-3 first:pt-0"><span className="shrink-0 pt-0.5 text-ink">{icon}</span><div className="min-w-0 text-sm text-text"><h3 className="mb-1 font-semibold text-ink">{title}</h3>{children}</div></div>;

function Detail({ row, people, task, campaign, account, mine, decide, onEdit, extra, onAction }: { row: StudioEntry; people: Person[]; task?: StudioTask; campaign?: Person; account?: Person; mine: boolean; decide: Decide; onEdit: (r: StudioEntry) => void; extra: string[]; onAction: (r: StudioEntry, a: string) => void }) {
  const [note, setNote] = useState(''), [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const base = '/marketing/studio/entries/' + row.id, k = ['marketing', 'studio-history', row.id, row.updatedAt];
  const history = useQuery({ queryKey: k, queryFn: async () => { const [versions, decisions] = await Promise.all([api<Version[]>(base + '/versions'), api<Decision[]>(base + '/decisions')]); return { versions, decisions }; }, retry: false });
  useEffect(() => setError(''), [note]);
  const run = async (action: string) => { setBusy(true); setError(''); try { await decide({ row, action, note: note.trim() }); setNote(''); setConfirm(false); } catch (e) { setConfirm(false); setError(e instanceof Error ? e.message : 'Não foi possível registrar a decisão.'); } finally { setBusy(false); } };
  const name = (id: string | null) => people.find((p) => p.id === id)?.name;
  const events = history.data ? [...history.data.versions.map((v) => ({ at: v.createdAt, revision: v.revision, text: 'Revisão salva', who: name(v.actorId) ?? '', note: '', })), ...history.data.decisions.map((d) => ({ at: d.createdAt, revision: d.revision, text: d.action === 'aprovar' ? `Aprovado · ${stageNames[d.stage] ?? d.stage}` : doneNames[d.action] ?? d.action, who: d.actorName, note: d.note }))].sort((a, b) => a.at.localeCompare(b.at)) : [];
  const fileNote = !!row.fileName && !note.trim();
  return (
    <section id="peca" className="card scroll-mt-3 p-4">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3"><div className="min-w-0"><h2 className="break-words text-xl font-bold leading-tight text-ink">{row.title}</h2><p className="mt-1 text-[15px] text-muted">{[task?.sprint ?? (task ? `MKT-${task.code}` : 'Sem sprint'), channelNames[row.channel] ?? row.channel].join(' · ')}</p></div><StatusChip state={row.state} className="!px-3 !py-1.5 !text-[13px]" /></header>
      <Path row={row} mine={mine} name={name} />
      <div className="grid gap-5 pt-3.5 lg:grid-cols-[minmax(0,1.5fr)_minmax(230px,1fr)]">
        <Preview row={row} onEdit={() => onEdit(row)} />
        <div className="divide-y divide-line">
          <Side icon={<ListChecks size={18} />} title="Legenda do conteúdo"><p className="max-h-40 overflow-y-auto whitespace-pre-line break-words">{row.description || 'Sem legenda.'}</p>{row.link && <a className="mt-1 inline-flex items-center gap-1.5 text-primary-text hover:underline" href={row.link} target="_blank" rel="noopener noreferrer">Abrir link<ExternalLink size={14} /></a>}</Side>
          <Side icon={<Tag size={18} />} title="Campanha vinculada">{campaign ? <Link to={`/campaigns/${campaign.id}`} className="inline-flex items-center gap-1.5 text-primary-text hover:underline">{campaign.name}<ExternalLink size={14} /></Link> : <span className="text-muted">Nenhuma</span>}</Side>
          {account && <Side icon={<Target size={18} />} title="Conta-alvo do ABM"><Link to={`/abm/contas/${account.id}`} className="text-primary-text hover:underline">{account.name}</Link></Side>}
          <Side icon={<FileText size={18} />} title="Revisão atual">v{row.revision}</Side>
        </div>
      </div>
      <div className="mt-4 grid gap-5 border-t border-line pt-4 lg:grid-cols-[minmax(0,0.62fr)_minmax(0,1fr)]">
        <div className="lg:border-r lg:border-line lg:pr-5"><h3 className="mb-3 flex items-center gap-3 font-semibold text-ink"><Clock size={20} aria-hidden />Histórico de auditoria</h3>
          {history.isError && <p className="text-sm text-danger-text">Não foi possível carregar o histórico.</p>}
          <ol className="max-h-64 overflow-y-auto">{events.map((e, i) => <li key={i} className="relative flex gap-3.5 pb-3.5 pl-1"><span aria-hidden className={clsx('relative z-10 mt-1 h-3 w-3 shrink-0 rounded-circle', i === events.length - 1 ? 'bg-primary ring-2 ring-primary ring-offset-2 ring-offset-surface' : 'bg-[#7B8590]')} />{i < events.length - 1 && <span aria-hidden className="absolute bottom-0 left-[9.5px] top-3 w-px bg-line-strong" />}<div className="min-w-0 text-[13px] text-text"><p className="text-sm font-semibold text-ink">{longDate(e.at)} — v{e.revision}</p><p>{e.text}{e.who && ` · ${e.who}`}</p>{e.note && <p className="break-words text-muted">“{e.note}”</p>}</div></li>)}</ol>
        </div>
        <div><label htmlFor="review-note" className="mb-3 flex items-center gap-3 font-semibold text-ink"><MessageSquare size={20} aria-hidden />Comentário da revisão</label>
          {row.state === 'revisao' ? <><Textarea id="review-note" rows={4} maxLength={1000} disabled={!mine} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Adicione um comentário sobre o conteúdo, ajustes necessários ou observações da aprovação..." />
            {error && <p role="alert" className="mt-2 text-sm text-danger-text">{error}</p>}
            {mine ? <div className="mt-3 flex flex-wrap justify-end gap-3"><OutlineButton tone="orange" disabled={busy} className="min-w-[170px]" onClick={() => note.trim() ? void run('devolver') : setError('Escreva no comentário o que precisa mudar.')}>Solicitar ajustes</OutlineButton><Button variant="primary" className="h-11 min-w-[170px]" disabled={busy} onClick={() => fileNote ? setError('Este conteúdo tem arquivo: registre no comentário que você conferiu o arquivo e os direitos de uso.') : setConfirm(true)}>Aprovar conteúdo</Button></div> : <p className="mt-3 text-sm text-muted">A decisão desta etapa é de {name(turnOf(row)) ?? stageNames[row.approvalStage]?.toLowerCase()}.</p>}
            <p className="mt-3.5 flex items-center justify-end gap-2 text-sm text-text"><Info size={17} aria-hidden />A aprovação não publica o conteúdo. Quem produziu recebe o aviso no sino.</p></>
            : <div className="space-y-3 text-sm text-text"><p>{row.reviewNote ? `“${row.reviewNote}”` : 'Nenhum comentário nesta revisão.'}</p><div className="flex flex-wrap gap-2">{['rascunho', 'ajustes'].includes(row.state) && <Button icon={<Pencil size={16} />} onClick={() => onEdit(row)}>Editar</Button>}{extra.map((a) => <Button key={a} variant={a === 'revogar' ? 'danger' : a === 'devolver' ? 'secondary' : 'primary'} onClick={() => onAction(row, a)}>{actionNames[a]}</Button>)}</div></div>}
        </div>
      </div>
      <ConfirmDialog open={confirm} title="Aprovar conteúdo" confirmLabel="Aprovar" loading={busy} onCancel={() => setConfirm(false)} onConfirm={() => void run('aprovar')}><p>Você conferiu a revisão v{row.revision}, o texto, as imagens e os direitos de uso?</p></ConfirmDialog>
    </section>
  );
}
