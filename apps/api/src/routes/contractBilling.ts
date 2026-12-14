/**
 * Execução do contrato (aba Execução):
 * - Entregas para faturamento: chamados do GLPI da conta marcados "Para faturamento", com a proposta, o cartão do CRM,
 *   a situação, o valor e se já foi medido/faturado; conferência do valor do contrato × proposta (tem de bater no centavo).
 * - Saldo dos itens e conversões (De/Para): saldo de cada item empenhado e a conversão pelo mesmo valor em R$.
 *   Diretoria aplica direto; a gestão pede e a diretoria aprova. Aplicada, vira supressão/acréscimo nos itens do
 *   contrato e anulação/reforço na NE — o Controle de Empenhos passa a valer com os novos saldos.
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CONVERSION_STATUS_LABELS, billingCheck, checkConversion, conversionPlan, deliveredMonth, fromQ4, glpiOpen, glpiStatusLabel, glpiTicketUrl, q4, value4, type ConversionStatus } from '@isp/domain';
import { defineRoute, IdParams } from '../http/route';
import { forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { addEvent, loadContract } from '../services/contracts';
import { canManageCommitments, controlData, controlState, todayIso } from '../services/commitmentControl';
import { glpiConfig } from '../services/glpi';
import { glpiContext } from '../services/glpiOpen';

/** Diretoria (perfil ou setor): aplica e aprova conversões. */
export const isBoard = (auth: AuthContext) => auth.profiles.some((p) => p === 'diretoria' || p === 'administrador') || auth.sectors.includes('diretoria');
/** Quem pode converter: diretoria aplica; gestão (gerência ou quem cuida dos empenhos do contrato) pede aprovação. */
export function conversionRight(auth: AuthContext, c: { commercialOwnerId: string; operationalOwnerId: string | null }): 'aplicar' | 'pedir' | null {
  if (isBoard(auth)) return 'aplicar';
  if (auth.profiles.includes('gerencia') || canManageCommitments(auth, c)) return 'pedir';
  return null;
}

const brl4 = (v4: number) => (v4 / 10_000).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const nQty = (q: number) => fromQ4(q).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const CParams = z.object({ id: z.string().uuid(), cid: z.string().uuid() });

/** Saldos por item para a tela (e para validar a conversão na hora de aplicar). */
async function itemsView(db: DbOrTx, contractId: string) {
  const d = await controlData(db, contractId);
  const st = controlState(d, { startAt: null, endAt: null });
  const active = new Set(d.commitments.filter((c) => !c.cancelled).map((c) => c.id));
  const convs = await db.select().from(s.contractLineConversions).where(and(eq(s.contractLineConversions.contractId, contractId), eq(s.contractLineConversions.status, 'aplicada')));
  const lines = d.lines.map((l) => {
    const b = st.bal.find((x) => x.lineId === l.id)!;
    const cis = d.items.filter((i) => i.lineId === l.id && active.has(i.commitmentId));
    const nes = cis.map((i) => {
      const ne = d.commitments.find((c) => c.id === i.commitmentId)!;
      return { commitmentId: ne.id, commitmentItemId: i.id, number: ne.number, fiscalYear: ne.fiscalYear, issuedOn: ne.issuedOn, balance4: Math.max(0, st.ciBal.get(i.id) ?? 0), balanceV4: Math.max(0, st.ciVal.get(i.id)?.balanceV4 ?? 0) };
    }).sort((a, b) => b.balanceV4 - a.balanceV4);
    const inn = convs.filter((x) => x.toLineId === l.id), out = convs.filter((x) => x.fromLineId === l.id);
    return {
      id: l.id, itemNumber: l.itemNumber, description: l.description, unit: l.unit, classification: l.classification, price4: l.price4,
      contracted4: b.contracted4, committed4: b.committed4, executed4: b.executed4 + b.pending4, reserved4: b.reserved4, available4: b.available4,
      /** saldo na(s) NE(s): o que ainda dá para medir com empenho */
      neBalance4: nes.reduce((a, x) => a + x.balance4, 0), neBalanceV4: nes.reduce((a, x) => a + x.balanceV4, 0), uncovered4: b.uncovered4,
      hasCommitments: cis.length > 0, nes,
      convertedIn4: inn.reduce((a, x) => a + x.toQty4, 0), convertedInV4: inn.reduce((a, x) => a + x.value4, 0),
      convertedOut4: out.reduce((a, x) => a + x.fromQty4, 0), convertedOutV4: out.reduce((a, x) => a + x.value4, 0),
    };
  });
  return { d, st, lines };
}
type LineView = Awaited<ReturnType<typeof itemsView>>['lines'][number];

/** Saldo que a conversão pode usar na origem: no contrato e, havendo NE, na NE escolhida (quantidade e R$). */
function originRoom(l: LineView, commitmentId: string | null) {
  if (!l.hasCommitments) return { available4: l.available4, balanceV4: null as number | null, ne: null };
  const ne = commitmentId ? l.nes.find((n) => n.commitmentId === commitmentId) : l.nes[0];
  if (!ne) return { available4: 0, balanceV4: 0, ne: null };
  return { available4: Math.min(l.available4, ne.balance4), balanceV4: ne.balanceV4, ne };
}

/** Aplica a conversão: supressão/acréscimo nos itens do contrato e anulação/reforço na NE, tudo com o nº CV. */
async function applyConversion(tx: DbOrTx, auth: AuthContext, c: { id: string; tenantId: string }, conv: typeof s.contractLineConversions.$inferSelect) {
  const { d, lines } = await itemsView(tx, c.id);
  const from = lines.find((l) => l.id === conv.fromLineId), to = lines.find((l) => l.id === conv.toLineId);
  if (!from || !to) throw unprocessable('Item da conversão não é mais deste contrato.');
  // na hora de aplicar vale o saldo de agora (pode ter mudado desde o pedido)
  const plan = conversionPlan({ toQty4: conv.toQty4, toPrice4: to.price4, fromPrice4: from.price4 });
  const room = originRoom(from, conv.commitmentId);
  const ok = checkConversion(plan, { lineId: from.id, available4: room.available4, balanceV4: room.balanceV4, unit: from.unit }, to.id);
  if (!ok.ok) throw unprocessable(`Conversão CV-${conv.number}: ${ok.message}`);
  const today = todayIso();
  const ref = `CV-${conv.number}`;
  const why = `Conversão ${ref} (${from.itemNumber} → ${to.itemNumber}): ${conv.reason}`.slice(0, 500);
  // 1) NE: anula na origem exatamente o valor e reforça o destino na mesma NE (cria o item na NE se não houver)
  if (room.ne) {
    await tx.insert(s.contractCommitmentMoves).values({ tenantId: c.tenantId, commitmentItemId: room.ne.commitmentItemId, kind: 'anulacao', qty4: plan.fromQty4, value4: plan.value4, occurredOn: today, reason: why, createdBy: auth.userId });
    const target = d.items.find((i) => i.lineId === to.id && i.commitmentId === room.ne!.commitmentId);
    if (target) {
      await tx.insert(s.contractCommitmentMoves).values({ tenantId: c.tenantId, commitmentItemId: target.id, kind: 'reforco', qty4: plan.toQty4, value4: null, occurredOn: today, reason: why, createdBy: auth.userId });
      // NE emitida com preço anterior: completa em R$ para entrar exatamente o valor convertido
      const added = value4(plan.toQty4, target.price4 ?? to.price4);
      if (plan.value4 > added) await tx.insert(s.contractCommitmentMoves).values({ tenantId: c.tenantId, commitmentItemId: target.id, kind: 'reforco_valor', qty4: 0, value4: plan.value4 - added, occurredOn: today, reason: why, createdBy: auth.userId });
    } else {
      await tx.insert(s.contractCommitmentItems).values({ tenantId: c.tenantId, commitmentId: room.ne.commitmentId, lineId: to.id, itemNumber: to.itemNumber, code: null, qty4: plan.toQty4, price4: to.price4 });
    }
  }
  // 2) itens do contrato: o destino ganha a quantidade; a origem perde a quantidade equivalente
  await tx.insert(s.contractLineMoves).values([
    { tenantId: c.tenantId, contractId: c.id, lineId: from.id, kind: 'supressao', qty4: plan.fromQty4, effectiveOn: today, reason: why, reference: ref, createdBy: auth.userId },
    { tenantId: c.tenantId, contractId: c.id, lineId: to.id, kind: 'acrescimo', qty4: plan.toQty4, effectiveOn: today, reason: why, reference: ref, createdBy: auth.userId },
  ]);
  await tx.update(s.contractLineConversions).set({ status: 'aplicada', fromQty4: plan.fromQty4, value4: plan.value4, fromPrice4: from.price4, toPrice4: to.price4, commitmentId: room.ne?.commitmentId ?? null })
    .where(eq(s.contractLineConversions.id, conv.id));
  await addEvent(tx, c.tenantId, c.id, auth.userId, 'empenho', `Conversão ${ref} aplicada: ${nQty(plan.fromQty4)} ${from.unit} do item ${from.itemNumber} → ${nQty(plan.toQty4)} ${to.unit} do item ${to.itemNumber}, ${brl4(plan.value4)}${room.ne ? ` na NE ${room.ne.number}` : ''}. ${conv.reason}`);
  return plan;
}

async function notifyBoard(db: DbOrTx, tenantId: string, actorId: string, contractId: string, title: string, body: string, key: string) {
  const rows = await db.select({ id: s.users.id }).from(s.users).innerJoin(s.userRoles, eq(s.userRoles.userId, s.users.id)).innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId))
    .where(and(eq(s.users.tenantId, tenantId), eq(s.users.active, true), inArray(s.roles.key, ['diretoria', 'administrador'])));
  const ids = [...new Set(rows.map((r) => r.id))].filter((x) => x !== actorId);
  if (!ids.length) return;
  await db.insert(s.userNotifications).values(ids.map((userId) => ({ tenantId, userId, module: 'contratos', event: 'conversao_pendente', title: title.slice(0, 200), body, link: `/contracts/${contractId}?aba=execucao&sub=itens`, actorId, dedupeKey: `conv:${key}` }))).onConflictDoNothing();
}
async function notifyUser(db: DbOrTx, tenantId: string, userId: string, actorId: string, contractId: string, title: string, body: string, key: string) {
  if (userId === actorId) return;
  await db.insert(s.userNotifications).values({ tenantId, userId, module: 'contratos', event: 'conversao_decidida', title: title.slice(0, 200), body, link: `/contracts/${contractId}?aba=execucao&sub=itens`, actorId, dedupeKey: `conv:${key}` }).onConflictDoNothing();
}

export const contractBillingRoutes = [
  defineRoute({
    method: 'GET', url: '/contracts/:id/execution/deliveries', summary: 'Entregas para faturamento: chamados do GLPI da conta marcados "Para faturamento", com proposta, cartão do CRM, situação, valor, medição/faturamento e a conferência contrato × proposta', tag: 'Contratos', module: 'contratos',
    params: IdParams,
    handler: async ({ app, auth, params }) => {
      const c = await loadContract(app.db, auth, params.id);
      const rows = (await app.db.execute<{
        id: string; glpi_id: number; title: string; status: number | null; status_name: string | null; solved_at: string | null; closed_at: string | null; created_at: string; billable: boolean; opened_by_name: string;
        opp_id: string | null; opp_code: number | null; opp_title: string | null; proposal_number: string | null; proposal_cents: string | null; opp_stage: string | null; opp_contract: string | null;
      }>(sql`
        select t.id, t.glpi_id, t.title, t.status, t.status_name, t.solved_at::text, t.closed_at::text, t.created_at::text, t.billable, u.name opened_by_name,
          o.id opp_id, o.code opp_code, o.title opp_title, o.proposal_number, coalesce(o.measurement_cents, o.value_cents)::text proposal_cents, o.stage opp_stage,
          coalesce(o.measurement_contract_id, (select ol.contract_id from contract_opportunity_lines ol where ol.opportunity_id = o.id limit 1)) opp_contract
        from glpi_tickets t
        join users u on u.id = t.opened_by
        left join opportunities o on o.id = t.opportunity_id and o.deleted_at is null
        where t.tenant_id = ${auth.tenantId} and t.internal = false and (t.contact_id = ${c.contactId} or o.contact_id = ${c.contactId})
        order by t.created_at desc limit 500`)).rows
        // demanda de outro contrato da mesma conta fica no contrato dela
        .filter((r) => !r.opp_contract || r.opp_contract === c.id);
      const oppIds = [...new Set(rows.map((r) => r.opp_id).filter((x): x is string => !!x))];
      const d = oppIds.length ? await controlData(app.db, c.id) : null;
      const price = new Map(d?.lines.map((l) => [l.id, l.price4]) ?? []);
      // valor no contrato: a medição da demanda (a última versão válida); sem medição, os itens reservados na negociação
      const meas = d ? d.raw.measurements.filter((m) => m.opportunityId && oppIds.includes(m.opportunityId) && !m.superseded && m.status !== 'cancelada') : [];
      const reserved = oppIds.length ? await app.db.select().from(s.contractOpportunityLines).where(and(inArray(s.contractOpportunityLines.opportunityId, oppIds), eq(s.contractOpportunityLines.contractId, c.id), eq(s.contractOpportunityLines.status, 'reservada'))) : [];
      let baseUrl: string | null = null;
      try { baseUrl = (await glpiConfig(app.db, auth.tenantId)).baseUrl; } catch { baseUrl = null; }
      const items = rows.map((r) => {
        const m = r.opp_id ? meas.find((x) => x.opportunityId === r.opp_id) : undefined;
        const mItems = m ? d!.raw.mItems.filter((x) => x.measurementId === m.id) : [];
        const contractV4 = m ? mItems.reduce((a, x) => a + value4(x.qty4, x.price4), 0)
          : reserved.filter((x) => x.opportunityId === r.opp_id).reduce((a, x) => a + value4(x.qty4, price.get(x.lineId) ?? 0), 0);
        const proposalCents = r.proposal_cents == null ? null : Number(r.proposal_cents);
        const done = !glpiOpen(r.status);
        return {
          id: r.id, glpiId: r.glpi_id, title: r.title, url: baseUrl ? glpiTicketUrl(baseUrl, r.glpi_id) : null, billable: r.billable, openedByName: r.opened_by_name, createdAt: r.created_at,
          status: r.status, statusName: r.status_name ?? glpiStatusLabel(r.status), done, deliveredMonth: deliveredMonth({ solvedAt: r.solved_at, closedAt: r.closed_at }),
          opportunity: r.opp_id ? { id: r.opp_id, code: r.opp_code, title: r.opp_title, proposalNumber: r.proposal_number, stage: r.opp_stage } : null,
          proposalCents, contractV4: r.opp_id ? contractV4 : null, check: r.opp_id ? billingCheck(proposalCents, contractV4) : null,
          measurement: m ? { id: m.id, competence: m.competence, status: m.status, invoiceNumber: m.invoiceNumber, invoiceDate: m.invoiceDate } : null,
        };
      });
      const billable = items.filter((x) => x.billable);
      return { items: billable, candidates: items.filter((x) => !x.billable).slice(0, 100), canMark: canManageCommitments(auth, c) || auth.profiles.includes('gerencia') || isBoard(auth) };
    },
  }),

  defineRoute({
    method: 'PATCH', url: '/glpi-tickets/:id/billable', summary: 'Marca (ou desmarca) o chamado como "Para faturamento": entra nas entregas da Execução do contrato da conta', tag: 'GLPI', anyAuthenticated: true,
    params: IdParams, body: z.object({ billable: z.boolean() }),
    handler: async ({ app, auth, params, body, req }) => {
      const [t] = await app.db.select().from(s.glpiTickets).where(and(eq(s.glpiTickets.id, params.id), eq(s.glpiTickets.tenantId, auth.tenantId))).limit(1);
      if (!t) throw notFound('Chamado não encontrado.');
      if (t.internal || (!t.contactId && !t.opportunityId)) throw unprocessable('Só chamados de conta ou de oportunidade de cliente vão para faturamento.');
      // mesmo acesso de quem vê os chamados da conta/oportunidade
      await glpiContext(app.db, auth, t.opportunityId ? { kind: 'oportunidade', id: t.opportunityId } : { kind: 'conta', id: t.contactId! });
      await app.db.update(s.glpiTickets).set({ billable: body.billable, billableBy: body.billable ? auth.userId : null, billableAt: body.billable ? new Date() : null }).where(eq(s.glpiTickets.id, t.id));
      await audit(app.db, req, { action: body.billable ? 'glpi.ticket_billable' : 'glpi.ticket_not_billable', entityType: 'glpi_ticket', entityId: t.id, metadata: { glpiId: t.glpiId } });
      return { ok: true };
    },
  }),

  defineRoute({
    method: 'GET', url: '/contracts/:id/execution/items', summary: 'Saldo de cada item empenhado (contratado, executado, reservado, saldo no contrato e na NE, convertido) e as conversões De/Para', tag: 'Contratos', module: 'contratos',
    params: IdParams,
    handler: async ({ app, auth, params }) => {
      const c = await loadContract(app.db, auth, params.id);
      const { lines } = await itemsView(app.db, c.id);
      const convs = await app.db.select({ x: s.contractLineConversions, req: s.users.name }).from(s.contractLineConversions).innerJoin(s.users, eq(s.users.id, s.contractLineConversions.requestedBy))
        .where(eq(s.contractLineConversions.contractId, c.id)).orderBy(desc(s.contractLineConversions.number));
      const deciders = new Map((convs.some((v) => v.x.decidedBy) ? await app.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(inArray(s.users.id, convs.map((v) => v.x.decidedBy).filter((x): x is string => !!x))) : []).map((u) => [u.id, u.name]));
      const nes = new Map((convs.some((v) => v.x.commitmentId) ? await app.db.select({ id: s.contractCommitments.id, number: s.contractCommitments.number }).from(s.contractCommitments).where(inArray(s.contractCommitments.id, convs.map((v) => v.x.commitmentId).filter((x): x is string => !!x))) : []).map((n) => [n.id, n.number]));
      const ln = new Map(lines.map((l) => [l.id, l]));
      const right = conversionRight(auth, c);
      return {
        right, isBoard: isBoard(auth), me: auth.userId,
        lines,
        conversions: convs.map(({ x, req }) => ({
          id: x.id, number: x.number, code: `CV-${x.number}`, status: x.status as ConversionStatus, statusLabel: CONVERSION_STATUS_LABELS[x.status as ConversionStatus],
          from: { id: x.fromLineId, itemNumber: ln.get(x.fromLineId)?.itemNumber ?? '?', description: ln.get(x.fromLineId)?.description ?? '', unit: ln.get(x.fromLineId)?.unit ?? '' },
          to: { id: x.toLineId, itemNumber: ln.get(x.toLineId)?.itemNumber ?? '?', description: ln.get(x.toLineId)?.description ?? '', unit: ln.get(x.toLineId)?.unit ?? '' },
          fromQty4: x.fromQty4, toQty4: x.toQty4, value4: x.value4, fromPrice4: x.fromPrice4, toPrice4: x.toPrice4, commitmentNumber: x.commitmentId ? nes.get(x.commitmentId) ?? null : null,
          reason: x.reason, requestedBy: req, requestedById: x.requestedBy, requestedAt: x.requestedAt, decidedBy: x.decidedBy ? deciders.get(x.decidedBy) ?? null : null, decidedAt: x.decidedAt, decisionNote: x.decisionNote,
        })),
      };
    },
  }),

  defineRoute({
    method: 'POST', url: '/contracts/:id/conversions', summary: 'Conversão de itens (De/Para) pelo mesmo valor: a diretoria aplica na hora; a gestão envia para aprovação da diretoria', tag: 'Contratos', module: 'contratos',
    params: IdParams,
    body: z.object({
      fromLineId: z.string().uuid(), toLineId: z.string().uuid(), toQty: z.number().positive().max(1_000_000_000),
      commitmentId: z.string().uuid().nullable().optional(), reason: z.string().trim().min(5, 'Conte em uma frase o alinhamento com o cliente.').max(500),
      ticketId: z.string().uuid().nullable().optional(),
    }),
    handler: async ({ app, auth, params, body, req, reply }) => app.db.transaction(async (tx) => {
      const c = await loadContract(tx, auth, params.id);
      const right = conversionRight(auth, c);
      if (!right) throw forbidden('Conversão de itens é da diretoria (ou da gestão, com aprovação da diretoria).');
      // um pedido de cada vez por contrato: a numeração CV não repete
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`conv:${c.id}`}))`);
      const { lines } = await itemsView(tx, c.id);
      const from = lines.find((l) => l.id === body.fromLineId), to = lines.find((l) => l.id === body.toLineId);
      if (!from || !to) throw unprocessable('Item que não é deste contrato.');
      const plan = conversionPlan({ toQty4: q4(body.toQty), toPrice4: to.price4, fromPrice4: from.price4 });
      const room = originRoom(from, body.commitmentId ?? null);
      const ok = checkConversion(plan, { lineId: from.id, available4: room.available4, balanceV4: room.balanceV4, unit: from.unit }, to.id);
      if (!ok.ok) throw unprocessable(ok.message);
      const [{ n }] = (await tx.execute<{ n: number }>(sql`select coalesce(max(number), 0)::int + 1 n from contract_line_conversions where contract_id = ${c.id}`)).rows as [{ n: number }];
      const [conv] = await tx.insert(s.contractLineConversions).values({
        tenantId: auth.tenantId, contractId: c.id, number: n, fromLineId: from.id, toLineId: to.id, commitmentId: room.ne?.commitmentId ?? null,
        fromQty4: plan.fromQty4, toQty4: plan.toQty4, value4: plan.value4, fromPrice4: from.price4, toPrice4: to.price4, reason: body.reason, ticketId: body.ticketId ?? null,
        status: 'pendente', requestedBy: auth.userId,
      }).returning();
      if (right === 'aplicar') {
        await applyConversion(tx, auth, c, conv!);
        await tx.update(s.contractLineConversions).set({ decidedBy: auth.userId, decidedAt: new Date() }).where(eq(s.contractLineConversions.id, conv!.id));
      } else {
        await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Conversão CV-${n} pedida à diretoria: ${nQty(plan.fromQty4)} ${from.unit} do item ${from.itemNumber} → ${nQty(plan.toQty4)} ${to.unit} do item ${to.itemNumber}, ${brl4(plan.value4)}. ${body.reason}`);
        await notifyBoard(tx, auth.tenantId, auth.userId, c.id, `Conversão CV-${n} aguarda aprovação`, `${auth.name} pede converter ${brl4(plan.value4)} do item ${from.itemNumber} para o item ${to.itemNumber}. ${body.reason}`, conv!.id);
      }
      await audit(tx, req, { action: right === 'aplicar' ? 'contract.conversion_applied' : 'contract.conversion_requested', entityType: 'contract', entityId: c.id, metadata: { conversionId: conv!.id, number: n, ...body, value4: plan.value4, fromQty4: plan.fromQty4 } });
      reply.code(201);
      return { id: conv!.id, code: `CV-${n}`, status: right === 'aplicar' ? 'aplicada' : 'pendente', value4: plan.value4, fromQty4: plan.fromQty4, toQty4: plan.toQty4 };
    }),
  }),

  defineRoute({
    method: 'POST', url: '/contracts/:id/conversions/:cid/decision', summary: 'Diretoria aprova (aplica) ou recusa a conversão pedida pela gestão', tag: 'Contratos', module: 'contratos',
    params: CParams, body: z.object({ approve: z.boolean(), note: z.string().trim().max(500).optional() }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const c = await loadContract(tx, auth, params.id);
      if (!isBoard(auth)) throw forbidden('Só a diretoria aprova conversão de itens.');
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`conv:${c.id}`}))`);
      const [conv] = await tx.select().from(s.contractLineConversions).where(and(eq(s.contractLineConversions.id, params.cid), eq(s.contractLineConversions.contractId, c.id))).limit(1);
      if (!conv) throw notFound('Conversão não encontrada.');
      if (conv.status !== 'pendente') throw unprocessable('Esta conversão já foi decidida.');
      if (!body.approve && !body.note) throw unprocessable('Conte o motivo da recusa para quem pediu.');
      if (body.approve) await applyConversion(tx, auth, c, conv);
      else await tx.update(s.contractLineConversions).set({ status: 'recusada' }).where(eq(s.contractLineConversions.id, conv.id));
      await tx.update(s.contractLineConversions).set({ decidedBy: auth.userId, decidedAt: new Date(), decisionNote: body.note ?? null }).where(eq(s.contractLineConversions.id, conv.id));
      if (!body.approve) await addEvent(tx, auth.tenantId, c.id, auth.userId, 'empenho', `Conversão CV-${conv.number} recusada pela diretoria: ${body.note}`);
      await notifyUser(tx, auth.tenantId, conv.requestedBy, auth.userId, c.id, `Conversão CV-${conv.number} ${body.approve ? 'aprovada' : 'recusada'}`, body.note ?? (body.approve ? 'Aplicada no Controle de Empenhos.' : ''), `${conv.id}:decisao`);
      await audit(tx, req, { action: body.approve ? 'contract.conversion_approved' : 'contract.conversion_rejected', entityType: 'contract', entityId: c.id, metadata: { conversionId: conv.id, note: body.note ?? null } });
      return { ok: true };
    }),
  }),

  defineRoute({
    method: 'POST', url: '/contracts/:id/conversions/:cid/cancel', summary: 'Quem pediu (ou a diretoria) cancela uma conversão ainda aguardando aprovação', tag: 'Contratos', module: 'contratos',
    params: CParams,
    handler: async ({ app, auth, params, req }) => {
      const c = await loadContract(app.db, auth, params.id);
      const [conv] = await app.db.select().from(s.contractLineConversions).where(and(eq(s.contractLineConversions.id, params.cid), eq(s.contractLineConversions.contractId, c.id))).limit(1);
      if (!conv) throw notFound('Conversão não encontrada.');
      if (conv.status !== 'pendente') throw unprocessable('Só dá para cancelar conversão que ainda aguarda a diretoria.');
      if (conv.requestedBy !== auth.userId && !isBoard(auth)) throw forbidden('Só quem pediu ou a diretoria cancela.');
      await app.db.update(s.contractLineConversions).set({ status: 'cancelada', decidedBy: auth.userId, decidedAt: new Date() }).where(eq(s.contractLineConversions.id, conv.id));
      await audit(app.db, req, { action: 'contract.conversion_cancelled', entityType: 'contract', entityId: c.id, metadata: { conversionId: conv.id } });
      return { ok: true };
    },
  }),
];

