/** Execução do contrato: entregas "Para faturamento" do GLPI e conversão de itens (De/Para) com aprovação da diretoria. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, lucas: Client;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const year = new Date().getFullYear();
const comp = `${year}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
let cid = '', contactId = '';
const L: Record<string, string> = {};
type Line = { id: string; itemNumber: string; available4: number; neBalance4: number; neBalanceV4: number; convertedIn4: number; convertedOutV4: number };
const lineOf = async (n: string) => (ok(await carlos.get(`/contracts/${cid}/execution/items`)).json().lines as Line[]).find((l) => l.itemNumber === n)!;
const setBoard = (on: boolean) => ctx.db.execute(on
  ? sql`update users set sectors = array_append(coalesce(sectors, '{}'), 'diretoria') where email = 'carlos@yepnet.test' and not ('diretoria' = any(coalesce(sectors, '{}')))`
  : sql`update users set sectors = array_remove(sectors, 'diretoria') where email = 'carlos@yepnet.test'`);

beforeAll(async () => {
  ctx = await makeApp();
  [carlos, lucas] = await Promise.all([login(ctx.app, 'carlos@yepnet.test'), login(ctx.app, 'lucas@yepnet.test')]);
  await setBoard(false);
  const [o] = (await ctx.db.execute(sql`select o.id, o.contact_id from opportunities o where o.stage = 'ganha' and o.deleted_at is null and not exists (select 1 from contracts c where c.opportunity_id = o.id) order by o.created_at desc limit 1`)).rows as { id: string; contact_id: string }[];
  const c = ok(await carlos.post('/contracts', { opportunityId: o!.id, billingType: 'medicao', kind: 'publico', legalRegime: 'lei_14133', commercialOwnerId: carlos.me.user.id, version: { number: 'CTR-CONV/2026', object: 'RIGES fictícia', signedAt: `${year}-01-10`, startAt: `${year}-01-10`, termMonths: 12, monthlyCents: 0, totalCents: 1_000_000, items: [], publicTerms: { agency: 'Secretaria Fictícia', processNumber: '9/2026', modality: 'Pregão', commitmentNote: null, budgetLine: null, extensionMaxMonths: null } } }), 201).json();
  cid = c.id; contactId = o!.contact_id;
  const rows = [
    { commitment: `${year}NE000001`, commitmentItem: '1', code: '100-1', itemNumber: '10', description: 'Lançamento de fibra óptica', unit: 'METRO', qty: 1000, unitPrice: 12.34, measured: [] },
    { commitment: `${year}NE000001`, commitmentItem: '2', code: '100-2', itemNumber: '20', description: 'Novo ponto RIGES', unit: 'UN', qty: 2, unitPrice: 7716.5, measured: [] },
  ];
  ok(await carlos.post(`/contracts/${cid}/commitment-control/import`, { rows, measurements: [], importMeasurements: false }));
  const g = ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json();
  for (const l of g.lines) L[l.itemNumber] = l.id;
  // os 2 pontos contratados já foram entregues: o item 20 fica sem saldo
  ok(await carlos.post(`/contracts/${cid}/measurements`, { competence: comp, kind: 'avulsa', title: 'Pontos de novembro', items: [{ lineId: L['20'], qty: 2 }] }), 201);
});
afterAll(async () => { await setBoard(false); await ctx.close(); });

describe('Entregas para faturamento (GLPI)', () => {
  it('lista só os chamados da conta marcados "Para faturamento"; os outros ficam para marcar', async () => {
    const [t] = (await ctx.db.execute(sql`select t.id from tenants t join users u on u.tenant_id = t.id where u.email = 'carlos@yepnet.test'`)).rows as { id: string }[];
    const [u] = (await ctx.db.execute(sql`select id from users where email = 'carlos@yepnet.test'`)).rows as { id: string }[];
    const ins = (glpi: number, title: string, billable: boolean, solved: string | null) => ctx.db.execute(sql`insert into glpi_tickets (tenant_id, contact_id, origin, glpi_id, entity_id, type, urgency, title, status, status_name, solved_at, opened_by, billable)
      values (${t!.id}, ${contactId}, 'conta', ${glpi}, 1, 2, 3, ${title}, ${solved ? 5 : 2}, ${solved ? 'Solucionado' : 'Em atendimento (atribuído)'}, ${solved}, ${u!.id}, ${billable}) returning id`);
    await ins(990001, 'Novo ponto RIGES no Procon', true, `${comp}-05T15:00:00Z`);
    const other = ((await ins(990002, 'Dúvida sobre a fatura', false, null)).rows[0] as { id: string }).id;
    let d = ok(await carlos.get(`/contracts/${cid}/execution/deliveries`)).json();
    expect(d.items.map((x: { glpiId: number }) => x.glpiId)).toEqual([990001]);
    expect(d.items[0]).toMatchObject({ done: true, deliveredMonth: comp, billable: true });
    expect(d.candidates.some((x: { glpiId: number }) => x.glpiId === 990002)).toBe(true);
    ok(await carlos.patch(`/glpi-tickets/${other}/billable`, { billable: true }));
    d = ok(await carlos.get(`/contracts/${cid}/execution/deliveries`)).json();
    expect(d.items.map((x: { glpiId: number }) => x.glpiId).sort()).toEqual([990001, 990002]);
  });
});

describe('Conversão de itens (De/Para)', () => {
  it('item sem saldo: a gestão pede, a diretoria aprova e o saldo muda no contrato e na NE pelo mesmo valor', async () => {
    expect((await lineOf('20')).available4).toBe(0);
    const a0 = await lineOf('10');
    // operação não converte
    expect([403, 404]).toContain((await lucas.post(`/contracts/${cid}/conversions`, { fromLineId: L['10'], toLineId: L['20'], toQty: 1, reason: 'Alinhado com o cliente' })).statusCode);
    // gerência pede: fica aguardando a diretoria e nada muda ainda
    const p = ok(await carlos.post(`/contracts/${cid}/conversions`, { fromLineId: L['10'], toLineId: L['20'], toQty: 1, reason: 'Cliente pediu o ponto do Procon; fibra sobrando' }), 201).json();
    expect(p).toMatchObject({ code: 'CV-1', status: 'pendente', value4: 77_165_000, fromQty4: 6_253_241 });
    expect((await lineOf('20')).available4).toBe(0);
    ok(await carlos.post(`/contracts/${cid}/conversions/${p.id}/decision`, { approve: true }), 403);
    // diretoria aprova: aplica
    await setBoard(true);
    ok(await carlos.post(`/contracts/${cid}/conversions/${p.id}/decision`, { approve: true }));
    const a = await lineOf('10'), b = await lineOf('20');
    expect(b).toMatchObject({ available4: 10_000, neBalance4: 10_000, neBalanceV4: 77_165_000, convertedIn4: 10_000 });
    expect(a.available4).toBe(a0.available4 - 6_253_241);
    // a origem perde exatamente o valor que o destino ganhou (no centavo)
    expect(a0.neBalanceV4 - a.neBalanceV4).toBe(77_165_000);
    expect(a.convertedOutV4).toBe(77_165_000);
    // agora o ponto mede com empenho, sem pendência
    const m = ok(await carlos.post(`/contracts/${cid}/measurements`, { competence: comp, kind: 'avulsa', title: 'Ponto do Procon', items: [{ lineId: L['20'], qty: 1 }] }), 201).json();
    expect(m.uncoveredV4 ?? 0).toBe(0);
    const ev = (await ctx.db.execute(sql`select reference from contract_line_moves where contract_id = ${cid} order by created_at`)).rows as { reference: string }[];
    expect(ev.map((x) => x.reference)).toEqual(['CV-1', 'CV-1']);
  });

  it('diretoria aplica direto; sem saldo na origem não converte; recusa pede motivo; cancelar só pendente', async () => {
    ok(await carlos.post(`/contracts/${cid}/conversions`, { fromLineId: L['10'], toLineId: L['20'], toQty: 2, reason: 'Teste de saldo' }), 422); // 15.433 > saldo da fibra
    const d = ok(await carlos.post(`/contracts/${cid}/conversions`, { fromLineId: L['10'], toLineId: L['20'], toQty: 0.5, reason: 'Meio ponto (teste de fração)' }), 201).json();
    expect(d.status).toBe('aplicada');
    await setBoard(false);
    const p = ok(await carlos.post(`/contracts/${cid}/conversions`, { fromLineId: L['10'], toLineId: L['20'], toQty: 0.05, reason: 'Pedido para recusar' }), 201).json();
    await setBoard(true);
    ok(await carlos.post(`/contracts/${cid}/conversions/${p.id}/decision`, { approve: false }), 422);
    ok(await carlos.post(`/contracts/${cid}/conversions/${p.id}/decision`, { approve: false, note: 'O cliente não confirmou por escrito' }));
    ok(await carlos.post(`/contracts/${cid}/conversions/${p.id}/cancel`), 422);
    const list = ok(await carlos.get(`/contracts/${cid}/execution/items`)).json();
    expect(list.conversions.map((x: { code: string; status: string }) => `${x.code}:${x.status}`)).toEqual(['CV-3:recusada', 'CV-2:aplicada', 'CV-1:aplicada']);
    expect(list.right).toBe('aplicar');
  });
});
