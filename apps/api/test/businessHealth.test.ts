import { afterAll, beforeAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { addMonths } from '@isp/domain';
import * as s from '../src/db/schema';
import { businessPeriod } from '../src/services/businessHealth';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>, director: Client, seller: Client;
const periods = businessPeriod('America/Sao_Paulo', 36);
const day = (n: number, date = '01') => `${periods[n]}-${date}`;
const url = '/intelligence/business-health';
const ok = <R extends { statusCode: number; body: string }>(response: R, status = 200) => {
  expect(response.statusCode, response.body).toBe(status);
  return response;
};

beforeAll(async () => {
  ctx = await makeApp();
  [director, seller] = await Promise.all([login(ctx.app, 'carlos@yepnet.test'), login(ctx.app, 'lucas@yepnet.test')]);
});
afterAll(async () => { await ctx?.close(); });

it('consolida aditivos e custos, respeita acessos e usa a mesma base na renovação e no consumo incremental', async () => {
  const tenantId = director.me.tenant.id, ownerId = director.me.user.id;
  const lookups = ok(await director.get('/meta/lookups')).json();
  const pipelineId = lookups.pipelines.find((p: { key: string }) => p.key === 'empresarial').id;
  const opp = ok(await director.post('/opportunities', { newContact: { name: 'Carteira projeção teste', segment: 'empresarial' },
    title: 'Oportunidade incremental', pipelineId }), 201).json();
  const [opportunity] = await ctx.db.select({ contactId: s.opportunities.contactId }).from(s.opportunities).where(eq(s.opportunities.id, opp.id));
  const { contactId } = opportunity!;
  const newContract = async (billingType: 'recorrente' | 'medicao', currentVersion = 1) => {
    const [c] = await ctx.db.insert(s.contracts).values({ tenantId, contactId, billingType, currentVersion, stage: 'vigente',
      validatedAt: new Date(), operationalOwnerId: ownerId, commercialOwnerId: ownerId }).returning({ id: s.contracts.id });
    return c!.id;
  };
  const contractId = await newContract('recorrente', 2);
  const demandId = await newContract('medicao');
  const unpricedId = await newContract('recorrente');
  const unvalidatedId = await newContract('recorrente');
  await ctx.db.update(s.contracts).set({ validatedAt: null }).where(eq(s.contracts.id, unvalidatedId));
  const general = { tenantId, object: 'Link teste', startAt: day(0), endAt: day(23, '28'), billingStartAt: day(1), billingDay: 10, termMonths: 24 };
  const versions = await ctx.db.insert(s.contractVersions).values([
    { ...general, contractId, number: 'CT-IMPACTO', version: 1, monthlyCents: 1000 },
    { ...general, contractId, number: 'CT-IMPACTO', version: 2, changeKind: 'aditivo', effectiveFrom: day(2, '20'), monthlyCents: 1200 },
    { ...general, contractId: demandId, number: 'CT-DEMANDA', version: 1, totalCents: 100_000 },
    { ...general, contractId: unpricedId, number: 'CT-SEM-CUSTO', version: 1, monthlyCents: 100, endAt: day(1, '28') },
    { ...general, contractId: unvalidatedId, number: 'CT-RASCUNHO', version: 1, monthlyCents: 3000 },
  ]).returning({ id: s.contractVersions.id });
  const [ledger] = await ctx.db.insert(s.contractLedger).values({ tenantId, contractId: demandId, kind: 'consumo',
    amountCents: 400, occurredOn: day(3), description: 'Pedido confirmado', opportunityId: opp.id }).returning({ id: s.contractLedger.id });
  await ctx.db.insert(s.contractLedger).values([
    { tenantId, contractId: demandId, kind: 'credito', amountCents: 100_000, occurredOn: day(1), description: 'Saldo contratual' },
    { tenantId, contractId: demandId, kind: 'estorno', amountCents: 100, occurredOn: day(3), description: 'Estorno parcial', reversesId: ledger!.id },
  ]);
  const [line] = await ctx.db.insert(s.contractLines).values({
    tenantId, contractId: demandId, itemNumber: '1', description: 'Pedido confirmado', unit: 'un', qty4: 100_000, price4: 30_000,
  }).returning({ id: s.contractLines.id });
  const measured = await ctx.db.insert(s.contractMeasurements).values([
    { tenantId, contractId: demandId, opportunityId: opp.id, groupId: randomUUID(), competence: periods[3]!, title: 'Pedido atestado', status: 'atestada' },
    { tenantId, contractId: demandId, opportunityId: opp.id, groupId: randomUUID(), competence: periods[3]!, title: 'Pedido em elaboração' },
  ]).returning({ id: s.contractMeasurements.id });
  await ctx.db.insert(s.contractMeasurementItems).values(measured.map(({ id }) => ({
    tenantId, measurementId: id, lineId: line!.id, qty4: 10_000, price4: 30_000,
  })));

  expect((await seller.get(url)).statusCode).toBe(403);
  const base = ok(await director.get(url)).json();
  const initial = base.contracts.find((c: { id: string }) => c.id === contractId);
  expect(initial.summary).toMatchObject({ revenueCents: 12_800, costCents: null });
  expect(base.contracts.some((c: { id: string }) => c.id === unvalidatedId)).toBe(false);
  expect(base.contracts.find((c: { id: string }) => c.id === demandId)).toMatchObject({ availableCents: 99_700, summary: { revenueCents: 300 } });
  for (const horizon of [12, 24, 36]) {
    const d = ok(await director.get(`${url}?horizon=${horizon}`)).json();
    expect(d.monthly).toHaveLength(horizon);
    expect(d.summary.companyOverheadCents).toBe(80_000 * horizon);
    expect(d.monthly.every((m: { companyOverheadCents: number }) => m.companyOverheadCents === 80_000)).toBe(true);
    expect(d.contracts.find((c: { id: string }) => c.id === contractId).summary.companyOverheadCents).toBe(0);
    expect(d.contracts.find((c: { id: string }) => c.id === contractId).summary.revenueCents).toBe(horizon === 12 ? 12_800 : 27_200);
  }

  const estimateUrl = `${url}/contracts/${contractId}/estimates`;
  expect((await seller.post(estimateUrl, { versionId: versions[1]!.id, costCents: 5000, fromMonth: periods[3], toMonth: periods[11], source: 'Financeiro' })).statusCode).toBe(403);
  ok(await director.post(estimateUrl, { versionId: versions[1]!.id, costCents: 5400, fromMonth: periods[3], toMonth: periods[11], source: 'Premissas de custo' }), 201);
  const evaluated = ok(await director.get(url)).json();
  expect(evaluated.contracts.find((c: { id: string }) => c.id === contractId)).toMatchObject({
    summary: { revenueCents: 12_800, coveredRevenueCents: 10_800, costCents: 5400, resultCents: 5400, marginPct: 50 },
    estimates: [{ source: 'Premissas de custo', responsible: director.me.user.name, applied: true }],
  });

  const impactUrl = `/opportunities/${opp.id}/economics/business-impact`;
  expect(ok(await director.get(impactUrl)).json()).toMatchObject({ before: evaluated.summary, pending: 'economics' });
  const snapshot = { mode: 'pontual', priceCents: 1000, priceSource: 'informado', term: { N: 0, d: 0 },
    decision: { basis: 'proposto' }, statement: { month: { revenue: 1000, net: 400 }, total: { revenue: 1000, net: 400 } } };
  await ctx.db.insert(s.opportunityEconomics).values({ tenantId, opportunityId: opp.id, input: {}, result: snapshot });
  expect(ok(await director.get(impactUrl)).json()).toMatchObject({ pending: 'start' });
  const effective = addMonths(day(0, '11'), 3);
  const renewal = ok(await director.get(`${impactUrl}?start=${effective}&replaces=${contractId}`)).json();
  expect(renewal.before).toEqual(evaluated.summary);
  expect(renewal.scenario.after.companyOverheadCents).toBe(evaluated.summary.companyOverheadCents);
  expect(renewal.scenario.after.revenueCents).toBe(evaluated.summary.revenueCents - 8 * 1200 + 1000);

  await ctx.db.update(s.opportunities).set({ saleKind: 'consumo_contrato', measurementContractId: demandId }).where(eq(s.opportunities.id, opp.id));
  const consumption = ok(await director.get(`${impactUrl}?start=${effective}`)).json();
  expect(consumption).toMatchObject({ before: evaluated.summary, consuming: true, scenario: { confirmedCents: 300, resultDeltaCents: 280,
    after: { revenueCents: evaluated.summary.revenueCents + 700 } } });
});

it('projeta somente os meses restantes de um circuito iniciado e permite confirmar um link sem banda cadastrada', async () => {
  const tenantId = director.me.tenant.id;
  const opp = ok(await director.post('/opportunities', { newContact: { name: 'Circuito iniciado teste', segment: 'empresarial' },
    title: 'Circuito em operação' }), 201).json();
  await ctx.db.insert(s.opportunityItems).values({ tenantId, opportunityId: opp.id, description: 'Circuito legado',
    dealKind: 'recorrencia', qtyMilli: 1000, unitCents: 1000, createdBy: director.me.user.id });
  await ctx.db.insert(s.opportunityEconomics).values({ tenantId, opportunityId: opp.id, input: {}, result: {
    mode: 'recorrente', priceCents: 1000, priceSource: 'informado', term: { N: 6 }, decision: { basis: 'proposto' }, fiscal: { profitTaxBp: 0 },
    statement: { month: { revenue: 1000, net: 100, amortization: 300 }, after: { revenue: 1000, net: 400, amortization: 0 }, afterFrom: 3,
      total: { revenue: 6000, net: 1800, amortization: 600 } },
  } });
  const impact = `/opportunities/${opp.id}/economics/business-impact`;
  const started = addMonths(day(0), -2);
  expect(ok(await director.get(`${impact}?start=${started}`)).json()).toMatchObject({ pending: 'period' });
  const remaining = ok(await director.get(`${impact}?start=${started}&started=true`)).json();
  expect(remaining).toMatchObject({ baskets: [{ summary: { revenueCents: 4000, costCents: 2400, resultCents: 1600 } }],
    links: null, canConfirmCircuit: true });
  expect(ok(await director.get(`${impact}?start=${started}&started=true&confirmCircuit=true`)).json())
    .toMatchObject({ links: { contributionCents: 1600, sharedInvestmentCents: 0 } });
  const upcoming = addMonths(day(0), 11);
  expect(ok(await director.get(`${impact}?start=${upcoming}&confirmCircuit=true`)).json())
    .toMatchObject({ startMonth: periods[0], endMonth: periods[11], baskets: [{ summary: { revenueCents: 1000, resultCents: 100 },
      phases: [
        { phase: 'recovery', startMonth: periods[11], endMonth: periods[12], months: 2, resultCents: 200 },
        { phase: 'after', startMonth: periods[13], endMonth: periods[16], months: 4, resultCents: 1600 },
      ] }], links: { contributionCents: 100, sharedInvestmentCents: 300, additionalLinkCents: 400 } });
  expect(ok(await director.get(`${impact}?start=${day(1)}&started=true`)).json()).toMatchObject({ pending: 'startedFuture' });
  expect(ok(await director.get(`${impact}?start=${addMonths(day(0), -6)}&started=true`)).json())
    .toMatchObject({ pending: 'noRemainingProjection' });
});

it('semeia uma carteira com aditivo, déficit, cobertura parcial, saldo sob demanda e faturamento futuro', async () => {
  const seedUrl = '/admin/demo/viability';
  expect((await seller.post(seedUrl)).statusCode).toBe(403);
  const tenantId = director.me.tenant.id, actorId = director.me.user.id;
  const lookups = ok(await director.get('/meta/lookups')).json();
  await ctx.db.insert(s.fiscalDocTypes).values({ tenantId, branchId: lookups.branches[0].id,
    code: 'NFCOM-SEED-TESTE', name: 'Nota de telecomunicações de teste',
    taxes: [{ name: 'ICMS', percentBp: 1500, fixedCents: 0, active: true }] });
  await ctx.db.insert(s.econSettingsVersions).values({ tenantId, validFrom: day(0), createdBy: actorId,
    values: { marginTargetBp: 2000, netMarginTargetBp: 2000, tmaMonthlyBp: 100, commissionBp: 0, lossPrivateBp: 0,
      lossPublicBp: 0, contingencyCapexBp: 0, contingencyOpexBp: 0, paybackMaxPrivate: 6, paybackMaxPublic: 12,
      overheadBp: 0, incomeTaxBp: 0, blockOutsidePolicy: true } });
  const seeded = ok(await director.post(seedUrl)).json();
  expect(seeded).toMatchObject({ created: 6, contractsCreated: 5 });
  expect(ok(await director.post(seedUrl)).json()).toMatchObject({ created: 0, contractsCreated: 0 });
  const data = ok(await director.get(url)).json();
  const contract = (code: string) => data.contracts.find((row: { number: string }) => row.number === `{SEED} SAUDE-${code}`);
  expect(contract('NORTE').summary).toMatchObject({ revenueCents: 5_460_000, costCents: 3_270_000, resultCents: 2_190_000 });
  expect(contract('CENTRO').summary).toMatchObject({ resultCents: -492_000 });
  expect(contract('LESTE').summary).toMatchObject({ revenueCents: 2_880_000, coveredRevenueCents: 1_440_000, resultCents: 348_000 });
  expect(contract('MED')).toMatchObject({ availableCents: 3_030_000, summary: { revenueCents: 470_000, resultCents: 160_000 } });
  expect(contract('SUL').summary).toMatchObject({ revenueCents: 1_935_000, resultCents: 513_000 });
});
