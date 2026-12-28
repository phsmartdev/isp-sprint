/** ABM fase 4: resultado por conta com evidência, validação, avaliação (enviar, validar, devolver, reabrir) e resultados do trimestre. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';
import * as s from '../src/db/schema';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, lucas: Client;
const year = 2030 + Math.floor(Math.random() * 60);
let plan = '', qp = '', a = '', b = '';
const measurement = { objective: 'Demandas', kpi: 'Demandas qualificadas', unit: 'contas', source: 'CRM', rule: 'Demanda validada', scope: 'play', baseline: 0, baselineOn: '2026-12-01', target: 2, comparator: 'gte', windowEnd: '2026-12-20', partialRule: '', evidenceRequired: 'CRM', evidenceSources: ['crm'] };
beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); lucas = await login(ctx.app, 'lucas@yepnet.test');
  const t = carlos.me.tenant.id, owner = carlos.me.user.id;
  const mk = async (n: string) => (await ctx.db.insert(s.contacts).values({ tenantId: t, name: `EV${year} ${n}`, segment: 'governamental', nature: 'publica', ownerId: owner, createdBy: owner }).returning({ id: s.contacts.id }))[0]!.id;
  a = await mk('A'); b = await mk('B');
  plan = (await carlos.post('/abm/plans', { year, quarter: 1, objective: 'Avaliação' })).json().id;
  await carlos.post(`/abm/plans/${plan}/accounts`, { contactIds: [a, b] });
  const play = (await carlos.get(`/abm/plans/${plan}/plays/candidates`)).json().plays[0];
  qp = (await carlos.post(`/abm/plans/${plan}/plays`, { playId: play.id, title: 'Segurança', ownerId: owner, validatorId: owner, startOn: '2026-12-02', deadlineOn: '2026-12-20', contactIds: [a, b], measurement })).json().id;
  for (const to of ['revisao', 'aprovado', 'em_execucao']) { const d = (await carlos.get(`/abm/quarter-plays/${qp}`)).json(); const r = await carlos.post(`/abm/quarter-plays/${qp}/status`, { rowVersion: d.play.rowVersion, to }); expect(r.statusCode, r.body).toBe(200); }
});
afterAll(async () => { await ctx.close(); });
const ev = async () => (await carlos.get(`/abm/quarter-plays/${qp}/evaluation`)).json();

describe('avaliação da play do trimestre', () => {
  it('resultado informado não conta; validar exige evidência; ausência de dado não é zero', async () => {
    expect((await carlos.put(`/abm/quarter-plays/${qp}/results/${a}`, { value: 1.5 })).statusCode).toBe(422);
    expect((await carlos.put(`/abm/quarter-plays/${qp}/results/${a}`, { value: 1, engaged: true })).json().detail).toMatch(/como a conta se engajou/);
    expect((await carlos.put(`/abm/quarter-plays/${qp}/results/${a}`, { value: 1, engaged: true, engagementKind: 'reuniao' })).statusCode).toBe(200);
    let v = await ev(); expect(v.summary).toMatchObject({ realized: null, informed: 1, validated: 0 }); expect(v.suggestion.result).toBe('em_avaliacao');
    expect((await carlos.post(`/abm/quarter-plays/${qp}/results/${a}/review`, { action: 'validar' })).json().detail).toMatch(/evidência/);
    await carlos.put(`/abm/quarter-plays/${qp}/results/${a}`, { value: 1, engaged: true, engagementKind: 'reuniao', evidenceSource: 'crm', evidenceRef: 'Atividade 123' });
    expect((await lucas.post(`/abm/quarter-plays/${qp}/results/${a}/review`, { action: 'validar' })).statusCode).toBe(403);
    expect((await carlos.post(`/abm/quarter-plays/${qp}/results/${a}/review`, { action: 'validar' })).statusCode).toBe(200);
    v = await ev(); expect(v.summary).toMatchObject({ realized: 1, engaged: 1, validated: 1 });
  });
  it('enviar só depois da execução (ou com meta já comprovada); janela encerrada com 1 de 2 = parcial', async () => {
    const body = { learnings: 'Secretarias responderam melhor a convite institucional', reason: 'Uma demanda validada, a segunda ficou para o próximo trimestre', recommendation: 'aprimorar' };
    expect((await carlos.post(`/abm/quarter-plays/${qp}/evaluation/submit`, body)).json().detail).toMatch(/depois da execução/);
    // conclui a execução: cancela as tarefas abertas pelo banco e conclui a play
    const runs = (await ctx.db.select({ id: s.abmPlayRuns.id }).from(s.abmPlayRuns).where(eq(s.abmPlayRuns.quarterPlayId, qp))).map((r) => r.id);
    const acts = (await ctx.db.select({ id: s.abmPlayRunSteps.activityId }).from(s.abmPlayRunSteps).where(inArray(s.abmPlayRunSteps.runId, runs))).map((x) => x.id);
    await ctx.db.update(s.activities).set({ status: 'concluida', completedAt: new Date() }).where(inArray(s.activities.id, acts));
    const d = (await carlos.get(`/abm/quarter-plays/${qp}`)).json();
    expect((await carlos.post(`/abm/quarter-plays/${qp}/status`, { rowVersion: d.play.rowVersion, to: 'concluido' })).statusCode).toBe(200);
    const r = await carlos.post(`/abm/quarter-plays/${qp}/evaluation/submit`, body); expect(r.statusCode, r.body).toBe(200);
    expect(r.json().result).toBe('parcial');
    expect((await carlos.post(`/abm/quarter-plays/${qp}/evaluation/submit`, body)).json().detail).toMatch(/aguardando validação/);
  });
  it('devolver exige motivo; validar fecha; reabrir cria nova versão; resultados do trimestre', async () => {
    expect((await carlos.post(`/abm/quarter-plays/${qp}/evaluation/decide`, { action: 'devolver' })).statusCode).toBe(422);
    expect((await carlos.post(`/abm/quarter-plays/${qp}/evaluation/decide`, { action: 'devolver', reason: 'Falta anexar a ata' })).statusCode).toBe(200);
    expect((await ev()).evaluation.status).toBe('devolvida');
    await carlos.post(`/abm/quarter-plays/${qp}/evaluation/submit`, { learnings: 'Ata anexada no CRM', reason: 'Uma demanda validada', recommendation: 'aprimorar' });
    expect((await carlos.post(`/abm/quarter-plays/${qp}/evaluation/decide`, { action: 'validar' })).statusCode).toBe(200);
    const res = (await carlos.get(`/abm/plans/${plan}/results`)).json();
    expect(res.totals).toMatchObject({ partial: 1, evaluated: 1, successRate: 0, evolvedAccounts: 1, targetAccounts: 2, evolutionRate: 50 });
    expect(res.notAvailable.length).toBeGreaterThan(0);
    expect((await lucas.post(`/abm/quarter-plays/${qp}/evaluation/reopen`, { reason: 'Correção' })).statusCode).toBe(403);
    const ro = await carlos.post(`/abm/quarter-plays/${qp}/evaluation/reopen`, { reason: 'Nova evidência da segunda demanda' }); expect(ro.json().version).toBe(2);
    const v = await ev(); expect(v.evaluation).toMatchObject({ version: 2, status: 'rascunho' });
    // enquanto a versão 2 não é validada, o trimestre segue com a versão 1
    expect((await carlos.get(`/abm/plans/${plan}/results`)).json().totals.partial).toBe(1);
  });
});
