/**
 * ADR-149: vincular chamado do GLPI (fila) e tarefa a oportunidades para saber quanto valem para a BK.
 * Só soma o que a pessoa vê; perdida não soma; quem não vê a oportunidade não vincula nem desvincula. Dados fictícios.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';
import * as s from '../src/db/schema';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, lucas: Client;
let tenantId = '', queueId = '', glpiId = 0;
let mine: { id: string; valueCents: number }, other: { id: string; valueCents: number }, lost: { id: string };
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };

beforeAll(async () => {
  ctx = await makeApp();
  [carlos, lucas] = (await Promise.all(['carlos', 'lucas'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client];
  tenantId = (await ctx.db.select({ t: s.users.tenantId }).from(s.users).where(eq(s.users.id, lucas.me.user.id)).limit(1))[0]!.t;
  const pick = async (email: string, stages: string[]) => {
    const [r] = await ctx.db.select({ id: s.opportunities.id, valueCents: s.opportunities.valueCents }).from(s.opportunities).innerJoin(s.users, eq(s.users.id, s.opportunities.ownerId))
      .where(and(eq(s.users.email, email), inArray(s.opportunities.stage, stages), isNull(s.opportunities.deletedAt), sql`${s.opportunities.valueCents} > 0`)).limit(1);
    return r as { id: string; valueCents: number };
  };
  mine = await pick('lucas@yepnet.test', ['novo_lead', 'diagnostico', 'negociacao', 'proposta']);
  // uma oportunidade aberta, com valor, que o Lucas (escopo próprio) não enxerga
  const cands = await ctx.db.select({ id: s.opportunities.id, valueCents: s.opportunities.valueCents }).from(s.opportunities)
    .where(and(eq(s.opportunities.tenantId, tenantId), isNull(s.opportunities.deletedAt), sql`${s.opportunities.ownerId} <> ${lucas.me.user.id}`, sql`${s.opportunities.valueCents} > 0`, inArray(s.opportunities.stage, ['novo_lead', 'diagnostico', 'negociacao', 'proposta'])));
  for (const c of cands) if ((await lucas.get(`/opportunities/${c.id}`)).statusCode !== 200) { other = c as { id: string; valueCents: number }; break; }
  expect(other, 'precisa de uma oportunidade fora do escopo do Lucas no seed').toBeTruthy();
  lost = await pick('lucas@yepnet.test', ['perdida']);
  glpiId = 900_000 + Math.floor(Math.random() * 90_000);
  [{ id: queueId }] = await ctx.db.insert(s.glpiQueueTickets).values({ tenantId, glpiId, title: 'Queda no link do cliente', entityId: 3, status: 2, openedAt: new Date(), requesterUserIds: [lucas.me.user.id] }).returning({ id: s.glpiQueueTickets.id }) as [{ id: string }];
});
afterAll(async () => {
  await ctx.db.execute(sql`delete from glpi_ticket_opportunities where glpi_id = ${glpiId}`);
  await ctx.db.execute(sql`delete from glpi_queue_tickets where id = ${queueId}`);
  await ctx.close();
});

it('chamado: vincula, soma o que está em jogo, não duplica, perdida não soma, desvincula', async () => {
  const r1 = ok(await lucas.post(`/chamados-fila/${queueId}/oportunidades`, { opportunityId: mine.id }), 201).json();
  expect(r1).toMatchObject({ count: 1, hidden: 0, valueCents: mine.valueCents });
  expect(r1.deals[0]).toMatchObject({ id: mine.id, lost: false });
  expect(r1.deals[0].stageLabel).not.toMatch(/_/);
  expect(ok(await lucas.post(`/chamados-fila/${queueId}/oportunidades`, { opportunityId: mine.id })).json().count).toBe(1);
  const r2 = ok(await lucas.post(`/chamados-fila/${queueId}/oportunidades`, { opportunityId: lost.id }), 201).json();
  expect(r2).toMatchObject({ count: 2, valueCents: mine.valueCents });
  ok(await lucas.del(`/chamados-fila/${queueId}/oportunidades/${lost.id}`));
  expect(ok(await lucas.get(`/chamados-fila/${queueId}/oportunidades`)).json().count).toBe(1);
  const logs = await ctx.db.execute(sql`select action from audit_logs where action like 'glpi.ticket_opportunity_%' and metadata->>'glpiId' = ${String(glpiId)}`);
  expect(logs.rows.length).toBe(3);
});

it('acesso: quem não vê a oportunidade não vincula nem vê o valor dela; chamado de fora dá 404', async () => {
  expect((await lucas.post(`/chamados-fila/${queueId}/oportunidades`, { opportunityId: other.id })).statusCode).toBe(422);
  ok(await carlos.post(`/chamados-fila/${queueId}/oportunidades`, { opportunityId: other.id }), 201);
  const forLucas = ok(await lucas.get(`/chamados-fila/${queueId}/oportunidades`)).json();
  expect(forLucas).toMatchObject({ count: 2, hidden: 1, valueCents: mine.valueCents });
  expect(JSON.stringify(forLucas)).not.toContain(other.id);
  expect(ok(await carlos.get(`/chamados-fila/${queueId}/oportunidades`)).json().valueCents).toBe(mine.valueCents + other.valueCents);
  expect((await lucas.del(`/chamados-fila/${queueId}/oportunidades/${other.id}`)).statusCode).toBe(404);
  const items = ok(await carlos.get(`/opportunities/${other.id}/chamados`)).json().items;
  expect(items).toEqual([expect.objectContaining({ glpiId, queueId, title: 'Queda no link do cliente' })]);
  expect((await lucas.get(`/chamados-fila/00000000-0000-4000-8000-000000000000/oportunidades`)).statusCode).toBe(404);
});

it('tarefa: mostra quanto vale; vincular oportunidade que a pessoa não vê é recusado', async () => {
  const id = ok(await lucas.post('/tasks', { title: 'Retornar ao cliente sobre a queda', opportunityId: mine.id }), 201).json().id;
  const t = ok(await lucas.get(`/tasks/${id}`)).json();
  expect(t.deal).toMatchObject({ count: 1, valueCents: mine.valueCents });
  expect((await lucas.patch(`/tasks/${id}`, { rowVersion: t.rowVersion, opportunityId: other.id })).statusCode).toBe(422);
  const t2 = ok(await lucas.get(`/tasks/${id}`)).json();
  ok(await lucas.patch(`/tasks/${id}`, { rowVersion: t2.rowVersion, opportunityId: null }));
  expect(ok(await lucas.get(`/tasks/${id}`)).json().deal).toBeNull();
});
