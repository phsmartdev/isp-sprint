/** Campos do Resumo da conta editados ali mesmo: telefone, e-mail, cidade e endereços. */
import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { fmtDate } from '../../lib/format';
import { useToast } from '../../components/ui/overlay';
import { Button, FormField, Input } from '../../components/ui/primitives';

const msg = (e: unknown) => (e instanceof ApiError ? e.problem.detail ?? e.problem.title : (e as Error).message);

/** Um campo da conta (telefone, e-mail ou cidade) com edição no próprio Resumo. */
export function InlineAccountField({ contactId, field, label, value, icon, type = 'text', editable }: { contactId: string; field: 'phone' | 'email' | 'city'; label: string; value: string | null; icon: ReactNode; type?: 'text' | 'email' | 'tel'; editable: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [edit, setEdit] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api(`/contacts/${contactId}`, { method: 'PATCH', body: { [field]: edit?.trim() || null } }),
    onSuccess: () => { setEdit(null); void qc.invalidateQueries({ queryKey: ['contact', contactId] }); toast({ tone: 'success', message: `${label} salvo` }); },
    onError: (e) => toast({ tone: 'error', message: msg(e) }),
  });
  const id = `acc-inline-${field}`;
  return (
    <div>
      <dt className="text-sm text-muted"><label htmlFor={id}>{label}</label></dt>
      {edit === null ? (
        <dd className="flex items-center gap-2 break-all text-ink">{icon}<span className={field === 'phone' ? 'num' : undefined}>{value ?? '—'}</span>{editable && <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline" aria-label={`${value ? 'Editar' : 'Informar'} ${label.toLowerCase()}`} onClick={() => setEdit(value ?? '')}><Pencil className="h-3.5 w-3.5" aria-hidden />{value ? 'Editar' : 'Informar'}</button>}</dd>
      ) : (
        <dd className="mt-1 flex flex-wrap items-center gap-2">
          <Input id={id} type={type} className="h-9 w-56" value={edit} onChange={(e) => setEdit(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save.mutate(); if (e.key === 'Escape') setEdit(null); }} autoFocus />
          <Button size="sm" variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Salvar</Button>
          <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>Cancelar</Button>
        </dd>
      )}
    </div>
  );
}

type Address = { id: string; street: string | null; number: string | null; complement?: string | null; district: string | null; city: string | null; state: string | null; postalCode?: string | null; validFrom: string; validTo: string | null };
type Draft = { street: string; number: string; complement: string; district: string; city: string; state: string; postalCode: string };
const toDraft = (a?: Address): Draft => ({ street: a?.street ?? '', number: a?.number ?? '', complement: a?.complement ?? '', district: a?.district ?? '', city: a?.city ?? '', state: a?.state ?? '', postalCode: a?.postalCode ?? '' });

/** Endereços da conta: incluir, corrigir e tirar. */
export function AccountAddresses({ contactId, addresses, editable }: { contactId: string; addresses: Address[]; editable: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<{ id: string | null; d: Draft } | null>(null);
  const done = (m: string) => { setForm(null); void qc.invalidateQueries({ queryKey: ['contact', contactId] }); toast({ tone: 'success', message: m }); };
  const save = useMutation({
    mutationFn: () => {
      const body = Object.fromEntries(Object.entries(form!.d).map(([k, v]) => [k, v.trim() || null]));
      return form!.id ? api(`/contacts/${contactId}/addresses/${form!.id}`, { method: 'PATCH', body }) : api(`/contacts/${contactId}/addresses`, { method: 'POST', body });
    },
    onSuccess: () => done(form?.id ? 'Endereço corrigido' : 'Endereço incluído'),
    onError: (e) => toast({ tone: 'error', message: msg(e) }),
  });
  const remove = useMutation({ mutationFn: (id: string) => api(`/contacts/${contactId}/addresses/${id}`, { method: 'DELETE' }), onSuccess: () => done('Endereço retirado'), onError: (e) => toast({ tone: 'error', message: msg(e) }) });
  const set = (k: keyof Draft, v: string) => setForm((f) => (f ? { ...f, d: { ...f.d, [k]: v } } : f));
  const current = addresses.filter((a) => !a.validTo);
  const old = addresses.filter((a) => a.validTo);
  return (
    <div className="sm:col-span-2 lg:col-span-3">
      <dt className="flex items-center gap-3 text-sm text-muted">Endereços{editable && !form && <button type="button" className="inline-flex items-center gap-1 font-semibold text-primary hover:underline" onClick={() => setForm({ id: null, d: toDraft() })}><Plus className="h-3.5 w-3.5" aria-hidden />Incluir endereço</button>}</dt>
      <dd className="text-ink">
        {!addresses.length && !form && '—'}
        <ul className="space-y-1">
          {[...current, ...old].map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-2">
              <span>{[a.street, a.number, a.complement, a.district, a.city, a.state, a.postalCode].filter(Boolean).join(', ')}</span>
              <span className="text-sm text-muted">· desde {fmtDate(a.validFrom)}{a.validTo ? ` até ${fmtDate(a.validTo)}` : ' (atual)'}</span>
              {editable && !a.validTo && (
                <span className="flex gap-1">
                  <button type="button" className="text-muted hover:text-primary" aria-label="Corrigir endereço" onClick={() => setForm({ id: a.id, d: toDraft(a) })}><Pencil className="h-3.5 w-3.5" /></button>
                  <button type="button" className="text-muted hover:text-danger" aria-label="Tirar endereço" disabled={remove.isPending} onClick={() => remove.mutate(a.id)}><Trash2 className="h-3.5 w-3.5" /></button>
                </span>
              )}
            </li>
          ))}
        </ul>
        {form && (
          <div className="mt-2 border border-line p-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-6">
              <FormField label="Rua" htmlFor="ad-street" className="sm:col-span-3"><Input id="ad-street" value={form.d.street} onChange={(e) => set('street', e.target.value)} /></FormField>
              <FormField label="Número" htmlFor="ad-num"><Input id="ad-num" value={form.d.number} onChange={(e) => set('number', e.target.value)} /></FormField>
              <FormField label="Complemento" htmlFor="ad-comp" className="sm:col-span-2"><Input id="ad-comp" value={form.d.complement} onChange={(e) => set('complement', e.target.value)} /></FormField>
              <FormField label="Bairro" htmlFor="ad-dist" className="sm:col-span-2"><Input id="ad-dist" value={form.d.district} onChange={(e) => set('district', e.target.value)} /></FormField>
              <FormField label="Cidade" htmlFor="ad-city" className="sm:col-span-2"><Input id="ad-city" value={form.d.city} onChange={(e) => set('city', e.target.value)} /></FormField>
              <FormField label="UF" htmlFor="ad-uf"><Input id="ad-uf" maxLength={2} value={form.d.state} onChange={(e) => set('state', e.target.value.toUpperCase())} /></FormField>
              <FormField label="CEP" htmlFor="ad-cep"><Input id="ad-cep" inputMode="numeric" value={form.d.postalCode} onChange={(e) => set('postalCode', e.target.value)} /></FormField>
            </div>
            <div className="mt-2 flex gap-2"><Button size="sm" variant="primary" loading={save.isPending} disabled={!form.d.street.trim() && !form.d.city.trim()} onClick={() => save.mutate()}>{form.id ? 'Salvar endereço' : 'Incluir endereço'}</Button><Button size="sm" variant="ghost" onClick={() => setForm(null)}>Cancelar</Button></div>
          </div>
        )}
      </dd>
    </div>
  );
}
