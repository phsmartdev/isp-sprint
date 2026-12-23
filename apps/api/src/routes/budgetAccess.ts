/**
 * Papéis do orçamento: quem é a Diretoria (uma pessoa), a Gestão e a Liderança, e de quais centros. Fica em Configurações
 * porque quem administra o sistema atribui, sem ganhar acesso ao orçamento por isso. A regra só vale depois de ativada.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ROOM_PROFILE, BUDGET_ACCESS_ROLES, budgetAccessErrors, type BudgetAccessRow, type BudgetGrant } from '@isp/domain';
import { atomicWrites, defineRoute } from '../http/route';
import { AppError, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { authOf, loadSnapshot, type Snapshot } from '../services/accessGovernance';
import { decidesStages, effectiveCostCenters, eventBy, inCostCenter, roleInCenter, seesCostCenter } from '../services/budget';

const ADMIN = { module: 'configuracoes' as const, min: 'total' as const, tag: 'Administração' };
const Row = z.object({ userId: z.string().uuid(), role: z.enum(BUDGET_ACCESS_ROLES), costCenterIds: z.array(z.string().uuid()).max(300).transform((x) => [...new Set(x)]), canConfigure: z.boolean().default(false) });
const Rows = z.array(Row).max(500);

/** Desativar ou excluir a Diretoria do orçamento deixaria os centros sem aprovação final: transfira antes. */
export async function assertNotBudgetDirector(db: DbOrTx, tenantId: string, userId: string) {
  const [r] = await db.select({ role: s.budgetAccess.role }).from(s.budgetAccess).innerJoin(s.budgetAccessSettings, eq(s.budgetAccessSettings.tenantId, s.budgetAccess.tenantId)).where(and(eq(s.budgetAccess.tenantId, tenantId), eq(s.budgetAccess.userId, userId), eq(s.budgetAccess.role, 'diretoria'), sql`${s.budgetAccessSettings.enforcedAt} is not null`)).limit(1);
  if (r) throw unprocessable('Esta pessoa é a Diretoria do orçamento. Indique outra em Módulos e liberação → Recursos e Orçamento antes de desativar ou excluir.');
}

type Center = Awaited<ReturnType<typeof effectiveCostCenters>>[number];
/** O que a pessoa pode no orçamento, pela decisão real da sessão. */
function powerOf(a: AuthContext, centers: Center[]) {
  const enters = a.access.orcamento !== 'nenhum', seen = enters ? centers.filter((c) => seesCostCenter(a, c)) : [];
  return { enters, centers: seen.length, centerIds: seen.map((c) => c.id), plans: seen.some((c) => c.kind !== 'area' && (a.access.orcamento === 'total' || roleInCenter(a, c) === 'dono')), decides: enters ? decidesStages(a) : [] };
}
type Power = ReturnType<typeof powerOf>;
const stateOf = async (db: DbOrTx, tenantId: string) => {
  const [snap, centers, [cfg], rows] = await Promise.all([loadSnapshot(db, tenantId), effectiveCostCenters(db, tenantId), db.select().from(s.budgetAccessSettings).where(eq(s.budgetAccessSettings.tenantId, tenantId)), db.select().from(s.budgetAccess).where(eq(s.budgetAccess.tenantId, tenantId)).orderBy(asc(s.budgetAccess.role))]);
  return { snap, centers: centers.filter((c) => c.active), enforced: !!cfg?.enforcedAt, enforcedAt: cfg?.enforcedAt ?? null, version: cfg?.version ?? 0, rows: rows.map((r) => ({ userId: r.userId, role: r.role as BudgetAccessRow['role'], costCenterIds: r.costCenterIds, canConfigure: r.canConfigure })) };
};
/** TV de sala (perfil Relatórios) não recebe papel no orçamento. */
const isRoom = (snap: Snapshot, id: string) => !!snap.roles.get(id)?.some((r) => r.key === ROOM_PROFILE);
const withRule = (snap: Snapshot, rows: BudgetAccessRow[]): Snapshot => ({ ...snap, budget: new Map(rows.map(({ userId, ...g }) => [userId, g as BudgetGrant])) });

export const budgetAccessRoutes = atomicWrites([
  defineRoute({
    method: 'GET', url: '/admin/budget-access', summary: 'Papéis do orçamento: situação da regra, pessoas com o acesso de hoje, papéis atribuídos e uma sugestão pelos perfis (nada é atribuído sozinho)', ...ADMIN,
    handler: async ({ app, auth }) => {
      const st = await stateOf(app.db, auth.tenantId), leaf = st.centers.filter((c) => c.kind !== 'area');
      const people = st.snap.people.filter((p) => !p.service && !isRoom(st.snap, p.userId)).map((p) => {
        const a = authOf(st.snap, p), today = powerOf(a, st.centers), mine = leaf.filter((c) => inCostCenter(c, p.userId)).map((c) => c.id), own = leaf.filter((c) => c.directBudgetMembers.includes(p.userId)).map((c) => c.id);
        // sugestão a partir dos perfis; o que não dá para decidir sozinho vem com o motivo
        const s0: { role: BudgetAccessRow['role']; costCenterIds: string[]; doubt: string | null } | null = a.profiles.includes('diretoria') ? { role: 'diretoria', costCenterIds: [], doubt: null } : a.profiles.includes('gerencia') ? { role: 'gestao', costCenterIds: mine, doubt: mine.length ? null : 'Não está em nenhum centro de custo.' }
          : a.profiles.includes('supervisor') ? { role: 'lideranca', costCenterIds: own.length === 1 ? own : [], doubt: own.length === 1 ? null : own.length ? `Está em ${own.length} centros: escolha um.` : 'Não está em nenhum centro de custo.' } : null;
        return { id: p.userId, name: p.name, jobTitle: p.jobTitle, profiles: a.profiles, today: { enters: today.enters, centers: today.centers, plans: today.plans, decides: today.decides }, suggestion: s0 };
      });
      const directors = people.filter((p) => p.suggestion?.role === 'diretoria');
      if (directors.length > 1) for (const p of directors) p.suggestion = { role: 'diretoria', costCenterIds: [], doubt: `${directors.length} pessoas têm perfil Diretoria: só uma pode ser a do orçamento.` };
      return { enforced: st.enforced, enforcedAt: st.enforcedAt, version: st.version, rows: st.rows.filter((r) => st.snap.people.some((p) => p.userId === r.userId)), people, centers: st.centers.map((c) => ({ id: c.id, code: c.code, name: c.name, kind: c.kind, parentId: c.parentId })) };
    },
  }),
  defineRoute({
    method: 'POST', url: '/admin/budget-access/impact', summary: 'Prévia: o que cada pessoa ganha ou perde no orçamento com estes papéis. Não grava nada', ...ADMIN, body: z.object({ rows: Rows, enforce: z.boolean() }),
    handler: async ({ app, auth, body }) => {
      const st = await stateOf(app.db, auth.tenantId), errors = budgetAccessErrors(body.rows, st.centers, body.enforce);
      const next: Snapshot = body.enforce ? withRule(st.snap, body.rows) : { ...st.snap, budget: null }, items: { id: string; name: string; service: boolean; before: Power; after: Power; kind: 'perde' | 'ganha' | 'muda' }[] = [];
      for (const p of st.snap.people) {
        const before = powerOf(authOf(st.snap, p), st.centers), after = powerOf(authOf(next, p), st.centers), score = (x: Power) => [x.enters, x.plans, x.decides.length].map(Number);
        const lost = before.centerIds.some((c) => !after.centerIds.includes(c)) || score(before).some((v, i) => v > score(after)[i]!), won = after.centerIds.some((c) => !before.centerIds.includes(c)) || score(after).some((v, i) => v > score(before)[i]!);
        if (lost || won) items.push({ id: p.userId, name: p.name, service: p.service, before, after, kind: lost && won ? 'muda' : lost ? 'perde' : 'ganha' });
      }
      const uncovered = st.centers.filter((c) => c.kind !== 'area' && !body.rows.some((r) => r.role === 'gestao' && r.costCenterIds.includes(c.id))).map((c) => ({ id: c.id, code: c.code, name: c.name }));
      const slim = ({ enters, centers, plans, decides }: Power) => ({ enters, centers, plans, decides });
      return { errors, evaluated: st.snap.people.length, items: items.map((i) => ({ ...i, before: slim(i.before), after: slim(i.after) })), uncovered: body.enforce ? uncovered : [] };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/budget-access', summary: 'Grava os papéis do orçamento e liga ou desliga a regra. Troca de Diretoria numa operação só: nunca ficam duas nem nenhuma', ...ADMIN,
    body: z.object({ rows: Rows, enforce: z.boolean(), version: z.number().int().min(0), note: z.string().trim().min(10, 'Explique o motivo (pelo menos 10 caracteres).').max(500) }),
    handler: async ({ app, auth, body, req }) => {
      const db = app.db, t = auth.tenantId;
      await db.execute(sql`select pg_advisory_xact_lock(hashtext(${`politicas:${t}`}))`);
      const [cur] = await db.select().from(s.budgetAccessSettings).where(eq(s.budgetAccessSettings.tenantId, t)).for('update');
      if ((cur?.version ?? 0) !== body.version) throw new AppError(409, 'Configuração desatualizada', 'Outra pessoa mudou os papéis do orçamento enquanto você editava. Atualize a tela e confira.');
      const centers = (await effectiveCostCenters(db, t)).filter((c) => c.active), errors = budgetAccessErrors(body.rows, centers, body.enforce);
      if (errors.length) throw unprocessable(errors[0]!);
      const users = await db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(and(eq(s.users.tenantId, t), eq(s.users.active, true), eq(s.users.service, false))), name = new Map(users.map((u) => [u.id, u.name]));
      if (body.rows.some((r) => !name.has(r.userId))) throw unprocessable('Há pessoa inativa ou de fora da empresa na lista.');
      const [tv] = body.rows.length ? await db.select({ id: s.users.id, name: s.users.name }).from(s.userRoles).innerJoin(s.roles, and(eq(s.roles.id, s.userRoles.roleId), eq(s.roles.key, ROOM_PROFILE))).innerJoin(s.users, eq(s.users.id, s.userRoles.userId)).where(inArray(s.users.id, body.rows.map((r) => r.userId))).limit(1) : [];
      if (tv) throw unprocessable(`${tv.name} é TV de sala (perfil Relatórios) e não recebe papel no orçamento.`);
      const before = await db.select({ userId: s.budgetAccess.userId, role: s.budgetAccess.role, costCenterIds: s.budgetAccess.costCenterIds, canConfigure: s.budgetAccess.canConfigure }).from(s.budgetAccess).where(eq(s.budgetAccess.tenantId, t));
      await db.delete(s.budgetAccess).where(eq(s.budgetAccess.tenantId, t));
      if (body.rows.length) await db.insert(s.budgetAccess).values(body.rows.map((r) => ({ tenantId: t, ...r, grantedBy: auth.userId })));
      const was = !!cur?.enforcedAt, now = new Date(), state = { enforcedAt: body.enforce ? (was ? cur!.enforcedAt : now) : null, enforcedBy: body.enforce ? (was ? cur!.enforcedBy : auth.userId) : null, version: body.version + 1, updatedAt: now };
      await db.insert(s.budgetAccessSettings).values({ tenantId: t, ...state }).onConflictDoUpdate({ target: s.budgetAccessSettings.tenantId, set: state });
      const director = (rows: { userId: string; role: string }[]) => rows.find((r) => r.role === 'diretoria')?.userId ?? null, from = director(before), to = director(body.rows);
      const what = [was !== body.enforce && (body.enforce ? 'regra própria ativada' : 'regra própria desligada (valem os perfis do sistema)'), from !== to && `Diretoria: ${from ? name.get(from) ?? 'cadastro inativo' : 'ninguém'} → ${to ? name.get(to) : 'ninguém'}`].filter(Boolean).join('; ');
      await db.insert(s.budgetEvents).values({ tenantId: t, entity: 'acesso', action: was !== body.enforce ? (body.enforce ? 'ativado' : 'desligado') : 'alterado', summary: `Papéis do orçamento: ${what || 'atribuições alteradas'}. Motivo: ${body.note}`.slice(0, 1000), data: { before: { enforced: was, rows: before }, after: { enforced: body.enforce, rows: body.rows }, note: body.note }, ...eventBy(auth) });
      await audit(db, req, { action: 'budget.access', entityType: 'module', entityId: 'orcamento', metadata: { from: { enforced: was, rows: before }, to: { enforced: body.enforce, rows: body.rows }, director: { from, to }, note: body.note } });
      return { version: body.version + 1, enforced: body.enforce };
    },
  }),
]);
