/**
 * Corpo da proposta em blocos: montar, reordenar e editar títulos, parágrafos, tabela de investimento,
 * duas colunas, local e data com assinatura, espaço e quebra de página. Texto com o editor formatado.
 */
import { useState } from 'react';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import {
  BODY_BLOCK_LABELS, TABLE_COLUMN_KEYS, TABLE_COLUMN_LABELS, bodyId, numberTitles, standardBody,
  type BodyBlock, type BodyBlockKind, type BodyLook, type TableColumn, type TableColumnKey, type TextAlign,
} from '@isp/domain';
import { Button, FormField, Input, Select } from '../../components/ui/primitives';
import { RichTextEditor } from './richText';

const ALIGN_LABELS: Record<TextAlign, string> = { left: 'Esquerda', center: 'Centro', right: 'Direita', justify: 'Justificado' };
const newBlock = (k: BodyBlockKind): BodyBlock => {
  const id = bodyId();
  switch (k) {
    case 'servicos': return { id, kind: k, title: 'SERVIÇOS PROPOSTOS' };
    case 'investimento': return { ...(standardBody().find((b) => b.kind === 'investimento') as Extract<BodyBlock, { kind: 'investimento' }>), id };
    case 'texto': return { id, kind: k, title: 'NOVA SEÇÃO', text: '', align: 'left', size: 11 };
    case 'colunas': return { id, kind: k, title: '', left: '', right: '', size: 11 };
    case 'assinatura': return { id, kind: k, place: '{{cidade}}, {{data_extenso}}', signature: true };
    case 'espaco': return { id, kind: k, height: 12 };
    case 'quebra': return { id, kind: k };
  }
};
const summary = (b: BodyBlock) => (b.kind === 'texto' ? (b.title || b.text.replace(/[*_]/g, '').slice(0, 60) || 'Parágrafo') : b.kind === 'colunas' ? (b.title || 'Duas colunas') : b.kind === 'espaco' ? `Espaço de ${b.height} pt` : b.kind === 'quebra' ? 'Quebra de página' : b.kind === 'assinatura' ? 'Local, data e assinatura' : b.title);

export function BodyEditor({ blocks, look, onChange, onLook, vars }: { blocks: BodyBlock[]; look: BodyLook; onChange: (b: BodyBlock[]) => void; onLook: (l: BodyLook) => void; vars: { key: string; label: string }[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<BodyBlockKind | ''>('');
  const titles = numberTitles(blocks);
  const set = (i: number, b: BodyBlock) => onChange(blocks.map((x, k) => (k === i ? b : x)));
  const move = (i: number, d: -1 | 1) => { const j = i + d; if (j < 0 || j >= blocks.length) return; const n = [...blocks]; [n[i], n[j]] = [n[j]!, n[i]!]; onChange(n); };
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <FormField label="Títulos" htmlFor="bl-h"><Select id="bl-h" value={look.heading} onChange={(e) => onLook({ ...look, heading: e.target.value as BodyLook['heading'] })}><option value="numerado">Numerados (1. TÍTULO)</option><option value="barra">Com barra colorida</option></Select></FormField>
        <FormField label="Tabela" htmlFor="bl-t"><Select id="bl-t" value={look.table} onChange={(e) => onLook({ ...look, table: e.target.value as BodyLook['table'] })}><option value="grade">Em grade (bordas)</option><option value="listrada">Listrada</option></Select></FormField>
        <FormField label="Texto (pt)" htmlFor="bl-f"><Input id="bl-f" type="number" min={7} max={16} step={0.5} value={look.fontSize} onChange={(e) => onLook({ ...look, fontSize: Number(e.target.value) || 11 })} /></FormField>
        <FormField label="Títulos (pt)" htmlFor="bl-hs"><Input id="bl-hs" type="number" min={8} max={30} value={look.headingSize} onChange={(e) => onLook({ ...look, headingSize: Number(e.target.value) || 16 })} /></FormField>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={look.justify} onChange={(e) => onLook({ ...look, justify: e.target.checked })} />Justificar o texto dos serviços</label>

      <ol className="space-y-2" aria-label="Blocos do corpo">
        {blocks.map((b, i) => {
          const isOpen = open === b.id;
          return (
            <li key={b.id} className={clsx('border', isOpen ? 'border-primary' : 'border-line')}>
              <div className="flex items-center gap-1 px-2 py-1.5">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-1 text-left text-xs" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : b.id)}>
                  {isOpen ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                  <span className="truncate font-semibold text-ink">{look.heading === 'numerado' && titles[i] ? titles[i] : summary(b)}</span>
                  <span className="ml-1 shrink-0 text-muted">· {BODY_BLOCK_LABELS[b.kind].split(' (')[0]}</span>
                </button>
                <Button size="sm" variant="ghost" aria-label="Subir bloco" icon={<ArrowUp className="h-4 w-4" />} disabled={i === 0} onClick={() => move(i, -1)} />
                <Button size="sm" variant="ghost" aria-label="Descer bloco" icon={<ArrowDown className="h-4 w-4" />} disabled={i === blocks.length - 1} onClick={() => move(i, 1)} />
                <Button size="sm" variant="ghost" aria-label="Remover bloco" icon={<Trash2 className="h-4 w-4 text-danger" />} onClick={() => onChange(blocks.filter((x) => x.id !== b.id))} />
              </div>
              {isOpen && <div className="space-y-2 border-t border-line p-2"><BlockForm b={b} set={(nb) => set(i, nb)} vars={vars} /></div>}
            </li>
          );
        })}
      </ol>
      <div className="flex gap-2">
        <Select aria-label="Tipo do novo bloco" value={adding} onChange={(e) => setAdding(e.target.value as BodyBlockKind)}><option value="">+ Adicionar bloco…</option>{(Object.keys(BODY_BLOCK_LABELS) as BodyBlockKind[]).map((k) => <option key={k} value={k}>{BODY_BLOCK_LABELS[k]}</option>)}</Select>
        <Button variant="secondary" icon={<Plus className="h-4 w-4" />} disabled={!adding} onClick={() => { if (!adding) return; const nb = newBlock(adding); onChange([...blocks, nb]); setOpen(nb.id); setAdding(''); }}>Adicionar</Button>
      </div>
    </div>
  );
}

function VarPicker({ vars, onPick, label }: { vars: { key: string; label: string }[]; onPick: (k: string) => void; label: string }) {
  return <Select aria-label={label} value="" onChange={(e) => { if (e.target.value) onPick(e.target.value); }}><option value="">+ Inserir variável…</option>{vars.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}</Select>;
}

function BlockForm({ b, set, vars }: { b: BodyBlock; set: (b: BodyBlock) => void; vars: { key: string; label: string }[] }) {
  const title = 'title' in b && <FormField label="Título (vazio = sem título)" htmlFor={`t-${b.id}`}><Input id={`t-${b.id}`} value={b.title} onChange={(e) => set({ ...b, title: e.target.value } as BodyBlock)} /></FormField>;
  switch (b.kind) {
    case 'servicos': return <>{title}<p className="text-xs text-muted">O texto e as fotos são preenchidos por quem gera a proposta. Sem conteúdo, a seção não sai e a numeração pula.</p></>;
    case 'texto': return (
      <>
        {title}
        <RichTextEditor key={`${b.id}-txt`} label="Texto do bloco" value={b.text} onChange={(v) => set({ ...b, text: v })} minHeight={110} />
        <VarPicker vars={vars} label="Inserir variável no texto" onPick={(k) => set({ ...b, text: `${b.text}{{${k}}}` })} />
        <div className="grid grid-cols-2 gap-2">
          <FormField label="Alinhamento" htmlFor={`a-${b.id}`}><Select id={`a-${b.id}`} value={b.align} onChange={(e) => set({ ...b, align: e.target.value as TextAlign })}>{(Object.keys(ALIGN_LABELS) as TextAlign[]).map((a) => <option key={a} value={a}>{ALIGN_LABELS[a]}</option>)}</Select></FormField>
          <FormField label="Tamanho (pt)" htmlFor={`s-${b.id}`}><Input id={`s-${b.id}`} type="number" min={6} max={30} step={0.5} value={b.size} onChange={(e) => set({ ...b, size: Number(e.target.value) || 11 })} /></FormField>
        </div>
      </>
    );
    case 'colunas': return (
      <>
        {title}
        <p className="text-xs font-semibold text-ink">Coluna da esquerda</p>
        <RichTextEditor key={`${b.id}-l`} label="Coluna da esquerda" value={b.left} onChange={(v) => set({ ...b, left: v })} minHeight={100} />
        <VarPicker vars={vars} label="Inserir variável na coluna da esquerda" onPick={(k) => set({ ...b, left: `${b.left}{{${k}}}` })} />
        <p className="text-xs font-semibold text-ink">Coluna da direita</p>
        <RichTextEditor key={`${b.id}-r`} label="Coluna da direita" value={b.right} onChange={(v) => set({ ...b, right: v })} minHeight={100} />
        <VarPicker vars={vars} label="Inserir variável na coluna da direita" onPick={(k) => set({ ...b, right: `${b.right}{{${k}}}` })} />
        <FormField label="Tamanho (pt)" htmlFor={`s-${b.id}`}><Input id={`s-${b.id}`} type="number" min={6} max={30} step={0.5} value={b.size} onChange={(e) => set({ ...b, size: Number(e.target.value) || 11 })} /></FormField>
      </>
    );
    case 'investimento': return <>{title}<TableColumns b={b} set={set} /></>;
    case 'assinatura': return (
      <>
        <FormField label="Local e data" htmlFor={`p-${b.id}`} hint="Ex.: {{cidade}}, {{data_extenso}}"><Input id={`p-${b.id}`} value={b.place} onChange={(e) => set({ ...b, place: e.target.value })} /></FormField>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={b.signature} onChange={(e) => set({ ...b, signature: e.target.checked })} />Incluir a assinatura da filial</label>
        <p className="text-xs text-muted">A imagem, o nome e o cargo vêm do assinante da filial (Configurações › Filiais). Sem imagem, sai a linha com nome e cargo.</p>
      </>
    );
    case 'espaco': return <FormField label="Altura (pt)" htmlFor={`h-${b.id}`}><Input id={`h-${b.id}`} type="number" min={2} max={300} value={b.height} onChange={(e) => set({ ...b, height: Number(e.target.value) || 12 })} /></FormField>;
    case 'quebra': return <p className="text-xs text-muted">O próximo bloco começa numa página nova.</p>;
  }
}

function TableColumns({ b, set }: { b: Extract<BodyBlock, { kind: 'investimento' }>; set: (b: BodyBlock) => void }) {
  const cols = b.columns;
  const upd = (i: number, c: Partial<TableColumn>) => set({ ...b, columns: cols.map((x, k) => (k === i ? { ...x, ...c } : x)) });
  const missing = TABLE_COLUMN_KEYS.filter((k) => !cols.some((c) => c.key === k));
  const move = (i: number, d: -1 | 1) => { const j = i + d; if (j < 0 || j >= cols.length) return; const n = [...cols]; [n[i], n[j]] = [n[j]!, n[i]!]; set({ ...b, columns: n }); };
  const total = cols.reduce((t, c) => t + c.width, 0);
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-ink">Colunas (largura em partes; somam {total})</p>
      {cols.map((c, i) => (
        <div key={c.key} className="grid grid-cols-[minmax(0,1fr)_3.5rem_6.5rem_auto] items-center gap-1">
          <Input aria-label={`Título da coluna ${TABLE_COLUMN_LABELS[c.key]}`} value={c.label} onChange={(e) => upd(i, { label: e.target.value })} />
          <Input aria-label={`Largura da coluna ${TABLE_COLUMN_LABELS[c.key]}`} type="number" min={3} max={90} value={c.width} onChange={(e) => upd(i, { width: Number(e.target.value) || 10 })} />
          <Select aria-label={`Alinhamento da coluna ${TABLE_COLUMN_LABELS[c.key]}`} value={c.align} onChange={(e) => upd(i, { align: e.target.value as TableColumn['align'] })}><option value="left">Esq.</option><option value="center">Centro</option><option value="right">Dir.</option></Select>
          <span className="flex">
            <Button size="sm" variant="ghost" aria-label="Coluna para a esquerda" icon={<ArrowUp className="h-3.5 w-3.5" />} disabled={i === 0} onClick={() => move(i, -1)} />
            <Button size="sm" variant="ghost" aria-label={`Tirar a coluna ${TABLE_COLUMN_LABELS[c.key]}`} icon={<Trash2 className="h-3.5 w-3.5 text-danger" />} disabled={cols.length <= 2} onClick={() => set({ ...b, columns: cols.filter((x) => x.key !== c.key) })} />
          </span>
        </div>
      ))}
      {missing.length > 0 && <Select aria-label="Adicionar coluna" value="" onChange={(e) => { const k = e.target.value as TableColumnKey; if (k) set({ ...b, columns: [...cols, { key: k, label: TABLE_COLUMN_LABELS[k].toUpperCase(), width: 12, align: 'center' }] }); }}><option value="">+ Adicionar coluna…</option>{missing.map((k) => <option key={k} value={k}>{TABLE_COLUMN_LABELS[k]}</option>)}</Select>}
      <p className="text-xs text-muted">ITEM mostra o número do item do contrato ou da ata quando houver; senão, a sequência. A unidade sai como no contrato (EVENTO, FOLHA, UST).</p>
      <FormField label="Rótulo do total" htmlFor={`tl-${b.id}`}><Input id={`tl-${b.id}`} value={b.totalLabel} onChange={(e) => set({ ...b, totalLabel: e.target.value })} /></FormField>
      <p className="text-xs font-semibold text-ink">Texto abaixo da tabela</p>
      <RichTextEditor key={`${b.id}-note`} label="Texto abaixo da tabela" value={b.note} onChange={(v) => set({ ...b, note: v })} minHeight={70} />
    </div>
  );
}
