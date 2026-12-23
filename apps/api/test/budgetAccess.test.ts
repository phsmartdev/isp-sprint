/** Papéis do orçamento, escopo por centro, segregação, gravação atômica e saldo sob concorrência. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { LEADER_BUDGET_ROUTES } from '@isp/domain';
import * as s from '../src/db/schema';
import { login, makeApp, type Client } from './helpers';
import { routeRegistry } from '../src/http/route';
import { deciders, notifyBudget, reportRecipients } from '../src/services/budgetClosing';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, dir: Client, dir2: Client, ger: Client, sup: Client, t: string, acc: string, acc2: string, A: string, B: string;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const stamp = Date.now().toString(36), note = 'Teste automatizado dos papéis', year = 2031, month = `${year}-02`, day = `${month}-10`;
const one = async <T,>(q: ReturnType<typeof sql>) => (await ctx.db.execute(q)).rows[0] as T;
const rows = () => [{ userId: dir.me.user.id, role: 'diretoria', costCenterIds: [] }, { userId: ger.me.user.id, role: 'gestao', costCenterIds: [A] }, { userId: sup.me.user.id, role: 'lideranca', costCenterIds: [A] }];
const version = async () => ok(await carlos.get('/admin/budget-access')).json().version as number;
const put = async (r: object[], enforce: boolean, v?: number) => carlos.put('/admin/budget-access', { rows: r, enforce, note, version: v ?? await version() });
const line = async (cc: string, account: string, cents: number, x: object = {}) => (await one<{ id: string }>(sql`with p as (insert into budget_plans(tenant_id,cost_center_id,year,quarter,status) values (${t},${cc},${year},1,'aprovado') on conflict (cost_center_id,year,quarter) do update set updated_at=now() returning id)
  insert into budget_lines(tenant_id,plan_id,cost_center_id,account_id,what,month,amount_cents,unit_cents,approved_cents,first_approved_cents,status,approval_state,contracted_cents) select ${t},p.id,${cc},${account},${'Item ' + Math.random().toString(36).slice(2, 8)},${month},${cents},${cents},${cents},${cents},'aprovado','aprovado',${(x as { contracted?: number }).contracted ?? null} from p returning id`)).id;
const spend = (c: Client, cc: string, account: string, amountCents: number, x: object = {}) => c.post('/budget/expenses', { costCenterId: cc, accountId: account, occurredOn: day, description: 'Despesa fictícia', amountCents, financeCheck: true, ...x });

beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); t = carlos.me.tenant.id;
  const mk = async (name: string, profile: string, extra: object = {}) => { const email = `${name}-${stamp}@yepnet.test`, u = ok(await carlos.post('/admin/users', { name: `${name} ${stamp}`, email, profile, ...extra }), 201).json(); return login(ctx.app, email, u.temporaryPassword); };
  const team = (await one<{ id: string }>(sql`insert into teams(tenant_id,name) values (${t},${'Time ' + stamp}) returning id`)).id;
  dir = await mk('dir', 'diretoria', { sectorRole: 'diretoria' }); dir2 = await mk('dirdois', 'diretoria', { sectorRole: 'diretoria' }); ger = await mk('ger', 'gerencia', { sectorRole: 'gestao' }); sup = await mk('sup', 'supervisor', { teamIds: [team], leadTeamIds: [team] });
  const code = stamp.slice(-4).toUpperCase(); [acc, acc2] = (await ctx.db.insert(s.budgetAccounts).values([{ tenantId: t, code: `ZP-${code}-1`, name: 'Papéis um' }, { tenantId: t, code: `ZP-${code}-2`, name: 'Papéis dois' }]).returning()).map((x) => x.id) as [string, string];
  [A, B] = (await ctx.db.insert(s.costCenters).values([{ tenantId: t, code: `PA${code}`, name: 'Papéis A', ownerIds: [ger.me.user.id], executorIds: [sup.me.user.id] }, { tenantId: t, code: `PB${code}`, name: 'Papéis B' }]).returning()).map((x) => x.id) as [string, string];
});
afterAll(async () => { await ctx.db.execute(sql`delete from budget_access where tenant_id=${t}`); await ctx.db.execute(sql`delete from budget_access_settings where tenant_id=${t}`); await ctx.db.execute(sql`update resource_contracts set status='cancelado' where cost_center_id=${A}`); await ctx.close(); });

describe('integridade (vale com ou sem a regra nova)', () => {
  it('a Gerência não decide plano de centro que não vê, e ninguém decide o próprio item', async () => {
    const planOf = async (cc: string) => (await one<{ id: string }>(sql`select id from budget_plans where cost_center_id=${cc} and year=${year}`)).id;
    const b = await line(B, acc, 100_00); await ctx.db.execute(sql`update budget_lines set status='em_aprovacao', approval_state='enviado', approval_stage='gerencia' where id=${b}`);
    expect((await ger.post('/budget/plan/decide', { planId: await planOf(B), decision: 'aprovar' })).statusCode).toBe(403);
    const a = await line(A, acc2, 50_00); await ctx.db.execute(sql`update budget_lines set status='em_aprovacao', approval_state='enviado', approval_stage='gerencia', created_by=${ger.me.user.id} where id=${a}`);
    expect((await ger.post('/budget/plan/decide', { planId: await planOf(A), lineIds: [a], decision: 'aprovar' })).statusCode).toBe(422);
    ok(await dir.post('/budget/plan/decide', { planId: await planOf(A), lineIds: [a], decision: 'aprovar' }));
    await ctx.db.execute(sql`delete from budget_lines where id in (${a},${b})`);
  });

  it('duas despesas ao mesmo tempo não gastam o mesmo saldo; o comprometido sai do disponível e não conta duas vezes', async () => {
    const l = await line(A, acc, 1000_00);
    const rs = await Promise.all([spend(ger, A, acc, 700_00), spend(ger, A, acc, 700_00)]); expect(rs.map((r) => r.statusCode).sort()).toEqual([201, 422]);
    await ctx.db.execute(sql`update budget_lines set contracted_cents=200_00 where id=${l}`);
    // 1000 − 700 − 200 comprometidos = 100 livres; o próprio lançamento pode usar o que contratou
    expect((await spend(ger, A, acc, 150_00)).statusCode).toBe(422); ok(await spend(ger, A, acc, 200_00, { lineId: l }), 201);
    const q = ok(await ger.get(`/budget/quarter?year=${year}&quarter=1`)).json().items.find((x: { costCenter: { id: string } }) => x.costCenter.id === A); expect(q).toMatchObject({ planned: 1000_00, realized: 900_00, committed: 0, available: 100_00 });
  });

  it('se a auditoria falhar, a operação inteira é desfeita', async () => {
    const before = (await one<{ n: number }>(sql`select count(*)::int n from budget_expenses where cost_center_id=${A}`)).n;
    await ctx.db.execute(sql`create or replace function teste_falha_auditoria() returns trigger language plpgsql as $$ begin if new.action = 'budget.expense' then raise exception 'falha simulada'; end if; return new; end $$`); await ctx.db.execute(sql`create trigger teste_falha before insert on audit_logs for each row execute function teste_falha_auditoria()`);
    try { expect((await spend(ger, A, acc, 10_00)).statusCode).toBe(500); } finally { await ctx.db.execute(sql`drop trigger teste_falha on audit_logs`); await ctx.db.execute(sql`drop function teste_falha_auditoria()`); }
    expect((await one<{ n: number }>(sql`select count(*)::int n from budget_expenses where cost_center_id=${A}`)).n).toBe(before);
  });

  it('importar recorrentes duas vezes ao mesmo tempo não duplica', async () => {
    await ctx.db.insert(s.resourceContracts).values({ tenantId: t, kind: 'assinatura', costCenterId: A, accountId: acc, name: `Assinatura ${stamp}`, amountCents: 90_00, period: 'mensal', startOn: '2030-01-01', status: 'ativo' });
    const body = { costCenterId: A, year, quarter: 3 }, rs = (await Promise.all([ger.post('/budget/plan/import-resources', body), ger.post('/budget/plan/import-resources', body)])).map((r) => ok(r).json().created); expect(rs.sort()).toEqual([0, 3]);
  });

  it('consultar não grava: plano, fechamento e estrutura', async () => {
    const count = () => one(sql`select (select count(*)::int from budget_plans) p, (select count(*)::int from budget_closings) c, (select count(*)::int from cost_centers) cc`), before = await count();
    expect(ok(await ger.get(`/budget/plan?year=2044&quarter=2&costCenterId=${A}`)).json()).toMatchObject({ plan: { id: null, status: 'rascunho' }, lines: [] }); expect(ok(await dir.get('/budget/closings/2044-05')).json().closing.status).toBe('aberto'); ok(await dir.get('/budget/structure'));
    expect(await count()).toEqual(before);
  });

  it('mês fechado recusa planejamento, gasto, cancelamento, Guardião e remanejamento', async () => {
    const e = ok(await spend(ger, A, acc, 5_00), 201).json().id; await ctx.db.insert(s.budgetClosings).values({ tenantId: t, month, status: 'fechado' });
    try {
      for (const r of [spend(ger, A, acc, 1_00), ger.post(`/budget/expenses/${e}/cancel`, { reason: 'Lançado errado' }), ger.post('/budget/adjustments', { costCenterId: A, accountId: acc, month, deltaCents: 100, justification: 'Ajuste de teste no mês' }), ger.post('/budget/transfers', { costCenterId: A, fromAccountId: acc, toAccountId: acc2, month, amountCents: 100, justification: 'Remanejamento de teste' }), ger.post('/budget/plan/lines', { costCenterId: A, accountId: acc, what: 'Item no mês fechado', month, amountCents: 100 })]) { const x = await r; expect(x.statusCode).toBe(422); expect(x.json().detail).toMatch(/fechada/); }
    } finally { await ctx.db.delete(s.budgetClosings).where(eq(s.budgetClosings.month, month)); }
  });

  it('Guardião: Administrador não decide, quem pediu não decide, e redução confere o saldo de novo', async () => {
    const a = ok(await ger.post('/budget/adjustments', { costCenterId: A, accountId: acc, month, deltaCents: -90_00, justification: 'Redução pedida no teste' }), 201).json().id;
    expect((await ger.post(`/budget/adjustments/${a}/decide`, { approve: true })).statusCode).toBe(403); ok(await spend(ger, A, acc, 80_00), 201);
    expect((await dir.post(`/budget/adjustments/${a}/decide`, { approve: true })).json().detail).toMatch(/saldo mudou/); ok(await dir.post(`/budget/adjustments/${a}/decide`, { approve: false, note: 'Sem saldo' }));
  });
});

describe('papéis do orçamento', () => {
  it('nasce desligada: gravar papéis sem ativar não muda o acesso de ninguém', async () => {
    const before = ok(await dir2.get('/me')).json().access; ok(await put(rows(), false)); expect(ok(await dir2.get('/me')).json()).toMatchObject({ access: before, budgetRole: null }); ok(await dir2.get('/budget/quarter?year=2031&quarter=1'));
    const g = ok(await carlos.get('/admin/budget-access')).json(); expect(g.enforced).toBe(false); expect(g.people.filter((p: { suggestion: { role: string; doubt: string | null } | null }) => p.suggestion?.role === 'diretoria').every((p: { suggestion: { doubt: string | null } }) => p.suggestion.doubt)).toBe(true);
    expect(g.people.find((p: { id: string }) => p.id === sup.me.user.id).suggestion).toMatchObject({ role: 'lideranca', costCenterIds: [], doubt: 'Está em 2 centros: escolha um.' });
  });

  it('valida: Diretoria única, Liderança com um centro, Gestão com pelo menos um; o banco também recusa', async () => {
    const [d, g, l] = rows() as [object, object, object], two = { userId: dir2.me.user.id, role: 'diretoria', costCenterIds: [] };
    for (const [r, m] of [[[d, two], /Só uma pessoa/], [[g, l], /Indique quem é a Diretoria/], [[d, { ...l, costCenterIds: [A, B] }], /exatamente um/], [[d, { ...g, costCenterIds: [] }], /pelo menos um/], [[d, { ...g, costCenterIds: ['00000000-0000-4000-8000-000000000001'] }], /inexistente/]] as const) { const x = await put([...r], true); expect(x.statusCode).toBe(422); expect(x.json().detail).toMatch(m); }
    await expect(ctx.db.insert(s.budgetAccess).values({ tenantId: t, userId: dir2.me.user.id, role: 'diretoria' })).rejects.toThrow(); await expect(ctx.db.insert(s.budgetAccess).values({ tenantId: t, userId: dir2.me.user.id, role: 'lideranca', costCenterIds: [A, B] })).rejects.toThrow();
    for (const c of [ger, sup]) { const x = await c.put('/admin/budget-access', { rows: [], enforce: false, note, version: 0 }); expect([403, 409]).toContain(x.statusCode); } expect((await sup.get('/admin/budget-access')).statusCode).toBe(403);
  });

  it('a prévia de impacto bate com o que acontece depois de ativar, sem gravar', async () => {
    const v = await version(), p = ok(await carlos.post('/admin/budget-access/impact', { rows: rows(), enforce: true })).json(), by = (id: string) => p.items.find((x: { id: string }) => x.id === id); expect(await version()).toBe(v);
    expect(by(dir2.me.user.id)).toMatchObject({ kind: 'perde', after: { enters: false, centers: 0 } }); expect(by(dir.me.user.id)).toBeUndefined(); expect(p.uncovered.some((c: { id: string }) => c.id === B)).toBe(true);
    ok(await put(rows(), true)); expect((await dir2.get('/budget/quarter?year=2031&quarter=1')).statusCode).toBe(403);
    // quem administra o sistema não ganha acesso ao orçamento por isso, mas continua atribuindo
    expect((await carlos.get('/budget/structure')).statusCode).toBe(403); ok(await carlos.get('/admin/budget-access')); ok(await dir2.get('/contracts'));
  });

  it('Gestão: só os centros atribuídos, sem aprovação final; Diretoria: todos', async () => {
    const seen = (c: Client) => c.get('/budget/quarter?year=2031&quarter=1').then((r) => ok(r).json().items.map((i: { costCenter: { id: string } }) => i.costCenter.id)); expect(await seen(ger)).toEqual([A]); expect(await seen(dir)).toEqual(expect.arrayContaining([A, B]));
    for (const u of [`/budget/plan?year=2031&quarter=1&costCenterId=${B}`, `/budget/central?year=2031&costCenterId=${B}`, `/budget/review?costCenterId=${B}&month=${month}`]) expect((await ger.get(u)).statusCode).toBe(403);
    const b = await line(B, acc, 77_00); expect((await ger.get(`/budget/lines/${b}`)).statusCode).toBe(404); ok(await dir.get(`/budget/lines/${b}`)); expect(JSON.stringify(ok(await ger.get('/budget/events?limit=500')).json())).not.toContain(B);
    expect((await ger.put('/budget/policy', { alertPct: 80, blockPct: 100, reserveMode: 'nenhuma', globalReserveCents: null })).statusCode).toBe(403); expect((await ger.post('/budget/cost-centers', { code: 'XX', name: 'Não pode' })).statusCode).toBe(403); expect((await ger.post('/budget/closings/2031-01/transition', { to: 'fechado' })).statusCode).toBeGreaterThanOrEqual(403);
  });

  it('Liderança: toda rota do orçamento fora da lista é recusada; o que está na lista fica no centro dela', async () => {
    const budget = routeRegistry.filter((r) => r.module === 'orcamento'), id = '00000000-0000-4000-8000-000000000001'; expect(budget.length).toBeGreaterThan(50);
    for (const r of LEADER_BUDGET_ROUTES) expect(budget.some((x) => `${x.method} ${x.url.replace('/api/v1', '')}` === r), r).toBe(true);
    for (const r of budget) { const url = r.url.replace('/api/v1', ''); if (LEADER_BUDGET_ROUTES.includes(`${r.method} ${url}`)) continue; const path = url.replace(/:month/, '2031-01').replace(/:\w+/g, id), x = await (r.method === 'GET' ? sup.get(path) : r.method === 'DELETE' ? sup.del(path) : sup[r.method.toLowerCase() as 'post' | 'put' | 'patch'](path, {})); expect(x.statusCode, `${r.method} ${url}`).toBe(403); }
    for (const u of ['/budget/central?year=2031', '/budget/plan?year=2031&quarter=1&costCenterId=' + A, '/budget/items?year=2031&quarter=1', '/budget/report?year=2031', '/budget/governanca?year=2031', '/budget/closings?year=2031', '/budget/projection?year=2031', '/budget/revisions?year=2031', '/budget/policy', '/intelligence/budget-efficiency?from=2031-01&to=2031-02']) expect((await sup.get(u)).statusCode, u).toBe(403);
    const m = ok(await sup.get(`/budget/movements?year=${year}&quarter=1`)).json(); expect(m.costCenters.map((c: { id: string }) => c.id)).toEqual([A]); expect(m.total.availableCents).toBe(m.total.limitCents - m.total.realizedCents - m.total.committedCents); expect(m.expenses.items.length).toBeGreaterThan(0); expect(JSON.stringify(m)).not.toMatch(/justification|priority|objective|amountCents":\s*null|unitCents/);
    expect((await spend(sup, B, acc, 1_00)).statusCode).toBe(403); ok(await spend(sup, A, acc, 1_00), 201); expect(ok(await sup.get(`/budget/movements?year=${year}&quarter=1&costCenterId=${B}`)).json().accounts).toEqual([]);
    const kinds = new Set(ok(await sup.get('/budget/events?limit=500')).json().items.map((e: { entity: string }) => e.entity)); expect([...kinds].every((k) => ['gasto', 'ativo', 'software', 'contrato', 'assinatura', 'compra'].includes(k as string))).toBe(true);
  });

  it('compras: a Liderança pede e acompanha, mas não registra as conferências; quem pediu também não', async () => {
    const p = ok(await sup.post('/budget/purchases', { costCenterId: A, title: 'Notebook fictício', specification: 'Especificação completa do teste', estimatedCents: 100_00 }), 201).json().id;
    for (const b of [{ financeCheck: true }, { legalReview: true }, { directorSigned: true }, { directorRelease: 'ok por mensagem' }]) expect((await sup.patch(`/budget/purchases/${p}`, b)).statusCode).toBeGreaterThanOrEqual(403);
    ok(await ger.patch(`/budget/purchases/${p}`, { financeCheck: true })); expect((await ger.patch(`/budget/purchases/${p}`, { directorSigned: true })).statusCode).toBe(422); ok(await dir.patch(`/budget/purchases/${p}`, { directorSigned: true })); expect(ok(await sup.get('/budget/purchases?mine=1')).json().items.map((x: { id: string }) => x.id)).toEqual([p]);
  });

  it('avisos e relatório seguem os papéis: ninguém sem papel recebe valores', async () => {
    expect(await deciders(ctx.db, t, 'diretoria')).toEqual([dir.me.user.id]); expect((await deciders(ctx.db, t, 'gerencia', [A])).sort()).toEqual([dir.me.user.id, ger.me.user.id].sort()); expect(await deciders(ctx.db, t, 'gerencia', [B])).toEqual([dir.me.user.id]);
    const rc = await reportRecipients(ctx.db, t); expect(rc.map((r) => r.userId).sort()).toEqual([dir.me.user.id, ger.me.user.id].sort()); expect(rc.find((r) => r.userId === ger.me.user.id)!.costCenterIds).toEqual([A]);
    expect(await notifyBudget(ctx.db, t, [dir2.me.user.id, sup.me.user.id, ger.me.user.id], { event: 'limite_alerta', title: 'Teste', link: '/', key: `x-${stamp}` })).toBe(1);
  });

  it('transferir a Diretoria: vale na requisição seguinte, uma troca por vez, com antes e depois na auditoria', async () => {
    const v = await version(), swap = rows().map((r) => (r.role === 'diretoria' ? { ...r, userId: dir2.me.user.id } : r)); const rs = await Promise.all([put(swap, true, v), put(rows(), true, v)]); expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    ok(await put(swap, true)); expect((await dir.get('/budget/structure')).statusCode).toBe(403); ok(await dir2.get('/budget/structure')); expect((await one<{ n: number }>(sql`select count(*)::int n from budget_access where tenant_id=${t} and role='diretoria'`)).n).toBe(1);
    expect((await carlos.patch(`/admin/users/${dir2.me.user.id}`, { active: false })).json().detail).toMatch(/Diretoria do orçamento/);
    const log = ok(await carlos.get('/admin/logs?module=orcamento&pageSize=3')).json().items[0]; expect(log.details).toMatch(/1 Diretoria, 1 Gestão, 1 Liderança/); expect(log.metadata.director.to).toBe(dir2.me.user.id);
    // a matriz de acesso mostra o papel, não o perfil
    const cell = async (id: string) => ok(await carlos.get(`/admin/access-preview/${id}`)).json().access.orcamento; expect(await cell(dir.me.user.id)).toBe('nenhum'); expect(await cell(sup.me.user.id)).toBe('proprio');
    ok(await put(rows(), false)); ok(await dir.get('/budget/structure'));
  });

  it('TV de sala não recebe papel nem abre orçamento, com a regra ligada', async () => {
    const u = ok(await carlos.post('/admin/users', { name: `Sala ${stamp}`, email: `sala-${stamp}@yepnet.test`, profile: 'relatorios', room: { screens: ['vendas'], alerts: [], message: null, seconds: 30, teamIds: [], showMoney: false } }), 201).json();
    expect(ok(await carlos.get('/admin/budget-access')).json().people.some((p: { id: string }) => p.id === u.id)).toBe(false);
    expect((await put([...rows(), { userId: u.id, role: 'lideranca', costCenterIds: [A] }], true)).statusCode).toBe(422); ok(await put(rows(), true));
    const tv = await login(ctx.app, `sala-${stamp}@yepnet.test`, u.temporaryPassword), me = ok(await tv.get('/me')).json(); expect(me).toMatchObject({ budgetRole: null, room: { screens: ['vendas'] } }); expect(me.access.orcamento).toBe('nenhum'); expect((await tv.get('/budget/movements?year=2031&quarter=1')).statusCode).toBe(403);
    expect((await carlos.patch(`/admin/users/${dir.me.user.id}`, { profile: 'relatorios' })).statusCode).toBe(422);
  });
});
