/**
 * Conversão de itens do contrato (De/Para) e conferência do valor de cada demanda.
 *
 * Regra de negócio (BK, 14/12/2026): quando um item não tem saldo, o cliente alinha converter saldo de outro item.
 * A conversão é pelo MESMO valor em R$: entra no item de destino a quantidade que falta e sai do item de origem
 * exatamente esse valor. O executado de cada demanda tem de bater, centavo a centavo, com o valor da proposta:
 * nunca acima (cobrar mais) nem abaixo (cobrar menos).
 */
import { Q, value4 } from './commitments';

export const CONVERSION_STATUS = ['pendente', 'aplicada', 'recusada', 'cancelada'] as const;
export type ConversionStatus = (typeof CONVERSION_STATUS)[number];
export const CONVERSION_STATUS_LABELS: Record<ConversionStatus, string> = {
  pendente: 'Aguardando a diretoria',
  aplicada: 'Aplicada',
  recusada: 'Recusada',
  cancelada: 'Cancelada',
};

export type ConversionPlan = {
  /** valor que troca de item (R$ ×10.000) */
  value4: number;
  /** quantidade que entra no destino (×10.000) */
  toQty4: number;
  /** quantidade que sai da origem para dar o mesmo valor (×10.000, 4 casas) */
  fromQty4: number;
};

/**
 * Plano da conversão a partir do que falta no destino: valor = qtd destino × preço destino;
 * a origem perde o mesmo valor (qtd = valor ÷ preço origem, com 4 casas). O valor é o que vale: igual dos dois lados.
 */
export function conversionPlan(input: { toQty4: number; toPrice4: number; fromPrice4: number }): ConversionPlan {
  const v = value4(Math.max(0, input.toQty4), Math.max(0, input.toPrice4));
  const fromQty4 = input.fromPrice4 > 0 ? Math.round((v * Q) / input.fromPrice4) : 0;
  return { value4: v, toQty4: Math.max(0, input.toQty4), fromQty4 };
}

export type ConversionCheck =
  | { ok: true }
  | { ok: false; reason: 'mesmo_item' | 'sem_quantidade' | 'sem_preco' | 'sem_saldo_origem' | 'sem_valor_origem'; message: string };

/** Confere se a origem aguenta a conversão (saldo em quantidade e em R$). */
export function checkConversion(p: ConversionPlan, from: { lineId: string; available4: number; balanceV4: number | null; unit: string }, toLineId: string): ConversionCheck {
  if (from.lineId === toLineId) return { ok: false, reason: 'mesmo_item', message: 'Escolha itens diferentes para origem e destino.' };
  if (p.toQty4 <= 0) return { ok: false, reason: 'sem_quantidade', message: 'Informe quanto precisa no item de destino.' };
  if (p.value4 <= 0 || p.fromQty4 <= 0) return { ok: false, reason: 'sem_preco', message: 'Os dois itens precisam ter preço para converter pelo valor.' };
  if (p.fromQty4 > from.available4) return { ok: false, reason: 'sem_saldo_origem', message: `O item de origem não tem saldo suficiente: precisa de ${fmtQ(p.fromQty4)} ${from.unit} e tem ${fmtQ(Math.max(0, from.available4))}.` };
  if (from.balanceV4 != null && p.value4 > from.balanceV4) return { ok: false, reason: 'sem_valor_origem', message: 'A nota de empenho do item de origem não tem saldo em R$ suficiente.' };
  return { ok: true };
}

const fmtQ = (q4: number) => (q4 / Q).toLocaleString('pt-BR', { maximumFractionDigits: 4 });

export type BillingCheck = { state: 'confere' | 'abaixo' | 'acima' | 'sem_itens' | 'sem_proposta'; diffCents: number };

/**
 * Executado (itens do contrato na demanda) × valor da proposta. Tolerância zero: diferença de 1 centavo já aparece.
 * abaixo = o contrato cobraria menos que a proposta; acima = cobraria mais.
 */
export function billingCheck(proposalCents: number | null, contractV4: number | null): BillingCheck {
  if (proposalCents == null || proposalCents <= 0) return { state: 'sem_proposta', diffCents: 0 };
  if (!contractV4) return { state: 'sem_itens', diffCents: -proposalCents };
  const diff = Math.round(contractV4 / 100) - proposalCents;
  return { state: diff === 0 ? 'confere' : diff < 0 ? 'abaixo' : 'acima', diffCents: diff };
}

/** Competência (AAAA-MM) em que a demanda foi entregue: solução no GLPI; sem ela, o fechamento. */
export function deliveredMonth(t: { solvedAt: string | null; closedAt: string | null }, timeZone = 'America/Sao_Paulo') {
  const at = t.solvedAt ?? t.closedAt;
  if (!at) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).format(new Date(at)).slice(0, 7);
}
