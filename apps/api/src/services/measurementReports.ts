/**
 * Relatório de Medição: monta, a partir do CRM, as propostas enviadas no mês pelas oportunidades de consumo
 * (vinculadas a contrato por medição) da conta e o consolidado dos itens. A prévia e o e-mail usam o mesmo HTML.
 * Oportunidades perdidas ficam de fora. Data de envio da proposta: primeiro envio registrado (e-mail ou WhatsApp);
 * sem registro, a data da proposta anexada quando a situação já é enviada/aceita.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  consolidateItems, DEFAULT_MEASUREMENT_TEXTS, measurementEmailHtml, measurementEmailText, monthLabel, monthRange, officialPeriod,
  type ConsolidatedItem, type MeasurementProposal, type MeasurementTables, type MeasurementTexts,
} from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { sendEmail } from './email';
import { controlDataMany, linePriceAt, recurringFranchises } from './commitmentControl';
import { itemKindOf } from '@isp/domain';

/** Auditoria dos mensais no fechamento: a quantidade do mês pode subir ou descer em relação à franquia (com motivo). */
export type RecurringAdjust = Record<string, { qtyMilli: number; reason: string }>;
export type RecurringAudit = { key: string; description: string; itemNumber: string | null; unit: string | null; franchiseMilli: number; qtyMilli: number; unitCents: number; totalCents: number; reason: string | null };
export type ReportData = { referenceMonth: string; texts: MeasurementTexts; proposals: MeasurementProposal[]; items: ConsolidatedItem[]; partial: boolean; tables?: MeasurementTables | null; recurring?: RecurringAudit[]; recurringAdjust?: RecurringAdjust };

export async function settingsOf(db: DbOrTx, tenantId: string, contactId: string) {
  const [r] = await db.select().from(s.measurementReportSettings).where(and(eq(s.measurementReportSettings.tenantId, tenantId), eq(s.measurementReportSettings.contactId, contactId)));
  return { enabled: r?.enabled ?? false, includeRecurring: r?.includeRecurring ?? true, dueDay: r?.dueDay ?? 5, toAddress: r?.toAddress ?? '', ccAddress: r?.ccAddress ?? '', texts: { ...DEFAULT_MEASUREMENT_TEXTS, ...(r?.texts ?? {}) } };
}

/** Propostas e itens do mês (ao vivo). `excluded` = oportunidades desmarcadas no rascunho. */
export async function buildReport(db: DbOrTx, tenantId: string, contactId: string, referenceMonth: string, texts: MeasurementTexts, today: string, excluded: string[] = [], includeRecurring = false, adjust: RecurringAdjust = {}): Promise<ReportData> {
  const { from, to } = monthRange(referenceMonth);
  // oportunidades de consumo da conta no mês: ligadas a um contrato de medição (ou do tipo consumo de contrato). A data é o
  // envio da proposta; sem envio, a data em que foi ganha ou criada. Proposta enviada não é mais exigida (11/12/2026)
  const rows = (await db.execute<{ id: string; code: number; proposal_number: string | null; title: string; value_cents: string | null; contract_id: string | null; contract_code: number | null; sent_on: string | null }>(sql`
    select x.* from (
      select o.id, o.code, o.proposal_number, o.title, coalesce(o.measurement_cents, o.value_cents) value_cents,
        coalesce(o.measurement_contract_id, (select ol.contract_id from contract_opportunity_lines ol where ol.opportunity_id = o.id limit 1)) contract_id,
        null::int contract_code,
        coalesce(
          (select min((e.occurred_at at time zone t.timezone)::date) from opportunity_events e where e.opportunity_id = o.id and ((e.type = 'email_sent' and e.payload->>'kind' = 'proposta') or e.type = 'whatsapp_sent')),
          case when o.proposal_status in ('enviada', 'aceita') then (select max((a.created_at at time zone t.timezone)::date) from opportunity_attachments a where a.opportunity_id = o.id and a.kind = 'proposta' and a.deleted_at is null) end,
          (o.won_at at time zone t.timezone)::date,
          (o.created_at at time zone t.timezone)::date
        )::text sent_on
      from opportunities o
      join tenants t on t.id = o.tenant_id
      where o.tenant_id = ${tenantId} and o.contact_id = ${contactId} and o.deleted_at is null and o.stage <> 'perdida'
        and (o.measurement_contract_id is not null or o.sale_kind = 'consumo_contrato' or exists (select 1 from contract_opportunity_lines ol where ol.opportunity_id = o.id))
    ) x where x.sent_on between ${from} and ${to}`)).rows;
  const ctrCodes = new Map((rows.some((r) => r.contract_id) ? await db.select({ id: s.contracts.id, code: s.contracts.code }).from(s.contracts).where(inArray(s.contracts.id, [...new Set(rows.map((r) => r.contract_id).filter((x): x is string => !!x))])) : []).map((c) => [c.id, c.code]));
  for (const r of rows) r.contract_code = r.contract_id ? ctrCodes.get(r.contract_id) ?? null : null;
  const ids = rows.map((r) => r.id);
  const atts = ids.length ? await db.select({ id: s.opportunityAttachments.id, opportunityId: s.opportunityAttachments.opportunityId, filename: s.opportunityAttachments.filename, sizeBytes: s.opportunityAttachments.sizeBytes, createdAt: s.opportunityAttachments.createdAt })
    .from(s.opportunityAttachments).where(and(inArray(s.opportunityAttachments.opportunityId, ids), eq(s.opportunityAttachments.kind, 'proposta'), isNull(s.opportunityAttachments.deletedAt))) : [];
  const lastAtt = new Map<string, (typeof atts)[number]>();
  for (const a of atts) { const cur = lastAtt.get(a.opportunityId); if (!cur || a.createdAt > cur.createdAt) lastAtt.set(a.opportunityId, a); }
  const proposals: MeasurementProposal[] = rows.map((r) => {
    const a = lastAtt.get(r.id);
    return { opportunityId: r.id, code: Number(r.code), number: r.proposal_number, title: r.title, sentOn: r.sent_on!, valueCents: Number(r.value_cents ?? 0), attachment: a ? { id: a.id, filename: a.filename, sizeBytes: a.sizeBytes } : null, contractNumber: r.contract_code ? `CT-${r.contract_code}` : '—', included: !excluded.includes(r.id) };
  }).sort((x, y) => x.sentOn.localeCompare(y.sentOn) || x.code - y.code);
  const inc = proposals.filter((p) => p.included).map((p) => p.opportunityId);
  const lines = inc.length ? await db.select().from(s.opportunityItems).where(inArray(s.opportunityItems.opportunityId, inc)) : [];
  // itens do(s) contrato(s) para numerar (ITEM) pela posição no contrato
  const contractIds = [...new Set(rows.filter((r) => inc.includes(r.id)).map((r) => r.contract_id).filter((x): x is string => !!x))];
  const cItems: { description: string; number?: string | null; unit?: string | null }[] = contractIds.length
    ? (await db.select({ description: s.contractLines.description, number: s.contractLines.itemNumber, unit: s.contractLines.unit }).from(s.contractLines).where(inArray(s.contractLines.contractId, contractIds)).orderBy(s.contractLines.position)) : [];
  for (const cid of contractIds) {
    const [v] = (await db.execute<{ items: { description: string }[] }>(sql`select v.items from contract_versions v join contracts c on c.id = v.contract_id and c.current_version = v.version where c.id = ${cid}`)).rows;
    cItems.push(...(v?.items ?? []));
  }
  const measured = lines.map((l) => ({ description: l.description, unit: l.unit, qtyMilli: Number(l.qtyMilli), unitCents: Number(l.unitCents), totalCents: Math.round((Number(l.qtyMilli) * Number(l.unitCents)) / 1000) - Number(l.discountCents) + Number(l.surchargeCents) }));
  const recurring = includeRecurring ? await recurringOfMonth(db, tenantId, contactId, referenceMonth, from, to) : { lines: [], numbering: [] };
  // auditoria dos mensais: quantidade do mês ajustada no fechamento (ampliação ou redução), com motivo
  const audit: RecurringAudit[] = recurring.lines.map((l, i) => {
    const a = adjust[l.key];
    const qtyMilli = a ? Math.max(0, a.qtyMilli) : l.qtyMilli;
    return { key: l.key, description: l.description, itemNumber: recurring.numbering[i]?.number ?? null, unit: recurring.numbering[i]?.unit ?? null, franchiseMilli: l.qtyMilli, qtyMilli, unitCents: l.unitCents,
      totalCents: a ? Math.round((qtyMilli * l.unitCents) / 1000) : l.totalCents, reason: a && qtyMilli !== l.qtyMilli ? a.reason : null };
  });
  const monthly = audit.filter((x) => x.qtyMilli > 0).map((x) => ({ description: x.description, unit: 'un', qtyMilli: x.qtyMilli, unitCents: x.unitCents, totalCents: x.totalCents }));
  const monthlyNumbering = audit.map((x, i) => recurring.numbering[i]!).filter((_, i) => audit[i]!.qtyMilli > 0);
  const items = consolidateItems([...measured, ...monthly], [...cItems, ...monthlyNumbering]);
  const kept = Object.fromEntries(Object.entries(adjust).filter(([k]) => audit.some((x) => x.key === k)));
  return { referenceMonth, texts, proposals, items, partial: today <= to, recurring: audit, recurringAdjust: kept };
}

/**
 * Mensalidades do mês: itens recorrentes dos contratos da conta vigentes no mês, pela franquia mensal × preço vigente
 * (com reajuste). Contrato sem controle de itens usa os produtos recorrentes da versão atual.
 */
async function recurringOfMonth(db: DbOrTx, tenantId: string, contactId: string, month: string, from: string, to: string) {
  const ctrs = (await db.execute<{ id: string; items: s.ContractItem[] | null; term_months: number | null }>(sql`
    select c.id, v.items, v.term_months from contracts c join contract_versions v on v.contract_id = c.id and v.version = c.current_version
    where c.tenant_id = ${tenantId} and c.contact_id = ${contactId} and c.stage <> 'arquivado'
      and coalesce((select min(v0.start_at) from contract_versions v0 where v0.contract_id = c.id), v.start_at, ${to}::date) <= ${to}::date and (v.end_at is null or v.end_at >= ${from}::date)`)).rows;
  const data = await controlDataMany(db, ctrs.map((c) => c.id));
  const out: { key: string; description: string; unit: string; qtyMilli: number; unitCents: number; totalCents: number }[] = [];
  const numbering: { description: string; number?: string | null; unit?: string | null }[] = [];
  for (const c of ctrs) {
    const d = data.get(c.id);
    // franquia mensal; sem ela informada, o contratado dividido pelos meses de vigência
    const fr = recurringFranchises(d?.raw.lines ?? [], c.items, c.term_months);
    const ls = (d?.raw.lines ?? []).filter((l) => fr.has(l.id)).map((l) => ({ l, m: fr.get(l.id)! }));
    if (d && d.raw.lines.length) {
      for (const { l, m } of ls) {
        const price4 = linePriceAt(d, l.id, month);
        // valor = quantidade mensal × preço unitário (sem multiplicar pela vigência)
        out.push({ key: l.id, description: l.description, unit: 'un', qtyMilli: Math.round(m / 10), unitCents: Math.round(price4 / 100), totalCents: Math.round((m * price4) / 1_000_000) });
        numbering.push({ description: l.description, number: l.itemNumber, unit: l.unit });
      }
      continue;
    }
    for (const [idx, i] of (c.items ?? []).entries()) {
      if (itemKindOf(i) !== 'recorrente' || !(i.qty > 0)) continue;
      out.push({ key: `${c.id}:${idx}`, description: i.description, unit: 'un', qtyMilli: Math.round(i.qty * 1000), unitCents: Math.round(i.unitCents), totalCents: Math.round(i.qty * i.unitCents) });
      numbering.push({ description: i.description, number: i.itemNumber ?? null, unit: i.unit ?? null });
    }
  }
  return { lines: out, numbering };
}

export const subjectOf = (contactName: string, referenceMonth: string) => `Relatório de Medição · ${contactName} · ${monthLabel(referenceMonth)}`;
export const renderReport = (d: ReportData) => ({ html: measurementEmailHtml(d), text: measurementEmailText(d) });

/** Cria (ou atualiza, se ainda rascunho) o relatório oficial do mês fechado. */
export async function upsertDraft(db: DbOrTx, tenantId: string, contactId: string, referenceMonth: string, dueOn: string, today: string, actorId: string | null) {
  const cfg = await settingsOf(db, tenantId, contactId);
  const [cur] = await db.select().from(s.measurementReports).where(and(eq(s.measurementReports.tenantId, tenantId), eq(s.measurementReports.contactId, contactId), eq(s.measurementReports.referenceMonth, referenceMonth)));
  if (cur?.status === 'enviado') return cur;
  const prev = (cur?.data ?? {}) as Partial<ReportData>;
  const excluded = (prev.proposals ?? []).filter((p) => !p.included).map((p) => p.opportunityId);
  const data: ReportData = { ...(await buildReport(db, tenantId, contactId, referenceMonth, (prev.texts as MeasurementTexts) ?? cfg.texts, today, excluded, cfg.includeRecurring, prev.recurringAdjust ?? {})), tables: prev.tables ?? null };
  const [c] = await db.select({ name: s.contacts.name }).from(s.contacts).where(eq(s.contacts.id, contactId));
  const values = { data: data as unknown as Record<string, unknown>, subject: cur?.subject ?? subjectOf(c?.name ?? '', referenceMonth), generatedAt: new Date(), generatedBy: actorId, dueOn };
  if (cur) { const [r] = await db.update(s.measurementReports).set(values).where(eq(s.measurementReports.id, cur.id)).returning(); return r!; }
  const [r] = await db.insert(s.measurementReports).values({ tenantId, contactId, referenceMonth, ...values }).onConflictDoNothing().returning();
  return r ?? (await db.select().from(s.measurementReports).where(and(eq(s.measurementReports.tenantId, tenantId), eq(s.measurementReports.contactId, contactId), eq(s.measurementReports.referenceMonth, referenceMonth))))[0]!;
}

/** Rotina diária: em cada conta com envio obrigatório, o rascunho do mês fechado existe a partir do dia 1. */
export async function runMeasurementDrafts(db: DbOrTx, tenantId: string, today: string) {
  const list = await db.select().from(s.measurementReportSettings).where(and(eq(s.measurementReportSettings.tenantId, tenantId), eq(s.measurementReportSettings.enabled, true)));
  let n = 0;
  for (const st of list) {
    const p = officialPeriod(today, st.dueDay);
    const r = await upsertDraft(db, tenantId, st.contactId, p.referenceMonth, p.dueOn, today, null);
    if (r.status === 'rascunho') n++;
  }
  return { rascunhos: n };
}

/** Envia o relatório (e-mail com o HTML + PDFs das propostas incluídas) e congela o conteúdo. */
export async function sendReport(db: DbOrTx, tenantId: string, reportId: string, actorId: string, replyTo: string | null, to: string, cc: string | null) {
  const [r] = await db.select().from(s.measurementReports).where(and(eq(s.measurementReports.id, reportId), eq(s.measurementReports.tenantId, tenantId)));
  if (!r) return { ok: false as const, error: 'Relatório não encontrado.' };
  if (r.status === 'enviado') return { ok: false as const, error: 'Este relatório já foi enviado.' };
  const d = r.data as unknown as ReportData;
  const attIds = d.proposals.filter((p) => p.included && p.attachment).map((p) => p.attachment!.id);
  const files = attIds.length ? await db.select({ filename: s.opportunityAttachments.filename, data: s.opportunityAttachments.data, mime: s.opportunityAttachments.mime }).from(s.opportunityAttachments).where(inArray(s.opportunityAttachments.id, attIds)) : [];
  const { html, text } = renderReport(d);
  const res = await sendEmail(db, { tenantId, kind: 'relatorio_medicao', to, cc, subject: r.subject, text, html, attachments: files.map((f) => ({ filename: f.filename, content: f.data, contentType: f.mime })), createdBy: actorId, replyTo });
  if (!res.ok) { await db.update(s.measurementReports).set({ error: res.error }).where(eq(s.measurementReports.id, r.id)); return { ok: false as const, error: res.error }; }
  await db.update(s.measurementReports).set({ status: 'enviado', sentAt: new Date(), sentBy: actorId, sentTo: to, sentCc: cc, emailMessageId: res.id ?? null, error: null }).where(eq(s.measurementReports.id, r.id));
  return { ok: true as const };
}
