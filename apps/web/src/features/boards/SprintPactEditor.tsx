/**
 * Editor do modelo do pacto de compromisso da Sprint: a liderança escreve os textos com {{variáveis}},
 * escolhe as seções e vê a prévia ao vivo (com a Sprint aberta, se houver, ou com dados de exemplo).
 */
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BOARD_LABELS, unknownPactVariables, type BoardKey, type SprintPactKind, type SprintPactTemplate } from '@isp/domain';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { useDebounced } from '../../lib/hooks';
import { Button, FormField, Input, Notice, Textarea } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from '../contracts/shared';

type PactData = {
  template: SprintPactTemplate; isDefault: boolean; updatedAt: string | null; updatedBy: string | null; defaults: SprintPactTemplate;
  variables: { key: string; label: string; where: 'todos' | 'pessoa' }[]; limits: Record<string, number>; kind: SprintPactKind;
};
type TextField = 'assunto' | 'abertura' | 'compromissoTime' | 'compromissoPessoa' | 'encerramento';
const FIELDS: { key: TextField; label: string; hint: string; rows: number }[] = [
  { key: 'assunto', label: 'Assunto do e-mail', hint: '', rows: 1 },
  { key: 'abertura', label: 'Abertura', hint: 'Primeiro parágrafo do e-mail.', rows: 4 },
  { key: 'compromissoTime', label: 'Compromisso do time', hint: 'Vai num quadro em destaque, "Nosso compromisso". É o coração do pacto.', rows: 5 },
  { key: 'compromissoPessoa', label: 'Compromisso de cada pessoa', hint: 'Uma frase por responsável, antes das entregas dele. Aqui valem as variáveis {{pessoa…}}.', rows: 3 },
  { key: 'encerramento', label: 'Encerramento e assinatura', hint: 'Fecho do e-mail.', rows: 4 },
];
const SECTIONS: { key: keyof SprintPactTemplate['secoes']; label: string }[] = [
  { key: 'entregas', label: 'Entregas de cada pessoa (com prazo)' },
  { key: 'distribuicao', label: 'Distribuição 70/20/10 contra a diretriz' },
  { key: 'atencao', label: 'Pontos de atenção (sobrecarga, desvio, justificativa)' },
  { key: 'capacidade', label: 'Capacidade por pessoa' },
];

export function SprintPactEditor({ board, sprintId, onClose, base }: { board: BoardKey; sprintId?: string; onClose: () => void; base?: string }) {
  const root = base ?? `/quadros/${board}/pacto`;
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['sprint-pact', board], queryFn: () => api<PactData>(root) });
  const [tpl, setTpl] = useState<SprintPactTemplate | null>(null);
  const [focus, setFocus] = useState<TextField>('compromissoTime');
  const refs = useRef<Partial<Record<TextField, HTMLTextAreaElement | HTMLInputElement | null>>>({});
  useEffect(() => { if (q.data && !tpl) setTpl(q.data.template); }, [q.data, tpl]);
  const draft = useDebounced(tpl, 500);
  const preview = useQuery({
    queryKey: ['sprint-pact-preview', board, sprintId ?? null, draft], enabled: !!draft, placeholderData: (p) => p,
    queryFn: () => api<{ subject: string; html: string; sample: boolean }>(`${root}/previa`, { method: 'POST', body: { template: draft, sprintId } }),
  });
  const save = useMutation({
    mutationFn: () => api(root, { method: 'PUT', body: tpl }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sprint-pact', board] }); void qc.invalidateQueries({ queryKey: ['sprint-mail', board] }); toast({ tone: 'success', message: 'Modelo do pacto salvo. Vale para os próximos envios.' }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const unknown = tpl && q.data ? unknownPactVariables(tpl, q.data.kind) : [];

  const insert = (key: string) => {
    if (!tpl) return;
    const el = refs.current[focus];
    const token = `{{${key}}}`;
    const v = tpl[focus];
    const a = el?.selectionStart ?? v.length, b = el?.selectionEnd ?? v.length;
    setTpl({ ...tpl, [focus]: v.slice(0, a) + token + v.slice(b) });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(a + token.length, a + token.length); });
  };

  return (
    <Modal open size="xl" onClose={onClose} title={`Modelo do pacto de compromisso · ${BOARD_LABELS[board]}`}
      footer={<>
        {tpl && q.data && <Button variant="ghost" onClick={() => setTpl(q.data.defaults)}>Restaurar o texto padrão</Button>}
        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
        <Button variant="primary" disabled={!tpl || unknown.length > 0 || !tpl.assunto.trim()} loading={save.isPending} onClick={() => save.mutate()}>Salvar modelo</Button>
      </>}>
      {q.isError ? <Notice tone="warning">{errMsg(q.error)}</Notice> : !tpl || !q.data ? <p className="text-sm text-muted">Carregando…</p> : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-4">
            <p className="text-sm text-muted">
              Escreva o pacto do jeito do time. Os números, as tabelas e as entregas o RevOps preenche sozinho a cada Sprint.
              {q.data.isDefault ? ' Este é o texto padrão, ainda não personalizado.' : ` Última versão salva em ${fmtDateTime(q.data.updatedAt!)}${q.data.updatedBy ? ` por ${q.data.updatedBy}` : ''}.`}
            </p>
            {FIELDS.map((f) => (
              <FormField key={f.key} label={f.label} htmlFor={`pact-${f.key}`} hint={f.hint || undefined}>
                {f.rows === 1
                  ? <Input id={`pact-${f.key}`} ref={(el) => { refs.current[f.key] = el; }} value={tpl[f.key]} maxLength={q.data.limits[f.key]} onFocus={() => setFocus(f.key)} onChange={(e) => setTpl({ ...tpl, [f.key]: e.target.value })} />
                  : <Textarea id={`pact-${f.key}`} ref={(el) => { refs.current[f.key] = el; }} rows={f.rows} value={tpl[f.key]} maxLength={q.data.limits[f.key]} onFocus={() => setFocus(f.key)} onChange={(e) => setTpl({ ...tpl, [f.key]: e.target.value })} />}
              </FormField>
            ))}
            <div>
              <p className="mb-1 text-sm font-semibold text-ink">Variáveis</p>
              <p className="mb-2 text-xs text-muted">Clique para inserir onde está o cursor (campo: {FIELDS.find((f) => f.key === focus)!.label}).</p>
              <div className="flex flex-wrap gap-1.5">
                {q.data.variables.filter((v) => v.where === 'todos' || focus === 'compromissoPessoa').map((v) => (
                  <button key={v.key} type="button" title={v.label} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(v.key)}
                    className="border border-line-strong bg-surface-2 px-2 py-1 font-mono text-xs text-ink hover:border-primary hover:text-primary">{`{{${v.key}}}`}</button>
                ))}
              </div>
            </div>
            {unknown.length > 0 && <Notice tone="warning">Variável que não existe aqui: {unknown.map((u) => `{{${u}}}`).join(', ')}. As de pessoa só valem no compromisso de cada pessoa.</Notice>}
            {!base && <PactSignature board={board} />}
            <fieldset>
              <legend className="mb-1 text-sm font-semibold text-ink">O que mais entra no e-mail</legend>
              <div className="space-y-1.5">
                {SECTIONS.filter((s) => q.data!.kind !== 'marketing' || s.key !== 'capacidade').map((s) => (
                  <label key={s.key} className="flex items-center gap-2 text-sm text-ink">
                    <input type="checkbox" checked={tpl.secoes[s.key]} onChange={(e) => setTpl({ ...tpl, secoes: { ...tpl.secoes, [s.key]: e.target.checked } })} />{s.label}
                  </label>
                ))}
              </div>
              <p className="mt-1 text-xs text-muted">Objetivo, recado, números da semana e o botão para o RevOps sempre entram.</p>
            </fieldset>
          </div>
          <div className="min-w-0">
            <p className="mb-1 text-sm font-semibold text-ink">Prévia{preview.data?.sample ? ' com dados de exemplo' : ' com a Sprint aberta'}</p>
            <p className="mb-2 truncate text-sm text-muted">Assunto: {preview.data?.subject ?? '…'}</p>
            {preview.isError ? <Notice tone="warning">{errMsg(preview.error)}</Notice>
              : <iframe title="Prévia do pacto" sandbox="" srcDoc={preview.data?.html ?? ''} className="h-[640px] w-full border border-line bg-surface-2" />}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Imagem da assinatura no rodapé do pacto (ADR-147): por quadro; sem ela, vai a da assinatura de e-mail de quem envia. */
function PactSignature({ board }: { board: BoardKey }) {
  const qc = useQueryClient();
  const toast = useToast();
  const root = `/quadros/${board}/pacto/assinatura`;
  const q = useQuery({ queryKey: ['sprint-pact-signature', board], queryFn: () => api<{ source: 'quadro' | 'remetente' | null; width: number | null; image: string | null }>(root) });
  const [width, setWidth] = useState(400);
  useEffect(() => { if (q.data?.width) setWidth(q.data.width); }, [q.data?.width]);
  const done = (msg: string) => { void qc.invalidateQueries({ queryKey: ['sprint-pact-signature', board] }); void qc.invalidateQueries({ queryKey: ['sprint-pact-preview', board] }); void qc.invalidateQueries({ queryKey: ['sprint-mail', board] }); toast({ tone: 'success', message: msg }); };
  const up = useMutation({ mutationFn: (b: { data: string; width: number }) => api(root, { method: 'PUT', body: b }), onSuccess: () => done('Assinatura do pacto salva'), onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const del = useMutation({ mutationFn: () => api(root, { method: 'DELETE' }), onSuccess: () => done('Imagem da assinatura retirada'), onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) { toast({ tone: 'error', message: 'Use PNG ou JPG.' }); return; }
    if (file.size > 1024 * 1024) { toast({ tone: 'error', message: 'Imagem maior que 1 MB.' }); return; }
    const r = new FileReader();
    r.onload = () => up.mutate({ data: String(r.result), width });
    r.readAsDataURL(file);
  };
  const d = q.data;
  return (
    <fieldset className="space-y-2 border border-line p-3" aria-label="Assinatura no rodapé">
      <legend className="px-1 text-sm font-semibold text-ink">Assinatura no rodapé</legend>
      <p className="text-xs text-muted">Imagem da assinatura de e-mail (PNG ou JPG, até 1 MB), logo depois do encerramento. {d?.source === 'remetente' ? 'Agora vai a imagem da sua assinatura de e-mail; suba uma aqui para usar a mesma em todos os envios deste quadro.' : !d?.source ? 'Sem imagem: o pacto sai só com o texto do encerramento.' : ''}</p>
      {d?.image && <img src={d.image} alt="Assinatura do pacto" className="max-w-full border border-line bg-white p-2" style={{ width: Math.min(width, 600) }} />}
      <div className="flex flex-wrap items-end gap-3">
        <FormField label="Imagem da assinatura" htmlFor="pact-sig-file"><input id="pact-sig-file" type="file" accept="image/png,image/jpeg" className="block text-sm" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} /></FormField>
        <FormField label="Largura (px)" htmlFor="pact-sig-w"><Input id="pact-sig-w" type="number" min={80} max={600} className="w-24" value={width} onChange={(e) => setWidth(Math.max(80, Math.min(600, Number(e.target.value) || 400)))} /></FormField>
        {d?.source === 'quadro' && d.image && width !== d.width && <Button size="sm" variant="secondary" loading={up.isPending} onClick={() => up.mutate({ data: d.image!, width })}>Aplicar largura</Button>}
        {d?.source === 'quadro' && <Button size="sm" variant="ghost" className="text-danger" loading={del.isPending} onClick={() => del.mutate()}>Tirar imagem</Button>}
      </div>
    </fieldset>
  );
}
