import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { addMonths, emptyEconInput } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { unprocessable } from '../http/errors';
import { saveEconomics } from './economics';
import { todayIn } from './vacations';

const SOURCE = 'demo_viabilidade';
const ACCOUNT_KEY = 'apresentacao-diretoria-v1';
const SCENARIOS = [
  { name: 'Link dedicado 100 Mbps · Unidade Norte', mbps: 100, price: 126_000, capex: 230_000, stage: 'ganha', daysAgo: 85 },
  { name: 'Link dedicado 50 Mbps · Unidade Centro', mbps: 50, price: 99_000, capex: 180_000, stage: 'ganha', daysAgo: 55 },
  { name: 'Link dedicado 200 Mbps · Unidade Leste', mbps: 200, price: 169_000, capex: 270_000, stage: 'ganha', daysAgo: 25 },
  { name: 'Link dedicado 400 Mbps · Nova unidade', mbps: 400, price: 214_000, capex: 340_000, stage: 'proposta', daysAgo: 0 },
  { name: 'Link dedicado 50 Mbps · Circuito avulso', mbps: 50, price: 38_000, capex: 260_000, stage: 'proposta', daysAgo: 0 },
  { name: 'Link dedicado 100 Mbps · Proposta recusada', mbps: 100, price: 68_000, capex: 250_000, stage: 'perdida', daysAgo: 40 },
] as const;

const PORTFOLIO = [
  { code: 'NORTE', title: 'Rede regional com superávit e aditivo', months: 36, monthly: 420_000, cost: 255_000, covered: 36,
    source: SCENARIOS[0].name, increase: { month: 6, monthly: 490_000, cost: 290_000 } },
  { code: 'CENTRO', title: 'Circuitos legados deficitários', months: 12, monthly: 138_000, cost: 179_000, covered: 12,
    source: SCENARIOS[1].name },
  { code: 'LESTE', title: 'Expansão com custo conhecido só no primeiro semestre', months: 24, monthly: 240_000, cost: 182_000, covered: 6,
    source: SCENARIOS[2].name },
  { code: 'MED', title: 'Atendimento sob demanda com consumo confirmado', months: 24, monthly: 0, cost: 310_000, covered: 1,
    balance: 3_500_000, confirmed: 470_000 },
  { code: 'SUL', title: 'Mensalidade com início de faturamento futuro', months: 24, monthly: 215_000, cost: 158_000, covered: 21,
    deferred: 3 },
] as const;

async function seedDemoPortfolio(tx: DbOrTx, tenantId: string, actorId: string, contactId: string, branchId: string,
  start: string, opportunities: ReadonlyMap<string, string>) {
  const numbers = await tx.select({ number: s.contractVersions.number }).from(s.contractVersions)
    .innerJoin(s.contracts, eq(s.contractVersions.contractId, s.contracts.id))
    .where(and(eq(s.contracts.tenantId, tenantId), eq(s.contracts.contactId, contactId), eq(s.contractVersions.tenantId, tenantId)));
  const existing = new Set(numbers.map(({ number }) => number));
  const endsAfter = (from: string, months: number) => {
    const date = new Date(addMonths(from, months) + 'T00:00:00Z');
    date.setUTCDate(0);
    return date.toISOString().slice(0, 10);
  };
  const month = (from: string, offset: number) => addMonths(from, offset).slice(0, 7);
  let contractsCreated = 0;
  for (const demo of PORTFOLIO) {
    const number = `{SEED} SAUDE-${demo.code}`;
    if (existing.has(number)) continue;
    const demand = 'balance' in demo;
    const increase = 'increase' in demo ? demo.increase : null;
    const billingStartAt = addMonths(start, 'deferred' in demo ? demo.deferred : 0);
    const endAt = endsAfter(start, demo.months);
    const [contract] = await tx.insert(s.contracts).values({
      tenantId, contactId, branchId, opportunityId: 'source' in demo ? opportunities.get(`{SEED} ${demo.source}`) : null,
      billingType: demand ? 'medicao' : 'recorrente', stage: 'vigente', currentVersion: increase ? 2 : 1,
      validatedAt: new Date(), validatedBy: actorId, commercialOwnerId: actorId, operationalOwnerId: actorId, createdBy: actorId,
    }).returning({ id: s.contracts.id });
    const contractId = contract!.id;
    const baseVersion = { tenantId, contractId, number, object: `{SEED} ${demo.title}`, startAt: start,
      billingStartAt, endAt, termMonths: demo.months, billingDay: 1, createdBy: actorId };
    const [version1] = await tx.insert(s.contractVersions).values({ ...baseVersion, version: 1,
      monthlyCents: demo.monthly, totalCents: demand ? demo.balance : demo.monthly * demo.months,
    }).returning({ id: s.contractVersions.id });
    const writeEstimate = (contractVersionId: string, from: string, covered: number, monthlyCost: number) =>
      tx.insert(s.businessContractEstimates).values({ tenantId, contractVersionId, fromMonth: month(from, 0),
        toMonth: month(from, covered - 1), costCents: monthlyCost * covered,
        source: '{SEED} Estimativa fictícia de custos para demonstração', createdBy: actorId });
    await writeEstimate(version1!.id, billingStartAt, increase?.month ?? demo.covered, demo.cost);
    if (increase) {
      const effectiveFrom = addMonths(start, increase.month);
      const [version2] = await tx.insert(s.contractVersions).values({ ...baseVersion, version: 2, changeKind: 'aditivo',
        reason: '{SEED} Ampliação fictícia de capacidade', effectiveFrom, monthlyCents: increase.monthly,
        totalCents: demo.monthly * increase.month + increase.monthly * (demo.months - increase.month),
      }).returning({ id: s.contractVersions.id });
      await writeEstimate(version2!.id, effectiveFrom, demo.months - increase.month, increase.cost);
    }
    if (demand) {
      await tx.insert(s.contractLedger).values([
        { tenantId, contractId, kind: 'credito', amountCents: demo.balance, occurredOn: start,
          description: '{SEED} Saldo contratual disponível', createdBy: actorId },
        { tenantId, contractId, kind: 'consumo', amountCents: demo.confirmed, occurredOn: start,
          description: '{SEED} Pedido confirmado de atendimento', createdBy: actorId },
      ]);
    }
    await tx.insert(s.contractEvents).values({ tenantId, contractId, type: 'cadastro', actorId,
      summary: `Contrato fictício ${number} cadastrado para demonstração`, payload: { demo: true } });
    contractsCreated++;
  }
  return contractsCreated;
}

/** Recebe a transação do chamador. Gera exemplos com o mesmo motor usado ao salvar a viabilidade. */
export async function seedViabilityDemo(tx: DbOrTx, tenantId: string, actorId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${tenantId}), hashtext(${SOURCE}))`);
  const [pipeline] = await tx.select({ id: s.pipelines.id, name: s.pipelines.name, proposal: s.pipelineStages.key })
    .from(s.pipelines)
    .innerJoin(s.pipelineStages, and(eq(s.pipelineStages.pipelineId, s.pipelines.id), eq(s.pipelineStages.tenantId, tenantId)))
    .where(and(eq(s.pipelines.tenantId, tenantId), eq(s.pipelines.active, true), eq(s.pipelineStages.active, true),
      eq(s.pipelineStages.kind, 'open'), sql`lower(trim(${s.pipelineStages.name})) = 'proposta'`))
    .orderBy(desc(s.pipelines.isDefault), asc(s.pipelines.position), asc(s.pipelines.id)).limit(1);
  if (!pipeline) throw unprocessable('É necessário um funil ativo com a etapa Proposta.');

  const [doc] = await tx.select({ id: s.fiscalDocTypes.id, branchId: s.fiscalDocTypes.branchId })
    .from(s.fiscalDocTypes)
    .innerJoin(s.salesBranches, and(eq(s.salesBranches.id, s.fiscalDocTypes.branchId), eq(s.salesBranches.tenantId, tenantId)))
    .where(and(eq(s.fiscalDocTypes.tenantId, tenantId), eq(s.fiscalDocTypes.active, true),
      eq(s.salesBranches.active, true), eq(s.fiscalDocTypes.fiscalKind, 'servico')))
    .orderBy(desc(sql`upper(${s.fiscalDocTypes.code}) like '%NFCOM%'`), asc(s.salesBranches.position),
      asc(s.fiscalDocTypes.position), asc(s.fiscalDocTypes.id)).limit(1);
  if (!doc) throw unprocessable('É necessário um documento fiscal de serviço ativo em uma filial.');

  const contactKey = and(eq(s.contacts.tenantId, tenantId), eq(s.contacts.sourceSystem, SOURCE),
    eq(s.contacts.externalId, ACCOUNT_KEY));
  const [existing] = await tx.select({ id: s.contacts.id, deletedAt: s.contacts.deletedAt })
    .from(s.contacts).where(contactKey).limit(1);
  if (existing?.deletedAt) throw unprocessable('A conta fictícia foi excluída. Restaure-a antes de semear novamente.');
  const [account] = existing ? [existing] : await tx.insert(s.contacts).values({
    tenantId, name: '{SEED} Grupo Horizonte Fictício', nature: 'privada', segment: 'empresarial',
    ownerId: actorId, createdBy: actorId, sourceSystem: SOURCE, externalId: ACCOUNT_KEY,
  }).returning({ id: s.contacts.id });
  const old = await tx.select({ id: s.opportunities.id, title: s.opportunities.title }).from(s.opportunities)
    .where(and(eq(s.opportunities.tenantId, tenantId), eq(s.opportunities.contactId, account!.id),
      isNull(s.opportunities.deletedAt)));
  const byTitle = new Map(old.map((row) => [row.title, row.id]));
  const items: { id: string; title: string; status: typeof SCENARIOS[number]['stage'] }[] = [];
  const now = Date.now();
  const daysBefore = (days: number) => new Date(now - days * 86_400_000);
  let created = 0;

  for (const scenario of SCENARIOS) {
    const title = `{SEED} ${scenario.name}`;
    const known = byTitle.get(title);
    if (known) {
      items.push({ id: known, title, status: scenario.stage });
      continue;
    }
    const open = scenario.stage === 'proposta';
    const finishedAt = open ? null : daysBefore(scenario.daysAgo);
    const proposedAt = daysBefore(scenario.daysAgo + 2);
    const createdAt = daysBefore(scenario.daysAgo + 5);
    const [opp] = await tx.insert(s.opportunities).values({
      tenantId, contactId: account!.id, ownerId: actorId, createdBy: actorId, title,
      pipelineId: pipeline.id, stage: open ? pipeline.proposal : scenario.stage, saleKind: 'venda_consultiva',
      referencePricing: false,
      branchId: doc.branchId, valueCents: scenario.price, createdAt, updatedAt: finishedAt ?? proposedAt,
      stageChangedAt: finishedAt ?? proposedAt, proposalStatus: open ? 'rascunho' : scenario.stage === 'ganha' ? 'aceita' : 'recusada',
      wonAt: scenario.stage === 'ganha' ? finishedAt : null,
      lostAt: scenario.stage === 'perdida' ? finishedAt : null,
    }).returning();
    await tx.insert(s.opportunityItems).values({
      tenantId, opportunityId: opp!.id, description: `Link dedicado ${scenario.mbps} Mbps`, qtyMilli: 1000,
      unitCents: scenario.price, fiscalDocTypeId: doc.id, dealKind: 'recorrencia', basketKind: 'recorrencia',
      linkBandwidthMilliMbps: scenario.mbps * 1000, createdBy: actorId,
    });
    const result = await saveEconomics(tx, opp!, {
      ...emptyEconInput(),
      capex: [{ description: 'Implantação fictícia do circuito', kind: 'recorrencia', qtyMilli: 1000,
        unitCents: scenario.capex, impact: 'material' }],
      opex: [{ description: 'Infraestrutura mensal fictícia', kind: 'recorrencia', qtyMilli: 1000,
        unitCents: 9_000, impact: 'material' }],
      scopedBaskets: { recorrencia: { termMonths: 24, fiscalDocId: doc.id, priceCents: scenario.price } },
    }, actorId, scenario.stage === 'ganha' ? 'ganha' : 'salvo');
    if (!result?.deal?.cells.some((cell) => cell.proposedResult)) {
      throw unprocessable('Não foi possível calcular os exemplos com os parâmetros vigentes de viabilidade.');
    }
    const event = { tenantId, opportunityId: opp!.id, actorId, sourceSystem: SOURCE, payload: { demo: true } };
    await tx.insert(s.opportunityEvents).values([
      { ...event, type: 'created', occurredAt: createdAt, observedAt: createdAt },
      { ...event, type: 'stage_changed', toValue: pipeline.proposal, occurredAt: proposedAt, observedAt: proposedAt },
      ...(finishedAt ? [{ ...event, type: 'stage_changed', fromValue: pipeline.proposal, toValue: scenario.stage,
        occurredAt: finishedAt, observedAt: finishedAt }] : []),
    ]);
    items.push({ id: opp!.id, title, status: scenario.stage });
    byTitle.set(title, opp!.id);
    created++;
  }
  const [tenant] = await tx.select({ timezone: s.tenants.timezone }).from(s.tenants).where(eq(s.tenants.id, tenantId));
  const start = todayIn(tenant!.timezone).slice(0, 7) + '-01';
  const contractsCreated = await seedDemoPortfolio(tx, tenantId, actorId, account!.id, doc.branchId, start, byTitle);
  return { contactId: account!.id, pipeline: pipeline.name, created, contractsCreated, items };
}
