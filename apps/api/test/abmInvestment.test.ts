/** ABM fase 5: investimento e retorno da play (alocação dentro do vigente, rateio sem dupla contagem, atribuição até 100%, ROI e segregação). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';
import * as s from '../src/db/schema';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, lucas: Client, dir: Client;
const year = 2030 + Math.floor(Math.random() * 60);
const stamp = Date.now().toString(36);
let plan = '', qp = '', qp2 = '', cc = '', acc = '', lineId = '', exp1 = '', oppNew = '', oppOld = '', contact = '';
const ok = <R extends { statusCode: number; body: string }>(r: R, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const measurement = { objective: 'Expansão', kpi: 'Oportunidades', unit: 'contas', source: 'CRM', rule: 'Oportunidade validada', scope: 'play', baseline: 0, baselineOn: '2026-12-01', target: 1, comparator: 'gte', windowEnd: '2026-12-20', partialRule: '', evidenceRequired: 'Registro no CRM', evidenceSources: ['crm'] };
const inv = async (c: Client = dir, id = qp) => (await c.get(`/abm/quarter-plays/${id}/investment`)).json();

beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); lucas = await login(ctx.app, 'lucas@yepnet.test');
  const t = carlos.me.tenant.id, owner = carlos.me.user.id;
  const teamId = (await carlos.get('/admin/users')).json().teams[0].id as string;
  const email = `dir-inv-${stamp}@yepnet.test`;
  const u = ok(await carlos.post('/admin/users', { name: 'Diretoria Fictícia ABM', email, profile: 'diretoria', teamIds: [teamId] }), 201).json();
  dir = await login(ctx.app, email, u.temporaryPassword);
  ok(await carlos.post('/budget/setup'));
  acc = ok(await carlos.get('/budget/structure')).json().accounts.find((a: { code: string }) => a.code === '3.1.03').id;
  cc = ok(await carlos.post('/budget/cost-centers', { code: `AI${stamp.slice(-4)}`, name: 'Marketing ABM Fictício', leaderId: owner, executorIds: [owner] }), 201).json().id;
  const r = ok(await carlos.post('/budget/central/lines', { costCenterId: cc, accountId: acc, what: 'Evento de expansão de infraestrutura', qty: 1, unitCents: 10_000_00, month: '2026-12', justification: 'Play ABM' }), 201).json();
  lineId = r.items[0].id;
  await ctx.db.update(s.budgetLines).set({ approvalState: 'aprovado', approvedCents: 10_000_00 }).where(eq(s.budgetLines.id, lineId));
  const mkExp = async (cents: number, d: string) => (await ctx.db.insert(s.budgetExpenses).values({ tenantId: t, costCenterId: cc, accountId: acc, lineId, occurredOn: '2026-12-10', description: d, amountCents: cents, createdBy: owner } as typeof s.budgetExpenses.$inferInsert).returning({ id: s.budgetExpenses.id }))[0]!.id;
  exp1 = await mkExp(8_000_00, 'Locação do espaço do evento');
  contact = (await ctx.db.insert(s.contacts).values({ tenantId: t, name: `INV${year} Empresa`, segment: 'empresarial', ownerId: owner, createdBy: owner }).returning({ id: s.contacts.id }))[0]!.id;
  const [pl] = await ctx.db.select({ id: s.pipelines.id }).from(s.pipelines).where(eq(s.pipelines.tenantId, t)).limit(1);
  const mkOpp = async (title: string, value: number, createdAt: Date) => (await ctx.db.insert(s.opportunities).values({ tenantId: t, contactId: contact, ownerId: owner, title, pipelineId: pl!.id, valueCents: value, createdAt } as typeof s.opportunities.$inferInsert).returning({ id: s.opportunities.id }))[0]!.id;
  oppOld = await mkOpp('Link dedicado (antiga)', 120_000_00, new Date('2020-01-01'));
  plan = (await carlos.post('/abm/plans', { year, quarter: 1, objective: 'Investimento' })).json().id;
  await carlos.post(`/abm/plans/${plan}/accounts`, { contactIds: [contact] });
  const cands = (await carlos.get(`/abm/plans/${plan}/plays/candidates`)).json().plays;
  const mkQp = async (title: string, i: number) => {
    const id = ok(await carlos.post(`/abm/plans/${plan}/plays`, { playId: cands[i].id, title, ownerId: owner, validatorId: owner, startOn: '2026-12-02', deadlineOn: '2026-12-20', contactIds: [contact], measurement }), 201).json().id;
    for (const to of ['revisao', 'aprovado', 'em_execucao']) { const d = (await carlos.get(`/abm/quarter-plays/${id}`)).json(); ok(await carlos.post(`/abm/quarter-plays/${id}/status`, { rowVersion: d.play.rowVersion, to })); }
    return id as string;
  };
  qp = await mkQp('Expansão de infraestrutura', 0); qp2 = await mkQp('Reputação regional', 1);
  oppNew = await mkOpp('Expansão de rede (nova)', 0, new Date());
});
afterAll(async () => { await carlos.patch(`/admin/users/${dir.me.user.id}`, { active: false }); await ctx.close(); });

describe('investimento e retorno da play', () => {
  it('sem permissão financeira não recebe valores nem consegue lançar', async () => {
    expect(await inv(lucas)).toEqual({ restricted: true });
    expect((await lucas.get('/abm/investment/lines')).statusCode).toBe(403);
    expect((await lucas.post(`/abm/quarter-plays/${qp}/allocations`, { lineId, capCents: 100 })).statusCode).toBe(403);
    expect((await lucas.get(`/abm/plans/${plan}/investment`)).json()).toEqual({ restricted: true });
  });
  it('estimativa é previsto; alocação aprovada é vigente e nunca passa do aprovado do lançamento; quem propõe não aprova', async () => {
    ok(await dir.post(`/abm/quarter-plays/${qp}/estimates`, { description: 'Evento com clientes', competence: '2026-12', qty: 1, unitCents: 10_000_00, costCenterId: cc, accountId: acc, lineId }));
    const a = ok(await dir.post(`/abm/quarter-plays/${qp}/allocations`, { lineId, capCents: 10_000_00 })).json();
    expect((await dir.post(`/abm/quarter-plays/${qp}/allocations/${a.id}/decide`, { decision: 'aprovar' })).statusCode).toBe(403);
    ok(await carlos.post(`/abm/quarter-plays/${qp}/allocations/${a.id}/decide`, { decision: 'aprovar' }));
    const b = ok(await dir.post(`/abm/quarter-plays/${qp2}/allocations`, { lineId, capCents: 1 })).json();
    expect((await carlos.post(`/abm/quarter-plays/${qp2}/allocations/${b.id}/decide`, { decision: 'aprovar' })).json().detail).toMatch(/vigente/);
    const lines = ok(await dir.get('/abm/investment/lines')).json().items;
    expect(lines.find((l: { id: string }) => l.id === lineId)).toMatchObject({ vigenteCents: 10_000_00, allocatedCents: 10_000_00, freeCents: 0 });
    expect((await inv()).figures).toMatchObject({ planned: 10_000_00, current: 10_000_00, realized: 0 });
  });
  it('rateio de uma despesa entre duas plays não passa do valor; reversão sai do realizado', async () => {
    ok(await dir.post(`/abm/quarter-plays/${qp}/cost-links`, { factType: 'despesa', factId: exp1, shareCents: 6_000_00, criterion: 'Uso do espaço: 75%' }));
    expect((await dir.post(`/abm/quarter-plays/${qp}/cost-links`, { factType: 'despesa', factId: exp1, shareCents: 1, criterion: 'Duplicado' })).json().detail).toMatch(/já está vinculado/);
    expect((await dir.post(`/abm/quarter-plays/${qp2}/cost-links`, { factType: 'despesa', factId: exp1, shareCents: 2_000_01, criterion: 'Uso do espaço: 25%' })).json().detail).toMatch(/passaria/);
    const l2 = ok(await dir.post(`/abm/quarter-plays/${qp2}/cost-links`, { factType: 'despesa', factId: exp1, shareCents: 2_000_00, criterion: 'Uso do espaço: 25%' })).json();
    expect((await inv(dir, qp2)).figures.realized).toBe(2_000_00);
    ok(await dir.post(`/abm/quarter-plays/${qp2}/cost-links/${l2.id}/revert`, { reason: 'Rateio refeito' }));
    expect((await inv(dir, qp2)).figures.realized).toBe(0);
    const facts = ok(await dir.get('/abm/investment/facts?type=despesa')).json().items;
    expect(facts.find((f: { id: string }) => f.id === exp1)).toMatchObject({ linkedCents: 6_000_00, freeCents: 2_000_00 });
    // despesa invalidada na Gestão Orçamentária deixa de contar (espelho do estado, sem cópia monetária)
    await ctx.db.update(s.budgetExpenses).set({ status: 'cancelado' }).where(eq(s.budgetExpenses.id, exp1));
    expect((await inv()).figures.realized).toBe(0);
    await ctx.db.update(s.budgetExpenses).set({ status: 'valido' }).where(eq(s.budgetExpenses.id, exp1));
    ok(await dir.post(`/abm/quarter-plays/${qp}/cost-links`, { factType: 'despesa', factId: (await ctx.db.insert(s.budgetExpenses).values({ tenantId: carlos.me.tenant.id, costCenterId: cc, accountId: acc, lineId, occurredOn: '2026-12-12', description: 'Coffee break', amountCents: 2_000_00, createdBy: carlos.me.user.id } as typeof s.budgetExpenses.$inferInsert).returning({ id: s.budgetExpenses.id }))[0]!.id, shareCents: 2_000_00, criterion: 'Integral' }));
    expect((await inv()).figures).toMatchObject({ realized: 8_000_00, available: 2_000_00, deviation: -2_000_00, economy: true });
  });
  it('pipeline influenciado não é retorno; ROI só com margem validada (exemplo da especificação: 100%)', async () => {
    expect((await dir.post(`/abm/quarter-plays/${qp}/attributions`, { opportunityId: oppOld, kind: 'originada', sharePct: 100, eventOn: '2026-12-05', evidence: 'Reunião' })).json().detail).toMatch(/já existia/);
    const old = ok(await dir.post(`/abm/quarter-plays/${qp}/attributions`, { opportunityId: oppOld, kind: 'influenciada', sharePct: 100, eventOn: '2026-12-05', evidence: 'Reunião técnica registrada no CRM' })).json();
    expect((await dir.post(`/abm/quarter-plays/${qp2}/attributions`, { opportunityId: oppOld, kind: 'influenciada', sharePct: 1, eventOn: '2026-12-05', evidence: 'x' })).json().detail).toMatch(/100%/);
    ok(await carlos.post(`/abm/quarter-plays/${qp}/attributions/${old.id}/review`, { decision: 'validar' }));
    let f = (await inv()).figures;
    expect(f).toMatchObject({ pipelineInfluenced: 120_000_00, revenue: null, roi: { state: 'em_apuracao' } });
    const nw = ok(await dir.post(`/abm/quarter-plays/${qp}/attributions`, { opportunityId: oppNew, kind: 'originada', sharePct: 100, eventOn: '2026-12-15', evidence: 'Contrato assinado', revenueCents: 40_000_00, variableCostCents: 24_000_00, revenuePeriod: '2026-12' })).json();
    expect((await dir.post(`/abm/quarter-plays/${qp}/attributions/${nw.id}/review`, { decision: 'validar' })).statusCode).toBe(403);
    ok(await carlos.post(`/abm/quarter-plays/${qp}/attributions/${nw.id}/review`, { decision: 'validar' }));
    f = (await inv()).figures;
    expect(f).toMatchObject({ revenue: 40_000_00, margin: 16_000_00, roi: { state: 'calculado', pct: 100 } });
  });
  it('custo zero validado: ROI não aplicável; consolidação do trimestre', async () => {
    expect((await inv(dir, qp2)).figures.roi.state).toBe('em_apuracao');
    ok(await carlos.post(`/abm/quarter-plays/${qp2}/zero-cost`, { validated: true }));
    expect((await inv(dir, qp2)).figures.roi.state).toBe('nao_aplicavel');
    const p = ok(await dir.get(`/abm/plans/${plan}/investment`)).json();
    expect(p.figures).toMatchObject({ realized: 8_000_00, current: 10_000_00, pipelineInfluenced: 120_000_00 });
    expect(p.plays).toHaveLength(2);
    const ev = await ctx.db.select({ type: s.abmQuarterEvents.type }).from(s.abmQuarterEvents).where(and(eq(s.abmQuarterEvents.planId, plan)));
    expect(ev.map((e) => e.type)).toEqual(expect.arrayContaining(['inv:alocacao_aprovada', 'inv:custo_vinculado', 'inv:custo_revertido', 'inv:retorno_validado', 'inv:custo_zero_validado']));
  });
  it('requisição aberta a partir da play leva o vínculo; filtro "Play ABM" na Gestão Orçamentária é só um recorte', async () => {
    expect((await carlos.post('/budget/purchases', { costCenterId: cc, accountId: acc, lineId, title: 'Buffet do evento', specification: 'Buffet para 40 pessoas no evento de expansão', estimatedCents: 1_500_00, quarterPlayId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
    const pr = ok(await carlos.post('/budget/purchases', { costCenterId: cc, accountId: acc, lineId, title: 'Buffet do evento', specification: 'Buffet para 40 pessoas no evento de expansão', estimatedCents: 1_500_00, quarterPlayId: qp }), 201).json();
    expect(pr.quarterPlayId).toBe(qp);
    expect((await inv()).purchases).toEqual([expect.objectContaining({ id: pr.id, status: 'solicitado', estimatedCents: 1_500_00 })]);
    expect(ok(await carlos.get(`/budget/purchases?quarterPlayId=${qp}`)).json().items.map((x: { id: string }) => x.id)).toEqual([pr.id]);
    const c = ok(await dir.get(`/budget/central?year=2026&quarterPlayId=${qp}`)).json();
    expect(c.rows.map((r: { id: string }) => r.id)).toEqual([lineId]);
    expect(c.options.plays).toEqual(expect.arrayContaining([expect.objectContaining({ id: qp })]));
    expect(ok(await dir.get(`/budget/central?year=2026&quarterPlayId=${qp2}`)).json().rows).toHaveLength(0);
  });
});
