/** Evidências do orçamento (fase 2, 23/12/2026): cada despesa e pagamento tem um documento, e enviar é diferente de validar. */
export const EVIDENCE_STATES = ['pendente', 'enviada', 'validada', 'recusada', 'excecao'] as const;
export type EvidenceState = (typeof EVIDENCE_STATES)[number];
export const EVIDENCE_STATE_LABELS: Record<EvidenceState | 'substituida', string> = { pendente: 'Sem documento', enviada: 'Aguardando validação', validada: 'Validada', recusada: 'Recusada', excecao: 'Exceção autorizada', substituida: 'Substituída' };
export const EVIDENCE_KIND_LABELS: Record<string, string> = { anexo: 'Anexo', cotacao: 'Cotação', pedido: 'Pedido ou contrato', nota_fiscal: 'Nota fiscal ou recibo', entrega: 'Comprovação de entrega', comprovante: 'Comprovante de pagamento', outro: 'Outro' };
export const EVIDENCE_ENTITIES = ['item', 'gasto', 'pagamento', 'compra'] as const;
export type EvidenceEntity = (typeof EVIDENCE_ENTITIES)[number];
export const EVIDENCE_ENTITY_LABELS: Record<EvidenceEntity, string> = { item: 'Lançamento', gasto: 'Despesa', pagamento: 'Pagamento', compra: 'Compra' };
/** Documento que falta ou foi recusado: ainda há o que resolver. */
export const evidenceMissing = (s: EvidenceState) => s === 'pendente' || s === 'recusada';

/** Conferências da compra: cada uma é uma decisão de alguém sobre um valor, não uma caixa marcada. */
export const PURCHASE_CHECKS = ['financeiro', 'juridico', 'diretoria', 'liberacao'] as const;
export type PurchaseCheck = (typeof PURCHASE_CHECKS)[number];
export const PURCHASE_CHECK_LABELS: Record<PurchaseCheck, string> = { financeiro: 'Checagem com o Financeiro', juridico: 'Análise do Jurídico', diretoria: 'Assinatura da Diretoria', liberacao: 'Liberação por escrito' };
/** Valor que está em jogo: a cotação escolhida ou, sem ela, o estimado. */
export const purchaseAmount = (p: { estimatedCents: number; quotes: { amountCents: number; chosen: boolean }[] }) => p.quotes.find((q) => q.chosen)?.amountCents ?? p.estimatedCents;
/** A conferência vale até o valor analisado: se a compra ficou mais cara depois, precisa ser refeita. */
export const checkExpired = (analyzedCents: number | null, nowCents: number) => analyzedCents !== null && nowCents > analyzedCents;
