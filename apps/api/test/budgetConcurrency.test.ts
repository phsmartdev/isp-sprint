/**
 * Fase 6: operações críticas disparadas várias vezes ao mesmo tempo.
 * Em todas, o efeito acontece uma vez só (uma linha, uma reserva, um estorno, uma versão, um registro de auditoria),
 * e os pedidos que perdem a corrida recebem erro claro, nunca 500.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { login, makeApp, type Client } from './helpers';

let rules: object;
let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, dir: Client, ger: Client, t: string, acc: string, A: string, supplier: string;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const stamp = Date.now().toString(36), year = 2051 + (Date.now() % 24) * 2, month = `${year}-02`, day = `${month}-10`, N = 6;
const one = async <T,>(q: ReturnType<typeof sql>) => (await ctx.db.execute(q)).rows[0] as T;
const count = async (q: ReturnType<typeof sql>) => Number((await one<{ n: string }>(q)).n);
const burst = <T,>(f: (i: number) => Promise<T>) => Promise.all(Array.from({ length: N }, (_, i) => f(i)));
const codes = (rs: { statusCode: number }[]) => rs.map((r) => r.statusCode);
const noCrash = (rs: { statusCode: number; body: string }[]) => { for (const r of rs) expect(r.statusCode, r.body).toBeLessThan(500); };
const newLine = async (x: { state?: string; status?: string } = {}) => (await one<{ id: string }>(sql`with p as (insert into budget_plans(tenant_id,cost_center_id,year,quarter,status) values (${t},${A},${year},1,'aprovado') on conflict (cost_center_id,year,quarter) do update set updated_at=now() returning id)
  insert into budget_lines(tenant_id,plan_id,cost_center_id,account_id,what,month,amount_cents,unit_cents,approved_cents,first_approved_cents,status,approval_state,created_by) select ${t},p.id,${A},${acc},${'Item ' + Math.random().toString(36).slice(2, 8)},${month},100000,100000,${x.state ? null : 100000},${x.state ? null : 100000},${x.status ?? 'aprovado'},${x.state ?? 'aprovado'},${ger.me.user.id} from p returning id`)).id;

beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); t = carlos.me.tenant.id;
  const mk = async (n: string, profile: string, extra: object = {}) => { const email = `cc-${n}-${stamp}@yepnet.test`, u = ok(await carlos.post('/admin/users', { name: `${n} ${stamp}`, email, profile, ...extra }), 201).json(); return login(ctx.app, email, u.temporaryPassword); };
  dir = await mk('dir', 'diretoria', { sectorRole: 'diretoria', sectors: ['financeiro'] }); ger = await mk('ger', 'gerencia', { sectorRole: 'gestao' });
  const code = stamp.slice(-4).toUpperCase(); acc = (await ctx.db.insert(s.budgetAccounts).values({ tenantId: t, code: `ZC-${code}`, name: 'Concorrência' }).returning())[0]!.id;
  A = (await ctx.db.insert(s.costCenters).values({ tenantId: t, code: `CC${code}`, name: 'Concorrência A', ownerIds: [ger.me.user.id] }).returning())[0]!.id;
  rules = (await dir.get('/budget/evidence-policy')).json().rules; ok(await dir.put('/budget/evidence-policy', { ...rules, reserva: true }));
  supplier = ok(await ger.post('/budget/suppliers', { name: `Fornecedor Concorrência ${stamp}` }), 201).json().id;
});
afterAll(async () => { await dir.put('/budget/evidence-policy', { ...rules, reserva: false }); await ctx.db.execute(sql`update users set active=false where email like ${'cc-%-' + stamp + '@yepnet.test'}`); await ctx.db.execute(sql`update resource_contracts set status='cancelado' where cost_center_id=${A}`); await ctx.close(); });

describe('concorrência nas operações críticas (fase 6)', () => {
  it('aprovar a mesma compra ao mesmo tempo cria uma reserva só', async () => {
    await newLine();
    const id = ok(await ger.post('/budget/purchases', { costCenterId: A, accountId: acc, supplierId: supplier, title: 'Compra concorrente', specification: 'Especificação completa da compra', estimatedCents: 300_00, neededBy: day }), 201).json().id;
    ok(await ger.patch(`/budget/purchases/${id}`, { financeCheck: true, quotes: [{ supplier: 'Fornecedor', amountCents: 300_00, deliveryDays: 5, note: null, chosen: true }] }));
    const rs = await burst(() => ger.patch(`/budget/purchases/${id}`, { status: 'aprovado' })); noCrash(rs);
    expect(codes(rs)).toContain(200);
    expect(await count(sql`select count(*) n from budget_reservations where purchase_id=${id}`)).toBe(1);
  });

  it('lançar a mesma entrega da compra ao mesmo tempo cria uma despesa só', async () => {
    const id = (await one<{ purchase_id: string }>(sql`select purchase_id from budget_reservations r join purchase_requests p on p.id=r.purchase_id where p.cost_center_id=${A} limit 1`)).purchase_id;
    const same = await burst(() => ger.post(`/budget/purchases/${id}/expense`, { amountCents: 50_00, occurredOn: day, invoiceNumber: 'NF 77', idempotencyKey: `cc-same-${stamp}` })); noCrash(same);
    const other = await burst((i) => ger.post(`/budget/purchases/${id}/expense`, { amountCents: 50_00, occurredOn: day, invoiceNumber: 'NF 77', idempotencyKey: `cc-other-${i}-${stamp}` })); noCrash(other);
    expect(await count(sql`select count(*) n from budget_expenses where purchase_id=${id} and status='valido'`)).toBe(1);
    const it = ok(await ger.get(`/budget/purchases?costCenterId=${A}`)).json().items.find((x: { id: string }) => x.id === id); expect(it.reservation).toMatchObject({ realized: 50_00, open: 250_00 });
  });

  it('despesas avulsas simultâneas não passam do saldo; cancelar ao mesmo tempo cancela uma vez', async () => {
    const free = async () => { const m = ok(await ger.get(`/budget/movements?year=${year}&quarter=1&costCenterId=${A}`)).json(); return m.total.availableCents as number; };
    const before = await free(), each = Math.floor(before / 3) + 1;
    const rs = await burst((i) => ger.post('/budget/expenses', { costCenterId: A, accountId: acc, occurredOn: day, description: `Avulsa ${i}`, amountCents: each, financeCheck: true, noDocReason: 'Teste de concorrência sem documento' })); noCrash(rs);
    expect(rs.filter((r) => r.statusCode === 201).length).toBeLessThanOrEqual(2); expect(await free()).toBeGreaterThanOrEqual(0);
    const id = rs.find((r) => r.statusCode === 201)!.json().id;
    const cancels = await burst(() => ger.post(`/budget/expenses/${id}/cancel`, { reason: 'Lançado errado no teste' })); noCrash(cancels);
    expect(await count(sql`select count(*) n from budget_events where entity_id=${id} and action ilike '%cancel%'`)).toBe(1);
  });

  it('pagamento com a mesma chave ao mesmo tempo grava um; estornar ao mesmo tempo estorna uma vez', async () => {
    const line = await newLine();
    ok(await dir.post(`/budget/lines/${line}/payables`, { amountCents: 200_00, competence: month, firstDueOn: day, externalId: `cc-${stamp}` }), 201);
    const payable = (await one<{ id: string }>(sql`select id from budget_payables where line_id=${line}`)).id;
    const pays = await burst(() => dir.post(`/budget/payables/${payable}/payments`, { amountCents: 200_00, paidOn: day, idempotencyKey: `cc-pay-${stamp}` })); noCrash(pays);
    expect(await count(sql`select count(*) n from budget_payments where payable_id=${payable} and kind='pagamento'`)).toBe(1);
    const pay = (await one<{ id: string }>(sql`select id from budget_payments where payable_id=${payable} and kind='pagamento'`)).id;
    const rev = await burst(() => dir.post(`/budget/payments/${pay}/reverse`, { reason: 'Pago em duplicidade no teste', paidOn: day })); noCrash(rev);
    expect(await count(sql`select count(*) n from budget_payments where reverses_id=${pay}`)).toBe(1);
  });

  it('decidir o mesmo excedente ao mesmo tempo aplica uma vez', async () => {
    const line = await newLine();
    // reserva própria do teste (outros testes mudam a política do tenant); restaurada no fim
    const pol = await one<{ reserve_mode: string } | undefined>(sql`select reserve_mode from budget_policies where tenant_id=${t}`);
    await ctx.db.execute(sql`update budget_policies set reserve_mode='centro' where tenant_id=${t}`); await ctx.db.execute(sql`update cost_centers set guardian_reserve_cents=100000 where id=${A}`);
    try {
    const adj = ok(await ger.post(`/budget/lines/${line}/guardian`, { deltaCents: 10_00, justification: 'Excedente para teste de concorrência' }), 201).json().id as string;
    const rs = await burst(() => dir.post(`/budget/guardian/${adj}/decide`, { decision: 'aprovar' })); noCrash(rs);
    expect(rs.filter((r) => r.statusCode === 200).length).toBe(1);
    expect(await count(sql`select count(*) n from budget_events where entity_id in (${adj}, ${line}) and action='guardiao_aprovado'`)).toBe(1);
    } finally { if (pol) await ctx.db.execute(sql`update budget_policies set reserve_mode=${pol.reserve_mode} where tenant_id=${t}`); }
  });

  it('decidir o mesmo lançamento ao mesmo tempo registra uma decisão', async () => {
    const line = await newLine({ state: 'enviado', status: 'em_aprovacao' });
    const rs = await burst(() => dir.post('/budget/decisions', { items: [{ lineId: line, decision: 'aprovar' }] })); noCrash(rs);
    expect(rs.map((r) => r.json().decided.length).reduce((a: number, b: number) => a + b, 0)).toBe(1);
    expect(await count(sql`select count(*) n from budget_events where entity_id=${line} and action='aprovar'`)).toBe(1);
    expect(await one(sql`select status, approval_state from budget_lines where id=${line}`)).toEqual({ status: 'aprovado', approval_state: 'aprovado' });
  });

  it('fechar o mesmo mês ao mesmo tempo grava uma versão', async () => {
    const M = `${year}-07`;
    ok(await carlos.post(`/budget/closings/${M}/transition`, { to: 'em_conferencia' })); ok(await carlos.post(`/budget/closings/${M}/transition`, { to: 'aguardando_validacao' }));
    const rs = await burst(() => dir.post(`/budget/closings/${M}/transition`, { to: 'fechado' })); noCrash(rs);
    expect(rs.filter((r) => r.statusCode === 200).length).toBe(1);
    expect(await count(sql`select count(*) n from budget_closing_versions v join budget_closings c on c.id=v.closing_id where c.tenant_id=${t} and c.month=${M}`)).toBe(1);
  });
});
