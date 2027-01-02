/**
 * Número da proposta gerada no CRM. Atribuído uma vez por oportunidade.
 * - Modelo sem numeração própria: PC AAMMDD (sufixo no mesmo dia).
 * - Modelo com numeração sequencial (ADR-151): a administração informa a última proposta gerada; a próxima sai da fila
 *   (primeiro um número devolvido, depois o seguinte). O número fica reservado e só vale quando a proposta é aprovada
 *   (ou a venda é fechada); reprovada ou perdida, volta para a fila e a próxima proposta usa esse número.
 */
import { and, asc, eq, like, max, ne, sql } from 'drizzle-orm';
import { nextProposalNumber, proposalNumberBase } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';

export const formatSeq = (seq: number, prefix: string | null, digits: number) => `${prefix ?? ''}${String(seq).padStart(Math.max(0, Math.min(10, digits)), '0')}`;

export async function ensureProposalNumber(db: DbOrTx, tenantId: string, opportunityId: string, today: string, templateId?: string | null): Promise<string> {
  const [o] = await db.select({ n: s.opportunities.proposalNumber }).from(s.opportunities).where(and(eq(s.opportunities.id, opportunityId), eq(s.opportunities.tenantId, tenantId)));
  if (o?.n) return o.n;
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${`proposal-number:${tenantId}`}))`);
  const [tpl] = templateId ? await db.select({ id: s.proposalTemplates.id, seqLast: s.proposalTemplates.seqLast, seqPrefix: s.proposalTemplates.seqPrefix, seqDigits: s.proposalTemplates.seqDigits })
    .from(s.proposalTemplates).where(and(eq(s.proposalTemplates.id, templateId), eq(s.proposalTemplates.tenantId, tenantId))) : [];
  let n: string;
  if (tpl && tpl.seqLast != null) {
    const [free] = await db.select({ id: s.proposalNumberReservations.id, seq: s.proposalNumberReservations.seq }).from(s.proposalNumberReservations)
      // devolvido, ou reservado por uma oportunidade que foi excluída (a FK zera a oportunidade)
      .where(and(eq(s.proposalNumberReservations.templateId, tpl.id), sql`(${s.proposalNumberReservations.status} = 'liberada' or (${s.proposalNumberReservations.status} = 'reservada' and ${s.proposalNumberReservations.opportunityId} is null))`))
      .orderBy(asc(s.proposalNumberReservations.seq)).limit(1);
    if (free) {
      n = formatSeq(free.seq, tpl.seqPrefix, tpl.seqDigits);
      await db.update(s.proposalNumberReservations).set({ status: 'reservada', opportunityId, number: n, updatedAt: new Date() }).where(eq(s.proposalNumberReservations.id, free.id));
    } else {
      const [m] = await db.select({ m: max(s.proposalNumberReservations.seq) }).from(s.proposalNumberReservations).where(eq(s.proposalNumberReservations.templateId, tpl.id));
      const seq = Math.max(tpl.seqLast, m?.m ?? 0) + 1;
      n = formatSeq(seq, tpl.seqPrefix, tpl.seqDigits);
      await db.insert(s.proposalNumberReservations).values({ tenantId, templateId: tpl.id, seq, number: n, opportunityId, status: 'reservada' });
    }
  } else {
    const base = proposalNumberBase(today);
    const taken = (await db.select({ n: s.opportunities.proposalNumber }).from(s.opportunities).where(and(eq(s.opportunities.tenantId, tenantId), like(s.opportunities.proposalNumber, `${base}%`)))).map((r) => r.n!);
    n = nextProposalNumber(today, taken);
  }
  await db.update(s.opportunities).set({ proposalNumber: n }).where(and(eq(s.opportunities.id, opportunityId), sql`${s.opportunities.proposalNumber} is null`));
  return n;
}

/** Proposta aprovada (ou venda fechada): o número reservado passa a valer. */
export async function confirmProposalNumber(db: DbOrTx, tenantId: string, opportunityId: string) {
  await db.update(s.proposalNumberReservations).set({ status: 'confirmada', updatedAt: new Date() })
    .where(and(eq(s.proposalNumberReservations.tenantId, tenantId), eq(s.proposalNumberReservations.opportunityId, opportunityId), eq(s.proposalNumberReservations.status, 'reservada')));
}

/** Proposta reprovada ou negociação perdida: o número ainda não confirmado volta para a fila e sai da oportunidade. */
export async function releaseProposalNumber(db: DbOrTx, tenantId: string, opportunityId: string) {
  const rows = await db.update(s.proposalNumberReservations).set({ status: 'liberada', opportunityId: null, updatedAt: new Date() })
    .where(and(eq(s.proposalNumberReservations.tenantId, tenantId), eq(s.proposalNumberReservations.opportunityId, opportunityId), eq(s.proposalNumberReservations.status, 'reservada')))
    .returning({ number: s.proposalNumberReservations.number });
  if (rows.length) await db.update(s.opportunities).set({ proposalNumber: null }).where(and(eq(s.opportunities.id, opportunityId), eq(s.opportunities.tenantId, tenantId), eq(s.opportunities.proposalNumber, rows[0]!.number)));
  return rows.map((r) => r.number);
}

/** Situação da numeração do modelo: próximo número, reservados e a fila de devolvidos. */
export async function sequenceStatus(db: DbOrTx, tenantId: string, templateId: string) {
  const [tpl] = await db.select({ seqLast: s.proposalTemplates.seqLast, seqPrefix: s.proposalTemplates.seqPrefix, seqDigits: s.proposalTemplates.seqDigits }).from(s.proposalTemplates).where(and(eq(s.proposalTemplates.id, templateId), eq(s.proposalTemplates.tenantId, tenantId)));
  if (!tpl) return null;
  const rows = await db.select({ seq: s.proposalNumberReservations.seq, number: s.proposalNumberReservations.number, status: s.proposalNumberReservations.status, opportunityId: s.proposalNumberReservations.opportunityId, code: s.opportunities.code })
    .from(s.proposalNumberReservations).leftJoin(s.opportunities, eq(s.opportunities.id, s.proposalNumberReservations.opportunityId))
    .where(and(eq(s.proposalNumberReservations.templateId, templateId), ne(s.proposalNumberReservations.status, 'confirmada'))).orderBy(asc(s.proposalNumberReservations.seq));
  const [m] = await db.select({ m: max(s.proposalNumberReservations.seq) }).from(s.proposalNumberReservations).where(eq(s.proposalNumberReservations.templateId, templateId));
  const queue = rows.filter((r) => r.status === 'liberada' || !r.opportunityId).map((r) => r.number);
  const next = tpl.seqLast == null ? null : queue[0] ?? formatSeq(Math.max(tpl.seqLast, m?.m ?? 0) + 1, tpl.seqPrefix, tpl.seqDigits);
  return { enabled: tpl.seqLast != null, last: tpl.seqLast, prefix: tpl.seqPrefix, digits: tpl.seqDigits, next, queue, reserved: rows.filter((r) => r.status === 'reservada' && r.opportunityId).map((r) => ({ number: r.number, opportunityCode: r.code })) };
}
