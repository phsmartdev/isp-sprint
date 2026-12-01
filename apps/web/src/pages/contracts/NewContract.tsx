/** Novo contrato: a partir da oportunidade fechada (dados do CRM) ou escolhendo o cliente. */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, FileSignature, Search } from 'lucide-react';
import { api, qs } from '../../lib/api';
import { useDebounced } from '../../lib/hooks';
import { useAuth } from '../../auth/AuthProvider';
import { Breadcrumb, Button, EmptyState, ErrorState, Input, LoadingRows, Notice } from '../../components/ui/primitives';
import { ContractForm, formFrom, payloadOf, type FormState } from '../../features/contracts/ContractForm';
import { errMsg, type Version } from '../../features/contracts/shared';
import { natureOf } from '@isp/domain';

type Prefill = {
  opportunity: { id: string; code: number; title: string; stage: string; contactId: string };
  client: { name: string; document: string | null; segment: string; nature?: 'publica' | 'privada'; email: string | null; phone: string | null; address: { street: string | null; number: string | null; district: string | null; city: string | null; state: string | null; postalCode: string | null } | null };
  imported?: string[]; carries?: { people: number; documents: number };
  existingContractId: string | null; won: boolean;
  suggestion: { kind: 'publico' | 'privado'; legalRegime: 'privado' | 'lei_14133' | 'lei_13303'; commercialOwnerId: string; branchId?: string | null; csmId?: string | null; operationalOwnerId?: string | null; adminOwnerId?: string | null; version: Partial<Version> };
};
type Contact = { id: string; name: string; phone: string | null; email: string | null; segment: string; nature?: 'publica' | 'privada' | null };

export function NewContractPage() {
  const nav = useNavigate();
  const { me } = useAuth();
  const [params] = useSearchParams();
  const oppId = params.get('opportunityId');
  const pre = useQuery({ queryKey: ['contract-prefill', oppId], enabled: !!oppId, queryFn: () => api<Prefill>(`/contracts/prefill${qs({ opportunityId: oppId })}`) });
  const [f, setF] = useState<FormState>(() => formFrom({ commercialOwnerId: me?.user.id }, { termMonths: 12, items: [] }));
  const [contact, setContact] = useState<Contact | null>(null);
  const [search, setSearch] = useState('');
  const dq = useDebounced(search, 300);
  const found = useQuery({ queryKey: ['contacts-search', dq], enabled: !oppId && dq.length >= 2, queryFn: () => api<{ items: Contact[] }>(`/contacts${qs({ q: dq })}`) });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (pre.data) { const sg = pre.data.suggestion; setF(formFrom({ kind: sg.kind, legalRegime: sg.legalRegime, commercialOwnerId: sg.commercialOwnerId, branchId: sg.branchId ?? null, csmId: sg.csmId ?? null, operationalOwnerId: sg.operationalOwnerId ?? null, adminOwnerId: sg.adminOwnerId ?? null }, sg.version)); } }, [pre.data]);
  const create = useMutation({
    mutationFn: () => { const p = payloadOf(f); return api<{ id: string }>('/contracts', { method: 'POST', body: { ...p.header, initialBalanceCents: p.initialBalanceCents, opportunityId: oppId, contactId: oppId ? null : contact?.id ?? null, version: p.version } }); },
    onSuccess: (r) => nav(`/contracts/${r.id}`),
    onError: (e) => { setError(errMsg(e)); window.scrollTo({ top: 0, behavior: 'smooth' }); },
  });
  if (oppId && pre.isLoading) return <div className="card"><LoadingRows rows={8} /></div>;
  if (oppId && pre.isError) return <ErrorState error={pre.error} onRetry={() => pre.refetch()} />;
  const p = pre.data;
  return (
    <div className="mx-auto w-full max-w-5xl">
      <Breadcrumb items={[{ label: 'Gestão de Contratos', to: '/contracts' }, { label: 'Novo contrato' }]} />
      <h1 className="mb-1 text-2xl font-extrabold tracking-tight text-ink">Novo contrato</h1>
      <p className="mb-4 text-md text-muted">O cliente vem do cadastro do CRM. Depois de salvar, valide o cadastro para iniciar ERP, provisionamento e implantação.</p>
      {p && (
        <div className="mb-4 space-y-2">
          <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
            <div><p className="text-sm text-muted">Oportunidade de origem</p><p className="font-semibold text-ink"><Link className="link" to={`/opportunities/${p.opportunity.id}`}>OP-{p.opportunity.code}</Link> · {p.client.name}{p.client.document ? ` · ${p.client.document}` : ''}</p><p className="text-sm text-text">{[p.client.email, p.client.phone].filter(Boolean).join(' · ')}</p>{p.client.address && <p className="text-sm text-text">{[[p.client.address.street, p.client.address.number].filter(Boolean).join(', '), p.client.address.district, [p.client.address.city, p.client.address.state].filter(Boolean).join('/'), p.client.address.postalCode].filter(Boolean).join(' · ')}</p>}</div>
          </div>
          {(!!p.imported?.length || !!p.carries?.people || !!p.carries?.documents) && (
            <div className="card border-l-4 border-l-success p-4" aria-label="Trazido da negociação">
              <p className="mb-1.5 flex items-center gap-2 font-semibold text-ink"><CheckCircle2 className="h-4 w-4 text-success" aria-hidden />Já preenchido com os dados da negociação</p>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-text">
                {p.imported?.map((x) => <li key={x}>✓ {x}</li>)}
                <li>✓ Valor, data de assinatura e empresa detentora</li>
                <li>✓ Dados da negociação nas condições especiais</li>
              </ul>
              {(!!p.carries?.people || !!p.carries?.documents) && <p className="mt-2 text-sm text-muted">Ao cadastrar, também vão para o contrato: {[p.carries.people ? `${p.carries.people} contato(s)` : null, p.carries.documents ? `${p.carries.documents} documento(s) anexado(s) (proposta, edital…)` : null].filter(Boolean).join(' e ')}.</p>}
              <p className="mt-1 text-xs text-muted">Confira e complete o que faltar (número do contrato, vigência e cadastro Zenith).</p>
            </div>
          )}
          {p.existingContractId && <Notice tone="warning">Esta oportunidade já tem contrato. <Link className="link" to={`/contracts/${p.existingContractId}`}>Abrir contrato</Link></Notice>}
          {!p.won && <Notice tone="warning">A oportunidade ainda não está como venda fechada. O contrato é cadastrado depois da conclusão com o contrato assinado.</Notice>}
        </div>
      )}
      {!oppId && (
        <section className="card mb-4 p-4">
          <h2 className="mb-2 font-bold text-ink">Cliente</h2>
          {contact ? (
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold text-ink">{contact.name}<span className="font-normal text-muted">{contact.phone ? ` · ${contact.phone}` : ''}{contact.email ? ` · ${contact.email}` : ''}</span></p><Button size="sm" onClick={() => setContact(null)}>Trocar</Button></div>
          ) : (
            <>
              <div className="relative max-w-md"><label htmlFor="nc-q" className="sr-only">Buscar cliente</label><Search className="pointer-events-none absolute left-3 top-3 h-5 w-5 text-muted" aria-hidden /><Input id="nc-q" className="h-12 pl-10" placeholder="Nome, telefone ou e-mail do cliente" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
              {found.data && (found.data.items.length ? (
                <ul className="mt-2 max-w-md divide-y divide-line rounded-md border border-line">{found.data.items.map((c) => <li key={c.id}><button className="w-full px-3 py-2 text-left hover:bg-surface-2" onClick={() => { setContact(c); setF((x) => (natureOf(c) === 'publica' ? { ...x, kind: 'publico', legalRegime: x.legalRegime === 'privado' ? 'lei_14133' : x.legalRegime, agency: x.agency.trim() ? x.agency : c.name } : { ...x, kind: 'privado', legalRegime: 'privado' })); }}><span className="font-semibold text-ink">{c.name}</span><span className="block text-xs text-muted">{[c.phone, c.email].filter(Boolean).join(' · ')}</span></button></li>)}</ul>
              ) : <div className="mt-2 max-w-md"><EmptyState title="Nenhum cliente encontrado" description="Cadastre o cliente em Clientes ou parta da oportunidade fechada." /></div>)}
            </>
          )}
        </section>
      )}
      <ContractForm value={f} contactId={p?.opportunity.contactId ?? contact?.id ?? null} accountName={p?.client.name ?? contact?.name ?? null} accountNature={p ? p.client.nature ?? null : contact ? natureOf(contact) : null} onChange={(x) => setF((cur) => ({ ...cur, ...x }))} />
      <div className="sticky bottom-0 mt-4 flex items-center justify-end gap-2 border-t border-line bg-bg/95 py-3 backdrop-blur">
        {error && <p role="alert" className="mr-auto max-w-xl text-sm font-semibold text-danger">{error}</p>}
        <Button onClick={() => nav(-1)}>Cancelar</Button>
        <Button variant="primary" size="lg" icon={<FileSignature className="h-5 w-5" />} loading={create.isPending} disabled={(!oppId && !contact) || !!p?.existingContractId || (p && !p.won) || !f.number.trim() || !f.object.trim() || !f.commercialOwnerId} onClick={() => { setError(null); create.mutate(); }}>Cadastrar contrato</Button>
      </div>
    </div>
  );
}
