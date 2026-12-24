/** Evidências do orçamento: um lugar só para receber, versionar, validar e ler os documentos de despesas, pagamentos, compras e lançamentos. */
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { EVIDENCE_ENTITY_LABELS, EVIDENCE_KIND_LABELS, checkExpired, purchaseAmount, type EvidenceEntity, type PurchaseCheck } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import type { AuthContext } from '../http/context';
import { forbidden, notFound, unprocessable } from '../http/errors';
import { detectAttachment } from '../routes/sprint';
import { budgetRole, decidesStages, isFinance, loadCostCenter, logBudget } from './budget';

export const DocInput = z.object({ name: z.string().trim().min(1).max(200), data: z.string().min(1).max(7_000_000) });
export type ReadDoc = { name: string; mime: string; size: number; data: Buffer; sha256: string };
/** Confere tamanho e o tipo real pelo conteúdo (não pela extensão), limpa o nome e calcula o hash. */
export function readEvidence(d: z.infer<typeof DocInput>): ReadDoc {
  const data = Buffer.from(d.data, 'base64');
  if (!data.length) throw unprocessable('Arquivo vazio.');
  if (data.length > 5_000_000) throw unprocessable('Arquivo acima de 5 MB.');
  const mime = detectAttachment(d.name, data);
  if (!mime || !['application/pdf', 'image/png', 'image/jpeg'].includes(mime)) throw unprocessable('Envie o arquivo em PDF, PNG ou JPG.');
  // eslint-disable-next-line no-control-regex
  return { name: d.name.replace(/[\u0000-\u001f\\/:*?"<>|]+/g, '_').slice(0, 200), mime, size: data.length, data, sha256: createHash('sha256').update(data).digest('hex') };
}

export type Target = { entity: EvidenceEntity; entityId: string; costCenterId: string; lineId: string | null; createdBy: string | null; label: string };
/** A que o documento se refere, já conferindo se a pessoa pode ver (ou executar) no centro de custo. */
export async function targetOf(db: DbOrTx, auth: AuthContext, entity: EvidenceEntity, id: string, need: 'ver' | 'enviar'): Promise<Target> {
  const leader = auth.budget?.role === 'lideranca';
  if (leader && (entity === 'item' || entity === 'pagamento')) throw forbidden('No orçamento, a Liderança acompanha despesas e compras do centro.');
  const tenant = auth.tenantId;
  let t: Omit<Target, 'entity' | 'entityId'> | undefined;
  if (entity === 'gasto') [t] = await db.select({ costCenterId: s.budgetExpenses.costCenterId, lineId: s.budgetExpenses.lineId, createdBy: s.budgetExpenses.createdBy, label: s.budgetExpenses.description }).from(s.budgetExpenses).where(and(eq(s.budgetExpenses.id, id), eq(s.budgetExpenses.tenantId, tenant)));
  else if (entity === 'compra') [t] = await db.select({ costCenterId: s.purchaseRequests.costCenterId, lineId: s.purchaseRequests.lineId, createdBy: s.purchaseRequests.requestedBy, label: s.purchaseRequests.title }).from(s.purchaseRequests).where(and(eq(s.purchaseRequests.id, id), eq(s.purchaseRequests.tenantId, tenant)));
  else if (entity === 'pagamento') [t] = await db.select({ costCenterId: s.budgetLines.costCenterId, lineId: s.budgetPayments.lineId, createdBy: s.budgetPayments.createdBy, label: s.budgetLines.what }).from(s.budgetPayments).innerJoin(s.budgetLines, eq(s.budgetLines.id, s.budgetPayments.lineId)).where(and(eq(s.budgetPayments.id, id), eq(s.budgetPayments.tenantId, tenant), eq(s.budgetPayments.kind, 'pagamento')));
  else [t] = await db.select({ costCenterId: s.budgetLines.costCenterId, lineId: s.budgetLines.id, createdBy: s.budgetLines.createdBy, label: s.budgetLines.what }).from(s.budgetLines).where(and(eq(s.budgetLines.id, id), eq(s.budgetLines.tenantId, tenant), isNull(s.budgetLines.deletedAt)));
  if (!t) throw notFound('Registro não encontrado.');
  // quem não vê o centro recebe o mesmo que "não existe"
  await loadCostCenter(db, auth, t.costCenterId).catch(() => { throw notFound('Registro não encontrado.'); });
  if (need === 'enviar' && !isFinance(auth)) {
    if (entity === 'pagamento') throw forbidden('O comprovante de pagamento é anexado pelo setor Financeiro.');
    await loadCostCenter(db, auth, t.costCenterId, 'executar');
  }
  return { entity, entityId: id, ...t };
}

const d = s.budgetDocuments;
/** Versão que vale agora (a última não substituída) de um tipo de documento. */
export async function currentDoc(db: DbOrTx, tenantId: string, entity: EvidenceEntity, entityId: string) {
  const [r] = await db.select({ id: d.id, version: d.version, status: d.status, name: d.name, createdBy: d.createdBy }).from(d).where(and(eq(d.tenantId, tenantId), eq(d.entity, entity), eq(d.entityId, entityId), ne(d.status, 'substituida'), isNull(d.deletedAt))).orderBy(desc(d.version), desc(d.createdAt)).limit(1);
  return r ?? null;
}
const logDoc = (db: DbOrTx, auth: AuthContext, t: Pick<Target, 'entity' | 'entityId' | 'costCenterId' | 'lineId' | 'label'>, id: string, action: string, summary: string, data: Record<string, unknown> = {}) =>
  logBudget(db, auth, t.costCenterId, 'documento', id, action, `${EVIDENCE_ENTITY_LABELS[t.entity]} “${t.label}”: ${summary}`, { entity: t.entity, of: t.entityId, lineId: t.lineId, ...data });

/**
 * Guarda o documento com hash e versão. Despesa e pagamento têm um documento vigente: enviar outro substitui o anterior, que continua guardado.
 * `inExpense`: o arquivo acabou de ser gravado na própria despesa, então aqui vai só o registro.
 */
export async function saveEvidence(db: DbOrTx, auth: AuthContext, t: Target, kind: string, doc: ReadDoc, inExpense = false) {
  const single = t.entity === 'gasto' || t.entity === 'pagamento';
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${`evidencia:${t.entity}:${t.entityId}`}))`);
  const prev = single ? await currentDoc(db, auth.tenantId, t.entity, t.entityId) : null;
  if (prev?.status === 'validada') throw unprocessable('Este documento já foi validado. Quem validou precisa recusar antes de receber outro.');
  if (prev) await db.update(d).set({ status: 'substituida' }).where(eq(d.id, prev.id));
  const [r] = await db.insert(d).values({ tenantId: auth.tenantId, lineId: t.lineId, costCenterId: t.costCenterId, entity: t.entity, entityId: t.entityId, kind, name: doc.name, mime: doc.mime, size: doc.size, sha256: doc.sha256, data: inExpense ? null : doc.data, version: (prev?.version ?? 0) + 1, replacesId: prev?.id ?? null, createdBy: auth.userId }).returning({ id: d.id });
  // o mesmo arquivo em outra despesa do centro é indício de nota lançada duas vezes
  const [twin] = t.entity !== 'gasto' ? [] : await db.select({ id: s.budgetExpenses.id, description: s.budgetExpenses.description }).from(d).innerJoin(s.budgetExpenses, eq(s.budgetExpenses.id, d.entityId)).where(and(eq(d.tenantId, auth.tenantId), eq(d.costCenterId, t.costCenterId), eq(d.sha256, doc.sha256), eq(d.entity, 'gasto'), ne(d.entityId, t.entityId), eq(s.budgetExpenses.status, 'valido'))).limit(1);
  await logDoc(db, auth, t, r!.id, prev ? 'substituido' : 'anexado', `${EVIDENCE_KIND_LABELS[kind] ?? kind} ${prev ? `trocado (versão ${prev.version + 1})` : 'anexado'}: ${doc.name}.${twin ? ` O mesmo arquivo já está na despesa “${twin.description}”.` : ''}`, { kind, sha256: doc.sha256, version: (prev?.version ?? 0) + 1, replaces: prev?.id ?? null, repeatedIn: twin?.id ?? null });
  return { id: r!.id, repeatedIn: twin ?? null };
}

/** Validar é de outra pessoa: Financeiro, Gestão ou Diretoria que veja o centro, e nunca quem enviou ou lançou. */
export const mayValidate = (auth: AuthContext, x: { uploadedBy: string | null; createdBy: string | null }) => (isFinance(auth) || decidesStages(auth).length > 0) && x.uploadedBy !== auth.userId && x.createdBy !== auth.userId;

export async function decideEvidence(db: DbOrTx, auth: AuthContext, id: string, decision: 'validar' | 'recusar', note: string | null) {
  const [doc] = await db.select({ id: d.id, entity: d.entity, entityId: d.entityId, lineId: d.lineId, status: d.status, name: d.name, sha256: d.sha256, version: d.version, createdBy: d.createdBy }).from(d).where(and(eq(d.id, id), eq(d.tenantId, auth.tenantId), isNull(d.deletedAt))).for('update');
  if (!doc) throw notFound();
  const t = await targetOf(db, auth, doc.entity as EvidenceEntity, doc.entityId ?? doc.lineId!, 'ver');
  if (!mayValidate(auth, { uploadedBy: doc.createdBy, createdBy: t.createdBy })) throw forbidden('Quem enviou o documento ou lançou o registro não valida. A validação é do Financeiro, da Gestão ou da Diretoria.');
  if (doc.status === 'substituida' || doc.status === 'excecao') throw unprocessable('Esta versão não está mais em análise.');
  const status = decision === 'validar' ? 'validada' : 'recusada';
  if (doc.status === status) return { ok: true, status };
  await db.update(d).set({ status, decidedBy: auth.userId, decidedAt: new Date(), decisionNote: note }).where(eq(d.id, doc.id));
  await logDoc(db, auth, t, doc.id, status, `documento ${doc.name} (versão ${doc.version}) ${status === 'validada' ? 'validado' : `recusado: ${note}`}.`, { from: doc.status, to: status, note, sha256: doc.sha256, version: doc.version });
  return { ok: true, status };
}

/** Exceção formal: só a Diretoria, com motivo. Conta à parte, nunca como documento completo. */
export async function grantException(db: DbOrTx, auth: AuthContext, t: Target, reason: string) {
  if (!decidesStages(auth).includes('diretoria')) throw forbidden('Só a Diretoria autoriza despesa sem documento.');
  const prev = await currentDoc(db, auth.tenantId, t.entity, t.entityId);
  if (prev && prev.status !== 'recusada') throw unprocessable('Já existe documento ou exceção para este registro.');
  if (prev) await db.update(d).set({ status: 'substituida' }).where(eq(d.id, prev.id));
  const [r] = await db.insert(d).values({ tenantId: auth.tenantId, lineId: t.lineId, costCenterId: t.costCenterId, entity: t.entity, entityId: t.entityId, kind: t.entity === 'pagamento' ? 'comprovante' : 'nota_fiscal', name: 'Exceção autorizada', mime: 'text/plain', size: 0, version: (prev?.version ?? 0) + 1, replacesId: prev?.id ?? null, status: 'excecao', decidedBy: auth.userId, decidedAt: new Date(), decisionNote: reason, createdBy: auth.userId }).returning({ id: d.id });
  await logDoc(db, auth, t, r!.id, 'excecao', `sem documento, com autorização da Diretoria: ${reason}`, { reason });
  return { id: r!.id };
}

/** Arquivo de uma versão. O comprovante da despesa mora na própria despesa. */
export async function fileOf(db: DbOrTx, doc: { id: string; entity: string; entityId: string | null }) {
  const [r] = await db.select({ data: d.data }).from(d).where(eq(d.id, doc.id));
  if (r?.data) return r.data;
  if (doc.entity !== 'gasto' || !doc.entityId) return null;
  const [e] = await db.select({ data: s.budgetExpenses.docData }).from(s.budgetExpenses).where(eq(s.budgetExpenses.id, doc.entityId));
  return e?.data ?? null;
}
export async function openEvidence(db: DbOrTx, auth: AuthContext, id: string) {
  const [doc] = await db.select({ id: d.id, entity: d.entity, entityId: d.entityId, lineId: d.lineId, name: d.name, mime: d.mime, version: d.version }).from(d).where(and(eq(d.id, id), eq(d.tenantId, auth.tenantId), isNull(d.deletedAt)));
  if (!doc) throw notFound();
  const t = await targetOf(db, auth, doc.entity as EvidenceEntity, doc.entityId ?? doc.lineId!, 'ver'), data = await fileOf(db, doc);
  if (!data) throw notFound('Este registro não tem arquivo.');
  await logDoc(db, auth, t, doc.id, 'baixado', `documento ${doc.name} (versão ${doc.version}) aberto.`);
  return { name: doc.name, mime: doc.mime, data };
}

/** Situação do documento de uma despesa ou pagamento, em SQL (para listar e contar sem trazer arquivo). */
export const stateSql = (entity: 'gasto' | 'pagamento', id: ReturnType<typeof sql>) => sql`coalesce((select b.status from budget_documents b where b.entity = ${entity} and b.entity_id = ${id} and b.status <> 'substituida' and b.deleted_at is null order by b.version desc limit 1), 'pendente')`;
/** Despesas do mês ainda sem documento aceito (falta ou recusado). */
export async function missingInMonth(db: DbOrTx, tenantId: string, month: string) {
  const [r] = (await db.execute(sql`select count(*)::int n from budget_expenses e where e.tenant_id = ${tenantId} and e.status = 'valido' and e.occurred_on >= (${month} || '-01')::date and e.occurred_on < ((${month} || '-01')::date + interval '1 month') and ${stateSql('gasto', sql`e.id`)} in ('pendente', 'recusada')`)).rows as { n: number }[];
  return r!.n;
}

// ------------------------------------------------------------------ conferências da compra
type Purchase = typeof s.purchaseRequests.$inferSelect;
const FIELD: Record<Exclude<PurchaseCheck, 'liberacao'>, 'financeCheck' | 'legalReview' | 'directorSigned'> = { financeiro: 'financeCheck', juridico: 'legalReview', diretoria: 'directorSigned' };
/** Última decisão de cada conferência das compras pedidas. */
export async function checksOf(db: DbOrTx, ids: string[]) {
  const c = s.purchaseChecks;
  return ids.length ? db.selectDistinctOn([c.purchaseId, c.kind], { purchaseId: c.purchaseId, kind: c.kind, decision: c.decision, amountCents: c.amountCents, note: c.note, role: c.role, at: c.createdAt, actor: s.users.name }).from(c).leftJoin(s.users, eq(s.users.id, c.actorId)).where(inArray(c.purchaseId, ids)).orderBy(c.purchaseId, c.kind, desc(c.createdAt)) : [];
}
/**
 * Registra quem conferiu e sobre qual valor. Se a compra ficou mais cara que o valor analisado, a conferência cai e precisa ser refeita.
 * Devolve os campos a gravar na compra e o que caiu.
 */
export async function recordChecks(db: DbOrTx, auth: AuthContext, cur: Purchase, next: Purchase) {
  const amountCents = purchaseAmount(next), last = await checksOf(db, [cur.id]), rows: (typeof s.purchaseChecks.$inferInsert)[] = [], undo: Partial<Purchase> = {}, dropped: PurchaseCheck[] = [];
  const base = { tenantId: auth.tenantId, purchaseId: cur.id, amountCents, role: budgetRole(auth), actorId: auth.userId };
  const seen = (k: PurchaseCheck) => { const x = last.find((c) => c.kind === k && c.decision === 'registrada'); return x ? x.amountCents : null; };
  for (const [kind, f] of Object.entries(FIELD) as [Exclude<PurchaseCheck, 'liberacao'>, (typeof FIELD)['financeiro']][]) {
    if (next[f] !== cur[f]) rows.push({ ...base, kind, decision: next[f] ? 'registrada' : 'desfeita' });
    else if (cur[f] && checkExpired(seen(kind), amountCents)) { undo[f] = false; dropped.push(kind); rows.push({ ...base, kind, decision: 'desfeita', actorId: null, role: 'sistema', note: 'O valor da compra subiu depois da conferência.' }); }
  }
  if ((next.directorRelease ?? '') !== (cur.directorRelease ?? '')) rows.push({ ...base, kind: 'liberacao', decision: next.directorRelease ? 'registrada' : 'desfeita', note: next.directorRelease });
  else if (cur.directorRelease && checkExpired(seen('liberacao'), amountCents)) { undo.directorRelease = null; dropped.push('liberacao'); rows.push({ ...base, kind: 'liberacao', decision: 'desfeita', actorId: null, role: 'sistema', note: 'O valor da compra subiu depois da liberação.' }); }
  if (rows.length) await db.insert(s.purchaseChecks).values(rows);
  return { undo, dropped };
}
