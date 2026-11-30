/** Comercial (30/11/2026): busca de produtos/custos com último contrato e último preço; aba E-mail da negociação. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let lucas: Client;
const ok = <R extends { statusCode: number; body: string }>(r: R, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
beforeAll(async () => {
  ctx = await makeApp();
  lucas = await login(ctx.app, 'lucas@yepnet.test');
});
afterAll(async () => { await ctx.close(); });

describe('busca de produtos e custos', () => {
  it('produto: nome, cadastro, último contrato (da negociação que virou contrato), documento e último preço', async () => {
    const [p] = (await ctx.db.execute(sql`select p.id, p.description, p.tenant_id from product_catalog p limit 1`)).rows as { id: string; description: string; tenant_id: string }[];
    if (!p) return; // base sem catálogo: nada a conferir
    const r = ok(await lucas.get(`/catalog-search?type=produto&q=${encodeURIComponent(p.description.slice(0, 5))}`)).json();
    const hit = r.items.find((x: { id: string }) => x.id === p.id);
    expect(hit).toBeTruthy();
    expect(hit).toHaveProperty('createdAt');
    expect(hit).toHaveProperty('lastContract');
    expect(hit).toHaveProperty('fiscalDoc');
    expect(hit).toHaveProperty('lastPriceCents');
    // filtro pelo nome
    expect(ok(await lucas.get('/catalog-search?type=produto&q=zzzz-nada-assim')).json().items).toEqual([]);
  });
  it('custo: catálogo de custos com o último preço usado', async () => {
    const [tn] = (await ctx.db.execute(sql`select tenant_id from users where email = 'lucas@yepnet.test'`)).rows as { tenant_id: string }[];
    const [item] = (await ctx.db.execute(sql`insert into cost_items (tenant_id, name, kind, unit, impact) values (${tn!.tenant_id}, ${`Cabo teste busca ${Date.now()}`}, 'investimento', 'm', 'material') returning id`)).rows as { id: string }[];
    await ctx.db.execute(sql`insert into cost_item_prices (tenant_id, item_id, unit_cents, valid_from) values (${tn!.tenant_id}, ${item!.id}, 150, '2026-01-01')`);
    const r = ok(await lucas.get('/catalog-search?type=custo&q=Cabo teste busca')).json();
    const hit = r.items.find((x: { id: string }) => x.id === item!.id);
    expect(hit).toMatchObject({ unit: 'm', kind: 'investimento', lastPriceCents: 150, lastContract: null });
    expect(hit.createdAt).toBeTruthy();
  });
});

describe('aba E-mail da negociação', () => {
  it('reúne os enviados pelo CRM e os endereços que participaram', async () => {
    const plan = (await lucas.get('/meta/lookups')).json().plans[0];
    const o = ok(await lucas.post('/opportunities', { newContact: { name: 'Conta E-mail Fictícia', segment: 'empresarial', email: 'compras@conta-email.test' }, planId: plan.id }), 201).json();
    await ctx.db.execute(sql`insert into email_messages (tenant_id, kind, to_address, subject, status, opportunity_id, cc_address) select tenant_id, 'proposta', 'compras@conta-email.test', 'Sua proposta', 'enviado', id, 'Diretor <diretor@conta-email.test>' from opportunities where id = ${o.id}`);
    const r = ok(await lucas.get(`/opportunities/${o.id}/emails`)).json();
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]).toMatchObject({ kind: 'proposta', subject: 'Sua proposta', status: 'enviado', opens: 0 });
    expect(r.participants.map((p: { address: string }) => p.address).sort()).toEqual(['compras@conta-email.test', 'diretor@conta-email.test']);
    expect(r.threads).toEqual([]);
    expect(r.items).toHaveLength(1); // formato antigo
  });
});
