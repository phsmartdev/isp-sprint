/**
 * Gestão de Contratos → Controle de Empenhos: itens do contrato, notas de empenho com itens, medições (com revisão por
 * versão), pendências, alertas, importação da planilha e o consumo pelas oportunidades da pipeline (como na ata).
 */
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { COMMITMENT_MOVE_KINDS, COMMITMENT_MOVE_LABELS, CONTRACT_ITEM_KINDS, contractItemAmounts, contractValuesFromItems, coversYear, lineContractedCents, itemKindOf, LINE_CLASSES, itemsTotals, commitmentItemBalances, commitmentAmountCents, MEASUREMENT_KINDS, MEASUREMENT_STATUS_LABELS, PPM, REVISION_REASONS, REVISION_REASON_LABELS, adjustmentTable, cents, factorToPct, fromQ4, parseAdjustmentIndex, q4, retroactiveFor, value4, type CommitmentMoveKind, type MeasurementStatus } from '@isp/domain';
import { defineRoute, IdParams } from '../http/route';
import { forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { addEvent, contractScope, currentVersion, usersBySector, loadContract, newVersion, normDesc, productsToLines, syncBillingType, type VersionPatch } from '../services/contracts';
import { bumpVersion, loadOpportunity } from '../services/opportunities';
import { agencyShort, brl, monthName, monthlyCommitmentReport, reportHtml, reportXlsx } from '../services/measurementReport';
import { sendAlert } from '../services/email';
import { allocateItems, availableFor, commitmentOptionsFor, canManageCommitments, controlCurve, controlData, controlDataMany, controlState, linePriceAt, recurringFranchises, settingsOf, sharesAt, toCommitIn, todayIso, type ControlData } from '../services/commitmentControl';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Competência no formato AAAA-MM');
const qty = z.number().min(0).max(1_000_000_000);
const franchiseQty = qty.refine((n) => n > 0 && fromQ4(q4(n)) === n, 'Informe uma quantidade positiva com até quatro casas decimais.');
const productUnitCents = z.number().min(0).max(100_000_000_000).refine((n) => Math.round(n * 100) / 100 === n, 'Informe até quatro casas decimais em reais.');

function productAmountsPatch(before: Awaited<ReturnType<typeof currentVersion>>, items: s.ContractItem[]) {
  const previous = contractValuesFromItems(before.items, before.termMonths);
  const next = contractValuesFromItems(items, before.termMonths);
  return {
    monthlyCents: next.monthlyCents,
    ...((before.totalCents == null || before.totalCents === previous.totalCents) ? { totalCents: next.totalCents } : {}),
  };
}
const MParams = z.object({ id: z.string().uuid(), mid: z.string().uuid() });
const brl4 = (v4: number) => (v4 / 10_000).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const nQty = (q: number) => fromQ4(q).toLocaleString('pt-BR', { maximumFractionDigits: 4 });

async function manageable(db: DbOrTx, auth: AuthContext, id: string) {
  const c = await loadContract(db, auth, id);
  if (!canManageCommitments(auth, c)) throw forbidden('Empenhos e medições são do Financeiro, da gestão de contratos ou dos responsáveis do contrato.');
  return c;
}
async function versionOf(db: DbOrTx, c: { id: string; currentVersion: number }) {
  const [v] = await db.select({ number: s.contractVersions.number, object: s.contractVersions.object, startAt: s.contractVersions.startAt, endAt: s.contractVersions.endAt, termMonths: s.contractVersions.termMonths, totalCents: s.contractVersions.totalCents }).from(s.contractVersions).where(and(eq(s.contractVersions.contractId, c.id), eq(s.contractVersions.version, c.currentVersion))).limit(1);
  return v ?? null;
}

/** RN04: nenhuma medição excede o saldo do item contratual. */
function checkContractBalance(d: ControlData, items: { lineId: string; qty4: number }[], except?: { exceptMeasurement?: string; exceptOpportunity?: string }) {
  for (const x of items) {
    const l = d.lines.find((y) => y.id === x.lineId);
    if (!l) throw unprocessable('Item que não é deste contrato.');
    const free = availableFor(d, x.lineId, except);
    if (x.qty4 > free) throw unprocessable(`Item ${l.itemNumber} (${l.description.slice(0, 60)}): ${nQty(x.qty4)} ${l.unit} passa do saldo do contrato (${nQty(Math.max(0, free))}). Execução acima do contratado não é permitida; registre um aditivo.`, [{ path: `items.${x.lineId}`, message: 'Saldo do contrato' }]);
  }
}

type Rule = { commitmentBlock: boolean; commitmentAllocation: string };
const allocationOf = (c: Pick<Rule, 'commitmentAllocation'>) => (c.commitmentAllocation === 'rateio' ? 'rateio' : 'fifo') as 'fifo' | 'rateio';

/** Grava os itens da medição com o preço vigente na competência (RN08) e a baixa pela ordem do contrato (RN09). */
async function saveMeasurementItems(db: DbOrTx, tenantId: string, measurementId: string, d: ControlData, competence: string, items: { lineId: string; qty4: number; commitmentItemId?: string | null }[], rule: Rule, except?: string) {
  const alloc = allocateItems(d, competence, items, except, allocationOf(rule));
  const uncovered = alloc.filter((a) => a.uncovered4 > 0);
  if (rule.commitmentBlock && uncovered.length) throw unprocessable(`Este contrato bloqueia medição sem empenho: ${uncovered.map((u) => `item ${d.lines.find((l) => l.id === u.lineId)?.itemNumber} (${nQty(u.uncovered4)} sem cobertura)`).join(', ')}.`);
  await db.delete(s.contractMeasurementItems).where(eq(s.contractMeasurementItems.measurementId, measurementId));
  if (alloc.length) await db.insert(s.contractMeasurementItems).values(alloc.map((a) => ({ tenantId, measurementId, lineId: a.lineId, qty4: a.qty4, price4: linePriceAt(d, a.lineId, competence), allocations: a.allocations, uncovered4: a.uncovered4 })));
  return alloc.map((a) => ({ ...a, price4: linePriceAt(d, a.lineId, competence) }));
}

function serialize(d: ControlData, st: ReturnType<typeof controlState>) {
  const lineById = new Map(d.lines.map((l) => [l.id, l]));
  const sourceName = new Map(d.raw.sources.map((x) => [x.id, x.name]));
  const reservationsByLine = new Map<string, { opportunityId: string; code: number; title: string; stage: string; qty4: number }[]>();
  for (const r of d.raw.reservations) reservationsByLine.set(r.r.lineId, [...(reservationsByLine.get(r.r.lineId) ?? []), { opportunityId: r.r.opportunityId, code: r.code, title: r.title, stage: r.stage, qty4: r.r.qty4 }]);
  const measurements = d.raw.measurements.map((m) => {
    const its = d.raw.mItems.filter((x) => x.measurementId === m.id);
    const v4 = its.reduce((a, x) => a + value4(x.qty4, x.price4), 0);
    return { ...m, statusLabel: MEASUREMENT_STATUS_LABELS[m.status as MeasurementStatus], revisionReasonLabel: m.revisionReason ? REVISION_REASON_LABELS[m.revisionReason as keyof typeof REVISION_REASON_LABELS] : null, valueV4: v4, uncoveredV4: its.reduce((a, x) => a + value4(x.uncovered4, x.price4), 0), items: its.map((x) => ({ ...x, valueV4: value4(x.qty4, x.price4) })) };
  });
  const commitments = d.raw.commitments.map((c) => {
    const its = d.raw.cItems.filter((i) => i.commitmentId === c.id).map((i) => {
      const adj = d.items.find((x) => x.id === i.id)!.adjust4;
      const l = lineById.get(i.lineId);
      const balance4 = st.ciBal.get(i.id) ?? 0;
      const val = st.ciVal.get(i.id) ?? { committedV4: value4(i.qty4 + adj, l?.price4 ?? 0), usedV4: 0, balanceV4: value4(balance4, l?.price4 ?? 0) };
      return { ...i, price4: i.price4 ?? l?.price4 ?? 0, adjust4: adj, balance4, valueV4: val.committedV4, usedV4: val.usedV4, balanceV4: val.balanceV4, valueAdjust4: d.items.find((x) => x.id === i.id)?.valueAdjust4 ?? 0, moves: d.raw.moves.filter((m) => m.commitmentItemId === i.id).map((m) => ({ ...m, kindLabel: COMMITMENT_MOVE_LABELS[m.kind as CommitmentMoveKind] ?? m.kind })) };
    });
    // virada (RN10): NE nova que recebeu o saldo suprimido desta e NEs antigas que esta substitui
    const linked = [...new Set(d.raw.moves.filter((m) => m.kind === 'supressao' && m.linkedCommitmentId && its.some((i) => i.id === m.commitmentItemId)).map((m) => m.linkedCommitmentId!))];
    const replaces = [...new Set(d.raw.moves.filter((m) => m.kind === 'supressao' && m.linkedCommitmentId === c.id).map((m) => d.raw.cItems.find((i) => i.id === m.commitmentItemId)?.commitmentId).filter((x): x is string => !!x))];
    const num = (id: string) => d.raw.commitments.find((x) => x.id === id)?.number ?? '';
    return { ...c, sourceName: c.sourceId ? sourceName.get(c.sourceId) ?? null : c.source, items: its, valueV4: its.reduce((a, i) => a + i.valueV4, 0), balanceV4: c.cancelledAt ? 0 : its.reduce((a, i) => a + i.balanceV4, 0), suppressedV4: its.reduce((a, i) => a + i.moves.filter((m) => m.kind === 'supressao').reduce((t, m) => t + (m.value4 ?? value4(m.qty4, i.price4)), 0), 0),
      /** consumo em R$ acima do valor da nota (preço reajustado sem reforço de valor) */ valueDeficitV4: c.cancelledAt ? 0 : its.reduce((a, i) => a + Math.max(0, -i.balanceV4), 0), reempenhadaEm: linked.map((id) => ({ id, number: num(id) })), substitui: replaces.map((id) => ({ id, number: num(id) })) };
  });
  // pendências estruturadas (PF05): sem empenho, reforço de valor e retroativo (a nota fiscal é do Financeiro)
  const pendencias = [
    ...measurements.filter((m) => m.status !== 'cancelada' && !m.superseded && m.uncoveredV4 > 0).map((m) => ({ kind: 'aguardando_empenho', label: 'Aguardando empenho', measurementId: m.id, title: m.title, competence: m.competence, valueV4: m.uncoveredV4, since: m.createdAt })),
    // empenho em R$ insuficiente (o preço subiu e a NE não foi reforçada em valor)
    ...commitments.filter((c) => c.valueDeficitV4 > 0).map((c) => ({ kind: 'reforco_valor', label: 'Reforço de valor da NE', measurementId: c.id, title: `${c.number}: consumo acima do valor empenhado`, competence: `${c.fiscalYear}-12`, valueV4: c.valueDeficitV4, since: c.createdAt })),
    // PF05.3: retroativo de reajuste a cobrar, por medição
    ...d.raw.retros.filter((x) => x.status === 'pendente').flatMap((x) => {
      const m = measurements.find((y) => y.id === x.measurementId);
      const a = d.raw.adjustments.find((y) => y.id === x.adjustmentId);
      return m && !m.superseded && m.status !== 'cancelada' ? [{ kind: 'retroativo', label: 'Retroativo de reajuste', measurementId: m.id, title: `${m.title} · ${a?.indexName ?? 'reajuste'}`, competence: m.competence, valueV4: x.diffV4, since: a?.createdAt ?? x.createdAt, retroId: x.id }] : [];
    }),
  ];
  return {
    lines: d.raw.lines.map((l) => ({ ...l, originalQty4: l.qty4, qty4: lineById.get(l.id)!.qty4, originalPrice4: l.price4, price4: lineById.get(l.id)!.price4, valueV4: value4(lineById.get(l.id)!.qty4, lineById.get(l.id)!.price4),
      moves: d.raw.lineMoves.filter((m) => m.lineId === l.id), priceHistory: d.raw.priceRows.filter((p) => p.lineId === l.id).sort((a, b) => a.fromCompetence.localeCompare(b.fromCompetence)), balance: st.bal.find((b) => b.lineId === l.id)!, reservations: reservationsByLine.get(l.id) ?? [], measured: d.raw.mItems.filter((x) => x.lineId === l.id && measurements.some((m) => m.id === x.measurementId && !m.superseded && m.status !== 'cancelada')).map((x) => ({ measurementId: x.measurementId, qty4: x.qty4 })) })),
    commitments, measurements, pendencias, totals: st.totals, alerts: st.alerts, projection: st.projection,
    sources: d.raw.sources.map((x) => ({ id: x.id, name: x.name })),
    shareVersions: d.raw.shareVersions,
    adjustments: d.raw.adjustments.map((a) => ({ ...a, pct: factorToPct(a.factor8), prices: d.raw.priceRows.filter((p) => p.adjustmentId === a.id), retros: d.raw.retros.filter((x) => x.adjustmentId === a.id) })),
  };
}

async function sourceOf(db: DbOrTx, contractId: string, id: string) {
  const [x] = await db.select().from(s.contractRevenueSources).where(and(eq(s.contractRevenueSources.id, id), eq(s.contractRevenueSources.contractId, contractId))).limit(1);
  if (!x) throw unprocessable('Fonte de receita que não é deste contrato.');
  return x;
}

const commitmentBody = z.object({
  number: z.string().trim().min(3).max(40), issuedOn: day, fiscalYear: z.number().int().min(2000).max(2100).optional(),
  source: z.string().trim().max(120).nullable().optional(), sourceId: z.string().uuid().nullable().optional(), replacesId: z.string().uuid().nullable().optional(), notes: z.string().trim().max(500).nullable().optional(), budgetLine: z.string().trim().max(200).nullable().optional(),
  items: z.array(z.object({ lineId: z.string().uuid(), qty: z.number().positive().max(1_000_000_000), code: z.string().trim().max(40).nullable().optional(), itemNumber: z.string().trim().max(20).nullable().optional(),
    /** preço unitário da NE (R$); sem ele, o preço do item do contrato na emissão */ price: z.number().min(0).max(1_000_000_000).optional(),
    expectedPrice4: z.number().int().nonnegative().optional() })).min(1).max(500),
  /** obsoleto (ADR-084): o limite agora é o saldo total do contrato no exercício; aceito e ignorado */
  allowOver: z.boolean().optional(),
});

/**
 * Exclui itens do Controle de Empenhos em poucas consultas (vale para 1 ou para centenas — a função tem 30 s na Vercel):
 * só sem medição; tira junto os itens de NE, aditivos, preços de reajuste e reservas. Tudo ou nada.
 */
async function deleteLines(tx: DbOrTx, auth: AuthContext, c: { id: string }, ids: string[], req: Parameters<typeof audit>[1]) {
  const want = [...new Set(ids)];
  if (!want.length) return [];
  const ls = await tx.select({ id: s.contractLines.id, itemNumber: s.contractLines.itemNumber, description: s.contractLines.description, qty4: s.contractLines.qty4, price4: s.contractLines.price4 }).from(s.contractLines).where(and(inArray(s.contractLines.id, want), eq(s.contractLines.contractId, c.id)));
  if (ls.length !== want.length) throw notFound('Item não encontrado.');
  const used = await tx.selectDistinct({ lineId: s.contractMeasurementItems.lineId }).from(s.contractMeasurementItems).where(inArray(s.contractMeasurementItems.lineId, want));
  if (used.length) {
    const names = ls.filter((l) => used.some((u) => u.lineId === l.id)).map((l) => l.itemNumber);
    throw unprocessable(`${names.length === 1 ? `O item ${names[0]} já tem medição` : `Os itens ${names.join(', ')} já têm medição`} e não pode${names.length === 1 ? '' : 'm'} ser excluído${names.length === 1 ? '' : 's'} (o histórico de consumo depende dele). Use a supressão por aditivo.`);
  }
  const cis = await tx.select({ id: s.contractCommitmentItems.id, commitmentId: s.contractCommitmentItems.commitmentId }).from(s.contractCommitmentItems).where(inArray(s.contractCommitmentItems.lineId, want));
  if (cis.length) {
    await tx.delete(s.contractCommitmentMoves).where(inArray(s.contractCommitmentMoves.commitmentItemId, cis.map((x) => x.id)));
    await tx.delete(s.contractCommitmentItems).where(inArray(s.contractCommitmentItems.id, cis.map((x) => x.id)));
    await recomputeCommitmentAmounts(tx, [...new Set(cis.map((x) => x.commitmentId))]);
  }
  await tx.delete(s.contractOpportunityLines).where(inArray(s.contractOpportunityLines.lineId, want));
  await tx.delete(s.contractLineMoves).where(inArray(s.contractLineMoves.lineId, want));
  await tx.delete(s.contractLinePrices).where(inArray(s.contractLinePrices.lineId, want));
  await tx.delete(s.contractLines).where(inArray(s.contractLines.id, want));
  await tx.update(s.contracts).set({ updatedAt: new Date() }).where(eq(s.contracts.id, c.id));
  const desc = ls.length === 1 ? `Produto ${ls[0]!.itemNumber ? `${ls[0]!.itemNumber} · ` : ''}${ls[0]!.description} excluído do contrato` : `${ls.length} produtos excluídos do contrato (itens ${ls.map((l) => l.itemNumber).join(', ').slice(0, 300)})`;
  await addEvent(tx, auth.tenantId, c.id, auth.userId, 'item', `${desc}${cis.length ? ` (saíram de ${new Set(cis.map((x) => x.commitmentId)).size} NE)` : ''}.`);
  await audit(tx, req, { action: 'contract.line_delete', entityType: 'contract', entityId: c.id, metadata: { lines: ls.map((l) => ({ id: l.id, itemNumber: l.itemNumber, qty4: l.qty4, price4: l.price4 })) } });
  return ls;
}

/** Dados do relatório mensal + o que o e-mail e a planilha precisam (cliente, sigla do órgão, NEs com a nota original). */
async function reportOf(db: DbOrTx, auth: AuthContext, contractId: string, competence: string, all: boolean, withRecurring = false) {
  const c = await loadContract(db, auth, contractId);
  const d = await controlData(db, c.id);
  const [v] = await db.select({ number: s.contractVersions.number, object: s.contractVersions.object, startAt: s.contractVersions.startAt, endAt: s.contractVersions.endAt, termMonths: s.contractVersions.termMonths, items: s.contractVersions.items }).from(s.contractVersions).where(and(eq(s.contractVersions.contractId, c.id), eq(s.contractVersions.version, c.currentVersion))).limit(1);
  // mensalidades: itens recorrentes pela franquia (sem ela, a quantidade do produto recorrente na versão do contrato), se o contrato estava vigente na competência
  // início do contrato = o da primeira versão (renovações mudam o início da versão vigente para o do período novo)
  const [{ first } = { first: null }] = (await db.execute<{ first: string | null }>(sql`select min(start_at)::text first from contract_versions where contract_id = ${c.id}`)).rows;
  const live = (!first || first.slice(0, 7) <= competence) && (!v?.endAt || v.endAt.slice(0, 7) >= competence);
  const fr = recurringFranchises(d.raw.lines, v?.items, v?.termMonths);
  const recurring = withRecurring && live ? [...fr].map(([lineId, m]) => ({ lineId, qty4: m, price4: linePriceAt(d, lineId, competence) })) : [];
  // vendas ganhas na competência com itens ainda reservados (sem medição): entram como consumo do mês
  const pend = await db.execute<{ line_id: string; qty4: string; code: number }>(sql`
    select ol.line_id, ol.qty4, o.code from contract_opportunity_lines ol join opportunities o on o.id = ol.opportunity_id join tenants t on t.id = o.tenant_id
    where ol.contract_id = ${c.id} and ol.status = 'reservada' and ol.measurement_id is null and o.stage = 'ganha' and o.deleted_at is null
      and to_char(o.won_at at time zone t.timezone, 'YYYY-MM') = ${competence}`);
  const unmeasured = pend.rows.map((r) => ({ lineId: r.line_id, qty4: Number(r.qty4), price4: linePriceAt(d, r.line_id, competence), label: `OP-${r.code}` }));
  const report = monthlyCommitmentReport(d, competence, { allItems: all, recurring, unmeasured });
  const [ct] = await db.select({ name: s.contacts.name }).from(s.contacts).where(eq(s.contacts.id, c.contactId)).limit(1);
  const ids = report.groups.map((g) => g.commitmentId).filter((x): x is string => !!x);
  const nes = ids.length ? await db.select({ id: s.contractCommitments.id, number: s.contractCommitments.number, documentId: s.contractCommitments.documentId }).from(s.contractCommitments).where(inArray(s.contractCommitments.id, ids)) : [];
  const client = ct?.name ?? '';
  const agency = agencyShort(client);
  const month = `${monthName(competence)}/${competence.slice(0, 4)}`;
  const number = v?.number ?? `CT-${c.code}`;
  return {
    report,
    meta: {
      client, agency, contract: { number, object: v?.object ?? '' }, nes: nes.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)),
      fileName: `Medicao ${competence} - ${agency} - ${number}.xlsx`.replace(/[\\/:*?"<>|]/g, '-'),
      subject: `Relatório de medição ${month} — ${agency} · Contrato ${number}`,
      message: `Olá,\n\nSegue o relatório de medição de ${month} do contrato ${number} (${client}), com o consumo por nota de empenho e o saldo de cada item ao fim do mês. As notas de empenho originais seguem em anexo.`,
    },
  };
}

/** Linhas de uma importação preparada (nomes em português: é o contrato que a IA lê na documentação). */
const DraftItem = z.object({
  item: z.string().trim().max(20).optional(), arp: z.string().trim().max(20).optional(), especificacao: z.string().trim().min(2).max(1000), unidade: z.string().trim().max(20).optional(),
  quantidade: qty.optional(), quantidade_mensal: franchiseQty.optional(), quantidade_na_vigencia: qty.optional(),
  valor_unitario: z.number().min(0).max(1_000_000_000), tipo: z.enum(['venda', 'consumo', 'recorrente']).optional(),
  pagina: z.number().int().min(1).max(5000).optional(), observacao: z.string().trim().max(500).optional(),
});
const DraftNe = z.object({
  numero_ne: z.string().trim().min(4).max(40), codigo_item: z.string().trim().max(40).optional(), item: z.string().trim().max(20).optional(), arp: z.string().trim().max(20).optional(),
  especificacao: z.string().trim().max(1000).optional(), unidade: z.string().trim().max(20).optional(), valor_unitario: z.number().min(0).max(1_000_000_000).optional(),
  quantidade: z.number().positive().max(1_000_000_000), saldo: z.number().min(0).max(1_000_000_000).optional(), emissao: z.string().date().optional(), fonte: z.string().trim().max(200).optional(), dotacao: z.string().trim().max(200).optional(),
  pagina: z.number().int().min(1).max(5000).optional(),
});

/** Consumo anterior registrado pela importação da relação de itens: sai junto quando a NE é excluída. */
const IMPORT_CONSUMPTION_NOTE = 'Quantidade empenhada menos o saldo informado na relação de itens importada.';

/** Exclui uma NE (ver a rota DELETE): recusa consumo atestado/faturado, menos o "consumo anterior" da importação. */
async function deleteCommitment(tx: DbOrTx, auth: AuthContext, c: { id: string; commitmentAllocation: string }, cid: string, req: Parameters<typeof audit>[1], force = false) {
  const [ne] = await tx.select().from(s.contractCommitments).where(and(eq(s.contractCommitments.id, cid), eq(s.contractCommitments.contractId, c.id))).limit(1);
  if (!ne) throw notFound('Empenho não encontrado.');
  const d = await controlData(tx, c.id);
  const ids = new Set(d.items.filter((i) => i.commitmentId === ne.id).map((i) => i.id));
  const all = d.raw.measurements.filter((m) => d.raw.mItems.some((x) => x.measurementId === m.id && x.allocations.some((a) => ids.has(a.commitmentItemId))));
  // "consumo anterior" criado pela importação da relação de itens sai junto com a NE (desfaz a importação)
  const imported = all.filter((m) => (m.notes ?? '').startsWith(IMPORT_CONSUMPTION_NOTE));
  for (const m of imported) {
    for (const x of d.raw.mItems.filter((y) => y.measurementId === m.id)) {
      const mine = x.allocations.filter((a) => ids.has(a.commitmentItemId)).reduce((t, a) => t + a.qty4, 0);
      if (!mine) continue;
      if (x.qty4 - mine <= 0) await tx.delete(s.contractMeasurementItems).where(eq(s.contractMeasurementItems.id, x.id));
      else await tx.update(s.contractMeasurementItems).set({ qty4: x.qty4 - mine, allocations: x.allocations.filter((a) => !ids.has(a.commitmentItemId)) }).where(eq(s.contractMeasurementItems.id, x.id));
    }
    const [left] = await tx.select({ id: s.contractMeasurementItems.id }).from(s.contractMeasurementItems).where(eq(s.contractMeasurementItems.measurementId, m.id)).limit(1);
    if (!left) await tx.delete(s.contractMeasurements).where(eq(s.contractMeasurements.id, m.id));
  }
  const touched0 = all.filter((m) => !imported.includes(m));
  // consumo já atestado ou faturado pelo órgão não perde a nota; medição em aberto (inclusive de venda ganha) é refeita sem ela
  const closed = touched0.filter((m) => !m.superseded && (m.status === 'atestada' || m.status === 'faturada'));
  const touched = force ? touched0.filter((m) => !closed.includes(m)) : touched0;
  if (closed.length && !force) throw unprocessable(`A NE ${ne.number} tem consumo em medição ${closed[0]!.status === 'faturada' ? 'faturada' : 'atestada'} (${closed.map((m) => m.title || m.competence).join(', ')}) e não pode ser excluída. Use a anulação ou marque "excluir mesmo com consumo".`);
  // exclusão forçada (relançar os empenhos do ano): a medição atestada/faturada continua; o que ela baixava desta NE fica sem empenho
  for (const m of closed) for (const x of d.raw.mItems.filter((y) => y.measurementId === m.id)) {
    const mine = x.allocations.filter((a) => ids.has(a.commitmentItemId)).reduce((t, a) => t + a.qty4, 0);
    if (mine) await tx.update(s.contractMeasurementItems).set({ allocations: x.allocations.filter((a) => !ids.has(a.commitmentItemId)), uncovered4: x.uncovered4 + mine }).where(eq(s.contractMeasurementItems.id, x.id));
  }
  const opps = ids.size ? await tx.select({ code: s.opportunities.code }).from(s.contractOpportunityLines).innerJoin(s.opportunities, eq(s.opportunities.id, s.contractOpportunityLines.opportunityId)).where(inArray(s.contractOpportunityLines.commitmentItemId, [...ids])) : [];
  // oportunidades que escolheram esta NE passam a baixar pela regra do contrato
  if (ids.size) await tx.update(s.contractOpportunityLines).set({ commitmentItemId: null, updatedAt: new Date() }).where(inArray(s.contractOpportunityLines.commitmentItemId, [...ids]));
  await tx.update(s.contractCommitments).set({ replacesId: null }).where(eq(s.contractCommitments.replacesId, ne.id));
  if (ids.size) {
    await tx.delete(s.contractCommitmentMoves).where(inArray(s.contractCommitmentMoves.commitmentItemId, [...ids]));
    await tx.delete(s.contractCommitmentItems).where(inArray(s.contractCommitmentItems.id, [...ids]));
  }
  await tx.delete(s.contractCommitments).where(eq(s.contractCommitments.id, ne.id));
  if (touched.length) {
    const d2 = await controlData(tx, c.id);
    for (const m of touched) {
      const its = d2.raw.mItems.filter((x) => x.measurementId === m.id);
      if (m.superseded || m.status === 'cancelada') {
        for (const x of its) await tx.update(s.contractMeasurementItems).set({ allocations: x.allocations.filter((a) => !ids.has(a.commitmentItemId)) }).where(eq(s.contractMeasurementItems.id, x.id));
      } else await saveMeasurementItems(tx, auth.tenantId, m.id, d2, m.competence, its.map((x) => ({ lineId: x.lineId, qty4: x.qty4 })), { commitmentBlock: false, commitmentAllocation: c.commitmentAllocation }, m.id);
    }
  }
  if (opps.length || touched.length) await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Ao excluir o empenho ${ne.number}: ${[opps.length ? `oportunidade(s) ${[...new Set(opps.map((o) => o.code))].join(', ')} passam a usar a regra do contrato` : '', touched.length ? `${touched.length} medição(ões) em aberto refeitas sem a nota` : ''].filter(Boolean).join('; ')}.`);
  await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Empenho ${ne.number} excluído.`);
  await audit(tx, req, { action: 'contract.commitment_delete', entityType: 'contract', entityId: c.id, metadata: { commitmentId: ne.id, number: ne.number, amountCents: ne.amountCents } });
}

/**
 * Exclui a medição com todas as versões (revisões): itens, retroativos de reajuste e o vínculo das vendas saem; o saldo do
 * item do contrato e do empenho volta sozinho (é recalculado do histórico). Venda ganha que a gerou fica liberada.
 */
/** Corpo padrão do e-mail ao Financeiro: a mensagem e o quadro do relatório (editável na tela antes de enviar). */
function monthlyEmailHtml(msg: string, report: Parameters<typeof reportHtml>[0], agency: string) {
  return `<div style="font:13px Arial,sans-serif;color:#111">${msg.split(/\n/).map((l) => `<p style="margin:0 0 8px">${l.replace(/&/g, '&amp;').replace(/</g, '&lt;') || '&nbsp;'}</p>`).join('')}${reportHtml(report, agency)}</div>`;
}

async function deleteMeasurement(tx: DbOrTx, auth: AuthContext, c: { id: string }, mid: string, req: Parameters<typeof audit>[1]) {
  const [m] = await tx.select().from(s.contractMeasurements).where(and(eq(s.contractMeasurements.id, mid), eq(s.contractMeasurements.contractId, c.id))).limit(1);
  if (!m) throw notFound('Medição não encontrada.');
  const group = await tx.select({ id: s.contractMeasurements.id }).from(s.contractMeasurements).where(and(eq(s.contractMeasurements.groupId, m.groupId), eq(s.contractMeasurements.contractId, c.id)));
  const ids = group.map((g) => g.id);
  await tx.update(s.contractOpportunityLines).set({ status: 'liberada', measurementId: null, updatedAt: new Date() }).where(inArray(s.contractOpportunityLines.measurementId, ids));
  await tx.delete(s.contractAdjustmentRetros).where(inArray(s.contractAdjustmentRetros.measurementId, ids));
  await tx.delete(s.contractMeasurementItems).where(inArray(s.contractMeasurementItems.measurementId, ids));
  await tx.delete(s.contractMeasurements).where(inArray(s.contractMeasurements.id, ids));
  await addEvent(tx, auth.tenantId, c.id, auth.userId, 'medicao', `Medição "${m.title}" (${m.competence}) excluída${ids.length > 1 ? ` com ${ids.length} versões` : ''}: o saldo voltou aos itens e empenhos.`);
  await audit(tx, req, { action: 'contract.measurement_delete', entityType: 'contract', entityId: c.id, metadata: { measurementId: m.id, groupId: m.groupId, title: m.title, competence: m.competence, status: m.status, versions: ids.length } });
}

function checkReviewedCommitmentPrice(item: { lineId: string; expectedPrice4?: number }, price4: number, d: ControlData) {
  if (item.expectedPrice4 === undefined || item.expectedPrice4 === price4) return;
  const number = d.lines.find((line) => line.id === item.lineId)?.itemNumber ?? '';
  throw unprocessable(`O preço do item ${number} mudou desde a conferência. Confira a nota novamente antes de registrar.`);
}

/**
 * NE de item recorrente com o valor unitário ANUAL (a planilha do órgão: "Valor Unit. Anual" = mensal × 12): o item do
 * contrato é contado em unidade × mês, pelo preço mensal. Converte para o mesmo padrão: quantidade × 12 e preço ÷ 12
 * (o valor da NE não muda). Devolve 12 quando o preço informado é 12 vezes o mensal do item (com folga de arredondamento).
 */
function annualFactor(d: ControlData, lineId: string, price: number | null | undefined, month: string) {
  const l = d.lines.find((x) => x.id === lineId);
  if (!l || l.classification !== 'recorrente' || price == null) return 1;
  const monthly4 = linePriceAt(d, lineId, month);
  if (!monthly4) return 1;
  const p4 = q4(price);
  return Math.abs(p4 - monthly4 * 12) <= Math.max(12 * 100, monthly4 * 12 * 0.005) ? 12 : 1;
}

/** Nova NE com itens. RN10: o que não pode passar do contrato é a soma dos empenhos válidos (sem os suprimidos). */
async function createCommitment(tx: DbOrTx, auth: AuthContext, c: { id: string; commitmentAllocation: string }, body: z.infer<typeof commitmentBody>) {
  const [dup] = await tx.select({ id: s.contractCommitments.id }).from(s.contractCommitments).where(and(eq(s.contractCommitments.contractId, c.id), eq(s.contractCommitments.number, body.number))).limit(1);
  if (dup) throw unprocessable('Este empenho já está registrado no contrato.', [{ path: 'number', message: 'Duplicado' }]);
  const d = await controlData(tx, c.id);
  if (new Set(body.items.map((i) => i.lineId)).size !== body.items.length) throw unprocessable('O mesmo item aparece duas vezes na nota.');
  if (c.commitmentAllocation === 'rateio' && !body.sourceId) throw unprocessable('Este contrato faz rateio entre fontes: informe a fonte de receita da NE.', [{ path: 'sourceId', message: 'Obrigatório' }]);
  const src = body.sourceId ? await sourceOf(tx, c.id, body.sourceId) : null;
  const fy = body.fiscalYear ?? (Number(/^(\d{4})NE/i.exec(body.number)?.[1]) || Number(body.issuedOn.slice(0, 4)));
  // recorrente com valor unitário anual: vira unidade × mês pelo preço mensal (o valor da NE é o mesmo)
  body = { ...body, items: body.items.map((it) => { const f = annualFactor(d, it.lineId, it.price, body.issuedOn.slice(0, 7)); return f === 1 ? it : { ...it, qty: it.qty * f, price: undefined, expectedPrice4: undefined }; }) };
  // várias NEs no ano (e no mesmo mês) valem, desde que a soma não passe do saldo total do contrato no exercício
  for (const it of body.items) {
    const l = d.lines.find((x) => x.id === it.lineId);
    if (!l) throw unprocessable('Item que não é deste contrato.');
    const left = toCommitIn(d, it.lineId, fy);
    if (q4(it.qty) > left) throw unprocessable(`Item ${l.itemNumber}: empenhar ${nQty(q4(it.qty))} passa do saldo do contrato para ${fy} (${nQty(Math.max(0, left))} ainda sem empenho). Anule o saldo de uma NE antiga ou registre um aditivo.`, [{ path: `items.${it.lineId}`, message: 'Saldo do contrato' }]);
  }
  const pricedItems = body.items.map((it) => {
    const price4 = it.price != null ? q4(it.price) : linePriceAt(d, it.lineId, body.issuedOn.slice(0, 7));
    checkReviewedCommitmentPrice(it, price4, d);
    return { ...it, qty4: q4(it.qty), price4 };
  });
  const amount = pricedItems.reduce((a, it) => a + value4(it.qty4, it.price4), 0);
  const [e] = await tx.insert(s.contractCommitments).values({ tenantId: auth.tenantId, contractId: c.id, number: body.number, issuedOn: body.issuedOn, fiscalYear: fy, amountCents: commitmentAmountCents(amount), source: src?.name ?? body.source ?? null, sourceId: src?.id ?? null, replacesId: body.replacesId ?? null, notes: body.notes ?? null, budgetLine: body.budgetLine || null, createdBy: auth.userId }).returning({ id: s.contractCommitments.id });
  await tx.insert(s.contractCommitmentItems).values(pricedItems.map((it) => ({ tenantId: auth.tenantId, commitmentId: e!.id, lineId: it.lineId, qty4: it.qty4, price4: it.price4, code: it.code ?? null, itemNumber: it.itemNumber ?? null })));
  await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Empenho ${body.number} (${fy}) de ${brl4(amount)} cobrindo ${body.items.length} item(ns)${src ? ` · fonte ${src.name}` : ''}.`, { commitmentId: e!.id });
  return e!.id;
}

const adjustmentBody = z.object({ indexName: z.string().trim().min(2).max(60), mode: z.enum(['fator', 'percentual']), index: z.string().trim().min(1).max(20), baseDate: day, startCompetence: month, repriceOpen: z.boolean().default(true) });

/** Reajuste sobre a tabela vigente na competência de início; só depois do último reajuste (a ordem importa). */
async function planAdjustment(db: DbOrTx, contractId: string, body: z.infer<typeof adjustmentBody>) {
  const d = await controlData(db, contractId);
  if (!d.raw.lines.length) throw unprocessable('Cadastre os itens do contrato antes do reajuste.');
  const factor8 = parseAdjustmentIndex(body.index, body.mode);
  if (!factor8) throw unprocessable('Índice inválido: use até 4 casas decimais (ex.: fator 1,0432 ou 4,3215%).', [{ path: 'index', message: 'Índice' }]);
  const last = d.raw.adjustments.at(-1);
  if (last && body.startCompetence <= last.startCompetence) throw unprocessable(`Já existe reajuste a partir de ${last.startCompetence.slice(5)}/${last.startCompetence.slice(0, 4)}: o novo começa depois dele.`);
  const table = adjustmentTable(d.raw.lines, d.prices, factor8, body.startCompetence);
  const retro = retroactiveFor(d.measurements, d.mItems, table, body.startCompetence, { repriceOpen: body.repriceOpen });
  return { d, factor8, table, retro };
}

/** Valor da NE = soma dos itens (qtd × preço da emissão); refeito quando um item sai. */
async function recomputeCommitmentAmounts(tx: DbOrTx, ids: string[]) {
  if (!ids.length) return;
  // uma consulta só, para qualquer quantidade de NEs (mesma conta de value4 → centavos)
  await tx.execute(sql`
    update contract_commitments n
       set amount_cents = greatest(1, round(coalesce((select sum(round(ci.qty4::numeric * coalesce(ci.price4, 0) / 10000)) from contract_commitment_items ci where ci.commitment_id = n.id), 0) / 100))
     where n.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`);
}

const CLASS_BUCKET: Record<string, 'recorrente' | 'venda' | 'consumo'> = { recorrente: 'recorrente', fornecimento: 'venda', demanda: 'consumo' };

export const commitmentControlRoutes = [
  defineRoute({
    method: 'GET', url: '/contacts/:id/contract-values', summary: 'Aba Contratos da conta: por contrato, valor global, recorrente, venda, consumo, empenhado e consumido, com o detalhe por item empenhado', tag: 'Contratos', module: 'contratos', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const rows = await app.db.select({ id: s.contracts.id, code: s.contracts.code, stage: s.contracts.stage, billingType: s.contracts.billingType, number: s.contractVersions.number, object: s.contractVersions.object, startAt: s.contractVersions.startAt, endAt: s.contractVersions.endAt, totalCents: s.contractVersions.totalCents, monthlyCents: s.contractVersions.monthlyCents })
        .from(s.contracts).innerJoin(s.contractVersions, and(eq(s.contractVersions.contractId, s.contracts.id), eq(s.contractVersions.version, s.contracts.currentVersion)))
        .where(and(contractScope(auth), eq(s.contracts.contactId, params.id))).orderBy(desc(s.contractVersions.startAt));
      const many = await controlDataMany(app.db, rows.map((r) => r.id));
      const today = todayIso();
      const items = rows.map((r) => {
        const d = many.get(r.id);
        const lines = d?.raw.lines ?? [];
        const st = d && lines.length ? controlState(d, { startAt: r.startAt, endAt: r.endAt }) : null;
        const ci = d ? commitmentItemBalances(d.items, d.measurements, d.mItems) : new Map<string, number>();
        const perLine = lines.map((l) => {
          const b = st?.bal.find((x) => x.lineId === l.id);
          const price4 = linePriceAt(d!, l.id, today.slice(0, 7));
          const nes = d!.items.filter((i) => i.lineId === l.id).flatMap((i) => {
            const ne = d!.commitments.find((c) => c.id === i.commitmentId);
            return ne && !ne.cancelled ? [{ number: ne.number, qty4: i.qty4 + i.adjust4, balance4: Math.max(0, ci.get(i.id) ?? 0) }] : [];
          });
          return {
            lineId: l.id, itemNumber: l.itemNumber, description: l.description, unit: l.unit, bucket: CLASS_BUCKET[l.classification] ?? 'consumo',
            contracted4: l.qty4, contractedCents: lineContractedCents(l, price4),
            committed4: b?.committed4 ?? 0, committedCents: cents(value4(b?.committed4 ?? 0, price4)),
            // consumido = medido (atestado) + em medição aberta (inclui a venda ganha que ainda não foi atestada)
            consumed4: (b?.executed4 ?? 0) + (b?.pending4 ?? 0), consumedCents: cents(value4((b?.executed4 ?? 0) + (b?.pending4 ?? 0), price4)),
            commitments: nes,
          };
        });
        const sum = (f: (x: (typeof perLine)[number]) => number, bucket?: string) => perLine.filter((x) => !bucket || x.bucket === bucket).reduce((a, x) => a + f(x), 0);
        const noLines = !perLine.length;
        return {
          id: r.id, code: r.code, number: r.number, object: r.object, stage: r.stage, startAt: r.startAt, endAt: r.endAt,
          globalCents: noLines ? r.totalCents ?? 0 : sum((x) => x.contractedCents),
          recorrenteCents: noLines ? (r.monthlyCents > 0 ? r.totalCents ?? 0 : 0) : sum((x) => x.contractedCents, 'recorrente'),
          vendaCents: noLines ? (r.monthlyCents > 0 ? 0 : r.totalCents ?? 0) : sum((x) => x.contractedCents, 'venda'),
          consumoCents: noLines ? 0 : sum((x) => x.contractedCents, 'consumo'),
          committedCents: sum((x) => x.committedCents), consumedCents: sum((x) => x.consumedCents),
          lines: perLine,
        };
      });
      return { items };
    },
  }),
  defineRoute({
    method: 'GET', url: '/contracts/commitment-portfolio', summary: 'Carteira do Controle de Empenhos (PF09.5): contratos públicos ou por medição com os quatro saldos, pendências, alertas e projeção', tag: 'Contratos', module: 'contratos',
    handler: async ({ app, auth }) => {
      const rows = await app.db.select({ c: s.contracts, number: s.contractVersions.number, object: s.contractVersions.object, startAt: s.contractVersions.startAt, endAt: s.contractVersions.endAt, publicTerms: s.contractVersions.publicTerms, contact: s.contacts.name })
        .from(s.contracts)
        .innerJoin(s.contractVersions, and(eq(s.contractVersions.contractId, s.contracts.id), eq(s.contractVersions.version, s.contracts.currentVersion)))
        .innerJoin(s.contacts, eq(s.contacts.id, s.contracts.contactId))
        .where(and(contractScope(auth), sql`(${s.contracts.kind} = 'publico' or ${s.contracts.billingType} = 'medicao')`, sql`${s.contracts.stage} <> 'arquivado'`));
      // tudo em poucas consultas (uma por tabela) e o cálculo em memória
      const all = await controlDataMany(app.db, rows.map((r) => r.c.id));
      const out = [];
      for (const r of rows) {
        const d = all.get(r.c.id)!;
        const base = { id: r.c.id, code: r.c.code, number: r.number, object: r.object, contact: r.contact, agency: (r.publicTerms as { agency?: string | null } | null)?.agency ?? null, stage: r.c.stage, startAt: r.startAt, endAt: r.endAt, lines: d.raw.lines.length };
        if (!d.raw.lines.length) { out.push({ ...base, totals: null, alerts: [], pendingV4: 0, exhaustBefore: 0, toInvoiceV4: 0, nextYearNeedV4: 0, commitments: 0 }); continue; }
        const st = controlState(d, { startAt: r.startAt, endAt: r.endAt }, settingsOf(r.c));
        const live = new Set(d.raw.measurements.filter((m) => !m.superseded && m.status !== 'cancelada').map((m) => m.id));
        const attested = new Set(d.raw.measurements.filter((m) => m.status === 'atestada').map((m) => m.id));
        const semNf = d.raw.mItems.filter((x) => live.has(x.measurementId) && attested.has(x.measurementId)).reduce((a, x) => a + value4(x.qty4, x.price4), 0);
        const year = Number(todayIso().slice(0, 4));
        out.push({
          ...base, totals: st.totals, alerts: st.alerts, commitments: d.raw.commitments.length,
          pendingV4: st.totals.uncovered + semNf + st.retroPendingV4,
          exhaustBefore: st.projection.exhaustBefore.length, toInvoiceV4: st.projection.toInvoiceV4,
          nextYearNeedV4: st.projection.years.find((y) => y.year === year + 1)?.needV4 ?? 0,
        });
      }
      return { items: out, today: todayIso() };
    },
  }),
  defineRoute({
    method: 'GET', url: '/contracts/:id/commitment-control', summary: 'Controle de Empenhos do contrato: itens com os saldos (contratado, empenhado, executado, faturado, a empenhar), NEs, medições, pendências e alertas', tag: 'Contratos', module: 'contratos', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const c = await loadContract(app.db, auth, params.id);
      const v = await versionOf(app.db, c);
      const d = await controlData(app.db, c.id);
      const settings = settingsOf(c);
      const st = controlState(d, { startAt: v?.startAt ?? null, endAt: v?.endAt ?? null }, settings);
      const sum = d.lines.reduce((a, l) => a + value4(l.qty4, l.price4), 0);
      const [confirmer] = c.commitmentAllocationBy ? await app.db.select({ name: s.users.name }).from(s.users).where(eq(s.users.id, c.commitmentAllocationBy)).limit(1) : [];
      const global = v?.totalCents ?? null;
      const unsyncedProducts = await productsToLines(app.db, auth.tenantId, auth.userId, c.id, true);
      return {
        unsyncedProducts,
        contract: { id: c.id, code: c.code, kind: c.kind, number: v?.number ?? null, object: v?.object ?? null, startAt: v?.startAt ?? null, endAt: v?.endAt ?? null, termMonths: v?.termMonths ?? null, validated: !!c.validatedAt, totalCents: global, commitmentBlock: c.commitmentBlock },
        settings: { ...settings, commitmentBlock: c.commitmentBlock, allocationConfirmedAt: c.commitmentAllocationAt, allocationConfirmedBy: confirmer?.name ?? null },
        ...serialize(d, st), curve: controlCurve(d, v?.startAt ?? null), canManage: canManageCommitments(auth, c), today: todayIso(),
        // RN02: soma dos itens × valor global (alerta, não bloqueio)
        globalCheck: global != null && d.lines.length ? { itemsCents: cents(sum), globalCents: global, diffCents: cents(sum) - global } : null,
      };
    },
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/settings', summary: 'Regras do contrato: medição sem empenho (padrão: pendência), ordem de baixa (FIFO ou rateio pelas fontes, com confirmação) e parâmetros dos alertas', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({
      commitmentBlock: z.boolean().optional(),
      allocation: z.object({ mode: z.enum(['fifo', 'rateio']), confirm: z.literal(true) }).optional(),
      agingDays: z.number().int().min(1).max(365).optional(),
      toCommitPct: z.number().int().min(0).max(100).nullable().optional(),
      windowMonths: z.number().int().min(1).max(24).optional(),
    }),
    handler: async ({ app, auth, params, body, req }) => {
      const c = await manageable(app.db, auth, params.id);
      const set: Partial<typeof s.contracts.$inferInsert> = {};
      const notes: string[] = [];
      if (body.commitmentBlock !== undefined) { set.commitmentBlock = body.commitmentBlock; notes.push(body.commitmentBlock ? 'medição sem empenho bloqueada' : 'medição sem empenho permitida com pendência'); }
      if (body.allocation) {
        if (body.allocation.mode === 'rateio') {
          const d = await controlData(app.db, c.id);
          if (d.raw.sources.length < 2) throw unprocessable('O rateio proporcional precisa de pelo menos duas fontes de receita cadastradas.');
          if (!sharesAt(d, todayIso().slice(0, 7)).length) throw unprocessable('Registre a proporção entre as fontes antes de ativar o rateio.');
        }
        Object.assign(set, { commitmentAllocation: body.allocation.mode, commitmentAllocationBy: auth.userId, commitmentAllocationAt: new Date() });
        notes.push(body.allocation.mode === 'rateio' ? 'baixa por rateio proporcional entre as fontes (confirmado)' : 'baixa FIFO (empenho mais antigo primeiro)');
      }
      if (body.agingDays !== undefined) { set.commitmentAgingDays = body.agingDays; notes.push(`alerta de faturamento após ${body.agingDays} dias`); }
      if (body.toCommitPct !== undefined) { set.commitmentToCommitPct = body.toCommitPct; notes.push(body.toCommitPct == null ? 'sem limite de % a empenhar' : `alerta acima de ${body.toCommitPct}% a empenhar`); }
      if (body.windowMonths !== undefined) { set.commitmentWindowMonths = body.windowMonths; notes.push(`média de consumo dos últimos ${body.windowMonths} meses`); }
      if (!notes.length) return { ok: true };
      await app.db.update(s.contracts).set({ ...set, updatedAt: new Date() }).where(eq(s.contracts.id, c.id));
      await addEvent(app.db, auth.tenantId, c.id, auth.userId, 'empenho', `Controle de empenhos: ${notes.join('; ')}.`);
      await audit(app.db, req, { action: 'contract.commitment_settings', entityType: 'contract', entityId: c.id, metadata: { before: settingsOf(c), after: body } });
      return { ok: true };
    },
  }),

  // ------------------------------------------------------------------ itens do contrato
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/lines/from-products', summary: 'Traz para o Controle de Empenhos os produtos e serviços do contrato que ainda não estão nele (pela especificação)', tag: 'Contratos', module: 'contratos', params: IdParams,
    handler: async ({ app, auth, params, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const created = await productsToLines(tx, auth.tenantId, auth.userId, c.id);
      await audit(tx, req, { action: 'contract.lines_from_products', entityType: 'contract', entityId: c.id, metadata: { created } });
      return { created };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/lines', bodyLimit: 3_000_000, summary: 'Inclui itens do contrato (item do órgão, item da ARP, especificação, unidade, quantidade, valor unitário, classificação)', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({ items: z.array(z.object({ itemNumber: z.string().trim().min(1).max(20), arpItemNumber: z.string().trim().max(20).nullable().optional(), description: z.string().trim().min(2).max(500), unit: z.string().trim().min(1).max(20), classification: z.enum(LINE_CLASSES).default('demanda'), qty, price: z.number().min(0).max(1_000_000_000), monthlyQty: franchiseQty.nullable().optional() })).min(1).max(500) }),
    handler: async ({ app, auth, params, body, req, reply }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      if (body.items.some((it) => it.monthlyQty != null && it.classification !== 'recorrente')) throw unprocessable('A franquia mensal é exclusiva de itens recorrentes.');
      const existing = await tx.select({ itemNumber: s.contractLines.itemNumber, arp: s.contractLines.arpItemNumber, position: s.contractLines.position }).from(s.contractLines).where(eq(s.contractLines.contractId, c.id));
      const key = (i: string, a: string | null | undefined) => `${i.toLowerCase()}|${(a ?? '').toLowerCase()}`;
      const seen = new Set(existing.map((e) => key(e.itemNumber, e.arp)));
      for (const it of body.items) { const k = key(it.itemNumber, it.arpItemNumber); if (seen.has(k)) throw unprocessable(`O item ${it.itemNumber} já existe neste contrato (RN01).`); seen.add(k); }
      let pos = Math.max(0, ...existing.map((e) => e.position));
      const rows = await tx.insert(s.contractLines).values(body.items.map((it) => ({ tenantId: auth.tenantId, contractId: c.id, position: ++pos, itemNumber: it.itemNumber, arpItemNumber: it.arpItemNumber ?? null, description: it.description, unit: it.unit, classification: it.classification, qty4: q4(it.qty), price4: q4(it.price), monthlyQty4: it.monthlyQty != null ? q4(it.monthlyQty) : null, createdBy: auth.userId }))).returning({ id: s.contractLines.id });
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `${rows.length} item(ns) incluído(s) no controle de empenhos.`);
      await syncBillingType(tx, c.id);
      await audit(tx, req, { action: 'contract.lines', entityType: 'contract', entityId: c.id, metadata: { count: rows.length } });
      reply.code(201);
      return { ids: rows.map((r) => r.id) };
    }),
  }),
  defineRoute({
    method: 'PATCH', url: '/contracts/:id/lines/:lineId', summary: 'Corrige um item ainda sem medição; com medição, mudanças de quantidade/valor só por aditivo', tag: 'Contratos', module: 'contratos',
    params: z.object({ id: z.string().uuid(), lineId: z.string().uuid() }),
    body: z.object({ description: z.string().trim().min(2).max(500).optional(), unit: z.string().trim().min(1).max(20).optional(), classification: z.enum(LINE_CLASSES).optional(), qty: qty.optional(), price: z.number().min(0).max(1_000_000_000).optional(), monthlyQty: franchiseQty.nullable().optional(), arpItemNumber: z.string().trim().max(20).nullable().optional(), reason: z.string().trim().min(5).max(300).optional() }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      if (c.stage === 'arquivado') throw unprocessable('Contrato arquivado.');
      const [l] = await tx.select().from(s.contractLines).where(and(eq(s.contractLines.id, params.lineId), eq(s.contractLines.contractId, c.id))).limit(1).for('update');
      if (!l) throw notFound('Item não encontrado.');
      const classification = body.classification ?? l.classification;
      if (body.monthlyQty != null && classification !== 'recorrente') throw unprocessable('A franquia mensal é exclusiva de itens recorrentes.');
      const monthlyQty4 = classification !== 'recorrente' ? null
        : body.monthlyQty === undefined ? l.monthlyQty4
          : body.monthlyQty === null ? null : q4(body.monthlyQty);
      const franchiseChanged = monthlyQty4 !== l.monthlyQty4;
      if (franchiseChanged) {
        if (c.validatedAt && !body.reason) throw unprocessable('Informe o motivo e a referência do contrato ou aditivo.');
        const current = await currentVersion(tx, c);
        const product = current.items.find((i) => normDesc(i.description) === normDesc(l.description) && itemKindOf(i) === 'recorrente');
        if (product && monthlyQty4 !== q4(product.qty)) throw unprocessable(c.validatedAt
          ? 'A franquia diverge do produto do contrato validado. Registre a correção do produto por aditivo.'
          : 'A franquia diverge do produto do contrato. Corrija a quantidade mensal em Produtos e serviços.');
      }
      if (body.qty !== undefined || body.price !== undefined) {
        const [used] = await tx.select({ n: sql<number>`count(*)::int` }).from(s.contractMeasurementItems).where(eq(s.contractMeasurementItems.lineId, l.id));
        if ((used?.n ?? 0) > 0) throw unprocessable('Item com medição: quantidade e valor mudam só por aditivo, apostilamento ou reajuste (o histórico é preservado).');
      }
      await tx.update(s.contractLines).set({
        ...(body.description ? { description: body.description } : {}), ...(body.unit ? { unit: body.unit } : {}), classification,
        ...(body.qty !== undefined ? { qty4: q4(body.qty) } : {}), ...(body.price !== undefined ? { price4: q4(body.price) } : {}),
        monthlyQty4, ...(body.arpItemNumber !== undefined ? { arpItemNumber: body.arpItemNumber } : {}), updatedAt: new Date(),
      }).where(eq(s.contractLines.id, l.id));
      const franchise = { lineId: l.id, from: l.monthlyQty4, to: monthlyQty4, reason: body.reason };
      if (franchiseChanged) await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho',
        `Franquia mensal do item ${l.itemNumber}: ${l.monthlyQty4 == null ? 'não informada' : nQty(l.monthlyQty4)} → ${monthlyQty4 == null ? 'não informada' : nQty(monthlyQty4)}`, franchise);
      await audit(tx, req, { action: 'contract.line_update', entityType: 'contract', entityId: c.id, metadata: { lineId: l.id, before: { qty4: l.qty4, price4: l.price4, monthlyQty4: l.monthlyQty4 }, after: body, ...(franchiseChanged ? { franchise } : {}) } });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'DELETE', url: '/contracts/:id/lines/:lineId', summary: 'Exclui um produto do contrato: só sem medição; tira junto dele os itens de NE, aditivos e preços de reajuste e libera as reservas', tag: 'Contratos', module: 'contratos',
    params: z.object({ id: z.string().uuid(), lineId: z.string().uuid() }),
    handler: async ({ app, auth, params, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      await deleteLines(tx, auth, c, [params.lineId], req);
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/lines/bulk-delete', summary: 'Exclui vários itens do Controle de Empenhos de uma vez (tudo ou nada; item com medição recusa)', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const out = await deleteLines(tx, auth, c, body.ids, req);
      return { deleted: out.length };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/import-drafts', bodyLimit: 3_000_000, mcpProposal: true, summary: 'Prepara uma importação para conferência (ex.: a IA leu um edital, ARP ou NE e mandou os itens). Nada entra no contrato até a pessoa conferir e confirmar na tela', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.discriminatedUnion('alvo', [
      z.object({ alvo: z.literal('itens_contrato'), documento: z.string().trim().max(200).optional(), observacao: z.string().trim().max(1000).optional(), itens: z.array(DraftItem).min(1).max(2000) }),
      z.object({ alvo: z.literal('notas_empenho'), documento: z.string().trim().max(200).optional(), observacao: z.string().trim().max(1000).optional(), itens: z.array(DraftNe).min(1).max(2000) }),
    ]),
    handler: async ({ app, auth, params, body, req, reply }) => {
      const c = await manageable(app.db, auth, params.id);
      const [d] = await app.db.insert(s.importDrafts).values({ tenantId: auth.tenantId, contractId: c.id, target: body.alvo, documentName: body.documento || null, source: req.headers['x-mcp-internal'] ? 'ia_mcp' : 'api', rows: body.itens as Record<string, unknown>[], notes: body.observacao || null, createdBy: auth.userId }).returning({ id: s.importDrafts.id });
      await addEvent(app.db, auth.tenantId, c.id, auth.userId, 'item', `Importação preparada${req.headers['x-mcp-internal'] ? ' pela IA' : ''}: ${body.itens.length} ${body.alvo === 'itens_contrato' ? 'produto(s)' : 'linha(s) de NE'}${body.documento ? ` de “${body.documento}”` : ''}, aguardando conferência.`, { draftId: d!.id, ...(req.headers['x-mcp-internal'] ? { via: 'ia' } : {}) });
      await audit(app.db, req, { action: 'contract.import_draft', entityType: 'contract', entityId: c.id, metadata: { draftId: d!.id, target: body.alvo, rows: body.itens.length } });
      reply.code(201);
      return { id: d!.id, linhas: body.itens.length, conferir: `/contracts/${c.id}?aba=${body.alvo === 'itens_contrato' ? 'resumo' : 'empenhos'}&importacao=${d!.id}` };
    },
  }),
  defineRoute({
    method: 'GET', url: '/contracts/:id/import-drafts', summary: 'Importações preparadas aguardando conferência no contrato', tag: 'Contratos', module: 'contratos', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const c = await loadContract(app.db, auth, params.id);
      const rows = await app.db.select({ id: s.importDrafts.id, target: s.importDrafts.target, documentName: s.importDrafts.documentName, source: s.importDrafts.source, rows: s.importDrafts.rows, notes: s.importDrafts.notes, createdAt: s.importDrafts.createdAt, createdBy: s.users.name })
        .from(s.importDrafts).leftJoin(s.users, eq(s.users.id, s.importDrafts.createdBy)).where(and(eq(s.importDrafts.contractId, c.id), eq(s.importDrafts.status, 'pendente'))).orderBy(desc(s.importDrafts.createdAt)).limit(20);
      return { drafts: rows };
    },
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/import-drafts/:draftId/resolve', summary: 'Fecha a importação preparada: confirmada (depois de gravada pela tela de conferência) ou descartada', tag: 'Contratos', module: 'contratos',
    params: z.object({ id: z.string().uuid(), draftId: z.string().uuid() }),
    body: z.object({ status: z.enum(['confirmado', 'descartado']), result: z.record(z.unknown()).optional() }),
    handler: async ({ app, auth, params, body, req }) => {
      const c = await manageable(app.db, auth, params.id);
      const [d] = await app.db.update(s.importDrafts).set({ status: body.status, resolvedAt: new Date(), resolvedBy: auth.userId, result: body.result ?? null }).where(and(eq(s.importDrafts.id, params.draftId), eq(s.importDrafts.contractId, c.id), eq(s.importDrafts.status, 'pendente'))).returning({ id: s.importDrafts.id, rows: s.importDrafts.rows });
      if (!d) throw notFound('Importação não encontrada ou já resolvida.');
      await addEvent(app.db, auth.tenantId, c.id, auth.userId, 'item', body.status === 'confirmado' ? `Importação preparada conferida e confirmada (${d.rows.length} linha(s)).` : 'Importação preparada descartada.', { draftId: d.id });
      await audit(app.db, req, { action: `contract.import_draft_${body.status}`, entityType: 'contract', entityId: c.id, metadata: { draftId: d.id, ...(body.result ?? {}) } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/products/add', bodyLimit: 3_000_000, summary: 'Inclui produtos e serviços no contrato (nova versão do cadastro); nos contratos com Controle de Empenhos, viram itens do controle (os que ainda não existem)', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({ items: z.array(z.object({ description: z.string().trim().min(2).max(1000), kind: z.enum(CONTRACT_ITEM_KINDS), qty: franchiseQty, unitCents: productUnitCents, sourceLineId: z.string().uuid().optional(), itemNumber: z.string().trim().max(20).nullable().optional(), arpItemNumber: z.string().trim().max(20).nullable().optional(), unit: z.string().trim().max(20).nullable().optional() })).min(1).max(2000), reason: z.string().trim().max(300).optional() }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const cur = await currentVersion(tx, c);
      if (c.stage === 'arquivado') throw unprocessable('Contrato arquivado.');
      const sourceIds = body.items.flatMap((it) => it.sourceLineId ? [it.sourceLineId] : []);
      if (new Set(sourceIds).size !== sourceIds.length) throw unprocessable('Selecione cada item do Controle de Empenhos uma única vez.');
      const sourceRows = sourceIds.length ? await tx.select().from(s.contractLines)
        .where(and(eq(s.contractLines.contractId, c.id), inArray(s.contractLines.id, sourceIds)))
        .orderBy(asc(s.contractLines.id)).for('update') : [];
      const sources = new Map(sourceRows.map((l) => [l.id, l]));
      const existingProducts = new Set(cur.items.map((item) => normDesc(item.description)));
      const franchises: { lineId: string; monthlyQty4: number }[] = [];
      const added = body.items.map((x) => {
        const line = x.sourceLineId ? sources.get(x.sourceLineId) : undefined;
        if (x.sourceLineId && !line) throw unprocessable('Item de origem não encontrado neste contrato.');
        if (line && existingProducts.has(normDesc(line.description))) throw unprocessable(`O item ${line.itemNumber} do Controle de Empenhos já está em Produtos e serviços.`);
        if (line && (normDesc(line.description) !== normDesc(x.description) || line.unit !== x.unit
          || x.kind !== ({ recorrente: 'recorrente', fornecimento: 'venda', demanda: 'consumo' } as const)[line.classification as 'recorrente' | 'fornecimento' | 'demanda'])) {
          throw unprocessable(`O item ${line.itemNumber} precisa manter a descrição, a unidade e o tipo da origem.`);
        }
        if (line && x.kind === 'recorrente') {
          if (line.monthlyQty4 && line.monthlyQty4 !== q4(x.qty)) throw unprocessable(`A franquia do item ${line.itemNumber} mudou ou foi editada. Confira a quantidade mensal no Controle de Empenhos.`);
          if (!line.monthlyQty4) franchises.push({ lineId: line.id, monthlyQty4: q4(x.qty) });
        }
        return { planId: null, description: x.description, qty: x.qty, unitCents: x.unitCents, kind: x.kind, itemNumber: x.itemNumber || null, arpItemNumber: x.arpItemNumber || null, unit: x.unit || null };
      });
      if (c.validatedAt && franchises.length && (body.reason?.length ?? 0) < 5) throw unprocessable('Informe o motivo e a referência que confirma a franquia mensal do contrato validado.');
      const items = [...(cur.items ?? []), ...added];
      for (const f of franchises) {
        await tx.update(s.contractLines).set({ monthlyQty4: f.monthlyQty4, updatedAt: new Date() }).where(eq(s.contractLines.id, f.lineId));
        await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Franquia de ${nQty(f.monthlyQty4)} confirmada na inclusão do produto`, { ...f, previousMonthlyQty4: sources.get(f.lineId)?.monthlyQty4 ?? null, reason: body.reason });
      }
      await newVersion(tx, c, auth.userId, { items, ...productAmountsPatch(cur, items) }, 'edicao', body.reason || `Inclusão de ${body.items.length} produto(s): ${body.items.map((x) => x.description).join('; ').slice(0, 250)}`);
      await audit(tx, req, { action: 'contract.products_add', entityType: 'contract', entityId: c.id, metadata: { added: body.items.length, franchises, reason: body.reason } });
      return { added: body.items.length };
    }),
  }),
  defineRoute({
    method: 'PATCH', url: '/contracts/:id/products/:index', summary: 'Edita um produto ou serviço do contrato (nova versão do cadastro) e leva a mudança ao item do Controle de Empenhos; quantidade e valor de item com medição só mudam por aditivo', tag: 'Contratos', module: 'contratos',
    params: z.object({ id: z.string().uuid(), index: z.coerce.number().int().min(0).max(100_000) }),
    body: z.object({
      /** especificação que a tela mostrava: se o produto mudou nesse meio tempo, recusa (evita editar o item errado) */
      expected: z.string().max(1000),
      description: z.string().trim().min(2).max(1000).optional(), kind: z.enum(CONTRACT_ITEM_KINDS).optional(),
      qty: franchiseQty.optional(), unitCents: productUnitCents.optional(),
      itemNumber: z.string().trim().max(20).nullable().optional(), arpItemNumber: z.string().trim().max(20).nullable().optional(), unit: z.string().trim().max(20).nullable().optional(),
      reason: z.string().trim().max(300).optional(),
      /** correção de lançamento (preço/quantidade gravados errado na entrada), não é aditivo: vale em contrato validado, com motivo */
      correction: z.boolean().default(false),
    }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const cur = await currentVersion(tx, c);
      const items = [...((cur.items ?? []) as s.ContractItem[])];
      const old = items[params.index];
      const fix = body.correction;
      if (fix && (body.reason ?? '').length < 10) throw unprocessable('Na correção de lançamento, explique o erro no motivo (ex.: preço gravado dividido por 12; edital: R$ 330,96 por mês).', [{ path: 'reason', message: 'Obrigatório' }]);
      if (!old || normDesc(old.description) !== normDesc(body.expected)) throw unprocessable('O produto mudou desde que a tela foi aberta. Atualize a página e edite de novo.');
      const next: s.ContractItem = { ...old, ...(body.description !== undefined ? { description: body.description } : {}), ...(body.kind ? { kind: body.kind, recurring: body.kind === 'recorrente' } : {}), ...(body.qty !== undefined ? { qty: body.qty } : {}), ...(body.unitCents !== undefined ? { unitCents: body.unitCents } : {}), ...(body.itemNumber !== undefined ? { itemNumber: body.itemNumber || null } : {}), ...(body.arpItemNumber !== undefined ? { arpItemNumber: body.arpItemNumber || null } : {}), ...(body.unit !== undefined ? { unit: body.unit || null } : {}) };
      if (!fix && c.validatedAt && (itemKindOf(old) === 'recorrente' || itemKindOf(next) === 'recorrente')
        && (next.qty !== old.qty || next.unitCents !== old.unitCents || itemKindOf(old) !== itemKindOf(next))) {
        throw unprocessable('Contrato validado: alterações da franquia ou do valor recorrente devem ser registradas em Aditivos. Se o valor foi gravado errado na entrada, marque "Correção de lançamento".');
      }
      if (items.some((x, i) => i !== params.index && normDesc(x.description) === normDesc(next.description))) throw unprocessable('Já existe outro produto com esta especificação no contrato.');
      items[params.index] = next;
      // o item do Controle de Empenhos (casado pela especificação) acompanha a mudança
      const changes: string[] = [];
      const [line] = await tx.select().from(s.contractLines).where(eq(s.contractLines.contractId, c.id)).then((ls) => ls.filter((l) => normDesc(l.description) === normDesc(old.description)));
      if (line) {
        const kind = itemKindOf(next);
        const amounts = contractItemAmounts(next, cur.termMonths);
        const qty4 = (next.qty === old.qty && kind === itemKindOf(old)) || amounts.quantityInTerm == null ? line.qty4 : q4(amounts.quantityInTerm);
        const price4 = next.unitCents === old.unitCents ? line.price4 : Math.round(Math.max(0, next.unitCents) * 100);
        const itemNumber = next.itemNumber?.trim() || line.itemNumber;
        const arp = next.itemNumber?.trim() ? next.arpItemNumber?.trim() || null : line.arpItemNumber;
        const patch: Partial<typeof s.contractLines.$inferInsert> = {};
        if (normDesc(line.description) !== normDesc(next.description) || line.description !== next.description.trim().slice(0, 500)) patch.description = next.description.trim().slice(0, 500);
        if (next.unit?.trim() && next.unit.trim() !== line.unit) patch.unit = next.unit.trim().slice(0, 20);
        if (itemNumber !== line.itemNumber || (arp ?? null) !== (line.arpItemNumber ?? null)) {
          const clash = await tx.select({ id: s.contractLines.id }).from(s.contractLines).where(and(eq(s.contractLines.contractId, c.id), sql`lower(${s.contractLines.itemNumber}) = ${itemNumber.toLowerCase()}`, sql`lower(coalesce(${s.contractLines.arpItemNumber}, '')) = ${(arp ?? '').toLowerCase()}`, sql`${s.contractLines.id} <> ${line.id}`)).limit(1);
          if (clash.length) throw unprocessable(`O item ${itemNumber}${arp ? ` / ARP ${arp}` : ''} já existe no Controle de Empenhos (RN01).`);
          patch.itemNumber = itemNumber; patch.arpItemNumber = arp;
        }
        const cls = kind === 'recorrente' ? 'recorrente' : kind === 'venda' ? 'fornecimento' : 'demanda';
        if (body.kind && cls !== line.classification) patch.classification = cls;
        if (qty4 !== line.qty4 || price4 !== line.price4) {
          const [used] = await tx.select({ n: sql<number>`count(*)::int` }).from(s.contractMeasurementItems).where(eq(s.contractMeasurementItems.lineId, line.id));
          if ((used?.n ?? 0) > 0 && !fix) throw unprocessable(`O item ${line.itemNumber} já tem medição: quantidade e valor mudam só por aditivo, apostilamento ou reajuste no Controle de Empenhos (o histórico é preservado).`);
          if (qty4 < line.qty4) {
            const d = await controlData(tx, c.id);
            const left = toCommitIn(d, line.id, Number(todayIso().slice(0, 4)));
            if (line.qty4 - qty4 > left) throw unprocessable(`O item ${line.itemNumber} já tem ${fromQ4(line.qty4 - left).toLocaleString('pt-BR')} ${line.unit} empenhados no exercício: a quantidade do contrato não pode ficar abaixo disso.`);
          }
          if (qty4 !== line.qty4) patch.qty4 = qty4;
          if (price4 !== line.price4) patch.price4 = price4;
          // correção: NEs e medições ainda abertas que herdaram o preço errado passam ao preço certo (atestadas/faturadas ficam como estão)
          if (fix && price4 !== line.price4) {
            const ne = await tx.update(s.contractCommitmentItems).set({ price4 }).where(and(eq(s.contractCommitmentItems.lineId, line.id), eq(s.contractCommitmentItems.price4, line.price4))).returning({ id: s.contractCommitmentItems.id });
            const open = await tx.execute<{ id: string }>(sql`update contract_measurement_items mi set price4 = ${price4} from contract_measurements m
              where m.id = mi.measurement_id and mi.line_id = ${line.id} and mi.price4 = ${line.price4} and m.status in ('elaboracao', 'enviada') returning mi.id`);
            if (ne.length) changes.push(`preço em ${ne.length} item(ns) de NE`);
            if (open.rows.length) changes.push(`preço em ${open.rows.length} medição(ões) aberta(s)`);
          }
        }
        if (next.qty !== old.qty || kind !== itemKindOf(old) || (kind === 'recorrente' && line.monthlyQty4 == null)) {
          patch.monthlyQty4 = amounts.monthlyQty === null ? null : q4(amounts.monthlyQty);
        }
        if (Object.keys(patch).length) {
          await tx.update(s.contractLines).set({ ...patch, updatedAt: new Date() }).where(eq(s.contractLines.id, line.id));
          changes.push(...Object.keys(patch));
        }
      }
      const label = next.itemNumber ? `item ${next.itemNumber}` : `“${old.description.slice(0, 80)}”`;
      const changesAmounts = next.qty !== old.qty || next.unitCents !== old.unitCents || itemKindOf(old) !== itemKindOf(next);
      await newVersion(tx, c, auth.userId, { items, ...(changesAmounts ? productAmountsPatch(cur, items) : {}) }, 'edicao', fix ? `Correção de lançamento do produto ${label}: ${body.reason}` : body.reason || `Edição do produto ${label}`);
      if (changes.length) await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Produto ${label} editado: o item do Controle de Empenhos acompanhou (${changes.join(', ')}).`);
      await audit(tx, req, { action: fix ? 'contract.product_correction' : 'contract.product_update', entityType: 'contract', entityId: c.id, metadata: { index: params.index, before: old, after: next, lineId: line?.id ?? null, lineChanges: changes, reason: body.reason ?? null } });
      return { ok: true, lineId: line?.id ?? null, lineChanges: changes };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/products/remove', summary: 'Tira produtos e serviços do contrato (nova versão do cadastro); opcionalmente exclui também os itens correspondentes do Controle de Empenhos que ainda não têm medição', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({ indexes: z.array(z.number().int().min(0)).min(1).max(2000), withLines: z.boolean().default(true), reason: z.string().trim().max(300).optional() }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const cur = await currentVersion(tx, c);
      const items = (cur.items ?? []) as s.ContractItem[];
      const drop = new Set(body.indexes.filter((i) => i < items.length));
      if (!drop.size) throw unprocessable('Nenhum produto selecionado.');
      const removed = items.filter((_, i) => drop.has(i));
      const keep = items.filter((_, i) => !drop.has(i));
      await newVersion(tx, c, auth.userId, { items: keep, monthlyCents: contractValuesFromItems(keep, null).monthlyCents } as VersionPatch, 'edicao', body.reason || `Exclusão de ${removed.length} produto(s): ${removed.map((x) => x.description).join('; ').slice(0, 250)}`);
      const deletedLines: string[] = [], kept: string[] = [];
      if (body.withLines) {
        const keys = new Set(removed.map((x) => normDesc(x.description)));
        const still = new Set(keep.map((x) => normDesc(x.description)));
        const lines = (await tx.select({ id: s.contractLines.id, description: s.contractLines.description, itemNumber: s.contractLines.itemNumber }).from(s.contractLines).where(eq(s.contractLines.contractId, c.id))).filter((x) => keys.has(normDesc(x.description)) && !still.has(normDesc(x.description)));
        const used = lines.length ? new Set((await tx.selectDistinct({ lineId: s.contractMeasurementItems.lineId }).from(s.contractMeasurementItems).where(inArray(s.contractMeasurementItems.lineId, lines.map((l) => l.id)))).map((u) => u.lineId)) : new Set<string>();
        for (const l of lines) if (used.has(l.id)) kept.push(`${l.itemNumber} · ${l.description}`); else deletedLines.push(l.id);
        await deleteLines(tx, auth, c, deletedLines, req);
      }
      await audit(tx, req, { action: 'contract.products_remove', entityType: 'contract', entityId: c.id, metadata: { removed: removed.map((x) => x.description), deletedLines: deletedLines.length, kept } });
      return { removed: removed.length, deletedLines: deletedLines.length, keptLines: kept };
    }),
  }),
  defineRoute({
    method: 'DELETE', url: '/contracts/:id/commitment-items/:itemId', summary: 'Tira um item da NE: só sem consumo em medição atestada ou faturada; medições em aberto são refeitas e reservas voltam à regra do contrato', tag: 'Contratos', module: 'contratos',
    params: z.object({ id: z.string().uuid(), itemId: z.string().uuid() }),
    handler: async ({ app, auth, params, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const d = await controlData(tx, c.id);
      const it = d.items.find((i) => i.id === params.itemId);
      if (!it) throw notFound('Item de empenho não encontrado.');
      const ne = d.raw.commitments.find((x) => x.id === it.commitmentId)!;
      const touched = d.raw.measurements.filter((m) => d.raw.mItems.some((x) => x.measurementId === m.id && x.allocations.some((a) => a.commitmentItemId === it.id)));
      const closed = touched.filter((m) => !m.superseded && (m.status === 'atestada' || m.status === 'faturada'));
      if (closed.length) throw unprocessable(`Este item da NE ${ne.number} tem consumo em medição ${closed[0]!.status} e não pode sair da nota. Use a anulação.`);
      const others = d.items.filter((i) => i.commitmentId === ne.id && i.id !== it.id);
      if (!others.length) throw unprocessable(`É o único item da NE ${ne.number}: para tirá-lo, exclua a nota.`);
      await tx.update(s.contractOpportunityLines).set({ commitmentItemId: null, updatedAt: new Date() }).where(eq(s.contractOpportunityLines.commitmentItemId, it.id));
      await tx.delete(s.contractCommitmentMoves).where(eq(s.contractCommitmentMoves.commitmentItemId, it.id));
      await tx.delete(s.contractCommitmentItems).where(eq(s.contractCommitmentItems.id, it.id));
      await recomputeCommitmentAmounts(tx, [ne.id]);
      if (touched.length) {
        const d2 = await controlData(tx, c.id);
        for (const m of touched) {
          const its = d2.raw.mItems.filter((x) => x.measurementId === m.id);
          if (m.superseded || m.status === 'cancelada') { for (const x of its) await tx.update(s.contractMeasurementItems).set({ allocations: x.allocations.filter((a) => a.commitmentItemId !== it.id) }).where(eq(s.contractMeasurementItems.id, x.id)); }
          else await saveMeasurementItems(tx, auth.tenantId, m.id, d2, m.competence, its.map((x) => ({ lineId: x.lineId, qty4: x.qty4 })), { commitmentBlock: false, commitmentAllocation: c.commitmentAllocation }, m.id);
        }
      }
      const l = d.lines.find((x) => x.id === it.lineId);
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Item ${l?.itemNumber ?? ''} tirado do empenho ${ne.number}.`, { commitmentId: ne.id });
      await audit(tx, req, { action: 'contract.commitment_item_delete', entityType: 'contract', entityId: c.id, metadata: { commitmentId: ne.id, itemId: it.id, lineId: it.lineId, qty4: it.qty4 } });
      return { ok: true };
    }),
  }),

  // ------------------------------------------------------------------ empenhos
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/commitments', summary: 'Registra a nota de empenho com os itens que ela cobre (código do item na NE e quantidade) e a fonte de receita; o valor sai dos itens', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: commitmentBody,
    handler: async ({ app, auth, params, body, req, reply }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const id = await createCommitment(tx, auth, c, body);
      await audit(tx, req, { action: 'contract.commitment', entityType: 'contract', entityId: c.id, metadata: { number: body.number, items: body.items.length } });
      reply.code(201);
      return { id };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/commitments/batch', summary: 'Registra várias notas de empenho de uma vez (cada uma com dados completos e itens); tudo ou nada', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({ commitments: z.array(commitmentBody).min(1).max(20) }),
    handler: async ({ app, auth, params, body, req, reply }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const nums = body.commitments.map((x) => x.number.toUpperCase());
      if (new Set(nums).size !== nums.length) throw unprocessable('A mesma nota de empenho aparece duas vezes no lançamento.');
      const ids: string[] = [];
      // em sequência: cada NE já conta o que as anteriores do lote empenharam
      for (const [i, ne] of body.commitments.entries()) {
        try { ids.push(await createCommitment(tx, auth, c, ne)); }
        catch (e) { if (e instanceof Error && body.commitments.length > 1) e.message = `${ne.number}: ${e.message}`; throw e; }
        await audit(tx, req, { action: 'contract.commitment', entityType: 'contract', entityId: c.id, metadata: { number: ne.number, items: ne.items.length, batch: i + 1 } });
      }
      reply.code(201);
      return { ids };
    }),
  }),
  defineRoute({
    method: 'PUT', url: '/contracts/:id/commitment-control/commitments/:cid/document', summary: 'Liga (ou desliga) a nota de empenho original — um documento do contrato — à NE; ela vai anexa no relatório mensal de medição', tag: 'Contratos', module: 'contratos',
    params: z.object({ id: z.string().uuid(), cid: z.string().uuid() }),
    body: z.object({ documentId: z.string().uuid().nullable() }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const [ne] = await tx.select({ id: s.contractCommitments.id, number: s.contractCommitments.number }).from(s.contractCommitments).where(and(eq(s.contractCommitments.id, params.cid), eq(s.contractCommitments.contractId, c.id))).limit(1);
      if (!ne) throw notFound('Empenho não encontrado.');
      if (body.documentId) {
        const [doc] = await tx.select({ id: s.contractDocuments.id }).from(s.contractDocuments).where(and(eq(s.contractDocuments.id, body.documentId), eq(s.contractDocuments.contractId, c.id), isNull(s.contractDocuments.deletedAt))).limit(1);
        if (!doc) throw unprocessable('Documento não encontrado neste contrato.');
      }
      await tx.update(s.contractCommitments).set({ documentId: body.documentId }).where(eq(s.contractCommitments.id, ne.id));
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', body.documentId ? `NE ${ne.number}: nota de empenho original anexada.` : `NE ${ne.number}: nota original desvinculada.`, { commitmentId: ne.id });
      await audit(tx, req, { action: 'contract.commitment_document', entityType: 'contract', entityId: c.id, metadata: { commitmentId: ne.id, documentId: body.documentId } });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'GET', url: '/contracts/:id/commitment-control/monthly-report', summary: 'Relatório mensal de medição por empenho (formato do Financeiro): itens medidos no mês por NE, saldo de cada item ao fim do mês, totais, CAPEX e OPEX', tag: 'Contratos', module: 'contratos', params: IdParams,
    query: z.object({ competence: z.string().regex(/^\d{4}-\d{2}$/), all: z.enum(['0', '1']).optional(), recurring: z.enum(['0', '1']).optional() }),
    handler: async ({ app, auth, params, query }) => {
      const x = await reportOf(app.db, auth, params.id, query.competence, query.all === '1', query.recurring !== '0');
      const fin = await usersBySector(app.db, auth.tenantId, ['financeiro']);
      return { ...x.meta, report: x.report, financeEmails: fin.map((u) => u.email).filter(Boolean), emailHtml: monthlyEmailHtml(x.meta.message, x.report, x.meta.agency) };
    },
  }),
  defineRoute({
    method: 'GET', url: '/contracts/:id/commitment-control/monthly-report/xlsx', summary: 'Baixa o relatório mensal de medição em Excel', tag: 'Contratos', module: 'contratos', params: IdParams,
    query: z.object({ competence: z.string().regex(/^\d{4}-\d{2}$/), all: z.enum(['0', '1']).optional(), recurring: z.enum(['0', '1']).optional() }),
    handler: async ({ app, auth, params, query, req, reply }) => {
      const x = await reportOf(app.db, auth, params.id, query.competence, query.all === '1', query.recurring !== '0');
      await audit(app.db, req, { action: 'contract.monthly_report_download', entityType: 'contract', entityId: params.id, metadata: { competence: query.competence } });
      return reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(x.meta.fileName)}`).send(reportXlsx(x.report, x.meta.agency));
    },
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/monthly-report/send', bodyLimit: 30_000_000, summary: 'Envia o relatório mensal de medição por e-mail (quadro no corpo, planilha e notas de empenho originais anexas)', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({ competence: z.string().regex(/^\d{4}-\d{2}$/), all: z.boolean().default(false), recurring: z.boolean().default(true), to: z.array(z.string().trim().email()).min(1).max(20), cc: z.array(z.string().trim().email()).max(20).default([]), subject: z.string().trim().min(3).max(200).optional(), message: z.string().trim().max(4000).optional(), attachNes: z.boolean().default(true) , /** corpo do e-mail editado na tela (HTML); sem ele, a mensagem + o quadro */ html: z.string().max(800_000).optional(), /** arquivos anexados na tela */ files: z.array(z.object({ filename: z.string().trim().min(1).max(150), contentType: z.string().trim().max(120).default('application/octet-stream'), dataBase64: z.string().max(14_000_000) })).max(10).default([]) }),
    handler: async ({ app, auth, params, body, req }) => {
      const c = await manageable(app.db, auth, params.id);
      const x = await reportOf(app.db, auth, c.id, body.competence, body.all, body.recurring);
      if (!x.report.groups.length) throw unprocessable('Não há medição neste mês para enviar.');
      const attachments = [{ filename: x.meta.fileName, content: reportXlsx(x.report, x.meta.agency), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }];
      const missing: string[] = [];
      if (body.attachNes) {
        for (const ne of x.meta.nes) {
          if (!ne.documentId) { missing.push(ne.number); continue; }
          const [doc] = await app.db.select({ name: s.contractDocuments.name, mime: s.contractDocuments.mime, data: s.contractDocuments.data }).from(s.contractDocuments).where(and(eq(s.contractDocuments.id, ne.documentId), isNull(s.contractDocuments.deletedAt))).limit(1);
          if (!doc) { missing.push(ne.number); continue; }
          const ext = doc.mime === 'application/pdf' ? 'pdf' : doc.mime === 'image/png' ? 'png' : doc.mime === 'image/jpeg' ? 'jpg' : 'docx';
          attachments.push({ filename: `${ne.number}.${ext}`, content: doc.data, contentType: doc.mime });
        }
      }
      let extra = 0;
      for (const f of body.files) {
        const content = Buffer.from(f.dataBase64, 'base64');
        if (!content.length) continue;
        if (content.length > 10_000_000) throw unprocessable(`O anexo ${f.filename} passa de 10 MB.`);
        attachments.push({ filename: f.filename.replace(/[\\/]/g, '-'), content, contentType: f.contentType || 'application/octet-stream' });
        extra++;
      }
      if (attachments.reduce((a, x) => a + x.content.length, 0) > 20_000_000) throw unprocessable('Os anexos passam de 20 MB no total: tire algum arquivo.');
      const subject = body.subject || x.meta.subject;
      const msg = body.message?.trim() || x.meta.message;
      const missNote = missing.length ? `<p style="margin-top:10px;color:#9a3412">Sem a nota original anexada: ${missing.join(', ')}.</p>` : '';
      // corpo editado na tela: sem scripts nem eventos (vai por e-mail)
      const edited = body.html?.trim() ? body.html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '') : null;
      const html = edited ? `<div style="font:13px Arial,sans-serif;color:#111">${edited}${missNote}</div>` : `${monthlyEmailHtml(msg, x.report, x.meta.agency).replace(/<\/div>$/, '')}${missNote}</div>`;
      const text = `${edited ? edited.replace(/<br\s*\/?>|<\/p>|<\/tr>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000) : msg}\n\nRelatório em anexo (${x.meta.fileName}). Total do mês: ${brl(x.report.totals.monthCents)} · CAPEX ${brl(x.report.totals.capex.monthCents)} · OPEX ${brl(x.report.totals.opex.monthCents)}.`;
      const r = await sendAlert(app.db, { tenantId: auth.tenantId, kind: 'medicao_mensal', to: body.to.join(', '), cc: body.cc.join(', ') || null, subject, text, html, attachments, contractId: c.id, createdBy: auth.userId });
      const status = r?.ok ? 'enviado' : r && 'notConfigured' in r && r.notConfigured ? 'nao_configurado' : 'falhou';
      if (status !== 'enviado') throw unprocessable(status === 'nao_configurado' ? 'O envio de e-mail não está configurado (Configurações → E-mail).' : `O e-mail não foi enviado: ${(r && !r.ok && r.error) || 'falha no servidor de e-mail'}.`);
      await addEvent(app.db, auth.tenantId, c.id, auth.userId, 'medicao', `Relatório de medição de ${monthName(body.competence)}/${body.competence.slice(0, 4)} enviado a ${body.to.join(', ')} (${brl(x.report.totals.monthCents)}; ${attachments.length - 1 - extra} NE anexada(s)${extra ? `, ${extra} outro(s) anexo(s)` : ''}).`);
      await audit(app.db, req, { action: 'contract.monthly_report_send', entityType: 'contract', entityId: c.id, metadata: { competence: body.competence, to: body.to, cc: body.cc, attachments: attachments.length } });
      return { status, attachments: attachments.length, missingNes: missing };
    },
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/commitments/import-relation', bodyLimit: 3_000_000, summary: 'Importa a relação de itens por NE (nº do empenho, código, item do órgão/ARP, especificação, unidade, valor, qtd e saldo): inclui os produtos novos nos itens do contrato, lança as NEs e registra o consumo já feito (qtd − saldo) como medição atestada; tudo ou nada', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({
      newLines: z.array(z.object({ key: z.string().min(1).max(60), itemNumber: z.string().trim().min(1).max(20), arpItemNumber: z.string().trim().max(20).nullable().optional(), description: z.string().trim().min(2).max(500), unit: z.string().trim().min(1).max(20), classification: z.enum(LINE_CLASSES).default('demanda'), qty, price: z.number().min(0).max(1_000_000_000) })).max(500).default([]),
      commitments: z.array(commitmentBody.extend({ items: z.array(z.object({ lineId: z.string().uuid().optional(), newLineKey: z.string().max(60).optional(), qty: z.number().positive().max(1_000_000_000), code: z.string().trim().max(40).nullable().optional(), itemNumber: z.string().trim().max(20).nullable().optional(), saldo: z.number().min(0).nullable().optional(), price: z.number().min(0).max(1_000_000_000).optional() })).min(1).max(500) })).min(1).max(100),
      /** registra QTD − SALDO de cada item como consumo anterior (medição atestada), para o saldo da NE bater com a planilha */
      consumption: z.boolean().default(true),
    }),
    handler: async ({ app, auth, params, body, req, reply }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const nums = body.commitments.map((x) => x.number.toUpperCase());
      if (new Set(nums).size !== nums.length) throw unprocessable('A mesma nota de empenho aparece duas vezes na importação.');
      // 1) produtos que ficaram fora: entram nos itens do contrato
      const lineIdOf = new Map<string, string>();
      if (body.newLines.length) {
        const existing = await tx.select({ itemNumber: s.contractLines.itemNumber, arp: s.contractLines.arpItemNumber, position: s.contractLines.position }).from(s.contractLines).where(eq(s.contractLines.contractId, c.id));
        const key = (i: string, a: string | null | undefined) => `${i.toLowerCase()}|${(a ?? '').toLowerCase()}`;
        const seen = new Set(existing.map((e) => key(e.itemNumber, e.arp)));
        let pos = Math.max(0, ...existing.map((e) => e.position));
        for (const it of body.newLines) {
          const k = key(it.itemNumber, it.arpItemNumber);
          if (seen.has(k)) throw unprocessable(`O item ${it.itemNumber}${it.arpItemNumber ? ` (ARP ${it.arpItemNumber})` : ''} já existe no contrato: relacione o produto a ele em vez de incluir.`);
          seen.add(k);
          const [row] = await tx.insert(s.contractLines).values({ tenantId: auth.tenantId, contractId: c.id, position: ++pos, itemNumber: it.itemNumber, arpItemNumber: it.arpItemNumber ?? null, description: it.description, unit: it.unit, classification: it.classification, qty4: q4(it.qty), price4: q4(it.price), monthlyQty4: null, createdBy: auth.userId }).returning({ id: s.contractLines.id });
          lineIdOf.set(it.key, row!.id);
        }
        await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `${body.newLines.length} produto(s) da relação de itens incluído(s) nos itens do contrato.`);
      }
      // 2) NEs (em sequência: cada uma já conta o que as anteriores empenharam)
      const consumed: { lineId: string; commitmentId: string; fy: number; qty4: number }[] = [];
      for (const ne of body.commitments) {
        const merged = new Map<string, { lineId: string; qty: number; codes: string[]; itemNumber: string | null; saldo: number | null; price?: number }>();
        for (const it of ne.items) {
          const lineId = it.lineId ?? (it.newLineKey ? lineIdOf.get(it.newLineKey) : undefined);
          if (!lineId) throw unprocessable(`${ne.number}: produto sem item do contrato. Relacione ou inclua antes de importar.`);
          const m = merged.get(lineId) ?? { lineId, qty: 0, codes: [], itemNumber: it.itemNumber ?? null, saldo: null, price: it.price };
          if (it.price != null && m.price != null && it.price !== m.price) throw unprocessable(`${ne.number}: o mesmo item do contrato aparece com dois preços na nota.`);
          m.qty += it.qty;
          if (it.code && !m.codes.includes(it.code)) m.codes.push(it.code);
          if (it.saldo != null && it.saldo > it.qty) throw unprocessable(`${ne.number}: saldo maior que a quantidade empenhada.`);
          // linha sem saldo conta como nada consumido
          m.saldo = it.saldo != null || m.saldo != null ? (m.saldo ?? m.qty - it.qty) + (it.saldo ?? it.qty) : null;
          merged.set(lineId, m);
        }
        // recorrente com valor unitário anual: quantidade e saldo × 12, preço mensal (createCommitment acha o preço da linha)
        const dImp = await controlData(tx, c.id);
        const items = [...merged.values()].map((x) => {
          const f = annualFactor(dImp, x.lineId, x.price, ne.issuedOn.slice(0, 7));
          return f === 1 ? x : { ...x, qty: x.qty * f, saldo: x.saldo != null ? x.saldo * f : null, price: undefined };
        });
        let id: string;
        try { id = await createCommitment(tx, auth, c, { ...ne, number: ne.number.toUpperCase(), items: items.map((x) => ({ lineId: x.lineId, qty: x.qty, code: x.codes.join(' / ').slice(0, 40) || null, itemNumber: x.itemNumber, ...(x.price != null ? { price: x.price } : {}) })) }); }
        catch (e) { if (e instanceof Error) e.message = `${ne.number}: ${e.message}`; throw e; }
        const fy = ne.fiscalYear ?? (Number(/^(\d{4})NE/i.exec(ne.number)?.[1]) || Number(ne.issuedOn.slice(0, 4)));
        for (const x of items) if (x.saldo != null && x.qty - x.saldo > 0) consumed.push({ lineId: x.lineId, commitmentId: id, fy, qty4: q4(x.qty - x.saldo) });
      }
      // 3) consumo já feito (qtd − saldo): uma medição atestada por exercício, baixando na NE certa
      let createdMeasurements = 0;
      if (body.consumption && consumed.length) {
        const d = await controlData(tx, c.id);
        const thisYear = Number(todayIso().slice(0, 4));
        for (const fy of [...new Set(consumed.map((x) => x.fy))].sort()) {
          const competence = fy === thisYear ? todayIso().slice(0, 7) : `${fy}-12`;
          const byLine = new Map<string, { qty4: number; allocations: { commitmentItemId: string; qty4: number }[] }>();
          for (const x of consumed.filter((y) => y.fy === fy)) {
            const ci = d.items.find((i) => i.commitmentId === x.commitmentId && i.lineId === x.lineId)!;
            const m = byLine.get(x.lineId) ?? { qty4: 0, allocations: [] };
            m.qty4 += x.qty4; m.allocations.push({ commitmentItemId: ci.id, qty4: x.qty4 });
            byLine.set(x.lineId, m);
          }
          checkContractBalance(d, [...byLine].map(([lineId, m]) => ({ lineId, qty4: m.qty4 })));
          const [m] = await tx.insert(s.contractMeasurements).values({ tenantId: auth.tenantId, contractId: c.id, groupId: randomUUID(), competence, kind: 'avulsa', title: `Consumo anterior às NEs de ${fy} (relação de itens)`, status: 'atestada', attestedAt: new Date(), notes: IMPORT_CONSUMPTION_NOTE, createdBy: auth.userId }).returning();
          await tx.insert(s.contractMeasurementItems).values([...byLine].map(([lineId, x]) => ({ tenantId: auth.tenantId, measurementId: m!.id, lineId, qty4: x.qty4, price4: d.items.find((i) => i.id === x.allocations[0]!.commitmentItemId)?.price4 ?? linePriceAt(d, lineId, competence), allocations: x.allocations, uncovered4: 0 })));
          createdMeasurements++;
        }
      }
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Relação de itens importada: ${body.commitments.length} NE(s), ${body.newLines.length} item(ns) novo(s)${createdMeasurements ? `, consumo anterior em ${createdMeasurements} medição(ões)` : ''}.`);
      await audit(tx, req, { action: 'contract.commitment_relation_import', entityType: 'contract', entityId: c.id, metadata: { commitments: body.commitments.length, newLines: body.newLines.length, createdMeasurements } });
      reply.code(201);
      return { commitments: body.commitments.length, newLines: body.newLines.length, createdMeasurements };
    }),
  }),
  defineRoute({
    method: 'PUT', url: '/contracts/:id/commitment-control/commitments/:cid', summary: 'Edita uma NE (número, emissão, fonte, dotação, observação e itens); nenhum item fica abaixo do que já foi consumido ou reservado', tag: 'Contratos', module: 'contratos',
    params: z.object({ id: z.string().uuid(), cid: z.string().uuid() }),
    body: commitmentBody,
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const [ne] = await tx.select().from(s.contractCommitments).where(and(eq(s.contractCommitments.id, params.cid), eq(s.contractCommitments.contractId, c.id))).limit(1);
      if (!ne) throw notFound('Empenho não encontrado.');
      if (ne.cancelledAt) throw unprocessable('NE anulada não pode ser editada.');
      const number = body.number.toUpperCase();
      const [dup] = await tx.select({ id: s.contractCommitments.id }).from(s.contractCommitments).where(and(eq(s.contractCommitments.contractId, c.id), eq(s.contractCommitments.number, number), sql`${s.contractCommitments.id} <> ${ne.id}`)).limit(1);
      if (dup) throw unprocessable('Já existe outra NE com este número no contrato.', [{ path: 'number', message: 'Duplicado' }]);
      if (new Set(body.items.map((i) => i.lineId)).size !== body.items.length) throw unprocessable('O mesmo item aparece duas vezes na nota.');
      if (c.commitmentAllocation === 'rateio' && !body.sourceId) throw unprocessable('Este contrato faz rateio entre fontes: informe a fonte de receita da NE.', [{ path: 'sourceId', message: 'Obrigatório' }]);
      const src = body.sourceId ? await sourceOf(tx, c.id, body.sourceId) : null;
      const d = await controlData(tx, c.id);
      const editFy = body.fiscalYear ?? (Number(/^(\d{4})NE/i.exec(number)?.[1]) || Number(body.issuedOn.slice(0, 4)));
      const mine = d.items.filter((i) => i.commitmentId === ne.id);
      const bal = commitmentItemBalances(d.items, d.measurements, d.mItems);
      const reserved = new Map<string, number>();
      for (const r of await tx.select({ ci: s.contractOpportunityLines.commitmentItemId, qty4: s.contractOpportunityLines.qty4 }).from(s.contractOpportunityLines).where(and(eq(s.contractOpportunityLines.contractId, c.id), eq(s.contractOpportunityLines.status, 'reservada'))))
        if (r.ci) reserved.set(r.ci, (reserved.get(r.ci) ?? 0) + r.qty4);
      const label = (lineId: string) => d.lines.find((l) => l.id === lineId)?.itemNumber ?? '';
      // itens tirados da nota: só se nada foi baixado, reservado ou movimentado neles
      for (const old of mine.filter((i) => !body.items.some((x) => x.lineId === i.lineId))) {
        const used = old.qty4 + old.adjust4 - (bal.get(old.id) ?? 0);
        if (used > 0 || (reserved.get(old.id) ?? 0) > 0 || old.moves?.length) throw unprocessable(`Item ${label(old.lineId)}: já tem consumo, reserva ou movimentação nesta NE e não pode sair dela.`);
      }
      for (const it of body.items) {
        const l = d.lines.find((x) => x.id === it.lineId);
        if (!l) throw unprocessable('Item que não é deste contrato.');
        const old = mine.find((i) => i.lineId === it.lineId);
        const newQ = q4(it.qty);
        // o que a própria NE já tinha volta para a conta; reforços/anulações dela continuam valendo
        const toCommit = toCommitIn(d, it.lineId, editFy, ne.id) - (old?.adjust4 ?? 0);
        if (newQ > toCommit) throw unprocessable(`Item ${l.itemNumber}: ${nQty(newQ)} passa do saldo do contrato para ${editFy} (${nQty(Math.max(0, toCommit))} disponíveis para esta NE).`, [{ path: `items.${it.lineId}`, message: 'Saldo do contrato' }]);
        if (old) {
          const floor = old.qty4 - (bal.get(old.id) ?? 0) + (reserved.get(old.id) ?? 0);
          if (newQ < floor) throw unprocessable(`Item ${l.itemNumber}: a NE já tem ${nQty(floor)} consumido ou reservado; a quantidade não pode ficar abaixo disso.`);
        }
      }
      const issued = body.issuedOn.slice(0, 7);
      for (const old of mine.filter((i) => !body.items.some((x) => x.lineId === i.lineId))) {
        await tx.delete(s.contractCommitmentMoves).where(eq(s.contractCommitmentMoves.commitmentItemId, old.id));
        await tx.delete(s.contractCommitmentItems).where(eq(s.contractCommitmentItems.id, old.id));
      }
      let amount = 0;
      for (const it of body.items) {
        const old = mine.find((i) => i.lineId === it.lineId);
        const price4 = old?.price4 ?? linePriceAt(d, it.lineId, issued);
        checkReviewedCommitmentPrice(it, price4, d);
        amount += value4(q4(it.qty), price4);
        if (old) await tx.update(s.contractCommitmentItems).set({ qty4: q4(it.qty), code: it.code ?? null, itemNumber: it.itemNumber ?? old.itemNumber ?? null }).where(eq(s.contractCommitmentItems.id, old.id));
        else await tx.insert(s.contractCommitmentItems).values({ tenantId: auth.tenantId, commitmentId: ne.id, lineId: it.lineId, qty4: q4(it.qty), price4, code: it.code ?? null, itemNumber: it.itemNumber ?? null });
      }
      const fy = editFy;
      await tx.update(s.contractCommitments).set({ number, issuedOn: body.issuedOn, fiscalYear: fy, amountCents: commitmentAmountCents(amount), source: src?.name ?? body.source ?? null, sourceId: src?.id ?? null, notes: body.notes ?? null, budgetLine: body.budgetLine || null }).where(eq(s.contractCommitments.id, ne.id));
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Empenho ${number} editado: ${body.items.length} item(ns), ${brl4(amount)}${ne.number !== number ? ` (antes ${ne.number})` : ''}.`, { commitmentId: ne.id });
      await audit(tx, req, { action: 'contract.commitment_edit', entityType: 'contract', entityId: c.id, metadata: { commitmentId: ne.id, before: { number: ne.number, issuedOn: ne.issuedOn, amountCents: ne.amountCents }, after: { number, issuedOn: body.issuedOn, items: body.items.length } } });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'DELETE', url: '/contracts/:id/commitment-control/commitments/:cid', summary: 'Exclui uma NE: oportunidades que a usavam passam à regra do contrato e medições em aberto são refeitas; recusa se houver consumo atestado ou faturado (o consumo anterior de uma importação sai junto)', tag: 'Contratos', module: 'contratos',
    params: z.object({ id: z.string().uuid(), cid: z.string().uuid() }), query: z.object({ force: z.enum(['0', '1']).optional() }),
    handler: async ({ auth, params, query, req, app }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      await deleteCommitment(tx, auth, c, params.cid, req, query.force === '1');
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/commitments/bulk-delete', summary: 'Exclui várias NEs de uma vez (ex.: desfazer uma importação); tudo ou nada. Com force, exclui mesmo com consumo atestado/faturado: a medição fica, sem empenho', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({ ids: z.array(z.string().uuid()).min(1).max(200), force: z.boolean().default(false) }),
    handler: async ({ auth, params, body, req, app }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      for (const id of body.ids) await deleteCommitment(tx, auth, c, id, req, body.force);
      return { deleted: body.ids.length };
    }),
  }),
  defineRoute({
    method: 'PATCH', url: '/contracts/:id/commitment-control/commitments/:cid', summary: 'Define a fonte de receita de uma NE (ex.: NEs importadas da planilha)', tag: 'Contratos', module: 'contratos',
    params: z.object({ id: z.string().uuid(), cid: z.string().uuid() }),
    body: z.object({ sourceId: z.string().uuid().nullable() }),
    handler: async ({ app, auth, params, body, req }) => {
      const c = await manageable(app.db, auth, params.id);
      const [ne] = await app.db.select().from(s.contractCommitments).where(and(eq(s.contractCommitments.id, params.cid), eq(s.contractCommitments.contractId, c.id))).limit(1);
      if (!ne) throw notFound('Empenho não encontrado.');
      const src = body.sourceId ? await sourceOf(app.db, c.id, body.sourceId) : null;
      await app.db.update(s.contractCommitments).set({ sourceId: body.sourceId, source: src?.name ?? null }).where(eq(s.contractCommitments.id, ne.id));
      await addEvent(app.db, auth.tenantId, c.id, auth.userId, 'empenho', `Empenho ${ne.number}: fonte de receita ${src ? `"${src.name}"` : 'removida'}.`);
      await audit(app.db, req, { action: 'contract.commitment_source', entityType: 'contract', entityId: c.id, metadata: { commitmentId: ne.id, before: ne.sourceId, after: body.sourceId } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-items/:itemId/moves', summary: 'Reforço ou anulação parcial de um item de empenho (movimentação formal com motivo)', tag: 'Contratos', module: 'contratos',
    params: z.object({ id: z.string().uuid(), itemId: z.string().uuid() }),
    body: z.object({ kind: z.enum(COMMITMENT_MOVE_KINDS), qty: z.number().min(0).max(1_000_000_000).default(0), value: z.number().positive().max(10_000_000_000).optional(), occurredOn: day, reason: z.string().trim().min(5).max(500) }),
    handler: async ({ app, auth, params, body, req, reply }) => {
      if (body.kind === 'reforco_valor' ? !body.value : body.qty <= 0) throw unprocessable(body.kind === 'reforco_valor' ? 'Informe o valor do reforço (R$).' : 'Informe a quantidade.');
      const c = await manageable(app.db, auth, params.id);
      const d = await controlData(app.db, c.id);
      const it = d.items.find((i) => i.id === params.itemId);
      if (!it) throw notFound('Item de empenho não encontrado.');
      const st = controlState(d, { startAt: null, endAt: null });
      if (body.kind !== 'reforco' && q4(body.qty) > Math.max(0, st.ciBal.get(it.id) ?? 0)) throw unprocessable(`A ${body.kind === 'supressao' ? 'supressão' : 'anulação'} passa do saldo do item de empenho (${nQty(Math.max(0, st.ciBal.get(it.id) ?? 0))}).`);
      const ne0 = d.commitments.find((x) => x.id === it.commitmentId)!;
      if ((body.kind === 'reforco' || body.kind === 'reforco_valor') && ne0.cancelled) throw unprocessable('Reforço só em NE já lançada e válida: esta NE foi anulada.');
      if ((body.kind === 'reforco' || body.kind === 'reforco_valor') && !coversYear(ne0, Number(todayIso().slice(0, 4))) && ne0.fiscalYear < Number(todayIso().slice(0, 4))) throw unprocessable(`A NE ${ne0.number} é de ${ne0.fiscalYear} e não seguiu para este exercício: siga com ela na virada ou lance uma NE nova.`);
      if (body.kind === 'reforco') {
        const left = toCommitIn(d, it.lineId, ne0.fiscalYear);
        if (q4(body.qty) > left) throw unprocessable(`O reforço passa do saldo do contrato no item (${nQty(Math.max(0, left))} ainda sem empenho).`);
      }
      if (body.kind === 'reforco' || body.kind === 'reforco_valor') { /* reforço não reduz saldo */ } else if (q4(body.qty) > Math.max(0, st.ciBal.get(it.id) ?? 0)) throw unprocessable('A movimentação passa do saldo do item de empenho.');
      // anulação/supressão tiram em R$ no máximo o que sobra de valor na nota (depois de reajuste, menos que qtd × preço)
      const itemPrice = it.price4 ?? d.lines.find((l) => l.id === it.lineId)?.price4 ?? 0;
      const value4v = body.kind === 'reforco_valor' ? q4(body.value!) : body.kind === 'reforco' ? null : Math.min(value4(q4(body.qty), itemPrice), Math.max(0, st.ciVal.get(it.id)?.balanceV4 ?? 0));
      await app.db.insert(s.contractCommitmentMoves).values({ tenantId: auth.tenantId, commitmentItemId: it.id, kind: body.kind, qty4: body.kind === 'reforco_valor' ? 0 : q4(body.qty), value4: value4v, occurredOn: body.occurredOn, reason: body.reason, createdBy: auth.userId });
      const ne = d.commitments.find((x) => x.id === it.commitmentId)!;
      await addEvent(app.db, auth.tenantId, c.id, auth.userId, 'empenho', `${COMMITMENT_MOVE_LABELS[body.kind]} de ${value4v != null ? brl4(value4v) : nQty(q4(body.qty))} no empenho ${ne.number}: ${body.reason}`);
      await audit(app.db, req, { action: `contract.commitment_${body.kind}`, entityType: 'contract', entityId: c.id, metadata: { itemId: it.id, ...body } });
      reply.code(201);
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/commitments/:cid/turnover', summary: 'Virada de exercício de uma NE: anula o saldo que sobrou ou segue com ele no ano seguinte (restos a pagar); "desfazer" volta a NE ao seu exercício', tag: 'Contratos', module: 'contratos',
    params: z.object({ id: z.string().uuid(), cid: z.string().uuid() }),
    body: z.object({ action: z.enum(['anular', 'seguir', 'desfazer']), toYear: z.number().int().min(2000).max(2100).optional(), occurredOn: day.optional(), reason: z.string().trim().max(500).optional() }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const d = await controlData(tx, c.id);
      const ne = d.commitments.find((x) => x.id === params.cid);
      if (!ne) throw notFound('Empenho não encontrado.');
      if (ne.cancelled) throw unprocessable('NE anulada não tem virada.');
      const st = controlState(d, { startAt: null, endAt: null });
      const its = d.items.filter((i) => i.commitmentId === ne.id);
      const leftV4 = its.reduce((a, i) => a + Math.max(0, st.ciVal.get(i.id)?.balanceV4 ?? 0), 0);
      if (body.action === 'anular') {
        const open = its.filter((i) => (st.ciBal.get(i.id) ?? 0) > 0);
        if (!open.length) throw unprocessable(`A NE ${ne.number} não tem saldo para anular.`);
        const reason = body.reason?.trim() || `Anulação do saldo na virada do exercício ${ne.carriedToYear ?? ne.fiscalYear}`;
        for (const i of open) {
          const q = st.ciBal.get(i.id)!;
          const v = Math.min(value4(q, i.price4 ?? d.lines.find((l) => l.id === i.lineId)?.price4 ?? 0), Math.max(0, st.ciVal.get(i.id)?.balanceV4 ?? 0));
          await tx.insert(s.contractCommitmentMoves).values({ tenantId: auth.tenantId, commitmentItemId: i.id, kind: 'anulacao', qty4: q, value4: v, occurredOn: body.occurredOn ?? todayIso(), reason, createdBy: auth.userId });
        }
        await tx.update(s.contractCommitments).set({ carriedToYear: null }).where(eq(s.contractCommitments.id, ne.id));
        await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Saldo de ${brl4(leftV4)} da NE ${ne.number} anulado na virada (${open.length} item(ns)): volta a ficar livre para empenhar no contrato.`, { commitmentId: ne.id });
      } else if (body.action === 'seguir') {
        const to = body.toYear ?? Math.max(ne.fiscalYear, ne.carriedToYear ?? ne.fiscalYear) + 1;
        if (to <= ne.fiscalYear || to > ne.fiscalYear + 5) throw unprocessable(`Escolha um ano depois de ${ne.fiscalYear} (até ${ne.fiscalYear + 5}).`);
        if (!its.some((i) => (st.ciBal.get(i.id) ?? 0) > 0)) throw unprocessable(`A NE ${ne.number} não tem saldo para levar a ${to}.`);
        // levar o saldo adiante não pode passar do saldo total do contrato nos anos em que ele passa a valer
        const carried = { ...d, commitments: d.commitments.map((x) => (x.id === ne.id ? { ...x, carriedToYear: to } : x)) };
        for (let y = ne.fiscalYear + 1; y <= to; y++) for (const i of its) {
          if (toCommitIn(carried, i.lineId, y) < 0) throw unprocessable(`Seguir com a ${ne.number} em ${y} passa do saldo do contrato no item ${d.lines.find((l) => l.id === i.lineId)?.itemNumber ?? ''} (as NEs de ${y} já empenham o restante). Anule o saldo ou reduza a NE nova.`);
        }
        await tx.update(s.contractCommitments).set({ carriedToYear: to }).where(eq(s.contractCommitments.id, ne.id));
        await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `NE ${ne.number} (${ne.fiscalYear}) segue em ${to} com saldo de ${brl4(leftV4)}${body.reason?.trim() ? `: ${body.reason.trim()}` : ''}.`, { commitmentId: ne.id });
      } else {
        if (ne.carriedToYear == null) throw unprocessable(`A NE ${ne.number} não seguiu para outro exercício.`);
        const ids = new Set(its.map((i) => i.id));
        const usedAfter = d.measurements.some((m) => m.status !== 'cancelada' && !m.superseded && Number(m.competence.slice(0, 4)) > ne.fiscalYear && d.mItems.some((x) => x.measurementId === m.id && x.allocations.some((a) => ids.has(a.commitmentItemId))));
        if (usedAfter) throw unprocessable(`A NE ${ne.number} já baixou consumo depois de ${ne.fiscalYear}: refaça essas medições antes de desfazer.`);
        await tx.update(s.contractCommitments).set({ carriedToYear: null }).where(eq(s.contractCommitments.id, ne.id));
        await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `NE ${ne.number} voltou a valer só em ${ne.fiscalYear}.`, { commitmentId: ne.id });
      }
      await audit(tx, req, { action: `contract.commitment_turnover_${body.action}`, entityType: 'contract', entityId: c.id, metadata: { commitmentId: ne.id, ...body } });
      return { ok: true };
    }),
  }),

  // ------------------------------------------------------------------ medições
  defineRoute({
    method: 'POST', url: '/contracts/:id/measurements', summary: 'Registra uma medição (competência, tipo, itens): reserva o saldo, baixa FIFO nos empenhos do exercício e abre pendência sem empenho', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({ competence: month, kind: z.enum(MEASUREMENT_KINDS), title: z.string().trim().min(2).max(160), notes: z.string().trim().max(1000).nullable().optional(), items: z.array(z.object({ lineId: z.string().uuid(), qty: z.number().positive().max(1_000_000_000) })).min(1).max(500) }),
    handler: async ({ app, auth, params, body, req, reply }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const d = await controlData(tx, c.id);
      const items = body.items.map((i) => ({ lineId: i.lineId, qty4: q4(i.qty) }));
      checkContractBalance(d, items);
      const groupId = randomUUID();
      const [m] = await tx.insert(s.contractMeasurements).values({ tenantId: auth.tenantId, contractId: c.id, groupId, competence: body.competence, kind: body.kind, title: body.title, notes: body.notes ?? null, createdBy: auth.userId }).returning();
      const alloc = await saveMeasurementItems(tx, auth.tenantId, m!.id, d, body.competence, items, c);
      const unc = alloc.reduce((a, x) => a + value4(x.uncovered4, x.price4), 0);
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'medicao', `Medição "${body.title}" (${body.competence}) registrada${unc ? ` com ${brl4(unc)} aguardando empenho` : ''}.`, { measurementId: m!.id });
      await audit(tx, req, { action: 'contract.measurement', entityType: 'contract', entityId: c.id, metadata: { measurementId: m!.id, items: items.length } });
      reply.code(201);
      return { id: m!.id, uncoveredV4: unc };
    }),
  }),
  defineRoute({
    method: 'PATCH', url: '/contracts/:id/measurements/:mid', summary: 'Altera itens ou título de medição em elaboração (depois de enviada, só por revisão)', tag: 'Contratos', module: 'contratos', params: MParams,
    body: z.object({ title: z.string().trim().min(2).max(160).optional(), notes: z.string().trim().max(1000).nullable().optional(), items: z.array(z.object({ lineId: z.string().uuid(), qty: z.number().positive().max(1_000_000_000) })).min(1).max(500).optional() }),
    handler: async ({ app, auth, params, body }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const [m] = await tx.select().from(s.contractMeasurements).where(and(eq(s.contractMeasurements.id, params.mid), eq(s.contractMeasurements.contractId, c.id))).limit(1);
      if (!m) throw notFound('Medição não encontrada.');
      if (m.status !== 'elaboracao' || m.superseded) throw unprocessable('Só medição em elaboração muda direto; enviada, atestada ou faturada passa por revisão.');
      if (body.items) {
        const d = await controlData(tx, c.id);
        const items = body.items.map((i) => ({ lineId: i.lineId, qty4: q4(i.qty) }));
        checkContractBalance(d, items, { exceptMeasurement: m.id });
        await saveMeasurementItems(tx, auth.tenantId, m.id, d, m.competence, items, c, m.id);
      }
      await tx.update(s.contractMeasurements).set({ ...(body.title ? { title: body.title } : {}), ...(body.notes !== undefined ? { notes: body.notes } : {}), updatedAt: new Date() }).where(eq(s.contractMeasurements.id, m.id));
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'DELETE', url: '/contracts/:id/measurements/:mid', summary: 'Exclui a medição (com as versões), em qualquer status: o saldo volta ao item do contrato e ao empenho', tag: 'Contratos', module: 'contratos', params: MParams,
    handler: async ({ auth, params, req, app }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      await deleteMeasurement(tx, auth, c, params.mid, req);
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/measurements/bulk-delete', summary: 'Exclui várias medições de uma vez (com as versões); tudo ou nada', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }),
    handler: async ({ auth, params, body, req, app }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const done = new Set<string>();
      for (const id of body.ids) {
        const [m] = await tx.select({ groupId: s.contractMeasurements.groupId }).from(s.contractMeasurements).where(and(eq(s.contractMeasurements.id, id), eq(s.contractMeasurements.contractId, c.id))).limit(1);
        if (!m || done.has(m.groupId)) continue;
        done.add(m.groupId);
        await deleteMeasurement(tx, auth, c, id, req);
      }
      return { deleted: done.size };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/measurements/:mid/status', summary: 'Enviar ao órgão, atestar, faturar (com a NF) ou cancelar a medição', tag: 'Contratos', module: 'contratos', params: MParams,
    body: z.object({ action: z.enum(['enviar', 'atestar', 'faturar', 'cancelar']), invoiceNumber: z.string().trim().max(40).optional(), invoiceDate: day.optional(), invoiceCents: z.number().int().min(1).max(1_000_000_000_000).optional(), reason: z.string().trim().max(500).optional() }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const [m] = await tx.select().from(s.contractMeasurements).where(and(eq(s.contractMeasurements.id, params.mid), eq(s.contractMeasurements.contractId, c.id))).limit(1);
      if (!m || m.superseded) throw notFound('Medição não encontrada (ou já substituída por uma revisão).');
      const its = await tx.select().from(s.contractMeasurementItems).where(eq(s.contractMeasurementItems.measurementId, m.id));
      const total = its.reduce((a, x) => a + value4(x.qty4, x.price4), 0);
      let set: Partial<typeof s.contractMeasurements.$inferInsert> = {};
      if (body.action === 'enviar') { if (m.status !== 'elaboracao') throw unprocessable('Só medição em elaboração é enviada.'); set = { status: 'enviada' }; }
      if (body.action === 'atestar') { if (!['elaboracao', 'enviada'].includes(m.status)) throw unprocessable('Medição já atestada ou cancelada.'); set = { status: 'atestada', attestedAt: new Date() }; }
      if (body.action === 'faturar') {
        if (m.status !== 'atestada') throw unprocessable('Fature depois de atestada.');
        // RN13: NF só com empenho ativo cobrindo tudo
        if (its.some((x) => x.uncovered4 > 0)) throw unprocessable(`Há ${brl4(its.reduce((a, x) => a + value4(x.uncovered4, x.price4), 0))} sem empenho nesta medição: registre a NE e use "Cobrir com empenho" antes de faturar.`);
        // RN13 em valor: a NE precisa ter saldo em R$ (depois de reajuste, o reforço de valor)
        const dv = await controlData(tx, c.id);
        const sv = controlState(dv, { startAt: null, endAt: null });
        const short = [...new Set(its.flatMap((x) => x.allocations.map((a) => a.commitmentItemId)))].filter((id) => (sv.ciVal.get(id)?.balanceV4 ?? 0) < 0);
        if (short.length) {
          const nes = [...new Set(short.map((id) => dv.commitments.find((n) => n.id === dv.items.find((i) => i.id === id)?.commitmentId)?.number).filter(Boolean))];
          throw unprocessable(`Empenho sem saldo em valor: ${nes.join(', ')} (o preço reajustado passou do valor da nota). Registre o reforço de valor da NE antes de faturar.`);
        }
        if (!body.invoiceNumber || !body.invoiceDate) throw unprocessable('Informe o número e a data da nota fiscal.');
        set = { status: 'faturada', invoiceNumber: body.invoiceNumber, invoiceDate: body.invoiceDate, invoiceCents: body.invoiceCents ?? cents(total) };
      }
      if (body.action === 'cancelar') {
        if (!['elaboracao', 'enviada'].includes(m.status)) throw unprocessable('Medição atestada ou faturada não é cancelada: faça uma revisão.');
        if ((body.reason ?? '').length < 5) throw unprocessable('Diga o motivo do cancelamento.');
        set = { status: 'cancelada', notes: [m.notes, `Cancelada: ${body.reason}`].filter(Boolean).join('\n') };
        await tx.update(s.contractOpportunityLines).set({ status: 'reservada', measurementId: null, updatedAt: new Date() }).where(eq(s.contractOpportunityLines.measurementId, m.id));
      }
      await tx.update(s.contractMeasurements).set({ ...set, updatedAt: new Date() }).where(eq(s.contractMeasurements.id, m.id));
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'medicao', `Medição "${m.title}": ${({ enviar: 'enviada ao órgão', atestar: 'atestada', faturar: `faturada (NF ${body.invoiceNumber})`, cancelar: `cancelada (${body.reason})` } as const)[body.action]}.`, { measurementId: m.id });
      await audit(tx, req, { action: `contract.measurement_${body.action}`, entityType: 'contract', entityId: c.id, metadata: { measurementId: m.id, ...body } });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/measurements/:mid/revise', summary: 'Revisão de medição em qualquer status: nova versão com motivo, a anterior fica no histórico e os saldos se refazem', tag: 'Contratos', module: 'contratos', params: MParams,
    body: z.object({ reason: z.enum(REVISION_REASONS), note: z.string().trim().min(10).max(1000), items: z.array(z.object({ lineId: z.string().uuid(), qty: z.number().positive().max(1_000_000_000) })).min(1).max(500) }),
    handler: async ({ app, auth, params, body, req, reply }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const [m] = await tx.select().from(s.contractMeasurements).where(and(eq(s.contractMeasurements.id, params.mid), eq(s.contractMeasurements.contractId, c.id))).limit(1);
      if (!m || m.superseded) throw notFound('Medição não encontrada (ou já revisada).');
      if (m.status === 'cancelada') throw unprocessable('Medição cancelada não é revisada.');
      const d = await controlData(tx, c.id);
      const items = body.items.map((i) => ({ lineId: i.lineId, qty4: q4(i.qty) }));
      checkContractBalance(d, items, { exceptMeasurement: m.id });
      const before = d.mItems.filter((x) => x.measurementId === m.id).reduce((a, x) => a + value4(x.qty4, x.price4), 0);
      await tx.update(s.contractMeasurements).set({ superseded: true, updatedAt: new Date() }).where(eq(s.contractMeasurements.id, m.id));
      const [n] = await tx.insert(s.contractMeasurements).values({ tenantId: auth.tenantId, contractId: c.id, groupId: m.groupId, version: m.version + 1, competence: m.competence, kind: m.kind, title: m.title, status: m.status, opportunityId: m.opportunityId, revisionReason: body.reason, revisionNote: body.note, invoiceNumber: m.invoiceNumber, invoiceDate: m.invoiceDate, invoiceCents: m.invoiceCents, attestedAt: m.attestedAt, notes: m.notes, createdBy: auth.userId }).returning();
      const alloc = await saveMeasurementItems(tx, auth.tenantId, n!.id, d, m.competence, items, c, m.id);
      const after = alloc.reduce((a, x) => a + value4(x.qty4, x.price4), 0);
      // retroativo de reajuste ainda a cobrar acompanha a nova versão
      await tx.update(s.contractAdjustmentRetros).set({ measurementId: n!.id }).where(and(eq(s.contractAdjustmentRetros.measurementId, m.id), eq(s.contractAdjustmentRetros.status, 'pendente')));
      await tx.update(s.contractOpportunityLines).set({ measurementId: n!.id, updatedAt: new Date() }).where(eq(s.contractOpportunityLines.measurementId, m.id));
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'medicao', `Medição "${m.title}" revisada (v${n!.version}, ${REVISION_REASON_LABELS[body.reason]}): ${brl4(before)} → ${brl4(after)}. ${body.note}`, { measurementId: n!.id, previousId: m.id });
      await audit(tx, req, { action: 'contract.measurement_revise', entityType: 'contract', entityId: c.id, metadata: { from: m.id, to: n!.id, beforeV4: before, afterV4: after, reason: body.reason } });
      reply.code(201);
      return { id: n!.id, version: n!.version, beforeV4: before, afterV4: after, invoiceCorrection: m.status === 'faturada' && before !== after };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/cover', summary: 'Cobre com empenho as medições que estavam aguardando NE (baixa FIFO do que ficou descoberto)', tag: 'Contratos', module: 'contratos', params: IdParams,
    handler: async ({ app, auth, params, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const d = await controlData(tx, c.id);
      let covered = 0;
      for (const m of d.measurements.filter((x) => x.status !== 'cancelada' && !x.superseded)) {
        const its = d.raw.mItems.filter((x) => x.measurementId === m.id && x.uncovered4 > 0);
        for (const x of its) {
          const [a] = allocateItems(d, m.competence, [{ lineId: x.lineId, qty4: x.uncovered4 }], undefined, allocationOf(c));
          if (!a || !a.allocations.length) continue;
          const merged = [...x.allocations];
          for (const n of a.allocations) { const e = merged.find((y) => y.commitmentItemId === n.commitmentItemId); if (e) e.qty4 += n.qty4; else merged.push(n); }
          await tx.update(s.contractMeasurementItems).set({ allocations: merged, uncovered4: a.uncovered4 }).where(eq(s.contractMeasurementItems.id, x.id));
          // reflete na memória para a próxima medição não usar o mesmo saldo
          const mi = d.mItems.find((y) => y.measurementId === m.id && y.lineId === x.lineId)!;
          mi.allocations = merged; mi.uncovered4 = a.uncovered4;
          covered += value4(x.uncovered4 - a.uncovered4, x.price4);
        }
      }
      if (covered) await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `${brl4(covered)} de medições cobertos pelos empenhos disponíveis.`);
      await audit(tx, req, { action: 'contract.commitment_cover', entityType: 'contract', entityId: c.id, metadata: { coveredV4: covered } });
      return { coveredV4: covered };
    }),
  }),

  // ------------------------------------------------------------------ importação da planilha (PF11)
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/import', summary: 'Importa a planilha de controle: itens, empenhos com itens e, se pedido, o histórico de medições', tag: 'Contratos', module: 'contratos', params: IdParams,
    bodyLimit: 4_000_000,
    body: z.object({
      rows: z.array(z.object({ commitment: z.string().max(40).nullable(), commitmentItem: z.string().max(20).nullable(), code: z.string().max(40).nullable(), itemNumber: z.string().min(1).max(20), description: z.string().min(1).max(500), unit: z.string().min(1).max(20), qty: z.number().min(0), unitPrice: z.number().min(0).nullable(), measured: z.array(z.number().min(0)) })).min(1).max(2000),
      measurements: z.array(z.object({ title: z.string().max(160), date: day.nullable(), kind: z.enum(MEASUREMENT_KINDS) })).max(60),
      importMeasurements: z.boolean(), measurementStatus: z.enum(['atestada', 'faturada']).default('atestada'),
    }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const existing = await tx.select().from(s.contractLines).where(eq(s.contractLines.contractId, c.id));
      const byItem = new Map(existing.map((l) => [l.itemNumber.toLowerCase(), l]));
      let pos = Math.max(0, ...existing.map((l) => l.position));
      let createdLines = 0, createdCommitments = 0, createdItems = 0;
      // 1. itens do contrato (quantidade do contrato = soma das linhas do mesmo item)
      const lineQty = new Map<string, number>();
      for (const r of body.rows) lineQty.set(r.itemNumber.toLowerCase(), (lineQty.get(r.itemNumber.toLowerCase()) ?? 0) + r.qty);
      for (const r of body.rows) {
        const k = r.itemNumber.toLowerCase();
        if (byItem.has(k)) continue;
        const [l] = await tx.insert(s.contractLines).values({ tenantId: auth.tenantId, contractId: c.id, position: ++pos, itemNumber: r.itemNumber, description: r.description, unit: r.unit, classification: /mensal|manuten|monitora|noc/i.test(r.description) ? 'recorrente' : /instala|fus[aã]o|projeto|evento|remo|medi|treina/i.test(r.description) ? 'demanda' : 'fornecimento', qty4: q4(lineQty.get(k)!), price4: q4(r.unitPrice ?? 0), createdBy: auth.userId }).returning();
        byItem.set(k, l!); createdLines++;
      }
      // 2. empenhos e itens de empenho
      const nes = new Map((await tx.select().from(s.contractCommitments).where(eq(s.contractCommitments.contractId, c.id))).map((n) => [n.number.toUpperCase(), n]));
      for (const r of body.rows) {
        if (!r.commitment || r.qty <= 0) continue;
        const num = r.commitment.toUpperCase();
        let ne = nes.get(num);
        if (!ne) {
          const fy = Number(/^(\d{4})NE/i.exec(num)?.[1]) || Number(todayIso().slice(0, 4));
          [ne] = await tx.insert(s.contractCommitments).values({ tenantId: auth.tenantId, contractId: c.id, number: num, issuedOn: `${fy}-01-01`, fiscalYear: fy, amountCents: 1, notes: 'Importado da planilha de controle', createdBy: auth.userId }).returning();
          nes.set(num, ne!); createdCommitments++;
        }
        const line = byItem.get(r.itemNumber.toLowerCase())!;
        const [dup] = await tx.select({ id: s.contractCommitmentItems.id }).from(s.contractCommitmentItems).where(and(eq(s.contractCommitmentItems.commitmentId, ne!.id), eq(s.contractCommitmentItems.lineId, line.id))).limit(1);
        if (dup) continue;
        await tx.insert(s.contractCommitmentItems).values({ tenantId: auth.tenantId, commitmentId: ne!.id, lineId: line.id, qty4: q4(r.qty), price4: line.price4, code: r.code, itemNumber: r.commitmentItem });
        createdItems++;
      }
      // valor das NEs pelos itens
      for (const ne of nes.values()) {
        const its = await tx.select({ qty4: s.contractCommitmentItems.qty4, price4: s.contractLines.price4 }).from(s.contractCommitmentItems).innerJoin(s.contractLines, eq(s.contractLines.id, s.contractCommitmentItems.lineId)).where(eq(s.contractCommitmentItems.commitmentId, ne.id));
        await tx.update(s.contractCommitments).set({ amountCents: Math.max(1, cents(its.reduce((a, i) => a + value4(i.qty4, i.price4), 0))) }).where(eq(s.contractCommitments.id, ne.id));
      }
      // 3. histórico de medições (cada bloco da planilha vira uma medição com a baixa FIFO)
      let createdMeasurements = 0;
      if (body.importMeasurements) {
        for (const [k, mm] of body.measurements.entries()) {
          const items = body.rows.map((r) => ({ lineId: byItem.get(r.itemNumber.toLowerCase())!.id, qty4: q4(r.measured[k] ?? 0) })).filter((x) => x.qty4 > 0);
          if (!items.length) continue;
          const merged = [...items.reduce((acc, x) => acc.set(x.lineId, (acc.get(x.lineId) ?? 0) + x.qty4), new Map<string, number>())].map(([lineId, qty4]) => ({ lineId, qty4 }));
          const competence = (mm.date ?? todayIso()).slice(0, 7);
          const d = await controlData(tx, c.id);
          checkContractBalance(d, merged);
          const [m] = await tx.insert(s.contractMeasurements).values({ tenantId: auth.tenantId, contractId: c.id, groupId: randomUUID(), competence, kind: mm.kind, title: mm.title, status: body.measurementStatus, attestedAt: mm.date ? new Date(`${mm.date}T12:00:00Z`) : new Date(), notes: 'Importada da planilha de controle', createdBy: auth.userId }).returning();
          await saveMeasurementItems(tx, auth.tenantId, m!.id, d, competence, merged, { commitmentBlock: false, commitmentAllocation: c.commitmentAllocation });
          createdMeasurements++;
        }
      }
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Planilha importada: ${createdLines} item(ns), ${createdCommitments} empenho(s), ${createdItems} item(ns) de empenho, ${createdMeasurements} medição(ões).`);
      await audit(tx, req, { action: 'contract.commitment_import', entityType: 'contract', entityId: c.id, metadata: { createdLines, createdCommitments, createdItems, createdMeasurements } });
      return { createdLines, createdCommitments, createdItems, createdMeasurements };
    }),
  }),

  // ------------------------------------------------------------------ fontes de receita e proporção (RN09-a)
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/sources', summary: 'Cadastra uma fonte de receita do cliente (ex.: educação estadual, educação municipal)', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({ name: z.string().trim().min(2).max(120) }),
    handler: async ({ app, auth, params, body, req, reply }) => {
      const c = await manageable(app.db, auth, params.id);
      const [dup] = await app.db.select({ id: s.contractRevenueSources.id }).from(s.contractRevenueSources).where(and(eq(s.contractRevenueSources.contractId, c.id), sql`lower(${s.contractRevenueSources.name}) = lower(${body.name})`)).limit(1);
      if (dup) throw unprocessable('Esta fonte já está cadastrada.');
      const [x] = await app.db.insert(s.contractRevenueSources).values({ tenantId: auth.tenantId, contractId: c.id, name: body.name, createdBy: auth.userId }).returning({ id: s.contractRevenueSources.id });
      await addEvent(app.db, auth.tenantId, c.id, auth.userId, 'empenho', `Fonte de receita "${body.name}" cadastrada.`);
      await audit(app.db, req, { action: 'contract.revenue_source', entityType: 'contract', entityId: c.id, metadata: body });
      reply.code(201);
      return { id: x!.id };
    },
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/shares', summary: 'Registra a proporção entre as fontes (nova versão): quem definiu, a partir de qual competência; a soma é 100%', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({ validFrom: month, definedBy: z.enum(['cliente', 'bk']), note: z.string().trim().max(500).nullable().optional(), shares: z.array(z.object({ sourceId: z.string().uuid(), pct: z.number().min(0).max(100) })).min(2).max(10) }),
    handler: async ({ app, auth, params, body, req, reply }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const names: string[] = [];
      for (const x of body.shares) names.push((await sourceOf(tx, c.id, x.sourceId)).name);
      if (new Set(body.shares.map((x) => x.sourceId)).size !== body.shares.length) throw unprocessable('A mesma fonte aparece duas vezes.');
      const shares = body.shares.map((x) => ({ sourceId: x.sourceId, ppm: Math.round(x.pct * 10_000) }));
      const sum = shares.reduce((a, x) => a + x.ppm, 0);
      if (sum !== PPM) throw unprocessable(`A soma das proporções deve ser 100% (está ${(sum / 10_000).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%).`);
      const [last] = await tx.select({ v: sql<number>`coalesce(max(${s.contractSourceShares.version}), 0)::int` }).from(s.contractSourceShares).where(eq(s.contractSourceShares.contractId, c.id));
      const version = (last?.v ?? 0) + 1;
      await tx.insert(s.contractSourceShares).values({ tenantId: auth.tenantId, contractId: c.id, version, validFrom: body.validFrom, definedBy: body.definedBy, shares, note: body.note ?? null, createdBy: auth.userId });
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Proporção entre fontes v${version} a partir de ${body.validFrom} (${body.definedBy === 'cliente' ? 'definida pelo cliente' : 'sugestão da BK'}): ${body.shares.map((x, i) => `${names[i]} ${x.pct.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`).join(', ')}.`);
      await audit(tx, req, { action: 'contract.source_shares', entityType: 'contract', entityId: c.id, metadata: { version, ...body } });
      reply.code(201);
      return { version };
    }),
  }),

  // ------------------------------------------------------------------ aditivo de quantidade por item (PF08.1)
  defineRoute({
    method: 'POST', url: '/contracts/:id/lines/:lineId/moves', summary: 'Aditivo de quantidade do item: acréscimo ou supressão, com data de efeito, justificativa e referência do termo', tag: 'Contratos', module: 'contratos',
    params: z.object({ id: z.string().uuid(), lineId: z.string().uuid() }),
    body: z.object({ kind: z.enum(['acrescimo', 'supressao']), qty: z.number().positive().max(1_000_000_000), effectiveOn: day, reason: z.string().trim().min(5).max(500), reference: z.string().trim().max(120).nullable().optional() }),
    handler: async ({ app, auth, params, body, req, reply }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const d = await controlData(tx, c.id);
      const l = d.lines.find((x) => x.id === params.lineId);
      if (!l) throw notFound('Item não encontrado.');
      const b = controlState(d, { startAt: null, endAt: null }).bal.find((x) => x.lineId === l.id)!;
      if (body.kind === 'supressao') {
        const max = Math.min(b.available4, b.toCommit4);
        if (q4(body.qty) > max) throw unprocessable(`A supressão passa do que está livre no item (${nQty(Math.max(0, max))} ${l.unit}): o que já foi medido, reservado ou empenhado não é suprimido. Anule o empenho do saldo antes, se for o caso.`);
      }
      await tx.insert(s.contractLineMoves).values({ tenantId: auth.tenantId, contractId: c.id, lineId: l.id, kind: body.kind, qty4: q4(body.qty), effectiveOn: body.effectiveOn, reason: body.reason, reference: body.reference ?? null, createdBy: auth.userId });
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'aditivo', `Item ${l.itemNumber}: ${body.kind === 'acrescimo' ? 'acréscimo' : 'supressão'} de ${nQty(q4(body.qty))} ${l.unit}${body.reference ? ` (${body.reference})` : ''} — ${body.reason}`);
      await audit(tx, req, { action: `contract.line_${body.kind}`, entityType: 'contract', entityId: c.id, metadata: { lineId: l.id, before: b.contracted4, ...body } });
      reply.code(201);
      return { ok: true };
    }),
  }),

  // ------------------------------------------------------------------ virada de exercício (RN10)
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/rollover', summary: 'Virada de exercício guiada: suprime o saldo das NEs do ano e vincula (ou registra) a NE do ano seguinte que reempenha', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({
      year: z.number().int().min(2000).max(2100), occurredOn: day, reason: z.string().trim().min(5).max(500),
      items: z.array(z.object({ commitmentItemId: z.string().uuid(), qty: z.number().positive().max(1_000_000_000) })).min(1).max(1000),
      newCommitment: commitmentBody.omit({ replacesId: true }).optional(),
      linkCommitmentId: z.string().uuid().optional(),
    }),
    handler: async ({ app, auth, params, body, req, reply }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const d = await controlData(tx, c.id);
      const st = controlState(d, { startAt: null, endAt: null });
      const olds = new Set<string>();
      let suppressedV4 = 0;
      const moveIds: string[] = [];
      for (const x of body.items) {
        const it = d.items.find((i) => i.id === x.commitmentItemId);
        const ne = it && d.commitments.find((n) => n.id === it.commitmentId);
        if (!it || !ne) throw unprocessable('Item de empenho que não é deste contrato.');
        if (ne.cancelled || ne.fiscalYear !== body.year) throw unprocessable(`A NE ${ne.number} não é do exercício ${body.year}.`);
        const free = Math.max(0, st.ciBal.get(it.id) ?? 0);
        if (q4(x.qty) > free) throw unprocessable(`NE ${ne.number}: a supressão passa do saldo do item (${nQty(free)}).`);
        // suprime em R$ o que de fato sobrou na nota (depois de reajuste pode ser menos que qtd × preço)
        const sv = Math.min(value4(q4(x.qty), it.price4 ?? d.lines.find((l) => l.id === it.lineId)?.price4 ?? 0), Math.max(0, st.ciVal.get(it.id)?.balanceV4 ?? 0));
        const [mv] = await tx.insert(s.contractCommitmentMoves).values({ tenantId: auth.tenantId, commitmentItemId: it.id, kind: 'supressao', qty4: q4(x.qty), value4: sv, occurredOn: body.occurredOn, reason: body.reason, createdBy: auth.userId }).returning({ id: s.contractCommitmentMoves.id });
        moveIds.push(mv!.id); olds.add(ne.id);
        suppressedV4 += sv;
      }
      let linked: string | null = null;
      if (body.newCommitment) {
        const fy = body.newCommitment.fiscalYear ?? (Number(/^(\d{4})NE/i.exec(body.newCommitment.number)?.[1]) || Number(body.newCommitment.issuedOn.slice(0, 4)));
        if (fy <= body.year) throw unprocessable(`A NE que reempenha deve ser de ${body.year + 1} ou depois.`);
        linked = await createCommitment(tx, auth, c, { ...body.newCommitment, fiscalYear: fy, replacesId: [...olds][0] ?? null });
      } else if (body.linkCommitmentId) {
        const ne = d.commitments.find((n) => n.id === body.linkCommitmentId);
        if (!ne || ne.fiscalYear <= body.year) throw unprocessable(`Escolha uma NE de ${body.year + 1} deste contrato.`);
        linked = ne.id;
      }
      if (linked) await tx.update(s.contractCommitmentMoves).set({ linkedCommitmentId: linked }).where(inArray(s.contractCommitmentMoves.id, moveIds));
      const nums = d.commitments.filter((n) => olds.has(n.id)).map((n) => n.number);
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Virada de ${body.year}: ${brl4(suppressedV4)} suprimidos de ${nums.join(', ')}${linked ? ` e reempenhados na ${linked === body.linkCommitmentId ? d.commitments.find((n) => n.id === linked)!.number : body.newCommitment!.number}` : ' (NE do ano seguinte ainda a vincular)'}. ${body.reason}`);
      await audit(tx, req, { action: 'contract.commitment_rollover', entityType: 'contract', entityId: c.id, metadata: { year: body.year, items: body.items.length, suppressedV4, linked } });
      reply.code(201);
      return { suppressedV4, commitmentId: linked };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/rollover/link', summary: 'Vincula a NE do ano seguinte às supressões da virada que ficaram sem NE nova (rastro NE antiga → NE nova)', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({ year: z.number().int().min(2000).max(2100), commitmentId: z.string().uuid() }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const d = await controlData(tx, c.id);
      const ne = d.commitments.find((n) => n.id === body.commitmentId);
      if (!ne || ne.fiscalYear <= body.year) throw unprocessable(`Escolha uma NE de ${body.year + 1} deste contrato.`);
      const itemIds = d.items.filter((i) => d.commitments.some((n) => n.id === i.commitmentId && n.fiscalYear === body.year)).map((i) => i.id);
      const open = d.raw.moves.filter((m) => m.kind === 'supressao' && !m.linkedCommitmentId && itemIds.includes(m.commitmentItemId));
      if (!open.length) throw unprocessable(`Não há supressão de ${body.year} sem NE nova.`);
      await tx.update(s.contractCommitmentMoves).set({ linkedCommitmentId: ne.id }).where(inArray(s.contractCommitmentMoves.id, open.map((m) => m.id)));
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Supressões de ${body.year} vinculadas à NE ${ne.number}.`);
      await audit(tx, req, { action: 'contract.commitment_rollover_link', entityType: 'contract', entityId: c.id, metadata: body });
      return { linked: open.length };
    }),
  }),

  // ------------------------------------------------------------------ reajuste por índice (PF08.2)
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/adjustments/preview', summary: 'Simula o reajuste: tabela anterior × reajustada por item e retroativo medição a medição (nada é gravado)', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: adjustmentBody,
    handler: async ({ app, auth, params, body }) => {
      const c = await manageable(app.db, auth, params.id);
      const p = await planAdjustment(app.db, c.id, body);
      return { factor8: p.factor8, pct: factorToPct(p.factor8), table: p.table, retro: p.retro.invoiced, repriced: p.retro.reprice.length, retroTotalV4: p.retro.invoiced.reduce((a, x) => a + x.diffV4, 0) };
    },
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/adjustments', summary: 'Registra o reajuste: grava a nova tabela de preços (a anterior fica com a sua janela), passa as medições não faturadas ao preço novo e gera o retroativo das faturadas', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: adjustmentBody.extend({ note: z.string().trim().max(1000).nullable().optional() }),
    handler: async ({ app, auth, params, body, req, reply }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const p = await planAdjustment(tx, c.id, body);
      const [a] = await tx.insert(s.contractAdjustments).values({ tenantId: auth.tenantId, contractId: c.id, indexName: body.indexName, mode: body.mode, inputText: body.index, factor8: p.factor8, baseDate: body.baseDate, startCompetence: body.startCompetence, note: body.note ?? null, repriceOpen: body.repriceOpen, repriced: p.retro.reprice, createdBy: auth.userId }).returning({ id: s.contractAdjustments.id });
      if (p.table.length) await tx.insert(s.contractLinePrices).values(p.table.map((t) => ({ tenantId: auth.tenantId, adjustmentId: a!.id, lineId: t.lineId, fromCompetence: body.startCompetence, previousPrice4: t.oldPrice4, price4: t.newPrice4 })));
      if (p.retro.invoiced.length) await tx.insert(s.contractAdjustmentRetros).values(p.retro.invoiced.map((r) => ({ tenantId: auth.tenantId, contractId: c.id, adjustmentId: a!.id, measurementId: r.measurementId, items: r.items, diffV4: r.diffV4 })));
      // RN08: a medição passa a valer pelo preço reajustado (a faturada fica com a diferença como retroativo)
      // a faturada passa ao preço novo (a diferença é o retroativo); a aberta só se a opção for repassar o preço
      const invoicedIds = new Set(p.d.raw.measurements.filter((m) => m.status === 'faturada').map((m) => m.id));
      for (const x of [...p.retro.reprice, ...p.retro.invoiced.filter((r) => invoicedIds.has(r.measurementId)).flatMap((r) => r.items.map((i) => ({ measurementId: r.measurementId, lineId: i.lineId, newPrice4: i.newPrice4 })))]) {
        await tx.update(s.contractMeasurementItems).set({ price4: x.newPrice4 }).where(and(eq(s.contractMeasurementItems.measurementId, x.measurementId), eq(s.contractMeasurementItems.lineId, x.lineId)));
      }
      const retroV4 = p.retro.invoiced.reduce((acc, x) => acc + x.diffV4, 0);
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'reajuste', `Reajuste ${body.indexName} (${body.index}${body.mode === 'percentual' ? '%' : ''}) a partir de ${body.startCompetence}, data-base ${body.baseDate}: ${p.table.length} item(ns) com preço novo${retroV4 ? `, retroativo de ${brl4(retroV4)} em ${p.retro.invoiced.length} medição(ões) faturada(s)` : ''}.`);
      await audit(tx, req, { action: 'contract.adjustment', entityType: 'contract', entityId: c.id, metadata: { adjustmentId: a!.id, factor8: p.factor8, start: body.startCompetence, retroV4, repriced: p.retro.reprice.length } });
      reply.code(201);
      return { id: a!.id, retroTotalV4: retroV4 };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/commitment-control/retros/invoice', summary: 'Fatura o retroativo de reajuste em NF complementar (uma ou mais medições)', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({ ids: z.array(z.string().uuid()).min(1).max(200), invoiceNumber: z.string().trim().min(1).max(40), invoiceDate: day, invoiceCents: z.number().int().min(1).max(1_000_000_000_000).optional() }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const c = await manageable(tx, auth, params.id);
      const rows = await tx.select().from(s.contractAdjustmentRetros).where(and(eq(s.contractAdjustmentRetros.contractId, c.id), inArray(s.contractAdjustmentRetros.id, body.ids), eq(s.contractAdjustmentRetros.status, 'pendente')));
      if (rows.length !== body.ids.length) throw unprocessable('Retroativo não encontrado ou já faturado.');
      const total = rows.reduce((a, r) => a + r.diffV4, 0);
      await tx.update(s.contractAdjustmentRetros).set({ status: 'faturado', invoiceNumber: body.invoiceNumber, invoiceDate: body.invoiceDate, invoiceCents: body.invoiceCents ?? cents(total), invoicedBy: auth.userId, invoicedAt: new Date() }).where(inArray(s.contractAdjustmentRetros.id, body.ids));
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'reajuste', `Retroativo de ${brl4(total)} faturado na NF complementar ${body.invoiceNumber} (${rows.length} medição(ões)).`);
      await audit(tx, req, { action: 'contract.adjustment_retro_invoice', entityType: 'contract', entityId: c.id, metadata: { ...body, totalV4: total } });
      return { ok: true, totalV4: total };
    }),
  }),

  // ------------------------------------------------------------------ pipeline: oportunidade consome itens do contrato
  defineRoute({
    method: 'GET', url: '/opportunities/:id/contract-items', summary: 'Contratos do cliente com controle de empenhos (itens e saldo disponível) e o que a oportunidade já reservou', tag: 'Oportunidades', module: 'oportunidades', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const o = await loadOpportunity(app.db, auth, params.id);
      const ctrs = await app.db.select({ id: s.contracts.id, code: s.contracts.code, stage: s.contracts.stage, number: s.contractVersions.number, object: s.contractVersions.object })
        .from(s.contracts).innerJoin(s.contractVersions, and(eq(s.contractVersions.contractId, s.contracts.id), eq(s.contractVersions.version, s.contracts.currentVersion)))
        .where(and(eq(s.contracts.tenantId, auth.tenantId), eq(s.contracts.contactId, o.contactId), sql`${s.contracts.stage} not in ('arquivado','encerramento')`, sql`exists (select 1 from contract_lines cl where cl.contract_id = ${s.contracts.id})`));
      const mine = await app.db.select().from(s.contractOpportunityLines).where(and(eq(s.contractOpportunityLines.opportunityId, o.id), inArray(s.contractOpportunityLines.status, ['reservada', 'medida'])));
      const out = [];
      for (const ct of ctrs) {
        const d = await controlData(app.db, ct.id);
        // itens recorrentes (mensalidade) já são cobrados todo mês: não entram de novo numa oportunidade de medição
        out.push({ ...ct, lines: d.raw.lines.filter((l) => l.classification !== 'recorrente').map((l) => ({ id: l.id, itemNumber: l.itemNumber, description: l.description, unit: l.unit, price4: l.price4, available4: availableFor(d, l.id, { exceptOpportunity: o.id }), commitments: commitmentOptionsFor(d, l.id) })) });
      }
      return { contracts: out, reserved: mine, locked: o.stage === 'ganha' || o.stage === 'perdida' };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/opportunities/:id/contract-items', summary: 'Reserva itens do contrato para a oportunidade (compromete o saldo); vazio libera. Na venda ganha viram medição', tag: 'Oportunidades', module: 'oportunidades', params: IdParams,
    body: z.object({ contractId: z.string().uuid().nullable(), lines: z.array(z.object({ lineId: z.string().uuid(), qty: z.number().positive().max(1_000_000_000), commitmentItemId: z.string().uuid().nullable().optional() })).max(500), syncProducts: z.boolean().default(true), /** produtos lançados à mão que passam a ser os itens do contrato (saem e voltam com o preço do contrato) */ replaceItemIds: z.array(z.string().uuid()).max(500).default([]) }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const o = await loadOpportunity(tx, auth, params.id);
      if (o.stage === 'ganha' || o.stage === 'perdida') throw unprocessable('Oportunidade encerrada: reabra para mudar os itens do contrato.');
      await tx.update(s.contractOpportunityLines).set({ status: 'liberada', updatedAt: new Date() }).where(and(eq(s.contractOpportunityLines.opportunityId, o.id), eq(s.contractOpportunityLines.status, 'reservada')));
      if (body.contractId && body.lines.length) {
        const [ct] = await tx.select({ id: s.contracts.id, contactId: s.contracts.contactId }).from(s.contracts).where(and(eq(s.contracts.id, body.contractId), eq(s.contracts.tenantId, auth.tenantId))).limit(1);
        if (!ct || ct.contactId !== o.contactId) throw unprocessable('Escolha um contrato deste cliente.');
        const d = await controlData(tx, ct.id);
        const mensal = body.lines.map((l) => d.raw.lines.find((x) => x.id === l.lineId)).filter((x) => x?.classification === 'recorrente');
        if (mensal.length) throw unprocessable(`Item ${mensal.map((x) => x!.itemNumber).join(', ')} é recorrente (mensalidade): já é cobrado todo mês e não entra na oportunidade de medição. Para mostrá-lo no relatório de medição, marque "Incluir serviços recorrentes".`);
        const items = body.lines.map((l) => ({ lineId: l.lineId, qty4: q4(l.qty), commitmentItemId: l.commitmentItemId ?? null }));
        checkContractBalance(d, items, { exceptOpportunity: o.id });
        for (const it of items) {
          if (it.commitmentItemId) {
            const ci = d.items.find((x) => x.id === it.commitmentItemId);
            const l = d.raw.lines.find((x) => x.id === it.lineId);
            if (!ci || ci.lineId !== it.lineId) throw unprocessable(`Item ${l?.itemNumber ?? ''}: o empenho escolhido não cobre este item.`);
            const opt = commitmentOptionsFor(d, it.lineId).find((x) => x.commitmentItemId === it.commitmentItemId);
            if (!opt) throw unprocessable(`Item ${l?.itemNumber ?? ''}: o empenho escolhido foi anulado.`);
            if (opt.balance4 < it.qty4) throw unprocessable(`Item ${l?.itemNumber ?? ''}: o empenho ${opt.number} tem saldo de ${nQty(opt.balance4)}; a negociação pede ${nQty(it.qty4)}.`);
          }
          await tx.insert(s.contractOpportunityLines).values({ tenantId: auth.tenantId, contractId: ct.id, opportunityId: o.id, lineId: it.lineId, commitmentItemId: it.commitmentItemId, qty4: it.qty4, status: 'reservada' })
            .onConflictDoUpdate({ target: [s.contractOpportunityLines.opportunityId, s.contractOpportunityLines.lineId], set: { contractId: ct.id, commitmentItemId: it.commitmentItemId, qty4: it.qty4, status: 'reservada', measurementId: null, updatedAt: new Date() } });
        }
        await addEvent(tx, auth.tenantId, ct.id, auth.userId, 'empenho', `OP-${o.code} reservou ${items.length} item(ns) do contrato.`, { opportunityId: o.id });
      }
      // "Objeto ou item contratual" do consumo de contrato passa a ser a lista dos itens escolhidos (relatórios e proposta leem este campo)
      let objeto: string | null = null;
      if (body.contractId && body.lines.length) {
        const d = await controlData(tx, body.contractId);
        objeto = body.lines.map((l) => { const x = d.raw.lines.find((y) => y.id === l.lineId); return x ? `${x.itemNumber ? `${x.itemNumber} · ` : ''}${x.description} — ${l.qty.toLocaleString('pt-BR')} ${x.unit}` : null; }).filter(Boolean).join('\n').slice(0, 5000) || null;
      }
      await tx.update(s.opportunities).set({ custom: sql`coalesce(${s.opportunities.custom}, '{}'::jsonb) || ${JSON.stringify({ objeto_item: objeto })}::jsonb` }).where(eq(s.opportunities.id, o.id));
      // os itens consumidos entram nos produtos da negociação (pedido do Paulo, 30/11): os que vieram do contrato são trocados a cada salvamento
      if (body.replaceItemIds.length) await tx.delete(s.opportunityItems).where(and(eq(s.opportunityItems.tenantId, auth.tenantId), eq(s.opportunityItems.opportunityId, o.id), inArray(s.opportunityItems.id, body.replaceItemIds)));
      if (body.syncProducts) await syncContractProducts(tx, auth, o, body.contractId && body.lines.length ? body.contractId : null, body.lines);
      await tx.insert(s.opportunityEvents).values({ tenantId: auth.tenantId, opportunityId: o.id, type: 'contrato_itens', actorId: auth.userId, payload: { contractId: body.contractId, lines: body.lines.length } });
      await audit(tx, req, { action: 'opportunity.contract_items', entityType: 'opportunity', entityId: o.id, metadata: body });
      return { ok: true };
    }),
  }),
];

const SYNC_KEY = '_produtos_do_contrato';
const UNIT_OF = (u: string) => { const x = u.trim().toLowerCase(); return x === 'km' ? 'km' : x === 'h' || x.startsWith('hora') ? 'h' : 'un'; };
const DEAL_OF: Record<string, 'venda' | 'servico' | 'recorrencia'> = { fornecimento: 'venda', recorrente: 'recorrencia', demanda: 'servico' };

/**
 * Produtos da negociação a partir dos itens do contrato consumidos: tira os que vieram do contrato no salvamento
 * anterior (guardados em custom._produtos_do_contrato) e inclui os escolhidos agora, com quantidade e preço do contrato.
 * Os produtos lançados à mão ficam. O valor da negociação passa a ser a soma dos produtos.
 */
async function syncContractProducts(tx: DbOrTx, auth: AuthContext, o: { id: string; custom: unknown }, contractId: string | null, lines: { lineId: string; qty: number }[]) {
  const prev = ((o.custom as Record<string, unknown> | null)?.[SYNC_KEY] as string[] | undefined) ?? [];
  const before = await tx.select().from(s.opportunityItems).where(and(eq(s.opportunityItems.tenantId, auth.tenantId), eq(s.opportunityItems.opportunityId, o.id)));
  const prevSet = new Set(prev.map((x) => x.trim().toLowerCase()));
  const drop = before.filter((i) => prevSet.has(i.description.trim().toLowerCase()));
  if (drop.length) await tx.delete(s.opportunityItems).where(inArray(s.opportunityItems.id, drop.map((i) => i.id)));
  const kept = before.filter((i) => !drop.includes(i));
  const added: (typeof s.opportunityItems.$inferInsert)[] = [];
  if (contractId) {
    const d = await controlData(tx, contractId);
    const [ver] = await tx.select({ number: s.contractVersions.number }).from(s.contracts).innerJoin(s.contractVersions, and(eq(s.contractVersions.contractId, s.contracts.id), eq(s.contractVersions.version, s.contracts.currentVersion))).where(eq(s.contracts.id, contractId)).limit(1);
    const competence = todayIso().slice(0, 7);
    // documento fiscal vem do cadastro do produto (último usado com o mesmo nome); sem ele, o padrão da filial pelo tipo
    const [ob] = await tx.select({ branchId: s.opportunities.branchId }).from(s.opportunities).where(eq(s.opportunities.id, o.id)).limit(1);
    const bdocs = ob?.branchId ? await tx.select({ id: s.fiscalDocTypes.id, kind: s.fiscalDocTypes.fiscalKind }).from(s.fiscalDocTypes).where(and(eq(s.fiscalDocTypes.tenantId, auth.tenantId), eq(s.fiscalDocTypes.branchId, ob.branchId), eq(s.fiscalDocTypes.active, true))).orderBy(asc(s.fiscalDocTypes.code)) : [];
    const docFor = async (description: string, kind: 'venda' | 'servico' | 'recorrencia') => {
      const [prev] = await tx.select({ id: s.opportunityItems.fiscalDocTypeId }).from(s.opportunityItems)
        .where(and(eq(s.opportunityItems.tenantId, auth.tenantId), sql`lower(${s.opportunityItems.description}) = lower(${description})`, sql`${s.opportunityItems.fiscalDocTypeId} is not null`))
        .orderBy(desc(s.opportunityItems.createdAt)).limit(1);
      return prev?.id ?? bdocs.find((d) => d.kind === (kind === 'venda' ? 'venda' : 'servico'))?.id ?? null;
    };
    for (const [k, l] of lines.entries()) {
      const x = d.raw.lines.find((y) => y.id === l.lineId);
      if (!x) continue;
      const qtyMilli = Math.max(1, Math.round(l.qty * 1000));
      const price4 = linePriceAt(d, x.id, competence);
      added.push({
        tenantId: auth.tenantId, opportunityId: o.id, position: kept.length + k, description: x.description.slice(0, 300), fiscalDocTypeId: await docFor(x.description, DEAL_OF[x.classification] ?? 'servico'), unit: UNIT_OF(x.unit), itemCode: x.itemNumber ? String(x.itemNumber).slice(0, 20) : null, unitLabel: x.unit ? String(x.unit).slice(0, 20) : null, qtyMilli,
        unitCents: Math.round(price4 / 100), priceDefined: true, notes: `Consumo do contrato ${ver?.number ?? ''} (${x.unit})`.slice(0, 1000), dealKind: DEAL_OF[x.classification] ?? 'servico', createdBy: auth.userId,
      });
    }
    if (added.length) await tx.insert(s.opportunityItems).values(added);
  }
  const all = [...kept, ...added.map((a) => ({ ...a, discountCents: 0, surchargeCents: 0, bidUnitCents: null, priceDefined: true }))];
  const valueCents = all.length ? itemsTotals(all.map((i) => ({ qtyMilli: i.qtyMilli, unitCents: i.unitCents, discountCents: i.discountCents ?? 0, surchargeCents: i.surchargeCents ?? 0, bidUnitCents: i.bidUnitCents ?? null, priceDefined: i.priceDefined ?? true, dealKind: i.dealKind ?? 'recorrencia', unit: i.unit ?? 'un', description: i.description, notes: i.notes ?? null }))).total : null;
  await tx.update(s.opportunities).set({
    ...(all.length ? { valueCents } : {}), updatedAt: new Date(), rowVersion: bumpVersion(),
    custom: sql`coalesce(${s.opportunities.custom}, '{}'::jsonb) || ${JSON.stringify({ [SYNC_KEY]: added.map((a) => a.description) })}::jsonb`,
  }).where(eq(s.opportunities.id, o.id));
}

/** Venda ganha: os itens reservados viram uma medição em elaboração (baixa FIFO nos empenhos). */
export async function onContractItemsWon(tx: DbOrTx, auth: AuthContext, opp: { id: string; code: number; title: string }) {
  const lines = await tx.select().from(s.contractOpportunityLines).where(and(eq(s.contractOpportunityLines.opportunityId, opp.id), eq(s.contractOpportunityLines.status, 'reservada')));
  if (!lines.length) return;
  const byContract = new Map<string, typeof lines>();
  for (const l of lines) byContract.set(l.contractId, [...(byContract.get(l.contractId) ?? []), l]);
  for (const [contractId, ls] of byContract) {
    const [c] = await tx.select({ commitmentBlock: s.contracts.commitmentBlock, commitmentAllocation: s.contracts.commitmentAllocation }).from(s.contracts).where(eq(s.contracts.id, contractId)).limit(1);
    // a reserva da própria oportunidade sai antes de medir (vira consumo)
    await tx.update(s.contractOpportunityLines).set({ status: 'medida', updatedAt: new Date() }).where(inArray(s.contractOpportunityLines.id, ls.map((l) => l.id)));
    const d = await controlData(tx, contractId);
    const competence = todayIso().slice(0, 7);
    const [m] = await tx.insert(s.contractMeasurements).values({ tenantId: auth.tenantId, contractId, groupId: randomUUID(), competence, kind: 'avulsa', title: `Venda OP-${opp.code} · ${opp.title}`.slice(0, 160), opportunityId: opp.id, createdBy: auth.userId }).returning();
    await saveMeasurementItems(tx, auth.tenantId, m!.id, d, competence, ls.map((l) => ({ lineId: l.lineId, qty4: l.qty4, commitmentItemId: l.commitmentItemId })), { commitmentBlock: false, commitmentAllocation: c?.commitmentAllocation ?? 'fifo' });
    await tx.update(s.contractOpportunityLines).set({ measurementId: m!.id }).where(inArray(s.contractOpportunityLines.id, ls.map((l) => l.id)));
    await addEvent(tx, auth.tenantId, contractId, auth.userId, 'medicao', `Venda OP-${opp.code} fechada: medição "${m!.title}" criada em elaboração com ${ls.length} item(ns).`, { measurementId: m!.id, opportunityId: opp.id });
  }
}
/** Venda perdida libera as reservas; reabrir uma venda ganha cancela a medição ainda não atestada e volta a reservar. */
export async function onContractItemsLost(tx: DbOrTx, oppId: string) {
  await tx.update(s.contractOpportunityLines).set({ status: 'liberada', updatedAt: new Date() }).where(and(eq(s.contractOpportunityLines.opportunityId, oppId), eq(s.contractOpportunityLines.status, 'reservada')));
}
export async function onContractItemsReopened(tx: DbOrTx, oppId: string) {
  const ls = await tx.select().from(s.contractOpportunityLines).where(and(eq(s.contractOpportunityLines.opportunityId, oppId), eq(s.contractOpportunityLines.status, 'medida')));
  const mids = [...new Set(ls.map((l) => l.measurementId).filter((x): x is string => !!x))];
  if (!mids.length) return;
  const open = await tx.select({ id: s.contractMeasurements.id }).from(s.contractMeasurements).where(and(inArray(s.contractMeasurements.id, mids), inArray(s.contractMeasurements.status, ['elaboracao', 'enviada']), eq(s.contractMeasurements.superseded, false)));
  if (!open.length) return;
  await tx.update(s.contractMeasurements).set({ status: 'cancelada', notes: 'Cancelada: a venda foi reaberta', updatedAt: new Date() }).where(inArray(s.contractMeasurements.id, open.map((x) => x.id)));
  await tx.update(s.contractOpportunityLines).set({ status: 'reservada', measurementId: null, updatedAt: new Date() }).where(and(eq(s.contractOpportunityLines.opportunityId, oppId), inArray(s.contractOpportunityLines.measurementId, open.map((x) => x.id))));
}
