/** Configurações → Modelos de proposta e de contrato: arte (timbrado/Canva) como fundo, campos variáveis posicionados por clique. */
import { DEFAULT_BODY_LOOK, dateValues, normalizeSections, richPlain, standardBody, type ProposalSectionsConfig } from '@isp/domain';
import { BodyEditor } from '../../features/proposals/bodyEditor';
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Lock, Plus, Trash2, Upload } from 'lucide-react';
import { BILLING_TYPES, BILLING_TYPE_LABELS, SEGMENTS, SEGMENT_LABELS, type BillingType, type Segment } from '@isp/domain';
import { api, ApiError } from '../../lib/api';
import { compressImage, fileToBase64 } from '../../lib/files';
import { Button, Chip, EmptyState, ErrorState, FormField, Input, LoadingRows, Select, Textarea } from '../../components/ui/primitives';
import { ConfirmDialog, Modal, useToast } from '../../components/ui/overlay';
import { ProposalCanvas, type PField, type PPage } from '../../features/ProposalCanvas';
import { RichTextEditor, type RichEditorHandle } from '../../features/proposals/richText';

type Variable = { key: string; label: string; type: 'texto' | 'texto_longo' | 'moeda'; default: string };
type Purpose = 'proposta' | 'contrato';
type Template = { id: string; name: string; segments: Segment[]; fields: PField[]; variables: Variable[]; active: boolean; pages: PPage[]; purpose: Purpose; billingType: BillingType | null; sections?: Partial<ProposalSectionsConfig> | null; defaultBranchIds?: string[]; companyData?: CompanyData; hasSignature?: boolean };
type Data = { items: Template[]; systemVariables: { key: string; label: string }[]; branches?: { id: string; name: string }[] };

const SAMPLE: Record<string, string> = {
  cidade: 'Aracaju', 'cliente.nome': 'EMPRESA EXEMPLO LTDA', 'cliente.documento': '00.000.000/0001-00', 'cliente.telefone': '(79) 99999-0000', 'cliente.email': 'contato@exemplo.com', 'cliente.endereco': 'Rua Exemplo, 100 · Centro · Aracaju',
  'plano.nome': 'Link Dedicado 300Mbps', 'plano.servico_fatura': 'Link Dedicado 300Mbps', 'plano.velocidade': '300 Mbps', 'plano.valor': 'R$ 729,90', 'plano.valor_numero': '729,90', 'plano.produtos': '• Link Dedicado 300Mbps',
  'contrato.numero': '045/2025', 'contrato.codigo': 'CT-12', 'contrato.objeto': 'Link dedicado 300 Mbps com IP fixo', 'contrato.tipo': 'Recorrente', 'contrato.assinatura': '10/01/2026', 'contrato.inicio': '15/01/2026', 'contrato.termino': '14/01/2027',
  'contrato.prazo_meses': '12', 'contrato.valor_mensal': 'R$ 1.890,00', 'contrato.valor_global': 'R$ 22.680,00', 'contrato.saldo': 'R$ 120.000,00', 'contrato.dia_faturamento': '10', 'contrato.condicoes_faturamento': 'Fatura mensal, vencimento no dia 10',
  'contrato.indice_reajuste': 'IPCA', 'contrato.data_base': '15/01/2026', 'contrato.condicoes_especificas': 'SLA de 99,5%', 'contrato.orgao': 'Secretaria Municipal', 'contrato.processo': 'PROC-2025-0099',
  'contrato.itens_texto': '1 × Link dedicado 300 Mbps — R$ 1.890,00', 'responsavel.nome': 'Responsável Exemplo', ...dateValues(new Date().toLocaleDateString('en-CA'), 'Aracaju'),
  'oportunidade.taxa_ativacao': 'R$ 0,00', 'oportunidade.titulo': 'Link dedicado escritório', 'proposta.numero': 'PC 261109', 'proposta.titulo': 'PC 261109 - EMPRESA EXEMPLO LTDA', 'proposta.validade_dias': '15', 'proposta.validade_data': '24/11/2026', 'vendedor.nome': 'Vendedor Exemplo', 'vendedor.email': 'vendas@exemplo.com', 'empresa.nome': 'BKT', 'data.hoje': new Date().toLocaleDateString('pt-BR'),
};
const newId = () => Math.random().toString(36).slice(2, 10);
const errMsg = (e: unknown) => (e instanceof ApiError ? [e.problem.detail ?? e.message, ...(e.problem.errors ?? []).map((x) => x.message)].join(' ') : (e as Error).message);

function Editor({ template, systemVariables, branches, onClose }: { template: Template; systemVariables: Data['systemVariables']; branches: { id: string; name: string }[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<RichEditorHandle>(null);
  const [t, setT] = useState(template);
  const [pageIdx, setPageIdx] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const update = (v: Partial<Template>) => { setT((x) => ({ ...x, ...v })); setDirty(true); };
  const field = t.fields.find((f) => f.id === sel) ?? null;
  const setField = (v: Partial<PField>) => update({ fields: t.fields.map((f) => (f.id === sel ? { ...f, ...v } : f)) });
  const values = { ...SAMPLE, ...Object.fromEntries(t.variables.map((v) => [v.key, v.default || `[${v.label}]`])) };
  const allVars = [...systemVariables, ...t.variables.map((v) => ({ key: v.key, label: `${v.label} (sua variável)` }))];

  const save = useMutation({
    mutationFn: () => api(`/admin/proposal-templates/${t.id}`, { method: 'PUT', body: { name: t.name, segments: t.segments, fields: t.fields, variables: t.variables, active: t.active, purpose: t.purpose, billingType: t.billingType, ...(t.purpose === 'proposta' ? { sections: normalizeSections(t.sections) } : {}) } }),
    onSuccess: () => { setDirty(false); qc.invalidateQueries({ queryKey: ['admin', 'proposal-templates'] }); toast({ tone: 'success', message: 'Modelo salvo' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const upload = useMutation({
    mutationFn: async (f: File) => api<PPage>(`/admin/proposal-templates/${t.id}/pages`, { method: 'POST', body: { data: await fileToBase64(await compressImage(f)) } }),
    onSuccess: (p) => { setT((x) => ({ ...x, pages: [...x.pages, p] })); setPageIdx(t.pages.length); qc.invalidateQueries({ queryKey: ['admin', 'proposal-templates'] }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const delPage = useMutation({
    mutationFn: (p: PPage) => api(`/admin/proposal-templates/${t.id}/pages/${p.id}`, { method: 'DELETE' }),
    onSuccess: (_r, p) => {
      setT((x) => ({ ...x, pages: x.pages.filter((y) => y.id !== p.id).map((y, i) => ({ ...y, position: i })), fields: x.fields.filter((f) => f.page !== p.position).map((f) => (f.page > p.position ? { ...f, page: f.page - 1 } : f)) }));
      setDirty(true); setPageIdx(0);
    },
  });
  const page = t.pages[pageIdx];
  const close = () => { if (!dirty || confirm("Sair sem salvar as alterações?")) onClose(); };

  return (
    <Modal open onClose={close} title={`${t.purpose === "proposta" ? "Proposta" : "Contrato"}: ${t.name}`} size="full" footer={<><span className="mr-auto self-center text-xs text-muted">{dirty ? "Alterações não salvas" : "Modelo salvo"}</span><Button onClick={close}>Fechar</Button><Button variant="primary" loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>Salvar modelo</Button></>}>
      <div className="grid min-h-full grid-cols-1 xl:grid-cols-[220px_minmax(0,1fr)_340px]">
        <aside className="space-y-4 border-b border-line p-4 xl:border-b-0 xl:border-r">
          <h3 className="font-semibold text-ink">Páginas do modelo</h3>
          <div className="flex flex-col items-stretch gap-2">
            {t.pages.map((p, i) => <Button key={p.id} size="sm" variant={i === pageIdx ? 'primary' : 'secondary'} onClick={() => { setPageIdx(i); setSel(null); }}><FileText className="mr-1 h-4 w-4" /> Página {i + 1}</Button>)}
            <input ref={fileRef} type="file" accept="image/png,image/jpeg" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ''; }} />
            <Button size="sm" icon={<Upload className="h-4 w-4" />} loading={upload.isPending} onClick={() => fileRef.current?.click()}>Adicionar página</Button>
            {page && <Button size="sm" variant="ghost" onClick={() => { if (confirm('Remover esta página e os campos dela?')) delPage.mutate(page); }} icon={<Trash2 className="h-4 w-4 text-danger" />}>Remover página</Button>}
          </div>
          <p className="flex items-center gap-2 text-xs text-muted"><Lock className="h-4 w-4 shrink-0" /> Arte oficial como fundo protegido</p>
          {page && <div className="space-y-2"><h3 className="font-semibold text-ink">Campos da página</h3>{t.fields.filter((f) => f.page === pageIdx).map((f) => <button key={f.id} type="button" onClick={() => setSel(f.id)} className={`block w-full truncate border p-2 text-left text-xs ${sel === f.id ? "border-primary bg-primary-soft" : "border-line"}`}>{richPlain(f.text) || "Campo sem texto"}</button>)}<Button size="sm" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setPlacing(true)}>Adicionar campo</Button></div>}
          {t.purpose === "proposta" && <div><h3 className="mb-2 font-semibold text-ink">Componentes automáticos</h3><p className="text-xs text-muted">Serviços, investimento e condições. Configure as seções no painel de propriedades.</p><Button size="sm" className="mt-2" onClick={() => update({ sections: { ...normalizeSections(t.sections), enabled: true } })}>Ativar seções</Button></div>}
        </aside>
        <div className="min-w-0 space-y-3 bg-surface-2 p-4">
          {!page ? (
            <EmptyState title="Envie a arte do modelo" description="No Canva: Compartilhar → Baixar → PNG (todas as páginas). Envie cada página aqui, na ordem." />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant={placing ? 'primary' : 'secondary'} icon={<Plus className="h-4 w-4" />} onClick={() => setPlacing((x) => !x)}>{placing ? 'Clique na arte onde o campo começa…' : 'Adicionar campo'}</Button>
                <span className="text-xs text-muted">Arraste os campos para posicionar. A prévia usa valores de exemplo.</span>
              </div>
              <div className="mx-auto max-w-[720px] border border-line bg-white shadow-sm">
                <ProposalCanvas
                  templateId={t.id} page={page} index={pageIdx} fields={t.fields} values={values} selectedId={sel}
                  onSelect={setSel}
                  onMove={(id, x, y) => update({ fields: t.fields.map((f) => (f.id === id ? { ...f, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 } : f)) })}
                  onPlace={placing ? (x, y) => { const f: PField = { id: newId(), page: pageIdx, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, w: 35, size: 22, color: '#FFFFFF', align: 'left', bold: false, text: '{{cliente.nome}}' }; update({ fields: [...t.fields, f] }); setSel(f.id); setPlacing(false); } : undefined}
                />
              </div>
            </>
          )}
        </div>

        <aside className="space-y-4 border-t border-line p-4 xl:border-l xl:border-t-0">
          <h3 className="font-semibold text-ink">Propriedades</h3>
          <FormField label="Nome do modelo" htmlFor="pt-name"><Input id="pt-name" value={t.name} onChange={(e) => update({ name: e.target.value })} /></FormField>
          {t.purpose === 'contrato' ? (
            <FormField label="Usado para contratos do tipo" htmlFor="pt-bt">
              <Select id="pt-bt" value={t.billingType ?? ''} onChange={(e) => update({ billingType: (e.target.value || null) as BillingType | null })}><option value="">Todos os tipos</option>{BILLING_TYPES.map((b) => <option key={b} value={b}>{BILLING_TYPE_LABELS[b]}</option>)}</Select>
            </FormField>
          ) : <fieldset>
            <legend className="mb-1 text-sm font-semibold text-ink">Usado para</legend>
            <div className="flex flex-wrap gap-3">{SEGMENTS.map((sg) => <label key={sg} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={t.segments.includes(sg)} onChange={(e) => update({ segments: e.target.checked ? [...t.segments, sg] : t.segments.filter((x) => x !== sg) })} />{SEGMENT_LABELS[sg]}</label>)}</div>
          </fieldset>}

          {field ? (
            <fieldset className="space-y-2 rounded-md border border-primary/40 bg-primary-soft/40 p-3">
              <legend className="px-1 text-sm font-semibold text-ink">Campo selecionado</legend>
              <FormField label="Texto (use variáveis)" htmlFor="pf-text"><RichTextEditor key={field.id} ref={editorRef} id="pf-text" label="Texto do campo" value={field.text} onChange={(v) => setField({ text: v })} /></FormField>
              <p className="text-xs text-muted">Selecione um trecho e use a barra (ou Ctrl+B, Ctrl+I, Ctrl+U). As variáveis entram onde está o cursor.</p>
              <Select aria-label="Inserir variável" value="" onChange={(e) => { if (e.target.value) { if (editorRef.current) editorRef.current.insertText(`{{${e.target.value}}}`); else setField({ text: `${field.text}{{${e.target.value}}}` }); } }}>
                <option value="">+ Inserir variável…</option>
                {allVars.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}
              </Select>
              <div className="grid grid-cols-3 gap-2">
                <FormField label="Tamanho" htmlFor="pf-size"><Input id="pf-size" type="number" min={5} max={200} value={field.size} onChange={(e) => setField({ size: Number(e.target.value) || 22 })} /></FormField>
                <FormField label="Largura %" htmlFor="pf-w"><Input id="pf-w" type="number" min={1} max={100} value={field.w} onChange={(e) => setField({ w: Number(e.target.value) || 30 })} /></FormField>
                <FormField label="Cor" htmlFor="pf-color"><input id="pf-color" type="color" className="h-10 w-full cursor-pointer rounded border border-line" value={field.color} onChange={(e) => setField({ color: e.target.value.toUpperCase() })} /></FormField>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <Select aria-label="Alinhamento" className="h-9 w-auto" value={field.align} onChange={(e) => setField({ align: e.target.value as PField['align'] })}><option value="left">Esquerda</option><option value="center">Centro</option><option value="right">Direita</option></Select>
                <label className="flex items-center gap-1"><input type="checkbox" checked={field.bold} onChange={(e) => setField({ bold: e.target.checked })} />Tudo em negrito</label>
                <label className="flex items-center gap-1"><input type="checkbox" checked={!!field.strike} onChange={(e) => setField({ strike: e.target.checked })} />Riscado</label>
              </div>
              <Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4 text-danger" />} onClick={() => { update({ fields: t.fields.filter((f) => f.id !== sel) }); setSel(null); }}>Remover campo</Button>
            </fieldset>
          ) : <p className="rounded-md bg-surface-2 p-3 text-sm text-muted">Selecione um campo na arte para editar, ou use “Adicionar campo”.</p>}

          {t.purpose === 'proposta' && <CompanyAndSignature templateId={t.id} initial={t.companyData ?? {}} hasSignature={!!t.hasSignature} />}
          {t.purpose === 'proposta' && <ProposalNumbering templateId={t.id} />}
          {t.purpose === 'proposta' && <BranchDefaults templateId={t.id} branches={branches} current={t.defaultBranchIds ?? []} />}
          {t.purpose === 'proposta' && <SectionsPanel s={normalizeSections(t.sections)} pages={t.pages.length} vars={allVars} set={(sections) => update({ sections })} />}

          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-semibold text-ink">Suas variáveis</legend>
            <p className="text-xs text-muted">Quem gera o documento preenche na hora. Use no texto como {'{{chave}}'}.</p>
            {t.variables.map((v, i) => (
              <div key={i} className="space-y-1 rounded-md border border-line p-2">
                <div className="flex gap-1">
                  <Input aria-label="Nome da variável" className="h-9" value={v.label} onChange={(e) => update({ variables: t.variables.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} placeholder="Ex.: Vigência contratual" />
                  <Button size="sm" variant="ghost" aria-label="Remover variável" onClick={() => update({ variables: t.variables.filter((_, j) => j !== i) })} icon={<Trash2 className="h-4 w-4 text-danger" />} />
                </div>
                <div className="flex gap-1">
                  <Input aria-label="Chave" className="h-9 font-mono text-xs" value={v.key} onChange={(e) => update({ variables: t.variables.map((x, j) => (j === i ? { ...x, key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') } : x)) })} placeholder="vigencia" />
                  <Select aria-label="Tipo" className="h-9 w-auto" value={v.type} onChange={(e) => update({ variables: t.variables.map((x, j) => (j === i ? { ...x, type: e.target.value as Variable['type'] } : x)) })}><option value="texto">Texto</option><option value="texto_longo">Texto longo</option><option value="moeda">Valor</option></Select>
                </div>
                <Input aria-label="Valor padrão" className="h-9" value={v.default} onChange={(e) => update({ variables: t.variables.map((x, j) => (j === i ? { ...x, default: e.target.value } : x)) })} placeholder="Valor padrão (opcional)" />
              </div>
            ))}
            <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => update({ variables: [...t.variables, { key: `var_${t.variables.length + 1}`, label: '', type: 'texto', default: '' }] })}>Nova variável</Button>
          </fieldset>
        </aside>
      </div>
    </Modal>
  );
}

const COPY: Record<Purpose, { title: string; intro: string; empty: string; first: Record<string, unknown> }> = {
  proposta: {
    title: 'Modelos de proposta',
    intro: 'Use a arte do Canva como fundo e marque onde entram os dados: nome e CNPJ do cliente, plano, valor, taxa de ativação e as variáveis que você criar (vigência, benefícios…). Na oportunidade, “Gerar proposta” cria o PDF e anexa como proposta.',
    empty: 'Crie o modelo Yepempresa para as propostas PJ.',
    first: { name: 'Yepempresa', segments: ['empresarial'], variables: [
      { key: 'servico_adicional', label: 'Serviço adicional', type: 'texto', default: '' },
      { key: 'vigencia', label: 'Vigência contratual', type: 'texto', default: '36 meses' },
      { key: 'beneficios', label: 'Benefícios contratuais', type: 'texto_longo', default: '• Valor fixo, com reajuste.' },
      { key: 'preco_de', label: 'Preço "De" (riscado)', type: 'moeda', default: '' },
      { key: 'validade', label: 'Validade da proposta', type: 'texto', default: '15 dias' },
    ] },
  },
  contrato: {
    title: 'Modelos de contrato',
    intro: 'Igual aos modelos de proposta: envie as páginas do contrato com o timbrado da empresa (PNG/JPG exportado do Canva ou do Word) e marque onde entram os dados do cliente, do contrato e as variáveis que você criar. Na ficha do contrato, “Gerar pelo modelo” cria o PDF, que pode ir para assinatura na ZapSign.',
    empty: 'Crie o modelo de contrato com o timbrado da empresa.',
    first: { name: 'Contrato padrão', purpose: 'contrato', segments: [], variables: [
      { key: 'prazo_instalacao', label: 'Prazo de instalação', type: 'texto', default: '30 dias' },
      { key: 'foro', label: 'Foro', type: 'texto', default: 'Aracaju/SE' },
      { key: 'clausulas_adicionais', label: 'Cláusulas adicionais', type: 'texto_longo', default: '' },
    ] },
  },
};

export function AdminContractTemplates() {
  return <TemplatesAdmin purpose="contrato" />;
}
export function AdminProposalTemplates() {
  return <TemplatesAdmin purpose="proposta" />;
}
function TemplatesAdmin({ purpose }: { purpose: Purpose }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'proposal-templates', purpose], queryFn: () => api<Data>(`/admin/proposal-templates?purpose=${purpose}`) });
  const copy = COPY[purpose];
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Template | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api(`/admin/proposal-templates/${id}`, { method: 'DELETE' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['admin', 'proposal-templates'] }); toast({ tone: 'success', message: 'Modelo excluído.' }); setRemoving(null); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const create = useMutation({
    mutationFn: () => api<{ id: string }>('/admin/proposal-templates', { method: 'POST', body: copy.first }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['admin', 'proposal-templates'] }).then(() => setEditing(r.id)); toast({ tone: 'success', message: 'Modelo criado. Envie as páginas da arte.' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const standard = useMutation({
    mutationFn: () => api<{ id: string }>('/admin/proposal-templates/standard', { method: 'POST', body: {} }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['admin', 'proposal-templates'] }).then(() => setEditing(r.id)); toast({ tone: 'success', message: 'Modelo pronto criado. Envie a capa (página 1) e o timbrado (página 2).' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  if (q.isLoading) return <div className="card"><LoadingRows /></div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const current = q.data!.items.find((t) => t.id === editing);
  return (
    <section className="card p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-ink">{copy.title}</h2>
          <p className="max-w-3xl text-sm text-muted">{copy.intro}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {purpose === 'proposta' && <Button variant="secondary" loading={standard.isPending} onClick={() => standard.mutate()}>Criar modelo pronto: Proposta Comercial</Button>}
          <Button variant="primary" icon={<Plus className="h-4 w-4" />} loading={create.isPending} onClick={() => create.mutate()}>Novo modelo</Button>
        </div>
      </div>
      {!q.data!.items.length ? <EmptyState title="Nenhum modelo" description={copy.empty} /> : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {q.data!.items.map((t) => (
            <li key={t.id} className="flex items-start justify-between gap-3 rounded-md border border-line p-4">
              <div>
                <p className="flex items-center gap-2 font-bold text-ink"><FileText className="h-4 w-4 text-primary" />{t.name}</p>
                <p className="text-sm text-muted">{purpose === 'contrato' ? (t.billingType ? BILLING_TYPE_LABELS[t.billingType] : 'Todos os tipos') : t.segments.length ? t.segments.map((s) => SEGMENT_LABELS[s]).join(', ') : 'Todos os tipos'} · {t.pages.length} página(s) · {t.fields.length} campo(s)</p>
                {!t.pages.length && <Chip tone="yellow" className="mt-1">Falta enviar a arte</Chip>}
              </div>
              <div className="flex shrink-0 gap-1">
                <Button size="sm" onClick={() => setEditing(t.id)}>Editar</Button>
                <Button size="sm" variant="ghost" aria-label={`Excluir o modelo ${t.name}`} title="Excluir modelo" icon={<Trash2 className="h-4 w-4 text-danger" />} onClick={() => setRemoving(t)} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog open={!!removing} title={`Excluir o modelo "${removing?.name ?? ''}"?`} tone="danger" confirmLabel="Excluir modelo" loading={remove.isPending} onConfirm={() => removing && remove.mutate(removing.id)} onCancel={() => setRemoving(null)}>
        <p className="text-sm text-text">O modelo, a arte e a numeração dele são apagados. As propostas já geradas continuam nas oportunidades.{removing?.defaultBranchIds?.length ? ' As filiais que usavam este modelo como padrão ficam sem modelo padrão.' : ''}</p>
      </ConfirmDialog>
      {current && <Editor key={current.id} template={current} systemVariables={q.data!.systemVariables} branches={q.data!.branches ?? []} onClose={() => setEditing(null)} />}
    </section>
  );
}

/** Seções automáticas: serviços propostos (texto + fotos), composição do investimento (aba Produto) e condição. */
function SectionsPanel({ s, pages, set, vars }: { s: ProposalSectionsConfig; pages: number; set: (s: ProposalSectionsConfig) => void; vars: { key: string; label: string }[] }) {
  const pg = Array.from({ length: pages }, (_, i) => i);
  return (
    <fieldset className="space-y-3 border border-line p-3">
      <legend className="px-1 text-sm font-semibold text-ink">Seções automáticas</legend>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={s.enabled} onChange={(e) => set({ ...s, enabled: e.target.checked })} />
        <span><span className="font-semibold text-ink">Gerar páginas com Serviços propostos, Composição do investimento e Condição da proposta</span><span className="block text-xs text-muted">Texto e fotos de quem gera a proposta; itens da aba Produto da oportunidade; prazo de validade. Quebram em quantas páginas precisar.</span></span></label>
      {s.enabled && (
        <div className="space-y-3">
          <FormField label="Página de fundo das seções" hint="essa página da arte vira o papel timbrado das páginas geradas" htmlFor="ps-bg">
            <Select id="ps-bg" value={s.backgroundPage ?? ''} onChange={(e) => set({ ...s, backgroundPage: e.target.value === '' ? null : Number(e.target.value) })}><option value="">Página branca</option>{pg.map((i) => <option key={i} value={i}>Página {i + 1}</option>)}</Select>
          </FormField>
          <FormField label="Entram depois da" htmlFor="ps-after">
            <Select id="ps-after" value={s.insertAfter} onChange={(e) => set({ ...s, insertAfter: Number(e.target.value) })}><option value={-1}>Antes de tudo</option>{pg.map((i) => <option key={i} value={i}>Página {i + 1}</option>)}</Select>
          </FormField>
          <div className="grid grid-cols-4 gap-2">
            {(['top', 'bottom', 'left', 'right'] as const).map((k) => <FormField key={k} label={{ top: 'Topo %', bottom: 'Base %', left: 'Esq. %', right: 'Dir. %' }[k]} htmlFor={`ps-m-${k}`}><Input id={`ps-m-${k}`} type="number" min={0} max={40} value={s.margins[k]} onChange={(e) => set({ ...s, margins: { ...s.margins, [k]: Math.max(0, Math.min(40, Number(e.target.value) || 0)) } })} /></FormField>)}
          </div>
          <p className="-mt-1 text-xs text-muted">Margens: deixe livre o cabeçalho e o rodapé da arte de fundo.</p>
          <FormField label="Cor da tabela e dos destaques" htmlFor="ps-color"><input id="ps-color" type="color" className="h-10 w-full cursor-pointer border border-line" value={s.color} onChange={(e) => set({ ...s, color: e.target.value.toUpperCase() })} /></FormField>
          <FormField label="Prazo da proposta (dias)" htmlFor="ps-days"><Input id="ps-days" type="number" min={1} max={365} value={s.validityDays} onChange={(e) => set({ ...s, validityDays: Math.max(1, Math.min(365, Number(e.target.value) || 15)) })} /></FormField>
          {s.blocks ? (
            <div className="space-y-2 border-t border-line pt-3">
              <div className="flex items-center gap-2"><h4 className="text-sm font-semibold text-ink">Corpo da proposta</h4><Button size="sm" variant="ghost" className="ml-auto" onClick={() => set({ ...s, blocks: standardBody(), look: { ...DEFAULT_BODY_LOOK } })}>Restaurar estrutura padrão</Button></div>
              <BodyEditor blocks={s.blocks} look={s.look} vars={vars} onChange={(blocks) => set({ ...s, blocks })} onLook={(look) => set({ ...s, look })} />
            </div>
          ) : (
            <>
              <div className="border border-primary/40 bg-primary-soft p-3 text-sm">
                <p className="font-semibold text-ink">Montar o corpo em blocos</p>
                <p className="text-xs text-muted">Títulos numerados, tabela em grade, dados da empresa e do banco, encerramento e assinatura, como a proposta comercial padrão.</p>
                <Button size="sm" className="mt-2" onClick={() => set({ ...s, blocks: standardBody(), look: { ...DEFAULT_BODY_LOOK } })}>Usar a estrutura padrão</Button>
              </div>
          <div className="grid grid-cols-[1fr_80px] gap-2">
            <FormField label="Título: serviços" htmlFor="ps-t1"><Input id="ps-t1" value={s.titles.services} onChange={(e) => set({ ...s, titles: { ...s.titles, services: e.target.value } })} /></FormField>
            <FormField label="Cor" htmlFor="ps-color"><input id="ps-color" type="color" className="h-10 w-full cursor-pointer border border-line" value={s.color} onChange={(e) => set({ ...s, color: e.target.value.toUpperCase() })} /></FormField>
          </div>
          <FormField label="Título: investimento" htmlFor="ps-t2"><Input id="ps-t2" value={s.titles.investment} onChange={(e) => set({ ...s, titles: { ...s.titles, investment: e.target.value } })} /></FormField>
          <FormField label="Título: condição" htmlFor="ps-t3"><Input id="ps-t3" value={s.titles.condition} onChange={(e) => set({ ...s, titles: { ...s.titles, condition: e.target.value } })} /></FormField>
                    <FormField label="Texto da condição" hint="{{proposta.validade_dias}} e {{proposta.validade_data}} viram o prazo" htmlFor="ps-cond"><Textarea id="ps-cond" rows={3} value={s.conditionText} onChange={(e) => set({ ...s, conditionText: e.target.value })} /></FormField>
            </>
          )}
        </div>
      )}
    </fieldset>
  );
}

/** Filiais em que este é o modelo padrão: a proposta é gerada nele ao entrar na etapa Proposta. */
function BranchDefaults({ templateId, branches, current }: { templateId: string; branches: { id: string; name: string }[]; current: string[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [sel, setSel] = useState(current);
  const m = useMutation({ mutationFn: (ids: string[]) => api(`/admin/proposal-templates/${templateId}/branches`, { method: 'PUT', body: { branchIds: ids } }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin', 'proposal-templates'] }); toast({ tone: 'success', message: 'Filiais atualizadas' }); }, onError: (e) => toast({ tone: 'error', message: (e as Error).message }) });
  if (!branches.length) return null;
  return (
    <fieldset className="space-y-2 border border-line p-3">
      <legend className="px-1 text-sm font-semibold text-ink">Padrão nas filiais</legend>
      <p className="text-xs text-muted">Ao entrar na etapa Proposta sem proposta anexada, a oportunidade dessas filiais ganha a proposta neste modelo (PC AAMMDD - Nome da Conta.pdf), editável na aba Anexos. Cada filial tem um só modelo padrão.</p>
      {branches.map((b) => <label key={b.id} className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={sel.includes(b.id)} onChange={(e) => { const next = e.target.checked ? [...sel, b.id] : sel.filter((x) => x !== b.id); setSel(next); m.mutate(next); }} />{b.name}</label>)}
    </fieldset>
  );
}

type SeqStatus = { enabled: boolean; last: number | null; prefix: string | null; digits: number; next: string | null; queue: string[]; reserved: { number: string; opportunityCode: number | null }[] };
/** Numeração sequencial (ADR-151): informa a última proposta gerada; o sistema gera a próxima. Só vale se aprovada; reprovada ou perdida volta para a fila. */
function ProposalNumbering({ templateId }: { templateId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'proposal-numbering', templateId], queryFn: () => api<SeqStatus>(`/admin/proposal-templates/${templateId}/numeracao`) });
  const [form, setForm] = useState<{ enabled: boolean; last: string; prefix: string; digits: string } | null>(null);
  const d = q.data;
  const f = form ?? (d ? { enabled: d.enabled, last: d.last == null ? '' : String(d.last), prefix: d.prefix ?? '', digits: String(d.digits) } : null);
  const m = useMutation({
    mutationFn: () => api<SeqStatus>(`/admin/proposal-templates/${templateId}/numeracao`, { method: 'PUT', body: { enabled: f!.enabled, last: f!.last === '' ? null : Number(f!.last), prefix: f!.prefix || null, digits: Number(f!.digits || 0) } }),
    onSuccess: (r) => { qc.setQueryData(['admin', 'proposal-numbering', templateId], r); setForm(null); toast({ tone: 'success', message: 'Numeração salva' }); },
    onError: (e) => toast({ tone: 'error', message: (e as Error).message }),
  });
  if (!f || !d) return null;
  const set = (p: Partial<typeof f>) => setForm({ ...f, ...p });
  const preview = f.enabled && f.last !== '' ? `${f.prefix}${String(Number(f.last) + 1).padStart(Number(f.digits || 0), '0')}` : null;
  return (
    <fieldset className="space-y-3 border border-line p-3">
      <legend className="px-1 text-sm font-semibold text-ink">Numeração da proposta</legend>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} />Usar numeração sequencial neste modelo</label>
      <p className="text-xs text-muted">Informe a última proposta gerada; o sistema gera a próxima. O número só vale quando a proposta é aprovada (ou a venda fechada). Reprovada ou perdida, ele volta para a fila e a próxima proposta usa esse número. Desligado, o número segue o padrão PC AAMMDD.</p>
      {f.enabled && (
        <div className="grid gap-3 sm:grid-cols-3">
          <FormField label="Última proposta gerada" htmlFor="seq-last"><Input id="seq-last" type="number" min={0} value={f.last} onChange={(e) => set({ last: e.target.value })} /></FormField>
          <FormField label="Prefixo (opcional)" htmlFor="seq-prefix"><Input id="seq-prefix" value={f.prefix} maxLength={20} placeholder="Ex.: PC 2027/" onChange={(e) => set({ prefix: e.target.value })} /></FormField>
          <FormField label="Dígitos (zeros à esquerda)" htmlFor="seq-digits"><Input id="seq-digits" type="number" min={0} max={10} value={f.digits} onChange={(e) => set({ digits: e.target.value })} /></FormField>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {d.enabled && d.next && <Chip tone="blue">Próxima: {form ? preview ?? d.next : d.next}</Chip>}
        {!d.enabled && preview && <Chip tone="blue">Próxima: {preview}</Chip>}
        {d.queue.length > 0 && <Chip tone="yellow">Na fila: {d.queue.join(', ')}</Chip>}
        {d.reserved.map((r) => <Chip key={r.number} tone="neutral">{r.number} aguardando aprovação{r.opportunityCode ? ` (OP-${r.opportunityCode})` : ''}</Chip>)}
        <Button size="sm" className="ml-auto" loading={m.isPending} disabled={!form} onClick={() => m.mutate()}>Salvar numeração</Button>
      </div>
    </fieldset>
  );
}

type CompanyData = Partial<Record<'legalName' | 'cnpj' | 'ie' | 'address' | 'postalCode' | 'phone' | 'email' | 'bankName' | 'bankAgency' | 'bankAccount', string>>;
const COMPANY_FIELDS: [keyof CompanyData, string, string][] = [
  ['legalName', 'Razão social', 'BKT Soluções e Tecnologia LTDA'], ['cnpj', 'CNPJ', '18.929.415/0001-00'], ['ie', 'Inscrição estadual', ''], ['address', 'Endereço', ''], ['postalCode', 'CEP', ''],
  ['phone', 'Telefone', ''], ['email', 'E-mail', ''], ['bankName', 'Banco', 'Banco Santander (033)'], ['bankAgency', 'Agência', ''], ['bankAccount', 'Conta corrente', ''],
];
/** Dados da empresa, bancários e assinatura que saem nesta proposta (ADR-153). Campo vazio usa o da filial. */
function CompanyAndSignature({ templateId, initial, hasSignature }: { templateId: string; initial: CompanyData; hasSignature: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [d, setD] = useState<CompanyData>(initial);
  const [dirty, setDirty] = useState(false);
  const [sig, setSig] = useState(hasSignature);
  const [ver, setVer] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  const done = () => qc.invalidateQueries({ queryKey: ['admin', 'proposal-templates'] });
  const save = useMutation({
    mutationFn: () => api(`/admin/proposal-templates/${templateId}/empresa`, { method: 'PUT', body: d }),
    onSuccess: () => { setDirty(false); void done(); toast({ tone: 'success', message: 'Dados da proposta salvos' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const putSig = useMutation({
    mutationFn: (data: string | null) => api<{ hasSignature: boolean }>(`/admin/proposal-templates/${templateId}/assinatura`, { method: 'PUT', body: { data } }),
    onSuccess: (r) => { setSig(r.hasSignature); setVer((v) => v + 1); void done(); toast({ tone: 'success', message: r.hasSignature ? 'Assinatura salva' : 'Assinatura removida' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!['image/png', 'image/jpeg'].includes(f.type)) { toast({ tone: 'error', message: 'Envie PNG (sem fundo) ou JPG.' }); return; }
    const r = new FileReader(); r.onload = () => putSig.mutate(String(r.result)); r.readAsDataURL(f);
  };
  return (
    <fieldset className="space-y-3 border border-line p-3" aria-label="Dados da empresa e assinatura">
      <legend className="px-1 text-sm font-semibold text-ink">Dados da empresa, bancários e assinatura</legend>
      <p className="text-xs text-muted">Saem em “Dados da proposta” e nas variáveis {'{{empresa.*}}'} e {'{{banco.*}}'}. Campo vazio usa o da filial. A cidade da proposta é sempre Aracaju.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {COMPANY_FIELDS.map(([k, label, ph]) => (
          <FormField key={k} label={label} htmlFor={`cd-${k}`}><Input id={`cd-${k}`} value={d[k] ?? ''} placeholder={ph} onChange={(e) => { setD({ ...d, [k]: e.target.value }); setDirty(true); }} /></FormField>
        ))}
      </div>
      <div className="flex justify-end"><Button size="sm" loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>Salvar dados</Button></div>
      <div className="border-t border-line pt-3">
        <p className="text-sm font-semibold text-ink">Assinatura na proposta</p>
        <p className="text-xs text-muted">Use PNG sem fundo. Sem assinatura aqui, vale a do assinante da filial.</p>
        {sig ? (
          <div className="mt-2 flex items-center justify-center border border-line p-3" style={{ backgroundImage: 'linear-gradient(45deg,#eef1f4 25%,transparent 25%),linear-gradient(-45deg,#eef1f4 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#eef1f4 75%),linear-gradient(-45deg,transparent 75%,#eef1f4 75%)', backgroundSize: '16px 16px', backgroundPosition: '0 0,0 8px,8px -8px,-8px 0' }}>
            <img src={`/api/v1/admin/proposal-templates/${templateId}/assinatura?v=${ver}`} alt="Assinatura da proposta" className="max-h-28 w-auto" />
          </div>
        ) : <p className="mt-2 text-sm text-muted">Nenhuma assinatura neste modelo.</p>}
        <input ref={file} type="file" accept="image/png,image/jpeg" className="hidden" aria-label="Arquivo da assinatura" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" icon={<Upload className="h-4 w-4" />} loading={putSig.isPending} onClick={() => file.current?.click()}>{sig ? 'Trocar assinatura' : 'Enviar assinatura'}</Button>
          {sig && <Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4 text-danger" />} onClick={() => putSig.mutate(null)}>Remover</Button>}
        </div>
      </div>
    </fieldset>
  );
}
