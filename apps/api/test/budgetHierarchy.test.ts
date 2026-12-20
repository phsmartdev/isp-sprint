/** Orçamento hierárquico (área › setores) e planejamento do ano por setor. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { leaveCostCenters, login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, ana: Client, lucas: Client;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const year = new Date().getFullYear() + 1; // ano seguinte: períodos abertos e sem dados de outras suítes
type CC = { id: string; code: string; kind: string; parentId: string | null; ownerIds: string[]; executorIds: string[]; leaderId: string | null };
let area: CC, mkt: CC, cs: CC, acc = '';

beforeAll(async () => {
  ctx = await makeApp();
  [carlos, ana, lucas] = await Promise.all([login(ctx.app, 'carlos@yepnet.test'), login(ctx.app, 'ana@yepnet.test'), login(ctx.app, 'lucas@yepnet.test')]);
  ok(await carlos.post('/budget/setup'));
  await leaveCostCenters(ctx, carlos);
  const st = ok(await carlos.get('/budget/structure')).json();
  const all = st.allCostCenters as CC[];
  area = all.find((c) => c.kind === 'area')!;
  mkt = all.find((c) => c.code === 'MKT')!;
  cs = all.find((c) => c.code === 'CS')!;
  acc = st.accounts.find((a: { leaf: boolean; active: boolean }) => a.leaf && a.active).id;
  // parâmetros do administrador: gestor da área = Carlos; liderança do Marketing = Ana
  ok(await carlos.patch(`/budget/cost-centers/${area.id}`, { ownerIds: [carlos.me.user.id] }));
  ok(await carlos.patch(`/budget/cost-centers/${mkt.id}`, { leaderId: ana.me.user.id, executorIds: [ana.me.user.id], ownerIds: [] }));
});
afterAll(async () => {
  await ctx.db.execute(sql`update cost_centers set owner_ids = '{}', executor_ids = '{}', leader_id = null where id in (${area.id}, ${mkt.id})`);
  await ctx.db.execute(sql`update budget_lines set deleted_at = now() where month like ${`${year}-%`}`);
  await ctx.close();
});

describe('hierarquia', () => {
  it('setup cria a área Comercial e os 5 setores dentro dela', () => {
    expect(area).toMatchObject({ code: 'A-COM', kind: 'area', parentId: null });
    expect([mkt, cs].every((c) => c.kind === 'setor' && c.parentId === area.id)).toBe(true);
  });

  it('regras de lugar: setor só dentro de área; área no topo', async () => {
    ok(await carlos.patch(`/budget/cost-centers/${mkt.id}`, { parentId: null }), 422);
    ok(await carlos.patch(`/budget/cost-centers/${area.id}`, { parentId: mkt.id }), 422);
    ok(await carlos.post('/budget/cost-centers', { code: `S${Date.now().toString(36).slice(-6).toUpperCase()}`, name: 'Setor solto', kind: 'setor' }), 422);
  });

  it('gestor da área vê a área e todos os setores; a liderança só o próprio setor', async () => {
    const c = ok(await carlos.get('/budget/structure')).json().costCenters as CC[];
    expect(c.map((x) => x.code)).toEqual(expect.arrayContaining(['A-COM', 'COM', 'MKT', 'CS', 'PRD', 'YEP']));
    expect(c.find((x) => x.code === 'CS')!.ownerIds).toContain(carlos.me.user.id); // herdou da área
    const a = ok(await ana.get('/budget/structure')).json().costCenters as CC[];
    expect(a.map((x) => x.code)).toContain('MKT');
    expect(a.map((x) => x.code)).not.toContain('A-COM');
    expect(a.map((x) => x.code)).not.toContain('CS');
    expect((await lucas.get('/budget/structure')).statusCode).toBe(403); // vendedor não acessa o orçamento
  });
});

describe('planejamento do ano', () => {
  it('liderança planeja no setor em meses escolhidos; não planeja em outro setor nem na área', async () => {
    const r = ok(await ana.post('/budget/central/lines', { costCenterId: mkt.id, accountId: acc, what: 'Mídia paga em feiras', unitCents: 150_000, month: `${year}-01`, months: [`${year}-03`, `${year}-01`, `${year}-07`], expenseType: 'pontual' }), 201).json();
    expect(r.items.map((x: { month: string }) => x.month)).toEqual([`${year}-01`, `${year}-03`, `${year}-07`]);
    ok(await ana.post('/budget/central/lines', { costCenterId: mkt.id, accountId: acc, what: 'Estande para eventos', unitCents: 900_000, month: `${year}-05`, expenseType: 'investimento', justification: 'Estande próprio reaproveitável nas feiras do ano' }), 201);
    expect([403, 404]).toContain((await ana.post('/budget/central/lines', { costCenterId: cs.id, accountId: acc, what: 'Fora do meu setor', unitCents: 1000, month: `${year}-01` })).statusCode);
    ok(await carlos.post('/budget/central/lines', { costCenterId: area.id, accountId: acc, what: 'Na área', unitCents: 1000, month: `${year}-01` }), 422);
  });

  it('enviar o ano manda só o que tem justificativa e diz o que falta', async () => {
    const r = ok(await ana.post('/budget/central/submit-year', { costCenterId: mkt.id, year })).json();
    expect(r).toMatchObject({ sent: 1, totalCents: 900_000, stage: 'gerencia' });
    expect(r.missing).toHaveLength(3);
    ok(await ana.post('/budget/central/submit-year', { costCenterId: mkt.id, year }), 422); // só faltam os sem justificativa
  });

  it('a área soma os setores no trimestre', async () => {
    const q = ok(await carlos.get(`/budget/quarter?year=${year}&quarter=1`)).json();
    const of = (code: string) => q.items.find((i: { costCenter: { code: string } }) => i.costCenter.code === code);
    expect(of('A-COM').pending + of('A-COM').planned).toBe(of('MKT').pending + of('MKT').planned + of('COM').pending + of('COM').planned + of('CS').pending + of('CS').planned + of('PRD').pending + of('PRD').planned + of('YEP').pending + of('YEP').planned);
  });
});

describe('grade em lote e escopo', () => {
  it('cria valores mensais distintos; repetição idempotente; um centro alheio é recusado', async () => {
    const requestId = crypto.randomUUID();
    const body = { costCenterId: mkt.id, year, requestId, rows: [{ accountId: acc, what: 'Planejamento importado', justification: 'Ação anual', expenseType: 'investimento', amounts: [10000, 25000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }] };
    const response = ok(await ana.post('/budget/central/plan-batch', body), 201).json();
    expect(response).toEqual({ created: 2, totalCents: 35000 });
    expect(ok(await ana.post('/budget/central/plan-batch', body), 201).json()).toEqual(response);
    expect((await ana.post('/budget/central/plan-batch', { ...body, requestId: crypto.randomUUID(), costCenterId: cs.id })).statusCode).toBe(403);
    const central = ok(await ana.get(`/budget/central?year=${year}&costCenterId=${mkt.id}`)).json();
    expect(central.rows.filter((r: {what:string}) => r.what === 'Planejamento importado')).toHaveLength(2);
    expect((await ana.get(`/budget/central?year=${year}&costCenterId=${cs.id}`)).statusCode).toBe(403);
  });
  it('lote com conta inválida não grava os itens anteriores', async () => {
    const row = { accountId: acc, what: 'Teste atomicidade', justification: 'Teste de lote', expenseType: 'pontual', amounts: [10000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
    const r = await ana.post('/budget/central/plan-batch', { costCenterId: mkt.id, year, requestId: crypto.randomUUID(), rows: [row, { ...row, accountId: crypto.randomUUID() }] });
    expect(r.statusCode).toBe(422);
    const central = ok(await ana.get(`/budget/central?year=${year}&costCenterId=${mkt.id}`)).json();
    expect(central.rows.some((r: {what:string})=>r.what==='Teste atomicidade')).toBe(false);
  });
});

it('edição em lote usa controle de versão e evita sobrescrever rascunho', async () => {
  const central = ok(await ana.get(`/budget/central?year=${year}&costCenterId=${mkt.id}`)).json();
  const row = central.rows.find((r:{what:string})=>r.what==='Planejamento importado');
  expect(row).toBeTruthy();
  const body={costCenterId:mkt.id,items:[{id:row.id,rowVersion:row.rowVersion,unitCents:15555}]};
  expect(ok(await ana.post('/budget/central/update-drafts',body)).json()).toEqual({updated:1});
  expect((await ana.post('/budget/central/update-drafts',body)).statusCode).toBe(409);
});
