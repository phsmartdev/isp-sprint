/**
 * ADR-148: RevOps Gestão no celular. Perfil fechado (Gestão, Direção, Administrador) conferido no servidor,
 * flag reversível, chamado da fila do GLPI com 404 para quem não vê, nota privada só para a equipe e resposta com
 * trava de duplo envio conferida no GLPI (simulado). Dados fictícios.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { login, makeApp, type Client } from './helpers';
import { GLPI_CREDS, startFakeGlpi, type FakeGlpi } from './fakeGlpi';
import * as s from '../src/db/schema';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let glpi: FakeGlpi;
let carlos: Client, lucas: Client, ana: Client;
let tenantId = '';
let queueId = '', otherId = '', glpiId = 0;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };

beforeAll(async () => {
  ctx = await makeApp();
  glpi = await startFakeGlpi();
  [carlos, lucas, ana] = (await Promise.all(['carlos', 'lucas', 'ana'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client, Client];
  tenantId = (await ctx.db.select({ t: s.users.tenantId }).from(s.users).where(eq(s.users.email, 'carlos@yepnet.test')).limit(1))[0]!.t;
  ok(await carlos.put('/admin/integrations/glpi', { enabled: true, config: { baseUrl: glpi.url, clientId: GLPI_CREDS.clientId, username: GLPI_CREDS.username }, secrets: { clientSecret: GLPI_CREDS.clientSecret, password: GLPI_CREDS.password } }));
  glpiId = glpi.seed({ name: 'Link lento na unidade Centro', entity: 3, status: 2, date: '2026-12-30 09:00:00', team: [{ type: 'Group', id: 11, role: 'assigned' }] });
  glpi.act(glpiId, { kind: 'followup', text: 'Anotação interna do NOC', isPrivate: true });
  glpi.act(glpiId, { kind: 'followup', text: 'Estamos verificando o circuito.' });
  const base = { tenantId, entityId: 3, entityName: 'Prefeitura de Lagarto', status: 2, statusName: 'Em atendimento', openedAt: new Date('2026-12-30T12:00:00Z') };
  [{ id: queueId }] = await ctx.db.insert(s.glpiQueueTickets).values({ ...base, glpiId, title: 'Link lento na unidade Centro', groupIds: [11], groupNames: ['NOC'] }).returning({ id: s.glpiQueueTickets.id }) as [{ id: string }];
  [{ id: otherId }] = await ctx.db.insert(s.glpiQueueTickets).values({ ...base, glpiId: glpiId + 1, title: 'Outro chamado', groupIds: [12], groupNames: ['Campo'] }).returning({ id: s.glpiQueueTickets.id }) as [{ id: string }];
});
afterAll(async () => {
  await ctx.db.execute(sql`delete from mobile_glpi_actions where queue_ticket_id in (${queueId}, ${otherId})`);
  await ctx.db.execute(sql`delete from glpi_queue_tickets where id in (${queueId}, ${otherId})`);
  await ctx.db.execute(sql`update integrations set enabled = false where kind = 'glpi'`);
  await ctx.db.execute(sql`update users set glpi_group_ids = '{}', glpi_group_names = '{}'`);
  await glpi.close();
  await ctx.close();
});

it('elegibilidade: Gestão entra; Supervisor e Operação recebem 403 sem dado nenhum, e o /me diz quem pode instalar', async () => {
  expect(ok(await carlos.get('/me')).json().mobile).toEqual({ eligible: true });
  expect(ok(await lucas.get('/me')).json().mobile).toEqual({ eligible: false });
  const boot = ok(await carlos.get('/gestao-mobile/bootstrap'));
  expect(boot.headers['cache-control']).toMatch(/no-store/);
  expect(boot.json().sections).toMatchObject({ chamados: true });
  for (const c of [lucas, ana]) {
    const r = await c.get('/gestao-mobile/bootstrap');
    expect(r.statusCode).toBe(403);
    expect(r.body).not.toMatch(/sections|tenant/);
    expect((await c.get(`/gestao-mobile/chamados/${queueId}`)).statusCode).toBe(403);
    expect((await c.post(`/gestao-mobile/chamados/${queueId}/acompanhamentos`, { text: 'oi oi oi', isPrivate: false, idempotencyKey: randomUUID() })).statusCode).toBe(403);
  }
});

it('chamado: id de outro tenant ou inexistente dá 404; nota privada some para quem não é da equipe', async () => {
  expect((await carlos.get(`/gestao-mobile/chamados/${randomUUID()}`)).statusCode).toBe(404);
  // Carlos vê a fila inteira (Gestão), mas não é da equipe: lê só o que é público
  const d = ok(await carlos.get(`/gestao-mobile/chamados/${queueId}`)).json();
  expect(d).toMatchObject({ glpiId, canReply: true, canPrivate: false, timeline: { state: 'available' } });
  expect(JSON.stringify(d)).not.toMatch(/Anotação interna/);
  expect(JSON.stringify(d)).not.toMatch(/token|secret|password/i);
  expect(d.timeline.items.some((e: { text: string }) => /verificando o circuito/.test(e.text))).toBe(true);
  expect((await carlos.post(`/gestao-mobile/chamados/${queueId}/acompanhamentos`, { text: 'Nota da gestão', isPrivate: true, idempotencyKey: randomUUID() })).statusCode).toBe(403);
  // entrando no grupo NOC no GLPI, passa a ver e escrever nota privada
  await ctx.db.update(s.users).set({ glpiGroupIds: [11], glpiGroupNames: ['NOC'] }).where(eq(s.users.id, carlos.me.user.id));
  const d2 = ok(await carlos.get(`/gestao-mobile/chamados/${queueId}`)).json();
  expect(d2.canPrivate).toBe(true);
  expect(JSON.stringify(d2)).toMatch(/Anotação interna/);
});

it('resposta: confirmada no GLPI, mesma chave não duplica, erro do GLPI não vira sucesso; auditoria sem o texto', async () => {
  const key = randomUUID();
  const before = glpi.tickets.get(glpiId)!.timeline.length;
  const r1 = ok(await carlos.post(`/gestao-mobile/chamados/${queueId}/acompanhamentos`, { text: 'Gestão acompanhando: prioridade alta.', isPrivate: false, idempotencyKey: key }), 201).json();
  expect(r1).toMatchObject({ status: 'confirmado', duplicate: false });
  const r2 = ok(await carlos.post(`/gestao-mobile/chamados/${queueId}/acompanhamentos`, { text: 'Gestão acompanhando: prioridade alta.', isPrivate: false, idempotencyKey: key })).json();
  expect(r2).toMatchObject({ status: 'confirmado', duplicate: true });
  expect(glpi.tickets.get(glpiId)!.timeline.length).toBe(before + 1);
  // a chave é da pessoa e do chamado: reaproveitá-la em outro chamado é recusado
  await ctx.db.update(s.glpiQueueTickets).set({ groupIds: [11] }).where(eq(s.glpiQueueTickets.id, otherId));
  expect((await carlos.post(`/gestao-mobile/chamados/${otherId}/acompanhamentos`, { text: 'Reaproveitando a chave', isPrivate: false, idempotencyKey: key })).statusCode).toBe(422);

  glpi.failNext(400);
  const bad = await carlos.post(`/gestao-mobile/chamados/${queueId}/acompanhamentos`, { text: 'Esta vai falhar no GLPI.', isPrivate: false, idempotencyKey: randomUUID() });
  expect(bad.statusCode).toBe(502);
  const rows = await ctx.db.select({ status: s.mobileGlpiActions.status }).from(s.mobileGlpiActions).where(and(eq(s.mobileGlpiActions.tenantId, tenantId), eq(s.mobileGlpiActions.queueTicketId, queueId)));
  expect(rows.map((x) => x.status).sort()).toEqual(['confirmado', 'falhou']);
  const logs = await ctx.db.execute<{ metadata: unknown }>(sql`select metadata from audit_logs where action = 'glpi.queue_followup' and entity_id = ${queueId}`);
  expect(logs.rows.length).toBeGreaterThanOrEqual(2);
  expect(JSON.stringify(logs.rows)).not.toMatch(/prioridade alta/);
  expect(JSON.stringify(logs.rows)).toMatch(/gestao-mobile/);
});

it('flag: Governança desliga o RevOps Gestão para a empresa sem mexer nos perfis, e religa', async () => {
  const mod = (ok(await carlos.get('/admin/modules')).json().modules ?? ok(await carlos.get('/admin/modules')).json().items) as { key: string; enabled: boolean; mode: string; disabledFeatures: string[] }[];
  const gt = mod.find((m) => m.key === 'gestao_time')!;
  const cfg = { enabled: gt.enabled, mode: gt.mode, disabledFeatures: gt.disabledFeatures };
  ok(await carlos.put('/admin/modules/gestao_time', { ...cfg, disabledFeatures: [...cfg.disabledFeatures, 'gestao_time.mobile'], note: 'Teste: pausa do RevOps Gestão no celular' }));
  const c2 = await login(ctx.app, 'carlos@yepnet.test');
  expect(ok(await c2.get('/me')).json().mobile).toEqual({ eligible: false });
  expect((await c2.get('/gestao-mobile/bootstrap')).statusCode).toBe(403);
  ok(await carlos.put('/admin/modules/gestao_time', { ...cfg, note: 'Teste: religa o RevOps Gestão no celular' }));
  expect(ok(await (await login(ctx.app, 'carlos@yepnet.test')).get('/me')).json().mobile).toEqual({ eligible: true });
});
