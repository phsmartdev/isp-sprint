/** Entidade do GLPI na conta e no contrato; chamados por entidade na conta, no contrato e na carteira do CS; trabalho do CSM no período. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';
import * as s from '../src/db/schema';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, lucas: Client;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const today = new Date().toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const base = 700_000 + Math.floor(Math.random() * 100_000) * 10; // entidades e chamados fictícios, únicos por execução
let contactId = '', contractId = '', csmId = '', linkA = '';

beforeAll(async () => {
  ctx = await makeApp();
  [carlos, lucas] = (await Promise.all(['carlos', 'lucas'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client];
  csmId = carlos.me.user.id;
  const plan = (await carlos.get('/meta/lookups')).json().plans[0];
  const o = ok(await lucas.post('/opportunities', { newContact: { name: `Clínica GLPI ${base}`, segment: 'empresarial' }, planId: plan.id, cableMeters: 50, saleType: 'ativa' }), 201).json();
  contactId = o.contactId;
  ok(await carlos.post(`/opportunities/${o.id}/transition`, { toStage: 'ganha', confirm: true, rowVersion: (await carlos.get(`/opportunities/${o.id}`)).json().rowVersion }));
  contractId = ok(await carlos.post('/contracts', { opportunityId: o.id, billingType: 'recorrente', commercialOwnerId: lucas.me.user.id, version: { number: `GL-${base}`, object: 'Conectividade fictícia', signedAt: addDays(today, -200), startAt: addDays(today, -200), termMonths: 24, monthlyCents: 500_000, items: [{ planId: null, description: 'Link 500 Mbps', qty: 1, unitCents: 500_000 }] } }), 201).json().id;
  ok(await carlos.post(`/contracts/${contractId}/validate`));
  ok(await carlos.patch(`/cs/accounts/${contactId}`, { csmId, justification: 'Teste da entidade do GLPI' }));
});
afterAll(async () => { await ctx.close(); });

describe('entidade do GLPI na conta e no contrato', () => {
  it('vincula à conta (sem repetir) e ao contrato (uma por contrato); o vínculo fica mesmo se o GLPI não responder', async () => {
    const r = ok(await carlos.post(`/contacts/${contactId}/glpi-entities`, { entityId: base + 1, entityName: 'Clínica > Matriz' }), 201).json();
    linkA = r.id;
    expect((await carlos.post(`/contacts/${contactId}/glpi-entities`, { entityId: base + 1 })).json().detail).toMatch(/já está vinculada/);
    ok(await carlos.post(`/contacts/${contactId}/glpi-entities`, { entityId: base + 2, entityName: 'Clínica > Filial', contractId }), 201);
    ok(await carlos.post(`/contacts/${contactId}/glpi-entities`, { entityId: base + 3, entityName: 'Clínica > Filial nova', contractId }), 201);
    const v = ok(await carlos.get(`/contacts/${contactId}/glpi-entities`)).json();
    expect(v.links.map((l: { entityId: number }) => l.entityId).sort()).toEqual([base + 1, base + 3]);
    expect(v.links.find((l: { contractId: string | null }) => l.contractId)).toMatchObject({ contractId, entityName: 'Clínica > Filial nova' });
    // contrato de outra conta não aceita
    expect((await carlos.post(`/contacts/${contactId}/glpi-entities`, { entityId: base + 4, contractId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(422);
  });

  it('chamados por entidade: conta vê todos; contrato vê o da sua entidade; resumo sem dado não vira zero', async () => {
    const t = carlos.me.tenant.id, now = Date.now(), d = (n: number) => new Date(now + n * 86_400_000);
    await ctx.db.insert(s.glpiEntityTickets).values([
      { tenantId: t, glpiId: base + 11, entityId: base + 1, entityName: 'Clínica > Matriz', title: 'Sem internet no 2º andar', status: 2, openedAt: d(-5), dueSolveAt: d(-1) },
      { tenantId: t, glpiId: base + 12, entityId: base + 1, entityName: 'Clínica > Matriz', title: 'Troca de roteador', status: 1, openedAt: d(-1), dueSolveAt: d(3) },
      { tenantId: t, glpiId: base + 13, entityId: base + 1, entityName: 'Clínica > Matriz', title: 'Lentidão', status: 5, openedAt: d(-3), solvedAt: d(-2) },
      { tenantId: t, glpiId: base + 14, entityId: base + 3, entityName: 'Clínica > Filial nova', title: 'Ativação do link', status: 4, openedAt: d(-2) },
    ]);
    const from = addDays(today, -10);
    const acc = ok(await carlos.get(`/contacts/${contactId}/glpi-entities?from=${from}&to=${today}`)).json();
    expect(acc.summary).toMatchObject({ open: 3, overdue: 1, openedInPeriod: 4, solvedInPeriod: 1, avgSolveHours: 24 });
    expect(acc.tickets).toHaveLength(4);
    const ct = ok(await carlos.get(`/contacts/${contactId}/glpi-entities?contractId=${contractId}`)).json();
    expect(ct.scope).toMatchObject({ entityIds: [base + 3], usingAccountEntities: false });
    expect(ct.tickets.map((x: { glpiId: number }) => x.glpiId)).toEqual([base + 14]);
    expect(ct.summary.avgSolveHours).toBeNull();
  });

  it('a carteira do CS mostra os chamados abertos da conta', async () => {
    const p = ok(await carlos.get(`/cs/portfolio?csmId=${csmId}`)).json();
    const a = p.accounts.find((x: { contactId: string }) => x.contactId === contactId);
    expect(a.tickets).toEqual({ open: 3, overdue: 1, linked: true });
    expect(p.totals.glpi.open).toBeGreaterThanOrEqual(3);
  });

  it('desvincular tira a entidade (os chamados lidos continuam no banco)', async () => {
    ok(await carlos.del(`/contacts/${contactId}/glpi-entities/${linkA}`));
    const v = ok(await carlos.get(`/contacts/${contactId}/glpi-entities`)).json();
    expect(v.links.map((l: { entityId: number }) => l.entityId)).toEqual([base + 3]);
    const left = await ctx.db.select({ id: s.glpiEntityTickets.id }).from(s.glpiEntityTickets).where(and(eq(s.glpiEntityTickets.tenantId, carlos.me.tenant.id), eq(s.glpiEntityTickets.entityId, base + 1)));
    expect(left).toHaveLength(3);
  });
});

describe('trabalho do CSM no período', () => {
  it('acompanhamentos por semana e tipo, contas atendidas, comparação com o período anterior', async () => {
    const t = carlos.me.tenant.id, from = addDays(today, -6);
    const at = (day: string) => new Date(`${day}T15:00:00Z`);
    await ctx.db.insert(s.activities).values([
      { tenantId: t, type: 'reuniao', title: 'Reunião de revisão', ownerId: csmId, contactId, completedAt: at(today), dueAt: at(today) },
      { tenantId: t, type: 'visita', title: 'Visita técnica', ownerId: csmId, contactId, completedAt: at(addDays(today, -2)), dueAt: at(addDays(today, -2)) },
      { tenantId: t, type: 'email', title: 'Envio do relatório', ownerId: csmId, contactId, completedAt: at(addDays(today, -3)), dueAt: at(addDays(today, -3)) },
      { tenantId: t, type: 'ligacao', title: 'Ligação do mês anterior', ownerId: csmId, contactId, completedAt: at(addDays(today, -9)), dueAt: at(addDays(today, -9)) },
    ] as (typeof s.activities.$inferInsert)[]);
    const w = ok(await carlos.get(`/cs/work?csmId=${csmId}&from=${from}&to=${today}`)).json();
    expect(w.scope).toBe('csm');
    expect(w.followUps.done).toBeGreaterThanOrEqual(3);
    expect(w.followUps.previous).toBeGreaterThanOrEqual(1);
    expect(w.accountsServed).toBeGreaterThanOrEqual(1);
    const sum = w.weeks.reduce((a: number, x: { visita: number; reuniao: number; ligacao: number; mensagem: number; outro: number }) => a + x.visita + x.reuniao + x.ligacao + x.mensagem + x.outro, 0);
    expect(sum).toBe(w.followUps.done);
    expect(w.recent.some((r: { kind: string; text: string }) => r.kind === 'reuniao' && r.text === 'Reunião de revisão')).toBe(true);
    expect(w.alertsResolved.avgDays === null || typeof w.alertsResolved.avgDays === 'number').toBe(true);
  });
});
