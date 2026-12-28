/** ABM fase 3: play do trimestre — rascunho, medição, aprovação pela gestão, início com tarefas por conta, andamento, conclusão e cancelamento. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';
import * as s from '../src/db/schema';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, lucas: Client;
const year = 2030 + Math.floor(Math.random() * 60);
let plan = '', a = '', b = '', outside = '';
const measurement = { objective: 'Gerar demandas qualificadas em segurança pública', kpi: 'Demandas qualificadas', unit: 'contas', source: 'CRM', rule: 'Contas com demanda validada pelo Comercial', scope: 'play', baseline: 0, baselineOn: '2027-01-02', target: 2, comparator: 'gte', windowEnd: '2027-03-31', partialRule: 'Acima de 0 e abaixo de 2', evidenceRequired: 'Registro da reunião qualificada no CRM', evidenceSources: ['crm'] };
beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); lucas = await login(ctx.app, 'lucas@yepnet.test');
  const t = carlos.me.tenant.id, owner = carlos.me.user.id;
  const mk = async (n: string) => (await ctx.db.insert(s.contacts).values({ tenantId: t, name: `QP${year} ${n}`, segment: 'governamental', nature: 'publica', ownerId: owner, createdBy: owner }).returning({ id: s.contacts.id }))[0]!.id;
  a = await mk('Prefeitura A'); b = await mk('Prefeitura B'); outside = await mk('Fora do plano');
  plan = (await carlos.post('/abm/plans', { year, quarter: 1, objective: 'Plays do trimestre' })).json().id;
  await carlos.post(`/abm/plans/${plan}/accounts`, { contactIds: [a, b] });
});
afterAll(async () => { await ctx.close(); });

describe('play do trimestre', () => {
  let qp = '', steps = 0;
  const detail = async () => (await carlos.get(`/abm/quarter-plays/${qp}`)).json();
  it('candidatas são só as contas do trimestre; a play não aceita conta de fora', async () => {
    const c = (await carlos.get(`/abm/plans/${plan}/plays/candidates`)).json();
    expect(c.accounts.map((x: { contactId: string }) => x.contactId).sort()).toEqual([a, b].sort());
    const play = c.plays[0]; steps = play.steps.length;
    expect((await carlos.post(`/abm/plans/${plan}/plays`, { playId: play.id, title: 'Segurança pública Q1', contactIds: [a, outside], measurement })).statusCode).toBe(422);
    const r = await carlos.post(`/abm/plans/${plan}/plays`, { playId: play.id, title: 'Segurança pública Q1', market: 'B2G', contactIds: [a, b], measurement: { ...measurement, target: 0 } });
    expect(r.statusCode, r.body).toBe(201); qp = r.json().id;
  });
  it('revisão exige dono, validador, prazo e medição válida; a simulação mostra as tarefas', async () => {
    let d = await detail();
    expect((await carlos.post(`/abm/quarter-plays/${qp}/status`, { rowVersion: d.play.rowVersion, to: 'revisao' })).json().detail).toMatch(/dono/);
    const r = await carlos.patch(`/abm/quarter-plays/${qp}`, { rowVersion: d.play.rowVersion, title: 'Segurança pública Q1', market: 'B2G', ownerId: carlos.me.user.id, validatorId: carlos.me.user.id, startOn: '2027-01-05', deadlineOn: '2027-03-31', contactIds: [a, b], measurement: { ...measurement, target: 0 } });
    expect(r.statusCode, r.body).toBe(200);
    d = await detail();
    expect(d.simulation).toMatchObject({ tasks: steps * 2, perAccount: steps });
    expect((await carlos.post(`/abm/quarter-plays/${qp}/status`, { rowVersion: d.play.rowVersion, to: 'revisao' })).json().detail).toBe('A meta precisa ser maior que a linha de base.');
    await carlos.patch(`/abm/quarter-plays/${qp}`, { rowVersion: d.play.rowVersion, title: 'Segurança pública Q1', market: 'B2G', ownerId: carlos.me.user.id, validatorId: carlos.me.user.id, startOn: '2027-01-05', deadlineOn: '2027-03-31', contactIds: [a, b], measurement });
    d = await detail();
    expect((await carlos.post(`/abm/quarter-plays/${qp}/status`, { rowVersion: d.play.rowVersion, to: 'revisao' })).statusCode).toBe(200);
  });
  it('só a gestão aprova; aprovada não edita; iniciar cria as tarefas por conta', async () => {
    let d = await detail();
    expect((await lucas.post(`/abm/quarter-plays/${qp}/status`, { rowVersion: d.play.rowVersion, to: 'aprovado' })).statusCode).toBe(403);
    expect((await carlos.post(`/abm/quarter-plays/${qp}/status`, { rowVersion: d.play.rowVersion, to: 'aprovado' })).statusCode).toBe(200);
    d = await detail();
    expect(d.you.edit).toBe(false);
    expect((await carlos.patch(`/abm/quarter-plays/${qp}`, { rowVersion: d.play.rowVersion, title: 'x mudou', contactIds: [a], measurement })).statusCode).toBe(422);
    const r = await carlos.post(`/abm/quarter-plays/${qp}/status`, { rowVersion: d.play.rowVersion, to: 'em_execucao' }); expect(r.statusCode, r.body).toBe(200);
    d = await detail();
    expect(d.progress).toMatchObject({ base: steps * 2, done: 0, pct: 0 });
    expect(d.accounts.every((x: { runId: string | null }) => x.runId)).toBe(true);
    // contas fora do ABM entram no programa como selecionadas (sem cadastro novo no CRM)
    const abm = await ctx.db.select().from(s.abmAccounts).where(inArray(s.abmAccounts.contactId, [a, b]));
    expect(abm.map((x) => x.status)).toEqual(['selecionada', 'selecionada']);
    // conta com play em andamento não sai do plano
    expect((await carlos.post(`/abm/plans/${plan}/accounts/${a}/remove`, { reason: 'Teste de bloqueio' })).statusCode).toBe(422);
  });
  it('andamento lido das tarefas; concluir só sem ações em aberto; cancelar fecha as tarefas', async () => {
    const runIds = (await detail()).accounts.map((x: { runId: string }) => x.runId);
    const acts = await ctx.db.select({ id: s.abmPlayRunSteps.activityId }).from(s.abmPlayRunSteps).where(inArray(s.abmPlayRunSteps.runId, runIds));
    await ctx.db.update(s.activities).set({ status: 'concluida', completedAt: new Date() }).where(eq(s.activities.id, acts[0]!.id));
    let d = await detail();
    expect(d.progress).toMatchObject({ done: 1, base: steps * 2 });
    expect((await carlos.post(`/abm/quarter-plays/${qp}/status`, { rowVersion: d.play.rowVersion, to: 'concluido' })).json().detail).toMatch(/em aberto/);
    expect((await carlos.post(`/abm/quarter-plays/${qp}/status`, { rowVersion: d.play.rowVersion, to: 'pausado' })).json().detail).toBe('Informe o motivo.');
    expect((await carlos.post(`/abm/quarter-plays/${qp}/status`, { rowVersion: d.play.rowVersion, to: 'cancelado', reason: 'Secretaria trocou de gestão' })).statusCode).toBe(200);
    d = await detail();
    expect(d.play.status).toBe('cancelado'); expect(d.progress).toMatchObject({ done: 1, base: 1 });
    const runs = await ctx.db.select({ st: s.abmPlayRuns.status }).from(s.abmPlayRuns).where(and(eq(s.abmPlayRuns.quarterPlayId, qp)));
    expect(runs.every((r) => r.st === 'cancelado')).toBe(true);
    expect(d.events.map((e: { type: string }) => e.type)).toEqual(expect.arrayContaining(['play:criada', 'play:status:aprovado', 'play:status:em_execucao', 'play:status:cancelado']));
    const list = (await carlos.get(`/abm/plans/${plan}/plays?status=cancelado`)).json();
    expect(list.items.map((x: { id: string }) => x.id)).toContain(qp);
    expect((await ctx.db.execute(sql`select 1 from abm_quarter_play_accounts where quarter_play_id = ${qp}`)).rows.length).toBe(2);
  });
});
