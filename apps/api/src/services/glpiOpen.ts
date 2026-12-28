/**
 * Abertura de chamado no GLPI de qualquer origem (06/12/2026):
 * - oportunidade (como antes), conta (aba Atendimento/OS), orçamento (pagamento de um lançamento, com modelo) ou interno;
 * - sem entidade de cliente = chamado interno, aberto na entidade da própria empresa (configurada na integração; padrão 0);
 * - anexos enviados ao GLPI (arquivos da tela e/ou documentos do lançamento do orçamento).
 * Quem pode: a mesma visibilidade da origem (oportunidade, conta, centro de custo do orçamento); interno, qualquer usuário.
 */
import { todayVars } from './dateVars';
import { and, desc, eq, inArray, isNull, notInArray } from 'drizzle-orm';
import { DEFAULT_PAYMENT_TEMPLATE, GLPI_ATTACHMENT_MAX_BYTES, GLPI_ATTACHMENT_MAX_FILES, glpiStatusLabel, glpiTicketErrors } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import type { AuthContext } from '../http/context';
import { AppError, notFound, unprocessable } from '../http/errors';
import { loadOpportunity } from './opportunities';
import { level } from './scope';
import { GLPI_SLA_HOURS, GlpiError, glpiConfig, glpiCreateTicket, glpiSlaTaskTitle, glpiUploadDocuments, type GlpiCfg, type GlpiUploadFile } from './glpi';
import { GLPI_UPLOAD_MAX_FILES, discardUploads, takeUploads } from './glpiUploads';
import { loadLine } from '../routes/budgetCentral';
import { fileOf } from './budgetEvidence';

export const ENTITY_SYSTEM = 'glpi_entidade';
export type GlpiOrigin = { kind: 'oportunidade'; id: string } | { kind: 'conta'; id: string } | { kind: 'orcamento'; id: string; payableId?: string | null } | { kind: 'interno' };
export type GlpiFile = GlpiUploadFile & { budgetDocumentId?: string | null; uploadId?: string };
/** Até este total, os anexos vão junto com a abertura; acima, seguem em segundo plano (a tela mostra "enviando"). */
const SYNC_BYTES = 20 * 1024 * 1024;

const brl = (c: number | null | undefined) => (c == null ? null : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const dateBr = (d: string | null | undefined) => (d ? d.split('-').reverse().join('/') : null);

export async function viaGlpi<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if (e instanceof GlpiError) throw new AppError(e.status === 404 ? 404 : 502, 'Falha no GLPI', e.message);
    throw e;
  }
}

async function contactFor(db: DbOrTx, auth: AuthContext, id: string) {
  if (level(auth, 'clientes') === 'nenhum') throw notFound('Conta não encontrada.');
  const [c] = await db.select({ id: s.contacts.id, name: s.contacts.name }).from(s.contacts).where(and(eq(s.contacts.id, id), eq(s.contacts.tenantId, auth.tenantId), isNull(s.contacts.deletedAt))).limit(1);
  if (!c) throw notFound('Conta não encontrada.');
  return c;
}

/** Contexto da origem: visibilidade conferida, vínculos e as variáveis dos modelos de chamado. */
export async function glpiContext(db: DbOrTx, auth: AuthContext, origin: GlpiOrigin) {
  const [me] = await db.select({ name: s.users.name, email: s.users.email }).from(s.users).where(eq(s.users.id, auth.userId)).limit(1);
  const vars: Record<string, string | null> = { solicitante: me?.name ?? null, ...(await todayVars(db, auth.tenantId, auth.timezone ?? 'America/Sao_Paulo')) };
  let opportunityId: string | null = null, contactId: string | null = null, customerId: string | null = null, budgetLineId: string | null = null, budgetPayableId: string | null = null;
  let footer = '';
  let docs: { id: string; kind: string; name: string; size: number }[] = [];
  if (origin.kind === 'oportunidade') {
    const opp = await loadOpportunity(db, auth, origin.id);
    opportunityId = opp.id; contactId = opp.contactId; customerId = opp.customerId;
    vars.conta = opp.contactName; vars.oportunidade = `OP-${opp.code} · ${opp.title}`;
    footer = `na oportunidade OP-${opp.code} · ${opp.contactName}`;
  } else if (origin.kind === 'conta') {
    const c = await contactFor(db, auth, origin.id);
    contactId = c.id; vars.conta = c.name; footer = `na conta ${c.name}`;
    const [cu] = await db.select({ id: s.customers.id }).from(s.customers).where(and(eq(s.customers.tenantId, auth.tenantId), eq(s.customers.contactId, c.id))).limit(1).catch(() => []);
    customerId = cu?.id ?? null;
  } else if (origin.kind === 'orcamento') {
    if (level(auth, 'orcamento') === 'nenhum') throw notFound('Lançamento não encontrado.');
    const { l, c } = await loadLine(db, auth, origin.id);
    budgetLineId = l.id;
    const [acc] = await db.select({ code: s.budgetAccounts.code, name: s.budgetAccounts.name }).from(s.budgetAccounts).where(eq(s.budgetAccounts.id, l.accountId)).limit(1);
    const payables = await db.select().from(s.budgetPayables).where(and(eq(s.budgetPayables.lineId, l.id), eq(s.budgetPayables.status, 'aberto'))).orderBy(s.budgetPayables.dueOn);
    const p = origin.payableId ? payables.find((x) => x.id === origin.payableId) : payables[0];
    if (origin.payableId && !p) throw notFound('Título (conta a pagar) não encontrado neste lançamento.');
    budgetPayableId = p?.id ?? null;
    const supId = p?.supplierId ?? l.supplierId;
    const [sup] = supId ? await db.select({ name: s.suppliers.name, document: s.suppliers.document }).from(s.suppliers).where(eq(s.suppliers.id, supId)).limit(1) : [];
    Object.assign(vars, {
      lancamento: l.code, descricao: l.what, centro_custo: `${c.code} · ${c.name}`, conta_orcamentaria: acc ? `${acc.code} · ${acc.name}` : null,
      fornecedor: sup?.name ?? null, documento_fornecedor: sup?.document ?? null,
      valor: brl(p?.amountCents ?? l.contractedCents ?? l.approvedCents ?? l.amountCents), vencimento: dateBr(p?.dueOn), nota_fiscal: p?.invoiceNumber ?? null,
      parcela: p ? `${p.installment}/${p.installments}` : null, competencia: p?.competence ?? l.month, valor_aprovado: brl(l.approvedCents),
    });
    footer = `no orçamento, lançamento ${l.code ?? l.id}`;
    docs = await db.select({ id: s.budgetDocuments.id, kind: s.budgetDocuments.kind, name: s.budgetDocuments.name, size: s.budgetDocuments.size }).from(s.budgetDocuments).where(and(eq(s.budgetDocuments.lineId, l.id), notInArray(s.budgetDocuments.status, ['substituida', 'recusada', 'excecao']), isNull(s.budgetDocuments.deletedAt)));
  } else {
    footer = 'como chamado interno';
  }
  // entidade do cliente já usada antes (conta ou oportunidade)
  let linked: { id: number; name: string | null } | null = null;
  if (customerId) {
    const [x] = await db.select().from(s.customerExternalIds).where(and(eq(s.customerExternalIds.tenantId, auth.tenantId), eq(s.customerExternalIds.customerId, customerId), eq(s.customerExternalIds.system, ENTITY_SYSTEM))).limit(1);
    if (x) {
      const [last] = await db.select({ name: s.glpiTickets.entityName }).from(s.glpiTickets).where(and(eq(s.glpiTickets.tenantId, auth.tenantId), eq(s.glpiTickets.entityId, Number(x.externalId)))).orderBy(desc(s.glpiTickets.createdAt)).limit(1);
      linked = { id: Number(x.externalId), name: last?.name ?? null };
    }
  }
  return { opportunityId, contactId, customerId, budgetLineId, budgetPayableId, vars, footer, docs, linked, me };
}

/** Modelos de chamado ativos; a primeira consulta cria o "Pagamento de orçamento" padrão. */
export async function glpiTemplates(db: DbOrTx, tenantId: string, purpose?: 'pagamento' | 'geral') {
  const all = await db.select().from(s.glpiTicketTemplates).where(eq(s.glpiTicketTemplates.tenantId, tenantId)).orderBy(s.glpiTicketTemplates.name);
  if (!all.some((t) => t.purpose === 'pagamento')) {
    const [d] = await db.insert(s.glpiTicketTemplates).values({ tenantId, ...DEFAULT_PAYMENT_TEMPLATE }).returning();
    all.push(d!);
  }
  return all.filter((t) => t.active && (!purpose || t.purpose === purpose || t.purpose === 'geral'));
}

export type OpenInput = {
  origin: GlpiOrigin;
  /** null/ausente = chamado interno (entidade da própria empresa) */
  entityId?: number | null; entityName?: string | null;
  categoryId?: number | null; categoryName?: string | null; groupId?: number | null; groupName?: string | null;
  type: number; urgency: number; title: string; content: string; templateId?: string | null;
  rememberEntity?: boolean;
  /** marcado "Para faturamento" na abertura (só chamado de conta ou de oportunidade de cliente) */
  billable?: boolean;
  files?: { name: string; mime: string; base64: string }[];
  budgetDocumentIds?: string[];
  /** arquivos já enviados em partes (POST /glpi/uploads) */
  uploadIds?: string[];
};

export async function openGlpiTicket(db: DbOrTx, auth: AuthContext, input: OpenInput, cfg?: GlpiCfg) {
  const ctx = await glpiContext(db, auth, input.origin);
  const c = cfg ?? await glpiConfig(db, auth.tenantId);
  const internal = input.entityId == null;
  const entityId = internal ? c.internalEntityId ?? 0 : input.entityId!;
  const entityName = internal ? 'Interno (própria empresa)' : input.entityName ?? null;
  const errs = glpiTicketErrors({ ...input, entityId });
  if (errs.length) throw unprocessable(errs[0]!.message, errs);
  // arquivos: os enviados agora e os documentos escolhidos do lançamento do orçamento
  const files: GlpiFile[] = (input.files ?? []).map((f) => { const data = Buffer.from(f.base64, 'base64'); return { name: f.name.slice(0, 200), mime: f.mime || 'application/octet-stream', data, size: data.length }; });
  const ups = await takeUploads(db, auth, input.uploadIds ?? []);
  for (const u of ups) files.push({ name: u.name, mime: u.mime, path: u.path, size: u.size, uploadId: u.id });
  if (input.budgetDocumentIds?.length) {
    if (!ctx.budgetLineId) throw unprocessable('Documentos do orçamento só em chamado aberto pelo orçamento.');
    const docs = await db.select().from(s.budgetDocuments).where(and(eq(s.budgetDocuments.lineId, ctx.budgetLineId), inArray(s.budgetDocuments.id, input.budgetDocumentIds), isNull(s.budgetDocuments.deletedAt)));
    for (const d of docs) { const raw = await fileOf(db, d); if (!raw) continue; const data = Buffer.from(raw); files.push({ name: d.name, mime: d.mime, data, size: data.length, budgetDocumentId: d.id }); }
  }
  if (files.length > GLPI_UPLOAD_MAX_FILES) throw unprocessable(`No máximo ${GLPI_UPLOAD_MAX_FILES} anexos por chamado.`);
  // anexo em base64 no corpo (legado, telas antigas): continua limitado; arquivo grande vai em partes (uploadIds)
  const big = files.find((f) => f.data && !f.budgetDocumentId && f.size > GLPI_ATTACHMENT_MAX_BYTES);
  if (big) throw unprocessable(`O arquivo “${big.name}” passa de ${GLPI_ATTACHMENT_MAX_BYTES / 1024 / 1024} MB: envie pela tela (em partes).`);
  void GLPI_ATTACHMENT_MAX_FILES;
  const origin = input.origin.kind;
  const content = `${input.content}\n\n—\nAberto no RevOps por ${ctx.me?.name ?? 'usuário'} (${ctx.me?.email ?? ''}) ${ctx.footer}.`;
  const created = await viaGlpi(() => glpiCreateTicket(c, { title: input.title, content, author: ctx.me?.name ?? 'usuário', type: input.type, urgency: input.urgency, entityId, categoryId: input.categoryId, groupId: input.groupId }));
  const total = files.reduce((a, f) => a + f.size, 0);
  const background = total > SYNC_BYTES;
  const uploads = files.length && !background ? await glpiUploadDocuments(c, created.id, entityId, files) : files.map((f) => ({ name: f.name, id: null as number | null, error: null as string | null }));
  const row = await (db as typeof db & { transaction: <T>(f: (tx: DbOrTx) => Promise<T>) => Promise<T> }).transaction(async (tx) => {
    const [r] = await tx.insert(s.glpiTickets).values({
      tenantId: auth.tenantId, opportunityId: ctx.opportunityId, customerId: ctx.customerId, contactId: ctx.contactId, origin, budgetLineId: ctx.budgetLineId, budgetPayableId: ctx.budgetPayableId,
      templateId: input.templateId ?? null, internal, glpiId: created.id, entityId, entityName,
      categoryId: input.categoryId ?? null, categoryName: input.categoryName ?? null, groupId: created.groupWarning ? null : input.groupId ?? null, groupName: created.groupWarning ? null : input.groupName ?? null,
      type: input.type, urgency: input.urgency, title: input.title, status: 1, statusName: glpiStatusLabel(1), openedBy: auth.userId,
      ...(input.billable && !internal && (ctx.contactId || ctx.opportunityId) ? { billable: true, billableBy: auth.userId, billableAt: new Date() } : {}),
    }).returning();
    await tx.insert(s.glpiTicketEvents).values({ tenantId: auth.tenantId, ticketId: r!.id, kind: 'Abertura', externalId: `Abertura:${created.id}`, direction: 'saida', author: null, text: input.content, occurredAt: new Date(Math.floor(Date.now() / 1000) * 1000), actorId: auth.userId });
    if (uploads.length) await tx.insert(s.glpiTicketAttachments).values(uploads.map((u, i) => ({ tenantId: auth.tenantId, ticketId: r!.id, name: u.name, mime: files[i]!.mime, size: files[i]!.size, budgetDocumentId: files[i]!.budgetDocumentId ?? null, glpiDocumentId: u.id, error: u.error, status: background ? 'enviando' : u.error ? 'erro' : 'enviado', createdBy: auth.userId })));
    if (ups.length) await tx.update(s.glpiUploads).set({ ticketId: r!.id }).where(inArray(s.glpiUploads.id, ups.map((u) => u.id)));
    // tarefa de acompanhamento com SLA de 48h (concluída sozinha quando o chamado é solucionado)
    let ownerId = auth.userId;
    if (ctx.opportunityId) { const [o] = await tx.select({ ownerId: s.opportunities.ownerId, code: s.opportunities.code }).from(s.opportunities).where(eq(s.opportunities.id, ctx.opportunityId)).limit(1); ownerId = o?.ownerId ?? auth.userId; }
    const where = ctx.opportunityId ? 'na aba Chamados da oportunidade' : origin === 'conta' ? 'na aba Atendimento/OS da conta' : origin === 'orcamento' ? 'no lançamento do orçamento (aba Financeiro)' : 'em Chamados internos';
    const [task] = await tx.insert(s.activities).values({
      tenantId: auth.tenantId, type: 'tarefa', title: glpiSlaTaskTitle(created.id, input.title), priority: input.urgency >= 4 ? 'alta' : 'media',
      notes: `SLA de 48h para o chamado GLPI #${created.id}${input.groupName ? ` (grupo ${input.groupName})` : ''}. Acompanhe ${where}.`,
      dueAt: new Date(Date.now() + GLPI_SLA_HOURS * 3_600_000), ownerId, opportunityId: ctx.opportunityId, contactId: ctx.contactId, createdBy: auth.userId,
    }).returning({ id: s.activities.id });
    await tx.insert(s.activityEvents).values({ tenantId: auth.tenantId, activityId: task!.id, type: 'created', actorId: auth.userId, payload: { glpiId: created.id, slaHours: GLPI_SLA_HOURS } });
    if (ctx.opportunityId) await tx.insert(s.opportunityEvents).values({ tenantId: auth.tenantId, opportunityId: ctx.opportunityId, type: 'glpi_ticket_opened', actorId: auth.userId, toValue: `#${created.id}`, reason: input.title.slice(0, 500), payload: { glpiId: created.id, entityId, entityName, internal }, sourceSystem: 'crm' });
    if (ctx.budgetLineId) {
      const [l] = await tx.select({ code: s.budgetLines.code, costCenterId: s.budgetLines.costCenterId }).from(s.budgetLines).where(eq(s.budgetLines.id, ctx.budgetLineId)).limit(1);
      await tx.insert(s.budgetEvents).values({ tenantId: auth.tenantId, costCenterId: l!.costCenterId, entity: 'item', entityId: ctx.budgetLineId, action: 'chamado_pagamento', summary: `${l!.code ?? 'Lançamento'}: chamado GLPI #${created.id} aberto para pagamento`, data: { glpiId: created.id, payableId: ctx.budgetPayableId }, actorId: auth.userId });
    }
    if (!internal && input.rememberEntity !== false && ctx.customerId) {
      await tx.delete(s.customerExternalIds).where(and(eq(s.customerExternalIds.tenantId, auth.tenantId), eq(s.customerExternalIds.customerId, ctx.customerId), eq(s.customerExternalIds.system, ENTITY_SYSTEM)));
      await tx.insert(s.customerExternalIds).values({ tenantId: auth.tenantId, customerId: ctx.customerId, system: ENTITY_SYSTEM, externalId: String(entityId) }).onConflictDoNothing();
    }
    return r!;
  });
  if (background) {
    // arquivos grandes: seguem do disco para o GLPI depois da resposta; cada anexo fica "enviando" até terminar
    void sendInBackground(db, c, row.id, created.id, entityId, files).catch(() => null);
  } else if (ups.length) await discardUploads(db, ups);
  const failed = uploads.filter((u) => u.error);
  const warnings = [created.groupWarning ? `Chamado aberto, mas o grupo não foi atribuído: ${created.groupWarning}` : null, failed.length ? `${failed.length} anexo(s) não foram para o GLPI: ${failed[0]!.error}` : null].filter(Boolean) as string[];
  return { id: row.id, glpiId: created.id, slaHours: GLPI_SLA_HOURS, internal, attachments: uploads.length - failed.length, sending: background ? files.length : 0, warning: warnings.join(' ') || null, ctx };
}

async function sendInBackground(db: DbOrTx, c: GlpiCfg, ticketId: string, glpiId: number, entityId: number, files: GlpiFile[]) {
  const res = await glpiUploadDocuments(c, glpiId, entityId, files);
  const rows = await db.select({ id: s.glpiTicketAttachments.id, name: s.glpiTicketAttachments.name }).from(s.glpiTicketAttachments).where(eq(s.glpiTicketAttachments.ticketId, ticketId));
  const taken = new Set<string>();
  for (const r of res) {
    const row = rows.find((x) => x.name === r.name && !taken.has(x.id));
    if (row) taken.add(row.id);
    if (row) await db.update(s.glpiTicketAttachments).set({ glpiDocumentId: r.id, error: r.error, status: r.error ? 'erro' : 'enviado' }).where(eq(s.glpiTicketAttachments.id, row.id));
  }
  const used = await db.select({ id: s.glpiUploads.id, path: s.glpiUploads.path }).from(s.glpiUploads).where(eq(s.glpiUploads.ticketId, ticketId));
  await discardUploads(db, used);
}

/** Visibilidade de um chamado já aberto: a da origem (oportunidade, conta, orçamento); interno, quem abriu ou a gestão. */
export async function assertTicketAccess(db: DbOrTx, auth: AuthContext, t: typeof s.glpiTickets.$inferSelect) {
  if (t.opportunityId) return void (await loadOpportunity(db, auth, t.opportunityId));
  if (t.budgetLineId) return void (await loadLine(db, auth, t.budgetLineId));
  if (t.contactId) return void (await contactFor(db, auth, t.contactId));
  const manager = auth.profiles.some((p) => ['administrador', 'diretoria', 'gerencia'].includes(p));
  if (t.openedBy !== auth.userId && !manager) throw notFound('Chamado não encontrado.');
}
