/**
 * Cancelar lançamento aprovado: numa ação só, cancela as despesas, estorna os pagamentos e encerra os títulos dele.
 * Diretoria ou Gestão do centro; motivo obrigatório; nada é apagado (sai das telas e dos saldos, fica na auditoria).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, dir: Client, ger: Client, other: Client, t: string, acc: string, A: string;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const stamp = Date.now().toString(36), year = 2075 + (Date.now() % 20), month = `${year}-02`, day = `${month}-10`;
const one = async <T,>(q: ReturnType<typeof sql>) => (await ctx.db.execute(q)).rows[0] as T;
const newLine = async () => (await one<{ id: string }>(sql`with p as (insert into budget_plans(tenant_id,cost_center_id,year,quarter,status) values (${t},${A},${year},1,'aprovado') on conflict (cost_center_id,year,quarter) do update set updated_at=now() returning id)
  insert into budget_lines(tenant_id,plan_id,cost_center_id,account_id,code,what,month,amount_cents,unit_cents,approved_cents,first_approved_cents,status,approval_state,created_by) select ${t},p.id,${A},${acc},${'ORC-C-' + Math.random().toString(36).slice(2, 6)},'Item a cancelar',${month},100000,100000,100000,100000,'aprovado','aprovado',${dir.me.user.id} from p returning id`)).id;
const available = async () => ok(await ger.get(`/budget/movements?year=${year}&quarter=1&costCenterId=${A}`)).json().total.availableCents as number;
const limit = async () => ok(await ger.get(`/budget/movements?year=${year}&quarter=1&costCenterId=${A}`)).json().total.limitCents as number;

beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); t = carlos.me.tenant.id;
  const mk = async (n: string, profile: string, extra: object = {}) => { const email = `lc-${n}-${stamp}@yepnet.test`, u = ok(await carlos.post('/admin/users', { name: `${n} ${stamp}`, email, profile, ...extra }), 201).json(); return login(ctx.app, email, u.temporaryPassword); };
  dir = await mk('dir', 'diretoria', { sectorRole: 'diretoria', sectors: ['financeiro'] }); ger = await mk('ger', 'gerencia', { sectorRole: 'gestao' }); other = await mk('out', 'gerencia', { sectorRole: 'gestao' });
  const code = stamp.slice(-4).toUpperCase(); acc = (await ctx.db.insert(s.budgetAccounts).values({ tenantId: t, code: `ZL-${code}`, name: 'Cancelamento' }).returning())[0]!.id;
  A = (await ctx.db.insert(s.costCenters).values({ tenantId: t, code: `LC${code}`, name: 'Cancelamento A', ownerIds: [ger.me.user.id] }).returning())[0]!.id;
  await ctx.db.insert(s.costCenters).values({ tenantId: t, code: `LO${code}`, name: 'Outro centro', ownerIds: [other.me.user.id] });
});
afterAll(async () => { await ctx.db.execute(sql`update users set active=false where email like ${'lc-%-' + stamp + '@yepnet.test'}`); await ctx.close(); });

describe('cancelar lançamento aprovado', () => {
  it('cancela despesas, estorna pagamentos, encerra títulos e devolve o saldo; fica na auditoria', async () => {
    const before = { available: await available(), limit: await limit() };
    const line = await newLine();
    expect(await limit()).toBe(before.limit + 1000_00);
    for (const v of [100_00, 50_00]) ok(await ger.post('/budget/expenses', { costCenterId: A, accountId: acc, lineId: line, occurredOn: day, description: `Gasto ${v}`, amountCents: v, financeCheck: true, noDocReason: 'Teste de cancelamento sem documento' }), 201);
    ok(await dir.post(`/budget/lines/${line}/payables`, { amountCents: 150_00, competence: month, firstDueOn: day, installments: 2, externalId: `lc-${stamp}` }), 201);
    const payables = (await ctx.db.execute(sql`select id from budget_payables where line_id=${line} order by installment`)).rows as { id: string }[];
    ok(await dir.post(`/budget/payables/${payables[0]!.id}/payments`, { amountCents: 75_00, paidOn: day, idempotencyKey: `lc-pay-${stamp}` }), 201);
    expect((await ger.get(`/budget/lines/${line}`)).json().can.cancel).toBe(true);
    expect((await other.get(`/budget/lines/${line}/cancel`)).statusCode).toBeGreaterThanOrEqual(403);

    const prev = ok(await ger.get(`/budget/lines/${line}/cancel`)).json();
    expect(prev).toMatchObject({ expenses: { count: 2, cents: 150_00 }, payments: { count: 1, cents: 75_00 }, payables: { count: 2 }, blockers: [] });
    expect((await ger.post(`/budget/lines/${line}/cancel`, { reason: 'curto' })).statusCode).toBe(422);
    ok(await ger.post(`/budget/lines/${line}/cancel`, { reason: 'Contrato desistido pela empresa' }));

    expect(await one(sql`select deleted_at is not null as gone, cancel_reason, cancelled_by from budget_lines where id=${line}`)).toEqual({ gone: true, cancel_reason: 'Contrato desistido pela empresa', cancelled_by: ger.me.user.id });
    expect(Number((await one<{ n: string }>(sql`select count(*) n from budget_expenses where line_id=${line} and status='valido'`)).n)).toBe(0);
    expect(Number((await one<{ n: string }>(sql`select count(*) n from budget_payments where line_id=${line} and kind='estorno'`)).n)).toBe(1);
    expect(Number((await one<{ n: string }>(sql`select count(*) n from budget_payables where line_id=${line} and status='aberto'`)).n)).toBe(0);
    expect(await available()).toBe(before.available); expect(await limit()).toBe(before.limit);
    const ev = await one<{ summary: string }>(sql`select summary from budget_events where entity='item' and entity_id=${line} and action='cancelado'`);
    expect(ev.summary).toMatch(/2 despesa\(s\) cancelada\(s\).*1 pagamento\(s\) estornado\(s\).*2 título\(s\) encerrado\(s\)/);
    // sai das telas; repetir não desfaz nada de novo
    expect((await ger.get(`/budget/lines/${line}`)).statusCode).toBe(404);
    expect((await ger.post(`/budget/lines/${line}/cancel`, { reason: 'Contrato desistido pela empresa' })).statusCode).toBe(404);
  });

  it('barra com motivo claro: pedido ao Guardião pendente, compra em andamento, mês fechado', async () => {
    const g = await newLine();
    ok(await ger.post(`/budget/lines/${g}/guardian`, { deltaCents: 10_00, justification: 'Excedente pendente no teste' }), 201);
    const r = await ger.post(`/budget/lines/${g}/cancel`, { reason: 'Tentativa com pedido pendente' });
    expect(r.statusCode).toBe(422); expect(r.body).toMatch(/Guardião/);

    const p = await newLine();
    await ctx.db.insert(s.purchaseRequests).values({ tenantId: t, costCenterId: A, lineId: p, title: 'Compra viva', specification: 'Especificação completa', estimatedCents: 10_00, status: 'aprovado', requestedBy: ger.me.user.id } as typeof s.purchaseRequests.$inferInsert);
    expect((await ger.post(`/budget/lines/${p}/cancel`, { reason: 'Tentativa com compra em andamento' })).body).toMatch(/Compra viva/);

    const c = await newLine();
    await ctx.db.execute(sql`insert into budget_closings(tenant_id, month, status) values (${t}, ${month}, 'fechado') on conflict (tenant_id, month) do update set status='fechado'`);
    try { expect((await dir.post(`/budget/lines/${c}/cancel`, { reason: 'Tentativa com mês fechado' })).body).toMatch(/fechado; reabra/); }
    finally { await ctx.db.execute(sql`update budget_closings set status='aberto' where tenant_id=${t} and month=${month}`); }
    ok(await dir.post(`/budget/lines/${c}/cancel`, { reason: 'Agora com o mês reaberto' }));
  });
});
