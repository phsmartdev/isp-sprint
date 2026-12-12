/**
 * Relatório mensal de medição por empenho (ADR-092), no formato que vai ao Financeiro:
 * Nº do empenho · Código do item do empenho · Item (órgão) · Especificação · Und · Valor unitário ·
 * Medição do mês (Qtd · Valor total) · Saldo da NE depois do mês — com Valor total, CAPEX e OPEX.
 * CAPEX = itens de fornecimento (venda); OPEX = sob demanda e recorrentes (serviços).
 */
import { commitmentItemBalances, counts, value4, type CCommitment, type CCommitmentItem, type CLine, type CMeasurement, type CMeasurementItem } from './commitments';

export type ReportRow = {
  commitmentItemId: string | null; code: string | null; itemNumber: string; description: string; unit: string;
  price4: number; qty4: number; valueCents: number; saldo4: number | null; saldoCents: number | null; capex: boolean;
};
export type ReportGroup = { commitmentId: string | null; number: string; fiscalYear: number | null; rows: ReportRow[]; monthCents: number; saldoCents: number };
export type MonthlyReport = {
  competence: string;
  groups: ReportGroup[];
  totals: { monthCents: number; saldoCents: number; capex: { monthCents: number; saldoCents: number }; opex: { monthCents: number; saldoCents: number } };
  /** medições do mês ainda não atestadas pelo órgão (o relatório sai, mas avisa) */
  open: { id: string; title: string; status: string }[];
  measurements: number;
};

const cents = (v4: number) => Math.round(v4 / 100);

export function monthlyCommitmentReport(d: { lines: CLine[]; commitments: CCommitment[]; items: CCommitmentItem[]; measurements: CMeasurement[]; mItems: CMeasurementItem[] }, competence: string, opts: { allItems?: boolean; recurring?: { lineId: string; qty4: number; price4: number }[]; unmeasured?: { lineId: string; qty4: number; price4: number; label: string }[] } = {}): MonthlyReport {
  const year = Number(competence.slice(0, 4));
  const month = d.measurements.filter((m) => counts(m) && m.competence === competence);
  const monthIds = new Set(month.map((m) => m.id));
  // saldo de cada item de NE ao fim do mês (medições até a competência)
  const until = d.measurements.filter((m) => m.competence <= competence);
  const bal = commitmentItemBalances(d.items, until, d.mItems);
  const lineOf = new Map(d.lines.map((l) => [l.id, l]));
  // consumo do mês por item de NE (quantidade e valor pelo preço da medição)
  const used = new Map<string, { qty4: number; v4: number; price4: number }>();
  const uncovered = new Map<string, { qty4: number; v4: number; price4: number }>();
  for (const x of d.mItems) {
    if (!monthIds.has(x.measurementId)) continue;
    for (const a of x.allocations) { const u = used.get(a.commitmentItemId) ?? { qty4: 0, v4: 0, price4: x.price4 }; u.qty4 += a.qty4; u.v4 += value4(a.qty4, x.price4); used.set(a.commitmentItemId, u); }
    if (x.uncovered4 > 0) { const u = uncovered.get(x.lineId) ?? { qty4: 0, v4: 0, price4: x.price4 }; u.qty4 += x.uncovered4; u.v4 += value4(x.uncovered4, x.price4); uncovered.set(x.lineId, u); }
  }
  const live = (c: CCommitment) => !c.cancelled && (c.fiscalYear === year || (c.fiscalYear < year && (c.carriedToYear ?? 0) >= year));
  const groups: ReportGroup[] = [];
  for (const c of [...d.commitments].sort((a, b) => a.issuedOn.localeCompare(b.issuedOn) || a.number.localeCompare(b.number))) {
    const its = d.items.filter((i) => i.commitmentId === c.id && (used.has(i.id) || (opts.allItems && live(c))));
    if (!its.length) continue;
    const rows = its.map((i): ReportRow => {
      const l = lineOf.get(i.lineId)!;
      const u = used.get(i.id);
      const price4 = u?.price4 ?? i.price4 ?? l.price4;
      const saldo4 = bal.get(i.id) ?? 0;
      return { commitmentItemId: i.id, code: i.code, itemNumber: i.itemNumber || l.itemNumber, description: l.description, unit: l.unit, price4, qty4: u?.qty4 ?? 0, valueCents: cents(u?.v4 ?? 0), saldo4, saldoCents: cents(value4(saldo4, i.price4 ?? l.price4)), capex: l.classification === 'fornecimento' };
    }).sort((a, b) => (Number(a.itemNumber) || 0) - (Number(b.itemNumber) || 0) || a.itemNumber.localeCompare(b.itemNumber));
    groups.push({ commitmentId: c.id, number: c.number, fiscalYear: c.fiscalYear, rows, monthCents: rows.reduce((a, r) => a + r.valueCents, 0), saldoCents: rows.reduce((a, r) => a + (r.saldoCents ?? 0), 0) });
  }
  if (uncovered.size) {
    const rows = [...uncovered].map(([lineId, u]): ReportRow => { const l = lineOf.get(lineId)!; return { commitmentItemId: null, code: null, itemNumber: l.itemNumber, description: l.description, unit: l.unit, price4: u.price4, qty4: u.qty4, valueCents: cents(u.v4), saldo4: null, saldoCents: null, capex: l.classification === 'fornecimento' }; });
    groups.push({ commitmentId: null, number: 'SEM EMPENHO', fiscalYear: null, rows, monthCents: rows.reduce((a, r) => a + r.valueCents, 0), saldoCents: 0 });
  }
  // vendas ganhas no mês cujos itens ainda não viraram medição (consumo do mês do mesmo jeito)
  const um = (opts.unmeasured ?? []).filter((r) => r.qty4 > 0 && lineOf.has(r.lineId));
  if (um.length) {
    const rows = um.map((r): ReportRow => {
      const l = lineOf.get(r.lineId)!;
      return { commitmentItemId: null, code: r.label, itemNumber: l.itemNumber, description: l.description, unit: l.unit, price4: r.price4, qty4: r.qty4, valueCents: cents(value4(r.qty4, r.price4)), saldo4: null, saldoCents: null, capex: l.classification === 'fornecimento' };
    }).sort((a, b) => (Number(a.itemNumber) || 0) - (Number(b.itemNumber) || 0) || a.itemNumber.localeCompare(b.itemNumber));
    groups.push({ commitmentId: null, number: 'VENDAS GANHAS SEM MEDIÇÃO', fiscalYear: null, rows, monthCents: rows.reduce((a, r) => a + r.valueCents, 0), saldoCents: 0 });
  }
  // mensalidades (itens recorrentes), quando pedidas: franquia do mês pelo preço vigente; o que já foi medido do item
  // no mês sai da franquia (não cobra duas vezes), o resto entra
  const measuredQty = new Map<string, number>();
  for (const x of d.mItems) if (monthIds.has(x.measurementId)) measuredQty.set(x.lineId, (measuredQty.get(x.lineId) ?? 0) + x.qty4);
  const rec = (opts.recurring ?? []).map((r) => ({ ...r, qty4: r.qty4 - (measuredQty.get(r.lineId) ?? 0) })).filter((r) => r.qty4 > 0 && lineOf.has(r.lineId));
  // cada mensalidade sai na NE que cobre o item no exercício (nº do empenho e código do item da NE), baixando do saldo
  // dela; a mais antiga com saldo, senão a do exercício. Sem NE: "SERVIÇOS RECORRENTES (SEM EMPENHO)"
  const neOf = new Map(d.commitments.map((c) => [c.id, c]));
  const sinEmpenho: ReportRow[] = [];
  const order = (a: ReportRow, b: ReportRow) => (Number(a.itemNumber) || 0) - (Number(b.itemNumber) || 0) || a.itemNumber.localeCompare(b.itemNumber);
  const left = new Map(bal);
  for (const r of rec) {
    const l = lineOf.get(r.lineId)!;
    const opts2 = d.items.filter((i) => i.lineId === r.lineId && neOf.has(i.commitmentId) && live(neOf.get(i.commitmentId)!))
      .sort((a, b) => neOf.get(a.commitmentId)!.issuedOn.localeCompare(neOf.get(b.commitmentId)!.issuedOn));
    const it = opts2.find((i) => (left.get(i.id) ?? 0) > 0) ?? opts2[0];
    const v = cents(value4(r.qty4, r.price4));
    if (!it) { sinEmpenho.push({ commitmentItemId: null, code: null, itemNumber: l.itemNumber, description: l.description, unit: l.unit, price4: r.price4, qty4: r.qty4, valueCents: v, saldo4: null, saldoCents: null, capex: false }); continue; }
    const c = neOf.get(it.commitmentId)!;
    let g = groups.find((x) => x.commitmentId === c.id);
    if (!g) { g = { commitmentId: c.id, number: c.number, fiscalYear: c.fiscalYear, rows: [], monthCents: 0, saldoCents: 0 }; groups.push(g); }
    const saldo4 = (left.get(it.id) ?? 0) - r.qty4;
    left.set(it.id, saldo4);
    const row = g.rows.find((x) => x.commitmentItemId === it.id);
    if (row) { row.qty4 += r.qty4; row.valueCents += v; row.saldo4 = saldo4; row.saldoCents = cents(value4(saldo4, it.price4 ?? l.price4)); }
    else g.rows.push({ commitmentItemId: it.id, code: it.code, itemNumber: it.itemNumber || l.itemNumber, description: l.description, unit: l.unit, price4: r.price4, qty4: r.qty4, valueCents: v, saldo4, saldoCents: cents(value4(saldo4, it.price4 ?? l.price4)), capex: false });
    g.rows.sort(order);
    g.monthCents = g.rows.reduce((a, x) => a + x.valueCents, 0);
    g.saldoCents = g.rows.reduce((a, x) => a + (x.saldoCents ?? 0), 0);
  }
  // NEs em ordem de emissão; os grupos sem NE no fim
  const issued = (g: ReportGroup) => (g.commitmentId ? neOf.get(g.commitmentId)?.issuedOn ?? '' : '9999');
  groups.sort((a, b) => (a.commitmentId ? 0 : 1) - (b.commitmentId ? 0 : 1) || issued(a).localeCompare(issued(b)) || a.number.localeCompare(b.number));
  if (sinEmpenho.length) {
    sinEmpenho.sort(order);
    groups.push({ commitmentId: null, number: 'SERVIÇOS RECORRENTES (SEM EMPENHO)', fiscalYear: null, rows: sinEmpenho, monthCents: sinEmpenho.reduce((a, r) => a + r.valueCents, 0), saldoCents: 0 });
  }
  const all = groups.flatMap((g) => g.rows);
  const sum = (rs: ReportRow[]) => ({ monthCents: rs.reduce((a, r) => a + r.valueCents, 0), saldoCents: rs.reduce((a, r) => a + (r.saldoCents ?? 0), 0) });
  return {
    competence, groups,
    totals: { ...sum(all), capex: sum(all.filter((r) => r.capex)), opex: sum(all.filter((r) => !r.capex)) },
    open: month.filter((m) => m.status === 'elaboracao' || m.status === 'enviada').map((m) => ({ id: m.id, title: m.title, status: m.status })),
    measurements: month.length,
  };
}
