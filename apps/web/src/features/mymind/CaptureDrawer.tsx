/**
 * Captura transversal do MyMind: abre de qualquer tela pelo ícone do topo. O servidor lê o registro da tela
 * (com a sua permissão) e mostra o que vai ser guardado; você registra um acontecimento novo ou soma a um existente.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Brain, Link2, Paperclip } from 'lucide-react';
import { MYMIND_CATEGORIES, MYMIND_CRITICALITY, MYMIND_SPHERES, MYMIND_UPDATE_KINDS } from '@isp/domain';
import { api, ApiError } from '../../lib/api';
import { fmtDate } from '../../lib/format';
import { Drawer } from '../../components/ui/overlay';
import { Button, Chip, FormField, Input, Select, Textarea, Notice, Skeleton } from '../../components/ui/primitives';
import { currentScreen, fileToBase64, type Captured, type Suggestion } from './api';

const today = () => new Date().toLocaleDateString('en-CA');

export function SnapshotCard({ c, compact }: { c: Pick<Captured, 'module' | 'title' | 'snapshot'> & { available?: boolean }; compact?: boolean }) {
  return (
    <div className="rounded-md border border-line bg-surface-2/60 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone="purple">{c.module || 'Tela'}</Chip>
        <span className="text-sm font-semibold text-ink">{c.title}</span>
        {c.snapshot.status && <Chip>{c.snapshot.status}</Chip>}
      </div>
      {c.available === false && <p className="mt-2 text-xs text-muted">Registro indisponível para você agora — só o endereço da tela será guardado.</p>}
      {!compact && c.snapshot.fields.length > 0 && (
        <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
          {c.snapshot.fields.map((f) => <div key={f.key} className="flex gap-1"><dt className="text-muted">{f.label}:</dt><dd className="truncate text-ink" title={f.value}>{f.value}</dd></div>)}
        </dl>
      )}
      {c.snapshot.filters && <p className="mt-2 text-xs text-muted">Filtros: {Object.entries(c.snapshot.filters).map(([k, v]) => `${k}=${v}`).join(' · ')}</p>}
    </div>
  );
}

export function CaptureDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [screen, setScreen] = useState(() => currentScreen());
  useEffect(() => { if (open) setScreen(currentScreen()); }, [open]);
  const onMyMind = screen.url.startsWith('/mymind');
  const pre = useQuery({
    queryKey: ['mymind-context', screen.url],
    queryFn: () => api<{ context: Captured; suggestions: Suggestion[] }>(`/mymind/context?url=${encodeURIComponent(screen.url)}&title=${encodeURIComponent(screen.title)}`),
    enabled: open && !onMyMind, staleTime: 0,
  });
  const [target, setTarget] = useState<string | null>(null); // null = novo acontecimento
  const [withSource, setWithSource] = useState(true);
  const [f, setF] = useState({ title: '', category: 'observacao', sphere: 'nao_identificada', criticality: 'media', occurredOn: today(), summary: '', note: '', tags: '', originArea: '', impactedAreas: '', watching: false, dueOn: '', kind: 'esclarecimento' });
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const search = useQuery({
    queryKey: ['mymind-search', q], queryFn: () => api<{ items: Suggestion[] }>(`/mymind/search?q=${encodeURIComponent(q)}`), enabled: open && q.trim().length >= 2,
  });
  useEffect(() => { if (open) { setTarget(null); setErr(null); setDone(null); setFile(null); setQ(''); setWithSource(true); setF({ title: '', category: 'observacao', sphere: 'nao_identificada', criticality: 'media', summary: '', note: '', tags: '', originArea: '', impactedAreas: '', dueOn: '', occurredOn: today(), watching: false, kind: 'esclarecimento' }); } }, [open]);
  const suggestions = pre.data?.suggestions ?? [];
  const targetTitle = useMemo(() => [...suggestions, ...(search.data?.items ?? [])].find((s) => s.id === target)?.title, [target, suggestions, search.data]);

  const save = useMutation({
    mutationFn: async () => {
      const evidence = file ? { name: file.name, mime: file.type || null, data: await fileToBase64(file) } : undefined;
      const source = withSource && !onMyMind ? { url: screen.url, pageTitle: screen.title } : undefined;
      if (target) return api<{ id: string }>(`/mymind/events/${target}/updates`, { method: 'POST', body: { kind: f.kind, body: f.summary || null, occurredOn: f.occurredOn, source, evidence } }).then(() => target);
      const e = await api<{ id: string }>('/mymind/events', {
        method: 'POST',
        body: {
          title: f.title, category: f.category, sphere: f.sphere, criticality: f.criticality, occurredOn: f.occurredOn, summary: f.summary || null, note: f.note || null,
          tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean), originArea: f.originArea.trim() || null, impactedAreas: f.impactedAreas.split(',').map((t) => t.trim()).filter(Boolean), watching: f.watching, dueOn: f.dueOn || null, source, evidence,
        },
      });
      return e.id;
    },
    onSuccess: (id) => { qc.invalidateQueries({ queryKey: ['mymind'] }); qc.invalidateQueries({ queryKey: ['mymind-event', id] }); setDone(id); },
    onError: (e) => setErr(e instanceof ApiError ? e.message : 'Não foi possível salvar.'),
  });
  const valid = target ? !!(f.summary.trim() || file || (withSource && !onMyMind)) : f.title.trim().length >= 3;

  return (
    <Drawer open={open} onClose={onClose} title="MyMind · registrar" width="lg"
      footer={done ? <><Button onClick={onClose}>Fechar</Button><Link to={`/mymind?mmOpen=${done}`} onClick={onClose}><Button variant="primary">Abrir na timeline</Button></Link></>
        : <><Link to="/mymind" onClick={(e) => { if ((f.title.trim() || f.summary.trim() || f.note.trim() || file) && !confirm('Abrir MyMind sem salvar este registro?')) { e.preventDefault(); return; } onClose(); }} className="mr-auto self-center text-sm font-semibold text-primary hover:underline">Abrir MyMind</Link><Button onClick={onClose}>Cancelar</Button><Button variant="primary" icon={<Brain className="h-4 w-4" />} loading={save.isPending} disabled={!valid} onClick={() => { setErr(null); save.mutate(); }}>{target ? 'Adicionar ao acontecimento' : 'Adicionar à timeline'}</Button></>}>
      {done ? <Notice>Registrado na sua timeline privada. Ninguém foi notificado.</Notice> : (
        <div className="flex flex-col gap-4">
          <p className="text-xs text-muted">Privado: só você vê. Nada daqui notifica pessoas ou áreas, nem aparece em buscas de outros usuários.</p>
          {!onMyMind && (
            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between"><h3 className="text-sm font-bold text-ink">Contexto desta tela</h3>
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={withSource} onChange={(e) => setWithSource(e.target.checked)} /> Guardar como fonte (snapshot)</label></div>
              {pre.isLoading ? <Skeleton className="h-20" /> : pre.data ? <SnapshotCard c={pre.data.context} /> : <p className="text-xs text-muted">Não foi possível ler o contexto.</p>}
            </section>
          )}
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-bold text-ink">Onde registrar</h3>
            <div className="flex flex-wrap gap-2">
              <button className={`rounded-sm border px-3 py-1.5 text-sm ${!target ? 'border-primary bg-primary-soft text-primary' : 'border-line'}`} onClick={() => setTarget(null)}>Novo acontecimento</button>
              {suggestions.map((s) => (
                <button key={s.id} title={s.sameRecord ? 'Este registro já está em um acontecimento' : 'Título parecido'} className={`rounded-sm border px-3 py-1.5 text-left text-sm ${target === s.id ? 'border-primary bg-primary-soft text-primary' : 'border-line'}`} onClick={() => setTarget(s.id)}>
                  <Link2 className="mr-1 inline h-3.5 w-3.5" />{s.title} <span className="text-xs text-muted">· {fmtDate(s.occurredOn)}{s.sameRecord ? ' · mesmo registro' : ''}</span>
                </button>
              ))}
            </div>
            <Input placeholder="Ou procure um acontecimento existente…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Procurar acontecimento" />
            {q.trim().length >= 2 && (search.data?.items ?? []).filter((s) => !suggestions.some((x) => x.id === s.id)).map((s) => (
              <button key={s.id} className={`rounded-sm border px-3 py-1.5 text-left text-sm ${target === s.id ? 'border-primary bg-primary-soft text-primary' : 'border-line'}`} onClick={() => setTarget(s.id)}>{s.title} <span className="text-xs text-muted">· {fmtDate(s.occurredOn)}</span></button>
            ))}
            {target && <p className="text-xs text-muted">Vai entrar na linha do tempo de “{targetTitle}”.</p>}
          </section>
          {target ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Tipo" htmlFor="mm-kind"><Select id="mm-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{MYMIND_UPDATE_KINDS.filter(([k]) => !['registro', 'status', 'vinculo'].includes(k)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></FormField>
              <FormField label="Data" htmlFor="mm-date"><Input id="mm-date" type="date" value={f.occurredOn} onChange={(e) => setF({ ...f, occurredOn: e.target.value })} /></FormField>
              <FormField label="O que aconteceu / esclarecimento" htmlFor="mm-body" className="sm:col-span-2"><Textarea id="mm-body" rows={4} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></FormField>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Título" htmlFor="mm-title" required className="sm:col-span-2"><Input id="mm-title" value={f.title} maxLength={200} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={pre.data?.context.title ?? ''} /></FormField>
              <FormField label="Categoria" htmlFor="mm-cat"><Select id="mm-cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{MYMIND_CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></FormField>
              <FormField label="Resumo" htmlFor="mm-sum" className="sm:col-span-2"><Textarea id="mm-sum" rows={3} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></FormField>
              <details key={screen.url} className="sm:col-span-2 border border-line p-3"><summary className="cursor-pointer font-semibold text-sm text-ink">Mais detalhes e acompanhamento</summary><div className="mt-3 grid gap-3 sm:grid-cols-2">
              <FormField label="Esfera" htmlFor="mm-sph"><Select id="mm-sph" value={f.sphere} onChange={(e) => setF({ ...f, sphere: e.target.value })}>{MYMIND_SPHERES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></FormField>
              <FormField label="Criticidade" htmlFor="mm-crit"><Select id="mm-crit" value={f.criticality} onChange={(e) => setF({ ...f, criticality: e.target.value })}>{MYMIND_CRITICALITY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></FormField>
              <FormField label="Quando aconteceu" htmlFor="mm-occ"><Input id="mm-occ" type="date" value={f.occurredOn} onChange={(e) => setF({ ...f, occurredOn: e.target.value })} /></FormField>
              <FormField label="Minha percepção (privada)" htmlFor="mm-note" className="sm:col-span-2"><Textarea id="mm-note" rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></FormField>
              <FormField label="Área de origem" htmlFor="mm-area"><Input id="mm-area" maxLength={120} placeholder="Ex.: Pré-vendas" value={f.originArea} onChange={(e) => setF({ ...f, originArea: e.target.value })} /></FormField>
              <FormField label="Áreas impactadas (vírgula)" htmlFor="mm-impacted"><Input id="mm-impacted" value={f.impactedAreas} onChange={(e) => setF({ ...f, impactedAreas: e.target.value })} /></FormField>
              <FormField label="Tags (separe por vírgula)" htmlFor="mm-tags"><Input id="mm-tags" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} /></FormField>
              <FormField label="Prazo de acompanhamento" htmlFor="mm-due"><Input id="mm-due" type="date" value={f.dueOn} onChange={(e) => setF({ ...f, dueOn: e.target.value })} /></FormField>
              <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.watching} onChange={(e) => setF({ ...f, watching: e.target.checked })} /> Acompanhar (fica em destaque até resolver)</label>
              </div></details>
            </div>
          )}
          <label className="flex cursor-pointer items-center gap-2 text-sm text-primary"><Paperclip className="h-4 w-4" />{file ? `${file.name} (${Math.round(file.size / 1024)} KB)` : 'Anexar evidência (até 4 MB)'}
            <input type="file" className="hidden" onChange={(e) => { const x = e.target.files?.[0] ?? null; if (x && x.size > 4_000_000) { setErr('Arquivo acima de 4 MB.'); return; } setFile(x); }} /></label>
          {err && <p className="text-sm text-danger" role="alert">{err}</p>}
        </div>
      )}
    </Drawer>
  );
}
