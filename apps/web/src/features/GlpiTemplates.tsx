/** Modelos de chamado do GLPI (Configurações → Integrações → GLPI): título e descrição com {{variáveis}}, categoria, grupo e para quem. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { GLPI_TYPE_LABELS, GLPI_URGENCY_LABELS } from '@isp/domain';
import { api } from '../lib/api';
import { Button, Chip, FormField, Input, LoadingRows, Select, Textarea } from '../components/ui/primitives';
import { Modal, useToast } from '../components/ui/overlay';
import { errMsg } from './contracts/shared';

type Tpl = { id: string; name: string; purpose: 'pagamento' | 'geral'; title: string; content: string; categoryId: number | null; categoryName: string | null; groupId: number | null; groupName: string | null; type: number; urgency: number; entityMode: 'interno' | 'cliente' | 'escolher'; active: boolean };
type Opt = { id: number; name: string };
const ENTITY_LABEL = { interno: 'Interno (própria empresa)', cliente: 'Entidade do cliente', escolher: 'A pessoa escolhe' } as const;

export function GlpiTemplates() {
  const q = useQuery({ queryKey: ['glpi', 'templates', 'all'], queryFn: () => api<{ items: Tpl[]; vars: { key: string; label: string; purpose: string }[] }>('/glpi/templates?all=true') });
  const [edit, setEdit] = useState<Partial<Tpl> | null>(null);
  if (q.isLoading) return <LoadingRows rows={2} />;
  const d = q.data;
  return (
    <section className="mt-5 border-t border-line pt-4" aria-label="Modelos de chamado">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="font-bold text-ink">Modelos de chamado</h3>
        <Button size="sm" variant="ghost" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({ purpose: 'geral', type: 2, urgency: 3, entityMode: 'interno', active: true, title: '', content: '', name: '' })}>Novo modelo</Button>
      </div>
      <p className="mb-2 text-sm text-muted">Usados ao abrir chamado pela conta, pela oportunidade, pelo orçamento (pagamento) ou interno. O texto aceita variáveis como {'{{fornecedor}}'} e {'{{valor}}'}, trocadas pelos dados reais na hora.</p>
      <ul className="divide-y divide-line rounded-md border border-line">
        {d?.items.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
            <b className="text-ink">{t.name}</b>
            <Chip tone={t.purpose === 'pagamento' ? 'purple' : 'neutral'}>{t.purpose === 'pagamento' ? 'Pagamento (orçamento)' : 'Geral'}</Chip>
            <span className="text-muted">{ENTITY_LABEL[t.entityMode]}{t.categoryName ? ` · ${t.categoryName}` : ''}{t.groupName ? ` · grupo ${t.groupName}` : ''}</span>
            {!t.active && <Chip tone="neutral">Desativado</Chip>}
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setEdit(t)}>Editar</Button>
          </li>
        ))}
      </ul>
      {edit && d && <TemplateEditor tpl={edit} vars={d.vars} onClose={() => setEdit(null)} />}
    </section>
  );
}

function TemplateEditor({ tpl, vars, onClose }: { tpl: Partial<Tpl>; vars: { key: string; label: string; purpose: string }[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState(tpl);
  const cats = useQuery({ queryKey: ['glpi', 'categories'], staleTime: 5 * 60_000, queryFn: () => api<{ items: Opt[] }>('/glpi/categories'), retry: false });
  const groups = useQuery({ queryKey: ['glpi', 'groups'], staleTime: 5 * 60_000, queryFn: () => api<{ items: Opt[] }>('/glpi/groups'), retry: false });
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name, purpose: f.purpose, title: f.title, content: f.content, categoryId: f.categoryId ?? null, categoryName: f.categoryName ?? null, groupId: f.groupId ?? null, groupName: f.groupName ?? null, type: f.type, urgency: f.urgency, entityMode: f.entityMode, active: f.active };
      return tpl.id ? api(`/admin/glpi/templates/${tpl.id}`, { method: 'PATCH', body }) : api('/admin/glpi/templates', { method: 'POST', body });
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['glpi', 'templates'] }); toast({ tone: 'success', message: 'Modelo salvo' }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const list = vars.filter((v) => v.purpose === 'geral' || v.purpose === f.purpose);
  const ok = (f.name?.trim().length ?? 0) >= 3 && (f.title?.trim().length ?? 0) >= 3 && (f.content?.trim().length ?? 0) >= 10;
  return (
    <Modal open onClose={onClose} size="lg" title={tpl.id ? 'Editar modelo de chamado' : 'Novo modelo de chamado'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!ok} loading={save.isPending} onClick={() => save.mutate()}>Salvar</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Nome" htmlFor="gt-n" required><Input id="gt-n" value={f.name ?? ''} onChange={(e) => setF({ ...f, name: e.target.value })} /></FormField>
        <FormField label="Para que serve" htmlFor="gt-p"><Select id="gt-p" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value as Tpl['purpose'] })}><option value="geral">Geral (qualquer origem)</option><option value="pagamento">Pagamento (pelo orçamento)</option></Select></FormField>
        <FormField label="Para quem" htmlFor="gt-e"><Select id="gt-e" value={f.entityMode} onChange={(e) => setF({ ...f, entityMode: e.target.value as Tpl['entityMode'] })}>{Object.entries(ENTITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
        <FormField label="Categoria" htmlFor="gt-c"><Select id="gt-c" value={f.categoryId ?? ''} onChange={(e) => { const o = cats.data?.items.find((x) => String(x.id) === e.target.value); setF({ ...f, categoryId: o?.id ?? null, categoryName: o?.name ?? null }); }}><option value="">Sem categoria</option>{f.categoryId && !cats.data?.items.some((c) => c.id === f.categoryId) && <option value={f.categoryId}>{f.categoryName}</option>}{cats.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></FormField>
        <FormField label="Grupo técnico" htmlFor="gt-g"><Select id="gt-g" value={f.groupId ?? ''} onChange={(e) => { const o = groups.data?.items.find((x) => String(x.id) === e.target.value); setF({ ...f, groupId: o?.id ?? null, groupName: o?.name ?? null }); }}><option value="">Triagem do GLPI</option>{f.groupId && !groups.data?.items.some((g) => g.id === f.groupId) && <option value={f.groupId}>{f.groupName}</option>}{groups.data?.items.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select></FormField>
        <FormField label="Tipo e urgência" htmlFor="gt-t"><span className="flex gap-2"><Select id="gt-t" value={f.type} onChange={(e) => setF({ ...f, type: Number(e.target.value) })}>{Object.entries(GLPI_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select><Select aria-label="Urgência" value={f.urgency} onChange={(e) => setF({ ...f, urgency: Number(e.target.value) })}>{Object.entries(GLPI_URGENCY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></span></FormField>
        <FormField label="Título" htmlFor="gt-ti" required className="sm:col-span-2"><Input id="gt-ti" value={f.title ?? ''} onChange={(e) => setF({ ...f, title: e.target.value })} /></FormField>
        <FormField label="Descrição" htmlFor="gt-co" required className="sm:col-span-2"><Textarea id="gt-co" rows={9} value={f.content ?? ''} onChange={(e) => setF({ ...f, content: e.target.value })} /></FormField>
      </div>
      <p className="mt-3 text-xs text-muted">Variáveis (clique para incluir na descrição):</p>
      <div className="mt-1 flex flex-wrap gap-1.5">{list.map((v) => <button key={v.key} type="button" className="rounded-sm bg-surface-2 px-1.5 py-0.5 text-xs text-text hover:bg-primary-soft" title={v.label} onClick={() => setF({ ...f, content: `${f.content ?? ''}{{${v.key}}}` })}>{`{{${v.key}}}`} · {v.label}</button>)}</div>
      <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" className="accent-primary" checked={f.active !== false} onChange={(e) => setF({ ...f, active: e.target.checked })} />Ativo</label>
    </Modal>
  );
}
