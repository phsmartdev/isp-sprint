/** Central de notificações (ADR-145): catálogo, desligar/pausar/programar, obrigatórias, personalizadas e estatística. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { nextRun } from '@isp/domain';
import { login, makeApp, type Client } from './helpers';
import { sendEmail } from '../src/services/email';
import { runDueCustom } from '../src/services/notificationCenter';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client;
const ok = <R extends { statusCode: number; body: string }>(r: R, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
beforeAll(async () => { ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); });
afterAll(async () => { await ctx.close(); });
const n = async (q: ReturnType<typeof sql>) => Number(((await ctx.db.execute<{ n: number }>(q)).rows[0] as { n: number }).n);
const bell = (tid: string, uid: string, event: string, key: string) =>
  ctx.db.execute(sql`insert into user_notifications (tenant_id, user_id, module, event, title, link, dedupe_key) values (${tid}, ${uid}, 'contratos', ${event}, 'Aviso fictício', '/', ${key}) on conflict do nothing`);

it('lista o catálogo de todos os canais; desligar barra o sino e conta; família com * vale para os eventos dela', async () => {
  const tid = carlos.me.tenant.id, uid = carlos.me.user.id;
  const cat = ok(await carlos.get('/admin/notificacoes')).json() as { items: { key: string; channel: string; state: string; mandatory: boolean }[] };
  expect(new Set(cat.items.map((i) => i.channel))).toEqual(new Set(['interna', 'email', 'whatsapp']));
  expect(cat.items.find((i) => i.key === 'email.senha_redefinir')?.mandatory).toBe(true);
  // obrigatória não desliga
  expect((await carlos.put('/admin/notificacoes/regra', { key: 'email.senha_redefinir', enabled: false })).statusCode).toBe(422);

  ok(await carlos.put('/admin/notificacoes/regra', { key: 'contratos.alerta_*', enabled: false }));
  await bell(tid, uid, 'alerta_renovacao', `nc-test:${Date.now()}`);
  expect(await n(sql`select count(*) n from user_notifications where tenant_id = ${tid} and event = 'alerta_renovacao' and title = 'Aviso fictício'`)).toBe(0);
  expect(await n(sql`select coalesce(sum(count),0) n from notification_suppressions where tenant_id = ${tid} and key = 'contratos.alerta_renovacao'`)).toBeGreaterThan(0);
  // regra exata vence a família
  ok(await carlos.put('/admin/notificacoes/regra', { key: 'contratos.alerta_reajuste', enabled: true, weekdays: [0, 1, 2, 3, 4, 5, 6].slice(0, 6) }));
  const after = ok(await carlos.get('/admin/notificacoes')).json() as { items: { key: string; state: string; stats: { suppressed: number } }[] };
  expect(after.items.find((i) => i.key === 'contratos.alerta_*')).toMatchObject({ state: 'desligada' });
  expect(after.items.find((i) => i.key === 'contratos.alerta_*')!.stats.suppressed).toBeGreaterThan(0);
  // religar volta ao normal (sem regra)
  ok(await carlos.put('/admin/notificacoes/regra', { key: 'contratos.alerta_*', enabled: true }));
  await bell(tid, uid, 'alerta_renovacao', `nc-test2:${Date.now()}`);
  expect(await n(sql`select count(*) n from user_notifications where tenant_id = ${tid} and event = 'alerta_renovacao' and title = 'Aviso fictício'`)).toBe(1);
  expect(await n(sql`select count(*) n from notification_rules where tenant_id = ${tid} and key = 'contratos.alerta_*'`)).toBe(0);
  ok(await carlos.put('/admin/notificacoes/regra', { key: 'contratos.alerta_reajuste', weekdays: null }));
});

it('pausar até uma data barra o tipo de e-mail; teste e obrigatórias continuam saindo', async () => {
  const tid = carlos.me.tenant.id;
  const until = new Date(Date.now() + 3 * 86_400_000).toISOString();
  ok(await carlos.put('/admin/notificacoes/regra', { key: 'email.mkt_alerta', pausedUntil: until }));
  const r = await sendEmail(ctx.db, { tenantId: tid, kind: 'mkt_alerta', to: 'ficticio@yepnet.test', subject: 'Alerta fictício', text: 'x' });
  expect(r).toMatchObject({ ok: false, suppressed: true });
  const sent = await sendEmail(ctx.db, { tenantId: tid, kind: 'senha_redefinir', to: 'ficticio@yepnet.test', subject: 'Senha fictícia', text: 'x' });
  expect('suppressed' in sent && sent.suppressed).toBeFalsy();
  const cat = ok(await carlos.get('/admin/notificacoes')).json() as { items: { key: string; state: string }[] };
  expect(cat.items.find((i) => i.key === 'email.mkt_alerta')?.state).toBe('pausada');
  ok(await carlos.put('/admin/notificacoes/regra', { key: 'email.mkt_alerta', pausedUntil: null }));
});

it('personalizada: cria, programa, roda no agendador uma vez só, manda agora, desprograma e exclui', async () => {
  const tid = carlos.me.tenant.id, uid = carlos.me.user.id;
  expect((await carlos.post('/admin/notificacoes/personalizadas', { name: 'Sem público', title: 'Teste', channels: ['interna'], schedule: { kind: 'diaria', time: '08:00' } })).statusCode).toBe(422);
  const c = ok(await carlos.post('/admin/notificacoes/personalizadas', { name: 'Lembrete fictício', title: 'Lembrete fictício da Central', body: 'Corpo', channels: ['interna'], userIds: [uid], schedule: { kind: 'semanal', time: '08:30', days: [1, 3] } })).json() as { id: string; nextRunAt: string };
  expect(c.nextRunAt).toBeTruthy();
  // vence agora: o agendador manda uma vez e marca a próxima
  await ctx.db.execute(sql`update notification_custom set next_run_at = now() - interval '1 minute' where id = ${c.id}`);
  const r1 = await runDueCustom(ctx.db, ctx.app.config);
  const r2 = await runDueCustom(ctx.db, ctx.app.config);
  expect(r1.ran).toBeGreaterThanOrEqual(1);
  expect(r2.ran).toBe(0);
  expect(await n(sql`select count(*) n from user_notifications where tenant_id = ${tid} and module = 'central' and title = 'Lembrete fictício da Central'`)).toBe(1);
  ok(await carlos.post(`/admin/notificacoes/personalizadas/${c.id}/enviar`, {}));
  expect(await n(sql`select count(*) n from user_notifications where tenant_id = ${tid} and module = 'central' and title = 'Lembrete fictício da Central'`)).toBe(2);
  const off = ok(await carlos.post(`/admin/notificacoes/personalizadas/${c.id}/ativa`, { active: false })).json();
  expect(off).toMatchObject({ active: false, nextRunAt: null });
  const list = ok(await carlos.get('/admin/notificacoes/personalizadas')).json() as { items: { id: string; runs: number }[] };
  expect(list.items.find((i) => i.id === c.id)?.runs).toBe(2);
  // única no passado não programa
  expect((await carlos.post('/admin/notificacoes/personalizadas', { name: 'Passado', title: 'Passado', channels: ['interna'], everyone: true, schedule: { kind: 'unica', at: '2020-01-01T08:00' } })).statusCode).toBe(422);
  const stats = ok(await carlos.get('/admin/notificacoes/estatisticas?days=7')).json() as { series: unknown[]; totals: { interna: number } };
  expect(stats.series.length).toBe(7);
  expect(stats.totals.interna).toBeGreaterThan(0);
  const hist = ok(await carlos.get('/admin/notificacoes/historico?channel=interna&limit=20')).json() as { items: { channel: string }[] };
  expect(hist.items.every((i) => i.channel === 'interna')).toBe(true);
  ok(await carlos.del(`/admin/notificacoes/personalizadas/${c.id}`));
  expect(await n(sql`select count(*) n from notification_custom where id = ${c.id}`)).toBe(0);
});

it('próxima execução respeita o fuso e o tipo', () => {
  const after = new Date('2026-12-30T12:00:00Z'); // quarta, 09:00 em São Paulo
  expect(nextRun({ kind: 'diaria', time: '08:00' }, after, 'America/Sao_Paulo')!.toISOString()).toBe('2026-12-31T11:00:00.000Z');
  expect(nextRun({ kind: 'diaria', time: '10:00' }, after, 'America/Sao_Paulo')!.toISOString()).toBe('2026-12-30T13:00:00.000Z');
  expect(nextRun({ kind: 'semanal', time: '08:00', days: [1] }, after, 'America/Sao_Paulo')!.toISOString()).toBe('2027-01-04T11:00:00.000Z');
  expect(nextRun({ kind: 'mensal', time: '08:00', day: 31 }, new Date('2027-02-01T12:00:00Z'), 'America/Sao_Paulo')!.toISOString()).toBe('2027-02-28T11:00:00.000Z');
  expect(nextRun({ kind: 'unica', at: '2020-01-01T08:00' }, after, 'America/Sao_Paulo')).toBeNull();
});
