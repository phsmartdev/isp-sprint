/**
 * Automações diárias do orçamento (fase 5, 23/12/2026), na rotina diária que já existe: decisão atrasada (com
 * escalonamento à Diretoria), desvio do mês sem justificativa e contrato a vencer. Avisos consolidados por pessoa e dia,
 * com chave estável (o mesmo aviso não sai duas vezes); somem sozinhos quando a pendência é resolvida, porque cada
 * dia recalcula a partir dos fatos. Sem valores no título.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { needsJustification, quarterOfMonth } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { accountsOf, categoryOf, effectiveCostCenters, quarterNumbers, totals } from './budget';
import { deciders, notifyBudget } from './budgetClosing';

const DECIDABLE = ['enviado', 'em_analise', 'em_revisao'];
const prevMonth = (d: string) => { const [y, m] = d.split('-').map(Number); return m === 1 ? `${y! - 1}-12` : `${y}-${String(m! - 1).padStart(2, '0')}`; };
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many.replace('{n}', String(n)));

export async function runBudgetAutomations(db: DbOrTx, tenantId: string, today: string) {
  const out = { atrasadas: 0, escaladas: 0, desvios: 0, renovacoes: 0 };
  const ccs = (await effectiveCostCenters(db, tenantId)).filter((c) => c.active && c.kind !== 'area');
  if (!ccs.length) return out;
  const people = (c: (typeof ccs)[number]) => [...c.ownerIds, c.managerId, c.leaderId].filter(Boolean) as string[];

  // 1. decisões paradas há mais de 3 dias: um aviso por pessoa e dia; mais de 7 dias, a Diretoria também recebe
  const late = await db.select({ id: s.budgetLines.id, cc: s.budgetLines.costCenterId, stage: s.budgetLines.approvalStage, at: s.budgetLines.updatedAt, createdBy: s.budgetLines.createdBy, ownerId: s.budgetLines.ownerId }).from(s.budgetLines)
    .where(and(eq(s.budgetLines.tenantId, tenantId), isNull(s.budgetLines.deletedAt), inArray(s.budgetLines.approvalState, DECIDABLE), sql`${s.budgetLines.updatedAt} < (${today}::date - 3)`));
  const perUser = new Map<string, number>();
  for (const l of late) for (const u of await deciders(db, tenantId, (l.stage ?? 'diretoria') as 'gerencia' | 'diretoria', [l.cc])) if (u !== l.createdBy && u !== l.ownerId) perUser.set(u, (perUser.get(u) ?? 0) + 1);
  for (const [u, n] of perUser) out.atrasadas += await notifyBudget(db, tenantId, [u], { event: 'aprovacao_atrasada', title: plural(n, '1 decisão do orçamento espera há mais de 3 dias', '{n} decisões do orçamento esperam há mais de 3 dias'), link: '/orcamento?t=decisoes', key: `atraso:${today}` });
  const old = late.filter((l) => l.at.getTime() < Date.parse(`${plusDays(today, -7)}T00:00:00Z`));
  if (old.length) out.escaladas += await notifyBudget(db, tenantId, await deciders(db, tenantId, 'diretoria'), { event: 'aprovacao_escalada', title: plural(old.length, '1 decisão do orçamento parada há mais de 7 dias', '{n} decisões do orçamento paradas há mais de 7 dias'), link: '/orcamento?t=decisoes', key: `atraso7:${today}` });

  // 2. nos primeiros dias do mês: desvio do mês anterior sem justificativa (uma vez por centro e mês)
  if (Number(today.slice(8, 10)) <= 5) {
    const month = prevMonth(today), year = Number(month.slice(0, 4)), ids = ccs.map((c) => c.id);
    const { rows } = await quarterNumbers(db, tenantId, year, quarterOfMonth(month), ids), all = await accountsOf(db, tenantId);
    const done = new Set((await db.select({ cc: s.budgetReviews.costCenterId, a: s.budgetReviews.accountId }).from(s.budgetReviews).where(and(eq(s.budgetReviews.tenantId, tenantId), eq(s.budgetReviews.month, month)))).map((r) => `${r.cc}|${r.a}`));
    const groups = new Map<string, typeof rows>();
    for (const r of rows.filter((x) => x.month === month)) { const k = `${r.cc}|${categoryOf(r.account, all)}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
    const count = new Map<string, number>();
    for (const [k, rs] of groups) { const t = totals(rs); if (needsJustification(t.planned, t.realized) && !done.has(k)) { const cc = k.split('|')[0]!; count.set(cc, (count.get(cc) ?? 0) + 1); } }
    for (const [cc, n] of count) { const c = ccs.find((x) => x.id === cc)!; out.desvios += await notifyBudget(db, tenantId, people(c), { event: 'desvio_sem_justificativa', title: `${c.name}: ${plural(n, '1 desvio', '{n} desvios')} de ${month.split('-').reverse().join('/')} sem justificativa`, link: `/orcamento?t=revisoes&y=${year}`, key: `desvio:${cc}:${month}` }); }
  }

  // 3. contrato ou licença que vence (ou renova) em até 30 dias: decidir a renovação
  const due = await db.select({ id: s.resourceContracts.id, name: s.resourceContracts.name, cc: s.resourceContracts.costCenterId, ownerId: s.resourceContracts.ownerId, kind: s.resourceContracts.kind, when: sql<string>`coalesce(${s.resourceContracts.renewalOn}, ${s.resourceContracts.endOn})::text` }).from(s.resourceContracts)
    .where(and(eq(s.resourceContracts.tenantId, tenantId), eq(s.resourceContracts.status, 'ativo'), sql`coalesce(${s.resourceContracts.renewalOn}, ${s.resourceContracts.endOn}) between ${today}::date and (${today}::date + 30)`));
  for (const r of due) {
    const c = ccs.find((x) => x.id === r.cc);
    out.renovacoes += await notifyBudget(db, tenantId, [r.ownerId, ...(c ? people(c) : [])], { event: 'contrato_a_vencer', title: `Decidir a renovação: ${r.name} vence em ${r.when.split('-').reverse().join('/')}`, link: `/orcamento/recursos?tipo=${r.kind === 'software' ? 'software' : 'contratos'}`, key: `renovacao:${r.id}:${r.when}` });
  }
  return out;
}
