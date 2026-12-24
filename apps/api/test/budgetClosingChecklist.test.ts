/** Fase 5: checklist calculado bloqueia o fechamento; cada fechamento vira versão; reabrir anota e não apaga. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, dir: Client, ger: Client, t: string, acc: string, A: string, pending: string;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const stamp = Date.now().toString(36), month = '2036-02';
const go = (c: Client, to: string, reason?: string) => c.post(`/budget/closings/${month}/transition`, { to, reason });

beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); t = carlos.me.tenant.id;
  const mk = async (n: string, profile: string, extra: object = {}) => { const email = `ck-${n}-${stamp}@yepnet.test`, u = ok(await carlos.post('/admin/users', { name: `${n} ${stamp}`, email, profile, ...extra }), 201).json(); return login(ctx.app, email, u.temporaryPassword); };
  dir = await mk('dir', 'diretoria', { sectorRole: 'diretoria' }); ger = await mk('ger', 'gerencia', { sectorRole: 'gestao' });
  const code = stamp.slice(-4).toUpperCase(); acc = (await ctx.db.insert(s.budgetAccounts).values({ tenantId: t, code: `ZK-${code}`, name: 'Checklist' }).returning())[0]!.id;
  A = (await ctx.db.insert(s.costCenters).values({ tenantId: t, code: `CK${code}`, name: 'Checklist A', ownerIds: [ger.me.user.id] }).returning())[0]!.id;
  await ctx.db.execute(sql`with p as (insert into budget_plans(tenant_id,cost_center_id,year,quarter,status) values (${t},${A},2036,1,'aprovado') returning id)
    insert into budget_lines(tenant_id,plan_id,cost_center_id,account_id,what,month,amount_cents,unit_cents,approved_cents,first_approved_cents,status,approval_state) select ${t},p.id,${A},${acc},'Aprovado',${month},100000,100000,100000,100000,'aprovado','aprovado' from p`);
  pending = (await ctx.db.execute(sql`insert into budget_lines(tenant_id,plan_id,cost_center_id,account_id,what,month,amount_cents,unit_cents,status,approval_state,approval_stage) select ${t}, id, ${A}, ${acc}, 'Esperando decisão', ${month}, 1000, 1000, 'em_aprovacao', 'enviado', 'diretoria' from budget_plans where cost_center_id = ${A} returning id`)).rows[0]!.id as string;
  // realizado igual ao aprovado: sem desvio
  await ctx.db.execute(sql`insert into budget_expenses(tenant_id,cost_center_id,account_id,occurred_on,description,amount_cents,finance_check,created_by) values (${t},${A},${acc},${month + '-05'},'Serviço fictício',100000,true,${ger.me.user.id})`);
});
afterAll(async () => { await ctx.close(); });

describe('checklist e versões do fechamento', () => {
  it('lançamento do mês sem decisão bloqueia; nada marcado à mão contorna', async () => {
    const c = ok(await ger.get(`/budget/closings/${month}`)).json();
    expect(c.checklist.find((x: { key: string }) => x.key === 'aprovacoes')).toMatchObject({ state: 'bloqueia', count: 1 });
    expect(c.checklist.find((x: { key: string }) => x.key === 'documentos')).toMatchObject({ state: 'aviso', count: 1 });
    ok(await go(ger, 'em_conferencia')); const r = await go(ger, 'aguardando_validacao'); expect(r.statusCode).toBe(422); expect(r.json().detail).toMatch(/esperando decisão/);
  });

  it('resolvido, fecha como versão 1; reabrir anota na versão; fechar de novo cria a versão 2 e a 1 fica', async () => {
    await ctx.db.execute(sql`update budget_lines set approval_state = 'rejeitado', status = 'recusado', decided_by = ${dir.me.user.id}, decided_at = now() where id = ${pending}`);
    ok(await go(ger, 'aguardando_validacao')); expect((await go(ger, 'fechado')).statusCode).toBe(403); ok(await go(dir, 'fechado'));
    let c = ok(await dir.get(`/budget/closings/${month}`)).json(); expect(c.versions).toHaveLength(1); expect(c.versions[0]).toMatchObject({ version: 1, reopenedAt: null });
    expect(c.checklist.find((x: { key: string }) => x.key === 'aprovacoes').state).toBe('ok');
    expect((await go(dir, 'reaberto', 'curto')).statusCode).toBe(422); ok(await go(dir, 'reaberto', 'Nota fiscal chegou depois do fechamento'));
    c = ok(await dir.get(`/budget/closings/${month}`)).json(); expect(c.versions[0]).toMatchObject({ version: 1, reopenReason: 'Nota fiscal chegou depois do fechamento' });
    ok(await go(ger, 'em_conferencia')); ok(await go(ger, 'aguardando_validacao')); ok(await go(dir, 'fechado'));
    c = ok(await dir.get(`/budget/closings/${month}`)).json(); expect(c.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    // a versão gravada não muda nem some, nem pelo banco
    await expect(ctx.db.execute(sql`update budget_closing_versions set snapshot = '{}'::jsonb where month = ${month} and tenant_id = ${t}`)).rejects.toThrow();
    await expect(ctx.db.execute(sql`delete from budget_closing_versions where month = ${month} and tenant_id = ${t}`)).rejects.toThrow();
  });
});
