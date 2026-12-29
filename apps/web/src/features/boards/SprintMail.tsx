/**
 * Comunicar o planejamento da Sprint por e-mail: depois de abrir, a liderança escolhe quem recebe (os envolvidos vêm
 * marcados: diretoria, liderança, responsáveis e participantes), deixa um recado, vê a prévia e envia.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import type { BoardKey } from '@isp/domain';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { useLookups } from '../../lib/hooks';
import { Button, FormField, Notice, Select, Textarea } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from '../contracts/shared';
import { SprintPactEditor } from './SprintPactEditor';

type Recipient = { userId: string; name: string; email: string; roles: string[] };
type Preview = { subject: string; html: string; recipients: Recipient[]; lastSent: { at: string; by: string | null; count: number } | null };

/** path: endpoint do pacto da Sprint (GET prévia, POST envio); pactBase: endpoint do modelo. */
export function SprintMailModal({ board, sprintId, justOpened, onClose, path, pactBase }: { board: BoardKey; sprintId: string; justOpened?: boolean; onClose: () => void; path?: string; pactBase?: string }) {
  const url = path ?? `/quadros/${board}/sprints/${sprintId}/comunicacao`;
  const qc = useQueryClient();
  const toast = useToast();
  const users = useLookups().data?.users ?? [];
  const q = useQuery({ queryKey: ['sprint-mail', board, sprintId], queryFn: () => api<Preview>(url) });
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [extra, setExtra] = useState<Recipient[]>([]);
  const [note, setNote] = useState('');
  const [adding, setAdding] = useState('');
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (q.data) setChosen(new Set(q.data.recipients.map((r) => r.userId))); }, [q.data]);
  const all = useMemo(() => [...(q.data?.recipients ?? []), ...extra], [q.data, extra]);
  const others = users.filter((u) => !all.some((r) => r.userId === u.id));
  const toggle = (id: string) => { const n = new Set(chosen); if (n.has(id)) n.delete(id); else n.add(id); setChosen(n); };
  const send = useMutation({
    mutationFn: () => api<{ sent: number }>(url, { method: 'POST', body: { userIds: [...chosen], note: note.trim() || undefined } }),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['sprint-mail', board, sprintId] }); toast({ tone: 'success', message: `Planejamento enviado para ${r.sent} pessoa(s).` }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });

  return (
    <Modal open size="xl" onClose={onClose} title="Enviar o pacto de compromisso da Sprint"
      footer={<>
        <Button variant="ghost" onClick={() => setEditing(true)}>Editar o modelo do pacto</Button>
        <Button variant="ghost" onClick={onClose}>{justOpened ? 'Agora não' : 'Fechar'}</Button>
        <Button variant="primary" icon={<Send className="h-4 w-4" />} disabled={!chosen.size || !q.data} loading={send.isPending} onClick={() => send.mutate()}>
          {q.data?.lastSent ? 'Reenviar' : 'Enviar'} para {chosen.size} pessoa{chosen.size === 1 ? '' : 's'}
        </Button>
      </>}>
      {q.isError ? <Notice tone="warning">{errMsg(q.error)}</Notice> : !q.data ? <p className="text-sm text-muted">Montando o e-mail…</p> : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-4">
            {justOpened && <Notice tone="info">Sprint aberta. Envie o pacto aos envolvidos: o compromisso do time, o de cada pessoa com as entregas dela, {board === 'marketing' ? 'os prazos, o investimento previsto' : 'a capacidade'} e a distribuição 70/20/10. A diretoria acompanha o que foi combinado.</Notice>}
            {q.data.lastSent && <Notice tone="warning">Já enviado em {fmtDateTime(q.data.lastSent.at)}{q.data.lastSent.by ? ` por ${q.data.lastSent.by}` : ''} para {q.data.lastSent.count} pessoa(s).</Notice>}
            <fieldset>
              <legend className="mb-1 text-sm font-semibold text-ink">Quem recebe</legend>
              <p className="mb-2 text-xs text-muted">Os envolvidos já vêm marcados. Desmarque ou inclua outras pessoas.</p>
              <ul className="max-h-80 divide-y divide-line overflow-y-auto overflow-x-hidden border border-line">
                {all.map((r) => (
                  <li key={r.userId}>
                    <label className="flex w-full min-w-0 cursor-pointer items-start gap-2 px-3 py-2 text-sm hover:bg-surface-2">
                      <input type="checkbox" className="mt-1" checked={chosen.has(r.userId)} onChange={() => toggle(r.userId)} />
                      <span className="min-w-0 flex-1"><span className="block font-semibold text-ink">{r.name}</span><span className="block truncate text-xs text-muted">{r.roles.join(' · ')} · {r.email}</span></span>
                    </label>
                  </li>
                ))}
                {!all.length && <li className="px-3 py-2 text-sm text-muted">Ninguém com e-mail entre os envolvidos.</li>}
              </ul>
            </fieldset>
            <FormField label="Incluir outra pessoa" htmlFor="sm-add" hint="Por exemplo, alguém da diretoria fora do time.">
              <Select id="sm-add" value={adding} onChange={(e) => {
                const u = users.find((x) => x.id === e.target.value);
                if (u) { setExtra([...extra, { userId: u.id, name: u.name, email: (u as { email?: string }).email ?? '', roles: ['Incluído por você'] }]); setChosen(new Set([...chosen, u.id])); }
                setAdding('');
              }}>
                <option value="">Escolha</option>
                {others.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </Select>
            </FormField>
            <FormField label="Recado no topo do e-mail" htmlFor="sm-note" hint="Opcional. Ex.: o que a semana decide e como pedir ajuda.">
              <Textarea id="sm-note" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
            </FormField>
          </div>
          <div className="min-w-0">
            <p className="mb-1 text-sm font-semibold text-ink">Prévia</p>
            <p className="mb-2 truncate text-sm text-muted">Assunto: {q.data.subject}</p>
            {note.trim() && <p className="mb-2 text-xs text-muted">O recado entra logo abaixo do objetivo.</p>}
            <iframe title="Prévia do e-mail" sandbox="" srcDoc={q.data.html} className="h-[560px] w-full border border-line bg-surface-2" />
          </div>
        </div>
      )}
      {editing && <SprintPactEditor board={board} sprintId={sprintId} base={pactBase} onClose={() => setEditing(false)} />}
    </Modal>
  );
}
