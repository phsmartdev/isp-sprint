/** Fase 4: central de aprovações (alçada e segregação), alertas do Guardião e conformidade com o que falta. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, dir: Client, ger: Client, sup: Client, t: string, acc: string, A: string, line: string;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const stamp = Date.now().toString(36), year = 2034, month = `${year}-02`;
const one = async <T,>(q: ReturnType<typeof sql>) => (await ctx.db.execute(q)).rows[0] as T;
const panel = async (c: Client) => ok(await c.get(`/budget/painel?year=${year}&quarter=1&costCenterId=${A}`)).json();

beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); t = carlos.me.tenant.id;
  const mk = async (n: string, profile: string, extra: object = {}) => { const email = `pn-${n}-${stamp}@yepnet.test`, u = ok(await carlos.post('/admin/users', { name: `${n} ${stamp}`, email, profile, ...extra }), 201).json(); return login(ctx.app, email, u.temporaryPassword); };
  const team = (await one<{ id: string }>(sql`insert into teams(tenant_id,name) values (${t},${'Time pn ' + stamp}) returning id`)).id;
  dir = await mk('dir', 'diretoria', { sectorRole: 'diretoria' }); ger = await mk('ger', 'gerencia', { sectorRole: 'gestao' }); sup = await mk('sup', 'supervisor', { teamIds: [team], leadTeamIds: [team] });
  const code = stamp.slice(-4).toUpperCase(); acc = (await ctx.db.insert(s.budgetAccounts).values({ tenantId: t, code: `ZP-${code}`, name: 'Painel' }).returning())[0]!.id;
  A = (await ctx.db.insert(s.costCenters).values({ tenantId: t, code: `PA${code}`, name: 'Painel A', ownerIds: [ger.me.user.id], executorIds: [sup.me.user.id] }).returning())[0]!.id;
  // aprovado: R$ 1.000; uma linha da Gestão esperando a Diretoria; despesas de R$ 1.200 (acima do aprovado)
  await ctx.db.execute(sql`with p as (insert into budget_plans(tenant_id,cost_center_id,year,quarter,status) values (${t},${A},${year},1,'aprovado') returning id)
    insert into budget_lines(tenant_id,plan_id,cost_center_id,account_id,what,month,amount_cents,unit_cents,approved_cents,first_approved_cents,status,approval_state) select ${t},p.id,${A},${acc},'Aprovado antigo',${month},100000,100000,100000,100000,'aprovado','aprovado' from p`);
  line = (await one<{ id: string }>(sql`insert into budget_lines(tenant_id,plan_id,cost_center_id,account_id,what,month,amount_cents,unit_cents,status,approval_state,approval_stage,created_by,code)
    select ${t}, id, ${A}, ${acc}, 'Licença fictícia', ${month}, 50000, 50000, 'em_aprovacao', 'enviado', 'diretoria', ${ger.me.user.id}, 'PN-1' from budget_plans where cost_center_id = ${A} returning id`)).id;
  await ctx.db.execute(sql`insert into budget_adjustments(tenant_id,cost_center_id,year,quarter,account_id,month,delta_cents,justification,status,kind,requested_by) values (${t},${A},${year},1,${acc},${month},20000,'Pedido fictício ao Guardião','pendente','guardiao',${ger.me.user.id})`);
  for (const [d, c] of [['Cabos fictícios', 60000], ['Cabos fictícios', 60000]] as const) await ctx.db.execute(sql`insert into budget_expenses(tenant_id,cost_center_id,account_id,occurred_on,description,amount_cents,finance_check,created_by) values (${t},${A},${acc},${month + '-10'},${d},${c},true,${sup.me.user.id})`);
});
afterAll(async () => { await ctx.close(); });

describe('painel do orçamento', () => {
  it('a Diretoria vê o lançamento e o Guardião da Gestão; a Gestão não vê os próprios pedidos', async () => {
    const d = await panel(dir), kinds = d.approvals.map((a: { kind: string; id: string }) => `${a.kind}:${a.id}`);
    expect(kinds).toContain(`lancamento:${line}`); expect(d.approvals.some((a: { kind: string }) => a.kind === 'guardiao')).toBe(true);
    expect(d.approvals.find((a: { id: string }) => a.id === line)).toMatchObject({ amountCents: 50000, link: `/orcamento?t=central&lancamento=${line}` });
    const g = await panel(ger); expect(g.approvals.some((a: { id: string; kind: string }) => a.id === line || a.kind === 'guardiao')).toBe(false);
  });

  it('alerta de estouro e conformidade com numerador e denominador; o que falta abre a lista', async () => {
    const d = await panel(dir);
    expect(d.alerts.find((a: { key: string }) => a.key === `estouro-${A}`)).toMatchObject({ level: 'critico' });
    expect(d.alerts.find((a: { key: string }) => a.key === 'nao-planejado')).toMatchObject({ count: 2 });
    const doc = d.compliance.find((i: { key: string }) => i.key === 'documentos'); expect(doc).toMatchObject({ num: 0, den: 2 }); expect(doc.extra).toEqual(expect.arrayContaining([{ label: 'Sem documento ou recusado', n: 2 }]));
    expect(d.compliance.find((i: { key: string }) => i.key === 'origem')).toMatchObject({ num: 0, den: 2 });
    expect(d.compliance.find((i: { key: string }) => i.key === 'aprovacoes')).toMatchObject({ num: 0, den: 1 });
    const miss = ok(await dir.get(`/budget/painel/faltas?indicador=documentos&year=${year}&costCenterId=${A}`)).json().items; expect(miss).toHaveLength(2); expect(miss[0]).toMatchObject({ title: 'Cabos fictícios', state: 'pendente' });
    // sem operação no ano: denominador zero (a tela não mostra 100%)
    expect(ok(await dir.get(`/budget/painel?year=2035&quarter=1&costCenterId=${A}`)).json().compliance.find((i: { key: string }) => i.key === 'documentos')).toMatchObject({ num: 0, den: 0 });
  });

  it('documento enviado pela Liderança aparece para quem valida, nunca para quem enviou', async () => {
    const e = (await one<{ id: string }>(sql`select id from budget_expenses where cost_center_id = ${A} limit 1`)).id;
    ok(await sup.post('/budget/evidences', { entity: 'gasto', entityId: e, doc: { name: 'nota.pdf', data: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n').toString('base64') } }), 201);
    expect((await panel(ger)).approvals.some((a: { kind: string; detail: string }) => a.kind === 'documento' && a.detail === 'nota.pdf')).toBe(true);
    // sem alçada (nem Financeiro), a Liderança não tem nada para decidir
    expect((await panel(sup)).approvals).toEqual([]);
  });
});
