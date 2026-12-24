/** Fase 5: automações diárias — decisão atrasada (e escalada), desvio sem justificativa e contrato a vencer; sem repetir no mesmo dia. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { runBudgetAutomations } from '../src/services/budgetAutomations';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, dir: Client, ger: Client, sup: Client, t: string, acc: string, A: string;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const stamp = Date.now().toString(36), today = '2037-03-03';
const notes = async (uid: string, event: string) => (await ctx.db.execute<{ title: string; dedupe_key: string }>(sql`select title, dedupe_key from user_notifications where user_id = ${uid} and event = ${event} and tenant_id = ${t}`)).rows;

beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); t = carlos.me.tenant.id;
  const mk = async (n: string, profile: string, extra: object = {}) => { const email = `au-${n}-${stamp}@yepnet.test`, u = ok(await carlos.post('/admin/users', { name: `${n} ${stamp}`, email, profile, ...extra }), 201).json(); return login(ctx.app, email, u.temporaryPassword); };
  dir = await mk('dir', 'diretoria', { sectorRole: 'diretoria' }); ger = await mk('ger', 'gerencia', { sectorRole: 'gestao' }); sup = await mk('sup', 'gerencia', { sectorRole: 'gestao' });
  const code = stamp.slice(-4).toUpperCase(); acc = (await ctx.db.insert(s.budgetAccounts).values({ tenantId: t, code: `ZU-${code}`, name: 'Automações' }).returning())[0]!.id;
  A = (await ctx.db.insert(s.costCenters).values({ tenantId: t, code: `AU${code}`, name: 'Automações A', ownerIds: [ger.me.user.id] }).returning())[0]!.id;
  // decisão parada há 10 dias, pedida pela Gestão; desvio de fevereiro sem justificativa; contrato que vence em 10 dias
  await ctx.db.execute(sql`with p as (insert into budget_plans(tenant_id,cost_center_id,year,quarter,status) values (${t},${A},2037,1,'aprovado') returning id)
    insert into budget_lines(tenant_id,plan_id,cost_center_id,account_id,what,month,amount_cents,unit_cents,approved_cents,first_approved_cents,status,approval_state) select ${t},p.id,${A},${acc},'Aprovado','2037-02',100000,100000,100000,100000,'aprovado','aprovado' from p`);
  await ctx.db.execute(sql`insert into budget_lines(tenant_id,plan_id,cost_center_id,account_id,what,month,amount_cents,unit_cents,status,approval_state,approval_stage,created_by,updated_at) select ${t}, id, ${A}, ${acc}, 'Parado', '2037-03', 1000, 1000, 'em_aprovacao', 'enviado', 'diretoria', ${ger.me.user.id}, '2037-02-20' from budget_plans where cost_center_id = ${A}`);
  await ctx.db.execute(sql`insert into budget_expenses(tenant_id,cost_center_id,account_id,occurred_on,description,amount_cents,finance_check) values (${t},${A},${acc},'2037-02-10','Muito acima',300000,true)`);
  await ctx.db.execute(sql`insert into resource_contracts(tenant_id,kind,cost_center_id,name,amount_cents,start_on,end_on,owner_id) values (${t},'contrato',${A},${'Contrato fictício ' + stamp},5000,'2036-03-13','2037-03-13',${sup.me.user.id})`);
});
afterAll(async () => { await ctx.close(); });

describe('automações diárias do orçamento', () => {
  it('avisa quem decide (nunca quem pediu), escala à Diretoria, cobra a justificativa e a renovação; no mesmo dia não repete', async () => {
    const first = await runBudgetAutomations(ctx.db, t, today);
    expect(first.atrasadas).toBeGreaterThan(0); expect(first.escaladas).toBeGreaterThan(0); expect(first.desvios).toBeGreaterThan(0); expect(first.renovacoes).toBeGreaterThan(0);
    expect((await notes(dir.me.user.id, 'aprovacao_atrasada'))[0]).toMatchObject({ dedupe_key: `orc:atraso:${today}` });
    expect(await notes(ger.me.user.id, 'aprovacao_atrasada')).toHaveLength(0);
    expect((await notes(ger.me.user.id, 'desvio_sem_justificativa'))[0]!.title).toMatch(/Automações A: 1 desvio de 02\/2037 sem justificativa/);
    expect((await notes(sup.me.user.id, 'contrato_a_vencer'))[0]!.title).toMatch(/vence em 13\/03\/2037/);
    expect((await notes(dir.me.user.id, 'aprovacao_atrasada'))[0]!.title).not.toMatch(/R\$/);
    const again = await runBudgetAutomations(ctx.db, t, today); expect(again).toEqual({ atrasadas: 0, escaladas: 0, desvios: 0, renovacoes: 0 });
    // resolvido, para de avisar
    await ctx.db.execute(sql`update budget_lines set approval_state = 'aprovado', status = 'aprovado' where cost_center_id = ${A} and what = 'Parado'`);
    // (outros testes deixam decisões antigas no mesmo banco: confere que a resolvida saiu da conta de quem decide)
    const count = async (day: string) => Number(/^(\d+)/.exec((await notes(dir.me.user.id, 'aprovacao_atrasada')).find((n) => n.dedupe_key === `orc:atraso:${day}`)?.title ?? '0')?.[1] ?? 1);
    const before = (await notes(dir.me.user.id, 'aprovacao_atrasada'))[0]!.title.startsWith('1 decisão') ? 1 : await count(today);
    await runBudgetAutomations(ctx.db, t, '2037-03-04'); expect(before - (await count('2037-03-04'))).toBe(1);
  });
});
