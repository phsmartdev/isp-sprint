/**
 * Listas do CRM cadastradas pela empresa (ADR-150): motivos de perda e medidas dos itens (ex.: UST).
 * Administração mexe; todo mundo lê pelas listas do sistema (/meta/lookups).
 */
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { LOSS_REASON_LABELS, LOSS_REASONS } from '@isp/domain';
import { defineRoute, IdParams, type RouteDef } from '../http/route';
import { notFound, unprocessable } from '../http/errors';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { reasonKey } from '../services/lossReasons';

const ADMIN = { module: 'configuracoes' as const, min: 'total' as const };
/** Medidas que já vêm no sistema: não se cadastram de novo. */
const BUILTIN_UNITS = ['un', 'km', 'r$', 'rs', 'h'];

/** Empresa nova (ou sem lista): os motivos de antes entram como lista inicial. */
export async function ensureLossReasons(db: DbOrTx, tenantId: string) {
  const [one] = await db.select({ id: s.lossReasons.id }).from(s.lossReasons).where(eq(s.lossReasons.tenantId, tenantId)).limit(1);
  if (one) return;
  await db.insert(s.lossReasons).values(LOSS_REASONS.map((k, i) => ({ tenantId, key: k, label: LOSS_REASON_LABELS[k], position: k === 'outro' ? 99 : i + 1 }))).onConflictDoNothing();
}

const listReasons = (db: DbOrTx, tenantId: string) => db.select({ id: s.lossReasons.id, key: s.lossReasons.key, label: s.lossReasons.label, position: s.lossReasons.position, active: s.lossReasons.active,
  used: sql<number>`(select count(*)::int from opportunities o where o.tenant_id = ${tenantId} and o.loss_reason = ${s.lossReasons.key} and o.deleted_at is null)` })
  .from(s.lossReasons).where(eq(s.lossReasons.tenantId, tenantId)).orderBy(asc(s.lossReasons.position), asc(s.lossReasons.label));

export const crmListRoutes: RouteDef<any, any, any>[] = [
  // ------------------------------------------------------------------ motivos de perda
  defineRoute({
    method: 'GET', url: '/admin/loss-reasons', summary: 'Motivos de perda da empresa, com quantas oportunidades usam cada um', tag: 'Administração', ...ADMIN,
    handler: async ({ app, auth }) => { await ensureLossReasons(app.db, auth.tenantId); return { items: await listReasons(app.db, auth.tenantId) }; },
  }),
  defineRoute({
    method: 'POST', url: '/admin/loss-reasons', summary: 'Cadastra motivo de perda', tag: 'Administração', ...ADMIN,
    body: z.object({ label: z.string().trim().min(2).max(60) }),
    handler: async ({ app, auth, body, req, reply }) => {
      await ensureLossReasons(app.db, auth.tenantId);
      const rows = await listReasons(app.db, auth.tenantId);
      if (rows.some((r) => r.label.toLowerCase() === body.label.toLowerCase())) throw unprocessable('Este motivo já existe.', [{ path: 'label', message: 'Repetido' }]);
      let key = reasonKey(body.label);
      for (let i = 2; rows.some((r) => r.key === key); i++) key = `${reasonKey(body.label).slice(0, 33)}_${i}`;
      const pos = Math.max(0, ...rows.filter((r) => r.key !== 'outro').map((r) => r.position)) + 1;
      const [x] = await app.db.insert(s.lossReasons).values({ tenantId: auth.tenantId, key, label: body.label, position: pos }).returning();
      await audit(app.db, req, { action: 'loss_reason.create', entityType: 'loss_reason', entityId: x!.id, metadata: { key, label: body.label } });
      reply.code(201);
      return { items: await listReasons(app.db, auth.tenantId) };
    },
  }),
  defineRoute({
    method: 'PATCH', url: '/admin/loss-reasons/:id', summary: 'Renomeia, reordena ou ativa/desativa motivo de perda (a chave nas oportunidades não muda)', tag: 'Administração', ...ADMIN,
    params: IdParams,
    body: z.object({ label: z.string().trim().min(2).max(60).optional(), active: z.boolean().optional(), position: z.number().int().min(0).max(999).optional() }),
    handler: async ({ app, auth, params, body, req }) => {
      const [x] = await app.db.update(s.lossReasons).set(body).where(and(eq(s.lossReasons.id, params.id), eq(s.lossReasons.tenantId, auth.tenantId))).returning();
      if (!x) throw notFound('Motivo não encontrado.');
      await audit(app.db, req, { action: 'loss_reason.update', entityType: 'loss_reason', entityId: x.id, metadata: body });
      return { items: await listReasons(app.db, auth.tenantId) };
    },
  }),
  defineRoute({
    method: 'DELETE', url: '/admin/loss-reasons/:id', summary: 'Exclui motivo de perda sem uso; em uso, só desativa (o histórico guarda o motivo)', tag: 'Administração', ...ADMIN,
    params: IdParams,
    handler: async ({ app, auth, params, req }) => {
      const rows = await listReasons(app.db, auth.tenantId);
      const r = rows.find((x) => x.id === params.id);
      if (!r) throw notFound('Motivo não encontrado.');
      if (rows.filter((x) => x.active && x.id !== r.id).length === 0) throw unprocessable('Deixe pelo menos um motivo ativo: a perda exige motivo.');
      if (r.used > 0) await app.db.update(s.lossReasons).set({ active: false }).where(eq(s.lossReasons.id, r.id));
      else await app.db.delete(s.lossReasons).where(eq(s.lossReasons.id, r.id));
      await audit(app.db, req, { action: 'loss_reason.delete', entityType: 'loss_reason', entityId: r.id, metadata: { key: r.key, label: r.label, used: r.used, deactivated: r.used > 0 } });
      return { items: await listReasons(app.db, auth.tenantId), deactivated: r.used > 0 };
    },
  }),

  // ------------------------------------------------------------------ medidas dos itens
  defineRoute({
    method: 'GET', url: '/admin/item-units', summary: 'Medidas próprias da empresa para os itens (além de Un, Km, R$ e H)', tag: 'Administração', ...ADMIN,
    handler: async ({ app, auth }) => ({ items: await app.db.select().from(s.itemUnits).where(and(eq(s.itemUnits.tenantId, auth.tenantId), isNull(s.itemUnits.deletedAt))).orderBy(asc(s.itemUnits.label)) }),
  }),
  defineRoute({
    method: 'POST', url: '/item-units', summary: 'Cadastra medida (ex.: UST). Quem lança produto na oportunidade pode cadastrar; some só pela administração', tag: 'Oportunidades', module: 'oportunidades',
    body: z.object({ label: z.string().trim().min(1).max(20).regex(/^[\p{L}\p{N}$%/².³ -]+$/u, 'Use letras, números e / $ %'), description: z.string().trim().max(120).nullable().default(null) }),
    handler: async ({ app, auth, body, req, reply }) => {
      if (BUILTIN_UNITS.includes(body.label.toLowerCase())) throw unprocessable('Essa medida já existe no sistema.', [{ path: 'label', message: 'Já existe' }]);
      const [dup] = await app.db.select({ id: s.itemUnits.id }).from(s.itemUnits).where(and(eq(s.itemUnits.tenantId, auth.tenantId), isNull(s.itemUnits.deletedAt), sql`lower(${s.itemUnits.label}) = lower(${body.label})`)).limit(1);
      if (dup) return { id: dup.id, label: body.label };
      const [x] = await app.db.insert(s.itemUnits).values({ tenantId: auth.tenantId, label: body.label, description: body.description, createdBy: auth.userId }).returning();
      await audit(app.db, req, { action: 'item_unit.create', entityType: 'item_unit', entityId: x!.id, metadata: { label: x!.label } });
      reply.code(201);
      return { id: x!.id, label: x!.label };
    },
  }),
  defineRoute({
    method: 'DELETE', url: '/admin/item-units/:id', summary: 'Tira a medida da lista (itens já lançados guardam a medida)', tag: 'Administração', ...ADMIN,
    params: IdParams,
    handler: async ({ app, auth, params, req }) => {
      const [x] = await app.db.update(s.itemUnits).set({ deletedAt: new Date() }).where(and(eq(s.itemUnits.id, params.id), eq(s.itemUnits.tenantId, auth.tenantId), isNull(s.itemUnits.deletedAt))).returning();
      if (!x) throw notFound('Medida não encontrada.');
      await audit(app.db, req, { action: 'item_unit.delete', entityType: 'item_unit', entityId: x.id, metadata: { label: x.label } });
      return { ok: true };
    },
  }),
];
