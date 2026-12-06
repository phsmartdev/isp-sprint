/** Catálogo de serviços do GLPI (Configurações → Integrações → GLPI): lê os formulários de cada área pela API REST e mostra categoria → formulário → perguntas. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import type { GlpiCatalog, GlpiCatalogForm } from '@isp/domain';
import { api } from '../lib/api';
import { Button, Chip, Input, LoadingRows, Notice } from '../components/ui/primitives';
import { useToast } from '../components/ui/overlay';
import { errMsg } from './contracts/shared';

type CatalogResp = { catalog: GlpiCatalog | null; fetchedAt: string | null; fetchedBy: string | null; errors: { itemtype: string; message: string }[]; counts?: Record<string, number> };

export function GlpiCatalogView() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['glpi', 'catalog'], queryFn: () => api<CatalogResp>('/glpi/catalog') });
  const [filter, setFilter] = useState('');
  const [inactive, setInactive] = useState(false);
  const sync = useMutation({
    mutationFn: () => api<{ forms: number; active: number; categories: number; errors: { itemtype: string; message: string }[] }>('/admin/glpi/catalog/sync', { method: 'POST' }),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['glpi', 'catalog'] }); toast({ tone: r.errors.length ? 'error' : 'success', message: `${r.active} formulário(s) ativo(s) em ${r.categories} categoria(s)${r.errors.length ? `; ${r.errors.length} parte(s) não puderam ser lidas` : ''}.` }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const d = q.data;
  const cat = d?.catalog;
  const term = filter.trim().toLowerCase();
  const forms = (cat?.forms ?? []).filter((f) => (inactive || f.active) && (!term || f.name.toLowerCase().includes(term) || (f.description ?? '').toLowerCase().includes(term)));
  const groups = new Map<string, GlpiCatalogForm[]>();
  for (const f of forms) {
    const path = cat?.categories.find((c) => c.id === f.categoryId)?.path ?? 'Sem categoria';
    groups.set(path, [...(groups.get(path) ?? []), f]);
  }
  return (
    <section className="mt-5 border-t border-line pt-4" aria-label="Catálogo de serviços do GLPI">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="font-bold text-ink">Catálogo de serviços</h3>
        <Button size="sm" variant="ghost" icon={<RefreshCw className="h-4 w-4" />} loading={sync.isPending} onClick={() => sync.mutate()}>{d?.fetchedAt ? 'Ler de novo' : 'Ler catálogo do GLPI'}</Button>
        {d?.fetchedAt && <span className="text-xs text-muted">Lido em {new Date(d.fetchedAt).toLocaleString('pt-BR')}{d.fetchedBy ? ` por ${d.fetchedBy}` : ''}</span>}
      </div>
      <p className="mb-2 text-sm text-muted">Os formulários do GLPI que cada área já usa para receber pedidos internos. A leitura usa a API REST do GLPI: ela precisa estar ativa, com login por usuário e senha permitido (Configurar → Geral → API).</p>
      {q.isLoading ? <LoadingRows rows={2} /> : !cat ? <p className="text-sm text-muted">Ainda não lido.</p> : (
        <>
          {!!d?.errors.length && <Notice tone="warning">Partes que não vieram: {d.errors.map((e) => `${e.itemtype.split('\\').pop()} (${e.message})`).join('; ')}</Notice>}
          <div className="my-2 flex flex-wrap items-center gap-3">
            <Input aria-label="Filtrar formulários" className="max-w-xs" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filtrar formulários" />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-primary" checked={inactive} onChange={(e) => setInactive(e.target.checked)} />Mostrar inativos</label>
            <span className="text-xs text-muted">{forms.length} formulário(s)</span>
          </div>
          {!forms.length ? <p className="text-sm text-muted">Nenhum formulário{term ? ' com esse filtro' : ' ativo'}.</p> : (
            <div className="space-y-3">
              {[...groups.entries()].sort(([a], [b]) => a.localeCompare(b, 'pt-BR')).map(([path, list]) => (
                <div key={path}>
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{path}</p>
                  <ul className="divide-y divide-line rounded-md border border-line">{list.map((f) => <FormRow key={f.id} f={f} />)}</ul>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function FormRow({ f }: { f: GlpiCatalogForm }) {
  const [open, setOpen] = useState(false);
  const questions = f.sections.flatMap((s) => s.questions);
  return (
    <li className="px-3 py-2 text-sm">
      <button type="button" className="flex w-full items-center gap-2 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown className="h-4 w-4 text-muted" /> : <ChevronRight className="h-4 w-4 text-muted" />}
        <b className="text-ink">{f.name}</b>
        {!f.active && <Chip tone="neutral">Inativo</Chip>}
        {f.draft && <Chip tone="neutral">Rascunho</Chip>}
        <span className="ml-auto text-xs text-muted">{questions.length} pergunta(s){f.destinations.length ? ` · gera ${f.destinations.map((x) => x.itemtype).join(', ')}` : ''}</span>
      </button>
      {open && (
        <div className="mt-2 space-y-2 pl-6">
          {f.description && <p className="text-muted">{f.description}</p>}
          {f.sections.map((s) => (
            <div key={s.id}>
              {f.sections.length > 1 && <p className="font-semibold text-ink">{s.name}</p>}
              <ul className="space-y-0.5">
                {s.questions.map((qq) => (
                  <li key={qq.id}>
                    {qq.name}{qq.mandatory && <span className="text-danger" title="Obrigatória"> *</span>}
                    <span className="text-xs text-muted"> · {qq.typeLabel}{qq.options.length ? `: ${qq.options.slice(0, 8).join(', ')}${qq.options.length > 8 ? '…' : ''}` : ''}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}
