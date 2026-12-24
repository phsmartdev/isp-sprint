/**
 * Fase 6: varredura de segurança do orçamento, com a regra de papéis ligada.
 * - Quem não tem papel: toda rota do orçamento é recusada.
 * - Gestão de um centro: nenhuma rota com identificador devolve sucesso para itens de outro centro (IDOR),
 *   e nenhuma listagem, exportação ou dossiê traz o texto marcado do outro centro.
 * - Campos extras no corpo não mudam autor, situação nem tenant (mass assignment).
 * - Papel retirado vale na requisição seguinte (sem cache de autorização).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { login, makeApp, type Client } from './helpers';
import { routeRegistry } from '../src/http/route';
import { DOSSIER_ENTITIES } from '../src/services/budgetDossier';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, dir: Client, ger: Client, none: Client, t: string, acc: string, A: string, B: string;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const stamp = Date.now().toString(36), year = 2050 + (Date.now() % 24) * 2, month = `${year}-02`, day = `${month}-10`, canary = `SEGREDO-${stamp}`;
const one = async <T,>(q: ReturnType<typeof sql>) => (await ctx.db.execute(q)).rows[0] as T;
const pdf = (n: string) => ({ name: `${n}.pdf`, data: Buffer.from(`%PDF-1.4\n% ${stamp} ${n}\n%%EOF`).toString('base64') });
const budget = () => routeRegistry.filter((r) => r.module === 'orcamento');
const call = (c: Client, method: string, path: string) => (method === 'GET' ? c.get(path) : method === 'DELETE' ? c.del(path) : c[method.toLowerCase() as 'post' | 'put' | 'patch'](path, {}));
const ids: Record<string, string> = {};

beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); t = carlos.me.tenant.id;
  const mk = async (n: string, profile: string, extra: object = {}) => { const email = `sec-${n}-${stamp}@yepnet.test`, u = ok(await carlos.post('/admin/users', { name: `${n} ${stamp}`, email, profile, ...extra }), 201).json(); return login(ctx.app, email, u.temporaryPassword); };
  dir = await mk('dir', 'diretoria', { sectorRole: 'diretoria', sectors: ['financeiro'] }); ger = await mk('ger', 'gerencia', { sectorRole: 'gestao' }); none = await mk('sem', 'gerencia', { sectorRole: 'gestao' });
  const code = stamp.slice(-4).toUpperCase(); acc = (await ctx.db.insert(s.budgetAccounts).values({ tenantId: t, code: `ZS-${code}`, name: 'Segurança' }).returning())[0]!.id;
  [A, B] = (await ctx.db.insert(s.costCenters).values([{ tenantId: t, code: `SA${code}`, name: 'Segurança A', ownerIds: [ger.me.user.id] }, { tenantId: t, code: `SB${code}`, name: 'Segurança B' }]).returning()).map((x) => x.id) as [string, string];
  const v = ok(await carlos.get('/admin/budget-access')).json().version as number;
  ok(await carlos.put('/admin/budget-access', { rows: [{ userId: dir.me.user.id, role: 'diretoria', costCenterIds: [] }, { userId: ger.me.user.id, role: 'gestao', costCenterIds: [A] }], enforce: true, note: 'Teste de segurança', version: v }));

  // Itens reais no centro B, criados pela Diretoria, todos com o texto marcado.
  for (const cc of [A, B]) await ctx.db.execute(sql`with p as (insert into budget_plans(tenant_id,cost_center_id,year,quarter,status) values (${t},${cc},${year},1,'aprovado') returning id)
    insert into budget_lines(tenant_id,plan_id,cost_center_id,account_id,what,month,amount_cents,unit_cents,approved_cents,first_approved_cents,status,approval_state) select ${t},p.id,${cc},${acc},${cc === B ? canary : 'Item A'},${month},1000000,1000000,1000000,1000000,'aprovado','aprovado' from p`);
  ids.line = (await one<{ id: string }>(sql`select id from budget_lines where cost_center_id=${B} limit 1`)).id;
  ids.expense = ok(await dir.post('/budget/expenses', { costCenterId: B, accountId: acc, occurredOn: day, description: canary, amountCents: 10_00, financeCheck: true, doc: pdf('b') }), 201).json().id;
  ids.document = (await one<{ id: string }>(sql`select id from budget_documents where entity_id=${ids.expense}`)).id;
  ids.purchase = ok(await dir.post('/budget/purchases', { costCenterId: B, title: canary, specification: `Especificação ${canary}`, estimatedCents: 50_00 }), 201).json().id;
  ids.asset = ok(await dir.post('/budget/assets', { costCenterId: B, name: canary, acquiredOn: day, valueCents: 30_00 }), 201).json().id;
  const res = await dir.post("/budget/resources", { kind: "software", costCenterId: B, name: canary, amountCents: 20_00, startOn: day }); ids.resource = ok(res, 201).json().id;
  const pay = await dir.post(`/budget/lines/${ids.line}/payables`, { amountCents: 10_00, competence: month, firstDueOn: day, externalId: `sec-${stamp}` }); ok(pay, 201); ids.payable = (await one<{ id: string }>(sql`select id from budget_payables where line_id=${ids.line} limit 1`)).id;
  const pm = await dir.post(`/budget/payables/${ids.payable}/payments`, { amountCents: 10_00, paidOn: day, idempotencyKey: `sec-pay-${stamp}` }); ok(pm, 201); ids.payment = (await one<{ id: string }>(sql`select id from budget_payments where payable_id=${ids.payable} limit 1`)).id;
});
afterAll(async () => { await ctx.db.execute(sql`update users set active=false where email like ${'sec-%-' + stamp + '@yepnet.test'}`); await ctx.db.execute(sql`delete from budget_access where tenant_id=${t}`); await ctx.db.execute(sql`delete from budget_access_settings where tenant_id=${t}`); await ctx.close(); });

describe('segurança do orçamento (fase 6)', () => {
  it('sem papel: toda rota do orçamento é recusada', async () => {
    const zero = '00000000-0000-4000-8000-000000000001', open: string[] = [];
    for (const r of budget()) { const url = r.url.replace('/api/v1', ''), path = url.replace(/:month/, `${year}-01`).replace(/:entity/, 'gasto').replace(/:\w+/g, zero), x = await call(none, r.method, path); if (x.statusCode !== 403) open.push(`${r.method} ${url} → ${x.statusCode}`); }
    expect(open).toEqual([]);
  });

  it('Gestão de um centro: nenhum identificador de outro centro responde com sucesso (IDOR)', async () => {
    const pool = Object.values(ids).filter(Boolean), leaks: string[] = [];
    expect(pool.length).toBe(8);
    for (const r of budget().filter((x) => /:id\b/.test(x.url))) {
      const url = r.url.replace('/api/v1', '');
      if (/\/(suppliers|accounts|reports|questions)\//.test(url)) continue; // cadastros do tenant, não de um centro
      for (const id of pool) for (const entity of url.includes(':entity') ? DOSSIER_ENTITIES : ['-']) {
        const x = await call(ger, r.method, url.replace(':entity', entity).replace(':id', id));
        if (x.statusCode < 400 || x.body.includes(canary)) leaks.push(`${r.method} ${url} [${entity} ${id.slice(0, 8)}] → ${x.statusCode}`);
      }
    }
    expect(leaks).toEqual([]);
    // Controle: os mesmos identificadores abrem para a Diretoria.
    for (const u of [`/budget/lines/${ids.line}`, `/budget/documents/${ids.document}`, `/budget/expenses/${ids.expense}/document`, `/budget/dossier/gasto/${ids.expense}`]) ok(await dir.get(u));
  });

  it('Gestão de um centro: nenhuma listagem, busca ou exportação traz dados do outro centro', async () => {
    const q = `year=${year}&quarter=1&month=${month}&from=${year}-01&to=${year}-03&costCenterId=${B}&pageSize=200&limit=500&q=${canary}`, leaks: string[] = [];
    for (const r of budget().filter((x) => x.method === 'GET' && !/:\w+/.test(x.url))) { const url = r.url.replace('/api/v1', ''), x = await ger.get(`${url}?${q}`); if (x.statusCode < 400 && x.body.includes(canary)) leaks.push(url); }
    for (const url of ['/budget/closings/' + month]) { const x = await ger.get(url); if (x.body.includes(canary)) leaks.push(url); }
    expect(leaks).toEqual([]);
    // Controle: a Diretoria enxerga (o texto marcado existe de fato).
    expect(ok(await dir.get(`/budget/purchases?costCenterId=${B}`)).body).toContain(canary);
  });

  it('campos extras não mudam autor, situação, centro nem tenant', async () => {
    const r = await ger.post('/budget/expenses', { costCenterId: A, accountId: acc, occurredOn: day, description: 'Despesa A', amountCents: 1_00, financeCheck: true, tenantId: '00000000-0000-4000-8000-000000000009', createdBy: dir.me.user.id, status: 'cancelado', id: '00000000-0000-4000-8000-000000000008' });
    if (r.statusCode === 201) {
      const row = await one<{ tenant_id: string; created_by: string; status: string; cost_center_id: string; id: string }>(sql`select tenant_id, created_by, status, cost_center_id, id from budget_expenses where id=${r.json().id}`);
      expect(row).toMatchObject({ tenant_id: t, created_by: ger.me.user.id, status: 'valido', cost_center_id: A }); expect(row.id).not.toBe('00000000-0000-4000-8000-000000000008');
    } else expect(r.statusCode).toBe(400);
    const p = await ger.post('/budget/purchases', { costCenterId: A, title: 'Compra A', specification: 'Especificação completa A', estimatedCents: 1_00, status: 'aprovado', requestedBy: dir.me.user.id, directorSigned: true });
    if (p.statusCode === 201) expect(await one(sql`select status, requested_by, director_signed from purchase_requests where id=${p.json().id}`)).toMatchObject({ requested_by: ger.me.user.id, director_signed: false });
  });

  it('papel retirado vale na requisição seguinte; devolvido, volta', async () => {
    ok(await ger.get(`/budget/quarter?year=${year}&quarter=1`));
    const put = async (rows: object[]) => ok(await carlos.put('/admin/budget-access', { rows, enforce: true, note: 'Revogação no teste', version: ok(await carlos.get('/admin/budget-access')).json().version }));
    await put([{ userId: dir.me.user.id, role: 'diretoria', costCenterIds: [] }]);
    expect((await ger.get(`/budget/quarter?year=${year}&quarter=1`)).statusCode).toBe(403); expect((await ger.get(`/budget/purchases`)).statusCode).toBe(403);
    await put([{ userId: dir.me.user.id, role: 'diretoria', costCenterIds: [] }, { userId: ger.me.user.id, role: 'gestao', costCenterIds: [A] }]);
    ok(await ger.get(`/budget/quarter?year=${year}&quarter=1`));
  });
});
