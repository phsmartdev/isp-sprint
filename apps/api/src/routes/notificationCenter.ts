/** Central de notificações em Configurações (ADR-145). Só quem administra Configurações. */
import { timingSafeEqual } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { NOTIFICATION_CHANNELS, notificationDefOf, type CustomSchedule } from '@isp/domain';
import * as s from '../db/schema';
import { defineRoute, IdParams, type RouteDef } from '../http/route';
import { AppError, notFound, unauthorized, unprocessable } from '../http/errors';
import { audit } from '../services/audit';
import { isMandatoryKey } from '../services/notificationGate';
import { centralCatalog, centralHistory, centralStats, computeNext, customRecipients, runDueCustom, saveRule, sendCustom } from '../services/notificationCenter';

const ADMIN = { module: 'configuracoes' as const, min: 'total' as const, tag: 'Central de notificações' };
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora no formato HH:MM');
const Schedule = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('unica'), at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, 'Data e hora') }),
  z.object({ kind: z.literal('diaria'), time: hhmm }),
  z.object({ kind: z.literal('semanal'), time: hhmm, days: z.array(z.number().int().min(0).max(6)).min(1, 'Escolha ao menos um dia') }),
  z.object({ kind: z.literal('mensal'), time: hhmm, day: z.number().int().min(1).max(31) }),
]);
const Custom = z.object({
  name: z.string().trim().min(2).max(120),
  title: z.string().trim().min(2).max(200),
  body: z.string().trim().max(2000).nullish(),
  link: z.string().trim().max(500).regex(/^\//, 'Use um caminho do sistema, começando com /').default('/'),
  channels: z.array(z.enum(NOTIFICATION_CHANNELS)).min(1, 'Escolha ao menos um canal'),
  everyone: z.boolean().default(false),
  userIds: z.array(z.string().uuid()).max(500).default([]),
  sectors: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  schedule: Schedule,
  active: z.boolean().default(true),
});

const view = (c: typeof s.notificationCustom.$inferSelect, runs: number) => ({
  id: c.id, name: c.name, title: c.title, body: c.body, link: c.link, channels: c.channels, everyone: c.everyone, userIds: c.userIds, sectors: c.sectors,
  schedule: c.schedule, active: c.active, nextRunAt: c.nextRunAt?.toISOString() ?? null, lastRunAt: c.lastRunAt?.toISOString() ?? null, runs, createdAt: c.createdAt.toISOString(),
});

export const notificationCenterRoutes: RouteDef<any, any, any>[] = [
  defineRoute({
    method: 'GET', url: '/admin/notificacoes', summary: 'Tudo o que o sistema avisa, em todos os canais, com o estado de cada aviso e o que saiu no período.', ...ADMIN,
    query: z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }),
    handler: async ({ app, auth, query }) => ({ days: query.days, items: await centralCatalog(app.db, auth.tenantId, query.days) }),
  }),

  defineRoute({
    method: 'PUT', url: '/admin/notificacoes/regra', summary: 'Liga, desliga, pausa até uma data ou programa os dias de um aviso.', ...ADMIN,
    body: z.object({
      key: z.string().trim().min(3).max(120),
      enabled: z.boolean().optional(),
      pausedUntil: z.string().datetime({ offset: true }).nullish(),
      weekdays: z.array(z.number().int().min(0).max(6)).max(7).nullish(),
    }),
    handler: async ({ app, auth, req, body }) => {
      if (isMandatoryKey(body.key)) throw unprocessable('Este aviso é obrigatório (acesso, segurança ou comunicação urgente) e não pode ser desligado nem programado.');
      if (body.weekdays && !body.weekdays.length) throw unprocessable('Escolha ao menos um dia da semana ou desligue o aviso.');
      const r = await saveRule(app.db, auth.tenantId, body.key, { enabled: body.enabled, pausedUntil: body.pausedUntil, weekdays: body.weekdays }, auth.userId);
      await audit(app.db, req, { action: 'notification.rule', entityType: 'notification', metadata: { key: body.key, label: notificationDefOf(body.key)?.label ?? body.key, ...r, pausedUntil: r.pausedUntil?.toISOString() ?? null } });
      return { ok: true, ...r, pausedUntil: r.pausedUntil?.toISOString() ?? null };
    },
  }),

  defineRoute({
    method: 'GET', url: '/admin/notificacoes/estatisticas', summary: 'Estatística dos avisos: por dia e canal, leitura, falhas, barrados e os que mais saíram.', ...ADMIN,
    query: z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }),
    handler: async ({ app, auth, query }) => centralStats(app.db, auth.tenantId, query.days),
  }),

  defineRoute({
    method: 'GET', url: '/admin/notificacoes/historico', summary: 'Últimos avisos de todos os canais.', ...ADMIN,
    query: z.object({ channel: z.enum(NOTIFICATION_CHANNELS).optional(), key: z.string().max(120).optional(), limit: z.coerce.number().int().min(10).max(500).default(100) }),
    handler: async ({ app, auth, query }) => ({ items: await centralHistory(app.db, auth.tenantId, query) }),
  }),

  // ------------------------------------------------------------------ personalizadas
  defineRoute({
    method: 'GET', url: '/admin/notificacoes/personalizadas', summary: 'Notificações criadas na Central.', ...ADMIN,
    handler: async ({ app, auth }) => {
      const rows = await app.db.select().from(s.notificationCustom).where(eq(s.notificationCustom.tenantId, auth.tenantId)).orderBy(desc(s.notificationCustom.createdAt));
      const runs = await app.db.select({ customId: s.notificationCustomRuns.customId, ranAt: s.notificationCustomRuns.ranAt, manual: s.notificationCustomRuns.manual, recipients: s.notificationCustomRuns.recipients, result: s.notificationCustomRuns.result })
        .from(s.notificationCustomRuns).where(eq(s.notificationCustomRuns.tenantId, auth.tenantId)).orderBy(desc(s.notificationCustomRuns.ranAt)).limit(300);
      const users = await app.db.select({ id: s.users.id, name: s.users.name, sectors: s.users.sectors }).from(s.users)
        .where(and(eq(s.users.tenantId, auth.tenantId), eq(s.users.active, true), eq(s.users.service, false))).orderBy(s.users.name);
      return {
        items: rows.map((c) => ({ ...view(c, runs.filter((r) => r.customId === c.id).length), recent: runs.filter((r) => r.customId === c.id).slice(0, 5).map((r) => ({ ...r, ranAt: r.ranAt.toISOString() })) })),
        people: users.map((u) => ({ id: u.id, name: u.name })),
        sectors: [...new Set(users.flatMap((u) => u.sectors))].sort(),
      };
    },
  }),

  defineRoute({
    method: 'POST', url: '/admin/notificacoes/personalizadas', summary: 'Cria uma notificação personalizada com público, canais e programação.', ...ADMIN,
    body: Custom,
    handler: async ({ app, auth, req, body }) => {
      if (!body.everyone && !body.userIds.length && !body.sectors.length) throw unprocessable('Escolha quem recebe: todos, pessoas ou setores.');
      const next = await computeNext(app.db, auth.tenantId, body.schedule as CustomSchedule, body.active);
      if (body.active && !next) throw unprocessable('A data e hora programadas já passaram.');
      const [c] = await app.db.insert(s.notificationCustom).values({ tenantId: auth.tenantId, ...body, body: body.body ?? null, nextRunAt: next, createdBy: auth.userId }).returning();
      await audit(app.db, req, { action: 'notification.custom_create', entityType: 'notification', entityId: c!.id, metadata: { name: body.name, channels: body.channels } });
      return view(c!, 0);
    },
  }),

  defineRoute({
    method: 'PUT', url: '/admin/notificacoes/personalizadas/:id', summary: 'Altera uma notificação personalizada (programa, desprograma, muda público ou canais).', ...ADMIN,
    params: IdParams, body: Custom,
    handler: async ({ app, auth, req, params, body }) => {
      if (!body.everyone && !body.userIds.length && !body.sectors.length) throw unprocessable('Escolha quem recebe: todos, pessoas ou setores.');
      const next = await computeNext(app.db, auth.tenantId, body.schedule as CustomSchedule, body.active);
      if (body.active && !next) throw unprocessable('A data e hora programadas já passaram.');
      const [c] = await app.db.update(s.notificationCustom).set({ ...body, body: body.body ?? null, nextRunAt: next, updatedAt: new Date() })
        .where(and(eq(s.notificationCustom.id, params.id), eq(s.notificationCustom.tenantId, auth.tenantId))).returning();
      if (!c) throw notFound('Notificação não encontrada.');
      await audit(app.db, req, { action: 'notification.custom_update', entityType: 'notification', entityId: c.id, metadata: { name: body.name, active: body.active } });
      return view(c, 0);
    },
  }),

  defineRoute({
    method: 'POST', url: '/admin/notificacoes/personalizadas/:id/ativa', summary: 'Programa (liga) ou desprograma (pausa) uma personalizada.', ...ADMIN,
    params: IdParams, body: z.object({ active: z.boolean() }),
    handler: async ({ app, auth, req, params, body }) => {
      const [c] = await app.db.select().from(s.notificationCustom).where(and(eq(s.notificationCustom.id, params.id), eq(s.notificationCustom.tenantId, auth.tenantId))).limit(1);
      if (!c) throw notFound('Notificação não encontrada.');
      const next = await computeNext(app.db, auth.tenantId, c.schedule as CustomSchedule, body.active);
      if (body.active && !next) throw unprocessable('A data e hora programadas já passaram. Edite a programação para religar.');
      await app.db.update(s.notificationCustom).set({ active: body.active, nextRunAt: next, updatedAt: new Date() }).where(eq(s.notificationCustom.id, c.id));
      await audit(app.db, req, { action: body.active ? 'notification.custom_on' : 'notification.custom_off', entityType: 'notification', entityId: c.id, metadata: { name: c.name } });
      return { ok: true, active: body.active, nextRunAt: next?.toISOString() ?? null };
    },
  }),

  defineRoute({
    method: 'POST', url: '/admin/notificacoes/personalizadas/:id/enviar', summary: 'Manda agora uma personalizada (fora da programação).', ...ADMIN,
    params: IdParams,
    handler: async ({ app, auth, req, params }) => {
      const [c] = await app.db.select().from(s.notificationCustom).where(and(eq(s.notificationCustom.id, params.id), eq(s.notificationCustom.tenantId, auth.tenantId))).limit(1);
      if (!c) throw notFound('Notificação não encontrada.');
      if (!(await customRecipients(app.db, auth.tenantId, c)).length) throw unprocessable('Ninguém ativo no público escolhido.');
      const r = await sendCustom(app.db, app.config, c, true);
      await audit(app.db, req, { action: 'notification.custom_send', entityType: 'notification', entityId: c.id, metadata: { name: c.name, ...r } });
      return r;
    },
  }),

  defineRoute({
    method: 'DELETE', url: '/admin/notificacoes/personalizadas/:id', summary: 'Exclui uma notificação personalizada (os avisos que já saíram ficam no histórico).', ...ADMIN,
    params: IdParams,
    handler: async ({ app, auth, req, params }) => {
      const [c] = await app.db.delete(s.notificationCustom).where(and(eq(s.notificationCustom.id, params.id), eq(s.notificationCustom.tenantId, auth.tenantId))).returning({ id: s.notificationCustom.id, name: s.notificationCustom.name });
      if (!c) throw notFound('Notificação não encontrada.');
      await audit(app.db, req, { action: 'notification.custom_delete', entityType: 'notification', entityId: c.id, metadata: { name: c.name } });
      return { ok: true };
    },
  }),

  // ------------------------------------------------------------------ agendador
  defineRoute({
    method: 'GET', url: '/cron/notifications', summary: 'Roda as notificações personalizadas programadas (a cada 5 min). Exige Authorization: Bearer CRON_SECRET.', tag: 'Central de notificações', public: true,
    handler: async ({ app, req }) => {
      const secret = app.config.cronSecret;
      if (!secret) throw new AppError(503, 'Agendamento desligado', 'Defina CRON_SECRET para ativar o agendador.');
      const given = Buffer.from(String(req.headers.authorization ?? ''));
      const expected = Buffer.from(`Bearer ${secret}`);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw unauthorized();
      return runDueCustom(app.db, app.config);
    },
  }),
];
