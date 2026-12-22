import { useRef, useState, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import clsx from 'clsx';
import { Eye, EyeOff, GripVertical, Plus } from 'lucide-react';
import { api } from '../../../lib/api';
import { Button, Input, Textarea } from '../../../components/ui/primitives';
import { Modal } from '../../../components/ui/overlay';
import { BioPreview } from '../MarketingDesignPanels';
import { readUpload, type FileInput } from './files';
import { StatusChip, actionNames, stageNames, type Publication, type PortalTarget, type StudioEntry } from './shared';
import { BioPublish, PortalPreview } from './Publish';

export const BIO_BLOCKS = { apresentacao: 'Apresentação', destaque: 'Destaque', links: 'Links', ultimas_publicacoes: 'Últimas publicações', videos: 'Vídeos', podcast: 'Podcast', redes_sociais: 'Redes sociais', newsletter: 'Newsletter' } as const;
export type BioBlock = keyof typeof BIO_BLOCKS;
export type BioDraft = { title: string; description: string; link: string; bioDetails: { block: BioBlock; buttonLabel: string } | null; file: FileInput | null; displayFrom: string; displayUntil: string };
const CITY = '/brand/bkt-bio-city-preview.jpg', HINT: Partial<Record<BioBlock, string>> = {
  ultimas_publicacoes: 'A página lista sozinha as 3 últimas publicações registradas no calendário, com imagem e link. O destino abaixo vale quando ainda não houver nenhuma.',
  redes_sociais: 'A página mostra os ícones dos perfis oficiais cadastrados em Canais. O destino abaixo vale quando não houver perfil cadastrado.',
};
const blockOf = (r: StudioEntry) => (r.bioDetails?.block ?? 'links') as BioBlock;

function BlockRow({ block, active, hidden, empty, locked, onSelect, onToggle }: { block: BioBlock; active: boolean; hidden: boolean; empty: boolean; locked: boolean; onSelect: () => void; onToggle: () => void }) {
  const drag = useDraggable({ id: block, disabled: empty || locked }), drop = useDroppable({ id: block, disabled: empty });
  return <li ref={(n) => { drag.setNodeRef(n); drop.setNodeRef(n); }} style={drag.transform ? { transform: `translateY(${drag.transform.y}px)`, zIndex: 10, position: 'relative' } : undefined}
    className={clsx('flex h-[52px] items-center border bg-surface', active ? 'border-line border-l-[3px] border-l-primary !bg-primary-soft' : 'border-line hover:border-line-strong', drop.isOver && !drag.isDragging && 'border-t-2 border-t-primary', drag.isDragging && 'shadow-overlay')}>
    <button type="button" aria-label={`Mover ${BIO_BLOCKS[block]}`} {...drag.attributes} {...drag.listeners} disabled={empty || locked} className={clsx('flex h-full w-12 touch-none items-center justify-center text-ink', empty || locked ? 'opacity-25' : 'cursor-grab')}><GripVertical size={19} /></button>
    <button type="button" aria-pressed={active} onClick={onSelect} className={clsx('h-full min-w-0 flex-1 truncate text-left text-[15px] font-medium', empty || hidden ? 'text-muted' : 'text-ink')}>{BIO_BLOCKS[block]}</button>
    {empty ? <button type="button" aria-label={`Criar ${BIO_BLOCKS[block]}`} onClick={onSelect} className="flex h-full w-12 items-center justify-center text-primary-text"><Plus size={20} /></button>
      : <button type="button" disabled={locked} aria-label={`${hidden ? 'Mostrar' : 'Ocultar'} ${BIO_BLOCKS[block]}`} title={hidden ? 'Oculto na página' : 'Visível na página'} onClick={onToggle} className={clsx('flex h-full w-12 items-center justify-center', hidden ? 'text-faint' : 'text-ink')}>{hidden ? <EyeOff size={20} /> : <Eye size={20} />}</button>}
  </li>;
}

const Req = () => <span className="text-danger-text"> *</span>;
const Row = ({ id, label, required, children }: { id: string; label: string; required?: boolean; children: ReactNode }) => <div className="space-y-2"><label htmlFor={id} className="block text-[15px] font-semibold text-ink">{label}{required && <Req />}</label>{children}</div>;
const toLocal = (iso: string) => { if (!iso) return ''; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

export function BioEditor<D extends BioDraft>({ rows, posts, profiles, draft, editing, setDraft, onStart, onEdit, onSave, saving, error, onError, dirty, reviewers, publication, canPublish, canLayout, onLayout, mine, onStarter, actions, onAction }: {
  rows: StudioEntry[]; posts: StudioEntry[]; profiles: { channel: string }[]; draft: D | null; editing: StudioEntry | null; setDraft: (d: D | null) => void; onStart: (b: BioBlock) => void; onEdit: (r: StudioEntry) => void; onSave: () => void; saving: boolean;
  error: string; onError: (e: string) => void; dirty: boolean; reviewers: ReactNode; publication?: Publication; canPublish: boolean; canLayout: boolean; onLayout: () => void; mine: (r: StudioEntry) => boolean; onStarter: () => Promise<void>; actions: (r: StudioEntry) => string[]; onAction: (r: StudioEntry, a: string) => void;
}) {
  const sorted = rows.slice().sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
  const filled = [...new Set(sorted.map(blockOf))], empties = (Object.keys(BIO_BLOCKS) as BioBlock[]).filter((b) => !filled.includes(b)), blocks = [...filled, ...empties];
  const [chosen, setChosen] = useState<string>(''), [preview, setPreview] = useState<PortalTarget | null>(null), [publish, setPublish] = useState(false), [ask, setAsk] = useState<(() => void) | null>(null);
  const fileRef = useRef<HTMLInputElement>(null), sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor));
  const creating = draft && !editing ? draft.bioDetails?.block ?? 'links' : null;
  const current = creating ? null : sorted.find((r) => r.id === (editing?.id ?? chosen)) ?? sorted.find((r) => blockOf(r) === 'destaque') ?? sorted[0] ?? null;
  const block: BioBlock = creating ?? (current ? blockOf(current) : 'destaque'), siblings = sorted.filter((r) => blockOf(r) === block);
  const editable = !!current && ['rascunho', 'ajustes'].includes(current.state);
  // Sem rascunho aberto, os campos mostram a revisão salva; começar a digitar abre a edição.
  const view: BioDraft = draft ?? (current ? { title: current.title, description: current.description, link: current.link ?? '', bioDetails: { block, buttonLabel: current.bioDetails?.buttonLabel ?? 'Acessar' }, file: null, displayFrom: current.displayFrom ?? '', displayUntil: current.displayUntil ?? '' } : { title: '', description: '', link: '', bioDetails: { block, buttonLabel: '' }, file: null, displayFrom: '', displayUntil: '' });
  const set = (v: Partial<BioDraft>) => { if (draft) setDraft({ ...draft, ...v }); };
  const guard = (go: () => void) => { if (dirty) setAsk(() => go); else go(); };
  const pick = (r: StudioEntry) => guard(() => { setChosen(r.id); if (['rascunho', 'ajustes'].includes(r.state)) onEdit(r); else setDraft(null); });
  const starter = useMutation({ mutationFn: onStarter, onError: (e) => onError(e.message) });
  // Cada bloco passa pelas mesmas etapas de sempre, uma a uma e auditadas; aqui só não é preciso clicar em cada uma.
  const goLive = useMutation({
    mutationFn: async (ready: StudioEntry[]) => {
      for (const r of ready) {
        let state = r.state;
        for (let step = 0; step < 5 && state !== 'liberado'; step++) {
          const action = state === 'rascunho' ? 'enviar' : state === 'revisao' ? 'aprovar' : 'liberar';
          state = (await api<{ state: string }>('/marketing/studio/entries/' + r.id + '/decision', { method: 'POST', body: { action, revision: r.revision, confirmed: true, note: action === 'enviar' ? '' : 'Conferido na publicação da Bio: textos, links e direitos de uso.' } })).state;
        }
      }
      if (!live) await api('/marketing/studio/release', { method: 'POST', body: { audience: 'externo', surface: 'bio', confirmed: true } });
    }, onSettled: onLayout,
  });
  const takeDown = useMutation({ mutationFn: () => api('/marketing/studio/unpublish', { method: 'POST', body: { target: 'bio-public' } }), onSettled: onLayout });
  const layout = useMutation({ mutationFn: (v: { order: string[]; hidden: string[] }) => api('/marketing/studio/bio/layout', { method: 'PUT', body: v }), onSuccess: onLayout, onError: (e) => onError(e.message) });
  const hiddenIds = sorted.filter((r) => r.hidden).map((r) => r.id);
  const drop = (e: DragEndEvent) => {
    const from = String(e.active.id) as BioBlock, to = e.over ? (String(e.over.id) as BioBlock) : null; if (!to || from === to) return;
    const next = filled.filter((b) => b !== from); next.splice(filled.indexOf(to), 0, from);
    layout.mutate({ order: next.flatMap((b) => sorted.filter((r) => blockOf(r) === b).map((r) => r.id)), hidden: hiddenIds });
  };
  const toggle = (b: BioBlock) => { const ids = sorted.filter((r) => blockOf(r) === b).map((r) => r.id), off = ids.every((i) => hiddenIds.includes(i)); layout.mutate({ order: sorted.map((r) => r.id), hidden: off ? hiddenIds.filter((i) => !ids.includes(i)) : [...new Set([...hiddenIds, ...ids])] }); };
  const trocar = async (f?: File) => { if (!f) return; try { const file = await readUpload(f); if (file.mime === 'application/pdf') throw new Error('Use uma imagem JPG, PNG ou WEBP.'); set({ file }); onError(''); } catch (e) { onError(e instanceof Error ? e.message : 'Não foi possível ler a imagem.'); } if (fileRef.current) fileRef.current.value = ''; };
  const hero = ['apresentacao', 'destaque'].includes(block), saved = current?.fileName ? `/api/v1/marketing/studio/entries/${current.id}/image` : null, image = view.file ? `data:${view.file.mime};base64,${view.file.data}` : saved;
  const scheduled = !!(view.displayFrom || view.displayUntil), live = !!publication?.targets.find((t) => t.target === 'bio-public')?.enabled && rows.some((r) => r.state === 'liberado' && !r.hidden), url = publication?.urls?.['bio-public'] ?? window.location.origin + '/bio', off = !draft;
  const next = current && !dirty ? actions(current) : [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 pt-1"><div><h2 className="text-2xl font-bold leading-tight text-ink">Link na Bio</h2><p className="mt-1 text-[15px] text-muted">{url.replace(/^https?:\/\//, '')} · {live ? 'Publicado' : 'Rascunho'}</p></div>
        <div className="flex flex-wrap gap-3"><Button className="h-10 px-5" icon={<Eye size={18} />} disabled={!canLayout} title="Página com o que já foi liberado" onClick={() => setPreview('bio-public')}>Prévia</Button><Button className="h-10 px-6" type="submit" form="bio-form" disabled={!draft} loading={saving}>Salvar</Button><Button className="h-10 px-6" variant="primary" onClick={() => guard(() => setPublish(true))}>{live ? 'Link e publicação' : 'Publicar'}</Button></div></div>
      {error && <p role="alert" className="border border-danger/40 bg-danger-soft p-3 text-sm text-danger-text">{error}</p>}
      <div className="grid items-start gap-3.5 lg:grid-cols-2 xl:grid-cols-[minmax(250px,0.78fr)_minmax(0,1.2fr)_minmax(300px,0.94fr)]">
        <section aria-label="Blocos da página" className="card p-4 xl:min-h-[640px]"><DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={drop}><ul className="space-y-2.5">{blocks.map((b) => { const mine = sorted.filter((r) => blockOf(r) === b); return <BlockRow key={b} block={b} active={b === block} empty={!mine.length} locked={!canLayout || layout.isPending} hidden={!!mine.length && mine.every((r) => r.hidden)} onSelect={() => (mine[0] ? pick(mine[0]) : guard(() => onStart(b)))} onToggle={() => toggle(b)} />; })}</ul></DndContext></section>
        <section className="card p-5 lg:row-span-2 xl:row-span-1">
          <header className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-4"><h3 className="text-lg font-bold text-ink">{BIO_BLOCKS[block]} — Propriedades</h3>{current && <StatusChip state={current.state} label={current.state === 'rascunho' ? 'Rascunho' : undefined} />}</header>
          {siblings.length > 0 && !['apresentacao', 'destaque', 'ultimas_publicacoes', 'redes_sociais'].includes(block) && <div className="mb-4 flex flex-wrap gap-2">{siblings.map((r) => <button key={r.id} type="button" aria-pressed={current?.id === r.id} onClick={() => pick(r)} className={clsx('border px-3 py-1.5 text-sm', current?.id === r.id ? 'border-primary bg-primary-soft text-ink' : 'border-line text-text')}>{r.title}</button>)}<button type="button" onClick={() => guard(() => onStart(block))} className="flex items-center gap-1 px-2 py-1.5 text-sm font-semibold text-primary-text"><Plus size={16} />Novo link</button></div>}
          {!current && !creating ? <div className="py-8 text-center text-sm text-muted"><p className="mb-4">A página ainda não tem blocos.<br />Comece com destaque, site, últimas publicações e redes sociais, e ajuste os textos.</p><div className="flex flex-wrap justify-center gap-2"><Button variant="primary" loading={starter.isPending} onClick={() => starter.mutate()}>Montar página inicial</Button><Button onClick={() => onStart('destaque')}>Começar do zero</Button></div></div> :
          <form id="bio-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); onSave(); }}>
            {HINT[block] && <p className="bg-primary-soft p-3 text-sm text-ink">{HINT[block]}</p>}
            {off && current && <p className="flex flex-wrap items-center justify-between gap-3 bg-surface-2 p-3 text-sm text-text">{editable ? <>Revisão v{current.revision} salva.<Button size="sm" onClick={() => onEdit(current)}>Editar</Button></> : current.state === 'revisao' ? `Em aprovação com ${stageNames[current.approvalStage]?.toLowerCase() ?? 'o responsável'}. Para mudar, peça ajustes.` : current.state === 'liberado' ? 'Bloco liberado. Para mudar o texto, revogue e reabra; a ordem e o olho valem na hora.' : 'Revisão encerrada para edição.'}</p>}
            {hero && <div className="space-y-2.5"><span className="block text-[15px] font-semibold text-ink">Imagem do destaque</span><div className="flex flex-wrap items-center gap-4"><img src={image ?? CITY} alt={image ? 'Imagem do destaque' : 'Imagem sugerida de Aracaju'} className={clsx('h-[136px] w-full max-w-[290px] object-cover', !image && 'opacity-60')} /><div className="space-y-2 text-[13px] text-muted"><Button type="button" disabled={off} onClick={() => fileRef.current?.click()}>{image ? 'Trocar imagem' : 'Escolher imagem'}</Button><p>JPG, PNG ou WEBP<br />Máx. 2 MB</p>{!image && <button type="button" disabled={off} className="font-semibold text-primary-text disabled:opacity-50" onClick={async () => { try { const r = await fetch(CITY); await trocar(new File([await r.blob()], 'aracaju.jpg', { type: 'image/jpeg' })); } catch { onError('Não foi possível carregar a imagem sugerida.'); } }}>Usar esta sugestão</button>}</div></div><input ref={fileRef} type="file" hidden accept=".png,.jpg,.jpeg,.webp" aria-label="Imagem do destaque" onChange={(e) => void trocar(e.target.files?.[0])} /></div>}
            <Row id="bio-title" label="Título" required><Input id="bio-title" required minLength={2} maxLength={160} disabled={off} value={view.title} onChange={(e) => set({ title: e.target.value })} /></Row>
            <Row id="bio-text" label="Descrição"><Textarea id="bio-text" rows={3} maxLength={3000} disabled={off} value={view.description} onChange={(e) => set({ description: e.target.value })} /></Row>
            {hero && <Row id="bio-button" label="Texto do botão" required><Input id="bio-button" required maxLength={60} disabled={off} value={view.bioDetails?.buttonLabel ?? ''} onChange={(e) => set({ bioDetails: { block, buttonLabel: e.target.value } })} /></Row>}
            <Row id="bio-link" label="Destino" required><Input id="bio-link" type="url" required placeholder="https://www.grupobkt.com.br/" disabled={off} value={view.link} onChange={(e) => set({ link: e.target.value })} /></Row>
            <fieldset disabled={off} className="space-y-3 border-t border-line pt-4"><legend className="sr-only">Agendamento</legend><p className="text-[15px] font-semibold text-ink">Agendamento</p><label className="flex items-center gap-2.5 text-[15px] text-ink"><input type="checkbox" className="h-5 w-5" checked={scheduled} onChange={(e) => set(e.target.checked ? { displayFrom: new Date().toISOString() } : { displayFrom: '', displayUntil: '' })} />Programar exibição</label>
              {scheduled && <div className="grid gap-3 sm:grid-cols-2"><Row id="bio-from" label="Mostrar a partir de"><Input id="bio-from" type="datetime-local" value={toLocal(view.displayFrom)} onChange={(e) => set({ displayFrom: e.target.value ? new Date(e.target.value).toISOString() : '' })} /></Row><Row id="bio-until" label="Até (opcional)"><Input id="bio-until" type="datetime-local" value={toLocal(view.displayUntil)} onChange={(e) => set({ displayUntil: e.target.value ? new Date(e.target.value).toISOString() : '' })} /></Row></div>}</fieldset>
            {draft && <details className="border-t border-line pt-4"><summary className="cursor-pointer text-[15px] font-semibold text-ink">Quem aprova</summary><div className="mt-3 grid gap-3 sm:grid-cols-2">{reviewers}</div></details>}
          </form>}
          {current && next.length > 0 && <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">{next.map((a) => <Button key={a} variant={a === 'revogar' ? 'danger' : a === 'devolver' ? 'secondary' : 'primary'} onClick={() => onAction(current, a)}>{actionNames[a]}</Button>)}</div>}
        </section>
        <section className="card p-4"><BioPreview rows={[...rows, ...posts]} draft={draft} editingId={editing?.id} editingImage={editing?.fileName ? saved ?? undefined : undefined} profiles={profiles} /></section>
      </div>
      <PortalPreview target={preview} onClose={() => setPreview(null)} />
<Modal open={publish} onClose={() => setPublish(false)} title="Publicar Link na Bio" size="lg"><BioPublish rows={sorted} mine={mine} live={live} url={url} canPublish={canPublish} pending={goLive.isPending || takeDown.isPending} error={goLive.error?.message ?? takeDown.error?.message ?? ''} onPublish={(r) => goLive.mutate(r)} onUnpublish={() => takeDown.mutate()} onPreview={() => { setPublish(false); setPreview('bio-public'); }} /></Modal>
      <Modal open={!!ask} onClose={() => setAsk(null)} size="sm" title="Descartar o que foi escrito?" footer={<><Button onClick={() => setAsk(null)}>Continuar editando</Button><Button variant="danger" onClick={() => { const go = ask; setAsk(null); go?.(); }}>Descartar</Button></>}><p>As mudanças deste bloco ainda não foram salvas.</p></Modal>
    </div>
  );
}
