/** Tela de autorização da IA (OAuth): a pessoa, logada, vê quem pede acesso e o que poderá fazer, e autoriza ou recusa. */
import { useQuery, useMutation } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Bot, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { fmtDate } from '../lib/format';
import { Button, ErrorState, LoadingRows } from '../components/ui/primitives';

type Consent = {
  client: { name: string; kind: 'claude' | 'chatgpt' | 'outros'; kindLabel: string; redirectHost: string };
  user: { name: string; email: string; tenant: string };
  grant: null | { scope: 'leitura' | 'escrita'; clients: string[]; expiresAt: string | null };
  allowed: boolean; reason: string | null;
};

export function McpAuthorizePage() {
  const [params] = useSearchParams();
  const id = params.get('pedido') ?? '';
  const q = useQuery({ queryKey: ['mcp-consent', id], enabled: /^[0-9a-f-]{36}$/i.test(id), retry: false, queryFn: () => api<Consent>(`/mcp/consent/${id}`) });
  const decide = useMutation({ mutationFn: (approve: boolean) => api<{ redirectTo: string }>(`/mcp/consent/${id}`, { method: 'POST', body: { approve } }), onSuccess: (r) => { window.location.assign(r.redirectTo); } });
  const c = q.data;
  return (
    <main id="conteudo" className="flex min-h-screen items-center justify-center bg-surface-2 p-4">
      <div className="card w-full max-w-lg p-6">
        <div className="mb-4 flex items-center gap-3"><Bot className="h-8 w-8 text-primary" aria-hidden /><h1 className="text-xl font-bold text-ink">Conectar uma IA à ferramenta</h1></div>
        {!id && <p className="text-sm text-text">Pedido de autorização inválido. Volte à IA e conecte de novo.</p>}
        {q.isLoading && <LoadingRows rows={3} />}
        {q.isError && <ErrorState error={q.error} />}
        {c && (
          <div className="space-y-4">
            <p className="text-sm text-text"><strong className="text-ink">{c.client.name}</strong> ({c.client.kindLabel}) pede acesso à ferramenta como <strong className="text-ink">{c.user.name}</strong> ({c.user.email}) na empresa <strong className="text-ink">{c.user.tenant}</strong>.</p>
            {c.allowed && c.grant ? (
              <div className="border border-line bg-surface-2 p-3 text-sm text-text">
                <p className="flex items-center gap-2 font-semibold text-ink"><ShieldCheck className="h-4 w-4 text-success" aria-hidden />O que ela poderá fazer</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  <li>Ver o que você vê: contas, oportunidades, contratos, empenhos, funil de CS e suas tarefas, com o seu perfil.</li>
                  {c.grant.scope === 'escrita' ? <li>Criar tarefas em seu nome (fica na auditoria).</li> : <li>Nada é gravado: o acesso é só de leitura.</li>}
                  <li>Nunca entra em Configurações.</li>
                  <li>Acesso {c.grant.expiresAt ? `até ${fmtDate(c.grant.expiresAt)}` : 'até você ou o administrador encerrar'}.</li>
                </ul>
                <p className="mt-2 text-xs text-muted">O código volta para {c.client.redirectHost}. Você encerra a conexão quando quiser, e o administrador também.</p>
              </div>
            ) : (
              <p className="flex items-start gap-2 border border-danger/40 bg-danger/5 p-3 text-sm text-danger"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{c.reason ?? 'Sem liberação.'} Peça ao administrador em Configurações → Acesso por IA.</p>
            )}
            {decide.isError && <p className="text-sm text-danger">{decide.error instanceof ApiError ? decide.error.problem.detail : 'Não foi possível concluir.'}</p>}
            <div className="flex justify-end gap-2">
              <Button onClick={() => decide.mutate(false)} loading={decide.isPending && decide.variables === false}>Recusar</Button>
              <Button variant="primary" disabled={!c.allowed} loading={decide.isPending && decide.variables === true} onClick={() => decide.mutate(true)}>Autorizar</Button>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
