/** Fase 3: a compra aprovada reserva o saldo, a despesa nasce da compra, a última entrega libera o resto; nota e envio repetidos. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { availableFor } from '../src/services/budget';
import { login, makeApp, type Client } from './helpers';

let before: Record<string, unknown>, dir: Client, ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, ger: Client, sup: Client, t: string, acc: string, A: string, supplier: string;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const stamp = Date.now().toString(36), year = 2033, month = `${year}-02`, day = `${month}-10`;
const one = async <T,>(q: ReturnType<typeof sql>) => (await ctx.db.execute(q)).rows[0] as T;
const free = () => availableFor(ctx.db, t, A, acc, year, 1);
const quote = (c: number) => [{ supplier: 'Fornecedor Fictício', amountCents: c, deliveryDays: 5, note: null, chosen: true }];
const buy = async (cents: number, extra: object = {}) => ok(await ger.post('/budget/purchases', { costCenterId: A, title: `Compra fictícia ${cents}`, specification: 'Materiais fictícios para o teste de reserva', kind: 'consumo', estimatedCents: cents, neededBy: day, ...extra }), 201).json().id as string;
const item = async (id: string) => ok(await ger.get(`/budget/purchases?costCenterId=${A}`)).json().items.find((x: { id: string }) => x.id === id);

beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); t = carlos.me.tenant.id;
  const mk = async (n: string, profile: string, extra: object = {}) => { const email = `rs-${n}-${stamp}@yepnet.test`, u = ok(await carlos.post('/admin/users', { name: `${n} ${stamp}`, email, profile, ...extra }), 201).json(); return login(ctx.app, email, u.temporaryPassword); };
  const team = (await one<{ id: string }>(sql`insert into teams(tenant_id,name) values (${t},${'Time rs ' + stamp}) returning id`)).id;
  ger = await mk('ger', 'gerencia', { sectorRole: 'gestao' }); sup = await mk('sup', 'supervisor', { teamIds: [team], leadTeamIds: [team] });
  const code = stamp.slice(-4).toUpperCase(); acc = (await ctx.db.insert(s.budgetAccounts).values({ tenantId: t, code: `ZR-${code}`, name: 'Reservas' }).returning())[0]!.id;
  A = (await ctx.db.insert(s.costCenters).values({ tenantId: t, code: `RA${code}`, name: 'Reservas A', ownerIds: [ger.me.user.id], executorIds: [sup.me.user.id] }).returning())[0]!.id;
  await ctx.db.execute(sql`with p as (insert into budget_plans(tenant_id,cost_center_id,year,quarter,status) values (${t},${A},${year},1,'aprovado') returning id)
    insert into budget_lines(tenant_id,plan_id,cost_center_id,account_id,what,month,amount_cents,unit_cents,approved_cents,first_approved_cents,status,approval_state) select ${t},p.id,${A},${acc},'Materiais fictícios',${month},1000000,1000000,1000000,1000000,'aprovado','aprovado' from p`);
  dir = await mk('dir', 'diretoria', { sectorRole: 'diretoria' }); before = (await dir.get('/budget/evidence-policy')).json().rules;
  ok(await dir.put('/budget/evidence-policy', { ...before, reserva: true }));
  supplier = ok(await ger.post('/budget/suppliers', { name: `Fornecedor Fictício ${stamp}` }), 201).json().id;
});
afterAll(async () => { await dir.put('/budget/evidence-policy', { ...before, reserva: false }); await ctx.close(); });

describe('reserva da compra', () => {
  it('aprovar sem conta é recusado; com conta, reserva o valor escolhido e tira do disponível', async () => {
    expect(await free()).toBe(10_000_00);
    const id = await buy(5000_00); ok(await ger.patch(`/budget/purchases/${id}`, { financeCheck: true, quotes: quote(4000_00) }));
    const no = await ger.patch(`/budget/purchases/${id}`, { status: 'aprovado' }); expect(no.statusCode).toBe(422); expect(no.body).toMatch(/conta do orçamento/);
    ok(await ger.patch(`/budget/purchases/${id}`, { status: 'aprovado', accountId: acc, supplierId: supplier }));
    expect((await item(id)).reservation).toMatchObject({ status: 'ativa', reserved: 4000_00, realized: 0, open: 4000_00 }); expect(await free()).toBe(6000_00);
    // sem saldo para outra compra grande: não reserva nem aprova
    const big = await buy(7000_00, { accountId: acc }); ok(await ger.patch(`/budget/purchases/${big}`, { financeCheck: true, quotes: quote(7000_00) }));
    const r = await ger.patch(`/budget/purchases/${big}`, { status: 'aprovado' }); expect(r.statusCode).toBe(422); expect(r.body).toMatch(/Sem saldo para reservar/); expect((await item(big)).status).toBe('em_cotacao' === (await item(big)).status ? 'em_cotacao' : 'solicitado');
    // trocar a cotação ajusta a reserva
    ok(await ger.patch(`/budget/purchases/${id}`, { quotes: quote(4500_00) })); expect((await item(id)).reservation.reserved).toBe(4500_00); expect(await free()).toBe(5500_00);
    ok(await ger.patch(`/budget/purchases/${id}`, { quotes: quote(4000_00) })); expect(await free()).toBe(6000_00);
    // a cotação subiu acima do conferido: a conferência do Financeiro caiu e precisa ser refeita (fase 2)
    expect((await item(id)).financeCheck).toBe(false); ok(await ger.patch(`/budget/purchases/${id}`, { financeCheck: true }));
  });

  it('a despesa nasce da compra, consome a reserva e a última entrega libera o resto; a nota não entra duas vezes', async () => {
    const id = (await ok(await ger.get(`/budget/purchases?costCenterId=${A}`)).json()).items.find((x: { reservation: unknown }) => x.reservation).id;
    // a Liderança (executor do centro) lança a primeira entrega: só valor, data e nota
    const a = ok(await sup.post(`/budget/purchases/${id}/expense`, { amountCents: 1500_00, occurredOn: day, invoiceNumber: 'NF 0001', idempotencyKey: `k1-${stamp}` }), 201).json();
    expect(a.reservation).toMatchObject({ realized: 1500_00, open: 2500_00 }); expect(await free()).toBe(6000_00);
    const e = await one<{ supplier_id: string; account_id: string; description: string; purchase_id: string }>(sql`select supplier_id, account_id, description, purchase_id from budget_expenses where id=${a.id}`);
    expect(e).toMatchObject({ supplier_id: supplier, account_id: acc, purchase_id: id }); expect(e.description).toContain('Fornecedor Fictício'); expect((await item(id)).status).toBe('comprado');
    // mesmo envio de novo: devolve a mesma despesa
    const again = ok(await sup.post(`/budget/purchases/${id}/expense`, { amountCents: 1500_00, occurredOn: day, invoiceNumber: 'NF 0001', idempotencyKey: `k1-${stamp}` })).json(); expect(again.id).toBe(a.id);
    // mesma nota do mesmo fornecedor, escrita de outro jeito: barrada
    const dup = await sup.post(`/budget/purchases/${id}/expense`, { amountCents: 100_00, occurredOn: day, invoiceNumber: 'nf-0001', idempotencyKey: `k2-${stamp}` }); expect(dup.statusCode).toBe(422); expect(dup.body).toMatch(/já foi lançada/);
    const last = ok(await sup.post(`/budget/purchases/${id}/expense`, { amountCents: 2000_00, occurredOn: day, invoiceNumber: 'NF 2', last: true }), 201).json();
    expect(last.reservation).toMatchObject({ status: 'encerrada', realized: 3500_00, open: 0, released: 500_00 }); expect(await free()).toBe(6500_00); expect((await item(id)).status).toBe('recebido');
    expect((await sup.post(`/budget/purchases/${id}/expense`, { amountCents: 10_00, occurredOn: day })).statusCode).toBe(422);
    const d = ok(await ger.get(`/budget/dossier/compra/${id}`)).json(); expect(d.money).toEqual(expect.arrayContaining([{ label: 'Reservado', cents: 4000_00 }, { label: 'Realizado', cents: 3500_00 }, { label: 'Liberado', cents: 500_00 }]));
    expect(d.timeline.map((x: { text: string }) => x.text).join(' ')).toMatch(/voltaram ao disponível/);
  });

  it('cancelar libera só o que não virou despesa; encerrar sem receber tudo também', async () => {
    const before = await free(), id = await buy(1000_00, { accountId: acc }); ok(await ger.patch(`/budget/purchases/${id}`, { financeCheck: true, quotes: quote(1000_00) })); ok(await ger.patch(`/budget/purchases/${id}`, { status: 'aprovado' }));
    expect(await free()).toBe(before - 1000_00); ok(await ger.post(`/budget/purchases/${id}/expense`, { amountCents: 300_00, occurredOn: day }), 201);
    ok(await ger.patch(`/budget/purchases/${id}`, { status: 'cancelado' })); expect((await item(id)).reservation).toMatchObject({ status: 'cancelada', realized: 300_00, released: 700_00 }); expect(await free()).toBe(before - 300_00);
    const id2 = await buy(800_00, { accountId: acc }); ok(await ger.patch(`/budget/purchases/${id2}`, { financeCheck: true, quotes: quote(800_00), status: 'aprovado' }));
    ok(await ger.post(`/budget/purchases/${id2}/expense`, { amountCents: 500_00, occurredOn: day }), 201); expect((await ger.post(`/budget/purchases/${id2}/close`, { reason: 'x' })).statusCode).toBe(422);
    ok(await ger.post(`/budget/purchases/${id2}/close`, { reason: 'Fornecedor entregou só parte' })); expect((await item(id2)).reservation).toMatchObject({ status: 'encerrada', released: 300_00 }); expect(await free()).toBe(before - 800_00);
  });

  it('com a regra desligada, a compra aprova como antes, sem reservar', async () => {
    ok(await dir.put('/budget/evidence-policy', { ...before, reserva: false })); const id = await buy(900_00); ok(await ger.patch(`/budget/purchases/${id}`, { financeCheck: true, quotes: quote(900_00), status: 'aprovado' }));
    expect((await item(id)).reservation).toBeNull(); ok(await dir.put('/budget/evidence-policy', { ...before, reserva: true }));
  });

  it('despesa avulsa: o mesmo envio não duplica, e valor, mês e descrição iguais só avisam', async () => {
    const body = { costCenterId: A, accountId: acc, occurredOn: day, description: 'Cabo de rede fictício', amountCents: 50_00, financeCheck: true };
    const a = ok(await ger.post('/budget/expenses', { ...body, idempotencyKey: `free-${stamp}` }), 201).json(); expect(a.possibleDuplicate).toBeNull();
    expect(ok(await ger.post('/budget/expenses', { ...body, idempotencyKey: `free-${stamp}` })).json()).toMatchObject({ id: a.id, replay: true });
    expect((await ger.post('/budget/expenses', { ...body, amountCents: 60_00, idempotencyKey: `free-${stamp}` })).statusCode).toBe(422);
    const b = ok(await ger.post('/budget/expenses', { ...body, description: 'cabo de REDE fictício', occurredOn: `${month}-20` }), 201).json(); expect(b.possibleDuplicate).toMatchObject({ id: a.id });
  });
});
