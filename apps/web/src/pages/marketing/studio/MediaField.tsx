import { useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { readUpload, type FileInput } from './files';

/** Imagem já salva (id) ou escolhida agora (file). */
export type MediaItem = { id?: string; src: string; file?: FileInput };
export function MediaField({ label, hint, items, max, onChange }: { label: string; hint: string; items: MediaItem[]; max: number; onChange: (v: MediaItem[]) => void }) {
  const ref = useRef<HTMLInputElement>(null), [error, setError] = useState('');
  const add = async (files: FileList | null) => {
    if (!files?.length) return; setError('');
    const next: MediaItem[] = [];
    try { for (const f of [...files]) { const file = await readUpload(f); if (file.mime === 'application/pdf') throw new Error('Aqui só entram imagens.'); next.push({ file, src: `data:${file.mime};base64,${file.data}` }); } } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível ler a imagem.'); }
    if (max > 1 && items.length + next.length > max) setError(`São no máximo ${max} imagens.`);
    if (next.length) onChange(max === 1 ? next.slice(0, 1) : [...items, ...next].slice(0, max));
    if (ref.current) ref.current.value = '';
  };
  return <fieldset className="space-y-1.5"><legend className="text-sm font-semibold text-ink">{label}</legend>
    <div className="flex flex-wrap gap-2.5">{items.map((m, i) => <div key={m.id ?? i + m.src.length} className="relative h-24 w-24 border border-line"><img src={m.src} alt={`Imagem ${i + 1}`} className="h-full w-full object-cover" /><button type="button" aria-label={`Remover imagem ${i + 1}`} onClick={() => onChange(items.filter((x) => x !== m))} className="absolute right-0 top-0 bg-surface/90 p-1 text-ink hover:text-danger-text"><X size={15} /></button></div>)}
      {(items.length < max) && <button type="button" onClick={() => ref.current?.click()} className="flex h-24 w-24 flex-col items-center justify-center gap-1 border border-dashed border-line-strong text-xs text-muted hover:border-primary hover:text-primary-text"><ImagePlus size={22} />Adicionar</button>}</div>
    <input ref={ref} type="file" hidden multiple={max > 1} accept=".png,.jpg,.jpeg,.webp" aria-label={label} onChange={(e) => void add(e.target.files)} />
    <p className="text-xs text-muted">{hint}</p>{error && <p role="alert" className="text-xs text-danger-text">{error}</p>}</fieldset>;
}
