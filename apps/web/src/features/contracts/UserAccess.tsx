/**
 * Liberação por usuário na Gestão de Contratos (só administração): quais subitens do menu a pessoa vê e quais
 * informações aparecem no Painel dela, em que ordem. Sem liberação própria, vale a regra por perfil e o padrão da empresa.
 * Usado no Painel (botão "Liberação por usuário") e em Configurações → Módulos e liberação → Contratos.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowDown, ArrowUp } from 'lucide-react';
import {
  CONTRACT_TABS, CONTRACT_TAB_LABELS, DASHBOARD_SECTION_LABELS, allowedContractTabs,
  type ContractTab, type ContractTabAccess, type DashboardConfig, type DashboardSection,
} from '@isp/domain';
import { api } from '../../lib/api';
import { Button, ErrorState, FormField, LoadingRows, Select } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/overlay';
import { errMsg } from './shared';

type OwnDash = { order: DashboardSection[]; hidden: DashboardSection[] };
export type ContractViewAdmin = {
  tabAccess: ContractTabAccess; dashboard: DashboardConfig;
  userTabs: Partial<Record<string, ContractTab[]>>; userDashboards: Partial<Record<string, OwnDash>>;
};

export function UserContractAccess({ initialUserId, onSaved }: { initialUserId?: string; onSaved?: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'contract-view'], queryFn: () => api<ContractViewAdmin>('/admin/contract-view') });
  // a lista da administração traz o perfil (para mostrar o que a regra do perfil libera)
  const uq = useQuery({ queryKey: ['admin', 'users'], queryFn: () => api<{ users: { id: string; name: string; active: boolean; profile: string | null }[] }>('/admin/users') });
  const users = useMemo(() => (uq.data?.users ?? []).filter((u) => u.active), [uq.data]);
  const [userId, setUserId] = useState(initialUserId ?? '');
  const [tabs, setTabs] = useState<ContractTab[] | null>(null);
  const [dash, setDash] = useState<OwnDash | null>(null);
  const user = users.find((u) => u.id === userId);
  // carrega a configuração do usuário escolhido (ou o padrão, quando não tem)
  useEffect(() => {
    if (!q.data || !userId) return;
    setTabs(q.data.userTabs[userId] ?? null);
    setDash(q.data.userDashboards[userId] ?? null);
  }, [q.data, userId]);
  const save = useMutation({
    mutationFn: () => api<ContractViewAdmin>(`/admin/contract-view/users/${userId}`, { method: 'PUT', body: { tabs, dashboard: dash } }),
    onSuccess: (r) => {
      qc.setQueryData(['admin', 'contract-view'], r);
      void qc.invalidateQueries({ queryKey: ['contracts', 'view'] });
      toast({ tone: 'success', message: `Liberação de ${user?.name ?? 'usuário'} salva` });
      onSaved?.();
    },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (uq.isError) return <ErrorState error={uq.error} onRetry={() => uq.refetch()} />;
  if (!q.data || !uq.data) return <LoadingRows rows={4} />;
  const v = q.data;
  const profiles = user?.profile ? [user.profile] : [];
  const byProfile = allowedContractTabs(v.tabAccess, profiles);
  const company: OwnDash = { order: v.dashboard.order, hidden: v.dashboard.hidden };
  const d = dash ?? company;
  const move = (i: number, by: -1 | 1) => { const o = [...d.order]; [o[i], o[i + by]] = [o[i + by]!, o[i]!]; setDash({ ...d, order: o }); };
  const customized = Object.keys(v.userTabs).concat(Object.keys(v.userDashboards)).filter((x, i, a) => a.indexOf(x) === i);
  const changed = !!userId && (JSON.stringify(tabs) !== JSON.stringify(v.userTabs[userId] ?? null) || JSON.stringify(dash) !== JSON.stringify(v.userDashboards[userId] ?? null));
  const radio = 'flex items-start gap-2 text-sm';
  return (
    <div className="space-y-4">
      <FormField label="Usuário" htmlFor="ua-user" className="max-w-md">
        <Select id="ua-user" value={userId} onChange={(e) => setUserId(e.target.value)}>
          <option value="">Escolha o usuário…</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.name}{customized.includes(u.id) ? ' · liberação própria' : ''}</option>)}
        </Select>
      </FormField>
      {customized.length > 0 && !userId && (
        <p className="text-sm text-muted">Com liberação própria: {customized.map((id) => users.find((u) => u.id === id)?.name ?? 'usuário removido').join(', ')}.</p>
      )}
      {userId && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <section className="border border-line p-4" aria-label="Subitens do menu">
            <h3 className="font-bold text-ink">Subitens da Gestão de Contratos</h3>
            <p className="mb-3 text-xs text-muted">Cada subitem é liberado ou retirado do acesso desta pessoa. A API também recusa os dados de um subitem retirado.</p>
            <label className={radio}><input type="radio" name="ua-tabs" className="mt-0.5 accent-primary" checked={tabs === null} onChange={() => setTabs(null)} /><span><b className="text-ink">Seguir o perfil</b><span className="block text-muted">Hoje libera: {byProfile.map((t) => CONTRACT_TAB_LABELS[t]).join(', ') || 'nenhum'}.</span></span></label>
            <label className={clsx(radio, 'mt-2')}><input type="radio" name="ua-tabs" className="mt-0.5 accent-primary" checked={tabs !== null} onChange={() => setTabs(tabs ?? byProfile)} /><span><b className="text-ink">Liberação própria</b><span className="block text-muted">Escolha um a um; vale no lugar da regra do perfil.</span></span></label>
            {tabs !== null && (
              <ul className="mt-3 divide-y divide-line border border-line">{CONTRACT_TABS.map((t) => (
                <li key={t} className="flex items-center gap-3 px-3 py-2">
                  <input id={`ua-t-${t}`} type="checkbox" className="h-4 w-4 accent-primary" checked={tabs.includes(t)} onChange={(e) => setTabs(e.target.checked ? CONTRACT_TABS.filter((x) => x === t || tabs.includes(x)) : tabs.filter((x) => x !== t))} />
                  <label htmlFor={`ua-t-${t}`} className="flex-1 text-sm text-ink">{CONTRACT_TAB_LABELS[t]}</label>
                  <span className={clsx('text-xs font-semibold', tabs.includes(t) ? 'text-success' : 'text-muted')}>{tabs.includes(t) ? 'Liberado' : 'Retirado'}</span>
                </li>
              ))}</ul>
            )}
          </section>
          <section className="border border-line p-4" aria-label="Informações do painel">
            <h3 className="font-bold text-ink">Informações do Painel</h3>
            <p className="mb-3 text-xs text-muted">O que aparece no Painel desta pessoa e em que ordem, incluindo Relatórios e Comunicações.</p>
            <label className={radio}><input type="radio" name="ua-dash" className="mt-0.5 accent-primary" checked={dash === null} onChange={() => setDash(null)} /><span><b className="text-ink">Seguir o padrão da empresa</b><span className="block text-muted">Configurações → Módulos e liberação → Contratos → Painel.</span></span></label>
            <label className={clsx(radio, 'mt-2')}><input type="radio" name="ua-dash" className="mt-0.5 accent-primary" checked={dash !== null} onChange={() => setDash(dash ?? company)} /><span><b className="text-ink">Painel próprio</b><span className="block text-muted">Marque o que fica disponível e use as setas para a ordem.</span></span></label>
            {dash !== null && (
              <ol className="mt-3 divide-y divide-line border border-line">{d.order.map((k, i) => (
                <li key={k} className="flex items-center gap-2 px-3 py-1.5">
                  <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" aria-label={`Mostrar ${DASHBOARD_SECTION_LABELS[k]}`} checked={!d.hidden.includes(k)} onChange={(e) => setDash({ ...d, hidden: e.target.checked ? d.hidden.filter((x) => x !== k) : [...d.hidden, k] })} />
                  <span className={clsx('min-w-0 flex-1 text-sm', d.hidden.includes(k) ? 'text-muted line-through' : 'text-ink')}>{DASHBOARD_SECTION_LABELS[k]}</span>
                  <Button size="sm" variant="ghost" aria-label={`Subir ${DASHBOARD_SECTION_LABELS[k]}`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                  <Button size="sm" variant="ghost" aria-label={`Descer ${DASHBOARD_SECTION_LABELS[k]}`} disabled={i === d.order.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                </li>
              ))}</ol>
            )}
          </section>
        </div>
      )}
      {userId && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {changed && <span className="mr-auto text-sm font-semibold text-[#C2610C]">Alterações não salvas</span>}
          <Button variant="primary" disabled={!changed} loading={save.isPending} onClick={() => save.mutate()}>Salvar liberação</Button>
        </div>
      )}
    </div>
  );
}
