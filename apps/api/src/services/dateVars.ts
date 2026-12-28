/** Data de hoje dos modelos: dia no fuso da empresa e cidade da filial. */
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import { dateValues, isoToday } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';

/** Cidade da filial informada; sem filial (ou sem cidade nela), a primeira filial ativa com cidade. */
export async function branchCity(db: DbOrTx, tenantId: string, branchId?: string | null): Promise<string | null> {
  if (branchId) {
    const [b] = await db.select({ city: s.salesBranches.city }).from(s.salesBranches).where(and(eq(s.salesBranches.id, branchId), eq(s.salesBranches.tenantId, tenantId))).limit(1);
    if (b?.city?.trim()) return b.city.trim();
  }
  const [f] = await db.select({ city: s.salesBranches.city }).from(s.salesBranches)
    .where(and(eq(s.salesBranches.tenantId, tenantId), eq(s.salesBranches.active, true), isNotNull(s.salesBranches.city))).orderBy(asc(s.salesBranches.position), asc(s.salesBranches.name)).limit(1);
  return f?.city?.trim() || null;
}

export async function todayVars(db: DbOrTx, tenantId: string, timezone: string, branchId?: string | null) {
  return dateValues(isoToday(timezone || 'America/Sao_Paulo'), await branchCity(db, tenantId, branchId));
}
