/**
 * Central de notificações (ADR-145): catálogo com o que foi registrado, regras (ligar, pausar, dias), notificações
 * personalizadas com programação, estatística e histórico de todos os canais.
 */
import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { NOTIFICATION_CATALOG, notificationDefOf, nextRun, type CustomSchedule, type CentralChannel, type NotificationDef } from '@isp/domain';
import * as s from '../db/schema';
import type { DbOrTx } from '../db/client';
import type { Config } from '../config';
import { sendAlert } from './email';
import { publicLink } from './alerts';
import { zapiCfg } from './contractNotify';
import { sendZapiText, waPhone } from './whatsapp';
import { isMandatoryKey } from './notificationGate';

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
export type ItemStats = { sent: number; delivered: number; failed: number; read: number; suppressed: number };
const zero = (): ItemStats => ({ sent: 0, delivered: 0, failed: 0, read: 0, suppressed: 0 });
/** chave do catálogo que responde por uma chave registrada (família com *), ou a própria */
const catalogKey = (k: string) => notificationDefOf(k)?.key ?? k;

async function tz(db: DbOrTx, tenantId: string) {
  const [t] = await db.select({ tz: s.tenants.timezone }).from(s.tenants).where(eq(s.tenants.id, tenantId)).limit(1);
  return t?.tz ?? 'America/Sao_Paulo';
}

/** Contagens por chave registrada (não agrupada) desde `since`. */
async function rawStats(db: DbOrTx, tenantId: string, since: Date) {
  const map = new Map<string, ItemStats>();
  const at = (k: string) => { let v = map.get(k); if (!v) map.set(k, (v = zero())); return v; };
  const bell = await db.select({ module: s.userNotifications.module, event: s.userNotifications.event, n: sql<number>`count(*)::int`, read: sql<number>`count(${s.userNotifications.readAt})::int` })
    .from(s.userNotifications).where(and(eq(s.userNotifications.tenantId, tenantId), gte(s.userNotifications.createdAt, since))).groupBy(s.userNotifications.module, s.userNotifications.event);
  for (const r of bell) { const v = at(`${r.module}.${r.event}`); v.sent += r.n; v.delivered += r.n; v.read += r.read; }
  const mail = await db.select({ kind: s.emailMessages.kind, status: s.emailMessages.status, n: sql<number>`count(*)::int` })
    .from(s.emailMessages).where(and(eq(s.emailMessages.tenantId, tenantId), gte(s.emailMessages.createdAt, since))).groupBy(s.emailMessages.kind, s.emailMessages.status);
  for (const r of mail) {
    const v = at(`email.${r.kind}`);
    if (r.status === 'enviado') { v.sent += r.n; v.delivered += r.n; } else if (r.status === 'falhou') { v.sent += r.n; v.failed += r.n; }
  }
  const wa = await db.select({ module: s.userNotifications.module, status: s.notificationDeliveries.status, n: sql<number>`count(*)::int` })
    .from(s.notificationDeliveries).innerJoin(s.userNotifications, eq(s.userNotifications.id, s.notificationDeliveries.notificationId))
    .where(and(eq(s.notificationDeliveries.tenantId, tenantId), eq(s.notificationDeliveries.channel, 'whatsapp'), gte(s.notificationDeliveries.createdAt, since)))
    .groupBy(s.userNotifications.module, s.notificationDeliveries.status);
  for (const r of wa) {
    const key = r.module === 'central' ? 'whatsapp.central' : `whatsapp.${r.module}`;
    const v = at(key);
    if (r.status === 'enviado') { v.sent += r.n; v.delivered += r.n; } else if (r.status === 'falhou') { v.sent += r.n; v.failed += r.n; }
  }
  const esc = await db.select({ status: s.waEscalationSends.status, n: sql<number>`count(*)::int` }).from(s.waEscalationSends)
    .where(and(eq(s.waEscalationSends.tenantId, tenantId), gte(s.waEscalationSends.sentAt, since))).groupBy(s.waEscalationSends.status);
  for (const r of esc) { const v = at('whatsapp.contratos_escalonamento'); if (r.status === 'enviado') { v.sent += r.n; v.delivered += r.n; } else if (r.status === 'falhou') { v.sent += r.n; v.failed += r.n; } }
  const sup = await db.select({ key: s.notificationSuppressions.key, n: sql<number>`sum(${s.notificationSuppressions.count})::int` }).from(s.notificationSuppressions)
    .where(and(eq(s.notificationSuppressions.tenantId, tenantId), gte(s.notificationSuppressions.day, since.toISOString().slice(0, 10)))).groupBy(s.notificationSuppressions.key);
  for (const r of sup) at(r.key).suppressed += r.n;
  return map;
}

const CHANNEL_OF = (key: string): CentralChannel => (key.startsWith('email.') ? 'email' : key.startsWith('whatsapp.') ? 'whatsapp' : 'interna');

/** Tudo o que o sistema avisa: o catálogo mais o que apareceu nos registros e não está nele. */
export async function centralCatalog(db: DbOrTx, tenantId: string, days = 30) {
  const stats = await rawStats(db, tenantId, daysAgo(days));
  const seen = await rawStats(db, tenantId, daysAgo(365));
  const rules = await db.select().from(s.notificationRules).where(eq(s.notificationRules.tenantId, tenantId));
  const ruleOf = new Map(rules.map((r) => [r.key, r]));
  const grouped = new Map<string, ItemStats>();
  for (const [k, v] of stats) { const g = grouped.get(catalogKey(k)) ?? zero(); for (const f of Object.keys(v) as (keyof ItemStats)[]) g[f] += v[f]; grouped.set(catalogKey(k), g); }
  const defs: (NotificationDef & { discovered?: boolean })[] = [...NOTIFICATION_CATALOG];
  const known = new Set(defs.map((d) => d.key));
  for (const k of [...seen.keys(), ...rules.map((r) => r.key)]) {
    const ck = catalogKey(k);
    if (known.has(ck) || ck === 'central.personalizada' || ck === 'whatsapp.central' || ck === 'email.central_personalizada') continue;
    known.add(ck);
    defs.push({ key: ck, label: ck.replace(/^(email|whatsapp)\./, '').replace(/[._]/g, ' '), area: 'Outros (encontrados nos registros)', channel: CHANNEL_OF(ck), kind: 'evento', mandatory: isMandatoryKey(ck), discovered: true });
  }
  return defs.map((d) => {
    const r = ruleOf.get(d.key);
    const now = new Date();
    const paused = !!r?.pausedUntil && r.pausedUntil > now;
    return {
      ...d, mandatory: !!d.mandatory || isMandatoryKey(d.key),
      enabled: r ? r.enabled : true, pausedUntil: paused ? r!.pausedUntil!.toISOString() : null, weekdays: r?.weekdays ?? null,
      state: !r || (r.enabled && !paused && !r.weekdays) ? 'ligada' : !r.enabled ? 'desligada' : paused ? 'pausada' : 'programada',
      stats: grouped.get(d.key) ?? zero(), updatedAt: r?.updatedAt?.toISOString() ?? null,
    };
  });
}

export type RulePatch = { enabled?: boolean; pausedUntil?: string | null; weekdays?: number[] | null };
export async function saveRule(db: DbOrTx, tenantId: string, key: string, patch: RulePatch, userId: string) {
  const [cur] = await db.select().from(s.notificationRules).where(and(eq(s.notificationRules.tenantId, tenantId), eq(s.notificationRules.key, key))).limit(1);
  const next = {
    enabled: patch.enabled ?? cur?.enabled ?? true,
    pausedUntil: patch.pausedUntil === undefined ? cur?.pausedUntil ?? null : patch.pausedUntil ? new Date(patch.pausedUntil) : null,
    weekdays: patch.weekdays === undefined ? cur?.weekdays ?? null : patch.weekdays && patch.weekdays.length < 7 ? [...new Set(patch.weekdays)].sort() : null,
  };
  // de volta ao normal = sem regra
  if (next.enabled && !next.pausedUntil && !next.weekdays) {
    await db.delete(s.notificationRules).where(and(eq(s.notificationRules.tenantId, tenantId), eq(s.notificationRules.key, key)));
    return { ...next, reset: true };
  }
  await db.insert(s.notificationRules).values({ tenantId, key, ...next, updatedBy: userId, updatedAt: new Date() })
    .onConflictDoUpdate({ target: [s.notificationRules.tenantId, s.notificationRules.key], set: { ...next, updatedBy: userId, updatedAt: new Date() } });
  return { ...next, reset: false };
}

/** Série por dia e canal, totais e itens que mais saíram. */
export async function centralStats(db: DbOrTx, tenantId: string, days: number) {
  const since = daysAgo(days);
  const zone = await tz(db, tenantId);
  const series = new Map<string, { day: string; interna: number; email: number; whatsapp: number; falhas: number; barradas: number }>();
  const row = (d: string) => { let v = series.get(d); if (!v) series.set(d, (v = { day: d, interna: 0, email: 0, whatsapp: 0, falhas: 0, barradas: 0 })); return v; };
  for (let i = days - 1; i >= 0; i--) row(new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(daysAgo(i)));
  const dayOf = (col: unknown) => sql<string>`to_char((${col} at time zone ${zone})::date, 'YYYY-MM-DD')`;
  const bellAll = await db.select({ d: dayOf(s.userNotifications.createdAt), n: sql<number>`count(*)::int` }).from(s.userNotifications)
    .where(and(eq(s.userNotifications.tenantId, tenantId), gte(s.userNotifications.createdAt, since))).groupBy(sql`1`);
  for (const r of bellAll) row(r.d).interna += r.n;
  const mail = await db.select({ d: dayOf(s.emailMessages.createdAt), status: s.emailMessages.status, n: sql<number>`count(*)::int` }).from(s.emailMessages)
    .where(and(eq(s.emailMessages.tenantId, tenantId), gte(s.emailMessages.createdAt, since))).groupBy(sql`1`, s.emailMessages.status);
  for (const r of mail) { if (r.status === 'enviado') row(r.d).email += r.n; else if (r.status === 'falhou') row(r.d).falhas += r.n; }
  const wa = await db.select({ d: dayOf(s.notificationDeliveries.createdAt), status: s.notificationDeliveries.status, n: sql<number>`count(*)::int` }).from(s.notificationDeliveries)
    .where(and(eq(s.notificationDeliveries.tenantId, tenantId), eq(s.notificationDeliveries.channel, 'whatsapp'), gte(s.notificationDeliveries.createdAt, since))).groupBy(sql`1`, s.notificationDeliveries.status);
  for (const r of wa) { if (r.status === 'enviado') row(r.d).whatsapp += r.n; else if (r.status === 'falhou') row(r.d).falhas += r.n; }
  const esc = await db.select({ d: dayOf(s.waEscalationSends.sentAt), status: s.waEscalationSends.status, n: sql<number>`count(*)::int` }).from(s.waEscalationSends)
    .where(and(eq(s.waEscalationSends.tenantId, tenantId), gte(s.waEscalationSends.sentAt, since))).groupBy(sql`1`, s.waEscalationSends.status);
  for (const r of esc) { if (r.status === 'enviado') row(r.d).whatsapp += r.n; else if (r.status === 'falhou') row(r.d).falhas += r.n; }
  const sup = await db.select({ d: sql<string>`to_char(${s.notificationSuppressions.day}, 'YYYY-MM-DD')`, n: sql<number>`sum(${s.notificationSuppressions.count})::int` }).from(s.notificationSuppressions)
    .where(and(eq(s.notificationSuppressions.tenantId, tenantId), gte(s.notificationSuppressions.day, since.toISOString().slice(0, 10)))).groupBy(sql`1`);
  for (const r of sup) row(r.d).barradas += r.n;
  const list = [...series.values()].filter((r) => r.day >= new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(since)).sort((a, b) => a.day.localeCompare(b.day));
  const items = await centralCatalog(db, tenantId, days);
  const totals = { interna: 0, email: 0, whatsapp: 0, falhas: 0, barradas: 0 };
  for (const r of list) { totals.interna += r.interna; totals.email += r.email; totals.whatsapp += r.whatsapp; totals.falhas += r.falhas; totals.barradas += r.barradas; }
  const [readAll] = await db.select({ n: sql<number>`count(*)::int`, read: sql<number>`count(${s.userNotifications.readAt})::int` }).from(s.userNotifications)
    .where(and(eq(s.userNotifications.tenantId, tenantId), gte(s.userNotifications.createdAt, since)));
  const top = items.filter((i) => i.stats.sent + i.stats.suppressed > 0).sort((a, b) => b.stats.sent - a.stats.sent).slice(0, 12)
    .map((i) => ({ key: i.key, label: i.label, area: i.area, channel: i.channel, ...i.stats }));
  const byArea = new Map<string, number>();
  for (const i of items) byArea.set(i.area, (byArea.get(i.area) ?? 0) + i.stats.sent);
  return {
    days, series: list, totals, readRate: readAll && readAll.n ? Math.round((readAll.read / readAll.n) * 100) : null,
    top, areas: [...byArea.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([area, sent]) => ({ area, sent })),
    states: { ligadas: items.filter((i) => i.state === 'ligada').length, desligadas: items.filter((i) => i.state === 'desligada').length, pausadas: items.filter((i) => i.state === 'pausada').length, programadas: items.filter((i) => i.state === 'programada').length },
  };
}

/** Últimos avisos de todos os canais, para conferir o que saiu (e o que foi barrado ou falhou). */
export async function centralHistory(db: DbOrTx, tenantId: string, q: { channel?: CentralChannel; key?: string; limit: number }) {
  type H = { at: string; channel: CentralChannel; key: string; label: string; title: string; to: string; status: string; detail: string | null };
  const out: H[] = [];
  const label = (k: string) => notificationDefOf(k)?.label ?? k;
  if (!q.channel || q.channel === 'interna') {
    const keyCond = q.key && !q.key.startsWith('email.') && !q.key.startsWith('whatsapp.')
      ? (q.key.endsWith('*') ? sql`${s.userNotifications.module} || '.' || ${s.userNotifications.event} like ${q.key.replace('*', '%')}` : sql`${s.userNotifications.module} || '.' || ${s.userNotifications.event} = ${q.key}`) : undefined;
    if (!q.key || keyCond) {
      const rows = await db.select({ at: s.userNotifications.createdAt, module: s.userNotifications.module, event: s.userNotifications.event, title: s.userNotifications.title, to: s.users.name, readAt: s.userNotifications.readAt })
        .from(s.userNotifications).innerJoin(s.users, eq(s.users.id, s.userNotifications.userId))
        .where(and(eq(s.userNotifications.tenantId, tenantId), keyCond)).orderBy(desc(s.userNotifications.createdAt)).limit(q.limit);
      for (const r of rows) { const k = `${r.module}.${r.event}`; out.push({ at: r.at.toISOString(), channel: 'interna', key: catalogKey(k), label: label(k), title: r.title, to: r.to, status: r.readAt ? 'lida' : 'não lida', detail: null }); }
    }
  }
  if (!q.channel || q.channel === 'email') {
    if (!q.key || q.key.startsWith('email.')) {
      const kind = q.key?.slice(6);
      const rows = await db.select({ at: s.emailMessages.createdAt, kind: s.emailMessages.kind, subject: s.emailMessages.subject, to: s.emailMessages.toAddress, status: s.emailMessages.status, error: s.emailMessages.error })
        .from(s.emailMessages).where(and(eq(s.emailMessages.tenantId, tenantId), kind ? eq(s.emailMessages.kind, kind) : undefined)).orderBy(desc(s.emailMessages.createdAt)).limit(q.limit);
      for (const r of rows) out.push({ at: r.at.toISOString(), channel: 'email', key: `email.${r.kind}`, label: label(`email.${r.kind}`), title: r.subject, to: r.to, status: r.status, detail: r.error });
    }
  }
  if (!q.channel || q.channel === 'whatsapp') {
    if (!q.key || q.key.startsWith('whatsapp.')) {
      const rows = await db.select({ at: s.notificationDeliveries.createdAt, module: s.userNotifications.module, title: s.userNotifications.title, to: s.users.name, status: s.notificationDeliveries.status, detail: s.notificationDeliveries.detail })
        .from(s.notificationDeliveries).innerJoin(s.userNotifications, eq(s.userNotifications.id, s.notificationDeliveries.notificationId)).innerJoin(s.users, eq(s.users.id, s.userNotifications.userId))
        .where(and(eq(s.notificationDeliveries.tenantId, tenantId), eq(s.notificationDeliveries.channel, 'whatsapp'))).orderBy(desc(s.notificationDeliveries.createdAt)).limit(q.limit);
      for (const r of rows) { const k = `whatsapp.${r.module}`; if (q.key && q.key !== k) continue; out.push({ at: r.at.toISOString(), channel: 'whatsapp', key: k, label: label(k), title: r.title, to: r.to, status: r.status, detail: r.detail }); }
      if (!q.key || q.key === 'whatsapp.contratos_escalonamento') {
        const esc = await db.select({ at: s.waEscalationSends.sentAt, label: s.waEscalationSends.subjectLabel, to: s.users.name, status: s.waEscalationSends.status, error: s.waEscalationSends.error })
          .from(s.waEscalationSends).innerJoin(s.users, eq(s.users.id, s.waEscalationSends.userId)).where(eq(s.waEscalationSends.tenantId, tenantId)).orderBy(desc(s.waEscalationSends.sentAt)).limit(q.limit);
        for (const r of esc) out.push({ at: r.at.toISOString(), channel: 'whatsapp', key: 'whatsapp.contratos_escalonamento', label: label('whatsapp.contratos_escalonamento'), title: r.label ?? 'Escalonamento', to: r.to, status: r.status, detail: r.error });
      }
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, q.limit);
}

// ------------------------------------------------------------------ personalizadas
export type CustomInput = {
  name: string; title: string; body?: string | null; link?: string; channels: CentralChannel[];
  everyone: boolean; userIds: string[]; sectors: string[]; schedule: CustomSchedule; active: boolean;
};

export async function computeNext(db: DbOrTx, tenantId: string, schedule: CustomSchedule, active: boolean, after = new Date()) {
  return active ? nextRun(schedule, after, await tz(db, tenantId)) : null;
}

/** Quem recebe: todos os ativos, as pessoas escolhidas ou quem é dos setores escolhidos. */
export async function customRecipients(db: DbOrTx, tenantId: string, c: { everyone: boolean; userIds: string[]; sectors: string[] }) {
  const conds = [];
  if (!c.everyone) {
    if (c.userIds.length) conds.push(inArray(s.users.id, c.userIds));
    if (c.sectors.length) conds.push(sql`${s.users.sectors} && ${sql.raw(`ARRAY[${c.sectors.map((x) => `'${x.replace(/'/g, "''")}'`).join(',')}]::text[]`)}`);
    if (!conds.length) return [];
  }
  return db.select({ id: s.users.id, name: s.users.name, email: s.users.email, phone: s.users.phone }).from(s.users)
    .where(and(eq(s.users.tenantId, tenantId), eq(s.users.active, true), eq(s.users.service, false), conds.length ? or(...conds) : undefined));
}

/** Manda uma personalizada agora: grava no sino (ou só registra, se o sino não estiver nos canais) e tenta os outros canais. */
export async function sendCustom(db: DbOrTx, config: Config | null, row: typeof s.notificationCustom.$inferSelect, manual: boolean) {
  const people = await customRecipients(db, row.tenantId, row);
  const runAt = new Date();
  const result = { interna: 0, email: 0, whatsapp: 0, falhas: 0, semContato: 0 };
  const internal = row.channels.includes('interna');
  let zapi: Awaited<ReturnType<typeof zapiCfg>> | undefined;
  for (const p of people) {
    const [n] = await db.insert(s.userNotifications).values({
      tenantId: row.tenantId, userId: p.id, module: 'central', event: 'personalizada', title: row.title.slice(0, 200), body: row.body?.slice(0, 300) ?? null,
      link: row.link || '/', dedupeKey: `nc:${row.id}:${runAt.toISOString()}`, readAt: internal ? null : runAt,
    }).onConflictDoNothing().returning({ id: s.userNotifications.id });
    if (!n) continue;
    const log = (channel: CentralChannel, status: typeof s.notificationDeliveries.$inferInsert.status, detail: string | null = null) =>
      db.insert(s.notificationDeliveries).values({ tenantId: row.tenantId, notificationId: n.id, channel, status, detail: detail?.slice(0, 300) ?? null });
    if (internal) { await log('interna', 'entregue'); result.interna++; }
    const text = `${row.title}${row.body ? `\n\n${row.body}` : ''}${row.link && row.link !== '/' ? `\n\nAbrir: ${config ? publicLink(config, row.link) : row.link}` : ''}`;
    if (row.channels.includes('email')) {
      if (!p.email) { await log('email', 'sem_contato', 'Sem e-mail cadastrado.'); result.semContato++; }
      else {
        const r = await sendAlert(db, { tenantId: row.tenantId, kind: 'central_personalizada', to: p.email, subject: row.title, text });
        const st = r?.ok ? 'enviado' : r && 'notConfigured' in r && r.notConfigured ? 'nao_configurado' : 'falhou';
        await log('email', st, r && !r.ok ? r.error : null);
        if (st === 'enviado') result.email++; else result.falhas++;
      }
    }
    if (row.channels.includes('whatsapp')) {
      const to = waPhone(p.phone);
      if (!to) { await log('whatsapp', 'sem_contato', 'Sem WhatsApp cadastrado.'); result.semContato++; continue; }
      if (zapi === undefined) zapi = await zapiCfg(db, row.tenantId);
      if (!zapi) { await log('whatsapp', 'nao_configurado', 'WhatsApp (Z-API) não configurado.'); result.falhas++; continue; }
      try { await sendZapiText(zapi, to, text); await log('whatsapp', 'enviado'); result.whatsapp++; } catch (e) { await log('whatsapp', 'falhou', (e as Error).message); result.falhas++; }
    }
  }
  await db.insert(s.notificationCustomRuns).values({ tenantId: row.tenantId, customId: row.id, ranAt: runAt, manual, recipients: people.length, result });
  await db.update(s.notificationCustom).set({ lastRunAt: runAt }).where(eq(s.notificationCustom.id, row.id));
  return { recipients: people.length, ...result };
}

/** Agendador (a cada 5 min): roda as personalizadas que venceram e marca a próxima vez. */
export async function runDueCustom(db: DbOrTx, config: Config | null, now = new Date()) {
  const due = await db.select().from(s.notificationCustom).where(and(eq(s.notificationCustom.active, true), lte(s.notificationCustom.nextRunAt, now))).limit(50);
  let ran = 0;
  for (const c of due) {
    const next = await computeNext(db, c.tenantId, c.schedule as CustomSchedule, true, now);
    // reserva: só quem trocar o next_run_at roda (dois agendadores ao mesmo tempo não mandam duas vezes)
    const claimed = await db.update(s.notificationCustom).set({ nextRunAt: next, active: !!next, updatedAt: new Date() })
      .where(and(eq(s.notificationCustom.id, c.id), sql`date_trunc('milliseconds', ${s.notificationCustom.nextRunAt}) = ${c.nextRunAt!.toISOString()}::timestamptz`)).returning({ id: s.notificationCustom.id });
    if (!claimed.length) continue;
    await sendCustom(db, config, c, false);
    ran++;
  }
  return { due: due.length, ran };
}
