/**
 * Painel do orçamento (fase 4, 23/12/2026): a central de aprovações (o que espera a decisão desta pessoa, com as mesmas
 * regras de alçada e segregação das telas onde se decide), os alertas preventivos do Guardião e os indicadores de
 * conformidade com numerador e denominador separados. Só leitura: decidir continua nas telas de cada coisa.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { purchasePending, type ApprovalState, type PurchaseKind } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import type { AuthContext } from '../http/context';
import { canDecide, decidableNow } from '../routes/budgetCentral';
import { needsDirector } from '../routes/budgetRevisions';
import { decidesStages, isBudgetDirector, isFinance, quarterNumbers } from './budget';
import { mayValidate, stateSql } from './budgetEvidence';
import { todayIn } from './vacations';

export type Pending = { kind: 'lancamento' | 'guardiao' | 'revisao' | 'compra' | 'documento' | 'fechamento'; id: string; title: string; detail: string; center: string | null; amountCents: number | null; since: string | null; by: string | null; link: string };
type Center = { id: string; code: string; name: string };
const director = (auth: AuthContext) => isBudgetDirector(auth) && decidesStages(auth).includes('diretoria');
const names = async (db: DbOrTx, ids: (string | null)[]) => { const u = [...new Set(ids.filter(Boolean))] as string[]; return new Map(u.length ? (await db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(inArray(s.users.id, u))).map((x) => [x.id, x.name]) : []); };
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

/** O que espera a decisão desta pessoa, nos centros que ela vê. */
export async function approvalsFor(db: DbOrTx, auth: AuthContext, centers: Center[]): Promise<Pending[]> {
  const ids = centers.map((c) => c.id), cn = new Map(centers.map((c) => [c.id, c.name])), out: Pending[] = [];
  if (!ids.length) return out;
  const stages = decidesStages(auth);
  if (stages.length) {
    const lines = await db.select().from(s.budgetLines).where(and(eq(s.budgetLines.tenantId, auth.tenantId), inArray(s.budgetLines.costCenterId, ids), isNull(s.budgetLines.deletedAt), inArray(s.budgetLines.approvalState, ['planejado', 'enviado', 'em_analise', 'em_revisao'] as ApprovalState[])));
    const mine = lines.filter((l) => decidableNow(auth, l) && canDecide(auth, l)), nm = await names(db, mine.map((l) => l.createdBy));
    for (const l of mine) out.push({ kind: 'lancamento', id: l.id, title: `${l.code ?? 'Lançamento'} · ${l.what}`, detail: l.approvalStage === 'gerencia' ? 'Etapa da Gestão' : 'Aprovação final', center: cn.get(l.costCenterId) ?? null, amountCents: Number(l.amountCents), since: iso(l.updatedAt), by: nm.get(l.createdBy!) ?? null, link: `/orcamento?t=central&lancamento=${l.id}` });
    const revs = await db.select().from(s.budgetRevisions).where(and(eq(s.budgetRevisions.tenantId, auth.tenantId), eq(s.budgetRevisions.status, 'pendente')));
    const rv = revs.filter((r) => r.requestedBy !== auth.userId && r.items.every((i) => ids.includes(i.costCenterId)) && (needsDirector(r.kind, r.items) ? stages.includes('diretoria') : true)), rn = await names(db, rv.map((r) => r.requestedBy));
    for (const r of rv) out.push({ kind: 'revisao', id: r.id, title: `${r.kind === 'remanejamento' ? 'Remanejamento' : 'Revisão'} ${r.version} de ${r.year}`, detail: r.justification.slice(0, 140), center: [...new Set(r.items.map((i) => cn.get(i.costCenterId)))].join(', ') || null, amountCents: r.items.reduce((t, i) => t + i.afterCents - i.beforeCents, 0), since: iso(r.createdAt), by: rn.get(r.requestedBy) ?? null, link: `/orcamento?t=revisoes&y=${r.year}` });
  }
  if (director(auth)) {
    const adj = await db.select().from(s.budgetAdjustments).where(and(eq(s.budgetAdjustments.tenantId, auth.tenantId), inArray(s.budgetAdjustments.costCenterId, ids), eq(s.budgetAdjustments.status, 'pendente')));
    const mine = adj.filter((a) => a.requestedBy !== auth.userId), an = await names(db, mine.map((a) => a.requestedBy));
    for (const a of mine) out.push({ kind: 'guardiao', id: a.id, title: `Budget Guardião · ${cn.get(a.costCenterId) ?? ''}`, detail: a.justification.slice(0, 140), center: cn.get(a.costCenterId) ?? null, amountCents: Number(a.deltaCents), since: iso(a.createdAt), by: an.get(a.requestedBy!) ?? null, link: a.lineId ? `/orcamento?t=central&lancamento=${a.lineId}` : `/orcamento?t=centro&cc=${a.costCenterId}&y=${a.year}&q=${a.quarter}` });
    const [c] = (await db.execute<{ month: string; submitted_by: string | null; submitted_at: string | null }>(sql`select month, submitted_by, submitted_at from budget_closings where tenant_id = ${auth.tenantId} and status = 'aguardando_validacao' and (submitted_by is null or submitted_by <> ${auth.userId}) order by month limit 1`)).rows;
    if (c) out.push({ kind: 'fechamento', id: c.month, title: `Fechamento de ${c.month.split('-').reverse().join('/')}`, detail: 'Aguardando a validação da Diretoria', center: null, amountCents: null, since: iso(c.submitted_at), by: (await names(db, [c.submitted_by])).get(c.submitted_by!) ?? null, link: `/orcamento?t=fechamento&y=${c.month.slice(0, 4)}` });
  }
  // compras: o que falta e cabe ao papel desta pessoa (Financeiro confere; Diretoria assina)
  const buys = await db.select().from(s.purchaseRequests).where(and(eq(s.purchaseRequests.tenantId, auth.tenantId), inArray(s.purchaseRequests.costCenterId, ids), inArray(s.purchaseRequests.status, ['solicitado', 'em_cotacao'])));
  const pn = await names(db, buys.map((p) => p.requestedBy));
  for (const p of buys) {
    if (p.requestedBy === auth.userId) continue;
    const pend = purchasePending({ kind: p.kind as PurchaseKind, financeCheck: p.financeCheck, legalReview: p.legalReview, directorSigned: p.directorSigned || !!p.directorRelease, quotes: p.quotes.length });
    const mineNow = pend.filter((x) => (/Financeiro/.test(x) && isFinance(auth)) || (/Diretoria/.test(x) && director(auth)));
    if (mineNow.length) out.push({ kind: 'compra', id: p.id, title: `Compra · ${p.title}`, detail: `Falta: ${mineNow.join('; ')}`, center: cn.get(p.costCenterId) ?? null, amountCents: p.estimatedCents ? Number(p.estimatedCents) : null, since: iso(p.createdAt), by: pn.get(p.requestedBy!) ?? null, link: `/orcamento/compras?abrir=${p.id}` });
  }
  // documentos enviados que esta pessoa pode validar (quem lançou ou enviou não valida)
  if (isFinance(auth) || decidesStages(auth).length) {
    const docs = (await db.execute<{ id: string; entity_id: string; name: string; created_by: string | null; uploaded: string | null; at: string; description: string; cents: string; cc: string }>(sql`
      select d.id, d.entity_id, d.name, e.created_by, d.created_by uploaded, d.created_at at, e.description, e.amount_cents cents, e.cost_center_id cc from budget_documents d join budget_expenses e on e.id = d.entity_id
      where d.tenant_id = ${auth.tenantId} and d.entity = 'gasto' and d.status = 'enviada' and d.deleted_at is null and e.status = 'valido' and e.cost_center_id in ${sql`(${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`} order by d.created_at limit 200`)).rows;
    const ok = docs.filter((d) => mayValidate(auth, { uploadedBy: d.uploaded, createdBy: d.created_by })), dn = await names(db, ok.map((d) => d.uploaded));
    for (const d of ok) out.push({ kind: 'documento', id: d.id, title: `Documento · ${d.description}`, detail: d.name, center: cn.get(d.cc) ?? null, amountCents: Number(d.cents), since: iso(d.at), by: dn.get(d.uploaded!) ?? null, link: `/orcamento?t=evidencias&y=${String(d.at).slice(0, 4)}` });
  }
  return out.sort((a, b) => (a.since ?? '').localeCompare(b.since ?? ''));
}

export type Alert = { key: string; level: 'critico' | 'atencao'; title: string; detail: string; link: string; count?: number };
/** Guardião preventivo: o que tende a virar problema no trimestre, antes de virar. */
export async function alertsOf(db: DbOrTx, auth: AuthContext, centers: Center[], year: number, quarter: number): Promise<Alert[]> {
  const ids = centers.map((c) => c.id), out: Alert[] = [];
  if (!ids.length) return out;
  const today = todayIn(auth.timezone), { rows, months } = await quarterNumbers(db, auth.tenantId, year, quarter, ids);
  const start = new Date(`${months[0]}-01T00:00:00Z`).getTime(), end = new Date(`${quarter === 4 ? year + 1 : year}-${String(quarter === 4 ? 1 : quarter * 3 + 1).padStart(2, '0')}-01T00:00:00Z`).getTime();
  const elapsed = Math.min(1, Math.max(0, (new Date(`${today}T12:00:00Z`).getTime() - start) / (end - start)));
  for (const c of centers) {
    const r = rows.filter((x) => x.cc === c.id), limit = r.reduce((t, x) => t + x.approved + x.adjusted, 0), used = r.reduce((t, x) => t + x.realized, 0), held = r.reduce((t, x) => t + x.committed, 0);
    if (!limit && !used) continue;
    const link = `/orcamento?t=centro&cc=${c.id}&y=${year}&q=${quarter}`;
    if (used + held > limit) out.push({ key: `estouro-${c.id}`, level: 'critico', title: `${c.name}: acima do aprovado`, detail: `Realizado e comprometido somam ${((used + held) / Math.max(1, limit) * 100).toFixed(0)}% do aprovado no trimestre.`, link });
    else if (elapsed >= 0.15 && elapsed < 1 && used / elapsed > limit * 1.05) out.push({ key: `ritmo-${c.id}`, level: 'atencao', title: `${c.name}: ritmo de gasto acima do aprovado`, detail: `No ritmo atual, o trimestre fecha em ${(used / elapsed / Math.max(1, limit) * 100).toFixed(0)}% do aprovado (${(elapsed * 100).toFixed(0)}% do trimestre passou).`, link });
  }
  const inList = sql`(${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`, from = `${months[0]}-01`;
  const [m] = (await db.execute<{ n: number; cents: string }>(sql`select count(*)::int n, coalesce(sum(amount_cents), 0) cents from budget_expenses where tenant_id = ${auth.tenantId} and status = 'valido' and line_id is null and purchase_id is null and cost_center_id in ${inList} and occurred_on >= ${from} and to_char(occurred_on, 'YYYY-MM') <= ${months[2]}`)).rows;
  if (m && m.n) out.push({ key: 'nao-planejado', level: 'atencao', title: 'Gastos fora do planejamento', detail: `${m.n} despesa(s) avulsa(s) no trimestre, sem item planejado nem compra.`, link: `/orcamento?t=consumos&y=${year}&q=${quarter}`, count: m.n });
  const [d] = (await db.execute<{ n: number }>(sql`select count(*)::int n from budget_expenses e where e.tenant_id = ${auth.tenantId} and e.status = 'valido' and e.cost_center_id in ${inList} and e.occurred_on < (${today}::date - 15) and ${stateSql('gasto', sql`e.id`)} in ('pendente', 'recusada')`)).rows;
  if (d && d.n) out.push({ key: 'sem-documento', level: 'atencao', title: 'Despesas sem documento há mais de 15 dias', detail: `${d.n} despesa(s) sem nota aceita.`, link: `/orcamento?t=evidencias&y=${year}`, count: d.n });
  const [r] = (await db.execute<{ n: number }>(sql`select count(*)::int n from budget_reservations r where r.tenant_id = ${auth.tenantId} and r.status = 'ativa' and r.cost_center_id in ${inList} and r.created_at < now() - interval '30 days' and not exists (select 1 from budget_expenses e where e.purchase_id = r.purchase_id and e.status = 'valido' and e.created_at > now() - interval '30 days')`)).rows;
  if (r && r.n) out.push({ key: 'reserva-parada', level: 'atencao', title: 'Reservas paradas há mais de 30 dias', detail: `${r.n} compra(s) com saldo reservado e sem despesa recente. Encerre o que não vai ser recebido.`, link: '/orcamento/compras', count: r.n });
  // contratos e licenças: renovação em até 30 dias; recorrente sem nada planejado no próximo trimestre
  const [ren] = (await db.execute<{ n: number }>(sql`select count(*)::int n from resource_contracts where tenant_id = ${auth.tenantId} and status = 'ativo' and cost_center_id in ${inList} and coalesce(renewal_on, end_on) between ${today}::date and (${today}::date + 30)`)).rows;
  if (ren && ren.n) out.push({ key: 'renovacao', level: 'atencao', title: 'Contratos e licenças para decidir a renovação', detail: `${ren.n} vence(m) ou renova(m) em até 30 dias.`, link: '/orcamento/recursos?tipo=contratos', count: ren.n });
  const ny = quarter === 4 ? year + 1 : year, nq = quarter === 4 ? 1 : quarter + 1, next = [1, 2, 3].map((i) => `${ny}-${String((nq - 1) * 3 + i).padStart(2, '0')}`);
  const [rec] = (await db.execute<{ n: number }>(sql`select count(*)::int n from resource_contracts r where r.tenant_id = ${auth.tenantId} and r.status = 'ativo' and r.account_id is not null and r.cost_center_id in ${inList} and r.period in ('mensal', 'trimestral', 'anual')
      and (r.end_on is null or r.end_on >= ${next[0] + '-01'}::date) and not exists (select 1 from budget_lines l where l.cost_center_id = r.cost_center_id and l.account_id = r.account_id and l.deleted_at is null and l.month in (${sql.join(next.map((m) => sql`${m}`), sql`, `)}))`)).rows;
  if (rec && rec.n) out.push({ key: 'sem-plano', level: 'atencao', title: `Contratos recorrentes sem planejamento no ${nq}º trimestre de ${ny}`, detail: `${rec.n} contrato(s) ou licença(s) ativos sem nenhum item planejado na conta deles. Planeje para não estourar.`, link: `/orcamento?t=ano&y=${ny}`, count: rec.n });
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'critico' ? -1 : 1));
}

export type Indicator = { key: string; label: string; num: number; den: number; goal: 'tudo' | 'zero'; note: string; extra?: { label: string; n: number }[] };
/** Conformidade do ano: numerador e denominador separados; sem operação, sem porcentagem (não vira 100%). */
export async function complianceOf(db: DbOrTx, auth: AuthContext, ids: string[], year: number): Promise<Indicator[]> {
  if (!ids.length) return [];
  const inList = sql`(${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`, y = String(year);
  const [e] = (await db.execute<Record<string, number> & { total: number; ok: number; validada: number; enviada: number; excecao: number; falta: number; origem: number; legado: number; n: number }>(sql`select count(*)::int total,
      count(*) filter (where st = 'validada')::int validada, count(*) filter (where st = 'enviada')::int enviada, count(*) filter (where st = 'excecao')::int excecao, count(*) filter (where st in ('pendente', 'recusada'))::int falta,
      count(*) filter (where line_id is not null or purchase_id is not null)::int origem
    from (select e.line_id, e.purchase_id, ${stateSql('gasto', sql`e.id`)} st from budget_expenses e where e.tenant_id = ${auth.tenantId} and e.status = 'valido' and e.cost_center_id in ${inList} and e.occurred_on >= (${y} || '-01-01')::date and e.occurred_on < ((${y} || '-01-01')::date + interval '1 year')) x`)).rows;
  const [a] = (await db.execute<Record<string, number> & { total: number; ok: number; validada: number; enviada: number; excecao: number; falta: number; origem: number; legado: number; n: number }>(sql`select count(*)::int total, count(*) filter (where decided_by is not null and decided_at is not null)::int ok from budget_lines where tenant_id = ${auth.tenantId} and cost_center_id in ${inList} and deleted_at is null and substr(month, 1, 4) = ${y} and approval_state in ('aprovado', 'aprovado_ressalvas', 'rejeitado')`)).rows;
  const [v] = (await db.execute<Record<string, number> & { total: number; ok: number; validada: number; enviada: number; excecao: number; falta: number; origem: number; legado: number; n: number }>(sql`select count(*)::int total, count(*) filter (where actor_id is not null)::int ok from budget_events where tenant_id = ${auth.tenantId} and (cost_center_id is null or cost_center_id in ${inList}) and to_char(created_at, 'YYYY') = ${y}`)).rows;
  const [p] = (await db.execute<Record<string, number> & { total: number; ok: number; validada: number; enviada: number; excecao: number; falta: number; origem: number; legado: number; n: number }>(sql`select count(*)::int total, count(*) filter (where not exists (select 1 from purchase_checks c where c.purchase_id = p.id))::int legado from purchase_requests p where p.tenant_id = ${auth.tenantId} and p.cost_center_id in ${inList} and to_char(p.created_at, 'YYYY') = ${y} and (p.finance_check or p.legal_review or p.director_signed)`)).rows;
  const [dup] = (await db.execute<Record<string, number> & { total: number; ok: number; validada: number; enviada: number; excecao: number; falta: number; origem: number; legado: number; n: number }>(sql`select count(*)::int n from (select 1 from budget_expenses e where e.tenant_id = ${auth.tenantId} and e.status = 'valido' and e.cost_center_id in ${inList} and e.occurred_on >= (${y} || '-01-01')::date and e.occurred_on < ((${y} || '-01-01')::date + interval '1 year') and e.supplier_id is not null group by e.cost_center_id, e.supplier_id, e.amount_cents, to_char(e.occurred_on, 'YYYY-MM') having count(*) > 1) g`)).rows;
  return [
    { key: 'documentos', label: 'Despesas com documento validado', num: e!.validada, den: e!.total, goal: 'tudo', note: 'Exceção da Diretoria não conta como documento completo.', extra: [{ label: 'Aguardando validação', n: e!.enviada }, { label: 'Exceção autorizada', n: e!.excecao }, { label: 'Sem documento ou recusado', n: e!.falta }] },
    { key: 'origem', label: 'Despesas ligadas a item planejado ou compra', num: e!.origem, den: e!.total, goal: 'tudo', note: 'Avulsa é permitida, mas é gasto fora do planejamento.' },
    { key: 'aprovacoes', label: 'Decisões com responsável e data', num: a!.ok, den: a!.total, goal: 'tudo', note: 'Decisões antigas sem responsável ficam como pendência histórica: não se inventa autor.' },
    { key: 'auditoria', label: 'Eventos do orçamento com autor', num: v!.ok, den: v!.total, goal: 'tudo', note: 'Eventos do sistema (rotinas) aparecem sem pessoa.' },
    { key: 'conferencias', label: 'Compras conferidas com registro de quem conferiu', num: p!.total - p!.legado, den: p!.total, goal: 'tudo', note: 'Conferências marcadas antes da fase 2 não têm autor registrado.' },
    { key: 'duplicidades', label: 'Possíveis despesas em dobro para conferir', num: dup!.n, den: 0, goal: 'zero', note: 'Mesmo centro, fornecedor, valor e mês. Nota repetida já é barrada na entrada.' },
  ];
}

/** O que falta em cada indicador (até 200 registros). */
export async function missingOf(db: DbOrTx, auth: AuthContext, ids: string[], year: number, key: string) {
  if (!ids.length) return [];
  const inList = sql`(${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`, y = String(year);
  const q = {
    documentos: sql`select e.id, e.description as title, e.occurred_on::text as day, e.amount_cents as cents, c.name as center, ${stateSql('gasto', sql`e.id`)} state from budget_expenses e join cost_centers c on c.id = e.cost_center_id where e.tenant_id = ${auth.tenantId} and e.status = 'valido' and e.cost_center_id in ${inList} and e.occurred_on >= (${y} || '-01-01')::date and e.occurred_on < ((${y} || '-01-01')::date + interval '1 year') and ${stateSql('gasto', sql`e.id`)} <> 'validada' order by e.occurred_on`,
    origem: sql`select e.id, e.description as title, e.occurred_on::text as day, e.amount_cents as cents, c.name as center, 'avulsa' as state from budget_expenses e join cost_centers c on c.id = e.cost_center_id where e.tenant_id = ${auth.tenantId} and e.status = 'valido' and e.cost_center_id in ${inList} and e.occurred_on >= (${y} || '-01-01')::date and e.occurred_on < ((${y} || '-01-01')::date + interval '1 year') and e.line_id is null and e.purchase_id is null order by e.occurred_on`,
    aprovacoes: sql`select l.id, coalesce(l.code || ' · ', '') || l.what title, l.month as day, l.amount_cents as cents, c.name as center, l.approval_state as state from budget_lines l join cost_centers c on c.id = l.cost_center_id where l.tenant_id = ${auth.tenantId} and l.cost_center_id in ${inList} and l.deleted_at is null and substr(l.month, 1, 4) = ${y} and l.approval_state in ('aprovado', 'aprovado_ressalvas', 'rejeitado') and (l.decided_by is null or l.decided_at is null) order by l.month`,
    auditoria: sql`select v.id, v.summary as title, v.created_at::date::text as day, null::bigint as cents, c.name as center, v.action as state from budget_events v left join cost_centers c on c.id = v.cost_center_id where v.tenant_id = ${auth.tenantId} and (v.cost_center_id is null or v.cost_center_id in ${inList}) and to_char(v.created_at, 'YYYY') = ${y} and v.actor_id is null order by v.created_at desc`,
    conferencias: sql`select p.id, p.title, p.created_at::date::text as day, p.estimated_cents as cents, c.name as center, p.status as state from purchase_requests p join cost_centers c on c.id = p.cost_center_id where p.tenant_id = ${auth.tenantId} and p.cost_center_id in ${inList} and to_char(p.created_at, 'YYYY') = ${y} and (p.finance_check or p.legal_review or p.director_signed) and not exists (select 1 from purchase_checks k where k.purchase_id = p.id) order by p.created_at`,
    duplicidades: sql`select e.id, e.description as title, e.occurred_on::text as day, e.amount_cents as cents, c.name as center, coalesce(e.invoice_number, 'sem nota') as state from budget_expenses e join cost_centers c on c.id = e.cost_center_id where e.tenant_id = ${auth.tenantId} and e.status = 'valido' and e.cost_center_id in ${inList} and e.occurred_on >= (${y} || '-01-01')::date and e.occurred_on < ((${y} || '-01-01')::date + interval '1 year') and e.supplier_id is not null and exists (select 1 from budget_expenses o where o.id <> e.id and o.status = 'valido' and o.cost_center_id = e.cost_center_id and o.supplier_id = e.supplier_id and o.amount_cents = e.amount_cents and to_char(o.occurred_on, 'YYYY-MM') = to_char(e.occurred_on, 'YYYY-MM')) order by e.supplier_id, e.amount_cents, e.occurred_on`,
  }[key];
  if (!q) return [];
  return (await db.execute<{ id: string; title: string; day: string; cents: string | null; center: string | null; state: string }>(sql`${q} limit 200`)).rows.map((r) => ({ ...r, cents: r.cents === null ? null : Number(r.cents) }));
}
