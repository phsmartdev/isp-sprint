/** Evidências: hash, versão, validação por outra pessoa, exceção, política, conferências da compra e dossiê. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import PizZip from 'pizzip';
import { sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, dir: Client, ger: Client, sup: Client, fin: Client, out: Client, t: string, acc: string, A: string;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const stamp = Date.now().toString(36), year = 2032, month = `${year}-02`, day = `${month}-10`;
const file = (n: string) => Buffer.from(`%PDF-1.4\n% ${stamp} ${n}\n%%EOF`), doc = (n: string, name = `${n}.pdf`) => ({ name, data: file(n).toString('base64') });
const one = async <T,>(q: ReturnType<typeof sql>) => (await ctx.db.execute(q)).rows[0] as T;
const spend = (c: Client, x: object = {}) => c.post('/budget/expenses', { costCenterId: A, accountId: acc, occurredOn: day, description: 'Despesa fictícia', amountCents: 10_00, financeCheck: true, ...x });
const list = async (c: Client, q = '') => ok(await c.get(`/budget/evidences?year=${year}&quarter=1&pageSize=100${q}`)).json(), row = async (id: string, c = ger) => (await list(c)).items.find((x: { id: string }) => x.id === id);
const rules = { recorrente: [], pontual: [], investimento: [] }, lineId = async () => (await one<{ id: string }>(sql`select id from budget_lines where cost_center_id=${A} limit 1`)).id;

beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); t = carlos.me.tenant.id;
  const mk = async (n: string, profile: string, extra: object = {}) => { const email = `ev-${n}-${stamp}@yepnet.test`, u = ok(await carlos.post('/admin/users', { name: `${n} ${stamp}`, email, profile, ...extra }), 201).json(); return login(ctx.app, email, u.temporaryPassword); };
  const team = (await one<{ id: string }>(sql`insert into teams(tenant_id,name) values (${t},${'Time ev ' + stamp}) returning id`)).id;
  dir = await mk('dir', 'diretoria', { sectorRole: 'diretoria' }); ger = await mk('ger', 'gerencia', { sectorRole: 'gestao' }); out = await mk('fora', 'gerencia', { sectorRole: 'gestao' }); fin = await mk('fin', 'gerencia', { sectorRole: 'gestao', sectors: ['financeiro'] }); sup = await mk('sup', 'supervisor', { teamIds: [team], leadTeamIds: [team] });
  const code = stamp.slice(-4).toUpperCase(); acc = (await ctx.db.insert(s.budgetAccounts).values({ tenantId: t, code: `ZV-${code}`, name: 'Evidências' }).returning())[0]!.id;
  A = (await ctx.db.insert(s.costCenters).values([{ tenantId: t, code: `EA${code}`, name: 'Evidências A', ownerIds: [ger.me.user.id, fin.me.user.id], executorIds: [sup.me.user.id] }, { tenantId: t, code: `EB${code}`, name: 'Evidências B', ownerIds: [out.me.user.id] }]).returning())[0]!.id;
  await ctx.db.execute(sql`with p as (insert into budget_plans(tenant_id,cost_center_id,year,quarter,status) values (${t},${A},${year},1,'aprovado') returning id)
    insert into budget_lines(tenant_id,plan_id,cost_center_id,account_id,what,month,amount_cents,unit_cents,approved_cents,first_approved_cents,status,approval_state) select ${t},p.id,${A},${acc},'Licenças fictícias',${month},1000000,1000000,1000000,1000000,'aprovado','aprovado' from p`);
});
afterAll(async () => { await ctx.db.execute(sql`delete from budget_access where tenant_id=${t}`); await ctx.db.execute(sql`delete from budget_access_settings where tenant_id=${t}`); await dir.put('/budget/evidence-policy', { ...rules, despesa: false }); await ctx.close(); });

describe('evidências do orçamento', () => {
  it('guarda hash e versão; quem lançou não valida; recusado volta a faltar; a troca preserva o anterior', async () => {
    const id = ok(await spend(sup, { doc: doc('nota-1') }), 201).json().id; let r = await row(id); expect(r).toMatchObject({ state: 'enviada', doc: { version: 1, hasFile: true }, can: { validate: true } });
    expect(await one(sql`select sha256, data from budget_documents where entity_id=${id}`)).toEqual({ sha256: createHash('sha256').update(file('nota-1')).digest('hex'), data: null });
    expect((await sup.post(`/budget/evidences/${r.doc.id}/decide`, { decision: 'validar' })).statusCode).toBe(403); expect((await ger.post(`/budget/evidences/${r.doc.id}/decide`, { decision: 'recusar' })).statusCode).toBe(422);
    ok(await ger.post(`/budget/evidences/${r.doc.id}/decide`, { decision: 'recusar', note: 'Nota de outro CNPJ' })); expect((await row(id)).state).toBe('recusada');
    ok(await sup.post('/budget/evidences', { entity: 'gasto', entityId: id, doc: doc('nota-2') }), 201); r = await row(id); expect(r).toMatchObject({ state: 'enviada', doc: { version: 2 } });
    ok(await ger.post(`/budget/evidences/${r.doc.id}/decide`, { decision: 'validar' })); expect((await sup.post('/budget/evidences', { entity: 'gasto', entityId: id, doc: doc('nota-3') })).statusCode).toBe(422);
    expect(ok(await ger.get(`/budget/expenses/${id}/document`)).rawPayload.equals(file('nota-2'))).toBe(true); const old = await one<{ id: string; status: string }>(sql`select id, status from budget_documents where entity_id=${id} and version=1`); expect(old.status).toBe('substituida'); expect(ok(await ger.get(`/budget/documents/${old.id}`)).rawPayload.equals(file('nota-1'))).toBe(true);
  });
  it('o conteúdo não muda nem some no banco; arquivo falso é recusado', async () => {
    const { id } = await one<{ id: string }>(sql`select id from budget_documents where cost_center_id=${A} limit 1`);
    for (const q of [sql`update budget_documents set sha256='x' where id=${id}`, sql`update budget_documents set name='x' where id=${id}`, sql`delete from budget_documents where id=${id}`]) await expect(ctx.db.execute(q)).rejects.toThrow();
    expect((await spend(ger, { doc: { name: 'nota.pdf', data: Buffer.from('<script>alert(1)</script>').toString('base64') } })).statusCode).toBe(422);
  });
  it('avisa quando o mesmo arquivo já está em outra despesa do centro', async () => {
    const a = ok(await spend(ger, { doc: doc('repetida'), description: 'Primeira' }), 201).json(), b = ok(await spend(ger, { doc: doc('repetida'), description: 'Segunda' }), 201).json(); expect(a.repeatedIn).toBeNull(); expect(b.repeatedIn).toMatchObject({ description: 'Primeira' }); expect((await row(b.id)).repeatedIn).toBe('Primeira');
  });
  it('quem não vê o centro não lista, não abre, não envia, não decide nem vê o dossiê', async () => {
    const r = (await list(ger)).items.find((x: { doc: unknown }) => x.doc); expect((await list(out)).items.some((x: { id: string }) => x.id === r.id)).toBe(false);
    for (const p of [out.get(`/budget/documents/${r.doc.id}`), out.get(`/budget/dossier/gasto/${r.id}`), out.get(`/budget/dossier/gasto/${r.id}/export`), out.post('/budget/evidences', { entity: 'gasto', entityId: r.id, doc: doc('x') }), out.post(`/budget/evidences/${r.doc.id}/decide`, { decision: 'validar' })]) expect((await p).statusCode).toBe(404);
  });
  it('política ligada: despesa sem documento não entra, só a Diretoria abre exceção, e o mês não segue com pendência', async () => {
    const free = ok(await spend(ger), 201).json().id, count = async () => (await one<{ n: number }>(sql`select count(*)::int n from budget_expenses where cost_center_id=${A}`)).n; expect((await row(free)).state).toBe('pendente');
    ok(await dir.put('/budget/evidence-policy', { ...rules, despesa: true })); ok(await dir.put('/budget/evidence-policy', rules)); expect(ok(await dir.get('/budget/evidence-policy')).json().rules.despesa).toBe(true);
    const n = await count(); expect((await spend(ger)).statusCode).toBe(422); expect((await spend(ger, { noDocReason: 'Fornecedor não emite nota' })).statusCode).toBe(403); expect(await count()).toBe(n);
    const ex = ok(await spend(dir, { noDocReason: 'Fornecedor não emite nota' }), 201).json().id; expect((await row(ex)).state).toBe('excecao');
    ok(await ger.post(`/budget/closings/${month}/transition`, { to: 'em_conferencia' })); expect(ok(await ger.post(`/budget/closings/${month}/transition`, { to: 'aguardando_validacao' }), 422).json().detail).toMatch(/sem documento validado/);
    const reason = 'Recibo perdido na viagem'; expect((await ger.post('/budget/evidences/exception', { entity: 'gasto', entityId: free, reason })).statusCode).toBe(403); ok(await dir.post('/budget/evidences/exception', { entity: 'gasto', entityId: free, reason }), 201);
    // o checklist do fechamento (fase 5) também pede documento validado e desvio justificado: resolve e segue
    for (const it of (await list(dir, '&state=enviada')).items.filter((x: { can: { validate: boolean } }) => x.can.validate)) ok(await dir.post(`/budget/evidences/${it.doc.id}/decide`, { decision: 'validar' }));
    const chk = ok(await ger.get(`/budget/closings/${month}`)).json().checklist; if (chk.find((c: { key: string; state: string }) => c.key === 'desvios')?.state === 'bloqueia') ok(await ger.post('/budget/reviews', { costCenterId: A, month, accountId: acc, justification: 'Gasto menor que o previsto no teste' }), 201);
    ok(await ger.post(`/budget/closings/${month}/transition`, { to: 'aguardando_validacao' })); ok(await ger.post(`/budget/closings/${month}/transition`, { to: 'em_conferencia' }));
    const sm = (await list(ger)).summary; expect(sm.excecao.count).toBe(2); expect(sm.pendente.count).toBe(0); ok(await dir.put('/budget/evidence-policy', { ...rules, despesa: false }));
  });
  it('pagamento: só o Financeiro anexa, e quem registrou não valida', async () => {
    const l = await lineId(), payable = (await one<{ id: string }>(sql`insert into budget_payables(tenant_id,line_id,cost_center_id,amount_cents,competence,due_on) values (${t},${l},${A},5000,${month},${day}) returning id`)).id;
    const p = ok(await fin.post(`/budget/payables/${payable}/payments`, { paidOn: day, amountCents: 50_00, idempotencyKey: `pg-${stamp}` }), 201).json().payment.id; expect((await row(p)).state).toBe('pendente');
    expect((await ger.post('/budget/evidences', { entity: 'pagamento', entityId: p, doc: doc('pix') })).statusCode).toBe(403); ok(await fin.post('/budget/evidences', { entity: 'pagamento', entityId: p, doc: doc('pix') }), 201);
    const r = await row(p); expect((await fin.post(`/budget/evidences/${r.doc.id}/decide`, { decision: 'validar' })).statusCode).toBe(403); ok(await ger.post(`/budget/evidences/${r.doc.id}/decide`, { decision: 'validar' }));
  });
  it('conferência da compra tem autor e valor, e cai se o valor subir', async () => {
    const id = ok(await ger.post('/budget/purchases', { costCenterId: A, title: 'Switch fictício', specification: 'Switch de 24 portas para teste', kind: 'consumo', estimatedCents: 1000_00 }), 201).json().id, quotes = (c: number) => [{ supplier: 'Fornecedor Fictício', amountCents: c, deliveryDays: null, note: null, chosen: true }];
    const get = async () => ok(await ger.get(`/budget/purchases?costCenterId=${A}`)).json().items.find((x: { id: string }) => x.id === id);
    ok(await ger.patch(`/budget/purchases/${id}`, { financeCheck: true, quotes: quotes(900_00) })); expect((await get()).checks).toMatchObject([{ kind: 'financeiro', amountCents: 900_00, actor: expect.stringContaining('ger') }]);
    ok(await ger.patch(`/budget/purchases/${id}`, { quotes: quotes(800_00) })); expect((await get()).financeCheck).toBe(true); expect((await ger.patch(`/budget/purchases/${id}`, { quotes: quotes(1500_00), status: 'comprado' })).statusCode).toBe(422);
    ok(await ger.patch(`/budget/purchases/${id}`, { quotes: quotes(1500_00) })); expect(await get()).toMatchObject({ financeCheck: false, checks: [] });
    const d = ok(await ger.get(`/budget/dossier/compra/${id}`)).json(); expect(d.decisions.map((x: { actor: string }) => x.actor)).toContain('Sistema'); await expect(ctx.db.execute(sql`delete from purchase_checks where purchase_id=${id}`)).rejects.toThrow();
  });
  it('dossiê reúne despesas, pagamento, decisões e pendências; o pacote traz relatório, inventário e arquivos íntegros', async () => {
    const l = await lineId(); ok(await spend(ger, { lineId: l, doc: doc('nota-item', '=nota;1.pdf'), description: 'Licença <b>fev</b>' }), 201); const d = ok(await ger.get(`/budget/dossier/item/${l}`)).json();
    expect(d.money.find((m: { label: string }) => m.label === 'Pago').cents).toBe(50_00); expect(d.evidences.map((x: { entity: string }) => x.entity)).toEqual(expect.arrayContaining(['gasto', 'pagamento'])); expect(d.pending.join()).toMatch(/conciliação/); expect(d.timeline.length).toBeGreaterThan(2); expect(JSON.stringify(d)).not.toContain('"data"');
    const z = new PizZip(ok(await ger.get(`/budget/dossier/item/${l}/export`)).rawPayload), names = Object.keys(z.files); expect(names).toEqual(expect.arrayContaining(['relatorio.html', 'inventario.csv'])); expect(z.file('relatorio.html')!.asText()).not.toContain('<b>fev'); expect(z.file('inventario.csv')!.asText()).toContain(`"'=nota;1.pdf"`);
    const mine = names.find((n) => n.includes('nota_1.pdf'))!; expect(Buffer.from(z.file(mine)!.asUint8Array()).equals(file('nota-item'))).toBe(true); expect(ok(await ger.get(`/budget/dossier/item/${l}`)).json().timeline.at(-1).text).toMatch(/exportado/);
    const ev = await one<{ actor_role: string; request_id: string }>(sql`select actor_role, request_id from budget_events where cost_center_id=${A} and action='exportado' limit 1`); expect(ev.actor_role).toBe('gerencia'); expect(ev.request_id).toBeTruthy();
  });
  it('Liderança com papel ativo: envia e vê a despesa do centro, sem lançamento, pagamento nem exportação', async () => {
    const g = ok(await carlos.get('/admin/budget-access')).json(); ok(await carlos.put('/admin/budget-access', { rows: [{ userId: dir.me.user.id, role: 'diretoria', costCenterIds: [] }, { userId: ger.me.user.id, role: 'gestao', costCenterIds: [A] }, { userId: sup.me.user.id, role: 'lideranca', costCenterIds: [A] }], enforce: true, version: g.version, note: 'Teste automatizado das evidências' }));
    const l = await list(sup); expect(l.items.length).toBeGreaterThan(0); expect(l.items.every((x: { entity: string }) => x.entity === 'gasto')).toBe(true); const x = l.items.find((i: { doc: unknown }) => i.doc);
    ok(await sup.get(`/budget/dossier/gasto/${x.id}`)); expect((await sup.get(`/budget/dossier/item/${await lineId()}`)).statusCode).toBe(403); expect((await sup.get(`/budget/dossier/gasto/${x.id}/export`)).statusCode).toBe(403); expect((await sup.post(`/budget/evidences/${x.doc.id}/decide`, { decision: 'validar' })).statusCode).toBe(403);
  });
});
