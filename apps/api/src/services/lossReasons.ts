/** Motivos de perda cadastrados pela empresa (ADR-150). A oportunidade guarda a chave; o rótulo vem daqui. */
import { and, asc, eq } from 'drizzle-orm';
import { LOSS_REASON_LABELS } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { unprocessable } from '../http/errors';

/** Recusa motivo inexistente ou desativado (quem escolhe na perda só vê os ativos). */
export async function assertLossReason(db: DbOrTx, tenantId: string, key: string) {
  const { ensureLossReasons } = await import('../routes/crmLists');
  await ensureLossReasons(db, tenantId);
  const [r] = await db.select({ active: s.lossReasons.active }).from(s.lossReasons).where(and(eq(s.lossReasons.tenantId, tenantId), eq(s.lossReasons.key, key))).limit(1);
  if (!r || !r.active) throw unprocessable('Escolha um motivo de perda da lista.', [{ path: 'lossReason', message: 'Motivo fora da lista' }]);
}

/** Rótulos dos motivos (todos, inclusive desativados, para o histórico), com os antigos como reserva. */
export async function lossReasonLabels(db: DbOrTx, tenantId: string): Promise<Record<string, string>> {
  const rows = await db.select({ key: s.lossReasons.key, label: s.lossReasons.label }).from(s.lossReasons).where(eq(s.lossReasons.tenantId, tenantId)).orderBy(asc(s.lossReasons.position));
  return { ...(LOSS_REASON_LABELS as Record<string, string>), ...Object.fromEntries(rows.map((r) => [r.key, r.label])) };
}

/** Chave a partir do rótulo: minúsculas, sem acento, com _ (única na empresa). */
export const reasonKey = (label: string) => label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36) || 'motivo';
