/**
 * Configurações → Acesso por IA (MCP): o administrador libera, por usuário, o ChatGPT, o Claude e outros clientes MCP
 * (leitura ou escrita, com validade), vê as conexões ativas e encerra qualquer uma. A IA age com o perfil do usuário.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Bot, Check, Copy, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { Button, Chip, EmptyState, ErrorState, FormField, Input, LoadingRows } from '../../components/ui/primitives';
import { ConfirmDialog, Modal, useToast } from '../../components/ui/overlay';

type Kind = 'claude' | 'chatgpt' | 'outros';
type Conn = { id: string; clientKind: Kind; clientName: string | null; createdAt: string; lastUsedAt: string | null; lastUsedIp: string | null };
type U = { id: string; name: string; email: string; jobTitle: string | null; grant: null | { id: string; scope: 'leitura' | 'escrita'; clients: Kind[]; expiresAt: string | null; note: string | null; createdAt: string; expired: boolean }; connections: Conn[] };
type Data = { users: U[]; clientKinds: { key: Kind; label: string }[] };

const KIND: Record<Kind, string> = { claude: 'Claude', chatgpt: 'ChatGPT', outros: 'Outros (Claude Code, desktop…)' };
const msg = (e: unknown) => (e instanceof ApiError ? e.problem.detail ?? e.problem.title : (e as Error).message);

export function AdminAiAccess() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'mcp'], queryFn: () => api<Data>('/admin/mcp') });
  const [edit, setEdit] = useState<U | null>(null);
  const [revoke, setRevoke] = useState<U | null>(null);
  const [filter, setFilter] = useState('');
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/api/mcp`;
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin', 'mcp'] });
  const revokeGrant = useMutation({ mutationFn: (u: U) => api(`/admin/mcp/users/${u.id}`, { method: 'DELETE' }), onSuccess: () => { setRevoke(null); refresh(); toast({ tone: 'success', message: 'Acesso por IA retirado e conexões encerradas' }); }, onError: (e) => toast({ tone: 'error', message: msg(e) }) });
  const endConn = useMutation({ mutationFn: (id: string) => api(`/admin/mcp/connections/${id}`, { method: 'DELETE' }), onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Conexão encerrada' }); }, onError: (e) => toast({ tone: 'error', message: msg(e) }) });
  if (q.isLoading) return <div className="card"><LoadingRows rows={5} /></div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const users = (q.data?.users ?? []).filter((u) => !filter || `${u.name} ${u.email}`.toLowerCase().includes(filter.toLowerCase()));
  const granted = users.filter((u) => u.grant);
  return (
    <div className="space-y-4">
      <section className="card space-y-3 p-5">
        <div className="flex items-start gap-3">
          <Bot className="mt-0.5 h-6 w-6 shrink-0 text-primary" aria-hidden />
          <div>
            <h2 className="text-lg font-bold text-ink">Acesso por IA (MCP)</h2>
            <p className="mt-1 text-sm text-text">Libere o <strong>ChatGPT</strong>, o <strong>Claude</strong> ou outro cliente MCP para consultar a ferramenta em nome de um usuário. A IA usa o <strong>perfil da pessoa</strong> (o que ela vê, a IA vê), nunca entra em Configurações e, com liberação de leitura, não grava nada. Cada conexão é autorizada pela própria pessoa, logada, e você encerra qualquer uma aqui.</p>
          </div>
        </div>
        <div className="border border-line bg-surface-2 p-3">
          <p className="text-sm font-semibold text-ink">Endereço do servidor MCP (para colar no ChatGPT ou no Claude)</p>
          <div className="mt-1 flex flex-wrap items-center gap-2"><code className="num break-all border border-line bg-surface px-2 py-1 text-sm">{url}</code><Button size="sm" icon={copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} onClick={() => { void navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'Copiado' : 'Copiar'}</Button></div>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-text">
            <li><strong>Claude:</strong> Configurações → Conectores → Adicionar conector personalizado → cole o endereço → Conectar.</li>
            <li><strong>ChatGPT:</strong> Configurações → Apps e conectores → Modo desenvolvedor → Criar → cole o endereço, autenticação OAuth.</li>
            <li>A pessoa entra na ferramenta (se ainda não estiver), vê o pedido e autoriza. Sem liberação aqui, a autorização é recusada.</li>
          </ul>
        </div>
      </section>

      <section className="card p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <p className="text-sm text-text"><strong>{granted.length}</strong> usuário(s) com acesso liberado</p>
          <Input aria-label="Filtrar usuários" className="h-9 w-64" placeholder="Filtrar por nome ou e-mail" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        {!users.length ? <EmptyState icon={<ShieldCheck className="h-8 w-8" />} title="Nenhum usuário" /> : (
          <ul className="divide-y divide-line">
            {users.map((u) => (
              <li key={u.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">{u.name} <span className="text-sm font-normal text-muted">· {u.email}</span></p>
                    {u.grant ? (
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-text">
                        <Chip tone={u.grant.expired ? 'red' : u.grant.scope === 'escrita' ? 'yellow' : 'green'}>{u.grant.expired ? 'Vencida' : u.grant.scope === 'escrita' ? 'Leitura e escrita' : 'Só leitura'}</Chip>
                        {u.grant.clients.map((k) => <Chip key={k}>{KIND[k]}</Chip>)}
                        <span>{u.grant.expiresAt ? `até ${fmtDate(u.grant.expiresAt)}` : 'sem prazo'}</span>
                        {u.grant.note && <span className="text-muted">· {u.grant.note}</span>}
                      </p>
                    ) : <p className="mt-0.5 text-xs text-muted">Sem acesso por IA</p>}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant={u.grant ? 'secondary' : 'primary'} onClick={() => setEdit(u)}>{u.grant ? 'Ajustar' : 'Liberar'}</Button>
                    {u.grant && <Button size="sm" variant="ghost" onClick={() => setRevoke(u)}>Retirar</Button>}
                  </div>
                </div>
                {!!u.connections.length && (
                  <ul className="mt-2 space-y-1 border-l-2 border-primary/40 pl-3">
                    {u.connections.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 text-xs text-text">
                        <span><strong>{c.clientName ?? KIND[c.clientKind]}</strong> · conectada em {fmtDateTime(c.createdAt)}{c.lastUsedAt ? ` · último uso ${fmtDateTime(c.lastUsedAt)}` : ' · ainda não usada'}{c.lastUsedIp ? ` (${c.lastUsedIp})` : ''}</span>
                        <Button size="sm" variant="ghost" loading={endConn.isPending && endConn.variables === c.id} onClick={() => endConn.mutate(c.id)}>Encerrar conexão</Button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {edit && <GrantModal user={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh(); }} />}
      <ConfirmDialog open={!!revoke} title={`Retirar o acesso por IA de ${revoke?.name ?? ''}?`} tone="danger" confirmLabel="Retirar e encerrar conexões" loading={revokeGrant.isPending} onConfirm={() => revoke && revokeGrant.mutate(revoke)} onCancel={() => setRevoke(null)}>
        Todas as IAs conectadas por essa pessoa perdem o acesso na hora. Para voltar, libere de novo e ela autoriza outra vez.
      </ConfirmDialog>
    </div>
  );
}

function GrantModal({ user, onClose, onSaved }: { user: U; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [scope, setScope] = useState<'leitura' | 'escrita'>(user.grant?.scope ?? 'leitura');
  const [clients, setClients] = useState<Kind[]>(user.grant?.clients ?? ['claude', 'chatgpt']);
  const [expiresAt, setExpiresAt] = useState(user.grant?.expiresAt?.slice(0, 10) ?? '');
  const [note, setNote] = useState(user.grant?.note ?? '');
  const save = useMutation({
    mutationFn: () => api(`/admin/mcp/users/${user.id}`, { method: 'PUT', body: { scope, clients, expiresAt: expiresAt || null, note: note.trim() || null } }),
    onSuccess: () => { toast({ tone: 'success', message: `Acesso por IA ${user.grant ? 'ajustado' : 'liberado'} para ${user.name}` }); onSaved(); },
    onError: (e) => toast({ tone: 'error', message: msg(e) }),
  });
  const toggle = (k: Kind) => setClients((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]));
  return (
    <Modal open onClose={onClose} title={`${user.grant ? 'Ajustar' : 'Liberar'} acesso por IA · ${user.name}`}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!clients.length} loading={save.isPending} onClick={() => save.mutate()}>{user.grant ? 'Salvar' : 'Liberar'}</Button></>}>
      <div className="space-y-4">
        <fieldset>
          <legend className="mb-1 text-sm font-semibold text-ink">O que a IA pode fazer</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {([['leitura', 'Só leitura', 'Consulta contas, oportunidades, contratos, empenhos, funil e tarefas.'], ['escrita', 'Leitura e escrita', 'Também cria tarefas. Tudo registrado na auditoria em nome da pessoa.']] as const).map(([k, l, h]) => (
              <label key={k} className={clsx('flex cursor-pointer items-start gap-2 border px-3 py-2 text-sm', scope === k ? 'border-primary bg-primary-soft' : 'border-line')}>
                <input type="radio" name="mcp-scope" className="mt-0.5 accent-primary" checked={scope === k} onChange={() => setScope(k)} />
                <span><span className="block font-semibold text-ink">{l}</span><span className="block text-xs text-muted">{h}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1 text-sm font-semibold text-ink">Quais IAs</legend>
          <div className="flex flex-wrap gap-2">
            {(['claude', 'chatgpt', 'outros'] as Kind[]).map((k) => (
              <label key={k} className={clsx('flex cursor-pointer items-center gap-2 border px-3 py-2 text-sm', clients.includes(k) ? 'border-primary bg-primary-soft' : 'border-line')}>
                <input type="checkbox" className="accent-primary" checked={clients.includes(k)} onChange={() => toggle(k)} />{KIND[k]}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted">Tirar uma IA daqui encerra as conexões dela deste usuário.</p>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Válido até" htmlFor="mcp-exp" hint="Em branco: sem prazo."><Input id="mcp-exp" type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} /></FormField>
          <FormField label="Observação" htmlFor="mcp-note"><Input id="mcp-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: piloto de IA no CS" /></FormField>
        </div>
      </div>
    </Modal>
  );
}
