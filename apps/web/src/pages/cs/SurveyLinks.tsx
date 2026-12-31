/**
 * Pesquisa (ADR-146), telas internas: a página da pesquisa (landing com vídeo de convite opcional) e os links
 * universais com as contas vinculadas — cada conta tem o próprio endereço, rastreado na conta.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Copy, ExternalLink, Link2, Plus } from 'lucide-react';
import { SURVEY_LAYOUT_LABELS, landingErrors, videoEmbedOf, type SurveyLanding, type SurveyLayout } from '@isp/domain';
import { api } from '../../lib/api';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { useDebounced } from '../../lib/hooks';
import { Button, Chip, EmptyState, ErrorState, FormField, Input, LoadingRows, Notice, Textarea } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from '../../features/contracts/shared';

const abs = (url: string) => new URL(url, window.location.origin).href;
/** Link do WhatsApp com a mensagem pronta (número opcional, com 55 quando vier só com DDD). */
export function waLink(phone: string | null | undefined, text: string) {
  const d = (phone ?? '').replace(/\D/g, '');
  const n = d.length === 10 || d.length === 11 ? `55${d}` : d;
  return `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
}

// ------------------------------------------------------------------ página
export function LandingEditor({ surveyId, landing, canManage, title, intro }: { surveyId: string; landing: SurveyLanding; canManage: boolean; title: string; intro: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState<SurveyLanding>({ ...landing, highlights: [...landing.highlights, '', '', ''].slice(0, 3) });
  const clean = { ...f, highlights: f.highlights.map((h) => h.trim()).filter(Boolean) };
  const errs = landingErrors(clean);
  const video = f.layout === 'video' ? videoEmbedOf(f.videoUrl) : null;
  const save = useMutation({
    mutationFn: () => api(`/surveys/${surveyId}/landing`, { method: 'PUT', body: clean }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['survey', surveyId] }); toast({ tone: 'success', message: 'Página da pesquisa salva' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const ro = !canManage;
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section className="card space-y-4 p-5" aria-label="Configurar a página">
        <div><h3 className="font-bold text-ink">Página da pesquisa</h3><p className="text-sm text-muted">É o que o cliente vê ao abrir o link enviado por WhatsApp ou e-mail, no estilo do site da BKT.</p></div>
        <fieldset disabled={ro} className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Versão da página">
            {(Object.keys(SURVEY_LAYOUT_LABELS) as SurveyLayout[]).map((k) => (
              <label key={k} className={clsx('flex cursor-pointer items-start gap-2 border p-3 text-sm', f.layout === k ? 'border-primary bg-primary-soft' : 'border-line hover:bg-surface-2')}>
                <input type="radio" name="sl-layout" className="mt-0.5" checked={f.layout === k} onChange={() => setF({ ...f, layout: k })} />
                <span><b className="text-ink">{SURVEY_LAYOUT_LABELS[k]}</b><span className="block text-xs text-muted">{k === 'video' ? 'Vídeo de convite em destaque e o botão que abre o formulário.' : 'Chamada no topo e o formulário logo abaixo.'}</span></span>
              </label>
            ))}
          </div>
          {f.layout === 'video' && (
            <FormField label="Endereço do vídeo (YouTube ou Vimeo)" htmlFor="sl-video" required hint="Publique o vídeo como “não listado” e cole o link. Outros endereços não são aceitos no portal.">
              <Input id="sl-video" value={f.videoUrl} onChange={(e) => setF({ ...f, videoUrl: e.target.value })} placeholder="https://youtu.be/..." />
            </FormField>
          )}
          <FormField label="Chamada" htmlFor="sl-head" hint={`Em branco, usa o título: “${title}”`}><Input id="sl-head" maxLength={160} value={f.headline} onChange={(e) => setF({ ...f, headline: e.target.value })} /></FormField>
          <FormField label="Texto de apoio" htmlFor="sl-sub" hint={intro ? 'Em branco, usa a introdução da pesquisa.' : undefined}><Textarea id="sl-sub" rows={3} maxLength={600} value={f.subheadline} onChange={(e) => setF({ ...f, subheadline: e.target.value })} /></FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Texto do botão" htmlFor="sl-btn"><Input id="sl-btn" maxLength={40} value={f.buttonLabel} onChange={(e) => setF({ ...f, buttonLabel: e.target.value })} /></FormField>
          </div>
          <fieldset><legend className="mb-1 text-sm font-semibold text-ink">Reforços (até 3)</legend>
            <div className="grid gap-2">{f.highlights.map((h, i) => <Input key={i} aria-label={`Reforço ${i + 1}`} maxLength={80} value={h} placeholder={i === 0 ? 'Ex.: Leva 2 minutos' : ''} onChange={(e) => setF({ ...f, highlights: f.highlights.map((x, j) => (j === i ? e.target.value : x)) })} />)}</div>
          </fieldset>
        </fieldset>
        {errs.length > 0 && <Notice tone="warning">{errs[0]}</Notice>}
        {canManage && <Button variant="primary" loading={save.isPending} disabled={errs.length > 0} onClick={() => save.mutate()}>Salvar página</Button>}
      </section>
      <section aria-label="Prévia da página" className="min-w-0">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Prévia</p>
        <div className="overflow-hidden border border-line">
          <div className="relative overflow-hidden bg-[radial-gradient(120%_120%_at_85%_0%,#0E3A63_0%,#072039_55%,#04172A_100%)] p-6">
            <img src="/brand/bkt-logo-white.png" alt="BKT" className="h-7 w-auto" />
            <div className={clsx('mt-8', video && 'grid items-center gap-5 lg:grid-cols-2')}>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-lime">Pesquisa de satisfação</p>
                <p className="mt-2 font-display text-xl font-bold leading-tight text-white">{f.headline || title}</p>
                {(f.subheadline || intro) && <p className="mt-2 text-sm text-white/80">{f.subheadline || intro}</p>}
                {clean.highlights.length > 0 && <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1">{clean.highlights.map((h) => <li key={h} className="text-xs text-white/90"><span className="text-lime">● </span>{h}</li>)}</ul>}
                <span className="mt-4 inline-flex h-10 items-center bg-lime px-5 text-xs font-bold uppercase tracking-wide text-navy">{f.buttonLabel || 'Responder pesquisa'} →</span>
              </div>
              {video && <div className="relative aspect-video w-full overflow-hidden border border-white/15 bg-black"><iframe src={video.embedUrl} title="Prévia do vídeo" className="absolute inset-0 h-full w-full" allow="encrypted-media; picture-in-picture; fullscreen" referrerPolicy="strict-origin-when-cross-origin" loading="lazy" /></div>}
            </div>
          </div>
          <span className="block h-1 bg-lime" />
          <div className="bg-[#F3F5F9] p-6 text-sm text-muted">{f.layout === 'video' ? 'O formulário aparece aqui quando o cliente toca no botão.' : 'O formulário vem logo abaixo.'}</div>
        </div>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ links universais
type LinkAccount = { id: string; contactId: string; name: string; url: string; whatsappText: string; openedAt: string | null; openedCount: number; responses: number; lastResponseAt: string | null; nps: number | null };
type Unmatched = { id: string; respondentName: string | null; respondentEmail: string | null; company: string | null; document: string | null; npsScore: number | null; createdAt: string };
type LinkItem = { id: string; name: string; active: boolean; allowUnidentified: boolean; expiresAt: string | null; openedCount: number; createdAt: string; url: string; whatsappText: string; accounts: LinkAccount[]; responses: number; unmatched: Unmatched[] };

function AccountPicker({ value, onChange, exclude = [] }: { value: { id: string; name: string }[]; onChange: (v: { id: string; name: string }[]) => void; exclude?: string[] }) {
  const [q, setQ] = useState('');
  const term = useDebounced(q, 250);
  const found = useQuery({ queryKey: ['contacts-search', term], enabled: term.trim().length >= 2, queryFn: () => api<{ items: { id: string; name: string }[] }>(`/contacts?q=${encodeURIComponent(term)}`) });
  const items = (found.data?.items ?? []).filter((c) => !exclude.includes(c.id) && !value.some((v) => v.id === c.id));
  return (
    <div className="space-y-2">
      <Input aria-label="Buscar conta" placeholder="Busque a conta pelo nome" value={q} onChange={(e) => setQ(e.target.value)} />
      {items.length > 0 && <ul className="max-h-40 overflow-y-auto border border-line" aria-label="Contas encontradas">{items.map((c) => <li key={c.id}><button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-surface-2" onClick={() => { onChange([...value, c]); setQ(''); }}>{c.name}</button></li>)}</ul>}
      {value.length > 0 && <ul className="flex flex-wrap gap-2" aria-label="Contas escolhidas">{value.map((v) => <li key={v.id} className="inline-flex items-center gap-1 bg-surface-2 px-2 py-1 text-sm">{v.name}<button type="button" aria-label={`Tirar ${v.name}`} className="px-1 text-muted hover:text-danger" onClick={() => onChange(value.filter((x) => x.id !== v.id))}>×</button></li>)}</ul>}
    </div>
  );
}

export function SurveyLinksPanel({ surveyId, active }: { surveyId: string; active: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['survey-links', surveyId], queryFn: () => api<{ canManage: boolean; items: LinkItem[] }>(`/surveys/${surveyId}/links`) });
  const [creating, setCreating] = useState(false);
  const [adding, setAdding] = useState<LinkItem | null>(null);
  const [resolve, setResolve] = useState<Unmatched | null>(null);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['survey-links', surveyId] }); void qc.invalidateQueries({ queryKey: ['survey', surveyId] }); };
  const copy = (text: string, msg = 'Link copiado') => void navigator.clipboard.writeText(text).then(() => toast({ tone: 'success', message: msg }), () => toast({ tone: 'error', message: 'Não foi possível copiar' }));
  const patch = useMutation({ mutationFn: (b: { id: string; active?: boolean; allowUnidentified?: boolean }) => api(`/survey-links/${b.id}`, { method: 'PATCH', body: { active: b.active, allowUnidentified: b.allowUnidentified } }), onSuccess: refresh, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const remove = useMutation({ mutationFn: (id: string) => api(`/survey-link-accounts/${id}/remove`, { method: 'POST', body: {} }), onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Conta tirada do link' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  if (q.isLoading) return <div className="card"><LoadingRows rows={4} /></div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted">Um endereço para várias contas. Cada conta vinculada ganha a própria variação do link: o que ela responder fica registrado na conta. O endereço geral, sem conta, pede a empresa e o CNPJ e casa com as contas vinculadas; o que não casar fica aqui para você vincular.</p>
        {d.canManage && active && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>Novo link universal</Button>}
      </div>
      {!d.items.length ? <EmptyState title="Nenhum link universal" description="Crie um link e vincule as contas que vão receber." /> : d.items.map((l) => (
        <section key={l.id} className="card overflow-hidden" aria-label={`Link ${l.name}`}>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
            <div className="min-w-0">
              <h3 className="flex flex-wrap items-center gap-2 font-bold text-ink"><Link2 className="h-4 w-4 text-primary" />{l.name} <Chip tone={l.active ? 'green' : 'neutral'}>{l.active ? 'Ativo' : 'Encerrado'}</Chip></h3>
              <p className="text-xs text-muted">Criado em {fmtDate(l.createdAt)}{l.expiresAt ? ` · vale até ${fmtDate(l.expiresAt)}` : ''} · {l.openedCount} abertura(s) · {l.responses} resposta(s) · {l.accounts.length} conta(s)</p>
            </div>
            {d.canManage && <div className="flex flex-wrap gap-2">
              {l.active && <Button size="sm" variant="secondary" onClick={() => setAdding(l)}>Vincular contas</Button>}
              <Button size="sm" variant="ghost" loading={patch.isPending && patch.variables?.id === l.id && patch.variables.active !== undefined} onClick={() => patch.mutate({ id: l.id, active: !l.active })}>{l.active ? 'Encerrar link' : 'Reativar'}</Button>
            </div>}
          </div>
          <div className="space-y-2 border-b border-line bg-surface-2 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted">Endereço geral (sem conta)</span>
              {d.canManage && <label className="ml-auto flex items-center gap-2 text-xs"><input type="checkbox" checked={l.allowUnidentified} onChange={(e) => patch.mutate({ id: l.id, allowUnidentified: e.target.checked })} />aceitar respostas sem conta</label>}
            </div>
            {l.allowUnidentified ? <div className="flex flex-wrap gap-2"><Input aria-label={`Endereço geral de ${l.name}`} readOnly value={abs(l.url)} className="min-w-0 flex-1" /><Button size="sm" variant="secondary" icon={<Copy className="h-4 w-4" />} onClick={() => copy(abs(l.url))}>Copiar</Button><a className="inline-flex h-9 items-center border border-success px-3 text-sm font-semibold text-success-text hover:bg-success-soft" href={waLink('', l.whatsappText)} target="_blank" rel="noreferrer">WhatsApp</a><a className="inline-flex h-9 items-center gap-1 px-2 text-sm text-primary hover:underline" href={abs(l.url)} target="_blank" rel="noreferrer">Abrir <ExternalLink className="h-3.5 w-3.5" /></a></div>
              : <p className="text-sm text-muted">Desligado: só as variações das contas funcionam.</p>}
          </div>
          {!l.accounts.length ? <p className="px-4 py-4 text-sm text-muted">Nenhuma conta vinculada.</p> : (
            <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide text-muted"><th className="px-4 py-2 font-semibold">Conta</th><th className="px-2 py-2 font-semibold">Aberturas</th><th className="px-2 py-2 font-semibold">Respostas</th><th className="px-2 py-2 font-semibold">NPS</th><th className="px-4 py-2" /></tr></thead>
              <tbody>{l.accounts.map((a) => (
                <tr key={a.id} className="border-t border-line">
                  <td className="px-4 py-2"><a className="font-semibold text-ink hover:underline" href={`/sucesso/contas/${a.contactId}`}>{a.name}</a></td>
                  <td className="px-2 py-2 text-text">{a.openedCount ? `${a.openedCount} · ${fmtDate(a.openedAt!)}` : <span className="text-muted">não aberto</span>}</td>
                  <td className="px-2 py-2 text-text">{a.responses}{a.lastResponseAt ? <span className="text-xs text-muted"> · última {fmtDateTime(a.lastResponseAt)}</span> : ''}</td>
                  <td className="px-2 py-2 tabular-nums">{a.nps ?? '—'}</td>
                  <td className="px-4 py-2"><div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" icon={<Copy className="h-4 w-4" />} onClick={() => copy(abs(a.url), `Link de ${a.name} copiado`)}>Link</Button>
                    <a className="inline-flex h-8 items-center px-2 text-sm font-semibold text-success-text hover:underline" href={waLink('', a.whatsappText.replace(a.url, abs(a.url)))} target="_blank" rel="noreferrer">WhatsApp</a>
                    {d.canManage && <Button size="sm" variant="ghost" className="text-danger-text" onClick={() => remove.mutate(a.id)}>Tirar</Button>}
                  </div></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
          {l.unmatched.length > 0 && (
            <div className="border-t border-line px-4 py-3">
              <h4 className="mb-2 text-sm font-bold text-warning-text">Respostas sem conta reconhecida · {l.unmatched.length}</h4>
              <ul className="space-y-2">{l.unmatched.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center gap-3 text-sm">
                  <div className="min-w-0 flex-1"><b className="text-ink">{u.company ?? '—'}</b>{u.document ? ` · CNPJ ${u.document}` : ''} · {u.respondentName ?? 'sem nome'}{u.respondentEmail ? ` (${u.respondentEmail})` : ''}<div className="text-xs text-muted">{fmtDateTime(u.createdAt)}{u.npsScore !== null ? ` · NPS ${u.npsScore}` : ''}</div></div>
                  <Button size="sm" variant="secondary" onClick={() => setResolve(u)}>Vincular a uma conta</Button>
                </li>
              ))}</ul>
            </div>
          )}
        </section>
      ))}
      {creating && <CreateLink surveyId={surveyId} onClose={() => setCreating(false)} onDone={(url) => { setCreating(false); refresh(); copy(abs(url), 'Link universal criado e copiado'); }} />}
      {adding && <AddAccounts link={adding} onClose={() => setAdding(null)} onDone={() => { setAdding(null); refresh(); }} />}
      {resolve && <ResolveUnmatched u={resolve} onClose={() => setResolve(null)} onDone={() => { setResolve(null); refresh(); toast({ tone: 'success', message: 'Resposta vinculada à conta' }); }} />}
    </div>
  );
}

function CreateLink({ surveyId, onClose, onDone }: { surveyId: string; onClose: () => void; onDone: (url: string) => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([]);
  const [allow, setAllow] = useState(true);
  const [until, setUntil] = useState('');
  const m = useMutation({ mutationFn: () => api<{ url: string }>(`/surveys/${surveyId}/links`, { method: 'POST', body: { name, contactIds: accounts.map((a) => a.id), allowUnidentified: allow, expiresAt: until || null } }), onSuccess: (r) => onDone(r.url), onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Modal open onClose={onClose} title="Novo link universal" size="lg" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={m.isPending} disabled={name.trim().length < 2} onClick={() => m.mutate()}>Criar link</Button></>}>
      <div className="space-y-4">
        <FormField label="Nome do link" htmlFor="ln-name" required hint="Só aparece aqui. Ex.: Campanha de fim de ano"><Input id="ln-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></FormField>
        <FormField label="Contas vinculadas" htmlFor="ln-acc" hint="Cada conta ganha a própria variação do link. Dá para vincular mais depois."><AccountPicker value={accounts} onChange={setAccounts} /></FormField>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Vale até" htmlFor="ln-until" hint="Em branco, até você encerrar."><Input id="ln-until" type="date" min={new Date().toISOString().slice(0, 10)} value={until} onChange={(e) => setUntil(e.target.value)} /></FormField>
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={allow} onChange={(e) => setAllow(e.target.checked)} />Aceitar respostas pelo endereço geral (sem conta)</label>
        </div>
      </div>
    </Modal>
  );
}

function AddAccounts({ link, onClose, onDone }: { link: LinkItem; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([]);
  const m = useMutation({ mutationFn: () => api<{ added: number }>(`/survey-links/${link.id}/accounts`, { method: 'POST', body: { contactIds: accounts.map((a) => a.id) } }), onSuccess: (r) => { toast({ tone: 'success', message: `${r.added} conta(s) vinculada(s)` }); onDone(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Modal open onClose={onClose} title={`Vincular contas: ${link.name}`} footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={m.isPending} disabled={!accounts.length} onClick={() => m.mutate()}>Vincular</Button></>}>
      <AccountPicker value={accounts} onChange={setAccounts} exclude={link.accounts.map((a) => a.contactId)} />
    </Modal>
  );
}

function ResolveUnmatched({ u, onClose, onDone }: { u: Unmatched; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [acc, setAcc] = useState<{ id: string; name: string }[]>([]);
  const m = useMutation({ mutationFn: () => api(`/survey-link-unmatched/${u.id}/resolve`, { method: 'POST', body: { contactId: acc[0]!.id } }), onSuccess: onDone, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Modal open onClose={onClose} title="Vincular resposta a uma conta" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={m.isPending} disabled={acc.length !== 1} onClick={() => m.mutate()}>Vincular</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-text">Informado: <b>{u.company ?? '—'}</b>{u.document ? ` · CNPJ ${u.document}` : ''} · {u.respondentName ?? 'sem nome'}</p>
        <AccountPicker value={acc} onChange={(v) => setAcc(v.slice(-1))} />
        <p className="text-xs text-muted">A resposta passa a valer para a conta (NPS, satisfação e acompanhamento) e a conta entra no link.</p>
      </div>
    </Modal>
  );
}

