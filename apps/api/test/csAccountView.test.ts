/**
 * Conta no Sucesso do Cliente (06/12/2026): jornada previsível desde a entrada do contrato, apresentação do andamento e da
 * saúde de cada contrato e da conta, e a revisão do IPC e da Classe Estratégica a cada 180 dias.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { contractSignals, worstTone } from '@isp/domain';
import { login, makeApp, type Client } from './helpers';
import { csConfigOf, scheduleIpcReviews } from '../src/services/cs';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, lucas: Client;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const today = new Date().toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const stamp = Date.now().toString(36);
let contactId = '', contractId = '';

beforeAll(async () => {
  ctx = await makeApp();
  [carlos, lucas] = (await Promise.all(['carlos', 'lucas'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client];
});
afterAll(async () => ctx.close());

describe('sinais do contrato (regra pura)', () => {
  it('prazo, jornada, consumo e tarefas; dado ausente não vira sinal', () => {
    const s = contractSignals({ daysToEnd: 60, endAt: '2027-02-01', journey: { late: 2, total: 10, done: 3 }, consumption: { share: 0.8, elapsedShare: 0.5, exhaustAt: null }, tasks: { open: 2, late: 0 } });
    expect(s.map((x) => [x.key, x.tone])).toEqual([['prazo', 'atencao'], ['jornada', 'risco'], ['consumo', 'atencao'], ['tarefas', 'ok']]);
    expect(worstTone(s)).toBe('risco');
    const none = contractSignals({ daysToEnd: null, endAt: null, journey: { late: 0, total: 5, done: 5 }, consumption: null, tasks: { open: 0, late: 0 } });
    expect(none.map((x) => x.key)).toEqual(['jornada']);
    expect(worstTone([])).toBeNull();
    expect(contractSignals({ daysToEnd: 400, endAt: '2028-01-01', journey: null, consumption: null, tasks: { open: 0, late: 0 } }).find((x) => x.key === 'jornada')!.tone).toBe('atencao');
  });
});

describe('jornada previsível e apresentação da conta', () => {
  it('contrato validado: a conta entra no funil e a jornada já nasce, com os marcos datados', async () => {
    const plan = (await carlos.get('/meta/lookups')).json().plans[0];
    const o = ok(await lucas.post('/opportunities', { newContact: { name: `Clínica Previsível ${stamp}`, segment: 'empresarial' }, planId: plan.id, cableMeters: 50, saleType: 'ativa' }), 201).json();
    contactId = o.contactId;
    ok(await carlos.post(`/opportunities/${o.id}/transition`, { toStage: 'ganha', confirm: true, rowVersion: (await carlos.get(`/opportunities/${o.id}`)).json().rowVersion }));
    contractId = ok(await carlos.post('/contracts', { opportunityId: o.id, billingType: 'recorrente', commercialOwnerId: lucas.me.user.id, version: { number: `PV-${stamp}`, object: 'Link dedicado fictício', signedAt: addDays(today, -40), startAt: addDays(today, -40), termMonths: 12, monthlyCents: 500_000, items: [{ planId: null, description: 'Link 500 Mbps', qty: 1, unitCents: 500_000 }] } }), 201).json().id;
    ok(await carlos.post(`/contracts/${contractId}/validate`));
    const [card] = (await ctx.db.execute(sql`select o.stage from opportunities o join pipelines p on p.id = o.pipeline_id where p.key = 'sucesso_cliente' and o.contact_id = ${contactId} and o.deleted_at is null`)).rows as { stage: string }[];
    expect(card!.stage).toBe('analise_demanda');
    const js = ok(await carlos.get(`/cs/journeys?contractId=${contractId}`)).json().items;
    expect(js).toHaveLength(1);
    const j = ok(await carlos.get(`/cs/journeys/${js[0].id}`)).json();
    expect(j.milestones.length).toBeGreaterThan(5);
    expect(j.milestones.every((m: { plannedAt: string | null }) => !!m.plannedAt)).toBe(true);
  });

  it('apresentação: a conta no geral e cada contrato com vigência, jornada e sinais', async () => {
    const p = ok(await carlos.get(`/cs/accounts/${contactId}/presentation`)).json();
    expect(p.account).toMatchObject({ id: contactId, mrrCents: 500_000 });
    expect(p.account.card).toMatchObject({ stage: 'analise_demanda', macro: { name: 'Onboarding' } });
    const c = p.contracts.find((x: { id: string }) => x.id === contractId);
    expect(c).toMatchObject({ number: `PV-${stamp}`, billingType: 'recorrente' });
    expect(c.journey.total).toBeGreaterThan(5);
    expect(c.journey.phases.map((x: { phase: string }) => x.phase)).toContain('onboarding');
    // a jornada conta a partir da entrada no funil (hoje): nada atrasado ainda, e o próximo passo já tem data
    expect(c.journey.late).toBe(0);
    expect(c.journey.upcoming[0].plannedAt).toBeTruthy();
    expect(c.signals.find((x: { key: string }) => x.key === 'jornada').tone).toBe('ok');
    expect(c.signals.map((x: { key: string }) => x.key)).toEqual(expect.arrayContaining(['prazo', 'jornada']));
    expect(['ok', 'atencao', 'risco']).toContain(c.status);
    expect(p.account.status).toBe(c.status === 'risco' ? 'risco' : p.account.status);
  });

  it('revisão do IPC e da Classe Estratégica a cada 180 dias: uma tarefa por conta, com as duas coisas a conferir', async () => {
    const tenantId = ((await ctx.db.execute(sql`select tenant_id from contacts where id = ${contactId}`)).rows[0] as { tenant_id: string }).tenant_id;
    const { config } = await csConfigOf(ctx.db, tenantId);
    expect(config.ipcRevisionDays).toBe(180);
    await scheduleIpcReviews(ctx.db, tenantId, 180);
    await scheduleIpcReviews(ctx.db, tenantId, 180);
    const rows = (await ctx.db.execute(sql`select title, notes from activities where contact_id = ${contactId} and title like 'Revisão semestral do IPC%' and status not in ('concluida','cancelada')`)).rows as { title: string; notes: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.title).toMatch(/IPC e da Classe Estratégica/);
    expect(rows[0]!.notes).toMatch(/Classe Estratégica/);
  });
});
