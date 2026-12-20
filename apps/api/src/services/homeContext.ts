
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { HOME_MODELS, chooseHome, featureOn, atLeast, LEVEL_RANK, type HomeModel, type Module, type AccessLevel } from '@isp/domain';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import type { Snapshot } from './cs';
import { forbidden } from '../http/errors';

/** The home selection is presentation only; data is always bounded by both security levels. */
export function homeLevel(auth: AuthContext, module: Module): AccessLevel {
  const a = auth.access.inicio ?? 'nenhum', b = auth.access[module] ?? 'nenhum';
  return LEVEL_RANK[a] < LEVEL_RANK[b] ? a : b;
}
const enabled = (a: AuthContext, m: Module) => atLeast(homeLevel(a, m), 'proprio');
const feature = (a: AuthContext, f: Parameters<typeof featureOn>[0]) => featureOn(f, a.modules, a.disabledFeatures, a.access);
function ownerIds(a: AuthContext, m: Module) {
  const l = homeLevel(a, m);
  return l === 'total' ? null : l === 'equipe' ? a.teamMemberIds : l === 'proprio' ? [a.userId] : [];
}
export async function homeContext(db: DbOrTx, a: AuthContext) {
  const [u] = await db.select({ primaryHome: s.users.primaryHome, isCsm: s.users.isCsm }).from(s.users).where(and(eq(s.users.tenantId, a.tenantId), eq(s.users.id, a.userId))).limit(1);
  const teams = a.teamIds.length ? await db.select({ model: s.teams.homeModel }).from(s.teams).where(and(eq(s.teams.tenantId, a.tenantId), inArray(s.teams.id, a.teamIds), eq(s.teams.active, true), isNull(s.teams.deletedAt))) : [];
  const configured = new Set(teams.map(t => t.model).filter(Boolean));
  const broad = a.profiles.some(p => p === 'administrador' || p === 'diretoria');
  const access = {
    comercial: enabled(a, 'oportunidades') && feature(a, 'crm.oportunidades'),
    abm: enabled(a, 'clientes') && feature(a, 'marketing.abm'),
    sprint: enabled(a, 'campanhas') && feature(a, 'marketing.quadro'),
    cs: enabled(a, 'clientes') && feature(a, 'crm.sucesso_cliente'),
    agenda: enabled(a, 'atividades') && feature(a, 'crm.atividades'),
  };
  const allowed = (m: HomeModel) => m === 'geral' || (m === 'comercial' ? access.comercial : m === 'marketing' ? access.abm || access.sprint : access.cs);
  const models = HOME_MODELS.filter(m => allowed(m) && (m === 'geral' || broad || configured.has(m) || (!configured.size && (m === 'comercial' || (m === 'sucesso_cliente' && u?.isCsm)))));
  // Preserve the old home for unmapped users only when commercial data is actually authorized.
  const filtered = models.filter(m => m !== 'geral' || broad || configured.has('geral') || models.length === 1);
  const available = atLeast(a.access.inicio, 'proprio') ? filtered : [];
  const inherited = available.filter(m => configured.has(m));
  const primary = u?.primaryHome && available.includes(u.primaryHome as HomeModel) ? u.primaryHome as HomeModel : chooseHome(inherited.length ? inherited : available, null, !!u?.isCsm);
  return { primary, available, isCsm: !!u?.isCsm, access, finance: a.actions.ver_financeiro, scopes: { comercial: homeLevel(a, 'oportunidades'), abm: homeLevel(a, 'clientes'), sprint: homeLevel(a, 'campanhas'), sucesso_cliente: homeLevel(a, 'clientes'), geral: homeLevel(a, 'atividades') } };
}

export async function areaHome(db: DbOrTx, a: AuthContext, model: 'marketing' | 'sucesso_cliente' | 'geral') {
  const ctx = await homeContext(db, a);
  if (!ctx.available.includes(model)) throw forbidden('Esta Home não está disponível para o seu usuário.');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: a.timezone }).format(new Date());
  if (model === 'marketing') {
    const abmOwners = ownerIds(a, 'clientes'), sprintOwners = ownerIds(a, 'campanhas');
    const abmScope = and(eq(s.abmAccounts.tenantId, a.tenantId), eq(s.contacts.tenantId, a.tenantId), isNull(s.contacts.deletedAt), abmOwners ? inArray(s.abmAccounts.ownerId, abmOwners) : undefined);
    const [counts, upcoming, sprintRows] = await Promise.all([
      ctx.access.abm ? db.select({ status: s.abmAccounts.status, count: sql<number>`count(*)::int` }).from(s.abmAccounts).innerJoin(s.contacts, eq(s.contacts.id, s.abmAccounts.contactId)).where(abmScope).groupBy(s.abmAccounts.status) : Promise.resolve([]),
      ctx.access.abm ? db.select({ id: s.abmAccounts.id, name: s.contacts.name, step: s.abmAccounts.nextStep, date: s.abmAccounts.nextStepOn }).from(s.abmAccounts).innerJoin(s.contacts, eq(s.contacts.id, s.abmAccounts.contactId)).where(and(abmScope, isNotNull(s.abmAccounts.nextStepOn), sql`${s.abmAccounts.status} not in ('pausada','encerrada')`)).orderBy(asc(s.abmAccounts.nextStepOn)).limit(8) : Promise.resolve([]),
      ctx.access.sprint ? db.select({ id: s.mktSprints.id, name: s.mktSprints.name, endOn: s.mktSprints.endOn }).from(s.mktSprints).where(and(eq(s.mktSprints.tenantId, a.tenantId), eq(s.mktSprints.status, 'aberta'))).limit(1) : Promise.resolve([]),
    ]);
    const sprint = sprintRows[0] ?? null;
    const cards = sprint ? await db.select({ id: s.mktCards.id, title: s.mktCards.title, column: s.mktCards.column, date: s.mktCards.dueOn, ownerId: s.mktCards.ownerId }).from(s.mktCards).where(and(eq(s.mktCards.tenantId, a.tenantId), isNull(s.mktCards.archivedAt), eq(s.mktCards.sprintId, sprint.id), sprintOwners ? inArray(s.mktCards.ownerId, sprintOwners) : undefined)).orderBy(asc(s.mktCards.dueOn)) : [];
    return { model, abm: ctx.access.abm ? { counts, upcoming } : null, sprint: ctx.access.sprint ? { current: sprint, total: cards.length, done: cards.filter(c => c.column === 'concluido').length, late: cards.filter(c => c.column !== 'concluido' && c.date && c.date < today).length, tasks: cards.filter(c => c.column !== 'concluido').slice(0, 8) } : null, traffic: null, newsletter: null };
  }
  if (model === 'sucesso_cliente') {
    const owners = ownerIds(a, 'clientes');
    const rows = await db.select({ id: s.csAccounts.contactId, name: s.contacts.name, csmId: s.csAccounts.csmId, snapshot: s.csAccounts.snapshot }).from(s.csAccounts).innerJoin(s.contacts, eq(s.contacts.id, s.csAccounts.contactId)).where(and(eq(s.csAccounts.tenantId, a.tenantId), eq(s.contacts.tenantId, a.tenantId), isNull(s.contacts.deletedAt), owners ? inArray(s.csAccounts.csmId, owners) : undefined));
    const ids = rows.map(r => r.id);
    const [stakeholders, surveys] = await Promise.all([
      ids.length ? db.select({ id: s.accountStakeholders.contactId, stance: s.accountStakeholders.stance, strength: s.accountStakeholders.relationshipStrength }).from(s.accountStakeholders).where(and(eq(s.accountStakeholders.tenantId, a.tenantId), inArray(s.accountStakeholders.contactId, ids), eq(s.accountStakeholders.active, true))) : Promise.resolve([]),
      ids.length ? db.selectDistinctOn([s.csSurveys.contactId], { id: s.csSurveys.contactId, score: s.csSurveys.score, scale: s.csSurveys.scale }).from(s.csSurveys).where(and(eq(s.csSurveys.tenantId, a.tenantId), inArray(s.csSurveys.contactId, ids), eq(s.csSurveys.kind, 'nps'))).orderBy(asc(s.csSurveys.contactId), desc(s.csSurveys.respondedAt), desc(s.csSurveys.createdAt)) : Promise.resolve([]),
    ]);
    const stake = new Map<string, { id: string; stance: string; strength: string }[]>();
    for (const x of stakeholders) { const list = stake.get(x.id) ?? []; list.push(x); stake.set(x.id, list); }
    const nps = new Map<string, number | null>(surveys.map(x => [x.id, x.scale === 10 ? x.score : null] as const));
    const dto = rows.map(r => {
      const snap = r.snapshot as Snapshot | null;
      const contracts = snap?.contracts?.filter(c => ['implantacao','vigente','renovacao','reajuste'].includes(c.stage)) ?? [];
      const consumption = snap?.provisioned;
      const people = stake.get(r.id) ?? [];
      const stakeholderStatus = people.some(x => ['resistente','opositor'].includes(x.stance)) ? 'Em risco' : people.some(x => ['fraco','inexistente'].includes(x.strength)) ? 'Em atenção' : people.some(x => ['defensor','favoravel'].includes(x.stance)) ? 'Alinhados' : people.length ? 'Acompanhar' : 'Sem avaliação';
      return { id: r.id, name: r.name, csmId: r.csmId, contracts: contracts.length, health: snap?.health?.score ?? null, risk: snap?.effective?.level ?? null, renewal: snap?.daysToEnd ?? null, next: snap?.nextContactAt ?? null, late: snap?.overdueFollowUpDays ?? 0, consumption: consumption?.totalCents && a.actions.ver_financeiro ? 100 * consumption.consumedCents / consumption.totalCents : null, stakeholderStatus, nps: nps.get(r.id) ?? null, acvCents: a.actions.ver_financeiro && snap ? contracts.reduce((sum, c) => sum + c.acvCents, 0) : null };
    });
    const mine = ctx.isCsm ? dto.filter(r => r.csmId === a.userId) : dto;
    const summarize = (list: typeof dto) => ({ accounts: list.length, contracts: list.reduce((sum,r) => sum + r.contracts, 0), health: list.some(r => r.health !== null) ? Math.round(list.reduce((sum,r) => sum + (r.health ?? 0), 0) / list.filter(r => r.health !== null).length) : null, critical: list.filter(r => r.risk === 'critica' || (r.health !== null && r.health < 50)).length, renewals: list.filter(r => r.renewal !== null && r.renewal >= 0 && r.renewal <= 30).length, late: list.filter(r => r.late > 0).length, acvCents: a.actions.ver_financeiro && list.every(r => r.acvCents !== null) ? list.reduce((sum, r) => sum + (r.acvCents ?? 0), 0) : null });
    const priorities = ctx.access.agenda && mine.length ? await db.select({ id: s.activities.id, title: s.activities.title, date: s.activities.dueAt, contactId: s.activities.contactId }).from(s.activities).where(and(eq(s.activities.tenantId, a.tenantId), eq(s.activities.ownerId, a.userId), inArray(s.activities.contactId, mine.map(r => r.id)), isNotNull(s.activities.csKind), isNull(s.activities.completedAt), isNull(s.activities.deletedAt), sql`(${s.activities.dueAt} at time zone ${a.timezone})::date <= ${today}::date`)).orderBy(asc(s.activities.dueAt)).limit(8) : [];
    return { model, mine: summarize(mine), overall: ctx.isCsm && atLeast(homeLevel(a, 'clientes'), 'equipe') ? summarize(dto) : null, accounts: mine.sort((x,y) => Number(y.risk === 'critica') - Number(x.risk === 'critica') || y.late - x.late || (x.health ?? 101) - (y.health ?? 101)).slice(0, 30), priorities };
  }
  const tasks = ctx.access.agenda ? await db.select({ id: s.activities.id, title: s.activities.title, date: s.activities.dueAt, contactId: s.activities.contactId }).from(s.activities).where(and(eq(s.activities.tenantId, a.tenantId), eq(s.activities.ownerId, a.userId), isNull(s.activities.deletedAt), isNull(s.activities.completedAt))).orderBy(asc(s.activities.dueAt)).limit(10) : [];
  return { model, tasks };
}
