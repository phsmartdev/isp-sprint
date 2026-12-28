/** ABM fase 7: Painel do trimestre (estratégico, tático, operacional) com denominadores, "indisponível" e escopo. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';
import * as s from '../src/db/schema';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, lucas: Client;
const year = 2030 + Math.floor(Math.random() * 60);
let plan = '', a = '', b = '';
const ok = <R extends { statusCode: number; body: string }>(r: R, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); lucas = await login(ctx.app, 'lucas@yepnet.test');
  const t = carlos.me.tenant.id, owner = carlos.me.user.id;
  const mk = async (n: string) => (await ctx.db.insert(s.contacts).values({ tenantId: t, name: `PN${year} ${n}`, segment: 'empresarial', ownerId: owner, createdBy: owner }).returning({ id: s.contacts.id }))[0]!.id;
  a = await mk('A'); b = await mk('B');
  plan = ok(await carlos.post('/abm/plans', { year, quarter: 1, objective: 'Painel' }), 201).json().id;
  ok(await carlos.post(`/abm/plans/${plan}/accounts`, { contactIds: [a, b] }));
  const [pl] = await ctx.db.select({ id: s.pipelines.id }).from(s.pipelines).where(eq(s.pipelines.tenantId, t)).limit(1);
  const opp = (contactId: string, stage: string, value: number | null, extra: Partial<typeof s.opportunities.$inferInsert> = {}) =>
    ctx.db.insert(s.opportunities).values({ tenantId: t, contactId, ownerId: owner, title: `Op ${stage}`, pipelineId: pl!.id, stage, valueCents: value, ...extra } as typeof s.opportunities.$inferInsert);
  await opp(a, 'proposta', 50_000_00); await opp(b, 'qualificacao', null);
  await opp(a, 'ganha', 30_000_00, { wonAt: new Date(`${year}-02-10T12:00:00Z`) });
  await opp(b, 'ganha', 99_00, { wonAt: new Date(`${year - 1}-12-10T12:00:00Z`) }); // fora do período
  await opp(b, 'perdida', 10_000_00, { lostAt: new Date(`${year}-03-01T12:00:00Z`) });
  await ctx.db.insert(s.activities).values({ tenantId: t, type: 'reuniao', title: 'Reunião técnica', ownerId: owner, contactId: a, completedAt: new Date(`${year}-01-20T15:00:00Z`) } as typeof s.activities.$inferInsert);
});
afterAll(async () => { await ctx.close(); });

describe('painel ABM do trimestre', () => {
  it('estratégico: pipeline aberto, ganhos do período por tipo, taxa de ganho; receita indisponível (não zero)', async () => {
    const d = ok(await carlos.get(`/abm/plans/${plan}/panel`)).json();
    expect(d.period).toMatchObject({ from: `${year}-01-01`, to: `${year}-03-31` });
    expect(d.strategic.pipeline).toEqual({ count: 2, valueCents: 50_000_00, withoutValue: 1 });
    expect(d.strategic.won).toMatchObject({ count: 1, valueCents: 30_000_00, byKind: { aquisicao: { count: 1 }, expansao: { count: 0 } } });
    expect(d.strategic).toMatchObject({ lost: 1, winRate: 50, revenue: null });
    expect(d.strategic.notes.join(' ')).toMatch(/Receita realizada/);
  });
  it('tático e operacional: denominadores explícitos; sem plays, progresso indisponível', async () => {
    const d = ok(await carlos.get(`/abm/plans/${plan}/panel`)).json();
    expect(d.accounts).toBe(2);
    expect(d.tactical.engaged).toEqual({ count: 1, base: 2, pct: 50 });
    expect(d.tactical.coverage).toMatchObject({ expected: 8 });
    expect(d.tactical.meetings).toEqual({ count: 1, visits: 0 });
    expect(d.tactical.opportunities.count).toBeGreaterThanOrEqual(0);
    expect(d.operational.tasks).toEqual({ done: 0, total: 0, pct: null });
    expect(d.operational.pending).toBe(2); // sem score nem classe no CRM: ficam nas pendências
    expect(d.operational.byClass.sem_classe).toBe(2);
    expect(d.operational.results.successRate).toBeNull();
  });
  it('escopo: quem não vê as contas não recebe números delas; investimento só com permissão financeira', async () => {
    const d = ok(await lucas.get(`/abm/plans/${plan}/panel`)).json();
    expect(d.accounts + d.hiddenAccounts).toBe(2); // o nível de acesso em Contas decide (com Total, o time todo vê)
    if (d.hiddenAccounts === 2) expect(d.strategic.pipeline.count).toBe(0);
    expect(d.operational.investment).toBeNull();
    expect(d.you.finance).toBe(false);
  });
});
