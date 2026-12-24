/**
 * Checklist do fechamento (fase 5, 23/12/2026): calculado dos fatos do mês, nunca marcado à mão. O que "bloqueia"
 * impede enviar para validação e fechar; o que é "aviso" fica registrado na versão do fechamento (obrigação legítima
 * em aberto continua classificada, não some).
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { needsJustification, quarterOfMonth } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { evidencePolicy } from '../routes/budgetCentral';
import { accountsOf, categoryOf, effectiveCostCenters, quarterNumbers, totals } from './budget';
import { stateSql } from './budgetEvidence';

export type CheckItem = { key: string; label: string; state: 'ok' | 'bloqueia' | 'aviso'; count: number; detail: string; link: string };
const lastDay = (m: string) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y!, mo!, 0)).toISOString().slice(0, 10); };

export async function monthChecklist(db: DbOrTx, tenantId: string, month: string): Promise<CheckItem[]> {
  const year = Number(month.slice(0, 4)), quarter = quarterOfMonth(month), end = lastDay(month), out: CheckItem[] = [];
  const ccs = (await effectiveCostCenters(db, tenantId)).filter((c) => c.active && c.kind !== 'area'), ids = ccs.map((c) => c.id);
  const inList = ids.length ? sql`(${sql.join(ids.map((i) => sql`${i}`), sql`, `)})` : sql`(null)`;
  const n = async (q: ReturnType<typeof sql>) => Number(((await db.execute<{ n: number }>(q)).rows[0]?.n) ?? 0);
  const add = (key: string, label: string, count: number, blocking: boolean, ok: string, bad: string, link: string) => out.push({ key, label, state: !count ? 'ok' : blocking ? 'bloqueia' : 'aviso', count, detail: count ? bad.replace('{n}', String(count)) : ok, link });

  add('aprovacoes', 'Lançamentos do mês decididos', await n(sql`select count(*)::int n from budget_lines where tenant_id = ${tenantId} and month = ${month} and deleted_at is null and cost_center_id in ${inList} and approval_state in ('enviado', 'em_analise', 'questionado', 'em_revisao')`),
    true, 'Nenhum lançamento do mês esperando decisão.', '{n} lançamento(s) do mês ainda esperando decisão.', `/orcamento?t=decisoes&y=${year}&q=${quarter}`);
  add('guardiao', 'Ajustes do Guardião decididos', await n(sql`select count(*)::int n from budget_adjustments where tenant_id = ${tenantId} and month = ${month} and status = 'pendente' and cost_center_id in ${inList}`),
    true, 'Nenhum pedido ao Guardião em aberto no mês.', '{n} pedido(s) ao Guardião sem decisão.', `/orcamento?t=decisoes&y=${year}&q=${quarter}`);

  // desvios acima do limite sem justificativa, por centro e categoria (a mesma regra da Revisão mensal)
  let devs = 0;
  if (ids.length) {
    const { rows } = await quarterNumbers(db, tenantId, year, quarter, ids), all = await accountsOf(db, tenantId);
    const done = new Set((await db.select({ cc: s.budgetReviews.costCenterId, a: s.budgetReviews.accountId }).from(s.budgetReviews).where(and(eq(s.budgetReviews.tenantId, tenantId), eq(s.budgetReviews.month, month), inArray(s.budgetReviews.costCenterId, ids)))).map((r) => `${r.cc}|${r.a}`));
    const groups = new Map<string, typeof rows>();
    for (const r of rows.filter((x) => x.month === month)) { const k = `${r.cc}|${categoryOf(r.account, all)}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
    for (const [k, rs] of groups) { const t = totals(rs); if (needsJustification(t.planned, t.realized) && !done.has(k)) devs++; }
  }
  add('desvios', 'Desvios justificados', devs, true, 'Nenhum desvio acima do limite sem justificativa.', '{n} categoria(s) com desvio acima do limite sem justificativa.', `/orcamento?t=revisoes&y=${year}`);

  const docRule = !!(await evidencePolicy(db, tenantId)).despesa;
  const noDoc = await n(sql`select count(*)::int n from budget_expenses e where e.tenant_id = ${tenantId} and e.status = 'valido' and e.cost_center_id in ${inList} and e.occurred_on >= (${month} || '-01')::date and e.occurred_on < ((${month} || '-01')::date + interval '1 month') and ${stateSql('gasto', sql`e.id`)} in ('pendente', 'recusada', 'enviada')`);
  add('documentos', 'Documentos das despesas validados', noDoc, docRule, 'Todas as despesas do mês com documento validado ou exceção.', docRule ? '{n} despesa(s) do mês sem documento validado (a regra "Despesa só com documento" está ligada).' : '{n} despesa(s) do mês sem documento validado.', `/orcamento?t=evidencias&y=${year}`);
  add('pagamentos', 'Pagamentos do mês conciliados', await n(sql`select count(*)::int n from budget_payables p where p.tenant_id = ${tenantId} and p.status = 'aberto' and p.cost_center_id in ${inList} and p.due_on <= ${end}
      and p.amount_cents > coalesce((select sum(case when y.kind = 'estorno' then -y.amount_cents else y.amount_cents end) from budget_payments y where y.payable_id = p.id), 0)`),
    false, 'Nada vencido até o fim do mês sem pagamento.', '{n} título(s) vencido(s) até o fim do mês ainda em aberto (ficam classificados no fechamento).', `/orcamento?t=consumos&y=${year}&q=${quarter}`);
  add('reservas', 'Reservas de compra conferidas', await n(sql`select count(*)::int n from budget_reservations where tenant_id = ${tenantId} and status = 'ativa' and month <= ${month} and cost_center_id in ${inList}`),
    false, 'Nenhuma reserva de compra em aberto até o mês.', '{n} compra(s) com saldo ainda reservado: confira se ainda vão ser recebidas.', '/orcamento/compras');
  add('duplicidades', 'Possíveis despesas em dobro tratadas', await n(sql`select count(*)::int n from (select 1 from budget_expenses e where e.tenant_id = ${tenantId} and e.status = 'valido' and e.cost_center_id in ${inList} and e.occurred_on >= (${month} || '-01')::date and e.occurred_on < ((${month} || '-01')::date + interval '1 month') and e.supplier_id is not null group by e.cost_center_id, e.supplier_id, e.amount_cents having count(*) > 1) g`),
    false, 'Nenhuma despesa com mesmo fornecedor e valor no mês.', '{n} grupo(s) de despesas com mesmo fornecedor e valor no mês: confira.', `/orcamento?t=decisoes&y=${year}&q=${quarter}`);
  return out;
}
export const blocking = (c: CheckItem[]) => c.filter((x) => x.state === 'bloqueia');
