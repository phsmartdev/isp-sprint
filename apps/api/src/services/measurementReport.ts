/**
 * Relatório mensal de medição por empenho (ADR-092): planilha no formato enviado ao Financeiro e o mesmo quadro no corpo
 * do e-mail, com as notas de empenho originais anexadas.
 */
import { monthlyCommitmentReport, type MonthlyReport } from '@isp/domain';
import { writeXlsx, type XCell } from './xlsxWrite';

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const monthName = (competence: string) => MONTHS[Number(competence.slice(5, 7)) - 1] ?? competence;
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
export const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const qtyText = (q4: number) => (q4 / 10_000).toLocaleString('pt-BR', { maximumFractionDigits: 4 });

/** "SEED - SECRETARIA DE ESTADO…" → "SEED"; nome longo sem sigla → "ÓRGÃO". */
export function agencyShort(name: string) {
  const head = name.split(/\s+[-–—]\s+/)[0]!.trim();
  return head && head.length <= 12 ? head.toUpperCase() : 'ÓRGÃO';
}

export { monthlyCommitmentReport, type MonthlyReport };

export function reportXlsx(r: MonthlyReport, agency: string) {
  const title = `Medição Mensal ${cap(monthName(r.competence))}`;
  const rows: XCell[][] = [];
  const merges: string[] = ['A1:F1', 'G1:I1'];
  const heights: Record<number, number> = { 1: 30 };
  rows.push([{ v: 'RELAÇÃO DE ITENS', s: 'title' }, { v: null, s: 'title' }, { v: null, s: 'title' }, { v: null, s: 'title' }, { v: null, s: 'title' }, { v: null, s: 'title' }, { v: title, s: 'header' }, { v: null, s: 'header' }, { v: null, s: 'header' }]);
  rows.push(['Nº DO EMPENHO', 'CÓDIGO DO ITEM DO EMPENHO', `ITEM da ${agency}`, 'ESPECIFICAÇÃO', 'UND', 'VALOR UNITÁRIO', 'QTD', 'VALOR TOTAL', 'SALDO'].map((v) => ({ v, s: 'header' as const })));
  for (const g of r.groups) {
    const start = rows.length + 1;
    g.rows.forEach((x, i) => {
      rows.push([
        { v: i === 0 ? g.number : null, s: 'ne' }, { v: x.code ?? '', s: 'center' }, { v: Number(x.itemNumber) || x.itemNumber, s: 'center' }, { v: x.description, s: 'text' }, { v: x.unit.toUpperCase(), s: 'center' },
        { v: x.price4 / 10_000, s: 'money' }, { v: x.qty4 / 10_000, s: 'qty' }, { v: x.valueCents / 100, s: 'money' },
        x.saldo4 == null ? { v: '—', s: 'center' } : { v: x.saldo4 / 10_000, s: x.saldo4 < 0 ? 'qtyNeg' : 'qty' },
      ]);
    });
    if (g.rows.length > 1) merges.push(`A${start}:A${rows.length}`);
  }
  const foot = (label: string, totalLabel: string, a: { monthCents: number; saldoCents: number }) => {
    rows.push([{ v: label, s: 'totalLabel' }, { v: null, s: 'totalLabel' }, { v: null, s: 'totalLabel' }, { v: null, s: 'totalLabel' }, { v: null, s: 'totalLabel' }, { v: null, s: 'totalLabel' }, { v: totalLabel, s: 'totalLabel' }, { v: a.monthCents / 100, s: 'totalMoney' }, { v: a.saldoCents / 100, s: 'totalMoney' }]);
    merges.push(`A${rows.length}:F${rows.length}`);
  };
  foot('VALOR TOTAL', 'TOTAL', r.totals);
  foot('VALOR CAPEX', 'TOTAL CAPEX', r.totals.capex);
  foot('VALOR OPEX', 'TOTAL OPEX', r.totals.opex);
  rows.push([]);
  rows.push([{ v: 'Saldo: quantidade que resta em cada item da nota de empenho ao fim do mês; nos totais, em R$. CAPEX = fornecimento; OPEX = serviços sob demanda e recorrentes.', s: 'note' }]);
  return writeXlsx({ name: title, cols: [17, 14, 9, 62, 11, 15, 11, 16, 13], rows, merges, heights });
}

const td = 'border:1px solid #000;padding:4px 6px;font:12px Arial,sans-serif;vertical-align:middle';
const th = `${td};background:#d9d9d9;font-weight:bold;text-align:center`;
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** O mesmo quadro em HTML (corpo do e-mail), com células mescladas por NE. */
export function reportHtml(r: MonthlyReport, agency: string) {
  const title = `Medição Mensal ${cap(monthName(r.competence))}`;
  const body = r.groups.map((g) => g.rows.map((x, i) => `<tr>${i === 0 ? `<td rowspan="${g.rows.length}" style="${td};font-weight:bold;text-align:center">${esc(g.number)}</td>` : ''}<td style="${td};text-align:center">${esc(x.code ?? '')}</td><td style="${td};text-align:center">${esc(x.itemNumber)}</td><td style="${td}">${esc(x.description)}</td><td style="${td};text-align:center">${esc(x.unit.toUpperCase())}</td><td style="${td};text-align:right;white-space:nowrap">${brl(Math.round(x.price4 / 100))}</td><td style="${td};text-align:center">${qtyText(x.qty4)}</td><td style="${td};text-align:right;white-space:nowrap">${brl(x.valueCents)}</td><td style="${td};text-align:center${x.saldo4 != null && x.saldo4 < 0 ? ';background:#f4cccc' : ''}">${x.saldo4 == null ? '—' : qtyText(x.saldo4)}</td></tr>`).join('')).join('');
  const foot = (label: string, tl: string, a: { monthCents: number; saldoCents: number }) => `<tr><td colspan="6" style="${th}">${label}</td><td style="${th}">${tl}</td><td style="${th};text-align:right;white-space:nowrap">${brl(a.monthCents)}</td><td style="${th};text-align:right;white-space:nowrap">${brl(a.saldoCents)}</td></tr>`;
  return `<table style="border-collapse:collapse;margin-top:8px"><thead><tr><th colspan="6" style="${td};text-align:center;color:#1f4e9a;text-decoration:underline;font-weight:bold">RELAÇÃO DE ITENS</th><th colspan="3" style="${th}">${title}</th></tr><tr>${['Nº DO EMPENHO', 'CÓDIGO DO ITEM DO EMPENHO', `ITEM da ${esc(agency)}`, 'ESPECIFICAÇÃO', 'UND', 'VALOR UNITÁRIO', 'QTD', 'VALOR TOTAL', 'SALDO'].map((h) => `<th style="${th}">${h}</th>`).join('')}</tr></thead><tbody>${body}${foot('VALOR TOTAL', 'TOTAL', r.totals)}${foot('VALOR CAPEX', 'TOTAL CAPEX', r.totals.capex)}${foot('VALOR OPEX', 'TOTAL OPEX', r.totals.opex)}</tbody></table>`;
}
