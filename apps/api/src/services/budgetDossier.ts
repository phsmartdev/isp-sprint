/** Dossiê: junta o que já está registrado sobre um lançamento, uma despesa ou uma compra. Nada é copiado; é montado na hora. */
import { reservationOf } from './budgetReservation';
import PizZip from 'pizzip';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { APPROVAL_STATE_LABELS, EVIDENCE_KIND_LABELS, EVIDENCE_STATE_LABELS, EXECUTION_STATE_LABELS, PURCHASE_CHECKS, PURCHASE_CHECK_LABELS, PURCHASE_STATUS_LABELS, purchaseAmount, purchasePending, type ApprovalState, type EvidenceState, type ExecutionState, type PurchaseStatus } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import type { AuthContext } from '../http/context';
import { unprocessable } from '../http/errors';
import { decidesStages, isFinance } from './budget';
import { checksOf, fileOf, targetOf } from './budgetEvidence';
import { brl } from './email';

export const DOSSIER_ENTITIES = ['item', 'gasto', 'compra'] as const;
export type DossierEntity = (typeof DOSSIER_ENTITIES)[number];
const DECISIONS = /^(aprovad|rejeitad|devolvid|recusad|validad|excecao|guardiao_|em_revisao|encerrad|conciliad|cancelad|estorno)/;
const BY_SYSTEM = 'Sistema';
const day = (v: string) => v.split('-').reverse().join('/');

export async function dossierOf(db: DbOrTx, auth: AuthContext, entity: DossierEntity, id: string) {
  const t = await targetOf(db, auth, entity, id, 'ver'), leader = auth.budget?.role === 'lideranca';
  const [center] = await db.select({ code: s.costCenters.code, name: s.costCenters.name }).from(s.costCenters).where(eq(s.costCenters.id, t.costCenterId));
  const money: { label: string; cents: number }[] = [], pending: string[] = [], people: { role: string; name: string }[] = [], ids = [id];
  const names = new Map((await db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(eq(s.users.tenantId, auth.tenantId))).map((u) => [u.id, u.name])), person = (role: string, u: string | null) => { if (u && names.has(u) && !people.some((p) => p.role === role && p.name === names.get(u))) people.push({ role, name: names.get(u)! }); };
  let title = t.label, code: string | null = null, status = '', accountId: string | null = null, supplierId: string | null = null, reason: string | null = null;
  const expenseIds: string[] = [], payIds: string[] = [], buyIds: string[] = [];
  if (entity === 'item') {
    const [l] = await db.select().from(s.budgetLines).where(eq(s.budgetLines.id, id));
    const [ex, pay, buys, adj] = await Promise.all([
      db.select({ id: s.budgetExpenses.id, cents: s.budgetExpenses.amountCents, by: s.budgetExpenses.createdBy }).from(s.budgetExpenses).where(and(eq(s.budgetExpenses.lineId, id), eq(s.budgetExpenses.status, 'valido'))),
      db.select().from(s.budgetPayments).where(eq(s.budgetPayments.lineId, id)),
      db.select({ id: s.purchaseRequests.id }).from(s.purchaseRequests).where(eq(s.purchaseRequests.lineId, id)),
      db.select({ id: s.budgetAdjustments.id }).from(s.budgetAdjustments).where(eq(s.budgetAdjustments.lineId, id)),
    ]);
    title = l!.what; code = l!.code; accountId = l!.accountId; supplierId = l!.supplierId; reason = l!.justification;
    status = `${APPROVAL_STATE_LABELS[l!.approvalState as ApprovalState]}, execução ${EXECUTION_STATE_LABELS[l!.executionState as ExecutionState].toLowerCase()}`;
    const reversed = new Set(pay.map((p) => p.reversesId)), paid = pay.filter((p) => p.kind === 'pagamento' && !reversed.has(p.id)), spent = ex.reduce((a, e) => a + e.cents, 0), limit = l!.limitCents ?? l!.approvedCents ?? 0;
    money.push({ label: 'Planejado', cents: l!.amountCents }, { label: 'Autorizado', cents: limit }, { label: 'Contratado', cents: l!.contractedCents ?? 0 }, { label: 'Realizado', cents: spent }, { label: 'Pago', cents: paid.reduce((a, p) => a + p.amountCents, 0) }, { label: 'Saldo', cents: limit - Math.max(spent, l!.executionState === 'encerrado' ? 0 : l!.contractedCents ?? 0) });
    person('Responsável', l!.ownerId); person('Planejou', l!.createdBy); person('Decidiu', l!.decidedBy); for (const e of ex) person('Lançou despesa', e.by); for (const p of paid) { person('Registrou pagamento', p.createdBy); person('Conciliou', p.reconciledBy); }
    expenseIds.push(...ex.map((e) => e.id)); payIds.push(...paid.map((p) => p.id)); buyIds.push(...buys.map((b) => b.id)); ids.push(...expenseIds, ...pay.map((p) => p.id), ...buyIds, ...adj.map((a) => a.id));
    const open = paid.filter((p) => !p.reconciledAt).length; if (open) pending.push(`${open} ${open === 1 ? 'pagamento sem conciliação' : 'pagamentos sem conciliação'}`);
  } else if (entity === 'gasto') {
    const [e] = await db.select({ occurredOn: s.budgetExpenses.occurredOn, cents: s.budgetExpenses.amountCents, status: s.budgetExpenses.status, why: s.budgetExpenses.cancelReason, accountId: s.budgetExpenses.accountId, supplierId: s.budgetExpenses.supplierId, by: s.budgetExpenses.createdBy, cancelledBy: s.budgetExpenses.cancelledBy, purchaseId: s.budgetExpenses.purchaseId }).from(s.budgetExpenses).where(eq(s.budgetExpenses.id, id));
    status = e!.status === 'cancelado' ? `Cancelada: ${e!.why ?? ''}` : `Realizada em ${day(e!.occurredOn)}`; accountId = e!.accountId; supplierId = e!.supplierId; money.push({ label: 'Valor', cents: e!.cents }); person('Lançou', e!.by); person('Cancelou', e!.cancelledBy);
    if (e!.status === 'valido') expenseIds.push(id); if (e!.purchaseId) { buyIds.push(e!.purchaseId); ids.push(e!.purchaseId); }
  } else {
    const [p] = await db.select().from(s.purchaseRequests).where(eq(s.purchaseRequests.id, id));
    status = PURCHASE_STATUS_LABELS[p!.status as PurchaseStatus]; accountId = p!.accountId; supplierId = p!.supplierId; reason = p!.specification; money.push({ label: 'Estimado', cents: p!.estimatedCents }, { label: 'Valor em análise', cents: purchaseAmount(p!) }); person('Solicitou', p!.requestedBy); buyIds.push(id);
    // reserva e despesas da compra: o dossiê da compra mostra o caminho até a despesa
    const rv = await reservationOf(db, id); if (rv) money.push({ label: 'Reservado', cents: rv.reserved }, { label: 'Realizado', cents: rv.realized }, { label: rv.status === 'ativa' ? 'Ainda reservado' : 'Liberado', cents: rv.status === 'ativa' ? rv.open : rv.released });
    const ex = await db.select({ id: s.budgetExpenses.id, by: s.budgetExpenses.createdBy }).from(s.budgetExpenses).where(and(eq(s.budgetExpenses.purchaseId, id), eq(s.budgetExpenses.status, 'valido')));
    for (const x of ex) person('Lançou despesa', x.by); expenseIds.push(...ex.map((x) => x.id)); ids.push(...ex.map((x) => x.id));
    if (!['cancelado', 'recebido', 'comprado'].includes(p!.status)) pending.push(...purchasePending({ kind: p!.kind as 'consumo', financeCheck: p!.financeCheck, legalReview: p!.legalReview, directorSigned: p!.directorSigned || !!p!.directorRelease, quotes: p!.quotes.length }));
  }
  const d = s.budgetDocuments;
  const docs = await db.select({ id: d.id, entity: d.entity, entityId: d.entityId, kind: d.kind, name: d.name, mime: d.mime, size: d.size, sha256: d.sha256, version: d.version, status: d.status, note: d.decisionNote, decidedAt: d.decidedAt, decidedBy: d.decidedBy, createdBy: d.createdBy, at: d.createdAt }).from(d).where(and(eq(d.tenantId, auth.tenantId), isNull(d.deletedAt), sql`(${d.entity}, ${d.entityId}) in (${sql.join([[entity, id], ...expenseIds.map((x) => ['gasto', x]), ...payIds.map((x) => ['pagamento', x]), ...buyIds.map((x) => ['compra', x])].map(([a, b]) => sql`(${a}::text, ${b}::uuid)`), sql`, `)})`)).orderBy(asc(d.createdAt));
  // o que falta: cada despesa e pagamento precisa de um documento aceito
  const lacking = (e: string, list: string[]) => list.filter((x) => !docs.some((k) => k.entity === e && k.entityId === x && !['substituida', 'recusada'].includes(k.status))).length, waiting = docs.filter((k) => k.status === 'enviada' && ['gasto', 'pagamento'].includes(k.entity)).length;
  const noExp = lacking('gasto', expenseIds), noPay = lacking('pagamento', payIds);
  if (noExp) pending.push(`${noExp} ${noExp === 1 ? 'despesa sem documento aceito' : 'despesas sem documento aceito'}`); if (noPay) pending.push(`${noPay} ${noPay === 1 ? 'pagamento sem comprovante' : 'pagamentos sem comprovante'}`); if (waiting) pending.push(`${waiting} ${waiting === 1 ? 'documento aguarda validação' : 'documentos aguardam validação'}`);
  if (entity === 'compra' && status === PURCHASE_STATUS_LABELS.recebido && !docs.some((k) => k.kind === 'entrega')) pending.push('Compra recebida sem comprovação de entrega');
  const e = s.budgetEvents, seesAccess = decidesStages(auth).length > 0 || isFinance(auth);
  const events = await db.select({ id: e.id, at: e.createdAt, entity: e.entity, action: e.action, summary: e.summary, role: e.actorRole, actor: s.users.name }).from(e).leftJoin(s.users, eq(s.users.id, e.actorId))
    .where(and(eq(e.tenantId, auth.tenantId), eq(e.costCenterId, t.costCenterId), sql`(${inArray(e.entityId, ids)} or (${e.entity} = 'documento' and ${e.data}->>'of' in (${sql.join(ids.map((x) => sql`${x}`), sql`, `)})))`, leader ? inArray(e.entity, ['gasto', 'compra', 'documento']) : undefined, seesAccess ? undefined : sql`${e.action} <> 'baixado'`)).orderBy(asc(e.createdAt)).limit(1000);
  const checks = await db.select({ kind: s.purchaseChecks.kind, decision: s.purchaseChecks.decision, cents: s.purchaseChecks.amountCents, note: s.purchaseChecks.note, role: s.purchaseChecks.role, at: s.purchaseChecks.createdAt, actor: s.users.name }).from(s.purchaseChecks).leftJoin(s.users, eq(s.users.id, s.purchaseChecks.actorId)).where(buyIds.length ? inArray(s.purchaseChecks.purchaseId, buyIds) : sql`false`).orderBy(asc(s.purchaseChecks.createdAt));
  const checkText = (c: (typeof checks)[number]) => `${PURCHASE_CHECK_LABELS[c.kind as 'financeiro']} ${c.decision} sobre ${brl(c.cents)}${c.note ? `. ${c.note}` : ''}`;
  const decisions = [...events.filter((x) => DECISIONS.test(x.action)).map((x) => ({ at: x.at, actor: x.actor ?? BY_SYSTEM, role: x.role, text: x.summary })), ...checks.map((c) => ({ at: c.at, actor: c.actor ?? BY_SYSTEM, role: c.role, text: checkText(c) }))].sort((a, b) => +a.at - +b.at);
  const [acc] = accountId ? await db.select({ code: s.budgetAccounts.code, name: s.budgetAccounts.name }).from(s.budgetAccounts).where(eq(s.budgetAccounts.id, accountId)) : [], [sup] = supplierId ? await db.select({ name: s.suppliers.name }).from(s.suppliers).where(eq(s.suppliers.id, supplierId)) : [];
  return {
    entity, id, title, code, status, reason, center: center!, account: acc ?? null, supplier: sup?.name ?? null, lineId: leader || entity === 'item' ? null : t.lineId, money, people, pending, decisions, canExport: !leader,
    evidences: docs.map((k) => ({ ...k, label: EVIDENCE_KIND_LABELS[k.kind] ?? k.kind, statusLabel: EVIDENCE_STATE_LABELS[k.status as EvidenceState], createdByName: names.get(k.createdBy ?? '') ?? null, decidedByName: names.get(k.decidedBy ?? '') ?? null, hasFile: k.status !== 'excecao' && k.size > 0 })),
    timeline: events.map((x) => ({ id: x.id, at: x.at, actor: x.actor ?? BY_SYSTEM, role: x.role, text: x.summary })),
  };
}
export type Dossier = Awaited<ReturnType<typeof dossierOf>>;

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const when = (v: Date | null, tz: string) => (v ? new Date(v).toLocaleString('pt-BR', { timeZone: tz }) : '');
/** Texto que começa com = + - @ viraria fórmula na planilha. */
const cell = (v: unknown) => { const x = String(v ?? '').replace(/\r?\n/g, ' '), y = /^[=+\-@\t]/.test(x) ? `'${x}` : x; return /[;"]/.test(y) ? `"${y.replace(/"/g, '""')}"` : y; };
const ROLE: Record<string, string> = { diretoria: 'Diretoria', gerencia: 'Gestão', lideranca: 'Liderança', sistema: 'Sistema' };

/** Pacote de auditoria: relatório, inventário com hash e os documentos. Gerado na hora e não fica guardado. */
export async function dossierZip(db: DbOrTx, auth: AuthContext, x: Dossier) {
  const files = x.evidences.filter((k) => k.hasFile);
  if (files.reduce((a, k) => a + k.size, 0) > 80_000_000) throw unprocessable('Os documentos somam mais de 80 MB. Baixe-os um a um pelo dossiê.');
  const zip = new PizZip(), tz = auth.timezone, path = new Map<string, string>();
  for (const [i, k] of files.entries()) { const data = await fileOf(db, k); if (!data) continue; const p = `documentos/${String(i + 1).padStart(2, '0')}-${k.kind}-v${k.version}-${k.name.replace(/[^\p{L}\p{N}. _-]+/gu, '_')}`; zip.file(p, data); path.set(k.id, p); }
  const table = (head: string[], rows: unknown[][]) => (rows.length ? `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '<p>Nenhum registro.</p>');
  zip.file('relatorio.html', `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Dossiê: ${esc(x.title)}</title><style>body{font:14px/1.5 system-ui,sans-serif;color:#1c2733;max-width:980px;margin:32px auto;padding:0 20px}h1{font-size:22px;margin:0}h2{font-size:16px;margin:28px 0 8px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #d8dee6;vertical-align:top}th{font-size:12px;color:#5b6775}p{margin:4px 0}code{font-size:11px;word-break:break-all}</style>
<h1>${esc(x.title)}</h1><p>${[x.code, x.status, `${x.center.code} ${x.center.name}`, x.account && `${x.account.code} ${x.account.name}`, x.supplier].filter(Boolean).map(esc).join(' · ')}</p>${x.reason ? `<p>${esc(x.reason)}</p>` : ''}
<h2>Valores</h2>${table(['Item', 'Valor'], x.money.map((m) => [m.label, brl(m.cents)]))}<h2>Pendências</h2>${x.pending.length ? `<ul>${x.pending.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : '<p>Nenhuma.</p>'}
<h2>Participantes</h2>${table(['Papel', 'Pessoa'], x.people.map((p) => [p.role, p.name]))}<h2>Decisões</h2>${table(['Quando', 'Quem', 'Papel', 'Decisão'], x.decisions.map((k) => [when(k.at, tz), k.actor, ROLE[k.role ?? ''] ?? 'Não registrado', k.text]))}
<h2>Documentos</h2>${table(['Tipo', 'Arquivo', 'Versão', 'Situação', 'Enviado por', 'Validado por', 'SHA-256'], x.evidences.map((k) => [k.label, k.name, k.version, k.statusLabel, k.createdByName, k.decidedByName, k.sha256]))}<h2>Linha do tempo</h2>${table(['Quando', 'Quem', 'Fato'], x.timeline.map((k) => [when(k.at, tz), k.actor, k.text]))}
<p style="margin-top:28px;color:#5b6775">Gerado em ${when(new Date(), tz)} por ${esc(auth.name)}. Registro técnico do RevOps; não substitui auditoria externa.</p></html>`);
  zip.file('inventario.csv', `\ufeff${[['tipo', 'arquivo', 'versao', 'situacao', 'tamanho_bytes', 'sha256', 'enviado_por', 'enviado_em', 'validado_por', 'validado_em', 'observacao', 'caminho'], ...x.evidences.map((k) => [k.label, k.name, k.version, k.statusLabel, k.size, k.sha256, k.createdByName, when(k.at, tz), k.decidedByName, when(k.decidedAt, tz), k.note, path.get(k.id)])].map((r) => r.map(cell).join(';')).join('\r\n')}`);
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}
