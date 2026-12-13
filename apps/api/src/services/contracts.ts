/**
 * Gestão de Contratos: acesso, versões (só INSERT), linha do tempo, processos e notificações.
 * O cliente vem de contacts/customers (sem cópia). ERP: nenhuma chamada é inventada; as etapas de ERP
 * ficam como tarefa com referência informada por uma pessoa até o ERP ser integrado.
 */
import { and, asc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import {
  CONTRACT_TAB_LABELS, DEFAULT_CONTRACT_SETTINGS, contractItemAmounts, itemKindOf, DEFAULT_OFICIO, SECTOR_LABELS, allowedContractTabs, dashboardFor, isContractTab, normalizeContractComm, normalizeDashboard, processSteps,
  type ContractCommConfig, type ContractKind, type ContractSettings, type ContractTab, type ContractTabAccess, type ContractUserDashboards, type ContractUserTabs, type ProcessKind, type Sector, type StepDef, isMeasured, billingTypeFor, type BillingType } from '@isp/domain';
import type { Config } from '../config';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import type { AuthContext } from '../http/context';
import { forbidden, notFound, unprocessable } from '../http/errors';
import { level } from './scope';
import { brl, sendAlert } from './email';
import { publicLink } from './alerts';

export type ContractRow = typeof s.contracts.$inferSelect;
export type VersionRow = typeof s.contractVersions.$inferSelect;

// ------------------------------------------------------------------ configurações
export async function contractSettingsOf(db: DbOrTx, tenantId: string): Promise<ContractSettings & { oficioTemplateId: string | null }> {
  const [r] = await db.select().from(s.contractSettings).where(eq(s.contractSettings.tenantId, tenantId)).limit(1);
  const v = (r?.settings ?? {}) as Record<string, unknown>;
  return { ...DEFAULT_CONTRACT_SETTINGS, financeEmail: null, deliveryEmail: null, oficioTemplate: DEFAULT_OFICIO, oficioTemplateId: null, ...v } as ContractSettings & { oficioTemplateId: string | null };
}

/** Abas negadas por perfil, liberação por usuário e configuração do Painel (empresa e por usuário), junto dos parâmetros de contratos. */
export async function contractViewOf(db: DbOrTx, tenantId: string) {
  const [r] = await db.select({ settings: s.contractSettings.settings }).from(s.contractSettings).where(eq(s.contractSettings.tenantId, tenantId)).limit(1);
  const v = (r?.settings ?? {}) as { tabAccess?: ContractTabAccess; dashboard?: unknown; userTabs?: ContractUserTabs; userDashboards?: Record<string, { order?: unknown; hidden?: unknown } | null> };
  // abas que saíram do sistema (renovações, reajustes, encerramentos, notificações, relatórios, comunicações) somem da configuração gravada
  const tabAccess = Object.fromEntries(Object.entries(v.tabAccess ?? {}).map(([p, ts]) => [p, (ts ?? []).filter(isContractTab)])) as ContractTabAccess;
  const userTabs = Object.fromEntries(Object.entries(v.userTabs ?? {}).filter(([, ts]) => Array.isArray(ts)).map(([u, ts]) => [u, ts!.filter(isContractTab)])) as ContractUserTabs;
  const dashboard = normalizeDashboard(v.dashboard);
  const userDashboards = Object.fromEntries(Object.entries(v.userDashboards ?? {}).filter(([, d]) => !!d).map(([u, d]) => {
    const n = dashboardFor(dashboard, { order: d!.order, hidden: d!.hidden });
    return [u, { order: n.order, hidden: n.hidden }];
  })) as ContractUserDashboards;
  return { tabAccess, dashboard, userTabs, userDashboards };
}
export async function contractTabsOf(db: DbOrTx, auth: AuthContext) {
  const v = await contractViewOf(db, auth.tenantId);
  return allowedContractTabs(v.tabAccess, auth.profiles, v.userTabs[auth.userId] ?? null);
}
/** Canais de cada tipo de alerta e notificação (Configurações → Contratos → Comunicação). */
export async function contractCommOf(db: DbOrTx, tenantId: string): Promise<ContractCommConfig> {
  const [r] = await db.select({ settings: s.contractSettings.settings }).from(s.contractSettings).where(eq(s.contractSettings.tenantId, tenantId)).limit(1);
  const v = (r?.settings ?? {}) as { commChannels?: unknown; dailyDigest?: boolean };
  return normalizeContractComm(v.commChannels, v.dailyDigest);
}
/** Rotas que só servem a uma aba respeitam a permissão da aba (não só a tela). */
export async function requireContractTab(db: DbOrTx, auth: AuthContext, tab: ContractTab) {
  if (!(await contractTabsOf(db, auth)).includes(tab)) throw forbidden(`Seu perfil não tem acesso à aba ${CONTRACT_TAB_LABELS[tab]} da Gestão de Contratos.`);
}

// ------------------------------------------------------------------ acesso
export const isAdmin = (auth: AuthContext) => auth.access.configuracoes === 'total';
/** Setores de apoio (Financeiro, Jurídico, Diretoria...) enxergam todos os contratos da empresa. */
const SUPPORT: Sector[] = ['inteligencia_comercial', 'financeiro', 'juridico', 'sucesso_cliente', 'diretoria', 'administracao', 'implantacao'];
export const hasSector = (auth: AuthContext, list: readonly Sector[]) => isAdmin(auth) || auth.sectors.some((x) => list.includes(x));

/** Quem vê o contrato: nível do módulo pelo responsável comercial/operacional/CSM, ou setor de apoio. */
export function contractScope(auth: AuthContext): SQL {
  const l = level(auth, 'contratos');
  const base = eq(s.contracts.tenantId, auth.tenantId);
  if (l === 'nenhum') return sql`false`;
  if (l === 'total' || auth.viewSectors.some((x) => SUPPORT.includes(x))) return base;
  const ids = l === 'equipe' ? auth.teamMemberIds : [auth.userId];
  return and(base, or(inArray(s.contracts.commercialOwnerId, ids), inArray(s.contracts.operationalOwnerId, ids), inArray(s.contracts.csmId, ids)))!;
}

export async function loadContract(db: DbOrTx, auth: AuthContext, id: string) {
  const [c] = await db.select().from(s.contracts).where(and(eq(s.contracts.id, id), contractScope(auth))).limit(1);
  if (!c) throw notFound('Contrato não encontrado.');
  return c;
}
export async function currentVersion(db: DbOrTx, c: Pick<ContractRow, 'id' | 'currentVersion'>) {
  const [v] = await db.select().from(s.contractVersions).where(and(eq(s.contractVersions.contractId, c.id), eq(s.contractVersions.version, c.currentVersion))).limit(1);
  return v!;
}

/** Quem pode concluir a etapa: gerência, setor da etapa, ou o responsável do contrato no papel correspondente. */
export async function assertCanDoStep(db: DbOrTx, auth: AuthContext, c: ContractRow, step: StepDef) {
  if (hasSector(auth, step.sectors)) return;
  if (step.sectors.includes('comercial') && c.commercialOwnerId === auth.userId) return;
  if (step.sectors.includes('implantacao') && c.operationalOwnerId === auth.userId) return;
  if (step.sectors.includes('sucesso_cliente') && c.csmId === auth.userId) return;
  // ninguém na empresa tem o setor ainda: quem tem o módulo em nível Total pode concluir
  const holders = await usersBySector(db, auth.tenantId, step.sectors);
  if (!holders.length && level(auth, 'contratos') === 'total') return;
  throw forbidden(`Esta etapa é do setor ${step.sectors.map((x) => SECTOR_LABELS[x]).join(' ou ')}.`);
}

export async function usersBySector(db: DbOrTx, tenantId: string, sectors: readonly string[]) {
  if (!sectors.length) return [];
  return db
    .select({ id: s.users.id, name: s.users.name, email: s.users.email })
    .from(s.users)
    .where(and(eq(s.users.tenantId, tenantId), eq(s.users.active, true), eq(s.users.sectorViewer, false), sql`${s.users.sectors} && ${sql.raw(`ARRAY[${sectors.map((x) => `'${x}'`).join(',')}]::text[]`)}`))
    .orderBy(asc(s.users.name));
}
export async function userById(db: DbOrTx, tenantId: string, id: string | null) {
  if (!id) return null;
  const [u] = await db.select({ id: s.users.id, name: s.users.name, email: s.users.email, active: s.users.active }).from(s.users).where(and(eq(s.users.id, id), eq(s.users.tenantId, tenantId))).limit(1);
  return u?.active ? u : null;
}

// ------------------------------------------------------------------ histórico
export async function addEvent(db: DbOrTx, tenantId: string, contractId: string, actorId: string | null, type: string, summary: string, payload: Record<string, unknown> | null = null) {
  await db.insert(s.contractEvents).values({ tenantId, contractId, actorId, type, summary: summary.slice(0, 500), payload });
}

/** JSON com chaves em ordem (o jsonb do banco reordena as chaves; a comparação não pode depender disso). */
const stableJson = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : x));
export type VersionPatch = Partial<Omit<VersionRow, 'id' | 'tenantId' | 'contractId' | 'version' | 'createdAt' | 'createdBy' | 'changeKind' | 'reason'>>;
/** Especificação normalizada para casar produto do contrato com item do Controle de Empenhos. */
export const normDesc = (t: string) => t.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Produtos e serviços do contrato (versão vigente) → itens do Controle de Empenhos (ADR-085): o que ainda não existe ali
 * (pela especificação) entra com quantidade e preço do produto. Recorrente entra pela vigência (qtd mensal × meses).
 * Item já existente não é alterado (pode ter medição, aditivo ou reajuste). `dry` só conta.
 */
/** Recorrente + medição/venda no mesmo contrato = Híbrido (e volta quando um dos lados deixa de existir). */
export async function syncBillingType(db: DbOrTx, contractId: string) {
  const [c] = await db.select({ billingType: s.contracts.billingType }).from(s.contracts).where(eq(s.contracts.id, contractId)).limit(1);
  if (!c) return;
  const ls = await db.select({ classification: s.contractLines.classification }).from(s.contractLines).where(eq(s.contractLines.contractId, contractId));
  if (!ls.length) return;
  const next = billingTypeFor(c.billingType as BillingType, { recurring: ls.some((l) => l.classification === 'recorrente'), measured: ls.some((l) => l.classification !== 'recorrente') });
  if (next !== c.billingType) await db.update(s.contracts).set({ billingType: next, updatedAt: new Date() }).where(eq(s.contracts.id, contractId));
}

export async function productsToLines(db: DbOrTx, tenantId: string, actorId: string | null, contractId: string, dry = false) {
  const [row] = await db.select({ items: s.contractVersions.items, termMonths: s.contractVersions.termMonths, kind: s.contracts.kind, billingType: s.contracts.billingType }).from(s.contracts).innerJoin(s.contractVersions, and(eq(s.contractVersions.contractId, s.contracts.id), eq(s.contractVersions.version, s.contracts.currentVersion))).where(eq(s.contracts.id, contractId)).limit(1);
  // só contratos com Controle de Empenhos (público ou por medição); recorrente privado segue pelo cadastro
  if (!row || (row.kind !== 'publico' && !isMeasured(row.billingType))) return 0;
  const lines = await db.select({ description: s.contractLines.description, itemNumber: s.contractLines.itemNumber, position: s.contractLines.position }).from(s.contractLines).where(eq(s.contractLines.contractId, contractId));
  const have = new Set(lines.map((l) => normDesc(l.description)));
  const missing = ((row.items ?? []) as s.ContractItem[]).flatMap((item, index) => {
    const amounts = contractItemAmounts(item, row.termMonths);
    const key = normDesc(item.description ?? '');
    if (!key || !amounts.quantityInTerm || have.has(key)) return [];
    have.add(key);
    return [{ item, amounts, index }];
  });
  if (dry || !missing.length) return missing.length;
  const lineKeys = await db.select({ itemNumber: s.contractLines.itemNumber, arp: s.contractLines.arpItemNumber }).from(s.contractLines).where(eq(s.contractLines.contractId, contractId));
  const used = new Set(lineKeys.map((l) => `${l.itemNumber.toLowerCase()}|${(l.arp ?? '').toLowerCase()}`));
  let n = Math.max(0, ...lines.map((l) => Number(l.itemNumber) || 0));
  let pos = Math.max(0, ...lines.map((l) => l.position));
  const q4 = (x: number) => Math.round(x * 10_000);
  // numeração do órgão quando o produto traz (e não colide); senão a posição do produto no contrato (1º produto = item 1,
  // como na relação do órgão), se livre; por último a próxima livre
  const numberOf = (i: s.ContractItem, index: number) => {
    const own = i.itemNumber?.trim();
    if (own && !used.has(`${own.toLowerCase()}|${(i.arpItemNumber ?? '').toLowerCase()}`)) { used.add(`${own.toLowerCase()}|${(i.arpItemNumber ?? '').toLowerCase()}`); return own; }
    const byPos = String(index + 1);
    if (!own && !used.has(`${byPos}|`)) { used.add(`${byPos}|`); return byPos; }
    while (used.has(`${String(++n)}|`));
    used.add(`${String(n)}|`);
    return String(n);
  };
  await db.insert(s.contractLines).values(missing.map(({ item: i, amounts, index }) => {
    const kind = itemKindOf(i);
    const itemNumber = numberOf(i, index);
    return { tenantId, contractId, position: ++pos, itemNumber, arpItemNumber: itemNumber === i.itemNumber?.trim() ? i.arpItemNumber?.trim() || null : null, description: i.description.trim().slice(0, 500), unit: i.unit?.trim().slice(0, 20) || 'UN', classification: kind === 'recorrente' ? 'recorrente' : kind === 'venda' ? 'fornecimento' : 'demanda', qty4: q4(amounts.quantityInTerm!), price4: Math.round(Math.max(0, i.unitCents) * 100), monthlyQty4: amounts.monthlyQty === null ? null : q4(amounts.monthlyQty), createdBy: actorId };
  }));
  await addEvent(db, tenantId, contractId, actorId, 'empenho', `${missing.length} produto(s) do contrato incluído(s) no controle de empenhos.`);
  await syncBillingType(db, contractId);
  return missing.length;
}

/** Atualiza somente as linhas recorrentes que ainda refletem o rascunho anterior e não têm movimentação. */
export async function syncDraftRecurringLines(db: DbOrTx, contractId: string, before: VersionRow, nextItems: s.ContractItem[], nextMonths: number | null) {
  const count = new Map<string, number>();
  for (const item of before.items) {
    const key = normDesc(item.description);
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  const pending = new Map<string, s.ContractItem>();
  const duplicates = new Set<string>();
  for (const item of nextItems) {
    const key = normDesc(item.description);
    if (pending.has(key)) duplicates.add(key);
    pending.set(key, item);
  }
  const lines = await db.select().from(s.contractLines).where(and(eq(s.contractLines.contractId, contractId), eq(s.contractLines.classification, 'recorrente')));
  const linesByDesc = new Map<string, (typeof lines)[number][]>();
  for (const l of lines) {
    const key = normDesc(l.description);
    linesByDesc.set(key, [...(linesByDesc.get(key) ?? []), l]);
  }
  for (const old of before.items) {
    if (itemKindOf(old) !== 'recorrente') continue;
    const key = normDesc(old.description);
    const item = pending.get(key);
    if (!item || itemKindOf(item) !== 'recorrente' || count.get(key) !== 1 || duplicates.has(key)) continue;
    const previous = contractItemAmounts(old, before.termMonths);
    const next = contractItemAmounts(item, nextMonths);
    if (previous.monthlyQty === next.monthlyQty && previous.quantityInTerm === next.quantityInTerm && old.unitCents === item.unitCents) continue;
    const matches = linesByDesc.get(key) ?? [];
    if (matches.length !== 1) continue;
    const l = matches[0]!;
    const originalQty4 = Math.round((previous.quantityInTerm ?? 0) * 10_000);
    const originalMonthly4 = Math.round(previous.monthlyQty! * 10_000);
    const originalPrice4 = Math.round(old.unitCents * 100);
    if (l.qty4 !== originalQty4 || l.monthlyQty4 !== originalMonthly4 || l.price4 !== originalPrice4) continue;
    await db.update(s.contractLines).set({
      qty4: Math.round((next.quantityInTerm ?? 0) * 10_000),
      monthlyQty4: Math.round(next.monthlyQty! * 10_000),
      price4: Math.round(item.unitCents * 100),
      updatedAt: new Date(),
    }).where(and(eq(s.contractLines.id, l.id), eq(s.contractLines.qty4, originalQty4),
      eq(s.contractLines.monthlyQty4, originalMonthly4), eq(s.contractLines.price4, originalPrice4),
      sql`not exists (select 1 from ${s.contractCommitmentItems} where ${s.contractCommitmentItems.lineId} = ${l.id})`,
      sql`not exists (select 1 from ${s.contractMeasurementItems} where ${s.contractMeasurementItems.lineId} = ${l.id})`,
      sql`not exists (select 1 from ${s.contractLineMoves} where ${s.contractLineMoves.lineId} = ${l.id})`,
      sql`not exists (select 1 from ${s.contractLinePrices} where ${s.contractLinePrices.lineId} = ${l.id})`,
      sql`not exists (select 1 from ${s.contractOpportunityLines} where ${s.contractOpportunityLines.lineId} = ${l.id})`));
  }
}

/** Nova versão = cópia da atual + mudanças (INSERT). A anterior continua intacta. */
export async function newVersion(db: DbOrTx, c: ContractRow, actorId: string | null, patch: VersionPatch, changeKind: VersionRow['changeKind'], reason: string) {
  const cur = await currentVersion(db, c);
  const { id: _i, createdAt: _c, version: _v, createdBy: _b, changeKind: _k, reason: _r, ...keep } = cur;
  const changed = Object.entries(patch).filter(([k, v]) => v !== undefined && stableJson(v) !== stableJson((cur as Record<string, unknown>)[k])).map(([k]) => k);
  if (!changed.length) return { version: cur.version, changed };
  const next = cur.version + 1;
  // a vigência é de cada versão: não passa para a seguinte
  const values = { ...keep, effectiveFrom: null, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)), version: next, changeKind, reason, createdBy: actorId };
  await db.insert(s.contractVersions).values(values as typeof s.contractVersions.$inferInsert);
  await db.update(s.contracts).set({ currentVersion: next, updatedAt: new Date(), rowVersion: sql`${s.contracts.rowVersion} + 1` }).where(eq(s.contracts.id, c.id));
  await addEvent(db, c.tenantId, c.id, actorId, 'versao', `Versão ${next} (${changeKind}): ${reason}`, { version: next, changed });
  if (changed.includes('items') || changed.includes('termMonths')) await productsToLines(db, c.tenantId, actorId, c.id);
  return { version: next, changed };
}

export async function setStage(db: DbOrTx, c: ContractRow, actorId: string | null, stage: ContractRow['stage'], reason: string) {
  if (c.stage === stage) return;
  await db.update(s.contracts).set({ stage, stageChangedAt: new Date(), updatedAt: new Date(), rowVersion: sql`${s.contracts.rowVersion} + 1` }).where(eq(s.contracts.id, c.id));
  await addEvent(db, c.tenantId, c.id, actorId, 'etapa', `Etapa: ${reason}`, { from: c.stage, to: stage });
  c.stage = stage;
}

// ------------------------------------------------------------------ tarefas e e-mails
export async function createTask(db: DbOrTx, c: Pick<ContractRow, 'id' | 'tenantId' | 'contactId'>, ownerId: string, title: string, notes: string, dueAt: Date, actorId: string | null, priority: 'baixa' | 'media' | 'alta' = 'media') {
  const [a] = await db.insert(s.activities).values({ tenantId: c.tenantId, type: 'tarefa', title: title.slice(0, 200), notes, dueAt, priority, ownerId, contactId: c.contactId, contractId: c.id, createdBy: actorId }).returning({ id: s.activities.id });
  await db.insert(s.activityEvents).values({ tenantId: c.tenantId, activityId: a!.id, type: 'created', actorId, payload: { contrato: c.id } });
  return a!.id;
}

/** Responsáveis por um setor; se ninguém tiver o setor, cai no responsável indicado. */
export async function sectorOwners(db: DbOrTx, tenantId: string, sectors: readonly string[], fallbackIds: (string | null)[]) {
  const list = await usersBySector(db, tenantId, sectors);
  if (list.length) return list;
  const out = [];
  for (const id of [...new Set(fallbackIds.filter(Boolean))]) { const u = await userById(db, tenantId, id); if (u) out.push(u); }
  return out;
}

export async function mailTo(db: DbOrTx, c: Pick<ContractRow, 'id' | 'tenantId'>, kind: string, to: string, subject: string, text: string, actorId: string | null, extra: { cc?: string | null; attachments?: { filename: string; content: Buffer; contentType: string }[] } = {}) {
  const r = await sendAlert(db, { tenantId: c.tenantId, kind, to, subject, text, contractId: c.id, createdBy: actorId, cc: extra.cc ?? null, attachments: extra.attachments });
  const status = r?.ok ? 'enviado' : r && 'notConfigured' in r && r.notConfigured ? 'nao_configurado' : 'falhou';
  return { to, status, error: r && !r.ok ? r.error : null };
}

// ------------------------------------------------------------------ resumo para telas e e-mails
export async function contractSummary(db: DbOrTx, c: ContractRow, config: Config) {
  const v = await currentVersion(db, c);
  const [contact] = await db.select({ name: s.contacts.name, document: s.contacts.document, email: s.contacts.email, phone: s.contacts.phone, segment: s.contacts.segment }).from(s.contacts).where(eq(s.contacts.id, c.contactId)).limit(1);
  const owner = await userById(db, c.tenantId, c.commercialOwnerId);
  const lines = [
    `Contrato nº ${v.number} (CT-${c.code})`,
    `Cliente: ${contact?.name ?? ''}${contact?.document ? ` · ${contact.document}` : ''}`,
    `Objeto: ${v.object}`,
    `Vigência: ${v.startAt ?? '—'} a ${v.endAt ?? '—'}${v.termMonths ? ` (${v.termMonths} meses)` : ''}`,
    `Assinatura: ${v.signedAt ?? '—'} · Ativação técnica: ${v.activationAt ?? 'pendente'} · Início do faturamento: ${v.billingStartAt ?? 'pendente'}`,
    `Valor mensal: ${brl(v.monthlyCents)}${v.totalCents ? ` · Valor global: ${brl(v.totalCents)}` : ''}`,
    v.billingDay ? `Dia de faturamento: ${v.billingDay}` : null,
    v.billingTerms ? `Condições de faturamento: ${v.billingTerms}` : null,
    v.items.length ? `Itens:\n${v.items.map((i) => `- ${i.qty} × ${i.description}: ${brl(i.unitCents)} (total ${brl(i.qty * i.unitCents)})`).join('\n')}` : null,
    `Responsável comercial: ${owner?.name ?? '—'}`,
    c.erpRef ? `Referência no ERP: ${c.erpRef}` : 'ERP: cadastro pendente',
    `Abrir no RevOps: ${publicLink(config, `/contracts/${c.id}`)}`,
  ].filter(Boolean);
  return { v, contact, owner, text: lines.join('\n') };
}

// ------------------------------------------------------------------ processos
export async function openProcess(db: DbOrTx, c: ContractRow, kind: ProcessKind, cycleKey: string, actorId: string | null, data: Record<string, unknown> = {}, dueAt: string | null = null, ownerId: string | null = null) {
  const [exists] = await db.select().from(s.contractProcesses).where(and(eq(s.contractProcesses.contractId, c.id), eq(s.contractProcesses.kind, kind), eq(s.contractProcesses.cycleKey, cycleKey))).limit(1);
  if (exists) return { process: exists, created: false };
  const [p] = await db.insert(s.contractProcesses).values({ tenantId: c.tenantId, contractId: c.id, kind, cycleKey, data, dueAt, ownerId: ownerId ?? c.commercialOwnerId, openedBy: actorId }).onConflictDoNothing().returning();
  if (!p) return { process: (await db.select().from(s.contractProcesses).where(and(eq(s.contractProcesses.contractId, c.id), eq(s.contractProcesses.kind, kind), eq(s.contractProcesses.cycleKey, cycleKey))).limit(1))[0]!, created: false };
  await addEvent(db, c.tenantId, c.id, actorId, 'processo_aberto', `Processo de ${kind} aberto${dueAt ? ` (prazo ${dueAt})` : ''}`, { processId: p.id, kind, cycleKey });
  return { process: p, created: true };
}

export const stepsOf = (kind: ProcessKind, contractKind: string) => processSteps(kind, contractKind as ContractKind);
export function pendingRequired(p: { kind: string; steps: Record<string, unknown> }, contractKind: string) {
  return stepsOf(p.kind as ProcessKind, contractKind).filter((d) => !d.optional && !p.steps[d.key]);
}

/** Quais contratos o usuário tem em aberto (pendências) — usado no painel e na ficha. */
export async function openPendencies(db: DbOrTx, contractIds: string[]) {
  if (!contractIds.length) return new Map<string, { alerts: number; overdue: number; steps: number }>();
  const today = new Date().toISOString().slice(0, 10);
  const alerts = await db.select({ contractId: s.contractAlerts.contractId, dueAt: s.contractAlerts.dueAt }).from(s.contractAlerts).where(and(inArray(s.contractAlerts.contractId, contractIds), eq(s.contractAlerts.status, 'aberto')));
  const procs = await db.select({ contractId: s.contractProcesses.contractId, kind: s.contractProcesses.kind, steps: s.contractProcesses.steps, contractKind: s.contracts.kind }).from(s.contractProcesses).innerJoin(s.contracts, eq(s.contracts.id, s.contractProcesses.contractId)).where(and(inArray(s.contractProcesses.contractId, contractIds), eq(s.contractProcesses.status, 'aberto')));
  const m = new Map<string, { alerts: number; overdue: number; steps: number }>();
  const get = (id: string) => m.get(id) ?? (m.set(id, { alerts: 0, overdue: 0, steps: 0 }), m.get(id)!);
  for (const a of alerts) { const x = get(a.contractId); x.alerts++; if (a.dueAt && a.dueAt < today) x.overdue++; }
  for (const p of procs) get(p.contractId).steps += pendingRequired(p, p.contractKind).length;
  return m;
}

export const notArchived = () => sql`${s.contracts.stage} <> 'arquivado'`;
export const notDeleted = () => isNull(s.contractDocuments.deletedAt);
