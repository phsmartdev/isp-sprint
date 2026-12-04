/**
 * Importações preparadas pela IA (ADR-094): a IA do usuário (Claude/ChatGPT via MCP) lê o documento do lado dela e manda os
 * itens; aqui aparecem para conferir e confirmar — nada entra no contrato antes disso.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { Button } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/overlay';
import { errMsg } from './shared';

export type Draft = { id: string; target: 'itens_contrato' | 'notas_empenho'; documentName: string | null; source: string; rows: Record<string, unknown>[]; notes: string | null; createdAt: string; createdBy: string | null };

export function useImportDrafts(contractId: string, enabled: boolean) {
  return useQuery({ queryKey: ['import-drafts', contractId], queryFn: () => api<{ drafts: Draft[] }>(`/contracts/${contractId}/import-drafts`), enabled, staleTime: 15_000 });
}

export function useResolveDraft(contractId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (x: { id: string; status: 'confirmado' | 'descartado'; result?: Record<string, unknown> }) => api(`/contracts/${contractId}/import-drafts/${x.id}/resolve`, { method: 'POST', body: { status: x.status, result: x.result } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['import-drafts', contractId] }),
  });
}

/** A importação pedida pelo link da IA (?importacao=<id>) abre sozinha uma vez. */
export const draftFromUrl = () => new URLSearchParams(window.location.search).get('importacao');

export function DraftBanner({ contractId, drafts, onOpen }: { contractId: string; drafts: Draft[]; onOpen: (d: Draft) => void }) {
  const toast = useToast();
  const resolve = useResolveDraft(contractId);
  if (!drafts.length) return null;
  return (
    <div className="mb-3 space-y-2">
      {drafts.map((d) => (
        <div key={d.id} className="flex flex-wrap items-center gap-2 border border-[#0E7490]/40 bg-[#0E7490]/5 px-3 py-2 text-sm">
          <Bot className="h-4 w-4 text-[#0E7490]" aria-hidden />
          <span className="mr-auto min-w-0">
            <b className="text-ink">{d.source === 'ia_mcp' ? 'A IA preparou' : 'Importação preparada:'} {d.rows.length} {d.target === 'itens_contrato' ? 'produto(s)' : 'linha(s) de NE'}</b>
            {d.documentName ? <> de “{d.documentName}”</> : null} · {fmtDateTime(d.createdAt)}{d.createdBy ? ` · ${d.createdBy}` : ''}
            {d.notes && <span className="block text-xs text-[#C2610C]">Observação da IA: {d.notes}</span>}
          </span>
          <Button size="sm" variant="primary" onClick={() => onOpen(d)}>Conferir e importar</Button>
          <Button size="sm" variant="ghost" loading={resolve.isPending} onClick={() => resolve.mutate({ id: d.id, status: 'descartado' }, { onSuccess: () => toast({ tone: 'success', message: 'Importação descartada' }), onError: (e) => toast({ tone: 'error', message: errMsg(e) }) })}>Descartar</Button>
        </div>
      ))}
    </div>
  );
}
