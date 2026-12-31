/** Editar e excluir a conta: nome, contatos, segmento (onde o dinheiro está), cidade e natureza. */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import { SEGMENTS, SEGMENT_LABELS, type Segment } from '@isp/domain';
import { api, ApiError } from '../../lib/api';
import { Drawer, Modal, useToast } from '../../components/ui/overlay';
import { Button, FormField, Input, LoadingRows, Notice, Select, Textarea } from '../../components/ui/primitives';

type Account = { id: string; name: string; phone: string | null; email: string | null; segment: Segment; city: string | null; nature?: 'publica' | 'privada' | null; contactSource: string };
const msg = (e: unknown) => (e instanceof ApiError ? e.problem.detail ?? e.problem.title : 'Não foi possível salvar.');

export function AccountEditButtons({ account }: { account: Account }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [f, setF] = useState(account);
  const erp = account.contactSource !== 'crm';
  const save = useMutation({
    mutationFn: () => api(`/contacts/${account.id}`, { method: 'PATCH', body: { ...(erp ? {} : { name: f.name }), phone: f.phone || null, email: f.email || null, segment: f.segment, city: f.city || null, nature: f.nature ?? null } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['contact', account.id] }); void qc.invalidateQueries({ queryKey: ['customers'] }); setOpen(false); toast({ tone: 'success', message: 'Conta atualizada' }); },
    onError: (e) => toast({ tone: 'error', message: msg(e) }),
  });
  const set = <K extends keyof Account>(k: K, v: Account[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <>
      <Button variant="secondary" icon={<Pencil className="h-4 w-4" />} onClick={() => { setF(account); setOpen(true); }}>Editar conta</Button>
      <Drawer open={open} onClose={() => setOpen(false)} title="Editar conta" footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button variant="ghost" className="text-danger" icon={<Trash2 className="h-4 w-4" />} onClick={() => { setOpen(false); setConfirm(true); }}>Excluir conta</Button>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>Fechar</Button>
            <Button variant="primary" loading={save.isPending} disabled={!f.name.trim()} onClick={() => save.mutate()}>Salvar</Button>
          </div>
        </div>
      }>
        <div className="space-y-4">
          {erp && <Notice>Conta vinda do ERP: o nome e o CNPJ/CPF são mantidos pelo sistema de origem.</Notice>}
          <FormField label="Nome da conta" htmlFor="acc-name" required><Input id="acc-name" value={f.name} disabled={erp} onChange={(e) => set('name', e.target.value)} /></FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Segmento" htmlFor="acc-seg" hint="Para saber onde a receita está concentrada (ex.: órgão público = Governamental)"><Select id="acc-seg" value={f.segment} onChange={(e) => set('segment', e.target.value as Segment)}>{SEGMENTS.map((s) => <option key={s} value={s}>{SEGMENT_LABELS[s]}</option>)}</Select></FormField>
            <FormField label="Natureza" htmlFor="acc-nat"><Select id="acc-nat" value={f.nature ?? ''} onChange={(e) => set('nature', (e.target.value || null) as Account['nature'])}><option value="">Não informada</option><option value="publica">Pública</option><option value="privada">Privada</option></Select></FormField>
            <FormField label="Telefone" htmlFor="acc-phone"><Input id="acc-phone" value={f.phone ?? ''} onChange={(e) => set('phone', e.target.value)} /></FormField>
            <FormField label="E-mail" htmlFor="acc-email"><Input id="acc-email" type="email" value={f.email ?? ''} onChange={(e) => set('email', e.target.value)} /></FormField>
            <FormField label="Cidade" htmlFor="acc-city"><Input id="acc-city" value={f.city ?? ''} onChange={(e) => set('city', e.target.value)} /></FormField>
          </div>
          <p className="text-xs text-muted">O CNPJ/CPF e os campos personalizados são editados no Resumo da conta.</p>
        </div>
      </Drawer>
      {confirm && <DeleteAccount id={account.id} onClose={() => setConfirm(false)} />}
    </>
  );
}

const IMPACT_LABELS: Record<string, string> = { oportunidades: 'oportunidade(s)', atividades: 'atividade(s)', pessoas: 'pessoa(s) da conta', pesquisas: 'convite(s) de pesquisa', leads: 'lead(s)', erp: 'registro(s) do ERP' };

/** Exclusão definitiva: mostra o que sai junto, pede o nome da conta e o motivo. Contratos precisam ser excluídos antes. */
function DeleteAccount({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient(), toast = useToast(), nav = useNavigate();
  const [confirm, setConfirm] = useState(''), [reason, setReason] = useState('');
  const q = useQuery({ queryKey: ['contact-delete-impact', id], queryFn: () => api<{ name: string; canDelete: boolean; counts: Record<string, number>; contracts: { id: string; code: string }[] }>(`/contacts/${id}/exclusao`) });
  const m = useMutation({
    mutationFn: () => api(`/contacts/${id}/excluir`, { method: 'POST', body: { confirm, reason } }),
    onSuccess: () => { qc.removeQueries({ queryKey: ['contact', id] }); void qc.invalidateQueries({ queryKey: ['customers'] }); toast({ tone: 'success', message: `${q.data?.name ?? 'Conta'} excluída` }); nav('/customers'); },
    onError: (e) => toast({ tone: 'error', message: msg(e) }),
  });
  const d = q.data;
  const norm = (v: string) => v.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
  const blocked = !!d && (d.contracts.length > 0 || !d.canDelete);
  const ready = !!d && !blocked && norm(confirm) === norm(d.name) && reason.trim().length >= 10;
  const items = d ? Object.entries(d.counts).filter(([, n]) => n > 0) : [];
  return (
    <Modal open onClose={onClose} title="Excluir conta de forma definitiva" size="md" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="danger" disabled={!ready} loading={m.isPending} onClick={() => m.mutate()}>Excluir definitivamente</Button></>}>
      {q.isLoading || !d ? <LoadingRows rows={3} /> : (
        <div className="space-y-4">
          {!d.canDelete ? <Notice tone="warning">Seu perfil não pode arquivar nem excluir registros.</Notice>
            : d.contracts.length ? (
              <Notice tone="warning">
                <b>{d.name}</b> tem {d.contracts.length} contrato(s). Exclua os contratos antes, pelo detalhe de cada um:{' '}
                {d.contracts.map((k, i) => <span key={k.id}>{i ? ', ' : ''}<a className="font-semibold underline" href={`/contracts/${k.id}`}>{k.code}</a></span>)}.
              </Notice>
            ) : (
              <Notice tone="warning">
                <b>Não dá para desfazer.</b> Apaga {d.name} com o que pertence a ela{items.length ? `: ${items.map(([k, n]) => `${n} ${IMPACT_LABELS[k] ?? k}`).join(', ')}` : ''}, além de Sucesso do Cliente, ABM e pesquisas da conta. Atividades ligadas também a outro registro ficam, sem o vínculo. E-mails enviados continuam no histórico.
                {d.counts.erp ? ' Se a conta vem do ERP, ela pode voltar na próxima sincronização.' : ''}
              </Notice>
            )}
          {!blocked && <>
            <FormField label={`Digite o nome da conta (${d.name}) para confirmar`} htmlFor="del-acc-name" required><Input id="del-acc-name" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></FormField>
            <FormField label="Motivo" htmlFor="del-acc-reason" required hint="Fica na auditoria. Pelo menos 10 caracteres."><Textarea id="del-acc-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></FormField>
          </>}
        </div>
      )}
    </Modal>
  );
}
