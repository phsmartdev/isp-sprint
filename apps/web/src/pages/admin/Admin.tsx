import { RoomConfigFields } from './RoomConfig';
import { BUSINESS_MODULES, HOME_MODELS, HOME_LABELS, type HomeModel } from '@isp/domain';
import { useSearchParams } from 'react-router-dom';
import { OrgChart } from './OrgChart';
import { useSectors } from '../../lib/hooks';
import { SECTOR_ROLES, SECTOR_ROLE_HINTS, SECTOR_ROLE_LABELS, defaultSectorRole, type SectorRole } from '@isp/domain';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { compressImage } from '../../lib/files';
import { Link } from 'react-router-dom';
import { settingsSearch, visibleGroups } from '../../features/settings/nav';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  ArrowRight, Bell, Box, CalendarClock, ChevronRight, CircleHelp, Clock, Database, FileText, Filter, Image as ImageIcon, KeyRound, MessageSquare, Monitor,
  Palette, Plus, RefreshCw, Settings, Trash2, Upload, UserPlus, Users, Workflow,
  Pencil,
} from 'lucide-react';
import {
  BUSINESS_MODULE_LABELS, LEVEL_LABELS, MODULE_LABELS, MODULE_OWNER, ADMIN_PROFILES, EMPTY_ROOM, ROOM_PROFILE, type RoomConfig, PROFILE_KEYS, PROFILE_LABELS, SEGMENTS, SEGMENT_LABELS, toCents, type AccessLevel, type Module, type ProfileKey, type Sector, type Segment,
  PLAYBOOK_INTERNAL_ROLES, PLAYBOOK_ROLE_LABELS, type PlaybookRole,
} from '@isp/domain';
import type { BrandSlot } from '@isp/shared';
import { api, ApiError, qs } from '../../lib/api';
import { fmtBRL, fmtDateTime } from '../../lib/format';
import { useLookups } from '../../lib/hooks';
import { useAuth } from '../../auth/AuthProvider';
import { Avatar, Button, Chip, EmptyState, ErrorState, FormField, Input, LoadingRows, Notice, Pagination, Select } from '../../components/ui/primitives';
import { Drawer, Modal, useToast } from '../../components/ui/overlay';
import { PageHeader } from '../../components/layout/PageHeader';
import { BrandImage, Hexagons, useBrand } from '../../components/brand';
import { FitText } from '../../components/ui/FitText';
import { IpAccessCard } from '../../features/admin/IpAccess';

// =================================================================== layout
// =================================================================== visão geral
type Overview = {
  counts: { users: number; plans: number; stages: number; sources: number; integrations: number };
  system: { version: string; online: boolean; lastUpdate: string | null; database: string; uptimeSeconds: number; ixcMode: string };
  recent: { id: string; createdAt: string; actorId: string | null; actorName: string | null; label: string; details: string }[];
};

function uptime(s: number) {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d} dias, ${h} horas` : h ? `${h} horas, ${m} min` : `${m} min`;
}

/** Todas as configurações, agrupadas por assunto, com busca por nome ou palavra-chave. */
function SettingsDirectory() {
  const { can, feature } = useAuth();
  const [q, setQ] = useState('');
  const groups = settingsSearch(visibleGroups(can('configuracoes', 'total'), feature), q);
  return (
    <section className="card p-5" aria-labelledby="h-all-settings">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div><h2 id="h-all-settings" className="text-lg font-bold text-ink">Todas as configurações</h2><p className="text-sm text-muted">Agrupadas por assunto. Procure pelo nome ou pelo que quer ajustar (ex.: CNPJ, desconto, senha).</p></div>
        <Input aria-label="Procurar configuração" type="search" className="w-full max-w-xs" placeholder="Procurar…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!groups.length ? <EmptyState title="Nada encontrado" description="Tente outra palavra." /> : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {groups.map((g) => (
            <div key={g.key} className="border border-line p-4">
              <p className="font-bold text-ink">{g.label}</p>
              <p className="mb-2 text-xs text-muted">{g.desc}</p>
              <ul className="space-y-1">{g.items.filter((i) => i.to !== '/settings').map((i) => (
                <li key={i.to}><Link to={i.to} className="group flex items-start gap-2 px-1 py-1 hover:bg-surface-2"><span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-primary group-hover:underline">{i.label}</span><span className="block text-xs text-muted">{i.desc}</span></span><ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden /></Link></li>
              ))}</ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function AdminOverview() {
  const q = useQuery({ queryKey: ['admin', 'overview'], queryFn: () => api<Overview>('/admin/overview') });
  const [help, setHelp] = useState<string | null>(null);
  if (q.isLoading) return <div className="card"><LoadingRows rows={8} /></div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  const stat = (to: string, icon: ReactNode, tone: string, n: number, label: string) => (
    <Link to={to} className="card flex items-center gap-3 p-4 hover:border-line-strong">
      <span className={clsx('flex h-12 w-12 shrink-0 items-center justify-center rounded-circle', tone)}>{icon}</span>
      <span className="min-w-0 flex-1"><FitText as="span" className="num text-xl font-extrabold text-ink">{n}</FitText><span className="block text-sm leading-tight text-muted">{label}</span></span>
      <ChevronRight className="h-5 w-5 text-ink" aria-hidden />
    </Link>
  );
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_270px]">
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {stat('/settings/users', <Users className="h-7 w-7" />, 'bg-primary-soft text-primary', d.counts.users, 'Usuários ativos')}
          {stat('/settings/plans', <Box className="h-7 w-7" />, 'bg-success-soft text-success', d.counts.plans, 'Planos cadastrados')}
          {stat('/settings/journeys', <Filter className="h-7 w-7" />, 'bg-purple-soft text-purple', d.counts.stages, 'Etapas nas jornadas')}
          {stat('/settings/integrations', <Workflow className="h-7 w-7" />, 'bg-success-soft text-success', d.counts.integrations, 'Integrações ativas')}
        </div>
        <SettingsDirectory />
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between px-5 pb-2 pt-4">
            <h2 className="text-lg font-bold text-ink">Atividades recentes na administração</h2>
            <Link to="/settings/logs" className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">Ver todos <ArrowRight className="h-4 w-4" /></Link>
          </div>
          {d.recent.length === 0 ? <EmptyState title="Nenhuma ação administrativa registrada ainda" /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="bg-surface-2 text-xs text-muted"><tr>{['Data e hora', 'Usuário', 'Ação realizada', 'Detalhes'].map((h) => <th key={h} className="px-5 py-2 font-medium">{h}</th>)}</tr></thead>
                <tbody>
                  {d.recent.map((r) => (
                    <tr key={r.id} className="border-t border-line">
                      <td className="num px-5 py-2.5 text-text">{fmtDateTime(r.createdAt)}</td>
                      <td className="px-5 py-2.5"><span className="flex items-center gap-2 text-text"><Avatar name={r.actorName} userId={r.actorId} size={26} />{r.actorName ?? 'Sistema'}</span></td>
                      <td className="px-5 py-2.5 text-ink">{r.label}</td>
                      <td className="px-5 py-2.5 text-muted">{r.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
      <aside className="space-y-4">
        <section className="card p-5">
          <div className="mb-3 flex items-center justify-between"><h2 className="text-md font-bold text-ink">Informações do sistema</h2><Chip tone="green"><span className="h-2 w-2 rounded-circle bg-success" />Online</Chip></div>
          <dl className="space-y-3 text-sm">
            {[
              [<Monitor key="i" className="h-4 w-4 text-primary" />, 'Versão', d.system.version],
              [<CalendarClock key="i" className="h-4 w-4 text-primary" />, 'Última atualização', d.system.lastUpdate ? fmtDateTime(d.system.lastUpdate) : '—'],
              [<Database key="i" className="h-4 w-4 text-primary" />, 'Banco de dados', d.system.database],
              [<Clock key="i" className="h-4 w-4 text-primary" />, 'Tempo de atividade', uptime(d.system.uptimeSeconds)],
            ].map(([icon, k, v]) => (
              <div key={k as string} className="flex items-center gap-2"><dt className="flex flex-1 items-center gap-2 text-muted">{icon}{k}</dt><dd className="text-right text-text">{v}</dd></div>
            ))}
          </dl>
        </section>
        <section className="card p-5">
          <h2 className="mb-2 text-md font-bold text-ink">Configurações rápidas</h2>
          <ul className="space-y-1.5 text-sm">
            {[
              ['/settings/users?novo=1', <UserPlus key="i" className="h-4 w-4 text-primary" />, 'Adicionar novo usuário'],
              ['/settings/plans?novo=1', <Box key="i" className="h-4 w-4 text-success" />, 'Cadastrar plano'],
              ['/settings/journeys', <Filter key="i" className="h-4 w-4 text-purple" />, 'Configurar jornadas'],
              ['/settings/modelos?aba=emails', <Bell key="i" className="h-4 w-4 text-[#E5A100]" />, 'Configurar e-mail (SMTP)'],
              ['/settings/integrations', <MessageSquare key="i" className="h-4 w-4 text-success" />, 'Integrar WhatsApp'],
              ['/settings/branding', <Palette key="i" className="h-4 w-4 text-purple" />, 'Identidade visual'],
            ].map(([to, icon, label]) => (
              <li key={label as string}><Link to={to as string} className="flex items-center gap-2 rounded-sm border border-line px-3 py-2 hover:border-line-strong">{icon}<span className="flex-1 text-text">{label}</span><ChevronRight className="h-4 w-4 text-muted" /></Link></li>
            ))}
          </ul>
        </section>
        <section className="card p-5">
          <h2 className="mb-2 text-md font-bold text-ink">Suporte e manutenção</h2>
          <ul className="space-y-1.5 text-sm">
            <li><button onClick={() => setHelp('ajuda')} className="flex w-full items-center gap-2 rounded-sm border border-line px-3 py-2 text-left hover:border-line-strong"><CircleHelp className="h-4 w-4 text-primary" /><span className="flex-1">Central de ajuda</span><ChevronRight className="h-4 w-4 text-muted" /></button></li>
            <li><a href="/api/v1/openapi.json" target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-sm border border-line px-3 py-2 hover:border-line-strong"><FileText className="h-4 w-4 text-primary" /><span className="flex-1">Documentação da API</span><ChevronRight className="h-4 w-4 text-muted" /></a></li>
            <li><button onClick={() => setHelp('suporte')} className="flex w-full items-center gap-2 rounded-sm border border-line px-3 py-2 text-left hover:border-line-strong"><MessageSquare className="h-4 w-4 text-primary" /><span className="flex-1">Falar com o suporte</span><ChevronRight className="h-4 w-4 text-muted" /></button></li>
          </ul>
        </section>
      </aside>
      <Modal open={!!help} onClose={() => setHelp(null)} title={help === 'suporte' ? 'Falar com o suporte' : 'Central de ajuda'} size="sm">
        {help === 'suporte' ? <Notice>O canal de suporte ainda não foi configurado para esta empresa. Ele entra junto com as Notificações.</Notice> : (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            <li>Níveis de acesso: Configurações → Segurança.</li>
            <li>Metas do mês: Configurações → Usuários (editar usuário).</li>
            <li>Identidade visual: fixa, conforme o Brand Book BKT.</li>
            <li>Atalhos: <kbd>/</kbd> busca, <kbd>N</kbd> nova oportunidade.</li>
          </ul>
        )}
      </Modal>
    </div>
  );
}

// =================================================================== usuários
type AdminUser = {
  id: string; name: string; email: string; jobTitle: string | null; phone: string | null; active: boolean; ipBypass?: boolean; lastLoginAt: string | null; profile: ProfileKey | null;
  room?: RoomConfig | null;
  goalSales: number; goalProposals: number; goalLeads: number; hasAvatar: boolean; glpiUserId?: number | null; glpiUserName?: string | null; glpiGroupIds?: number[]; glpiGroupNames?: string[]; teamIds: string[]; leadTeamIds: string[]; sectors: string[]; sectorViewer?: boolean; sectorRole?: SectorRole; isCsm?: boolean; primaryHome?: HomeModel | null; playbookRoles?: PlaybookRole[];
};

async function fileToBase64(file: File) {
  const buf = await file.arrayBuffer();
  let bin = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const IMG_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

type Team = { id: string; name: string; active?: boolean; homeModel?: HomeModel | null };
type TeamWork = { goals: number; objectives: number; interventions: number; rituals: number; projects: number };
const workText = (w: TeamWork) => [[w.goals, 'meta(s)'], [w.interventions, 'intervenção(ões)'], [w.objectives, 'objetivo(s)'], [w.rituals, 'ritual(is)'], [w.projects, 'projeto(s)']].filter(([n]) => (n as number) > 0).map(([n, l]) => `${n} ${l}`).join(', ');
const workTotal = (w: TeamWork) => w.goals + w.objectives + w.interventions + w.rituals + w.projects;

/** Times já excluídos que ainda têm metas, intervenções etc. em aberto: leva tudo para um time ativo. */
function DeletedTeamsWithWork({ teams }: { teams: Team[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'teams', 'deleted-with-work'], queryFn: () => api<{ items: { id: string; name: string; deletedAt: string; work: TeamWork }[] }>('/admin/teams/deleted-with-work') });
  const [dest, setDest] = useState<Record<string, string>>({});
  const tr = useMutation({
    mutationFn: (v: { from: string; to: string }) => api<{ moved: TeamWork }>(`/admin/teams/${v.from}/transfer`, { method: 'POST', body: { toTeamId: v.to } }),
    onSuccess: (r) => { qc.invalidateQueries(); toast({ tone: 'success', message: `Transferido: ${workText(r.moved) || 'nada em aberto'}` }); },
    onError: (e) => toast({ tone: 'error', message: (e as Error).message }),
  });
  const live = teams.filter((t) => t.active !== false);
  if (!q.data?.items.length) return null;
  return (
    <section aria-label="Times excluídos com pendências" className="mb-3 border-l-4 border-warning bg-warning-soft/40 px-4 py-3">
      <p className="mb-2 text-sm font-bold text-ink">Times excluídos com coisas em aberto</p>
      <ul className="space-y-2 text-sm">
        {q.data.items.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1"><b>{t.name}</b> <span className="text-muted">· excluído em {fmtDateTime(t.deletedAt)} · {workText(t.work)}</span></span>
            <Select aria-label={`Levar o que está em aberto de ${t.name} para`} className="max-w-[200px]" value={dest[t.id] ?? ''} onChange={(e) => setDest({ ...dest, [t.id]: e.target.value })}>
              <option value="">Levar para…</option>
              {live.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
            <Button size="sm" variant="primary" disabled={!dest[t.id]} loading={tr.isPending && tr.variables?.from === t.id} onClick={() => tr.mutate({ from: t.id, to: dest[t.id]! })}>Transferir</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Time na lista: renomear, ativar ou inativar (inativo sai das escolhas; os membros continuam vinculados). */
function TeamRow({ t, members, others }: { t: Team; members: number; others: Team[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [transferTo, setTransferTo] = useState('');
  const work = useQuery({ queryKey: ['admin', 'teams', t.id, 'open-work'], queryFn: () => api<TeamWork>(`/admin/teams/${t.id}/open-work`), enabled: deleting });
  const del = useMutation({
    mutationFn: () => api<{ moved: TeamWork | null }>(`/admin/teams/${t.id}${qs({ transferTo: transferTo || undefined })}`, { method: 'DELETE' }),
    onSuccess: (r) => { setDeleting(false); qc.invalidateQueries(); toast({ tone: 'success', message: r.moved && workTotal(r.moved) ? `Time excluído; transferido: ${workText(r.moved)}` : 'Time excluído' }); },
    onError: (e) => toast({ tone: 'error', message: (e as Error).message }),
  });
  const m = useMutation({
    mutationFn: (body: { name?: string; active?: boolean; homeModel?: HomeModel | null }) => api(`/admin/teams/${t.id}`, { method: 'PATCH', body }),
    onSuccess: (_r, b) => { setName(null); qc.invalidateQueries({ queryKey: ['admin', 'users'] }); qc.invalidateQueries({ queryKey: ['lookups'] }); qc.invalidateQueries({ queryKey: ['home-context'] }); qc.invalidateQueries({ queryKey: ['admin', 'access-preview'] }); toast({ tone: 'success', message: b.homeModel !== undefined ? 'Home do time atualizada' : b.active === undefined ? 'Time renomeado' : b.active ? 'Time ativado' : 'Time inativado' }); },
    onError: (e) => toast({ tone: 'error', message: (e as Error).message }),
  });
  const active = t.active !== false;
  return (
    <li className={clsx('flex flex-wrap items-center gap-2 px-3 py-2 text-sm', !active && 'bg-surface-2/60')}>
      {name !== null ? (
        <form className="flex flex-1 flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim().length >= 2 && name.trim() !== t.name) m.mutate({ name: name.trim() }); else setName(null); }}>
          <Input aria-label={`Novo nome do time ${t.name}`} className="max-w-xs" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          <Button size="sm" type="submit" variant="primary" loading={m.isPending}>Salvar</Button>
          <Button size="sm" type="button" onClick={() => setName(null)}>Cancelar</Button>
        </form>
      ) : (
        <>
          <span className={clsx('min-w-0 flex-1 font-semibold', active ? 'text-ink' : 'text-muted')}>{t.name}</span>
          <span className="text-xs text-muted">{members} membro(s)</span>
          <label className="flex items-center gap-2 text-xs text-muted">Modelo de Home <Select aria-label={`Modelo de Home de ${t.name}`} className="max-w-[190px]" value={t.homeModel ?? ''} disabled={m.isPending} onChange={e => m.mutate({ homeModel: (e.target.value || null) as HomeModel | null })}><option value="">Não definido</option>{HOME_MODELS.map(x => <option key={x} value={x}>{HOME_LABELS[x]}</option>)}</Select></label>
          {active ? <Chip tone="green">Ativo</Chip> : <Chip>Inativo</Chip>}
          <Button size="sm" variant="ghost" icon={<Pencil className="h-4 w-4" />} onClick={() => setName(t.name)}>Editar</Button>
          <Button size="sm" variant="ghost" loading={m.isPending} onClick={() => m.mutate({ active: !active })}>{active ? 'Inativar' : 'Ativar'}</Button>
          <Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4" />} onClick={() => setDeleting(true)}>Excluir</Button>
        </>
      )}
      <Modal open={deleting} onClose={() => setDeleting(false)} title={`Excluir o time ${t.name}?`}
        footer={<><Button onClick={() => setDeleting(false)}>Cancelar</Button><Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}>Excluir time</Button></>}>
        <p className="text-sm text-ink">O time sai de todas as escolhas, telas e do orçamento (o centro de custo do time fica inativo). {members ? `${members} pessoa(s) deixam de fazer parte dele.` : ''} O que já foi registrado com este time continua no histórico.</p>
        {work.data && workTotal(work.data) > 0 && (
          <div className="mt-4 space-y-2">
            <p className="text-sm text-ink">Em aberto neste time: <b>{workText(work.data)}</b>. Se o trabalho continua em outro time, leve para lá; senão, fica no time excluído.</p>
            <FormField label="Levar o que está em aberto para" htmlFor={`tr-${t.id}`}>
              <Select id={`tr-${t.id}`} value={transferTo} onChange={(e) => setTransferTo(e.target.value)}>
                <option value="">Não transferir</option>
                {others.filter((x) => x.id !== t.id && x.active !== false).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
            </FormField>
          </div>
        )}
      </Modal>
    </li>
  );
}

function UserForm({ user, teams: allTeams, users = [], onDone }: { user?: AdminUser; teams: Team[]; users?: AdminUser[]; onDone: (temp?: string) => void }) {
  // time inativo não aparece para escolha, salvo se a pessoa já faz parte (para poder desmarcar)
  const teams = allTeams.filter((t) => t.active !== false || user?.teamIds.includes(t.id) || user?.leadTeamIds?.includes(t.id));
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useAuth();
  const sectors = useSectors();
  const [editingSectors, setEditingSectors] = useState(false);
  const [form, setForm] = useState({
    name: user?.name ?? '', email: user?.email ?? '', jobTitle: user?.jobTitle ?? '', phone: user?.phone ?? '', profile: (user?.profile ?? 'operacao') as ProfileKey, active: user?.active ?? true, ipBypass: user?.ipBypass ?? false,
    primaryHome: (user?.primaryHome ?? '') as HomeModel | '', teamIds: user?.teamIds ?? [], leadTeamIds: user?.leadTeamIds ?? [], sectors: user?.sectors ?? [], sectorRole: (user?.sectorRole ?? defaultSectorRole(user?.profile ?? 'operacao')) as SectorRole, isCsm: user?.isCsm ?? false, playbookRoles: (user?.playbookRoles ?? []) as PlaybookRole[], goalSales: user?.goalSales ?? 0, goalProposals: user?.goalProposals ?? 0, goalLeads: user?.goalLeads ?? 0,
  });
  const homeOptions = HOME_MODELS.filter(x => (form.profile === 'administrador' || form.profile === 'diretoria') || teams.some(t => t.active !== false && [...form.teamIds, ...form.leadTeamIds].includes(t.id) && t.homeModel === x));
  const [glpi, setGlpi] = useState<{ user: { id: number; name: string } | null; groups: { id: number; name: string }[] }>({
    user: user?.glpiUserId ? { id: user.glpiUserId, name: user.glpiUserName ?? `Usuário ${user.glpiUserId}` } : null,
    groups: (user?.glpiGroupIds ?? []).map((id, i) => ({ id, name: user?.glpiGroupNames?.[i] ?? `Grupo ${id}` })),
  });
  const isRoom = form.profile === ROOM_PROFILE;
  const [room, setRoom] = useState<RoomConfig>(() => { const { screens, alerts, message, seconds, teamIds, showMoney } = user?.room ?? EMPTY_ROOM; return { screens, alerts, message, seconds, teamIds, showMoney }; });
  const [byTeam, setByTeam] = useState(!!user?.room?.teamIds.length);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  // foto escolhida no cadastro: vai para o servidor depois de salvar a pessoa (no novo, o id só existe depois)
  const photoInput = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);
  const pickPhoto = async (f: File | undefined) => {
    if (!f) return;
    if (!IMG_TYPES.includes(f.type)) { setErrors((e) => ({ ...e, photo: 'Envie PNG, JPG ou WebP.' })); return; }
    const img = await compressImage(f, { maxBytes: 1_800_000, maxDim: 1200, keepAlpha: true });
    if (img.size > 2 * 1024 * 1024) { setErrors((e) => ({ ...e, photo: 'A imagem passa de 2 MB mesmo reduzida. Exporte em tamanho menor.' })); return; }
    setErrors(({ photo: _p, ...rest }) => rest);
    setPhoto({ file: img, url: URL.createObjectURL(img) });
  };
  const m = useMutation({
    mutationFn: async () => {
      if (isRoom && byTeam && !room.teamIds.length) throw new Error('Escolha ao menos um time da sala, ou marque “Empresa toda”.');
      if (form.profile === 'supervisor' && !form.leadTeamIds.length) { setErrors({ leadTeamIds: 'Escolha ao menos um time para supervisionar.' }); throw new Error('O supervisor precisa supervisionar ao menos um time.'); }
      const leadTeamIds = form.profile === 'supervisor' ? form.leadTeamIds : [];
      const saved = await (user
      ? api(`/admin/users/${user.id}`, { method: 'PATCH', body: { room: isRoom ? room : undefined, glpiUserId: glpi.user?.id ?? null, glpiUserName: glpi.user?.name ?? null, glpiGroups: glpi.groups, name: form.name, email: form.email, jobTitle: form.jobTitle || null, phone: form.phone.trim() || null, profile: form.profile, active: form.active, ipBypass: form.ipBypass, teamIds: form.teamIds, leadTeamIds, sectors: form.sectors, sectorRole: form.sectorRole, isCsm: form.isCsm, primaryHome: homeOptions.length > 1 && homeOptions.includes(form.primaryHome as HomeModel) ? form.primaryHome : null, playbookRoles: form.playbookRoles, goalSales: form.goalSales, goalProposals: form.goalProposals, goalLeads: form.goalLeads } })
      : api<{ temporaryPassword: string }>('/admin/users', { method: 'POST', body: { room: isRoom ? room : undefined, glpiUserId: glpi.user?.id ?? null, glpiUserName: glpi.user?.name ?? null, glpiGroups: glpi.groups, name: form.name, email: form.email, jobTitle: form.jobTitle || null, phone: form.phone.trim() || null, profile: form.profile, teamIds: form.teamIds, leadTeamIds, sectors: form.sectors, sectorRole: form.sectorRole, isCsm: form.isCsm, primaryHome: homeOptions.length > 1 && homeOptions.includes(form.primaryHome as HomeModel) ? form.primaryHome : null, playbookRoles: form.playbookRoles } }));
      const id = user?.id ?? (saved as { id?: string }).id;
      if (photo && id) {
        try { await api(`/admin/users/${id}/avatar`, { method: 'PUT', body: { data: await fileToBase64(photo.file) } }); }
        catch (e) { toast({ tone: 'error', message: `Usuário salvo, mas a foto não foi enviada: ${(e as Error).message}` }); }
      }
      return saved;
    },
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['admin'] }); qc.invalidateQueries({ queryKey: ['lookups'] }); qc.invalidateQueries({ queryKey: ['home-context'] }); toast({ tone: 'success', message: user ? 'Usuário atualizado' : 'Usuário cadastrado' }); onDone((r as { temporaryPassword?: string } | undefined)?.temporaryPassword); },
    onError: (e) => { if (e instanceof ApiError) setErrors(e.fieldErrors()); toast({ tone: 'error', message: (e as Error).message }); },
  });
  const self = user?.id === me?.user.id;
  return (
    <form id="user-form" className="space-y-4" noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); if (!m.isPending) m.mutate(); }}>
      <div className="flex items-center gap-4">
        {photo ? <img src={photo.url} alt="" className="h-16 w-16 shrink-0 rounded-circle object-cover" /> : <Avatar name={form.name || user?.name} userId={user?.id} hasPhoto={user?.hasAvatar} size={64} />}
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">Foto do perfil</p>
          <p className="text-xs text-muted">PNG, JPG ou WebP até 2 MB. Aparece no topo, no organograma e nos registros.</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" type="button" onClick={() => photoInput.current?.click()}>{photo || user?.hasAvatar ? 'Trocar foto' : 'Escolher foto'}</Button>
            {photo && <Button size="sm" variant="ghost" type="button" onClick={() => setPhoto(null)}>Desfazer</Button>}
          </div>
          {errors.photo && <p className="mt-1 text-xs text-danger" role="alert">{errors.photo}</p>}
        </div>
        <input ref={photoInput} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" aria-label="Foto do perfil" onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      <FormField label="Nome" htmlFor="uf-name" required error={errors.name}><Input id="uf-name" value={form.name} onChange={(e) => set('name', e.target.value)} data-autofocus /></FormField>
      <FormField label="E-mail" htmlFor="uf-email" required error={errors.email} hint={user ? 'É o login e o e-mail usado no “Entrar com Google”. Ao trocar, a conta Google vinculada é desfeita.' : 'Use o e-mail real da pessoa (o mesmo da conta Google, se for entrar com Google).'}><Input id="uf-email" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} /></FormField>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField label="Cargo" htmlFor="uf-job" hint="Aparece abaixo do nome no topo"><Input id="uf-job" value={form.jobTitle} onChange={(e) => set('jobTitle', e.target.value)} placeholder="Ex.: Comercial" /></FormField>
        <FormField label="WhatsApp" htmlFor="uf-phone" hint="Para avisos internos (pedidos de aprovação)"><Input id="uf-phone" inputMode="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="(79) 99999-0000" /></FormField>
        <FormField label="Perfil de acesso" htmlFor="uf-profile" hint={self ? 'Você não pode tirar o próprio acesso de gerência' : isRoom ? 'Para as TVs das salas: um usuário por sala' : 'Níveis por módulo em Segurança'}>
          <Select id="uf-profile" value={form.profile} disabled={self} onChange={(e) => { set('profile', e.target.value as ProfileKey); if (!user) set('sectorRole', defaultSectorRole(e.target.value)); }}>{PROFILE_KEYS.map((p) => <option key={p} value={p}>{PROFILE_LABELS[p]}</option>)}</Select>
        </FormField>
      </div>
      {isRoom ? <RoomConfigFields userId={user?.id} value={room} onChange={setRoom} teams={teams} byTeam={byTeam} onByTeam={setByTeam} /> : <>
      <GlpiLink value={glpi} onChange={setGlpi} />
      {form.profile === 'supervisor' ? (
        <fieldset>
          <legend className="mb-1 text-sm font-semibold text-ink">Times que supervisiona</legend>
          <p className="mb-2 text-xs text-muted">O supervisor vê leads, oportunidades, clientes, atividades e relatórios só das pessoas destes times.</p>
          {errors.leadTeamIds && <p className="mb-2 text-sm text-danger">{errors.leadTeamIds}</p>}
          <ul className="space-y-1.5">
            {teams.map((t) => {
              const lead = form.leadTeamIds.includes(t.id);
              const people = users.filter((x) => x.id !== user?.id && x.teamIds.includes(t.id));
              return (
                <li key={t.id} className={`rounded-sm border px-3 py-2 text-sm ${lead ? 'border-primary bg-primary-soft' : 'border-line'}`}>
                  <label className="flex items-center gap-2 font-semibold text-ink">
                    <input type="checkbox" checked={lead} onChange={() => { set('leadTeamIds', lead ? form.leadTeamIds.filter((x) => x !== t.id) : [...form.leadTeamIds, t.id]); set('teamIds', lead ? form.teamIds.filter((x) => x !== t.id) : [...new Set([...form.teamIds, t.id])]); }} />
                    {t.name}{t.active === false && <span className="text-xs font-normal text-muted">(inativo)</span>}
                  </label>
                  <p className="ml-6 text-xs text-muted">{people.length ? people.map((x) => x.name).join(', ') : 'Ninguém neste time ainda'}</p>
                </li>
              );
            })}
          </ul>
        </fieldset>
      ) : (
        <fieldset>
          <legend className="mb-1 text-sm font-semibold text-ink">{ADMIN_PROFILES.includes(form.profile) ? 'Times (opcional)' : 'Time de que faz parte'}</legend>
          <p className="mb-2 text-xs text-muted">{ADMIN_PROFILES.includes(form.profile) ? 'Vê todos os times.' : 'O supervisor deste time vê o trabalho desta pessoa.'}</p>
          <ul className="space-y-1.5">
            {teams.map((t) => {
              const member = form.teamIds.includes(t.id);
              return (
                <li key={t.id} className="rounded-sm border border-line px-3 py-2 text-sm">
                  <label className="flex items-center gap-2"><input type="checkbox" checked={member} onChange={() => { set('teamIds', member ? form.teamIds.filter((x) => x !== t.id) : [...form.teamIds, t.id]); set('leadTeamIds', []); }} />{t.name}{t.active === false && <span className="text-xs text-muted">(inativo)</span>}</label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}
      {homeOptions.length > 1 && <FormField label="Home principal" htmlFor="primary-home"><Select id="primary-home" value={homeOptions.includes(form.primaryHome as HomeModel) ? form.primaryHome : ''} onChange={e => set('primaryHome', e.target.value as HomeModel | '')}><option value="">Automática (conforme time e acesso)</option>{homeOptions.map(x => <option key={x} value={x}>{HOME_LABELS[x]}</option>)}</Select><p className="text-xs text-muted">Altera somente a página inicial. As permissões do perfil e os módulos continuam valendo.</p></FormField>}
      <fieldset>
        <legend className="mb-1 flex w-full items-center justify-between gap-2 text-sm font-semibold text-ink">Setores (Gestão de Contratos)<Button size="sm" variant="ghost" icon={<Pencil className="h-4 w-4" />} onClick={() => setEditingSectors(true)}>Editar setores</Button></legend>
        <p className="mb-2 text-xs text-muted">Definem quem recebe as tarefas e notificações dos contratos e quem conclui cada etapa. Setores de apoio enxergam todos os contratos.</p>
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
          {sectors.items.map(({ key: x, label }) => <label key={x} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.sectors.includes(x)} onChange={() => set('sectors', form.sectors.includes(x) ? form.sectors.filter((y) => y !== x) : [...form.sectors, x])} />{label}</label>)}
        </div>
        <SectorsManager open={editingSectors} onClose={() => setEditingSectors(false)} />
        <div role="radiogroup" aria-label="Cargo no setor" className="mt-3 border-t border-line pt-2">
          <p className="mb-1 text-sm font-semibold text-ink">Cargo no setor</p>
          {SECTOR_ROLES.map((r) => (
            <label key={r} className="mt-1 flex items-start gap-2 text-sm"><input type="radio" name="sector-role" className="mt-0.5" checked={form.sectorRole === r} onChange={() => set('sectorRole', r)} /><span><b>{SECTOR_ROLE_LABELS[r]}</b> — {SECTOR_ROLE_HINTS[r]}</span></label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-start gap-2 border border-line px-3 py-2.5 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={form.isCsm} onChange={(e) => set('isCsm', e.target.checked)} />
        <span><span className="font-semibold text-ink">É CSM (Sucesso do Cliente)</span><span className="block text-xs text-muted">Recebe carteira de contas e aparece no filtro de CSM do Sucesso do Cliente.</span></span>
      </label>
      <fieldset>
        <legend className="mb-1 text-sm font-semibold text-ink">Papéis no Playbook Comercial (contratos)</legend>
        <p className="mb-2 text-xs text-muted">Definem a responsabilidade da pessoa na matriz RACI: quem confere o Cadastro ERP e quem recebe os avisos de cada atividade de contrato (R, A, C, I e escalonamento). Financeiro, Operação/T.I., Jurídico e as lideranças são atores externos, cadastrados em Configurações → Responsabilidades de contratos.</p>
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
          {PLAYBOOK_INTERNAL_ROLES.map((x) => <label key={x} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.playbookRoles.includes(x)} onChange={() => set('playbookRoles', form.playbookRoles.includes(x) ? form.playbookRoles.filter((y) => y !== x) : [...form.playbookRoles, x])} /><span className="num w-24 shrink-0 text-xs font-semibold text-muted">{x.replace('_', ' ')}</span>{PLAYBOOK_ROLE_LABELS[x]}</label>)}
        </div>
      </fieldset>
      {user && (
        <fieldset>
          <legend className="mb-1.5 text-sm font-semibold text-ink">Metas do mês</legend>
          <div className="grid grid-cols-3 gap-3">
            <FormField label="Vendas" htmlFor="uf-gs"><Input id="uf-gs" type="number" min={0} value={form.goalSales} onChange={(e) => set('goalSales', Number(e.target.value))} /></FormField>
            <FormField label="Propostas" htmlFor="uf-gp"><Input id="uf-gp" type="number" min={0} value={form.goalProposals} onChange={(e) => set('goalProposals', Number(e.target.value))} /></FormField>
            <FormField label="Novos leads" htmlFor="uf-gl"><Input id="uf-gl" type="number" min={0} value={form.goalLeads} onChange={(e) => set('goalLeads', Number(e.target.value))} /></FormField>
          </div>
        </fieldset>
      )}
      </>}
      {user && !self && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.active} onChange={(e) => set('active', e.target.checked)} />Usuário ativo (desativar encerra as sessões)</label>}
      {user && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.ipBypass} onChange={(e) => set('ipBypass', e.target.checked)} />Pode entrar de qualquer IP (exceção ao acesso por IP liberado)</label>}
    </form>
  );
}

/** Usuários: lista (cadastro) ou organograma de acessos (quem vê o quê, pela estrutura de times). */
export function AdminUsers() {
  const [sp, setSp] = useSearchParams();
  const org = sp.get('visao') === 'organograma';
  const tab = (v: boolean) => { const n = new URLSearchParams(sp); if (v) n.set('visao', 'organograma'); else n.delete('visao'); setSp(n, { replace: true }); };
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Usuários" className="flex gap-0 border-b border-line">
        {[['Lista de usuários', false], ['Organograma de acessos', true]].map(([label, v]) => (
          <button key={String(label)} role="tab" aria-selected={org === v} onClick={() => tab(v as boolean)} className={clsx('-mb-px border-b-2 px-4 py-2.5 text-sm font-semibold', org === v ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink')}>{label as string}</button>
        ))}
      </div>
      {org ? <OrgChart /> : <AdminUserList />}
    </div>
  );
}

function AdminUserList() {
  const qc = useQueryClient();
  const sectorList = useSectors();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'users'], queryFn: () => api<{ users: AdminUser[]; teams: Team[] }>('/admin/users') });
  const [editing, setEditing] = useState<AdminUser | 'new' | null>(() => (new URLSearchParams(location.search).get('novo') ? 'new' : null));
  const [temp, setTemp] = useState<{ name: string; password: string } | null>(null);
  const [newTeam, setNewTeam] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const [avatarFor, setAvatarFor] = useState<AdminUser | null>(null);
  const [removing, setRemoving] = useState<AdminUser | null>(null);
  const { me } = useAuth();
  const remove = useMutation({
    mutationFn: (u: AdminUser) => api<{ mode: 'definitiva' | 'historico' }>(`/admin/users/${u.id}`, { method: 'DELETE' }),
    onSuccess: (r, u) => {
      setRemoving(null);
      qc.invalidateQueries({ queryKey: ['admin', 'users'] });
      qc.invalidateQueries({ queryKey: ['lookups'] });
      toast({ tone: 'success', message: r.mode === 'definitiva' ? `${u.name} excluído` : `${u.name} excluído: o nome continua só no histórico dos registros` });
    },
    onError: (e) => toast({ tone: 'error', message: (e as Error).message }),
  });
  const reset = useMutation({
    mutationFn: (u: AdminUser) => api<{ temporaryPassword: string }>(`/admin/users/${u.id}/reset-password`, { method: 'POST' }),
    onSuccess: (r, u) => setTemp({ name: u.name, password: r.temporaryPassword }),
    onError: (e) => toast({ tone: 'error', message: (e as Error).message }),
  });
  const team = useMutation({
    mutationFn: () => api('/admin/teams', { method: 'POST', body: { name: newTeam } }),
    onSuccess: () => { setNewTeam(''); qc.invalidateQueries({ queryKey: ['admin', 'users'] }); qc.invalidateQueries({ queryKey: ['lookups'] }); },
    onError: (e) => toast({ tone: 'error', message: (e as Error).message }),
  });
  const avatar = useMutation({
    mutationFn: async ({ u, f }: { u: AdminUser; f: File }) => {
      if (!IMG_TYPES.includes(f.type)) throw new Error('Envie PNG, JPG ou WebP.');
      const img = await compressImage(f, { maxBytes: 1_800_000, maxDim: 2400, keepAlpha: true });
      if (img.size > 2 * 1024 * 1024) throw new Error('A imagem passa de 2 MB mesmo reduzida. Exporte em tamanho menor.');
      return api(`/admin/users/${u.id}/avatar`, { method: 'PUT', body: { data: await fileToBase64(img) } });
    },
    onSuccess: () => { toast({ tone: 'success', message: 'Foto atualizada' }); qc.invalidateQueries(); },
    onError: (e) => toast({ tone: 'error', message: (e as Error).message }),
  });
  if (q.isLoading) return <div className="card"><LoadingRows /></div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { users, teams } = q.data!;

  const teamName = (id: string) => teams.find((t) => t.id === id)?.name ?? '';
  return (
    <div className="space-y-4">
      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-3 pt-4">
          <div><h2 className="text-lg font-bold text-ink">Usuários e permissões</h2><p className="text-sm text-muted">Perfil define o nível de acesso por módulo; times definem o que a supervisão enxerga.</p></div>
          <Button variant="primary" icon={<UserPlus className="h-4 w-4" />} onClick={() => setEditing('new')}>Novo usuário</Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-surface-2 text-xs text-muted"><tr>{['Usuário', 'Perfil', 'Times', 'Setores', 'Metas (vendas/propostas/leads)', 'Último acesso', 'Situação', ''].map((h) => <th key={h} className="px-5 py-2 font-medium">{h}</th>)}</tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="border-t border-line">
                  <td className="px-5 py-3">
                    <span className="flex items-center gap-3">
                      <button className="relative" title="Trocar foto" onClick={() => { setAvatarFor(u); file.current?.click(); }} aria-label={`Trocar foto de ${u.name}`}><Avatar name={u.name} userId={u.id} hasPhoto={u.hasAvatar} size={38} /></button>
                      <span><span className="block font-semibold text-ink">{u.name}</span><span className="block text-xs text-muted">{u.email}{u.jobTitle ? ` · ${u.jobTitle}` : ''}</span></span>
                    </span>
                  </td>
                  <td className="px-5 py-3">{u.profile ? <Chip tone={u.profile === 'administrador' ? 'red' : u.profile === 'gerencia' || u.profile === 'diretoria' ? 'purple' : u.profile === 'supervisor' ? 'blue' : 'green'}>{PROFILE_LABELS[u.profile]}</Chip> : '—'}</td>
                  <td className="px-5 py-3 text-text">{u.profile === ROOM_PROFILE ? <span className="text-muted">{`${u.room?.screens.length ?? 0} ${u.room?.screens.length === 1 ? 'tela' : 'telas'} na TV`}</span> : u.teamIds.map((t) => `${teamName(t)}${u.leadTeamIds.includes(t) ? ' (lidera)' : ''}`).join(', ') || '—'}</td>
                  <td className="px-5 py-3 text-text">{u.sectors?.map((x) => sectorList.label(x)).join(', ') || '—'}{u.sectorRole && <span className="ml-1 text-xs text-muted">({SECTOR_ROLE_LABELS[u.sectorRole].toLowerCase()})</span>}{u.isCsm && <Chip tone="green">CSM</Chip>}</td>
                  <td className="num px-5 py-3 text-text">{u.goalSales} / {u.goalProposals} / {u.goalLeads}</td>
                  <td className="num px-5 py-3 text-text">{u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : 'Nunca'}</td>
                  <td className="px-5 py-3"><Chip tone={u.active ? 'green' : 'neutral'}>{u.active ? 'Ativo' : 'Inativo'}</Chip></td>
                  <td className="whitespace-nowrap px-5 py-3 text-right">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(u)}>Editar</Button>
                    <Button size="sm" variant="ghost" icon={<KeyRound className="h-4 w-4" />} onClick={() => reset.mutate(u)}>Nova senha</Button>
                    {u.id !== me?.user.id && <Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4" />} aria-label={`Excluir ${u.name}`} title="Excluir usuário" onClick={() => setRemoving(u)} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card p-5">
        <h2 className="mb-2 text-md font-bold text-ink">Times</h2>
        <DeletedTeamsWithWork teams={teams} />
        <ul className="mb-3 divide-y divide-line rounded-md border border-line">{teams.map((t) => <TeamRow key={t.id} t={t} others={teams} members={users.filter((u) => u.teamIds.includes(t.id)).length} />)}</ul>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (newTeam.trim().length >= 2) team.mutate(); }}>
          <Input aria-label="Nome do novo time" className="max-w-xs" value={newTeam} onChange={(e) => setNewTeam(e.target.value)} placeholder="Nome do novo time" />
          <Button type="submit" icon={<Plus className="h-4 w-4" />} loading={team.isPending}>Criar time</Button>
        </form>
      </section>
      <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f && avatarFor) avatar.mutate({ u: avatarFor, f }); e.target.value = ''; }} />
      <Drawer open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Novo usuário' : editing?.name ?? ''} footer={<><Button onClick={() => setEditing(null)}>Cancelar</Button><Button variant="primary" type="submit" form="user-form">{editing === 'new' ? 'Cadastrar' : 'Salvar'}</Button></>}>
        {editing && <UserForm key={editing === 'new' ? 'new' : editing.id} user={editing === 'new' ? undefined : editing} teams={teams} users={users} onDone={(tp) => { if (tp && editing === 'new') setTemp({ name: 'novo usuário', password: tp }); setEditing(null); }} />}
      </Drawer>
      <Modal open={!!removing} onClose={() => setRemoving(null)} title={`Excluir ${removing?.name ?? ''}?`} size="sm"
        footer={<><Button onClick={() => setRemoving(null)}>Cancelar</Button><Button variant="danger" loading={remove.isPending} onClick={() => removing && remove.mutate(removing)}>Excluir usuário</Button></>}>
        <p className="text-sm text-text">O usuário perde o acesso na hora e sai da lista, dos times e dos setores. O e-mail <b>{removing?.email}</b> fica livre para um novo cadastro.</p>
        <p className="mt-2 text-sm text-muted">Se ele já tiver registros (oportunidades, contratos, tarefas, histórico), o nome continua só nesses registros, para a rastreabilidade. Para só bloquear o acesso temporariamente, use Editar → desmarcar “Usuário ativo”.</p>
        <p className="mt-2 text-sm font-semibold text-danger">Não dá para desfazer.</p>
      </Modal>
      <Modal open={!!temp} onClose={() => setTemp(null)} title="Senha temporária" size="sm" footer={<Button variant="primary" onClick={() => setTemp(null)}>Já copiei</Button>}>
        <p className="text-sm">Senha temporária para {temp?.name}. Ela aparece só agora; peça para trocar no primeiro acesso em Meu perfil.</p>
        <p className="num mt-3 select-all rounded-sm border border-line bg-surface-2 px-3 py-2 text-center text-lg font-bold text-ink">{temp?.password}</p>
      </Modal>
    </div>
  );
}

// =================================================================== planos
export { AdminPlans } from './Plans';

// =================================================================== origens
export function AdminSources() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'sources'], queryFn: () => api<{ items: { id: string; name: string; active: boolean }[] }>('/admin/sources') });
  const [name, setName] = useState('');
  const create = useMutation({
    mutationFn: () => api('/admin/sources', { method: 'POST', body: { name } }),
    onSuccess: () => { setName(''); qc.invalidateQueries({ queryKey: ['admin'] }); qc.invalidateQueries({ queryKey: ['lookups'] }); toast({ tone: 'success', message: 'Canal cadastrado' }); },
    onError: (e) => toast({ tone: 'error', message: (e as Error).message }),
  });
  const toggle = useMutation({
    mutationFn: (s: { id: string; active: boolean }) => api(`/admin/sources/${s.id}`, { method: 'PATCH', body: { active: !s.active } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['admin'] }); qc.invalidateQueries({ queryKey: ['lookups'] }); },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/admin/sources/${id}`, { method: 'DELETE' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['admin'] }); qc.invalidateQueries({ queryKey: ['lookups'] }); toast({ tone: 'success', message: 'Canal excluído. As oportunidades antigas guardam a origem.' }); },
    onError: (e) => toast({ tone: 'error', message: (e as Error).message }),
  });
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  return (
    <section className="card p-5">
      <h2 className="text-lg font-bold text-ink">Canais de entrada</h2>
      <p className="mb-4 text-sm text-muted">Por onde o cliente chega (WhatsApp, Instagram, telefone…). Canais desativados ou excluídos somem dos formulários; os registros antigos continuam com a origem original.</p>
      <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (name.trim().length >= 2) create.mutate(); }}>
        <Input aria-label="Novo canal" className="max-w-xs" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Instagram" />
        <Button type="submit" variant="primary" icon={<Plus className="h-4 w-4" />} loading={create.isPending}>Cadastrar</Button>
      </form>
      {q.isLoading ? <LoadingRows /> : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {q.data?.items.map((s) => (
            <li key={s.id} className="flex items-center justify-between px-4 py-3">
              <span className={clsx('font-medium', s.active ? 'text-ink' : 'text-muted line-through')}>{s.name}</span>
              <span className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-sm text-muted"><input type="checkbox" checked={s.active} onChange={() => toggle.mutate(s)} />Ativa</label>
                {confirmDel === s.id
                  ? <span className="flex items-center gap-1"><Button size="sm" variant="danger" loading={remove.isPending} onClick={() => remove.mutate(s.id)}>Excluir {s.name}</Button><Button size="sm" variant="ghost" onClick={() => setConfirmDel(null)}>Cancelar</Button></span>
                  : <button type="button" className="p-1.5 text-danger hover:bg-danger-soft" aria-label={`Excluir ${s.name}`} onClick={() => setConfirmDel(s.id)}><Trash2 className="h-4 w-4" /></button>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// =================================================================== integrações e notificações
export { AdminIntegrations } from './Integrations';

// =================================================================== segurança
type SecurityData = { profiles: { key: ProfileKey; users: number }[]; modules: { key: Module; allowed: AccessLevel[] }[]; matrix: Record<ProfileKey, Record<Module, AccessLevel>>; defaults: Record<ProfileKey, Record<Module, AccessLevel>> };
/** Do catálogo: módulo novo entra sozinho (Recursos e Orçamento e Pessoas & Gestão estavam fora da lista fixa). */
const GROUPS = [...BUSINESS_MODULES.filter((m) => Object.values(MODULE_OWNER).includes(m)), 'fundacao' as const];
const LEVEL_TONE: Record<AccessLevel, string> = { nenhum: 'border-line bg-surface-2 text-muted', proprio: 'border-success/30 bg-success-soft text-[#15803D]', equipe: 'border-primary/30 bg-primary-soft text-primary', total: 'border-purple/30 bg-purple-soft text-purple' };

export function AdminSecurity() {
  const qc = useQueryClient();
  const toast = useToast();
  const { refresh } = useAuth();
  const q = useQuery({ queryKey: ['admin', 'security'], queryFn: () => api<SecurityData>('/admin/security') });
  const m = useMutation({
    mutationFn: (b: { profile: ProfileKey; module: Module; level: AccessLevel }) => api('/admin/security', { method: 'PUT', body: b }),
    onSuccess: (_r, b) => { qc.invalidateQueries({ queryKey: ['admin', 'security'] }); refresh(); toast({ tone: 'success', message: `${PROFILE_LABELS[b.profile]} · ${MODULE_LABELS[b.module]}: ${LEVEL_LABELS[b.level]}` }); },
    onError: (e) => { toast({ tone: 'error', message: (e as Error).message }); qc.invalidateQueries({ queryKey: ['admin', 'security'] }); },
  });
  if (q.isLoading) return <div className="card"><LoadingRows /></div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  return (
    <div className="space-y-4">
      <IpAccessCard />
      <section className="card overflow-hidden">
        <div className="px-5 pb-3 pt-4">
          <h2 className="text-lg font-bold text-ink">Níveis de acesso por módulo</h2>
          <p className="text-sm text-muted">Cada perfil recebe um nível em cada módulo. A regra vale no servidor: a tela e a API obedecem ao mesmo nível. Toda mudança fica no log. Módulo de negócio desligado em Módulos e liberação vale acima deste nível.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <caption className="sr-only">Matriz de segurança: módulos por perfil</caption>
            <thead className="bg-surface-2 text-xs text-muted">
              <tr>
                <th scope="col" className="px-5 py-3 font-medium">Módulo</th>
                {d.profiles.map((p) => <th key={p.key} scope="col" className="px-5 py-3 font-medium"><span className="block text-sm font-bold text-ink">{PROFILE_LABELS[p.key]}</span>{p.users} usuário(s)</th>)}
              </tr>
            </thead>
            <tbody>
              {GROUPS.map((g) => [
                <tr key={`g-${g}`} className="border-t border-line bg-surface-2/60"><th scope="rowgroup" colSpan={d.profiles.length + 1} className="px-5 py-2 text-xs font-bold text-ink">{g === 'fundacao' ? 'Fundação (sempre ligada)' : BUSINESS_MODULE_LABELS[g]}</th></tr>,
                ...d.modules.filter((mod) => MODULE_OWNER[mod.key] === g).map((mod) => (
                <tr key={mod.key} className="border-t border-line">
                  <th scope="row" className="px-5 py-3 font-semibold text-ink">{MODULE_LABELS[mod.key]}</th>
                  {d.profiles.map((p) => {
                    const lvl = d.matrix[p.key][mod.key];
                    const locked = ADMIN_PROFILES.includes(p.key) && mod.key === 'configuracoes';
                    return (
                      <td key={p.key} className="px-5 py-2.5">
                        <select
                          aria-label={`${PROFILE_LABELS[p.key]} em ${MODULE_LABELS[mod.key]}`}
                          className={clsx('h-9 w-full max-w-[170px] rounded-sm border px-2 text-sm font-semibold', LEVEL_TONE[lvl])}
                          value={lvl}
                          disabled={locked || m.isPending}
                          title={locked ? 'Administrador e Gerência mantêm acesso total a Configurações' : undefined}
                          onChange={(e) => m.mutate({ profile: p.key, module: mod.key, level: e.target.value as AccessLevel })}
                        >
                          {mod.allowed.map((l) => <option key={l} value={l}>{LEVEL_LABELS[l]}{d.defaults[p.key][mod.key] === l ? ' (padrão)' : ''}</option>)}
                        </select>
                      </td>
                    );
                  })}
                </tr>
              ))])}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card p-5">
        <h2 className="mb-3 text-md font-bold text-ink">O que cada nível significa</h2>
        <dl className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {([
            ['proprio', 'Lança e acompanha só a própria carteira e os próprios números. Sem ranking de colegas.'],
            ['equipe', 'Vê e gerencia os times que lidera (somados), inclusive reatribuir e reabrir. Nunca outros times.'],
            ['total', 'Vê 100% da empresa. Em Configurações, administra usuários, planos, segurança e imagens.'],
            ['nenhum', 'O módulo some do menu e a API recusa o acesso.'],
          ] as [AccessLevel, string][]).map(([l, t]) => (
            <div key={l} className={clsx('rounded-md border p-3', LEVEL_TONE[l])}><dt className="font-bold">{LEVEL_LABELS[l]}</dt><dd className="mt-1 text-sm text-text">{t}</dd></div>
          ))}
        </dl>
      </section>
    </div>
  );
}

// =================================================================== personalização
/** Espaços de imagem que a empresa pode trocar; sem imagem, vale o grafismo padrão BKT. */
const ART_SLOTS: { slot: BrandSlot; title: string; where: string; size: string; maxDim: number; aspect: string }[] = [
  { slot: 'login_fundo', title: 'Fundo da tela de login', where: 'Cobre a tela de acesso, atrás da animação RevOps e do quadro de login.', size: 'Recomendado: 1920 × 1080 px, paisagem.', maxDim: 2560, aspect: 'aspect-[16/9]' },
  { slot: 'banner_inicio', title: 'Banner do Início', where: 'O bloco “Nova oportunidade” da tela inicial. O texto fica à esquerda, com um véu escuro por cima da imagem.', size: 'Recomendado: 1600 × 520 px.', maxDim: 2000, aspect: 'aspect-[3/1]' },
  { slot: 'card_sidebar', title: 'Cartão do menu lateral', where: 'O cartão decorativo no rodapé do menu à esquerda.', size: 'Recomendado: 560 × 240 px.', maxDim: 1200, aspect: 'aspect-[7/3]' },
];

export function AdminBranding() {
  const q = useQuery({ queryKey: ['admin', 'branding'], queryFn: () => api<{ slots: ({ slot: BrandSlot; hasImage: boolean; sizeBytes?: number; updatedAt?: string; updatedByName?: string | null; sha256?: string })[]}>('/admin/branding') });
  const qc = useQueryClient();
  const toast = useToast();
  const { bump } = useBrand();
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['admin', 'branding'] }); void qc.invalidateQueries({ queryKey: ['lookups'] }); bump(); };
  const up = useMutation({
    mutationFn: async ({ slot, file, maxDim }: { slot: BrandSlot; file: File; maxDim: number }) => {
      if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) throw new Error('Envie PNG, JPG ou WebP.');
      // artes grandes (fundo do login): até 3 MB, WebP de alta qualidade quando o navegador suporta
      const small = await compressImage(file, { maxBytes: 2_900_000, maxDim, format: 'webp' });
      if (small.size > 3 * 1024 * 1024) throw new Error('A imagem passa de 3 MB mesmo reduzida. Use uma imagem menor.');
      return api(`/admin/branding/${slot}`, { method: 'PUT', body: { data: await fileToBase64(small) } });
    },
    onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Imagem atualizada' }); },
    onError: (e) => toast({ tone: 'error', message: (e as Error).message }),
  });
  const del = useMutation({
    mutationFn: (slot: BrandSlot) => api(`/admin/branding/${slot}`, { method: 'DELETE' }),
    onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Voltou para a arte padrão' }); },
    onError: (e) => toast({ tone: 'error', message: (e as Error).message }),
  });
  return (
    <div className="space-y-4">
      <section className="card flex flex-wrap items-center gap-5 p-5">
        <img src="/brand/bkt-logo.png" alt="BKT" className="h-12 w-auto" />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold text-ink">Identidade visual BKT</h2>
          <p className="text-sm text-muted">Logotipo, cores (azul #2F5986 e grafite #2D3339) e fontes seguem o Brand Book e ficam fixos. As imagens abaixo podem ser trocadas; sem imagem, vale o grafismo de hexágonos.</p>
        </div>
      </section>
      {q.isLoading ? <div className="card"><LoadingRows rows={4} /></div> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="grid gap-4 lg:grid-cols-3">
          {ART_SLOTS.map((a) => {
            const cur = q.data!.slots.find((x) => x.slot === a.slot);
            const busy = (up.isPending && up.variables?.slot === a.slot) || (del.isPending && del.variables === a.slot);
            return (
              <section key={a.slot} className="card flex flex-col p-4" aria-label={a.title}>
                <h3 className="font-bold text-ink">{a.title}</h3>
                <p className="mt-0.5 text-sm text-muted">{a.where}</p>
                <div className={clsx('relative mt-3 overflow-hidden bg-gradient-to-br from-navy to-primary', a.aspect)}>
                  {cur?.hasImage
                    ? <img src={`/api/v1/brand/${a.slot}?v=${cur.sha256?.slice(0, 12) ?? ''}`} alt={`Imagem atual: ${a.title}`} className="absolute inset-0 h-full w-full object-cover" />
                    : <><Hexagons className="absolute inset-0 h-full w-full" /><span className="absolute bottom-2 left-2 bg-black/40 px-2 py-0.5 text-2xs font-semibold text-white">Arte padrão</span></>}
                </div>
                <p className="mt-2 text-xs text-muted">{a.size} PNG, JPG ou WebP; imagens grandes são reduzidas automaticamente.</p>
                {cur?.hasImage && cur.updatedAt && <p className="text-xs text-muted">Enviada em {fmtDateTime(cur.updatedAt)}{cur.updatedByName ? ` por ${cur.updatedByName}` : ''}.</p>}
                <div className="mt-auto flex flex-wrap gap-2 pt-3">
                  <label className={clsx('inline-flex h-9 cursor-pointer items-center gap-2 bg-primary px-3 text-sm font-semibold text-white hover:bg-primary-hover', busy && 'pointer-events-none opacity-60')}>
                    {busy && up.isPending ? 'Enviando…' : cur?.hasImage ? 'Trocar imagem' : 'Enviar imagem'}
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label={`Imagem para ${a.title}`} disabled={busy}
                      onChange={(e) => { const f = e.target.files?.[0]; if (f) up.mutate({ slot: a.slot, file: f, maxDim: a.maxDim }); e.target.value = ''; }} />
                  </label>
                  {cur?.hasImage && <Button size="sm" variant="secondary" disabled={busy} onClick={() => del.mutate(a.slot)}>Voltar à arte padrão</Button>}
                </div>
              </section>
            );
          })}
        </div>
      )}
      <InstitutionalSeals />
    </div>
  );
}

/** Selos e certificações da apresentação institucional: um arquivo por selo, em fila; a apresentação só mostra. */
function InstitutionalSeals() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['institucional', 'selos'], queryFn: () => api<{ items: { id: string; name: string; sha256: string }[] }>('/institucional/selos') });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['institucional', 'selos'] });
  const add = useMutation({
    mutationFn: async (file: File) => {
      if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) throw new Error('Envie PNG, JPG ou WebP.');
      const small = await compressImage(file, { maxBytes: 2_900_000, maxDim: 1200, keepAlpha: true, format: 'webp' });
      return api('/institucional/selos', { method: 'POST', body: { name: file.name.replace(/\.\w+$/, '').slice(0, 120), data: await fileToBase64(small) } });
    },
    onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Selo adicionado' }); },
    onError: (e) => toast({ tone: 'error', message: (e as Error).message }),
  });
  const del = useMutation({ mutationFn: (id: string) => api(`/institucional/selos/${id}`, { method: 'DELETE' }), onSuccess: () => { refresh(); toast({ tone: 'success', message: 'Selo removido' }); } });
  const order = useMutation({ mutationFn: (ids: string[]) => api('/institucional/selos/ordem', { method: 'PUT', body: { ids } }), onSuccess: refresh });
  const items = q.data?.items ?? [];
  const move = (i: number, d: -1 | 1) => { const ids = items.map((x) => x.id); const j = i + d; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j]!, ids[i]!]; order.mutate(ids); };
  return (
    <section className="card p-5" aria-label="Selos e certificações">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="font-bold text-ink">Selos e certificações</h3><p className="mt-0.5 text-sm text-muted">Aparecem em fila na apresentação institucional (Central de Playbooks), na ordem abaixo. Um arquivo por selo; PNG com fundo transparente fica melhor.</p></div>
        <label className={clsx('inline-flex h-9 cursor-pointer items-center gap-2 bg-primary px-3 text-sm font-semibold text-white hover:bg-primary-hover', add.isPending && 'pointer-events-none opacity-60')}>
          {add.isPending ? 'Enviando…' : 'Adicionar selo'}
          <input type="file" multiple accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Adicionar selo ou certificação" onChange={async (e) => { for (const f of Array.from(e.target.files ?? [])) await add.mutateAsync(f).catch(() => undefined); e.target.value = ''; }} />
        </label>
      </div>
      {!items.length ? <p className="mt-4 text-sm text-muted">Nenhum selo enviado. Sem selos, a apresentação não mostra o quadro.</p> : (
        <ul className="mt-4 flex flex-wrap gap-3">{items.map((x, i) => (
          <li key={x.id} className="flex w-[180px] flex-col border border-line bg-surface-2/40 p-3">
            <div className="flex h-[90px] items-center justify-center bg-navy p-2"><img src={`/api/v1/institucional/selos/${x.id}/imagem?v=${x.sha256.slice(0, 12)}`} alt={x.name} className="max-h-full max-w-full object-contain" /></div>
            <p className="mt-2 truncate text-xs text-ink" title={x.name}>{x.name}</p>
            <div className="mt-1 flex gap-1">
              <Button size="sm" variant="ghost" aria-label={`Mover ${x.name} para a esquerda`} disabled={i === 0} onClick={() => move(i, -1)}>‹</Button>
              <Button size="sm" variant="ghost" aria-label={`Mover ${x.name} para a direita`} disabled={i === items.length - 1} onClick={() => move(i, 1)}>›</Button>
              <Button size="sm" variant="ghost" className="ml-auto" aria-label={`Remover ${x.name}`} onClick={() => del.mutate(x.id)}>Remover</Button>
            </div>
          </li>
        ))}</ul>
      )}
    </section>
  );
}

// =================================================================== logs
export function AdminLogs() {
  const [page, setPage] = useState(1), [group, setGroup] = useState('');
  const q = useQuery({ queryKey: ['admin', 'logs', page, group], queryFn: () => api<{ items: { id: string; createdAt: string; actorId: string | null; actorName: string | null; label: string; details: string; requestId: string | null }[]; page: number; pageSize: number; total: number }>(`/admin/logs${qs({ page, pageSize: 25, group: group || undefined })}`) });
  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-3 px-5 pb-3 pt-4"><div><h2 className="text-lg font-bold text-ink">Logs do sistema</h2><p className="text-sm text-muted">Registro imutável de logins, alterações de acesso, atribuições, encerramentos, exportações e consultas a fichas.</p></div><div className="w-full sm:w-[240px]"><Select aria-label="Tipo de registro" value={group} onChange={(e) => { setGroup(e.target.value); setPage(1); }}><option value="">Todos os registros</option><option value="acesso">Módulos e permissões</option></Select></div></div>
      {q.isLoading ? <LoadingRows /> : q.isError ? <ErrorState error={q.error} /> : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-surface-2 text-xs text-muted"><tr>{['Data e hora', 'Usuário', 'Ação realizada', 'Detalhes', 'Requisição'].map((h) => <th key={h} className="px-5 py-2 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {q.data!.items.map((l) => (
                  <tr key={l.id} className="border-t border-line">
                    <td className="num whitespace-nowrap px-5 py-2.5 text-text">{fmtDateTime(l.createdAt)}</td>
                    <td className="px-5 py-2.5"><span className="flex items-center gap-2 text-text"><Avatar name={l.actorName} userId={l.actorId} size={26} />{l.actorName ?? 'Sistema'}</span></td>
                    <td className="px-5 py-2.5 text-ink">{l.label}</td>
                    <td className="px-5 py-2.5 text-muted">{l.details}</td>
                    <td className="num px-5 py-2.5 text-2xs text-faint">{l.requestId?.slice(0, 8)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination noun="registros" page={q.data!.page} pageSize={q.data!.pageSize} total={q.data!.total} onPage={setPage} />
        </>
      )}
    </section>
  );
}

/** Setores da Gestão de Contratos: criar, renomear e excluir (os que têm etapas nos processos só renomeiam). */
function SectorsManager({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const sectors = useSectors();
  const [edit, setEdit] = useState<{ key: string; label: string } | null>(null);
  const [name, setName] = useState('');
  const [deleting, setDeleting] = useState<{ key: string; label: string } | null>(null);
  const done = (msg: string) => { void qc.invalidateQueries({ queryKey: ['contract-sectors'] }); void qc.invalidateQueries({ queryKey: ['admin', 'users'] }); toast({ tone: 'success', message: msg }); };
  const fail = (e: unknown) => toast({ tone: 'error', message: (e as Error).message });
  const create = useMutation({ mutationFn: () => api('/contract-sectors', { method: 'POST', body: { label: name } }), onSuccess: () => { setName(''); done('Setor criado'); }, onError: fail });
  const rename = useMutation({ mutationFn: (x: { key: string; label: string }) => api(`/contract-sectors/${x.key}`, { method: 'PATCH', body: { label: x.label } }), onSuccess: () => { setEdit(null); done('Setor renomeado'); }, onError: fail });
  const del = useMutation({ mutationFn: (key: string) => api(`/contract-sectors/${key}`, { method: 'DELETE' }), onSuccess: () => { setDeleting(null); done('Setor excluído'); }, onError: fail });
  return (
    <Modal open={open} onClose={onClose} title="Setores da Gestão de Contratos" footer={<Button onClick={onClose}>Fechar</Button>}>
      <ul className="divide-y divide-line border border-line">
        {sectors.items.map((x) => (
          <li key={x.key} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
            {edit?.key === x.key ? (
              <form className="flex flex-1 items-center gap-2" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (edit.label.trim().length >= 2) rename.mutate({ key: x.key, label: edit.label.trim() }); }}>
                <Input aria-label={`Novo nome do setor ${x.label}`} autoFocus value={edit.label} onChange={(e) => setEdit({ key: x.key, label: e.target.value })} />
                <Button size="sm" type="submit" variant="primary" loading={rename.isPending}>Salvar</Button>
                <Button size="sm" type="button" onClick={() => setEdit(null)}>Cancelar</Button>
              </form>
            ) : (
              <>
                <span className="min-w-0 flex-1 font-semibold text-ink">{x.label}{x.processSteps && <span className="ml-2 text-xs font-normal text-muted">tem etapas nos processos</span>}</span>
                <Button size="sm" variant="ghost" icon={<Pencil className="h-4 w-4" />} onClick={() => setEdit({ key: x.key, label: x.label })}>Editar</Button>
                <Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4" />} disabled={x.processSteps} title={x.processSteps ? 'Tem etapas nos processos de contrato: pode renomear, não excluir' : undefined} onClick={() => setDeleting(x)}>Excluir</Button>
              </>
            )}
          </li>
        ))}
      </ul>
      <form className="mt-3 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (name.trim().length >= 2) create.mutate(); }}>
        <FormField className="flex-1" label="Novo setor" htmlFor="sec-new"><Input id="sec-new" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Compras" /></FormField>
        <Button type="submit" variant="primary" icon={<Plus className="h-4 w-4" />} disabled={name.trim().length < 2} loading={create.isPending}>Criar</Button>
      </form>
      <Modal open={!!deleting} onClose={() => setDeleting(null)} title={`Excluir o setor ${deleting?.label ?? ''}?`} footer={<><Button onClick={() => setDeleting(null)}>Cancelar</Button><Button variant="danger" loading={del.isPending} onClick={() => deleting && del.mutate(deleting.key)}>Excluir setor</Button></>}>
        <p className="text-sm text-ink">O setor sai do cadastro das pessoas e das escolhas. O que já foi registrado continua no histórico.</p>
      </Modal>
    </Modal>
  );
}

/** Usuário e grupos da pessoa no GLPI: os Dados Planejados leem os chamados atribuídos a ela e aos grupos dela. */
function GlpiLink({ value, onChange }: { value: { user: { id: number; name: string } | null; groups: { id: number; name: string }[] }; onChange: (v: { user: { id: number; name: string } | null; groups: { id: number; name: string }[] }) => void }) {
  const [uq, setUq] = useState('');
  const [gq, setGq] = useState('');
  const [search, setSearch] = useState<{ kind: 'users' | 'groups'; q: string } | null>(null);
  const res = useQuery({ queryKey: ['glpi-lookup', search], enabled: !!search, retry: false, queryFn: () => api<{ items: { id: number; name: string }[]; warning?: string | null }>(`/admin/glpi/${search!.kind}?q=${encodeURIComponent(search!.q)}`) });
  const items = res.data?.items ?? [], warning = res.data?.warning ?? null;
  return (
    <fieldset className="border border-line p-3" aria-label="GLPI">
      <legend className="px-1 text-sm font-semibold text-ink">GLPI (Dados Planejados)</legend>
      <p className="mb-2 text-xs text-muted">Os chamados atribuídos a este usuário ou a estes grupos no GLPI entram nos Dados Planejados e nos avisos dela.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <p className="text-sm font-semibold text-ink">Usuário no GLPI</p>
          {value.user ? (
            <p className="mt-1 flex items-center gap-2 text-sm"><span className="bg-primary-soft px-2 py-1 font-semibold text-primary" data-testid="glpi-user">{value.user.name}</span><button type="button" className="text-xs font-semibold text-danger hover:underline" onClick={() => onChange({ ...value, user: null })}>Tirar</button></p>
          ) : (
            <div className="mt-1 flex gap-1.5">
              <Input onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setSearch({ kind: 'users', q: uq }); } }} aria-label="Buscar usuário no GLPI" placeholder="login, nome ou número (id)" value={uq} onChange={(e) => setUq(e.target.value)} />
              <Button type="button" size="sm" onClick={() => setSearch({ kind: 'users', q: uq })}>Buscar</Button>
            </div>
          )}
        </div>
        <div>
          <p className="text-sm font-semibold text-ink">Grupos no GLPI</p>
          <div className="mt-1 flex flex-wrap gap-1.5">{value.groups.map((g) => <span key={g.id} className="inline-flex items-center gap-1 bg-primary-soft px-2 py-1 text-sm font-semibold text-primary" data-testid="glpi-group">{g.name}<button type="button" aria-label={`Tirar ${g.name}`} className="text-danger" onClick={() => onChange({ ...value, groups: value.groups.filter((x) => x.id !== g.id) })}>×</button></span>)}</div>
          <div className="mt-1 flex gap-1.5">
            <Input onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setSearch({ kind: 'groups', q: gq }); } }} aria-label="Buscar grupo no GLPI" placeholder="nome do grupo" value={gq} onChange={(e) => setGq(e.target.value)} />
            <Button type="button" size="sm" onClick={() => setSearch({ kind: 'groups', q: gq })}>Buscar</Button>
          </div>
        </div>
      </div>
      {search && (res.isLoading ? <p className="mt-2 text-xs text-muted">Buscando no GLPI…</p> : res.isError ? <p className="mt-2 text-xs text-danger" role="alert">{(res.error as Error).message}</p> : (
        <><ul className="mt-2 max-h-40 divide-y divide-line overflow-y-auto border border-line" aria-label={search.kind === 'users' ? 'Usuários do GLPI' : 'Grupos do GLPI'}>
          {!items.length ? <li className="px-2 py-1.5 text-xs text-muted">{search.kind === 'users' ? 'Nada encontrado no GLPI. Tente o login, parte do nome ou o número (id) do usuário no GLPI (aparece no endereço da ficha dele).' : 'Nada encontrado no GLPI.'}</li> : items.map((it) => (
            <li key={it.id}><button type="button" className="w-full px-2 py-1.5 text-left text-sm hover:bg-primary-soft" onClick={() => {
              if (search.kind === 'users') { onChange({ ...value, user: it }); setUq(''); } else if (!value.groups.some((g) => g.id === it.id)) { onChange({ ...value, groups: [...value.groups, it] }); setGq(''); }
              setSearch(null);
            }}>{it.name} <span className="text-xs text-muted">· id {it.id}</span></button></li>
          ))}
        </ul>{warning && <p className="mt-1 text-xs text-warning-text" role="status">{warning}</p>}</>
      ))}
    </fieldset>
  );
}
