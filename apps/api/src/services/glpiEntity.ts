/**
 * Chamados do GLPI por entidade vinculada à conta ou ao contrato. Lê todos os chamados da entidade (com as subentidades),
 * não só os da fila da equipe, e guarda o essencial para a conta, o contrato e o painel do Sucesso do Cliente.
 * Leitura incremental: desde a última leitura (com 10 min de margem); na primeira, os últimos 180 dias.
 */
import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { glpiCall, glpiConfig, glpiDate } from './glpi';
import { glpiTs } from './glpiSla';

type Ref = number | { id?: number; name?: string; completename?: string } | null | undefined;
type HlTicket = {
  id: number; name?: string; status?: Ref; entity?: Ref; category?: Ref; priority?: Ref;
  date?: string | null; date_creation?: string | null; date_mod?: string | null; date_solve?: string | null; date_close?: string | null;
  resolution_date?: string | null; internal_resolution_date?: string | null;
};
const refId = (r: Ref) => (typeof r === 'number' ? r : r?.id ?? null);
const refName = (r: Ref) => (typeof r === 'object' && r ? r.completename ?? r.name ?? null : null);

/** Entidades vinculadas (ativas) de uma ou mais contas, com o contrato quando o vínculo é do contrato. */
export async function linkedEntities(db: DbOrTx, tenantId: string, contactIds: string[]) {
  if (!contactIds.length) return [];
  return db.select().from(s.glpiEntityLinks).where(and(eq(s.glpiEntityLinks.tenantId, tenantId), inArray(s.glpiEntityLinks.contactId, contactIds), isNull(s.glpiEntityLinks.removedAt)));
}

/** Lê do GLPI os chamados de uma entidade (com subentidades) desde a última leitura e grava. */
export async function syncEntityTickets(db: DbOrTx, tenantId: string, entityId: number, opts: { full?: boolean; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const cfg = await glpiConfig(db, tenantId);
  const [tn] = await db.select({ tz: s.tenants.timezone }).from(s.tenants).where(eq(s.tenants.id, tenantId)).limit(1);
  const tz = tn?.tz ?? 'America/Sao_Paulo';
  const [st] = await db.select().from(s.glpiEntitySync).where(and(eq(s.glpiEntitySync.tenantId, tenantId), eq(s.glpiEntitySync.entityId, entityId))).limit(1);
  const since = st?.lastSyncAt && !opts.full ? new Date(st.lastSyncAt.getTime() - 10 * 60_000) : new Date(now.getTime() - 180 * 86_400_000);
  const filter = `date_mod=ge="${glpiTs(since, tz)}"`;
  let read = 0;
  try {
    for (let page = 0, start = 0; page < 20; page++, start += 100) {
      const list = await glpiCall<HlTicket[]>(cfg, 'GET', '/Assistance/Ticket', { query: { filter, limit: 100, start, sort: 'date_mod' }, entityId, recursive: true });
      const items = Array.isArray(list) ? list : [];
      for (const t of items) {
        const status = refId(t.status);
        const values = {
          // entity_id = a entidade vinculada que foi lida (o chamado pode estar numa subentidade dela, cujo nome fica em entity_name)
          tenantId, glpiId: t.id, entityId, entityName: refName(t.entity), title: (t.name ?? `Chamado ${t.id}`).slice(0, 300),
          categoryName: refName(t.category), status, priority: refId(t.priority), openedAt: glpiDate(t.date ?? t.date_creation, tz) ?? now,
          dueSolveAt: glpiDate(t.resolution_date ?? t.internal_resolution_date, tz),
          solvedAt: glpiDate(t.date_solve, tz) ?? (status && status >= 5 ? glpiDate(t.date_close, tz) : null), closedAt: glpiDate(t.date_close, tz),
          glpiUpdatedAt: t.date_mod ?? null, lastSyncAt: now,
        };
        const { tenantId: _t, glpiId: _g, ...upd } = values;
        await db.insert(s.glpiEntityTickets).values(values).onConflictDoUpdate({ target: [s.glpiEntityTickets.tenantId, s.glpiEntityTickets.glpiId], set: upd });
        read++;
      }
      if (items.length < 100) break;
    }
    await db.insert(s.glpiEntitySync).values({ tenantId, entityId, lastSyncAt: now, lastError: null }).onConflictDoUpdate({ target: [s.glpiEntitySync.tenantId, s.glpiEntitySync.entityId], set: { lastSyncAt: now, lastError: null } });
    return { read };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    await db.insert(s.glpiEntitySync).values({ tenantId, entityId, lastError: msg }).onConflictDoUpdate({ target: [s.glpiEntitySync.tenantId, s.glpiEntitySync.entityId], set: { lastError: msg } });
    throw e;
  }
}

/** Rotina: lê as entidades vinculadas que não foram lidas nos últimos 30 minutos (no máximo `max` por rodada). */
export async function syncLinkedEntities(db: DbOrTx, tenantId: string, max = 20, now = new Date()) {
  const due = await db.execute<{ entity_id: number }>(sql`select distinct l.entity_id from glpi_entity_links l
    left join glpi_entity_sync y on y.tenant_id = l.tenant_id and y.entity_id = l.entity_id
    where l.tenant_id = ${tenantId} and l.removed_at is null and (y.last_sync_at is null or y.last_sync_at < ${new Date(now.getTime() - 30 * 60_000)})
    order by l.entity_id limit ${max}`);
  let read = 0, failed = 0;
  for (const r of due.rows) { try { read += (await syncEntityTickets(db, tenantId, Number(r.entity_id), { now })).read; } catch { failed++; } }
  return { entities: due.rows.length, read, failed };
}

/** Todas as empresas com o GLPI ligado e alguma entidade vinculada. */
export async function syncLinkedEntitiesAll(db: DbOrTx) {
  const tenants = await db.execute<{ id: string }>(sql`select distinct l.tenant_id as id from glpi_entity_links l join integrations i on i.tenant_id = l.tenant_id and i.kind = 'glpi' and i.enabled where l.removed_at is null`);
  const out: Record<string, unknown> = {};
  for (const { id } of tenants.rows) out[id] = await syncLinkedEntities(db, id).catch((e) => ({ error: (e as Error).message }));
  return out;
}

/** Chamados das entidades de cada conta (abertos agora), para a carteira do Sucesso do Cliente. */
export async function openTicketsByContact(db: DbOrTx, tenantId: string, contactIds: string[], now = new Date()) {
  const links = await linkedEntities(db, tenantId, contactIds);
  const out = new Map<string, { open: number; overdue: number; linked: boolean }>();
  for (const id of contactIds) out.set(id, { open: 0, overdue: 0, linked: links.some((l) => l.contactId === id) });
  const ids = [...new Set(links.map((l) => l.entityId))];
  if (!ids.length) return out;
  const open = await db.select({ entityId: s.glpiEntityTickets.entityId, glpiId: s.glpiEntityTickets.glpiId, dueSolveAt: s.glpiEntityTickets.dueSolveAt }).from(s.glpiEntityTickets)
    .where(and(eq(s.glpiEntityTickets.tenantId, tenantId), inArray(s.glpiEntityTickets.entityId, ids), or(isNull(s.glpiEntityTickets.status), lt(s.glpiEntityTickets.status, 5))));
  for (const id of contactIds) {
    const mine = new Set(links.filter((l) => l.contactId === id).map((l) => l.entityId));
    const seen = new Set<number>();
    for (const t of open) if (mine.has(t.entityId) && !seen.has(t.glpiId)) { seen.add(t.glpiId); const o = out.get(id)!; o.open++; if (t.dueSolveAt && t.dueSolveAt < now) o.overdue++; }
  }
  return out;
}

/** Leitura dentro do servidor a cada 30 minutos (não depende do agendamento externo). */
export function startGlpiEntityWorker(db: DbOrTx, log: { error: (o: object, m: string) => void }) {
  let busy = false;
  const tick = async () => { if (busy) return; busy = true; try { await syncLinkedEntitiesAll(db); } catch { log.error({}, 'glpi entity worker failed'); } finally { busy = false; } };
  const timer = setInterval(() => void tick(), 30 * 60_000); timer.unref();
  const first = setTimeout(() => void tick(), 60_000); first.unref();
  return () => { clearInterval(timer); clearTimeout(first); };
}
