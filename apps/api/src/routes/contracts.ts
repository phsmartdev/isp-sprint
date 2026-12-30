/** Gestão de Contratos: cadastro (a partir da oportunidade), edição versionada, validação, funil, painel, calendário e relatórios. */
import { zenithAutoSync } from '../services/zenithSync';
import { requireAction } from '../services/modules';
import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import {
  natureOf, BILLING_TYPES, BILLING_TYPE_LABELS, CONTRACT_KINDS, CONTRACT_STAGES, CONTRACT_STAGE_LABELS, CONTRACT_TABS, DASHBOARD_SECTIONS, DEFAULT_CONTRACT_SETTINGS, LEGAL_REGIMES, ALERT_LABELS, PROFILE_KEYS,
  SEGMENT_LABELS, addDays, annualValueCents, backlogCents, concentration, daysBetween, revenueAtRisk, endFromTerm, ledgerTotals, nextAnniversary, recurringBilledInPeriod, HEALTH_STATES, adjustmentsDue, contractHealth, contractPerformance, expiringPlan, healthSummary, pareto, renewalState, type AlertKind, type Segment,
  SECTOR_KEY, CONTRACT_ITEM_KINDS, itemKindOf, contractItemFromOpportunity, contractValuesFromItems, reportTermsIssues, type ReportTerms,
  CONTRACT_COMM_TYPES, NOTICE_CHANNELS, dashboardFor, normalizeContractComm, isMeasured } from '@isp/domain';
import { deliveryErrors, DELIVERY_MAX_COLUMNS, DELIVERY_MAX_ROWS } from '@isp/domain';
import { ZenithBody, syncZenithSlas } from './zenith';
import { EMPTY_ZENITH, CONTRACT_SERVICE_TYPES, needsZenith } from '@isp/domain';
import { reportOnboarding } from '../services/contractReports';
import { defineRoute, IdParams } from '../http/route';
import { AppError, forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import * as s from '../db/schema';
import { accountCounts, contractMoney, controlData, controlState } from '../services/commitmentControl';
import { groupBy } from '../services/group';
import type { DbOrTx } from '../db/client';
import { handoffContractToCs } from '../services/customerSuccess';
import { usersWithModule } from '../services/moduleAccess';
import { audit } from '../services/audit';
import { level } from '../services/scope';
import { oppVisibility } from '../services/opportunities';
import { brl, smtpConfig } from '../services/email';
import { zapiCfg } from '../services/contractNotify';
import {
  addEvent, contractCommOf, contractScope, contractSettingsOf, contractSummary, contractTabsOf, contractViewOf, createTask, currentVersion, hasSector, isAdmin, loadContract, mailTo,
  newVersion, openPendencies, productsToLines, openProcess, requireContractTab, sectorOwners, setStage, syncDraftRecurringLines, userById, type ContractRow, type VersionPatch,
} from '../services/contracts';
import { runContractAlerts } from '../services/contractAlerts';
import { ledgerOf } from '../services/contractLedger';
import { carryToContract, contractItemsFromRows, contractSuggestionFromOpportunity, opportunityPeople } from '../services/contractFromOpportunity';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data no formato AAAA-MM-DD');
const optDay = day.nullable().optional();
const optText = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => (v ? v : v === '' ? null : v));
const uuid = z.string().uuid();
// contratos públicos: especificação longa, quantidade fracionada (metro, hora) e centenas de itens (ADR-093)
const itemQuantity = z.number().positive().max(1_000_000_000).refine((n) => Math.round(n * 10_000) / 10_000 === n, 'Use até quatro casas decimais na quantidade.');
const itemUnitCents = z.number().min(0).max(1_000_000_000_000).refine((n) => Math.round(n * 100) / 100 === n, 'Use até quatro casas decimais em reais.');

const Item = z.object({ planId: uuid.nullable().default(null), description: z.string().trim().min(2).max(1000), qty: itemQuantity, unitCents: itemUnitCents, kind: z.enum(CONTRACT_ITEM_KINDS).optional(), recurring: z.boolean().optional(), itemNumber: z.string().trim().max(20).nullable().optional(), arpItemNumber: z.string().trim().max(20).nullable().optional(), unit: z.string().trim().max(20).nullable().optional() })
  .transform(({ recurring, ...i }) => ({ ...i, kind: itemKindOf({ kind: i.kind, recurring }) }));
const Guarantee = z.object({ type: z.string().trim().min(2).max(80), amountCents: z.number().int().min(0).nullable().default(null), insurer: optText(120).default(null), policy: optText(80).default(null), expiresAt: day.nullable().default(null), renewalAt: day.nullable().default(null) }).nullable();
const PublicTerms = z.object({ agency: optText(200).default(null), processNumber: optText(80).default(null), modality: optText(80).default(null), commitmentNote: optText(80).default(null), budgetLine: optText(200).default(null), extensionMaxMonths: z.number().int().min(1).max(600).nullable().default(null) }).nullable();
const VersionFields = z.object({
  number: z.string().trim().min(1).max(60),
  object: z.string().trim().min(3).max(2000),
  signedAt: optDay, startAt: optDay, endAt: optDay, termMonths: z.number().int().min(1).max(600).nullable().optional(),
  activationAt: optDay, billingStartAt: optDay, renewalAt: optDay,
  monthlyCents: z.number().int().min(0).max(1_000_000_000_000),
  totalCents: z.number().int().min(0).max(100_000_000_000_000).nullable().optional(),
  billingDay: z.number().int().min(1).max(31).nullable().optional(),
  billingTerms: optText(2000),
  items: z.array(Item).max(2000).default([]),
  guarantee: Guarantee.optional(),
  publicTerms: PublicTerms.optional(),
  reportTerms: z.object({ required: z.boolean(), technical: z.boolean().optional(), measurement: z.boolean().optional(), sector: z.string().regex(SECTOR_KEY).nullable().default(null), validatorId: uuid.nullable().default(null), dueDay: z.number().int().min(1).max(31).nullable().default(null), alertDaysBefore: z.number().int().min(0).max(60).nullable().default(null) }).nullable().optional(),
  adjustmentIndex: optText(60), adjustmentBaseDate: optDay, adjustmentRule: optText(1000),
  specialConditions: optText(4000),
  deliveryAddresses: z.object({
    columns: z.array(z.string().trim().min(1).max(60)).max(DELIVERY_MAX_COLUMNS).default([]),
    rows: z.array(z.object({ seq: z.number().int().min(1).max(1_000_000), address: z.string().trim().min(1).max(500), service: z.string().trim().max(200).nullable().default(null), extra: z.record(z.string(), z.string().max(300)).default({}) })).max(DELIVERY_MAX_ROWS).default([]),
  }).superRefine((d, ctx) => { for (const m of deliveryErrors(d)) ctx.addIssue({ code: 'custom', message: m }); }).optional(),
  /** Cadastro Zenith: quando enviado, precisa estar completo (a tela exige). */
  zenith: ZenithBody.nullable().optional(),
  serviceType: z.enum(CONTRACT_SERVICE_TYPES).nullable().optional(),
});
/** Dados contratuais: depois da validação só mudam por aditivo. */
const CONTRACT_LOCKED_FIELDS = ['number', 'object', 'signedAt', 'startAt', 'endAt', 'termMonths', 'renewalAt', 'monthlyCents', 'totalCents', 'billingDay', 'billingTerms', 'items', 'publicTerms', 'adjustmentIndex', 'adjustmentBaseDate', 'adjustmentRule', 'specialConditions', 'serviceType'] as const;
const CONTRACT_FIELD_LABELS: Record<string, string> = {
  number: 'número', object: 'objeto', signedAt: 'assinatura', startAt: 'início da vigência', endAt: 'término', termMonths: 'prazo', renewalAt: 'renovação prevista', monthlyCents: 'valor mensal', totalCents: 'valor global',
  billingDay: 'dia de faturamento', billingTerms: 'condições de faturamento', items: 'produtos e serviços', publicTerms: 'dados do contrato público', adjustmentIndex: 'índice de reajuste', adjustmentBaseDate: 'data-base do reajuste',
  adjustmentRule: 'regra de reajuste', specialConditions: 'condições específicas', serviceType: 'serviço do contrato', kind: 'público ou privado', billingType: 'tipo de contrato', legalRegime: 'regime jurídico', legalLimitAt: 'limite de vigência', renewalClause: 'cláusula de renovação',
};
const Header = z.object({
  kind: z.enum(CONTRACT_KINDS).default('privado'),
  billingType: z.enum(BILLING_TYPES).default('recorrente'),
  legalRegime: z.enum(LEGAL_REGIMES).default('privado'),
  commercialOwnerId: uuid,
  operationalOwnerId: uuid.nullable().default(null),
  csmId: uuid.nullable().default(null),
  /** Playbook: responsável administrativo nominal (em aberto até ser designado) */
  adminOwnerId: uuid.nullable().default(null),
  legalLimitAt: optDay,
  nextAction: optText(300), nextActionAt: optDay,
  /** filial do contrato (emitente dos ofícios, no timbrado dela); sem informar, herda da negociação */
  branchId: uuid.nullable().default(null),
  /** cláusula de renovação do contrato (vira variável dos ofícios) */
  renewalClause: optText(4000),
});
const CreateBody = Header.extend({ opportunityId: uuid.nullable().default(null), contactId: uuid.nullable().default(null), initialBalanceCents: z.number().int().min(0).max(1_000_000_000_000).default(0), version: VersionFields });
const UpdateBody = Header.partial().extend({ version: VersionFields.partial().optional(), reason: z.string().trim().max(500).optional(),
  /** correção de lançamento da vigência (início, prazo, término) gravada errado: vale em contrato validado, com motivo; não é aditivo */
  correction: z.boolean().optional() });
/** o que a correção de lançamento da vigência libera em contrato validado */
const TERM_FIELDS = ['startAt', 'endAt', 'termMonths', 'renewalAt'] as const;

/** Responsável comercial do contrato: só quem tem acesso ao módulo Contratos (27/11/2026). O atual pode continuar. */
async function assertCommercialOwner(db: DbOrTx, tenantId: string, userId: string | null | undefined, keep?: string | null) {
  if (!userId || userId === keep) return;
  const ok = await usersWithModule(db, tenantId, 'contratos', 'contratos');
  if (!ok.has(userId)) throw unprocessable('O responsável comercial precisa ter acesso ao módulo Contratos.', [{ path: 'commercialOwnerId', message: 'Sem acesso a Contratos' }]);
}

/** A filial precisa ser da empresa. */
async function assertBranch(db: DbOrTx, tenantId: string, branchId: string | null | undefined) {
  if (!branchId) return;
  const [b] = await db.select({ id: s.salesBranches.id }).from(s.salesBranches).where(and(eq(s.salesBranches.tenantId, tenantId), eq(s.salesBranches.id, branchId))).limit(1);
  if (!b) throw unprocessable('Filial inválida.', [{ path: 'branchId', message: 'Escolha uma filial da empresa' }]);
}

/** Datas derivadas: término pelo prazo e renovação prevista no dia seguinte ao término. */
/** Produtos lançados na oportunidade (com lance, desconto e cobrança); sem itens, os produtos do plano. */
async function opportunityContractItems(db: DbOrTx, tenantId: string, opportunityId: string, plan: typeof s.plans.$inferSelect | null) {
  const rows = await db.select().from(s.opportunityItems).where(and(eq(s.opportunityItems.opportunityId, opportunityId), eq(s.opportunityItems.tenantId, tenantId))).orderBy(asc(s.opportunityItems.position));
  if (rows.length) return rows.map((r) => contractItemFromOpportunity(r));
  if (!plan) return [];
  return plan.products.length
    ? plan.products.map((p) => ({ planId: plan.id, description: `${plan.invoiceServiceName ?? plan.name} · ${p.name}`, qty: p.qty || 1, unitCents: p.unitPriceCents, kind: 'recorrente' as const }))
    : [{ planId: plan.id, description: plan.invoiceServiceName ?? plan.name, qty: 1, unitCents: plan.priceCents, kind: 'recorrente' as const }];
}

function normalizeVersion<T extends Partial<z.infer<typeof VersionFields>>>(v: T): T {
  const out = { ...v };
  if (out.startAt && out.termMonths && !out.endAt) out.endAt = endFromTerm(out.startAt, out.termMonths);
  if (out.endAt && out.renewalAt === undefined) out.renewalAt = addDays(out.endAt, 1);
  if (out.startAt && out.endAt && out.endAt < out.startAt) throw unprocessable('O término da vigência é anterior ao início.', [{ path: 'version.endAt', message: 'Término antes do início' }]);
  if (out.items?.length) {
    const amounts = contractValuesFromItems(out.items, out.termMonths);
    if (out.monthlyCents === undefined) out.monthlyCents = amounts.monthlyCents;
    if (out.totalCents === undefined && amounts.totalCents != null) out.totalCents = amounts.totalCents;
  }
  if (out.reportTerms) {
    // técnico e medição são marcados à parte; exigido = ao menos um dos dois
    const t = out.reportTerms = { ...out.reportTerms };
    if (t.technical !== undefined || t.measurement !== undefined) t.required = !!(t.technical || t.measurement);
    const errs = reportTermsIssues(t);
    if (errs.length) throw unprocessable(errs[0]!.message, errs.map((e) => ({ ...e, path: `version.${e.path}` })));
    if (!t.required) out.reportTerms = { required: false, technical: false, measurement: false, sector: null, validatorId: null, dueDay: null, alertDaysBefore: null };
  }
  return out;
}

/**
 * Dispara a consulta já (o Drizzle só executa no await) para rodar em paralelo com as outras.
 * O erro continua sendo lançado no ponto em que o resultado é esperado.
 */
function startQuery<T>(q: PromiseLike<T>): Promise<T> {
  const p = Promise.resolve(q);
  p.catch(() => {});
  return p;
}

const canManage = (auth: AuthContext) => isAdmin(auth) || level(auth, 'contratos') === 'total' || hasSector(auth, ['administracao', 'inteligencia_comercial', 'diretoria']);
const canEdit = (auth: AuthContext, c: ContractRow) => canManage(auth) || (c.stage === 'cadastro_validacao' && c.commercialOwnerId === auth.userId) || (level(auth, 'contratos') === 'equipe' && auth.teamMemberIds.includes(c.commercialOwnerId));

async function assertUsers(db: DbOrTx, auth: AuthContext, ids: (string | null | undefined)[]) {
  const list = ids.filter((x): x is string => !!x);
  if (!list.length) return;
  const found = await db.select({ id: s.users.id }).from(s.users).where(and(eq(s.users.tenantId, auth.tenantId), inArray(s.users.id, list)));
  if (new Set(found.map((f) => f.id)).size !== new Set(list).size) throw unprocessable('Responsável inválido.');
}

// ------------------------------------------------------------------ consulta das listas
const owner = alias(s.users, 'ct_owner');
const v = s.contractVersions;
const listSelect = {
  id: s.contracts.id, code: s.contracts.code, stage: s.contracts.stage, kind: s.contracts.kind, billingType: s.contracts.billingType, legalRegime: s.contracts.legalRegime,
  contactId: s.contracts.contactId, clientName: s.contacts.name, segment: s.contacts.segment, opportunityId: s.contracts.opportunityId,
  ownerId: s.contracts.commercialOwnerId, ownerName: owner.name, validatedAt: s.contracts.validatedAt, renewed: s.contracts.renewed,
  closureExpected: s.contracts.closureExpected, closureAt: s.contracts.closureAt, nextAction: s.contracts.nextAction, nextActionAt: s.contracts.nextActionAt,
  stageChangedAt: s.contracts.stageChangedAt, archivedAt: s.contracts.archivedAt, erpRef: s.contracts.erpRef,
  number: v.number, object: v.object, startAt: v.startAt, endAt: v.endAt, monthlyCents: v.monthlyCents, totalCents: v.totalCents, termMonths: v.termMonths,
  signedAt: v.signedAt, activationAt: v.activationAt, billingStartAt: v.billingStartAt, version: v.version, guarantee: v.guarantee, adjustmentBaseDate: v.adjustmentBaseDate, adjustmentIndex: v.adjustmentIndex, items: v.items,
};
function listQuery(db: DbOrTx) {
  return db.select(listSelect).from(s.contracts)
    .innerJoin(v, and(eq(v.contractId, s.contracts.id), eq(v.version, s.contracts.currentVersion)))
    .innerJoin(s.contacts, eq(s.contacts.id, s.contracts.contactId))
    .leftJoin(owner, eq(owner.id, s.contracts.commercialOwnerId));
}
type ListRow = Awaited<ReturnType<ReturnType<typeof listQuery>['execute']>>[number];
async function decorate(db: DbOrTx, rows: ListRow[]) {
  const today = new Date().toISOString().slice(0, 10);
  const pend = await openPendencies(db, rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, daysLeft: r.endAt ? daysBetween(today, r.endAt) : null, pendencies: pend.get(r.id) ?? { alerts: 0, overdue: 0, steps: 0 } }));
}

const ListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  stage: z.enum(CONTRACT_STAGES).optional(),
  kind: z.enum(CONTRACT_KINDS).optional(),
  billingType: z.enum(BILLING_TYPES).optional(),
  ownerId: uuid.optional(),
  /** contratos de uma conta (visão "Saiba mais sobre a conta" na oportunidade) */
  contactId: uuid.optional(),
  status: z.enum(['ativos', 'encerrados', 'todos']).default('todos'),
  expiringDays: z.coerce.number().int().min(1).max(730).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
});

// Vincular um contrato exige leitura da oportunidade, mesmo em uma requisição de escrita.
const sourceOpportunityScope = (auth: AuthContext) => oppVisibility({ ...auth, requestMethod: 'GET' });
const sourceOpportunityFields = { id: s.opportunities.id, code: s.opportunities.code, title: s.opportunities.title, wonAt: s.opportunities.wonAt };
const sourceOpportunityPageSize = 30;

async function wonSourceOpportunity(db: DbOrTx, auth: AuthContext, id: string, lock = false) {
  const query = db.select().from(s.opportunities).where(and(eq(s.opportunities.id, id), sourceOpportunityScope(auth))).limit(1);
  const [o] = await (lock ? query.for('share') : query);
  if (!o) throw notFound('Oportunidade não encontrada.');
  if (o.stage !== 'ganha') throw unprocessable('Escolha uma oportunidade ganha para vincular ao contrato.');
  return o;
}

export const contractRoutes = [
  defineRoute({
    method: 'GET',
    url: '/contracts/:id/source-opportunity/candidates',
    summary: 'Busca oportunidades ganhas acessíveis para vincular ao contrato',
    tag: 'Contratos',
    module: 'contratos',
    params: IdParams,
    query: z.object({ q: z.string().trim().max(120).default(''), page: z.coerce.number().int().min(1).max(10_000).default(1) }),
    handler: async ({ app, auth, params, query }) => {
      const c = await loadContract(app.db, auth, params.id);
      if (!canEdit(auth, c) || c.stage === 'arquivado') throw forbidden('Você não pode vincular a origem deste contrato.');
      const pattern = '%' + query.q.replace(/[%_\\]/g, '\\$&') + '%';
      const search = query.q ? or(ilike(s.opportunities.title, pattern), sql`('OP-' || ${s.opportunities.code}::text) ilike ${pattern}`) : undefined;
      const rows = await app.db.select({ ...sourceOpportunityFields, accountName: s.contacts.name })
        .from(s.opportunities).innerJoin(s.contacts, eq(s.contacts.id, s.opportunities.contactId))
        .where(and(sourceOpportunityScope(auth), eq(s.opportunities.stage, 'ganha'), search))
        .orderBy(sql`${s.opportunities.wonAt} desc nulls last`, desc(s.opportunities.code))
        .limit(sourceOpportunityPageSize + 1).offset((query.page - 1) * sourceOpportunityPageSize);
      return { items: rows.slice(0, sourceOpportunityPageSize), hasMore: rows.length > sourceOpportunityPageSize };
    },
  }),
  defineRoute({
    method: 'PUT',
    url: '/contracts/:id/source-opportunity',
    summary: 'Vincula uma oportunidade ganha como origem de um contrato existente',
    tag: 'Contratos',
    module: 'contratos',
    params: IdParams,
    body: z.object({ opportunityId: uuid }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const [c] = await tx.select().from(s.contracts)
        .where(and(eq(s.contracts.id, params.id), contractScope(auth))).limit(1).for('update');
      if (!c) throw notFound('Contrato não encontrado.');
      if (!canEdit(auth, c) || c.stage === 'arquivado') throw forbidden('Você não pode vincular a origem deste contrato.');
      if (c.opportunityId) {
        const [existing] = await tx.select(sourceOpportunityFields).from(s.opportunities)
          .where(and(eq(s.opportunities.id, c.opportunityId), sourceOpportunityScope(auth))).limit(1);
        if (existing?.id === body.opportunityId) return { opportunity: existing };
        throw new AppError(409, 'Origem já vinculada', existing
          ? `O contrato já está vinculado à oportunidade OP-${existing.code} · ${existing.title}.`
          : 'O contrato já está vinculado a uma oportunidade.');
      }
      const o = await wonSourceOpportunity(tx, auth, body.opportunityId, true);
      const v = await currentVersion(tx, c);
      await tx.update(s.contracts).set({
        opportunityId: o.id, updatedAt: new Date(), rowVersion: sql`${s.contracts.rowVersion} + 1`,
      }).where(eq(s.contracts.id, c.id));
      await addEvent(tx, auth.tenantId, c.id, auth.userId, 'oportunidade_vinculada',
        `Oportunidade de origem OP-${o.code} vinculada`, { opportunityId: o.id, code: o.code });
      await tx.insert(s.opportunityEvents).values({
        tenantId: auth.tenantId, opportunityId: o.id, type: 'contrato_vinculado', actorId: auth.userId,
        payload: { contractId: c.id, code: c.code, number: v.number },
      });
      await audit(tx, req, { action: 'contract.source_opportunity_linked', entityType: 'contract', entityId: c.id, metadata: { opportunityId: o.id } });
      return { opportunity: { id: o.id, code: o.code, title: o.title, wonAt: o.wonAt } };
    }),
  }),
  defineRoute({
    method: 'GET',
    url: '/opportunities/:id/contracts',
    summary: 'Contratos vinculados à oportunidade que o usuário pode consultar',
    tag: 'Contratos',
    module: 'contratos',
    params: IdParams,
    handler: async ({ app, auth, params }) => {
      const [o] = await app.db.select({ id: s.opportunities.id }).from(s.opportunities)
        .where(and(eq(s.opportunities.id, params.id), sourceOpportunityScope(auth))).limit(1);
      if (!o) throw notFound('Oportunidade não encontrada.');
      const items = await app.db.select({ id: s.contracts.id, code: s.contracts.code, number: s.contractVersions.number })
        .from(s.contracts).innerJoin(s.contractVersions, and(eq(s.contractVersions.contractId, s.contracts.id), eq(s.contractVersions.version, s.contracts.currentVersion)))
        .where(and(eq(s.contracts.opportunityId, o.id), contractScope(auth))).orderBy(asc(s.contracts.code));
      return { items };
    },
  }),
  defineRoute({
    method: 'GET',
    url: '/contracts/prefill',
    summary: 'Dados da oportunidade fechada para iniciar o cadastro do contrato (sem copiar o cliente)',
    tag: 'Contratos',
    module: 'contratos',
    query: z.object({ opportunityId: uuid }),
    handler: async ({ app, auth, query }) => {
      const [o] = await app.db
        .select({ id: s.opportunities.id, code: s.opportunities.code, stage: s.opportunities.stage, title: s.opportunities.title, contactId: s.opportunities.contactId, customerId: s.opportunities.customerId, ownerId: s.opportunities.ownerId, planId: s.opportunities.planId, valueCents: s.opportunities.valueCents, wonAt: s.opportunities.wonAt, notes: s.opportunities.notes, contactName: s.contacts.name, document: s.contacts.document, segment: s.contacts.segment, nature: s.contacts.nature, saleKind: s.opportunities.saleKind, email: s.contacts.email, phone: s.contacts.phone })
        .from(s.opportunities).innerJoin(s.contacts, eq(s.contacts.id, s.opportunities.contactId))
        .where(and(eq(s.opportunities.id, query.opportunityId), sourceOpportunityScope(auth))).limit(1);
      if (!o) throw notFound('Oportunidade não encontrada.');
      // Zenith: a empresa detentora do contrato é a filial que vendeu a oportunidade
      const [branch] = await app.db.select({ name: s.salesBranches.name }).from(s.opportunities).innerJoin(s.salesBranches, eq(s.salesBranches.id, s.opportunities.branchId)).where(eq(s.opportunities.id, o.id)).limit(1);
      const [[plan], [full], oppRows, people] = await Promise.all([
        o.planId ? app.db.select().from(s.plans).where(eq(s.plans.id, o.planId)).limit(1) : Promise.resolve([]),
        app.db.select().from(s.opportunities).where(eq(s.opportunities.id, o.id)).limit(1),
        app.db.select().from(s.opportunityItems).where(and(eq(s.opportunityItems.opportunityId, o.id), eq(s.opportunityItems.tenantId, auth.tenantId))).orderBy(asc(s.opportunityItems.position)),
        opportunityPeople(app.db, auth.tenantId, o.id),
      ]);
      const items = oppRows.length ? contractItemsFromRows(oppRows) : await opportunityContractItems(app.db, auth.tenantId, o.id, plan ?? null);
      const sug = await contractSuggestionFromOpportunity(app.db, auth.tenantId, full!, { name: o.contactName }, people, oppRows);
      const [addr] = await app.db.select({ street: s.addresses.street, number: s.addresses.number, district: s.addresses.district, city: s.addresses.city, state: s.addresses.state, postalCode: s.addresses.postalCode }).from(s.addresses).where(eq(s.addresses.contactId, o.contactId)).limit(1);
      const [docs] = await app.db.select({ n: sql<number>`count(*)::int` }).from(s.opportunityAttachments).where(and(eq(s.opportunityAttachments.opportunityId, o.id), isNull(s.opportunityAttachments.deletedAt), sql`${s.opportunityAttachments.kind} <> 'email'`));
      // natureza da conta decide (cliente público = contrato público, órgão contratante preenchido); licitação e ata também são públicas
      const publico = natureOf(o) === 'publica' || o.saleKind === 'licitacao' || o.saleKind === 'adesao_ata';
      // mais da negociação e da conta: filial, responsáveis do último contrato do cliente, relatório de medição da conta
      const [oppMore] = await app.db.select({ branchId: s.opportunities.branchId, arpId: s.opportunities.arpId }).from(s.opportunities).where(eq(s.opportunities.id, o.id));
      const [lastContract] = await app.db.select({ id: s.contracts.id, csmId: s.contracts.csmId, operationalOwnerId: s.contracts.operationalOwnerId, adminOwnerId: s.contracts.adminOwnerId, currentVersion: s.contracts.currentVersion })
        .from(s.contracts).where(and(eq(s.contracts.tenantId, auth.tenantId), eq(s.contracts.contactId, o.contactId))).orderBy(desc(s.contracts.createdAt)).limit(1);
      const [lastVersion] = lastContract ? await app.db.select({ reportTerms: s.contractVersions.reportTerms }).from(s.contractVersions)
        .where(and(eq(s.contractVersions.contractId, lastContract.id), eq(s.contractVersions.version, lastContract.currentVersion))).limit(1) : [];
      const [measure] = await app.db.select().from(s.measurementReportSettings).where(and(eq(s.measurementReportSettings.tenantId, auth.tenantId), eq(s.measurementReportSettings.contactId, o.contactId))).limit(1);
      const prevReport = (lastVersion?.reportTerms ?? null) as ReportTerms | null;
      const reportTerms: ReportTerms | null = measure?.enabled
        ? { required: true, sector: prevReport?.sector ?? null, validatorId: prevReport?.validatorId ?? null, dueDay: measure.dueDay ?? prevReport?.dueDay ?? null, alertDaysBefore: prevReport?.alertDaysBefore ?? 3 }
        : null;
      const extra: string[] = [];
      if (oppMore?.branchId) extra.push('Filial que vendeu');
      if (oppMore?.arpId) extra.push('Ata de registro de preços');
      if (lastContract && (lastContract.csmId || lastContract.operationalOwnerId || lastContract.adminOwnerId)) extra.push('Responsáveis do último contrato do cliente');
      if (reportTerms) extra.push('Relatório de medição da conta');
      const serviceType = items.length || plan ? 'telecom' as const : null;
      if (serviceType) extra.push('Tipo de serviço (telecom)');
      return {
        opportunity: { id: o.id, code: o.code, stage: o.stage, title: o.title, wonAt: o.wonAt, contactId: o.contactId, customerId: o.customerId },
        client: { name: o.contactName, document: o.document, segment: o.segment, nature: natureOf(o), email: o.email, phone: o.phone, address: addr ?? null },
        /** o que vem da negociação e o que passa ao cadastrar (contatos e anexos) */
        imported: [...(items.length ? [`${items.length} produto(s)/serviço(s)`] : []), ...sug.imported, ...extra],
        carries: { people: people.length, documents: docs?.n ?? 0 },
        won: o.stage === 'ganha',
        suggestion: {
          kind: publico ? 'publico' : 'privado', legalRegime: publico ? 'lei_14133' : 'privado', commercialOwnerId: level(auth, 'contratos') === 'proprio' && !canManage(auth) ? auth.userId : o.ownerId,
          branchId: oppMore?.branchId ?? null, csmId: lastContract?.csmId ?? null, operationalOwnerId: lastContract?.operationalOwnerId ?? null, adminOwnerId: lastContract?.adminOwnerId ?? null,
          version: {
            number: '', object: (sug.object ?? (plan ? `Prestação de serviços de ${plan.invoiceServiceName ?? plan.name}` : o.title)).slice(0, 2000), items,
            monthlyCents: contractValuesFromItems(items, null).monthlyCents || (items.length ? 0 : o.valueCents ?? 0),
            totalCents: null,
            signedAt: o.wonAt ? o.wonAt.toISOString().slice(0, 10) : null, termMonths: null,
            publicTerms: publico ? sug.publicTerms : null,
            deliveryAddresses: sug.deliveryAddresses,
            specialConditions: sug.specialConditions,
            zenith: { ...sug.zenith, holderCompany: branch?.name ?? '' },
            serviceType, reportTerms,
          },
        },
      };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/contracts/item-sources',
    summary: 'Oportunidades do cliente com produtos lançados, para trazer os itens ao contrato',
    tag: 'Contratos',
    module: 'contratos',
    query: z.object({ contactId: uuid }),
    handler: async ({ app, auth, query }) => {
      const rows = await app.db.select({ id: s.opportunities.id, code: s.opportunities.code, title: s.opportunities.title, stage: s.opportunities.stage, planId: s.opportunities.planId, updatedAt: s.opportunities.updatedAt })
        .from(s.opportunities).where(and(eq(s.opportunities.tenantId, auth.tenantId), eq(s.opportunities.contactId, query.contactId), isNull(s.opportunities.deletedAt), canManage(auth) ? undefined : oppVisibility(auth)))
        .orderBy(desc(s.opportunities.updatedAt)).limit(30);
      const out = [];
      for (const o of rows) {
        const [plan] = o.planId ? await app.db.select().from(s.plans).where(eq(s.plans.id, o.planId)).limit(1) : [];
        const items = await opportunityContractItems(app.db, auth.tenantId, o.id, plan ?? null);
        if (items.length) out.push({ id: o.id, code: o.code, title: o.title, stage: o.stage, items });
      }
      return { items: out };
    },
  }),

  defineRoute({
    method: 'POST',
    url: '/contracts',
    bodyLimit: 3_000_000,
    summary: 'Cadastra contrato (a partir da oportunidade fechada ou de um cliente). Cria a versão 1.',
    tag: 'Contratos',
    module: 'contratos',
    body: CreateBody,
    handler: async ({ app, auth, body, req, reply }) => {
      let contactId = body.contactId, customerId: string | null = null, oppTitle: string | null = null, arpFromOpp: string | null = null, branchId: string | null = body.branchId, oppOwnerId: string | null = null;
      if (body.opportunityId) {
        const o = await wonSourceOpportunity(app.db, auth, body.opportunityId);
        contactId = o.contactId; customerId = o.customerId; oppTitle = o.title; arpFromOpp = o.arpId; branchId = branchId ?? o.branchId;
        oppOwnerId = o.ownerId;
      }
      if (!contactId) throw unprocessable('Informe a oportunidade ou o cliente.', [{ path: 'contactId', message: 'Obrigatório' }]);
      const [contact] = await app.db.select({ id: s.contacts.id, name: s.contacts.name }).from(s.contacts).where(and(eq(s.contacts.id, contactId), eq(s.contacts.tenantId, auth.tenantId))).limit(1);
      if (!contact) throw unprocessable('Cliente inválido.');
      // contrato público sem órgão informado: o órgão contratante é a própria conta
      if (body.kind === 'publico') body.version.publicTerms = { agency: null, processNumber: null, modality: null, commitmentNote: null, budgetLine: null, extensionMaxMonths: null, ...(body.version.publicTerms ?? {}) };
      if (body.kind === 'publico' && !body.version.publicTerms?.agency?.trim()) body.version.publicTerms = { ...body.version.publicTerms!, agency: contact.name };
      if (!customerId) customerId = (await app.db.select({ id: s.customers.id }).from(s.customers).where(eq(s.customers.contactId, contactId)).limit(1))[0]?.id ?? null;
      if (level(auth, 'contratos') === 'proprio' && body.commercialOwnerId !== auth.userId && !canManage(auth)) throw forbidden('No nível Próprio, o responsável comercial é você.');
      await assertUsers(app.db, auth, [body.commercialOwnerId, body.operationalOwnerId, body.csmId, body.adminOwnerId]);
      await assertCommercialOwner(app.db, auth.tenantId, body.commercialOwnerId, oppOwnerId);
      await assertBranch(app.db, auth.tenantId, branchId);
      const ver = normalizeVersion(body.version);
      // só serviços de telecom vão para o Zenith; nos demais o cadastro Zenith não é guardado
      if (ver.serviceType !== undefined && !needsZenith(ver.serviceType)) ver.zenith = null;
      if (needsZenith(ver.serviceType) && !ver.zenith) throw unprocessable('Serviço de telecom: preencha o cadastro Zenith.', [{ path: 'version.zenith', message: 'Obrigatório' }]);
      if (ver.reportTerms?.validatorId) await assertUsers(app.db, auth, [ver.reportTerms.validatorId]);
      if (isMeasured(body.billingType) && !ver.totalCents && body.initialBalanceCents) ver.totalCents = body.initialBalanceCents;
      const c = await app.db.transaction(async (tx) => {
        if (body.opportunityId) {
          // Serializa cadastros feitos a partir da mesma oportunidade e impede duplicatas exatas,
          // mantendo a possibilidade de contratos distintos vindos de uma única negociação.
          await tx.select({ id: s.opportunities.id }).from(s.opportunities).where(and(eq(s.opportunities.id, body.opportunityId), sourceOpportunityScope(auth))).for('update');
          await wonSourceOpportunity(tx, auth, body.opportunityId);
          const [duplicate] = await tx.select({ id: s.contracts.id }).from(s.contracts)
            .innerJoin(s.contractVersions, and(eq(s.contractVersions.contractId, s.contracts.id), eq(s.contractVersions.version, s.contracts.currentVersion), eq(s.contractVersions.tenantId, auth.tenantId)))
            .where(and(eq(s.contracts.tenantId, auth.tenantId), eq(s.contracts.opportunityId, body.opportunityId),
              sql`lower(trim(${s.contractVersions.number})) = lower(${ver.number})`)).limit(1);
          if (duplicate) throw unprocessable('Já existe um contrato com este número vinculado à oportunidade.');
        }
        const [c] = await tx.insert(s.contracts).values({
          tenantId: auth.tenantId, contactId: contactId!, customerId, opportunityId: body.opportunityId, arpId: arpFromOpp, branchId, renewalClause: body.renewalClause ?? null, kind: body.kind, billingType: body.billingType, legalRegime: body.kind === 'privado' ? 'privado' : body.legalRegime,
          commercialOwnerId: body.commercialOwnerId, operationalOwnerId: body.operationalOwnerId, csmId: body.csmId, adminOwnerId: body.adminOwnerId, legalLimitAt: body.legalLimitAt ?? null,
          nextAction: body.nextAction ?? 'Validar cadastro', nextActionAt: body.nextActionAt ?? null, createdBy: auth.userId,
        }).returning();
        await tx.insert(s.contractVersions).values({ ...ver, tenantId: auth.tenantId, contractId: c!.id, version: 1, changeKind: 'cadastro', reason: 'Cadastro inicial', guarantee: ver.guarantee ?? null, publicTerms: ver.publicTerms ?? null, reportTerms: ver.reportTerms ?? null, createdBy: auth.userId } as typeof s.contractVersions.$inferInsert);
        if (isMeasured(body.billingType) && body.initialBalanceCents > 0) {
          await tx.insert(s.contractLedger).values({ tenantId: auth.tenantId, contractId: c!.id, kind: 'credito', amountCents: body.initialBalanceCents, occurredOn: ver.signedAt ?? new Date().toISOString().slice(0, 10), description: 'Saldo inicial do contrato', createdBy: auth.userId });
        }
        await syncZenithSlas(tx, auth.tenantId, c!.id, ver.zenith, auth.userId);
        await productsToLines(tx, auth.tenantId, auth.userId, c!.id);
        await addEvent(tx, auth.tenantId, c!.id, auth.userId, 'cadastro', `Contrato ${ver.number} (${BILLING_TYPE_LABELS[body.billingType]}) cadastrado${oppTitle ? ` a partir da oportunidade “${oppTitle}”` : ''}`, { opportunityId: body.opportunityId });
        if (body.opportunityId) {
          await tx.insert(s.opportunityEvents).values({ tenantId: auth.tenantId, opportunityId: body.opportunityId, type: 'contrato_cadastrado', actorId: auth.userId, payload: { contractId: c!.id, number: ver.number } });
          // contatos e anexos da negociação passam para o contrato
          const [cl] = await tx.select({ name: s.contacts.name }).from(s.contacts).where(eq(s.contacts.id, contactId!)).limit(1);
          const carried = await carryToContract(tx, auth.tenantId, body.opportunityId, c!.id, auth.userId, cl?.name ?? '');
          if (carried.people || carried.documents) await addEvent(tx, auth.tenantId, c!.id, auth.userId, 'cadastro', `Da negociação: ${carried.people} contato(s) e ${carried.documents} documento(s)`, { opportunityId: body.opportunityId });
        }
        return c!;
      });
      await audit(app.db, req, { action: 'contract.create', entityType: 'contract', entityId: c.id, metadata: { number: ver.number, opportunityId: body.opportunityId } });
      if (ver.reportTerms?.required) await reportOnboarding(app.db, app.config, c.id);
      reply.code(201);
      return { id: c.id };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/contracts',
    summary: 'Lista e pesquisa de contratos (vigência, valor, dias restantes, pendências e próxima ação)',
    tag: 'Contratos',
    module: 'contratos',
    query: ListQuery,
    handler: async ({ app, auth, query }) => {
      const today = new Date().toISOString().slice(0, 10);
      const where: (SQL | undefined)[] = [contractScope(auth)];
      if (query.q) { const t = `%${query.q.replace(/[%_\\]/g, '\\$&')}%`; where.push(or(ilike(v.number, t), ilike(s.contacts.name, t), ilike(v.object, t), sql`('CT-' || ${s.contracts.code}::text) ilike ${t}`)); }
      if (query.stage) where.push(eq(s.contracts.stage, query.stage));
      if (query.kind) where.push(eq(s.contracts.kind, query.kind));
      if (query.billingType) where.push(eq(s.contracts.billingType, query.billingType));
      if (query.ownerId) where.push(eq(s.contracts.commercialOwnerId, query.ownerId));
      if (query.contactId) where.push(eq(s.contracts.contactId, query.contactId));
      if (query.status === 'ativos') where.push(sql`${s.contracts.stage} <> 'arquivado'`);
      if (query.status === 'encerrados') where.push(eq(s.contracts.stage, 'arquivado'));
      if (query.expiringDays) where.push(and(isNotNull(v.endAt), lte(v.endAt, addDays(today, query.expiringDays)), sql`${s.contracts.stage} <> 'arquivado'`));
      const cond = and(...where);
      const rows = await listQuery(app.db).where(cond).orderBy(sql`${v.endAt} asc nulls last`, desc(s.contracts.code)).limit(query.pageSize).offset((query.page - 1) * query.pageSize);
      const [{ n } = { n: 0 }] = await app.db.select({ n: sql<number>`count(*)::int` }).from(s.contracts).innerJoin(v, and(eq(v.contractId, s.contracts.id), eq(v.version, s.contracts.currentVersion))).innerJoin(s.contacts, eq(s.contacts.id, s.contracts.contactId)).where(cond);
      const items = await decorate(app.db, rows);
      // cartão: global, mensalidade e consumido do contrato; oportunidades e contratos da conta
      const [money, counts] = await Promise.all([contractMoney(app.db, items.map((r) => ({ id: r.id, monthlyCents: r.monthlyCents, totalCents: r.totalCents }))), accountCounts(app.db, auth.tenantId, items.map((r) => r.contactId))]);
      return { items: items.map((r) => ({ ...r, globalCents: money.get(r.id)?.globalCents ?? r.totalCents ?? 0, consumedCents: money.get(r.id)?.consumedCents ?? 0, accountOpportunities: counts.get(r.contactId)?.opportunities ?? 0, accountContracts: counts.get(r.contactId)?.contracts ?? 0 })), total: n, page: query.page, pageSize: query.pageSize };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/contracts/dashboard',
    summary: 'Painel: faturamento por tipo no período, carteira estratificada, saldo de medição, vencimentos, risco e alertas',
    tag: 'Contratos',
    module: 'contratos',
    query: z.object({ from: day.optional(), to: day.optional() }),
    handler: async ({ app, auth, query }) => {
      const today = new Date().toISOString().slice(0, 10);
      const from = query.from ?? `${today.slice(0, 7)}-01`;
      const to = query.to ?? today;
      await requireContractTab(app.db, auth, 'painel');
      if (to < from || daysBetween(from, to) > 1100) throw unprocessable('Período inválido (até 3 anos).');
      const span = daysBetween(from, to) + 1;
      const prevTo = addDays(from, -1), prevFrom = addDays(prevTo, -(span - 1));
      const renewOpenQ = startQuery(app.db.select({ contractId: s.contractProcesses.contractId, cycleKey: s.contractProcesses.cycleKey, status: s.contractProcesses.status }).from(s.contractProcesses).where(and(eq(s.contractProcesses.tenantId, auth.tenantId), eq(s.contractProcesses.kind, 'renovacao'))));
      const rows = await decorate(app.db, await listQuery(app.db).where(contractScope(auth)));
      const active = rows.filter((r) => r.stage !== 'arquivado' && r.validatedAt);
      // consultas independentes saem juntas (no banco remoto, cada espera em fila custa uma viagem)
      const ids = rows.map((r) => r.id);
      const liveIds = active.map((r) => r.id);
      const alertsQ = startQuery(ids.length ? app.db.select({ kind: s.contractAlerts.kind, dueAt: s.contractAlerts.dueAt, contractId: s.contractAlerts.contractId, id: s.contractAlerts.id, detail: s.contractAlerts.detail }).from(s.contractAlerts).where(and(inArray(s.contractAlerts.contractId, ids), eq(s.contractAlerts.status, 'aberto'))).orderBy(asc(s.contractAlerts.dueAt)) : Promise.resolve([]));
      const ledgerQ = startQuery(ids.length ? app.db.select({ contractId: s.contractLedger.contractId, kind: s.contractLedger.kind, amountCents: s.contractLedger.amountCents, occurredOn: s.contractLedger.occurredOn }).from(s.contractLedger).where(inArray(s.contractLedger.contractId, ids)) : Promise.resolve([]));
      const erpRowsQ = startQuery(liveIds.length ? app.db.select({ contractId: s.contractErpRecords.contractId, status: s.contractErpRecords.status, seq: s.contractErpRecords.seq }).from(s.contractErpRecords).where(inArray(s.contractErpRecords.contractId, liveIds)) : Promise.resolve([]));
      const adjQ = startQuery(ids.length ? app.db.select({ status: s.contractProcesses.status, steps: s.contractProcesses.steps, cycleKey: s.contractProcesses.cycleKey }).from(s.contractProcesses)
        .where(and(inArray(s.contractProcesses.contractId, ids), eq(s.contractProcesses.kind, 'reajuste'))) : Promise.resolve([]));
      const tasksQ = startQuery(ids.length ? app.db.select({ id: s.activities.id, title: s.activities.title, contractId: s.activities.contractId, dueAt: s.activities.dueAt, acceptStatus: s.activities.acceptStatus, ownerName: s.users.name })
        .from(s.activities).innerJoin(s.users, eq(s.users.id, s.activities.ownerId))
        .where(and(inArray(s.activities.contractId, ids), isNull(s.activities.deletedAt), isNull(s.activities.completedAt), sql`${s.activities.status} <> 'cancelada'`)) : Promise.resolve([]));
      const adjProcsQ = startQuery(ids.length ? app.db.select({ contractId: s.contractProcesses.contractId, cycleKey: s.contractProcesses.cycleKey, status: s.contractProcesses.status }).from(s.contractProcesses).where(and(inArray(s.contractProcesses.contractId, ids), eq(s.contractProcesses.kind, 'reajuste'))) : Promise.resolve([]));
      const within = (d: number) => active.filter((r) => r.endAt && r.endAt >= today && r.endAt <= addDays(today, d));
      const renewOpen = await renewOpenQ;
      const atRisk = active.filter((r) => r.closureExpected || (r.endAt && r.endAt <= addDays(today, 90) && !renewOpen.some((p) => p.contractId === r.id && p.cycleKey === r.endAt && p.status === 'concluido')));
      const alerts = await alertsQ;
      const ledger = await ledgerQ;
      const ledBy = groupBy(ledger, (e) => e.contractId);
      // faturamento do período por contrato (registrado no CRM; recorrente = previsto pela mensalidade)
      const billed = (r: (typeof rows)[number], f: string, t: string) => {
        if (r.billingType === 'recorrente') return r.validatedAt ? recurringBilledInPeriod(r.monthlyCents, r.billingStartAt ?? r.activationAt ?? r.startAt, r.archivedAt ? r.archivedAt.toISOString().slice(0, 10) : r.endAt, f, t) : 0;
        const inP = (ledBy.get(r.id) ?? []).filter((e) => e.occurredOn >= f && e.occurredOn <= t);
        if (r.billingType === 'frequente') return inP.filter((e) => e.kind === 'faturamento').reduce((a, e) => a + e.amountCents, 0);
        return inP.reduce((a, e) => a + (e.kind === 'consumo' ? e.amountCents : e.kind === 'estorno' ? -e.amountCents : 0), 0);
      };
      const withBilling = rows.map((r) => ({ ...r, billedCents: billed(r, from, to), billedPrevCents: billed(r, prevFrom, prevTo), ledger: ledgerTotals(ledBy.get(r.id) ?? []) }));
      const sumBy = <K extends string>(keyOf: (r: (typeof withBilling)[number]) => K, label: (k: K) => string) => {
        const m = new Map<K, { n: number; monthlyCents: number; billedCents: number }>();
        for (const r of withBilling.filter((x) => (x.stage !== 'arquivado' && x.validatedAt) || x.billedCents)) { const k = keyOf(r); const v = m.get(k) ?? { n: 0, monthlyCents: 0, billedCents: 0 }; if (r.stage !== 'arquivado') { v.n++; v.monthlyCents += r.monthlyCents; } v.billedCents += r.billedCents; m.set(k, v); }
        return [...m.entries()].map(([key, v]) => ({ key, label: label(key), ...v })).sort((a, b) => b.billedCents - a.billedCents || b.monthlyCents - a.monthlyCents);
      };
      const meas = withBilling.filter((r) => isMeasured(r.billingType) && r.stage !== 'arquivado');
      const byType = BILLING_TYPES.map((t) => {
        const list = withBilling.filter((r) => r.billingType === t);
        const act = list.filter((r) => r.stage !== 'arquivado' && r.validatedAt);
        return {
          type: t, label: BILLING_TYPE_LABELS[t], active: act.length,
          billedCents: list.reduce((a, r) => a + r.billedCents, 0), billedPrevCents: list.reduce((a, r) => a + r.billedPrevCents, 0),
          monthlyCents: act.reduce((a, r) => a + r.monthlyCents, 0),
          ...(t === 'medicao' ? { balance: { credited: meas.reduce((a, r) => a + r.ledger.credited, 0), consumed: meas.reduce((a, r) => a + r.ledger.consumed, 0), available: meas.reduce((a, r) => a + r.ledger.available, 0) } } : {}),
        };
      });
      const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1 + i, 1)).toISOString().slice(0, 7));
      const ages = active.filter((r) => r.startAt).map((r) => Math.max(0, daysBetween(r.startAt!, today)) / 30.4);
      const remaining = active.filter((r) => r.endAt && r.endAt >= today).map((r) => daysBetween(today, r.endAt!) / 30.4);
      const avg = (a: number[]) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);
      const clientMap = new Map<string, { contactId: string; name: string; contracts: number; monthlyCents: number; billedCents: number }>();
      for (const r of withBilling) { const c = clientMap.get(r.contactId) ?? { contactId: r.contactId, name: r.clientName, contracts: 0, monthlyCents: 0, billedCents: 0 }; if (r.stage !== 'arquivado') { c.contracts++; c.monthlyCents += r.monthlyCents; } c.billedCents += r.billedCents; clientMap.set(r.contactId, c); }
      const totalBilled = byType.reduce((a, t) => a + t.billedCents, 0);
      // painel executivo: carteira anual, backlog (o que falta faturar), receita em risco por janela e concentração
      const live = withBilling.filter((r) => r.stage !== 'arquivado' && r.validatedAt);
      const annual = (r: (typeof live)[number]) => annualValueCents(r);
      const backlogOf = (r: (typeof live)[number]) => backlogCents(r, today, r.ledger);
      const perClient = new Map<string, { key: string; name: string; cents: number }>();
      for (const r of live) { const c = perClient.get(r.contactId) ?? { key: r.contactId, name: r.clientName, cents: 0 }; c.cents += annual(r); perClient.set(r.contactId, c); }
      const executive = {
        contractedAnnualCents: live.reduce((t, r) => t + annual(r), 0),
        backlogCents: live.reduce((t, r) => t + backlogOf(r), 0),
        backlogByType: BILLING_TYPES.map((t) => ({ type: t, label: BILLING_TYPE_LABELS[t], cents: live.filter((r) => r.billingType === t).reduce((a, r) => a + backlogOf(r), 0) })),
        risk: revenueAtRisk(live.map((r) => ({ endAt: r.endAt, closureExpected: r.closureExpected, closureAt: r.closureAt, monthlyCents: r.monthlyCents, annualCents: annual(r), renewed: renewOpen.some((p) => p.contractId === r.id && p.cycleKey === r.endAt && p.status === 'concluido') })), today),
        concentration: concentration([...perClient.values()]),
        publicAnnualCents: live.filter((r) => r.kind === 'publico').reduce((t, r) => t + annual(r), 0),
      };
      // operação: o que exige decisão ou ação (Cadastro ERP, divergências, reajustes, pendências e aceite)
      const erpRows = await erpRowsQ;
      const latestBy = new Map<string, { status: string; seq: number }>();
      for (const r of erpRows) if ((latestBy.get(r.contractId)?.seq ?? 0) < r.seq) latestBy.set(r.contractId, r);
      const erpLatest = [...latestBy.values()];
      const erpBy = (st: string) => erpLatest.filter((x) => x.status === st).length;
      const yearAgo = addDays(today, -365);
      const adj = await adjQ;
      const adjEligible = adj.filter((p) => p.status !== 'cancelado' && /^\d{4}-\d{2}-\d{2}$/.test(p.cycleKey) && p.cycleKey >= yearAgo && p.cycleKey <= today);
      const tasks = await tasksQ;
      const overdueTasks = tasks.filter((t) => t.dueAt && t.dueAt < new Date());
      const clientOf = new Map(rows.map((r) => [r.id, { name: r.clientName, number: r.number }]));
      const operations = {
        erp: { byStatus: Object.fromEntries(['nao_iniciado', 'em_preenchimento', 'aguardando_conferencia', 'devolvido', 'aprovado', 'aguardando_lancamento', 'lancado', 'conferido_ixc', 'divergente'].map((k) => [k, erpBy(k)])), withoutRecord: active.length - erpLatest.length },
        divergence: { n: erpBy('divergente'), share: active.length ? erpBy('divergente') / active.length : null },
        adjustments: { eligible: adjEligible.length, applied: adjEligible.filter((p) => p.status === 'concluido' && p.steps.aplicacao).length },
        overdueTasks: { n: overdueTasks.length, items: overdueTasks.sort((a, b) => +a.dueAt! - +b.dueAt!).slice(0, 8).map((t) => ({ id: t.id, title: t.title, contractId: t.contractId, clientName: clientOf.get(t.contractId!)?.name ?? '', dueAt: t.dueAt, ownerName: t.ownerName })) },
        pendingAccept: { n: tasks.filter((t) => t.acceptStatus === 'pendente').length, returned: tasks.filter((t) => t.acceptStatus === 'devolvida').length },
        atRisk: atRisk.sort((a, b) => b.monthlyCents - a.monthlyCents).slice(0, 8).map((r) => ({ id: r.id, clientName: r.clientName, number: r.number, endAt: r.endAt, daysLeft: r.daysLeft, monthlyCents: r.monthlyCents, reason: r.closureExpected ? 'Encerramento previsto' : 'Vence sem renovação concluída' })),
      };
      // leituras para decisão: saúde de cada contrato, vencimentos pela situação da renovação, concentração, responsáveis e reajustes
      const renewalOf = (r: (typeof active)[number]) => { const ps = renewOpen.filter((p) => p.contractId === r.id && p.cycleKey === r.endAt); return ps.some((p) => p.status === 'concluido') ? 'concluido' as const : ps.some((p) => p.status === 'aberto') ? 'aberto' as const : null; };
      const overdueBy = new Map<string, number>();
      for (const t of overdueTasks) overdueBy.set(t.contractId!, (overdueBy.get(t.contractId!) ?? 0) + 1);
      const pc = active.map((r) => ({ id: r.id, endAt: r.endAt, monthlyCents: r.monthlyCents, closureExpected: r.closureExpected, renewal: renewalOf(r), overdue: r.pendencies.overdue, overdueTasks: overdueBy.get(r.id) ?? 0, erpStatus: latestBy.get(r.id)?.status ?? null }));
      const pcBy = new Map(pc.map((x) => [x.id, x]));
      const healthOf = (id: string) => contractHealth(pcBy.get(id)!, today);
      const adjProcs = await adjProcsQ;
      const adjDue = adjustmentsDue(active.map((r) => ({ id: r.id, adjustmentBaseDate: r.adjustmentBaseDate, adjustmentIndex: r.adjustmentIndex, monthlyCents: r.monthlyCents, processes: adjProcs.filter((p) => p.contractId === r.id) })), today, 90);
      const owners = new Map<string, { name: string; n: number; monthlyCents: number; riskCents: number; overdueTasks: number; pendencias: number; erpPending: number }>();
      for (const r of active) {
        const k = r.ownerName ?? 'Sem responsável';
        const o = owners.get(k) ?? { name: k, n: 0, monthlyCents: 0, riskCents: 0, overdueTasks: 0, pendencias: 0, erpPending: 0 };
        const h = healthOf(r.id);
        o.n++; o.monthlyCents += r.monthlyCents;
        if (h === 'em_risco') o.riskCents += r.monthlyCents;
        if (h !== 'em_dia') o.pendencias++;
        o.overdueTasks += overdueBy.get(r.id) ?? 0;
        if (latestBy.get(r.id)?.status !== 'conferido_ixc') o.erpPending++;
        owners.set(k, o);
      }
      const perClientMrr = new Map<string, { key: string; name: string; cents: number }>();
      for (const r of active) { const x = perClientMrr.get(r.contactId) ?? { key: r.contactId, name: r.clientName, cents: 0 }; x.cents += r.monthlyCents; perClientMrr.set(r.contactId, x); }
      const ctr = (r: (typeof active)[number]) => ({ id: r.id, clientName: r.clientName, number: r.number, ownerName: r.ownerName, monthlyCents: r.monthlyCents, endAt: r.endAt, daysLeft: r.daysLeft, stage: r.stage, nextAction: r.nextAction, nextActionAt: r.nextActionAt });
      const decision = {
        health: healthSummary(pc, today),
        expiringPlan: expiringPlan(pc, today, 12),
        pareto: pareto([...perClientMrr.values()], 10),
        byOwner: [...owners.values()].sort((a, b) => b.monthlyCents - a.monthlyCents),
        adjustmentsDue: adjDue.map((a) => { const r = active.find((x) => x.id === a.id)!; return { ...a, clientName: r.clientName, number: r.number }; }),
        actionList: active.filter((r) => healthOf(r.id) !== 'em_dia').map((r) => ({ ...ctr(r), health: healthOf(r.id), renewal: renewalState(pcBy.get(r.id)!), overdue: r.pendencies.overdue, overdueTasks: overdueBy.get(r.id) ?? 0, erpStatus: latestBy.get(r.id)?.status ?? null }))
          .sort((a, b) => HEALTH_STATES.indexOf(b.health) - HEALTH_STATES.indexOf(a.health) || b.monthlyCents - a.monthlyCents).slice(0, 30),
        mrrTotal: active.reduce((a, r) => a + r.monthlyCents, 0),
      };
      // desempenho da operação de contratos (últimos 12 meses)
      const perfFrom = new Date(Date.parse(`${addDays(today, -365)}T00:00:00Z`));
      const [renewals, adjFull, ctTasks, transfers, erpRecs] = ids.length ? await Promise.all([
        app.db.select({ contractId: s.contractProcesses.contractId, cycleKey: s.contractProcesses.cycleKey, status: s.contractProcesses.status, openedAt: s.contractProcesses.openedAt, closedAt: s.contractProcesses.closedAt }).from(s.contractProcesses).where(and(inArray(s.contractProcesses.contractId, ids), eq(s.contractProcesses.kind, 'renovacao'))),
        app.db.select({ cycleKey: s.contractProcesses.cycleKey, status: s.contractProcesses.status, steps: s.contractProcesses.steps }).from(s.contractProcesses).where(and(inArray(s.contractProcesses.contractId, ids), eq(s.contractProcesses.kind, 'reajuste'))),
        app.db.select({ dueAt: s.activities.dueAt, completedAt: s.activities.completedAt, createdAt: s.activities.createdAt, acceptedAt: s.activities.acceptedAt }).from(s.activities).where(and(inArray(s.activities.contractId, ids), isNull(s.activities.deletedAt), sql`(${s.activities.completedAt} >= ${perfFrom} or ${s.activities.acceptedAt} >= ${perfFrom})`)),
        app.db.select({ type: s.activityEvents.type, n: sql<number>`count(*)::int` }).from(s.activityEvents).innerJoin(s.activities, eq(s.activities.id, s.activityEvents.activityId)).where(and(inArray(s.activities.contractId, ids), inArray(s.activityEvents.type, ['accepted', 'returned']), sql`${s.activityEvents.occurredAt} >= ${perfFrom}`)).groupBy(s.activityEvents.type),
        app.db.select({ status: s.contractErpRecords.status, createdAt: s.contractErpRecords.createdAt, checkedAt: s.contractErpRecords.checkedAt, firstPass: s.contractErpRecords.firstPass, approvedAt: s.contractErpRecords.approvedAt }).from(s.contractErpRecords).where(and(inArray(s.contractErpRecords.contractId, ids), sql`${s.contractErpRecords.createdAt} >= ${perfFrom}`)),
      ]) : [[], [], [], [], []];
      const iso = (d: Date | string | null) => (d == null ? null : typeof d === 'string' ? d : d.toISOString());
      const renewalKeys = new Set(renewals.map((r) => `${r.contractId}:${r.cycleKey}`));
      const conferred = erpRecs.filter((r) => r.status === 'conferido_ixc' && r.checkedAt);
      const decided = erpRecs.filter((r) => r.firstPass != null);
      const performance = {
        windowDays: 365,
        metrics: contractPerformance({
          today, windowDays: 365,
          renewals: renewals.map((r) => ({ cycleKey: r.cycleKey, status: r.status, openedAt: iso(r.openedAt)!, closedAt: iso(r.closedAt) })),
          expiredWithoutRenewal: active.filter((r) => r.endAt && r.endAt < today && r.endAt >= addDays(today, -365) && !r.closureExpected && !renewalKeys.has(`${r.id}:${r.endAt}`)).length,
          adjustments: adjFull.map((a) => { const calc = (a.steps.calculo?.value ?? null) as { pct?: number; newCents?: number } | null; return { cycleKey: a.cycleKey, status: a.status, applied: a.status === 'concluido' && !!a.steps.aplicacao, pct: calc?.pct ?? null, newCents: calc?.newCents ?? null }; }),
          tasks: ctTasks.map((t) => ({ dueAt: iso(t.dueAt), completedAt: iso(t.completedAt), createdAt: iso(t.createdAt)!, acceptedAt: iso(t.acceptedAt) })),
          transfers: { accepted: transfers.find((x) => x.type === 'accepted')?.n ?? 0, returned: transfers.find((x) => x.type === 'returned')?.n ?? 0 },
          erp: {
            avgHours: conferred.length ? conferred.reduce((a, r) => a + (+r.checkedAt! - +r.createdAt) / 3_600_000, 0) / conferred.length : null,
            firstPassRate: decided.length ? (decided.filter((r) => r.firstPass && r.approvedAt).length / decided.length) * 100 : null,
          },
        }),
      };
      return {
        performance,
        decision,
        operations,
        expiringCents: { d30: within(30).reduce((a, r) => a + r.monthlyCents, 0), d60: within(60).reduce((a, r) => a + r.monthlyCents, 0), d90: within(90).reduce((a, r) => a + r.monthlyCents, 0) },
        period: { from, to, prevFrom, prevTo },
        executive,
        billing: { totalCents: totalBilled, prevTotalCents: byType.reduce((a, t) => a + t.billedPrevCents, 0), byType, note: 'Faturamento registrado no CRM: recorrente pela mensalidade dos meses faturáveis (previsto), frequente pelos lançamentos e medição pelos consumos. O faturado no ERP entra com a integração.' },
        byBillingType: sumBy((r) => r.billingType as (typeof BILLING_TYPES)[number], (k) => BILLING_TYPE_LABELS[k]),
        byKind: sumBy((r) => r.kind, (k) => (k === 'publico' ? 'Público' : 'Privado')),
        bySegment: sumBy((r) => r.segment, (k) => SEGMENT_LABELS[k as Segment] ?? k),
        byOwner: sumBy((r) => r.ownerName ?? 'Sem responsável', (k) => k),
        topClients: [...clientMap.values()].sort((a, b) => b.billedCents - a.billedCents || b.monthlyCents - a.monthlyCents).slice(0, 10),
        expiringByMonth: months.map((m) => ({ month: m, ...Object.fromEntries(BILLING_TYPES.map((t) => [t, active.filter((r) => r.billingType === t && r.endAt?.startsWith(m)).length])), monthlyCents: active.filter((r) => r.endAt?.startsWith(m)).reduce((a, r) => a + r.monthlyCents, 0) })),
        measurement: {
          contracts: meas.length,
          lowBalance: meas.filter((r) => r.ledger.credited > 0 && r.ledger.available / r.ledger.credited < 0.2).map((r) => ({ id: r.id, number: r.number, clientName: r.clientName, credited: r.ledger.credited, available: r.ledger.available, usedShare: r.ledger.usedShare })),
        },
        portfolio: { avgTicketCents: active.length ? Math.round(active.reduce((a, r) => a + r.monthlyCents, 0) / active.length) : null, avgAgeMonths: avg(ages), avgRemainingMonths: avg(remaining), renewalPipelineCents: within(90).reduce((a, r) => a + r.monthlyCents, 0), publicShare: active.length ? active.filter((r) => r.kind === 'publico').length / active.length : null },
        byStage: CONTRACT_STAGES.map((st) => ({ stage: st, label: CONTRACT_STAGE_LABELS[st], n: rows.filter((r) => r.stage === st).length, monthlyCents: rows.filter((r) => r.stage === st).reduce((a, r) => a + r.monthlyCents, 0) })),
        active: active.length,
        archived: rows.filter((r) => r.stage === 'arquivado').length,
        pendingValidation: rows.filter((r) => r.stage === 'cadastro_validacao').length,
        monthlyCents: active.reduce((a, r) => a + r.monthlyCents, 0),
        globalCents: active.reduce((a, r) => a + (r.totalCents ?? r.monthlyCents * (r.termMonths ?? 12)), 0),
        expiring: { d30: within(30).length, d60: within(60).length, d90: within(90).length },
        // representatividade de cada contrato no valor que vence na janela (maior primeiro)
        expiringMix: Object.fromEntries(([30, 60, 90] as const).map((n) => [`d${n}`, within(n).sort((a, b) => b.monthlyCents - a.monthlyCents).map((r) => ({ id: r.id, clientName: r.clientName, number: r.number, monthlyCents: r.monthlyCents }))])),
        atRisk: { n: atRisk.length, monthlyCents: atRisk.reduce((a, r) => a + r.monthlyCents, 0),
          // já vencidos e ainda ativos, sem renovação concluída nem encerramento decidido (entram no total, não nas janelas)
          expiredN: atRisk.filter((r) => !r.closureExpected && r.endAt && r.endAt < today).length,
          expiredCents: atRisk.filter((r) => !r.closureExpected && r.endAt && r.endAt < today).reduce((a, r) => a + r.monthlyCents, 0) },
        alerts: { open: alerts.length, overdue: alerts.filter((a) => a.dueAt && a.dueAt < today).length, byKind: Object.entries(alerts.reduce<Record<string, number>>((m, a) => ((m[a.kind] = (m[a.kind] ?? 0) + 1), m), {})).map(([kind, n]) => ({ kind, label: ALERT_LABELS[kind as AlertKind] ?? kind, n })) },
        nextExpiring: within(120).sort((a, b) => (a.endAt! < b.endAt! ? -1 : 1)).slice(0, 8),
        attention: rows.filter((r) => r.pendencies.overdue > 0).slice(0, 8),
      };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/contracts/calendar',
    summary: 'Calendário de obrigações: término, renovação, reajuste, garantias, prazos de processos, alertas e tarefas',
    tag: 'Contratos',
    module: 'contratos',
    query: z.object({ from: day, to: day }),
    handler: async ({ app, auth, query }) => {
      if (daysBetween(query.from, query.to) > 400 || query.to < query.from) throw unprocessable('Período de até 400 dias.');
      const rows = await listQuery(app.db).where(and(contractScope(auth), sql`${s.contracts.stage} <> 'arquivado'`));
      type Ev = { date: string; kind: string; label: string; contractId: string; number: string; client: string };
      const out: Ev[] = [];
      const push = (date: string | null | undefined, kind: string, label: string, r: (typeof rows)[number]) => { if (date && date >= query.from && date <= query.to) out.push({ date, kind, label, contractId: r.id, number: r.number, client: r.clientName }); };
      for (const r of rows) {
        push(r.endAt, 'termino', 'Término da vigência', r);
        if (r.endAt) push(addDays(r.endAt, -DEFAULT_CONTRACT_SETTINGS.renewalAlertDays), 'renovacao', 'Início da renovação (60 dias)', r);
        if (r.closureExpected) push(r.closureAt ?? r.endAt, 'encerramento', 'Encerramento previsto', r);
        push(r.guarantee?.expiresAt, 'garantia', `Vencimento da garantia${r.guarantee?.type ? ` (${r.guarantee.type})` : ''}`, r);
        if (r.adjustmentBaseDate) { const a = nextAnniversary(r.adjustmentBaseDate, query.from); if (a > r.adjustmentBaseDate) push(a, 'reajuste', `Data-base do reajuste${r.adjustmentIndex ? ` (${r.adjustmentIndex})` : ''}`, r); }
        push(r.nextActionAt, 'acao', r.nextAction ?? 'Próxima ação', r);
      }
      const ids = rows.map((r) => r.id);
      const byId = new Map(rows.map((r) => [r.id, r]));
      if (ids.length) {
        const procs = await app.db.select({ contractId: s.contractProcesses.contractId, kind: s.contractProcesses.kind, dueAt: s.contractProcesses.dueAt }).from(s.contractProcesses).where(and(inArray(s.contractProcesses.contractId, ids), eq(s.contractProcesses.status, 'aberto')));
        for (const p of procs) push(p.dueAt, `processo_${p.kind}`, `Prazo do processo de ${p.kind}`, byId.get(p.contractId)!);
        const acts = await app.db.select({ contractId: s.activities.contractId, title: s.activities.title, dueAt: s.activities.dueAt }).from(s.activities).where(and(inArray(s.activities.contractId, ids), sql`${s.activities.completedAt} is null`, sql`${s.activities.deletedAt} is null`, isNotNull(s.activities.dueAt)));
        for (const a of acts) push(a.dueAt!.toISOString().slice(0, 10), 'tarefa', a.title, byId.get(a.contractId!)!);
      }
      return { items: out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)) };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/contracts/reports/expiring',
    summary: 'Relatório mensal: contratos que vencem no mês (padrão: mês seguinte). format=csv para planilha.',
    tag: 'Contratos',
    module: 'contratos',
    query: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional(), format: z.enum(['json', 'csv']).default('json') }),
    handler: async ({ app, auth, query, reply }) => {
      await requireContractTab(app.db, auth, 'painel');
      if (query.format === 'csv') { requireAction(auth, 'exportar'); requireAction(auth, 'ver_financeiro', 'A planilha inclui valores financeiros que seu perfil não vê.'); }
      const now = new Date();
      const month = query.month ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 7);
      const from = `${month}-01`;
      const to = addDays(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 1)).toISOString().slice(0, 10), -1);
      const rows = await decorate(app.db, await listQuery(app.db).where(and(contractScope(auth), gte(v.endAt, from), lte(v.endAt, to))).orderBy(asc(v.endAt)));
      const procs = rows.length ? await app.db.select({ contractId: s.contractProcesses.contractId, cycleKey: s.contractProcesses.cycleKey, status: s.contractProcesses.status, outcome: s.contractProcesses.outcome }).from(s.contractProcesses).where(and(inArray(s.contractProcesses.contractId, rows.map((r) => r.id)), eq(s.contractProcesses.kind, 'renovacao'))) : [];
      const items = rows.map((r) => {
        const p = procs.find((x) => x.contractId === r.id && x.cycleKey === r.endAt);
        return { ...r, renewal: p ? (p.status === 'concluido' ? (p.outcome ?? 'concluida') : p.status === 'cancelado' ? 'cancelada' : 'em andamento') : r.closureExpected ? 'encerramento previsto' : 'não iniciada' };
      });
      if (query.format === 'csv') {
        const esc = (x: unknown) => { const t = String(x ?? ''); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
        const head = ['Contrato', 'Código', 'Cliente', 'Tipo', 'Regime', 'Objeto', 'Término', 'Dias restantes', 'Valor mensal', 'Responsável', 'Etapa', 'Renovação'];
        const lines = items.map((r) => [r.number, `CT-${r.code}`, r.clientName, r.kind, r.legalRegime, r.object, r.endAt, r.daysLeft, brl(r.monthlyCents), r.ownerName, CONTRACT_STAGE_LABELS[r.stage as keyof typeof CONTRACT_STAGE_LABELS], r.renewal].map(esc).join(';'));
        return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="contratos-vencendo-${month}.csv"`).send(`﻿${[head.join(';'), ...lines].join('\r\n')}\r\n`);
      }
      return { month, from, to, items, monthlyCents: items.reduce((a, r) => a + r.monthlyCents, 0) };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/contracts/reports/full',
    summary: 'Relatório completo de contratos: cadastro, datas, valores, faturamento no período, saldo, reajuste, garantia, processos e pendências. format=csv para planilha.',
    tag: 'Contratos',
    module: 'contratos',
    query: z.object({ from: day.optional(), to: day.optional(), status: z.enum(['ativos', 'encerrados', 'todos']).default('todos'), billingType: z.enum(BILLING_TYPES).optional(), kind: z.enum(CONTRACT_KINDS).optional(), stage: z.enum(CONTRACT_STAGES).optional(), ownerId: uuid.optional(), format: z.enum(['json', 'csv']).default('json') }),
    handler: async ({ app, auth, query, reply }) => {
      await requireContractTab(app.db, auth, 'painel');
      if (query.format === 'csv') { requireAction(auth, 'exportar'); requireAction(auth, 'ver_financeiro', 'A planilha inclui valores financeiros que seu perfil não vê.'); }
      const today = new Date().toISOString().slice(0, 10);
      const from = query.from ?? `${today.slice(0, 4)}-01-01`, to = query.to ?? today;
      if (to < from) throw unprocessable('Período inválido.');
      const where: (SQL | undefined)[] = [contractScope(auth)];
      if (query.status === 'ativos') where.push(sql`${s.contracts.stage} <> 'arquivado'`);
      if (query.status === 'encerrados') where.push(eq(s.contracts.stage, 'arquivado'));
      if (query.billingType) where.push(eq(s.contracts.billingType, query.billingType));
      if (query.kind) where.push(eq(s.contracts.kind, query.kind));
      if (query.stage) where.push(eq(s.contracts.stage, query.stage));
      if (query.ownerId) where.push(eq(s.contracts.commercialOwnerId, query.ownerId));
      const rows = await decorate(app.db, await listQuery(app.db).where(and(...where)).orderBy(asc(s.contacts.name), asc(v.number)));
      const ids = rows.map((r) => r.id);
      const extra = ids.length ? await app.db.select({ id: s.contracts.id, document: s.contacts.document, operationalOwnerId: s.contracts.operationalOwnerId, csmId: s.contracts.csmId, closureReason: s.contracts.closureReason, legalLimitAt: s.contracts.legalLimitAt, renewalAt: v.renewalAt, adjustmentRule: v.adjustmentRule, billingDay: v.billingDay, opportunityCode: s.opportunities.code })
        .from(s.contracts).innerJoin(v, and(eq(v.contractId, s.contracts.id), eq(v.version, s.contracts.currentVersion))).innerJoin(s.contacts, eq(s.contacts.id, s.contracts.contactId)).leftJoin(s.opportunities, eq(s.opportunities.id, s.contracts.opportunityId)).where(inArray(s.contracts.id, ids)) : [];
      const people = await app.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(eq(s.users.tenantId, auth.tenantId));
      const pname = (id: string | null | undefined) => (id ? people0.get(id) ?? '' : '');
      const ledger = ids.length ? await app.db.select({ contractId: s.contractLedger.contractId, kind: s.contractLedger.kind, amountCents: s.contractLedger.amountCents, occurredOn: s.contractLedger.occurredOn }).from(s.contractLedger).where(inArray(s.contractLedger.contractId, ids)) : [];
      const procs = ids.length ? await app.db.select({ contractId: s.contractProcesses.contractId, kind: s.contractProcesses.kind, status: s.contractProcesses.status }).from(s.contractProcesses).where(inArray(s.contractProcesses.contractId, ids)) : [];
      const extraBy = new Map(extra.map((e) => [e.id, e]));
      const ledBy = groupBy(ledger, (e) => e.contractId);
      const procBy = groupBy(procs, (p) => p.contractId);
      const people0 = new Map(people.map((p) => [p.id, p.name]));
      const items = rows.map((r) => {
        const x = extraBy.get(r.id);
        const led = ledBy.get(r.id) ?? [];
        const inP = led.filter((e) => e.occurredOn >= from && e.occurredOn <= to);
        const billedCents = r.billingType === 'recorrente'
          ? (r.validatedAt ? recurringBilledInPeriod(r.monthlyCents, r.billingStartAt ?? r.activationAt ?? r.startAt, r.archivedAt ? r.archivedAt.toISOString().slice(0, 10) : r.endAt, from, to) : 0)
          : r.billingType === 'frequente' ? inP.filter((e) => e.kind === 'faturamento').reduce((a, e) => a + e.amountCents, 0)
            : inP.reduce((a, e) => a + (e.kind === 'consumo' ? e.amountCents : e.kind === 'estorno' ? -e.amountCents : 0), 0);
        const totals = ledgerTotals(led);
        return {
          ...r, document: x?.document ?? null, operationalOwnerName: pname(x?.operationalOwnerId), csmName: pname(x?.csmId), closureReason: x?.closureReason ?? null, legalLimitAt: x?.legalLimitAt ?? null,
          renewalAt: x?.renewalAt ?? null, adjustmentRule: x?.adjustmentRule ?? null, billingDay: x?.billingDay ?? null, opportunityCode: x?.opportunityCode ?? null,
          billedCents, balance: isMeasured(r.billingType) ? totals : null,
          openProcesses: (procBy.get(r.id) ?? []).filter((p) => p.status === 'aberto').map((p) => p.kind),
        };
      });
      const sum = (list: typeof items, f: (r: (typeof items)[number]) => number) => list.reduce((a, r) => a + f(r), 0);
      const summary = {
        contracts: items.length, active: items.filter((r) => r.stage !== 'arquivado' && r.validatedAt).length, archived: items.filter((r) => r.stage === 'arquivado').length,
        monthlyCents: sum(items.filter((r) => r.stage !== 'arquivado'), (r) => r.monthlyCents), globalCents: sum(items.filter((r) => r.stage !== 'arquivado'), (r) => r.totalCents ?? r.monthlyCents * (r.termMonths ?? 12)),
        billedCents: sum(items, (r) => r.billedCents),
        byType: BILLING_TYPES.map((t) => ({ type: t, label: BILLING_TYPE_LABELS[t], n: items.filter((r) => r.billingType === t).length, monthlyCents: sum(items.filter((r) => r.billingType === t && r.stage !== 'arquivado'), (r) => r.monthlyCents), billedCents: sum(items.filter((r) => r.billingType === t), (r) => r.billedCents) })),
        byStage: CONTRACT_STAGES.map((st) => ({ stage: st, label: CONTRACT_STAGE_LABELS[st], n: items.filter((r) => r.stage === st).length })).filter((x) => x.n),
        measurement: { credited: sum(items, (r) => r.balance?.credited ?? 0), consumed: sum(items, (r) => r.balance?.consumed ?? 0), available: sum(items, (r) => r.balance?.available ?? 0) },
        pendencies: { alerts: sum(items, (r) => r.pendencies.alerts), overdue: sum(items, (r) => r.pendencies.overdue) },
      };
      if (query.format === 'csv') {
        const esc = (val: unknown) => { const t = String(val ?? ''); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
        const d = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
        const money = (c: number | null | undefined) => (c === null || c === undefined ? '' : (c / 100).toFixed(2).replace('.', ','));
        const cols: [string, (r: (typeof items)[number]) => unknown][] = [
          ['Código', (r) => `CT-${r.code}`], ['Número', (r) => r.number], ['Cliente', (r) => r.clientName], ['CPF/CNPJ', (r) => r.document], ['Categoria', (r) => SEGMENT_LABELS[r.segment as Segment] ?? r.segment],
          ['Tipo de contrato', (r) => BILLING_TYPE_LABELS[r.billingType as keyof typeof BILLING_TYPE_LABELS]], ['Público/privado', (r) => (r.kind === 'publico' ? 'Público' : 'Privado')], ['Regime', (r) => r.legalRegime],
          ['Etapa', (r) => CONTRACT_STAGE_LABELS[r.stage as keyof typeof CONTRACT_STAGE_LABELS]], ['Objeto', (r) => r.object],
          ['Responsável comercial', (r) => r.ownerName], ['Responsável operacional', (r) => r.operationalOwnerName], ['CSM', (r) => r.csmName],
          ['Assinatura', (r) => d(r.signedAt)], ['Início vigência', (r) => d(r.startAt)], ['Término vigência', (r) => d(r.endAt)], ['Prazo (meses)', (r) => r.termMonths], ['Dias restantes', (r) => (r.stage === 'arquivado' ? '' : r.daysLeft)],
          ['Renovação prevista', (r) => d(r.renewalAt)], ['Ativação técnica', (r) => d(r.activationAt)], ['Início faturamento', (r) => d(r.billingStartAt)], ['Dia faturamento', (r) => r.billingDay],
          ['Valor mensal (R$)', (r) => money(r.monthlyCents)], ['Valor global (R$)', (r) => money(r.totalCents)], [`Faturado ${d(from)} a ${d(to)} (R$)`, (r) => money(r.billedCents)],
          ['Saldo contratado (R$)', (r) => money(r.balance?.credited)], ['Saldo consumido (R$)', (r) => money(r.balance?.consumed)], ['Saldo disponível (R$)', (r) => money(r.balance?.available)],
          ['Índice reajuste', (r) => r.adjustmentIndex], ['Data-base', (r) => d(r.adjustmentBaseDate)], ['Regra de reajuste', (r) => r.adjustmentRule],
          ['Garantia', (r) => r.guarantee?.type], ['Vencimento garantia', (r) => d(r.guarantee?.expiresAt)], ['Limite legal', (r) => d(r.legalLimitAt)],
          ['ERP', (r) => r.erpRef], ['Renovado', (r) => (r.renewed ? 'Sim' : 'Não')], ['Encerramento previsto', (r) => (r.closureExpected ? `${d(r.closureAt)} ${r.closureReason ?? ''}`.trim() : '')],
          ['Processos abertos', (r) => r.openProcesses.join(', ')], ['Alertas abertos', (r) => r.pendencies.alerts], ['Alertas atrasados', (r) => r.pendencies.overdue],
          ['Próxima ação', (r) => r.nextAction], ['Data próxima ação', (r) => d(r.nextActionAt)], ['Versão', (r) => r.version], ['Validado em', (r) => (r.validatedAt ? r.validatedAt.toISOString().slice(0, 10).split('-').reverse().join('/') : '')], ['Oportunidade', (r) => (r.opportunityCode ? `OP-${r.opportunityCode}` : '')],
        ];
        const lines = [cols.map(([h]) => esc(h)).join(';'), ...items.map((r) => cols.map(([, f]) => esc(f(r))).join(';'))];
        return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="relatorio-contratos-${from}-a-${to}.csv"`).send(`\uFEFF${lines.join('\r\n')}\r\n`);
      }
      return { period: { from, to }, summary, items };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/contracts/processes',
    summary: 'Processos de renovação, reajuste, implantação ou encerramento (abertos ou concluídos)',
    tag: 'Contratos',
    module: 'contratos',
    query: z.object({ kind: z.enum(['implantacao', 'renovacao', 'reajuste', 'encerramento']), status: z.enum(['aberto', 'concluido', 'cancelado', 'todos']).default('aberto') }),
    handler: async ({ app, auth, query }) => {
      const rows = await app.db
        .select({ id: s.contractProcesses.id, contractId: s.contractProcesses.contractId, kind: s.contractProcesses.kind, cycleKey: s.contractProcesses.cycleKey, status: s.contractProcesses.status, steps: s.contractProcesses.steps, data: s.contractProcesses.data, dueAt: s.contractProcesses.dueAt, outcome: s.contractProcesses.outcome, openedAt: s.contractProcesses.openedAt, closedAt: s.contractProcesses.closedAt, contractKind: s.contracts.kind, code: s.contracts.code, number: v.number, clientName: s.contacts.name, monthlyCents: v.monthlyCents, endAt: v.endAt, ownerName: owner.name })
        .from(s.contractProcesses)
        .innerJoin(s.contracts, eq(s.contracts.id, s.contractProcesses.contractId))
        .innerJoin(v, and(eq(v.contractId, s.contracts.id), eq(v.version, s.contracts.currentVersion)))
        .innerJoin(s.contacts, eq(s.contacts.id, s.contracts.contactId))
        .leftJoin(owner, eq(owner.id, s.contractProcesses.ownerId))
        .where(and(contractScope(auth), eq(s.contractProcesses.kind, query.kind), query.status === 'todos' ? undefined : eq(s.contractProcesses.status, query.status)))
        .orderBy(sql`${s.contractProcesses.dueAt} asc nulls last`);
      return { items: rows };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/contracts/alerts',
    summary: 'Notificações dos contratos: responsável, prazo, status e histórico',
    tag: 'Contratos',
    module: 'contratos',
    query: z.object({ status: z.enum(['aberto', 'concluido', 'cancelado', 'todos']).default('aberto'), contractId: uuid.optional() }),
    handler: async ({ app, auth, query }) => {
      const resp = alias(s.users, 'al_owner');
      const rows = await app.db
        .select({ id: s.contractAlerts.id, contractId: s.contractAlerts.contractId, kind: s.contractAlerts.kind, cycleKey: s.contractAlerts.cycleKey, dueAt: s.contractAlerts.dueAt, status: s.contractAlerts.status, detail: s.contractAlerts.detail, emails: s.contractAlerts.emails, activityIds: s.contractAlerts.activityIds, createdAt: s.contractAlerts.createdAt, resolvedAt: s.contractAlerts.resolvedAt, resolution: s.contractAlerts.resolution, ownerId: s.contractAlerts.ownerId, ownerName: resp.name, number: v.number, clientName: s.contacts.name, code: s.contracts.code })
        .from(s.contractAlerts)
        .innerJoin(s.contracts, eq(s.contracts.id, s.contractAlerts.contractId))
        .innerJoin(v, and(eq(v.contractId, s.contracts.id), eq(v.version, s.contracts.currentVersion)))
        .innerJoin(s.contacts, eq(s.contacts.id, s.contracts.contactId))
        .leftJoin(resp, eq(resp.id, s.contractAlerts.ownerId))
        .where(and(contractScope(auth), query.status === 'todos' ? undefined : eq(s.contractAlerts.status, query.status), query.contractId ? eq(s.contractAlerts.contractId, query.contractId) : undefined))
        .orderBy(sql`${s.contractAlerts.dueAt} asc nulls last`)
        .limit(500);
      return { items: rows.map((r) => ({ ...r, label: ALERT_LABELS[r.kind as AlertKind] ?? r.kind })) };
    },
  }),
  defineRoute({
    method: 'POST',
    url: '/contracts/alerts/:id/resolve',
    summary: 'Conclui ou cancela uma notificação com a providência tomada',
    tag: 'Contratos',
    module: 'contratos',
    params: IdParams,
    body: z.object({ status: z.enum(['concluido', 'cancelado']).default('concluido'), resolution: z.string().trim().min(3).max(500) }),
    handler: async ({ app, auth, params, body, req }) => {
      const [a] = await app.db.select().from(s.contractAlerts).where(and(eq(s.contractAlerts.id, params.id), eq(s.contractAlerts.tenantId, auth.tenantId))).limit(1);
      if (!a) throw notFound();
      const c = await loadContract(app.db, auth, a.contractId);
      if (a.status !== 'aberto') throw unprocessable('Esta notificação já foi encerrada.');
      if (a.ownerId !== auth.userId && !canManage(auth) && c.commercialOwnerId !== auth.userId) throw forbidden('Só o responsável pela notificação ou a gestão de contratos pode concluí-la.');
      await app.db.update(s.contractAlerts).set({ status: body.status, resolution: body.resolution, resolvedAt: new Date(), resolvedBy: auth.userId }).where(eq(s.contractAlerts.id, a.id));
      await addEvent(app.db, auth.tenantId, c.id, auth.userId, 'alerta_resolvido', `Notificação ${ALERT_LABELS[a.kind as AlertKind] ?? a.kind} ${body.status === 'concluido' ? 'concluída' : 'cancelada'}: ${body.resolution}`, { alertId: a.id });
      await audit(app.db, req, { action: 'contract.alert.resolve', entityType: 'contract', entityId: c.id, metadata: { alertId: a.id, status: body.status } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST',
    url: '/contracts/alerts/run',
    summary: 'Roda agora o monitoramento de vigências desta empresa (o agendamento diário faz o mesmo)',
    tag: 'Contratos',
    module: 'contratos',
    min: 'total',
    handler: async ({ app, auth, req }) => {
      const r = await runContractAlerts(app.db, app.config, { tenantId: auth.tenantId });
      await audit(app.db, req, { action: 'contract.alerts.run', entityType: 'tenant', entityId: auth.tenantId, metadata: r });
      return r;
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/contracts/:id',
    summary: 'Ficha do contrato: cliente, versão atual, histórico de versões, processos, alertas e documentos',
    tag: 'Contratos',
    module: 'contratos',
    params: IdParams,
    handler: async ({ app, auth, params }) => {
      const c = await loadContract(app.db, auth, params.id);
      const versions = await app.db.select().from(s.contractVersions).where(eq(s.contractVersions.contractId, c.id)).orderBy(desc(s.contractVersions.version));
      const cur = versions.find((x) => x.version === c.currentVersion)!;
      const [contact] = await app.db.select({ id: s.contacts.id, name: s.contacts.name, document: s.contacts.document, email: s.contacts.email, phone: s.contacts.phone, segment: s.contacts.segment, city: s.contacts.city }).from(s.contacts).where(eq(s.contacts.id, c.contactId)).limit(1);
      const [address] = await app.db.select().from(s.addresses).where(or(eq(s.addresses.contactId, c.contactId), c.customerId ? eq(s.addresses.customerId, c.customerId) : undefined)).orderBy(desc(s.addresses.validFrom)).limit(1);
      const [opp] = c.opportunityId ? await app.db.select({ id: s.opportunities.id, code: s.opportunities.code, title: s.opportunities.title, stage: s.opportunities.stage, handoffStage: s.opportunities.handoffStage }).from(s.opportunities).where(and(eq(s.opportunities.id, c.opportunityId), sourceOpportunityScope(auth))).limit(1) : [];
      const people = await app.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(inArray(s.users.id, [c.commercialOwnerId, c.operationalOwnerId, c.csmId, c.adminOwnerId, c.validatedBy, c.archiveResponsibleId].filter((x): x is string => !!x)));
      const name = (id: string | null) => people.find((p) => p.id === id)?.name ?? null;
      const processes = await app.db.select().from(s.contractProcesses).where(eq(s.contractProcesses.contractId, c.id)).orderBy(desc(s.contractProcesses.openedAt));
      const alerts = await app.db.select().from(s.contractAlerts).where(eq(s.contractAlerts.contractId, c.id)).orderBy(desc(s.contractAlerts.createdAt));
      const today = new Date().toISOString().slice(0, 10);
      const pend = (await openPendencies(app.db, [c.id])).get(c.id) ?? { alerts: 0, overdue: 0, steps: 0 };
      return {
        ...c,
        commercialOwnerName: name(c.commercialOwnerId), operationalOwnerName: name(c.operationalOwnerId), csmName: name(c.csmId), adminOwnerName: name(c.adminOwnerId), validatedByName: name(c.validatedBy), archiveResponsibleName: name(c.archiveResponsibleId),
        current: cur, versions, contact, address: address ?? null, opportunity: opp ?? null, processes,
        alerts: alerts.map((a) => ({ ...a, label: ALERT_LABELS[a.kind as AlertKind] ?? a.kind })),
        daysLeft: cur.endAt ? daysBetween(today, cur.endAt) : null, pendencies: pend,
        permissions: { edit: canEdit(auth, c), manage: canManage(auth), validate: c.stage === 'cadastro_validacao' && canManage(auth), delete: auth.actions.arquivar },
      };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/contracts/commercial-owners',
    summary: 'Quem pode ser responsável comercial de contrato: pessoas com acesso ao módulo Contratos',
    tag: 'Contratos',
    module: 'contratos',
    handler: async ({ app, auth }) => ({ userIds: [...(await usersWithModule(app.db, auth.tenantId, 'contratos', 'contratos'))] }),
  }),

  defineRoute({
    method: 'POST',
    url: '/contracts/:id/excluir',
    summary: 'Exclui o contrato de forma definitiva, com tudo o que pertence a ele (itens, medições, faturamento, documentos, versões e livros). Não dá para desfazer: exige digitar o código e o motivo; fica na auditoria um retrato do que foi apagado.',
    tag: 'Contratos',
    module: 'contratos',
    params: IdParams,
    rateLimit: () => ({ max: 10, timeWindow: '10 minutes' }),
    body: z.object({ confirm: z.string().trim().max(40), reason: z.string().trim().min(10, 'Explique o motivo (pelo menos 10 caracteres).').max(500) }),
    handler: async ({ app, auth, req, params, body }) => {
      if (!auth.actions.arquivar) throw forbidden('Seu perfil não pode arquivar nem excluir registros.');
      const [c] = await app.db.select().from(s.contracts).where(and(eq(s.contracts.id, params.id), contractScope(auth))).limit(1);
      if (!c) throw notFound();
      const code = `CT-${c.code}`;
      if (body.confirm.toUpperCase() !== code) throw unprocessable(`Digite exatamente ${code} para confirmar.`, [{ path: 'confirm', message: 'Código diferente do contrato' }]);
      const counted = await app.db.execute<{ lines: number; measurements: number; documents: number; tasks: number }>(sql`select
        (select count(*)::int from contract_lines where contract_id = ${c.id}) as lines,
        (select count(*)::int from contract_measurements where contract_id = ${c.id}) as measurements,
        (select count(*)::int from contract_documents where contract_id = ${c.id}) as documents,
        (select count(*)::int from activities where contract_id = ${c.id} and deleted_at is null) as tasks`);
      const [version] = await app.db.select({ number: s.contractVersions.number, object: s.contractVersions.object, monthlyCents: s.contractVersions.monthlyCents, totalCents: s.contractVersions.totalCents, startAt: s.contractVersions.startAt, endAt: s.contractVersions.endAt })
        .from(s.contractVersions).where(eq(s.contractVersions.contractId, c.id)).orderBy(desc(s.contractVersions.version)).limit(1);
      await app.db.transaction(async (tx) => {
        // só dentro desta exclusão os livros imutáveis do contrato podem ser apagados
        await tx.execute(sql`select set_config('isp.allow_purge', 'on', true)`);
        // ligações sem chave estrangeira: tarefas só do contrato vão para a lixeira; as que têm outra ligação, conversas, projetos e oportunidades ficam sem o vínculo
        await tx.execute(sql`update activities set deleted_at = now(), contract_id = null where contract_id = ${c.id} and opportunity_id is null and contact_id is null and project_id is null and deleted_at is null`);
        await tx.execute(sql`update activities set contract_id = null where contract_id = ${c.id}`);
        await tx.execute(sql`update cs_visits set contract_ids = array_remove(contract_ids, ${c.id}::uuid) where ${c.id}::uuid = any(contract_ids)`);
        // e-mails enviados são registro imutável (correspondência real): ficam como estão, com a referência ao contrato excluído
        await tx.execute(sql`update mail_threads set contract_id = null where contract_id = ${c.id}`);
        await tx.execute(sql`update opportunities set measurement_contract_id = null where measurement_contract_id = ${c.id}`);
        await tx.execute(sql`update projects set contract_id = null where contract_id = ${c.id}`);
        await tx.execute(sql`select isp_purge_where('contracts'::regclass, ${`id = '${c.id}'`})`);
        await audit(tx, req, { action: 'contract.deleted', entityType: 'contract', entityId: c.id, metadata: { code, reason: body.reason, stage: c.stage, contactId: c.contactId, opportunityId: c.opportunityId, validatedAt: c.validatedAt, version: version ?? null, removed: counted.rows[0] } });
      });
      return { ok: true, code };
    },
  }),
  defineRoute({
    method: 'PUT',
    url: '/contracts/:id',
    bodyLimit: 3_000_000,
    summary: 'Edita o contrato. Mudança nos dados contratuais gera nova versão (INSERT) com motivo; a anterior fica preservada.',
    tag: 'Contratos',
    module: 'contratos',
    params: IdParams,
    body: UpdateBody,
    handler: async ({ app, auth, params, body, req }) => {
      const c = await loadContract(app.db, auth, params.id);
      if (!canEdit(auth, c)) throw forbidden('Você não pode editar este contrato.');
      if (c.stage === 'arquivado') throw unprocessable('Contrato arquivado não pode ser alterado.');
      // a tela manda o formulário inteiro: só o que mudou de fato nos dados contratuais gera versão, pede motivo e permissão de valores
      if (body.version) {
        const cur = await currentVersion(app.db, c) as unknown as Record<string, unknown>;
        // compara pelo conteúdo: ordem das chaves, campos vazios, item sem tipo (= recorrente) e relatório não exigido (= nenhum) não contam como mudança
        const canon = (k: string, v: unknown): unknown => {
          if (k === 'reportTerms' && v && !(v as ReportTerms).required) return null;
          if (k === 'items' && Array.isArray(v)) return v.map((i) => canon('', { kind: 'recorrente', ...(i as object) }));
          if (Array.isArray(v)) return v.map((x) => canon('', x));
          if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null && x !== undefined && x !== '').sort(([x], [y]) => x.localeCompare(y)).map(([kk, x]) => [kk, canon('', x)]));
          return v ?? null;
        };
        const same = (k: string, a: unknown, b: unknown) => JSON.stringify(canon(k, a)) === JSON.stringify(canon(k, b));
        const changed = Object.fromEntries(Object.entries(body.version).filter(([k, v]) => v !== undefined && !same(k, v, cur[k])));
        body.version = Object.keys(changed).length ? (changed as typeof body.version) : undefined;
      }
      // depois de validado, os dados contratuais travam: só mudam por aditivo (27/11/2026). Cadastro operacional segue editável.
      if (c.validatedAt) {
        // campo ainda vazio pode ser preenchido (completar o cadastro não é mudar o contrato); o que já tem valor só por aditivo
        const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
        const curV = body.version ? (await currentVersion(app.db, c)) as unknown as Record<string, unknown> : {};
        if (body.correction && (body.reason ?? '').length < 10) throw unprocessable('Na correção de lançamento da vigência, explique o erro no motivo (ex.: prazo gravado como 24 meses; o contrato é de 12).', [{ path: 'reason', message: 'Obrigatório' }]);
        // correção da vigência: só as datas e o prazo mudam; produtos e valores que o formulário reenviou (recalculados na tela) são ignorados e recalculados aqui
        if (body.correction && body.version) {
          for (const k of CONTRACT_LOCKED_FIELDS) if (!(TERM_FIELDS as readonly string[]).includes(k)) delete (body.version as Record<string, unknown>)[k];
          if (!Object.keys(body.version).length) body.version = undefined;
          // a correção de lançamento não desfaz um aditivo: a vigência não volta para antes do fim dado pela última prorrogação
          const newEnd = body.version?.endAt as string | null | undefined;
          if (newEnd) {
            const [ad] = await app.db.select({ endAt: s.contractVersions.endAt, reason: s.contractVersions.reason }).from(s.contractVersions)
              .where(and(eq(s.contractVersions.contractId, c.id), eq(s.contractVersions.changeKind, 'aditivo'), sql`${s.contractVersions.endAt} is not null`))
              .orderBy(desc(s.contractVersions.version)).limit(1);
            if (ad?.endAt && newEnd < ad.endAt) throw unprocessable(`A vigência foi prorrogada por aditivo até ${ad.endAt.split('-').reverse().join('/')} (${(ad.reason ?? '').slice(0, 80)}). A correção de lançamento não volta para antes disso; para encurtar, registre um aditivo.`, [{ path: 'endAt', message: 'Antes do fim do aditivo' }]);
          }
        }
        const lockedV = body.version ? Object.keys(body.version).filter((k) => (CONTRACT_LOCKED_FIELDS as readonly string[]).includes(k) && !empty(curV[k]) && !(body.correction && (TERM_FIELDS as readonly string[]).includes(k))) : [];
        const lockedH = (['kind', 'billingType', 'legalRegime', 'legalLimitAt', 'renewalClause'] as const).filter((k) => body[k] !== undefined && JSON.stringify(body[k] ?? null) !== JSON.stringify((c as Record<string, unknown>)[k] ?? null) && (k === 'kind' || k === 'billingType' || k === 'legalRegime' || !empty((c as Record<string, unknown>)[k])));
        const locked = [...lockedH, ...lockedV];
        if (locked.length) throw unprocessable(`Contrato validado: ${locked.map((k) => CONTRACT_FIELD_LABELS[k] ?? k).join(', ')} só muda${locked.length > 1 ? 'm' : ''} por aditivo.`, locked.map((k) => ({ path: k, message: 'Só por aditivo' })));
      }
      if (body.version && (body.version.items !== undefined || body.version.monthlyCents !== undefined || body.version.totalCents !== undefined)) requireAction(auth, 'editar_valores_contrato');
      if (c.validatedAt && body.version && !body.reason) throw unprocessable(`Informe o motivo da alteração (fica no histórico da versão). Mudou: ${Object.keys(body.version).join(', ')}.`, [{ path: 'reason', message: 'Obrigatório' }]);
      await assertUsers(app.db, auth, [body.commercialOwnerId, body.operationalOwnerId, body.csmId, body.adminOwnerId]);
      await assertCommercialOwner(app.db, auth.tenantId, body.commercialOwnerId, c.commercialOwnerId);
      const out = await app.db.transaction(async (tx) => {
        const header: Partial<ContractRow> = {};
        for (const k of ['kind', 'billingType', 'legalRegime', 'commercialOwnerId', 'operationalOwnerId', 'csmId', 'adminOwnerId', 'legalLimitAt', 'nextAction', 'nextActionAt', 'branchId', 'renewalClause'] as const) if (body[k] !== undefined) (header as Record<string, unknown>)[k] = body[k];
        if (header.branchId) await assertBranch(tx, auth.tenantId, header.branchId);
        if (header.kind === 'privado') header.legalRegime = 'privado';
        const changedHeader = Object.keys(header).filter((k) => JSON.stringify((header as Record<string, unknown>)[k]) !== JSON.stringify((c as Record<string, unknown>)[k]));
        if (changedHeader.length) {
          await tx.update(s.contracts).set({ ...header, updatedAt: new Date(), rowVersion: sql`${s.contracts.rowVersion} + 1` }).where(eq(s.contracts.id, c.id));
          await addEvent(tx, auth.tenantId, c.id, auth.userId, 'cadastro_alterado', `Alterou ${changedHeader.join(', ')}`, { changed: changedHeader });
        }
        let version = c.currentVersion;
        if (body.version) {
          const cur = await currentVersion(tx, c);
          const patch: Record<string, unknown> = { ...body.version };
          const startAt = (patch.startAt as string | null | undefined) ?? cur.startAt;
          const termMonths = (patch.termMonths as number | null | undefined) ?? cur.termMonths;
          if ((patch.termMonths !== undefined || patch.startAt !== undefined) && patch.endAt === undefined && startAt && termMonths) patch.endAt = endFromTerm(startAt, termMonths);
          const endAt = patch.endAt === undefined ? cur.endAt : (patch.endAt as string | null);
          if (patch.endAt !== undefined && patch.endAt !== cur.endAt && patch.renewalAt === undefined && endAt) patch.renewalAt = addDays(endAt, 1);
          if (startAt && endAt && endAt < startAt) throw unprocessable('O término da vigência é anterior ao início.', [{ path: 'version.endAt', message: 'Término antes do início' }]);
          // valor global e quantidade dos recorrentes no Controle de Empenhos são os do período de vigência (franquia × prazo)
          const termChanged = body.version.termMonths !== undefined || body.version.startAt !== undefined || body.version.endAt !== undefined;
          const correctionTerm = c.validatedAt && body.correction && termChanged && termMonths ? termMonths : null;
          if (body.version.items !== undefined || body.version.termMonths !== undefined || correctionTerm) {
            // valor global = o do período (recorrente × prazo do período + venda/consumo); renovações não somam ao global
            const amounts = contractValuesFromItems(body.version.items ?? cur.items,
              body.version.termMonths === undefined ? cur.termMonths : body.version.termMonths);
            if (body.version.items !== undefined && patch.monthlyCents === undefined) patch.monthlyCents = amounts.monthlyCents;
            const previous = contractValuesFromItems(cur.items, cur.termMonths);
            if (patch.totalCents === undefined && (cur.totalCents == null || cur.totalCents === previous.totalCents || (c.validatedAt && body.correction))) patch.totalCents = amounts.totalCents;
            if (c.validatedAt && body.correction && patch.monthlyCents === undefined) patch.monthlyCents = amounts.monthlyCents;
          }
          if (patch.reportTerms !== undefined) patch.reportTerms = normalizeVersion({ reportTerms: patch.reportTerms as ReportTerms | null }).reportTerms;
          if ((patch.reportTerms as ReportTerms | null)?.validatorId) await assertUsers(tx, auth, [(patch.reportTerms as ReportTerms).validatorId]);
          const svc = patch.serviceType === undefined ? cur.serviceType : (patch.serviceType as string | null);
          if (patch.serviceType !== undefined && !needsZenith(svc)) patch.zenith = null;
          if (needsZenith(svc) && !(patch.zenith === undefined ? cur.zenith : patch.zenith)) throw unprocessable('Serviço de telecom: preencha o cadastro Zenith.', [{ path: 'version.zenith', message: 'Obrigatório' }]);
          if (!c.validatedAt && (body.version.items !== undefined || body.version.termMonths !== undefined)) {
            await syncDraftRecurringLines(tx, c.id, cur, body.version.items ?? cur.items,
              body.version.termMonths === undefined ? cur.termMonths : body.version.termMonths);
          }
          // contrato validado com prazo corrigido: a quantidade na vigência dos itens recorrentes acompanha (franquia × meses)
          if (correctionTerm) {
            const months = correctionTerm;
            const d = await controlData(tx, c.id);
            const st = controlState(d, { startAt: (patch.startAt as string | undefined) ?? cur.startAt, endAt: (patch.endAt as string | undefined) ?? cur.endAt });
            for (const l of d.raw.lines.filter((x) => x.classification === 'recorrente' && (x.monthlyQty4 ?? 0) > 0)) {
              const qty4 = l.monthlyQty4! * months;
              const b = st.bal.find((x) => x.lineId === l.id);
              const floor = Math.max(b?.committed4 ?? 0, (b?.executed4 ?? 0) + (b?.pending4 ?? 0));
              if (qty4 < floor) throw unprocessable(`Item ${l.itemNumber}: com ${months} meses a quantidade na vigência ficaria ${(qty4 / 10_000).toLocaleString('pt-BR')}, abaixo do que já foi empenhado ou medido (${(floor / 10_000).toLocaleString('pt-BR')}).`);
              if (qty4 !== l.qty4) await tx.update(s.contractLines).set({ qty4, updatedAt: new Date() }).where(eq(s.contractLines.id, l.id));
            }
          }
          const r = await newVersion(tx, c, auth.userId, patch as VersionPatch, 'edicao', body.correction ? `Correção de lançamento da vigência: ${body.reason}` : body.reason ?? 'Ajuste no cadastro antes da validação');
          await syncZenithSlas(tx, auth.tenantId, c.id, body.version.zenith, auth.userId);
          version = r.version;
        }
        return { version, changedHeader };
      });
      await audit(app.db, req, { action: 'contract.update', entityType: 'contract', entityId: c.id, metadata: { version: out.version, header: out.changedHeader, reason: body.reason } });
      // relatório mensal exigido com configuração nova: avisa a inclusão na rotina (uma vez por configuração)
      if ((body.version as { reportTerms?: ReportTerms | null } | undefined)?.reportTerms?.required) await reportOnboarding(app.db, app.config, c.id);
      // já está no Zenith e mudou algo que ele recebe: reenvia sozinho (falha fica no histórico da aba Zenith)
      await zenithAutoSync(app.db, auth.tenantId, [c.id], auth.userId);
      return { ok: true, version: out.version };
    },
  }),

  defineRoute({
    method: 'POST',
    url: '/contracts/:id/validate',
    summary: 'Valida o cadastro: abre a implantação, pede ERP e provisionamento ao Financeiro, avisa a entrega e passa a negociação para Sucesso do Cliente',
    tag: 'Contratos',
    module: 'contratos',
    params: IdParams,
    /** contrato por medição sem saldo: o crédito inicial confirmado na própria validação (vai para o extrato como um crédito comum) */
    body: z.object({ initialCreditCents: z.number().int().min(1).max(1_000_000_000_000).optional() }).optional(),
    handler: async ({ app, auth, params, req, body }) => {
      requireAction(auth, 'validar_contrato');
      const c = await loadContract(app.db, auth, params.id);
      if (c.stage !== 'cadastro_validacao') throw unprocessable('Este contrato já foi validado.');
      if (!canManage(auth)) throw forbidden('A validação é feita por Administração, Inteligência Comercial, Diretoria ou gerência.');
      const cur = await currentVersion(app.db, c);
      const missing = [
        !cur.signedAt && 'data de assinatura', !cur.startAt && 'início da vigência', !cur.endAt && 'término da vigência', c.billingType === 'recorrente' && !cur.monthlyCents && 'valor mensal',
!isMeasured(c.billingType) && !cur.items.length && 'produtos e serviços',
        c.kind === 'publico' && !cur.publicTerms?.agency && 'órgão contratante',
      ].filter(Boolean);
      // uma mensagem só, dizendo o que falta (sem repetir cada item como erro de campo)
      if (missing.length) throw unprocessable(`Complete antes de validar: ${missing.join('; ')}.`);
      const cfg = await contractSettingsOf(app.db, auth.tenantId);
      const today = new Date().toISOString().slice(0, 10);
      // saldo e empenhos não impedem a validação (importação inicial): ficam como pendência, lançados depois em Execução
      const hasCredit = isMeasured(c.billingType) ? (await ledgerOf(app.db, c.id)).totals.credited > 0 : true;
      const credit = isMeasured(c.billingType) && body?.initialCreditCents && !hasCredit ? body.initialCreditCents : 0;
      const result = await app.db.transaction(async (tx) => {
        if (credit) {
          const [e] = await tx.insert(s.contractLedger).values({ tenantId: auth.tenantId, contractId: c.id, kind: 'credito', amountCents: credit, occurredOn: cur.startAt ?? today, description: 'Saldo inicial informado na validação do cadastro', createdBy: auth.userId }).returning({ id: s.contractLedger.id });
          await addEvent(tx, auth.tenantId, c.id, auth.userId, 'credito', `Crédito de saldo de ${brl(credit)}: saldo inicial informado na validação do cadastro`, { ledgerId: e!.id, amountCents: credit });
        }
        await tx.update(s.contracts).set({ validatedAt: new Date(), validatedBy: auth.userId, nextAction: 'Cadastrar no ERP e provisionar faturamento', nextActionAt: addDays(today, cfg.provisioningSlaDays), updatedAt: new Date(), rowVersion: sql`${s.contracts.rowVersion} + 1` }).where(eq(s.contracts.id, c.id));
        c.validatedAt = new Date();
        await addEvent(tx, auth.tenantId, c.id, auth.userId, 'validado', 'Cadastro validado', null);
        await setStage(tx, c, auth.userId, 'implantacao', 'cadastro validado; implantação iniciada');
        await openProcess(tx, c, 'implantacao', 'inicial', auth.userId, {}, addDays(today, cfg.implantationSlaDays), c.operationalOwnerId ?? c.commercialOwnerId);
        const sum = await contractSummary(tx, c, app.config);
        const client = sum.contact?.name ?? '';
        const record = async (kind: AlertKind, cycleKey: string, dueAt: string, ownerId: string | null, tasks: string[], emails: { to: string; status: string; error: string | null }[], detail: string) => {
          await tx.insert(s.contractAlerts).values({ tenantId: auth.tenantId, contractId: c.id, kind, cycleKey, dueAt, ownerId, activityIds: tasks, emails, detail }).onConflictDoNothing();
        };
        // 1. ERP: sem integração configurada, vira tarefa com referência a informar (nada é marcado como feito)
        const erpPeople = await sectorOwners(tx, auth.tenantId, ['administracao', 'financeiro'], [c.commercialOwnerId]);
        const erpTasks: string[] = [];
        for (const p of erpPeople.slice(0, 3)) erpTasks.push(await createTask(tx, c, p.id, `Cadastrar/atualizar no ERP: contrato ${cur.number} – ${client}`, `A integração automática com o ERP ainda não está configurada. Cadastre no ERP e registre o código na etapa “Cadastrar/atualizar no ERP” do contrato.\n\n${sum.text}`, new Date(`${addDays(today, 2)}T12:00:00Z`), auth.userId, 'alta'));
        await addEvent(tx, auth.tenantId, c.id, auth.userId, 'erp_solicitado', `Cadastro no ERP solicitado (integração não configurada: tarefa para ${erpPeople.map((p) => p.name).join(', ') || 'ninguém'})`, { tasks: erpTasks });
        // 2. provisionamento do faturamento (Financeiro), com e-mail
        const fin = await sectorOwners(tx, auth.tenantId, ['financeiro'], [c.commercialOwnerId]);
        const finTasks: string[] = [];
        for (const p of fin.slice(0, 3)) finTasks.push(await createTask(tx, c, p.id, `Provisionar faturamento: contrato ${cur.number} – ${client}`, sum.text, new Date(`${addDays(today, cfg.provisioningSlaDays)}T12:00:00Z`), auth.userId, 'alta'));
        const finTo = cfg.financeEmail ? [cfg.financeEmail] : fin.map((p) => p.email);
        const finMails = [];
        for (const to of finTo) finMails.push(await mailTo(tx, c, 'contrato_provisionamento', to, `Provisionamento de faturamento – Contrato ${cur.number} – ${client}`, `Solicitação de provisionamento do faturamento do contrato abaixo, validado em ${today}.\n\nDatas: assinatura ${cur.signedAt}; início da vigência ${cur.startAt}; ativação técnica ${cur.activationAt ?? 'a definir pela implantação'}; início do faturamento ${cur.billingStartAt ?? 'a definir'}.\n\n${sum.text}\n\nConfirme na etapa “Provisionamento do faturamento” do contrato.`, auth.userId));
        await record('provisionamento', today, addDays(today, cfg.provisioningSlaDays), fin[0]?.id ?? c.commercialOwnerId, finTasks, finMails, 'Provisionamento de faturamento solicitado ao Financeiro.');
        await addEvent(tx, auth.tenantId, c.id, auth.userId, 'provisionamento_solicitado', `Provisionamento solicitado ao Financeiro. E-mails: ${finMails.map((m) => `${m.to} (${m.status})`).join(', ') || 'nenhum destinatário (configure o e-mail do Financeiro)'}`, { emails: finMails, tasks: finTasks });
        // 3. implantação e entrega
        const ops = await sectorOwners(tx, auth.tenantId, ['implantacao'], [c.operationalOwnerId, c.commercialOwnerId]);
        const opsTasks: string[] = [];
        for (const p of ops.slice(0, 3)) opsTasks.push(await createTask(tx, c, p.id, `Implantação e entrega: ${client}`, sum.text, new Date(`${addDays(today, 5)}T12:00:00Z`), auth.userId));
        const opsTo = cfg.deliveryEmail ? [cfg.deliveryEmail] : ops.map((p) => p.email);
        const opsMails = [];
        for (const to of opsTo) opsMails.push(await mailTo(tx, c, 'contrato_implantacao', to, `Nova implantação – Contrato ${cur.number} – ${client}`, `Contrato validado e pronto para implantação.\n\n${sum.text}`, auth.userId));
        await record('implantacao', today, addDays(today, cfg.implantationSlaDays), ops[0]?.id ?? c.commercialOwnerId, opsTasks, opsMails, 'Time de implantação e entrega notificado.');
        await addEvent(tx, auth.tenantId, c.id, auth.userId, 'implantacao_notificada', `Implantação notificada. E-mails: ${opsMails.map((m) => `${m.to} (${m.status})`).join(', ') || 'nenhum destinatário'}`, { emails: opsMails, tasks: opsTasks });
        // 4. documento assinado
        const [signed] = await tx.select({ id: s.contractDocuments.id }).from(s.contractDocuments).where(and(eq(s.contractDocuments.contractId, c.id), eq(s.contractDocuments.category, 'CONTRATO'), eq(s.contractDocuments.signed, true), sql`${s.contractDocuments.deletedAt} is null`)).limit(1);
        if (!signed) await record('documento_pendente', `contrato:${today}`, addDays(today, 7), c.commercialOwnerId, [], [], 'Anexar o contrato assinado.');
        // 5. negociação: histórico e Sucesso do Cliente, preservando a oportunidade
        if (c.opportunityId && c.arpId) {
          // contratação decorrente de ata: fica no comercial, sem negócio novo no Sucesso do Cliente; acompanhamento por tarefas
          const ev = (type: string, payload: Record<string, unknown>) => tx.insert(s.opportunityEvents).values({ tenantId: auth.tenantId, opportunityId: c.opportunityId!, type, actorId: auth.userId, payload: { contractId: c.id, number: cur.number, ...payload } });
          await ev('contrato_validado', {});
          await ev('erp_solicitado', { tasks: erpTasks.length });
          await ev('provisionamento_solicitado', { emails: finMails });
          await ev('implantacao_notificada', { emails: opsMails });
          await ev('ata_operacional', { arpId: c.arpId });
        } else if (c.opportunityId) {
          await tx.update(s.opportunities).set({ handoffStage: 'sucesso_cliente', updatedAt: new Date() }).where(eq(s.opportunities.id, c.opportunityId));
          const ev = (type: string, payload: Record<string, unknown>) => tx.insert(s.opportunityEvents).values({ tenantId: auth.tenantId, opportunityId: c.opportunityId!, type, actorId: auth.userId, payload: { contractId: c.id, number: cur.number, ...payload } });
          await ev('contrato_validado', {});
          await ev('erp_solicitado', { tasks: erpTasks.length });
          await ev('provisionamento_solicitado', { emails: finMails });
          await ev('implantacao_notificada', { emails: opsMails });
          await ev('sucesso_cliente', {});
          await handoffContractToCs(tx, auth.tenantId, auth.userId, { id: c.id, opportunityId: c.opportunityId, arpId: c.arpId }, app.config);
        } else if (!c.arpId) {
          // contrato sem negociação de origem também vai para o card da conta no Sucesso do Cliente
          await handoffContractToCs(tx, auth.tenantId, auth.userId, { id: c.id, opportunityId: null, arpId: null }, app.config);
        }
        return { erp: { status: 'pendente_integracao', tasks: erpTasks.length }, provisioning: { emails: finMails, tasks: finTasks.length }, delivery: { emails: opsMails, tasks: opsTasks.length } };
      });
      await audit(app.db, req, { action: 'contract.validate', entityType: 'contract', entityId: c.id, metadata: result });
      // pendências que não bloqueiam: saldo (medição) e empenhos (público), lançados depois em Execução e no Controle de Empenhos
      const later: string[] = [];
      if (isMeasured(c.billingType) && !hasCredit && !credit) later.push('saldo do contrato (crédito em Execução → Extrato)');
      if (c.kind === 'publico') {
        const [{ n }] = (await app.db.execute<{ n: number }>(sql`select count(*)::int n from contract_commitments where contract_id = ${c.id}`)).rows as [{ n: number }];
        if (!n) later.push('notas de empenho (Controle de Empenhos)');
      }
      return { ok: true, ...result, credited: credit, later };
    },
  }),

  defineRoute({
    method: 'POST',
    url: '/contracts/:id/stage',
    summary: 'Move o contrato no funil. Renovação, reajuste e encerramento abrem o processo correspondente; arquivar só pelo encerramento.',
    tag: 'Contratos',
    module: 'contratos',
    params: IdParams,
    body: z.object({ stage: z.enum(CONTRACT_STAGES), reason: z.string().trim().max(500).optional(), closureAt: day.optional() }),
    handler: async ({ app, auth, params, body, req }) => {
      if (body.stage === 'arquivado') requireAction(auth, 'arquivar');
      const c = await loadContract(app.db, auth, params.id);
      if (!canEdit(auth, c)) throw forbidden('Você não pode mover este contrato.');
      if (c.stage === body.stage) return { ok: true };
      if (c.stage === 'cadastro_validacao') throw unprocessable('Valide o cadastro para iniciar o fluxo do contrato.');
      if (body.stage === 'cadastro_validacao') throw unprocessable('Contrato validado não volta para cadastro. Edite gerando nova versão.');
      if (body.stage === 'arquivado') throw unprocessable('O arquivamento acontece ao concluir o processo de encerramento, com as validações.');
      if (c.stage === 'arquivado') throw unprocessable('Contrato arquivado.');
      const cur = await currentVersion(app.db, c);
      const today = new Date().toISOString().slice(0, 10);
      await app.db.transaction(async (tx) => {
        if (body.stage === 'renovacao') await openProcess(tx, c, 'renovacao', cur.endAt ?? today, auth.userId, { previousEndAt: cur.endAt, kind: c.kind, legalRegime: c.legalRegime, manual: true }, cur.endAt);
        if (body.stage === 'reajuste') await openProcess(tx, c, 'reajuste', cur.adjustmentBaseDate ? nextAnniversary(cur.adjustmentBaseDate, today) : `manual:${today}`, auth.userId, { baseDate: cur.adjustmentBaseDate, index: cur.adjustmentIndex, rule: cur.adjustmentRule, currentCents: cur.monthlyCents, manual: true });
        if (body.stage === 'encerramento') {
          if (!body.reason || body.reason.length < 3) throw unprocessable('Informe o motivo do encerramento.', [{ path: 'reason', message: 'Obrigatório' }]);
          const at = body.closureAt ?? cur.endAt ?? today;
          await tx.update(s.contracts).set({ closureExpected: true, closureReason: body.reason, closureAt: at }).where(eq(s.contracts.id, c.id));
          await openProcess(tx, c, 'encerramento', at, auth.userId, { reason: body.reason, closingAt: at, manual: true }, at);
          await addEvent(tx, auth.tenantId, c.id, auth.userId, 'encerramento_previsto', `Encerramento previsto para ${at}: ${body.reason}`, null);
        }
        await setStage(tx, c, auth.userId, body.stage, body.reason ? `${CONTRACT_STAGE_LABELS[body.stage]} — ${body.reason}` : CONTRACT_STAGE_LABELS[body.stage]);
      });
      await audit(app.db, req, { action: 'contract.stage', entityType: 'contract', entityId: c.id, metadata: { from: c.stage, to: body.stage, reason: body.reason } });
      return { ok: true };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/admin/contract-settings',
    summary: 'Parâmetros de contratos: prazos dos alertas, e-mails, assuntos e modelo do ofício',
    tag: 'Contratos',
    module: 'configuracoes',
    min: 'total',
    handler: async ({ app, auth }) => contractSettingsOf(app.db, auth.tenantId),
  }),
  defineRoute({
    method: 'PUT',
    url: '/admin/contract-settings',
    summary: 'Salva os parâmetros de contratos',
    tag: 'Contratos',
    module: 'configuracoes',
    min: 'total',
    body: z.object({
      renewalAlertDays: z.number().int().min(1).max(365), closureNoticeDays: z.number().int().min(1).max(365), closureFinalDays: z.number().int().min(1).max(365),
      guaranteeAlertDays: z.number().int().min(1).max(365), adjustmentAlertDays: z.number().int().min(1).max(365),
      provisioningSlaDays: z.number().int().min(1).max(90), implantationSlaDays: z.number().int().min(1).max(365), signatureSlaDays: z.number().int().min(1).max(90),
      ccEmail: z.string().trim().email().max(200), financeEmail: z.string().trim().email().max(200).nullable(), deliveryEmail: z.string().trim().email().max(200).nullable(),
      renewalSubject: z.string().trim().min(5).max(200), closureSubject: z.string().trim().min(5).max(200),
      oficioTemplate: z.string().trim().min(20).max(20_000), oficioTemplateId: uuid.nullable(), dailyDigest: z.boolean().default(true),
    }),
    handler: async ({ app, auth, body, req }) => {
      if (body.closureFinalDays >= body.closureNoticeDays) throw unprocessable('O segundo aviso de encerramento precisa ser mais perto da data que o primeiro.');
      if (body.oficioTemplateId) {
        const [t] = await app.db.select({ id: s.proposalTemplates.id }).from(s.proposalTemplates).where(and(eq(s.proposalTemplates.id, body.oficioTemplateId), eq(s.proposalTemplates.tenantId, auth.tenantId))).limit(1);
        if (!t) throw unprocessable('Modelo institucional não encontrado.');
      }
      // mescla: abas por perfil e Painel ficam na mesma linha e têm rota própria
      await app.db.insert(s.contractSettings).values({ tenantId: auth.tenantId, settings: body, updatedBy: auth.userId }).onConflictDoUpdate({ target: s.contractSettings.tenantId, set: { settings: sql`${s.contractSettings.settings} || ${JSON.stringify(body)}::jsonb`, updatedBy: auth.userId, updatedAt: new Date() } });
      await audit(app.db, req, { action: 'contract.settings', entityType: 'tenant', entityId: auth.tenantId, metadata: { renewalAlertDays: body.renewalAlertDays, closureNoticeDays: body.closureNoticeDays } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'GET',
    url: '/contracts/view',
    summary: 'Abas da Gestão de Contratos liberadas para a pessoa (por perfil) e a configuração do Painel',
    tag: 'Contratos',
    module: 'contratos',
    handler: async ({ app, auth }) => {
      const v = await contractViewOf(app.db, auth.tenantId);
      return { tabs: await contractTabsOf(app.db, auth), dashboard: dashboardFor(v.dashboard, v.userDashboards[auth.userId] ?? null), ownDashboard: !!v.userDashboards[auth.userId] };
    },
  }),
  defineRoute({
    method: 'GET',
    url: '/admin/contract-view',
    summary: 'Abas negadas por perfil e configuração do Painel de contratos',
    tag: 'Contratos',
    module: 'configuracoes',
    min: 'total',
    handler: async ({ app, auth }) => contractViewOf(app.db, auth.tenantId),
  }),
  defineRoute({
    method: 'PUT',
    url: '/admin/contract-view',
    summary: 'Salva as abas por perfil e a configuração do Painel de contratos (auditado)',
    tag: 'Contratos',
    module: 'configuracoes',
    min: 'total',
    body: z.object({
      tabAccess: z.record(z.enum(PROFILE_KEYS), z.array(z.enum(CONTRACT_TABS)).max(CONTRACT_TABS.length)),
      dashboard: z.object({ order: z.array(z.enum(DASHBOARD_SECTIONS)).max(DASHBOARD_SECTIONS.length), hidden: z.array(z.enum(DASHBOARD_SECTIONS)).max(DASHBOARD_SECTIONS.length), compactValues: z.boolean(), layout: z.number().int().optional() }),
    }),
    handler: async ({ app, auth, body, req }) => {
      const before = await contractViewOf(app.db, auth.tenantId);
      const patch = { tabAccess: body.tabAccess, dashboard: body.dashboard };
      await app.db.insert(s.contractSettings).values({ tenantId: auth.tenantId, settings: patch, updatedBy: auth.userId }).onConflictDoUpdate({ target: s.contractSettings.tenantId, set: { settings: sql`${s.contractSettings.settings} || ${JSON.stringify(patch)}::jsonb`, updatedBy: auth.userId, updatedAt: new Date() } });
      await audit(app.db, req, { action: 'contract.view', entityType: 'tenant', entityId: auth.tenantId, metadata: { from: before, to: patch } });
      return contractViewOf(app.db, auth.tenantId);
    },
  }),
  defineRoute({
    method: 'PUT',
    url: '/admin/contract-view/users/:userId',
    summary: 'Liberação de um usuário na Gestão de Contratos: subitens do menu e informações do Painel (null = segue o padrão). Auditado',
    tag: 'Contratos',
    module: 'configuracoes',
    min: 'total',
    params: z.object({ userId: uuid }),
    body: z.object({
      tabs: z.array(z.enum(CONTRACT_TABS)).max(CONTRACT_TABS.length).nullable(),
      dashboard: z.object({ order: z.array(z.enum(DASHBOARD_SECTIONS)).max(DASHBOARD_SECTIONS.length), hidden: z.array(z.enum(DASHBOARD_SECTIONS)).max(DASHBOARD_SECTIONS.length) }).nullable(),
    }),
    handler: async ({ app, auth, params, body, req }) => {
      const [u] = await app.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(and(eq(s.users.id, params.userId), eq(s.users.tenantId, auth.tenantId))).limit(1);
      if (!u) throw notFound('Usuário não encontrado.');
      const before = await contractViewOf(app.db, auth.tenantId);
      const userTabs = { ...before.userTabs };
      const userDashboards = { ...before.userDashboards };
      if (body.tabs) userTabs[u.id] = [...new Set(body.tabs)]; else delete userTabs[u.id];
      if (body.dashboard) userDashboards[u.id] = { order: [...new Set(body.dashboard.order)], hidden: [...new Set(body.dashboard.hidden)] }; else delete userDashboards[u.id];
      const patch = { userTabs, userDashboards };
      // grava o mapa inteiro (|| do jsonb substitui as chaves de primeiro nível): remover um usuário funciona
      await app.db.insert(s.contractSettings).values({ tenantId: auth.tenantId, settings: patch, updatedBy: auth.userId }).onConflictDoUpdate({ target: s.contractSettings.tenantId, set: { settings: sql`${s.contractSettings.settings} || ${JSON.stringify(patch)}::jsonb`, updatedBy: auth.userId, updatedAt: new Date() } });
      await audit(app.db, req, { action: 'contract.view_user', entityType: 'user', entityId: u.id, metadata: { name: u.name, from: { tabs: before.userTabs[u.id] ?? null, dashboard: before.userDashboards[u.id] ?? null }, to: body } });
      return contractViewOf(app.db, auth.tenantId);
    },
  }),
  defineRoute({
    method: 'GET',
    url: '/admin/contract-comm',
    summary: 'Parametrização da comunicação de contratos: canais (sistema, e-mail, WhatsApp, tarefa) de cada tipo de alerta e notificação',
    tag: 'Contratos',
    module: 'configuracoes',
    min: 'total',
    handler: async ({ app, auth }) => {
      const [channels, smtp, zapi] = await Promise.all([contractCommOf(app.db, auth.tenantId), smtpConfig(app.db, auth.tenantId), zapiCfg(app.db, auth.tenantId)]);
      return { channels, available: { sistema: true, email: !!smtp, whatsapp: !!zapi, tarefa: true } };
    },
  }),
  defineRoute({
    method: 'PUT',
    url: '/admin/contract-comm',
    summary: 'Salva os canais de cada tipo de alerta e notificação de contratos (auditado)',
    tag: 'Contratos',
    module: 'configuracoes',
    min: 'total',
    body: z.object({ channels: z.record(z.enum(CONTRACT_COMM_TYPES), z.array(z.enum(NOTICE_CHANNELS)).max(NOTICE_CHANNELS.length)) }),
    handler: async ({ app, auth, body, req }) => {
      const before = await contractCommOf(app.db, auth.tenantId);
      const channels = normalizeContractComm({ ...before, ...body.channels });
      // o resumo diário continua obedecendo ao interruptor antigo (dailyDigest), mantido em sincronia
      const patch = { commChannels: channels, dailyDigest: channels.resumo_diario.includes('email') };
      await app.db.insert(s.contractSettings).values({ tenantId: auth.tenantId, settings: patch, updatedBy: auth.userId }).onConflictDoUpdate({ target: s.contractSettings.tenantId, set: { settings: sql`${s.contractSettings.settings} || ${JSON.stringify(patch)}::jsonb`, updatedBy: auth.userId, updatedAt: new Date() } });
      await audit(app.db, req, { action: 'contract.comm', entityType: 'tenant', entityId: auth.tenantId, metadata: { from: before, to: channels } });
      return { channels };
    },
  }),
];

