/** Tipos e formatação do Controle de Empenhos (a resposta de GET /contracts/:id/commitment-control). */
import { MASK, moneyHidden } from '../../lib/privacy';
import { useQueryClient } from '@tanstack/react-query';
import { priceAt, toCommitForYear, type CommitmentProjection, type LineClass, type MeasurementKind } from '@isp/domain';
import { api } from '../../lib/api';

export type Bal = { contracted4: number; committed4: number; executed4: number; pending4: number; reserved4: number; invoiced4: number; available4: number; toCommit4: number; commitmentBalance4: number; uncovered4: number };
export type LineMove = { id: string; kind: 'acrescimo' | 'supressao'; qty4: number; effectiveOn: string; reason: string; reference: string | null };
export type PriceRow = { id: string; adjustmentId: string; lineId: string; fromCompetence: string; previousPrice4: number; price4: number };
export type Line = { id: string; itemNumber: string; arpItemNumber: string | null; description: string; unit: string; classification: LineClass; qty4: number; originalQty4: number; price4: number; originalPrice4: number; monthlyQty4: number | null; valueV4: number; balance: Bal; moves: LineMove[]; priceHistory: PriceRow[]; reservations: { opportunityId: string; code: number; title: string; stage: string; qty4: number }[]; measured: { measurementId: string; qty4: number }[] };
export type CMove = { id: string; kind: 'reforco' | 'anulacao' | 'supressao' | 'reforco_valor'; kindLabel: string; qty4: number; value4: number | null; occurredOn: string; reason: string; linkedCommitmentId: string | null };
/** dois controles: quantidade (balance4) e valor em R$ (valueV4 empenhado no preço da emissão, usedV4 consumido no preço da medição) */
export type CItem = { id: string; lineId: string; code: string | null; itemNumber: string | null; qty4: number; adjust4: number; price4: number; balance4: number; valueV4: number; usedV4: number; balanceV4: number; valueAdjust4: number; moves: CMove[] };
export type Commitment = { id: string; number: string; fiscalYear: number; issuedOn: string; source: string | null; sourceId: string | null; sourceName: string | null; budgetLine?: string | null; notes?: string | null; cancelledAt: string | null; cancelReason: string | null; /** virada "seguir": o saldo vale até este ano */ carriedToYear?: number | null; /** nota de empenho original (documento do contrato) */ documentId?: string | null; valueV4: number; balanceV4: number; suppressedV4: number; valueDeficitV4: number; reempenhadaEm: { id: string; number: string }[]; substitui: { id: string; number: string }[]; items: CItem[] };
export type MItem = { lineId: string; qty4: number; price4: number; valueV4: number; allocations: { commitmentItemId: string; qty4: number }[]; uncovered4: number };
export type Measurement = { id: string; groupId: string; version: number; superseded: boolean; competence: string; kind: MeasurementKind; title: string; status: string; statusLabel: string; opportunityId: string | null; revisionReasonLabel: string | null; revisionNote: string | null; invoiceNumber: string | null; invoiceDate: string | null; invoiceCents: number | null; attestedAt: string | null; createdAt: string; valueV4: number; uncoveredV4: number; items: MItem[] };
export type Retro = { id: string; measurementId: string; items: { lineId: string; qty4: number; oldPrice4: number; newPrice4: number; diffV4: number }[]; diffV4: number; status: 'pendente' | 'faturado'; invoiceNumber: string | null; invoiceDate: string | null };
export type Adjustment = { id: string; indexName: string; mode: 'fator' | 'percentual'; inputText: string; factor8: number; pct: number; baseDate: string; startCompetence: string; note: string | null; repriceOpen: boolean; createdAt: string; repriced: { measurementId: string; lineId: string; oldPrice4: number; newPrice4: number }[]; prices: PriceRow[]; retros: Retro[] };
export type Settings = { allocation: 'fifo' | 'rateio'; agingDays: number; toCommitPct: number | null; windowMonths: number; commitmentBlock: boolean; allocationConfirmedAt: string | null; allocationConfirmedBy: string | null };
export type ShareVersion = { id: string; version: number; validFrom: string; definedBy: 'cliente' | 'bk'; shares: { sourceId: string; ppm: number }[]; note: string | null; createdAt: string };
export type CurvePoint = { competence: string; contractedV4: number; committedV4: number; executedV4: number; invoicedV4: number };
export type Pendencia = { kind: string; label: string; measurementId: string; title: string; competence: string; valueV4: number; since: string; retroId?: string };
export type Data = {
  contract: { id: string; code: number; kind: string; number: string | null; object: string | null; startAt: string | null; endAt: string | null; totalCents: number | null; termMonths?: number | null; validated?: boolean; commitmentBlock: boolean };
  settings: Settings;
  lines: Line[]; commitments: Commitment[]; measurements: Measurement[];
  pendencias: Pendencia[];
  totals: { contracted: number; committed: number; executed: number; pending: number; reserved: number; invoiced: number; available: number; toCommit: number; commitmentBalance: number; uncovered: number; executionPct: number | null; committedPct: number | null };
  alerts: { level: 'alto' | 'medio' | 'info'; key: string; text: string }[];
  projection: CommitmentProjection; curve: CurvePoint[];
  sources: { id: string; name: string }[]; shareVersions: ShareVersion[]; adjustments: Adjustment[];
  /** produtos do contrato que ainda não viraram item do controle */ unsyncedProducts?: number;
  canManage: boolean; today: string; globalCheck: { itemsCents: number; globalCents: number; diffCents: number } | null;
};

export const commitmentControlQuery = (contractId: string) => ({
  queryKey: ['commitment-control', contractId] as const,
  queryFn: () => api<Data>(`/contracts/${contractId}/commitment-control`),
  staleTime: 30_000,
});

export const executedCommitmentValue = (totals: Pick<Data['totals'], 'executed' | 'pending'>) => totals.executed + totals.pending;

export const qty = (q4: number) => (q4 / 10_000).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
export const money = (v4: number) => moneyHidden() ? MASK : (v4 / 10_000).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** preço com as 4 casas internas (RN07) */
export const price = (p4: number) => moneyHidden() ? MASK : `R$ ${(p4 / 10_000).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
/** Na edição, o chamador preserva o preço já gravado nos itens existentes da NE. */
export function commitmentIssuePrice4(line: Line, issuedOn: string) {
  return priceAt({ id: line.id, price4: line.originalPrice4 },
    line.priceHistory.map((p) => ({ lineId: line.id, price4: p.price4, from: p.fromCompetence, adjustmentId: p.adjustmentId })),
    issuedOn.slice(0, 7));
}

export const pctOf = (a: number, b: number) => (b ? Math.max(0, Math.min(100, (a / b) * 100)) : 0);
export const parseNum = (t: string) => { const s = t.trim(); if (!s) return null; const n = Number(/,/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s); return Number.isFinite(n) ? n : null; };
/** Só sugere quando a divisão cabe nas quatro casas usadas pelas quantidades do controle. */
export function suggestMonthlyQty(total4: number | null | undefined, months: number | null | undefined) {
  if (!total4 || !months || total4 % months !== 0) return null;
  return total4 / months / 10_000;
}

export const monthLabel = (c: string) => new Date(`${c}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
export const monthShort = (c: string) => `${c.slice(5)}/${c.slice(2, 4)}`;

export function useRefresh(contractId: string) {
  const qc = useQueryClient();
  return () => { qc.invalidateQueries({ queryKey: ['commitment-control', contractId] }); qc.invalidateQueries({ queryKey: ['contract', contractId] }); };
}

/** CSV para abrir no Excel em português (ponto e vírgula, BOM). */
export function downloadCsv(filename: string, rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => { const t = v == null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : v; return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const blob = new Blob(['﻿' + rows.map((r) => r.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Último exercício em que a NE vale (o seu, ou o ano até onde o saldo seguiu na virada). */
export const validUntil = (c: Pick<Commitment, 'fiscalYear' | 'carriedToYear'>) => Math.max(c.fiscalYear, c.carriedToYear ?? c.fiscalYear);

/**
 * Quanto ainda dá para empenhar de um item num exercício, respeitando o saldo total do contrato (mesma regra da API):
 * NE que vale no ano prende tudo o que empenhou; NE de ano anterior que não seguiu prende só o consumido.
 */
export function leftToCommit(d: Data, lineId: string, year: number, exceptNe?: string) {
  const l = d.lines.find((x) => x.id === lineId);
  if (!l) return 0;
  const nes = d.commitments.filter((c) => c.id !== exceptNe).flatMap((c) => c.items.filter((i) => i.lineId === lineId).map((i) => ({ fiscalYear: c.fiscalYear, carriedToYear: c.carriedToYear ?? null, cancelled: !!c.cancelledAt, committed4: i.qty4 + i.adjust4, balance4: i.balance4 })));
  return toCommitForYear(l.balance.contracted4, nes, year);
}

/** Especificação normalizada (mesma regra da API) para casar produto do contrato com item do controle. */
export const normDesc = (t: string) => t.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
