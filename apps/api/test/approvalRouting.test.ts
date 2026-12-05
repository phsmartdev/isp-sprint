/** Encaminhamento da aprovação: fluxo padrão (Gerência, Diretoria após 24h), aprovador escolhido e escalonamento pela Gestão. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { escalateOverdueApprovals } from '../src/services/approvals';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, ana: Client, lucas: Client;
const ok = <R extends { statusCode: number; body: string }>(r: R, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
beforeAll(async () => {
  ctx = await makeApp();
  [carlos, ana, lucas] = (await Promise.all(['carlos', 'ana', 'lucas'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client, Client];
});
afterAll(async () => { await ctx.close(); });

const newOpp = async (name: string) => {
  const p = (await lucas.get('/meta/lookups')).json().plans[0] as { id: string; priceCents: number };
  const id = ok(await lucas.post('/opportunities', { newContact: { name, phone: '(79) 97777-2222', segment: 'empresarial' }, planId: p.id, cableMeters: 80, saleType: 'ativa' }), 201).json().id as string;
  return { id, price: p.priceCents };
};

describe('encaminhamento do pedido de aprovação', () => {
  it('fluxo padrão vai para a Gerência e marca o prazo de 24h; a Gestão escala para a Diretoria', async () => {
    const o = await newOpp('Cliente Fluxo Padrão Fictício');
    const r = ok(await lucas.post(`/opportunities/${o.id}/approval/requests`, { negotiationType: 'novo_servico', proposedMonthlyCents: o.price, justification: 'Venda padrão, sem desconto nenhum.' }), 201).json();
    expect(r).toMatchObject({ requiredLevel: 'gerencia', policyLevel: 'supervisor', route: 'padrao' });
    expect(r.escalationDueAt).toBeTruthy();
    // supervisão não decide no fluxo padrão, mas pode escalar
    ok(await ana.post(`/approval-requests/${r.id}/decision`, { decision: 'aprovada' }), 403);
    ok(await lucas.post(`/approval-requests/${r.id}/escalate`, { reason: 'Quero a diretoria' }), 403);
    ok(await ana.post(`/approval-requests/${r.id}/escalate`, { reason: 'ok' }), 422);
    ok(await ana.post(`/approval-requests/${r.id}/escalate`, { reason: 'Sem certeza sobre o prazo pedido pelo cliente.' }));
    const a = ok(await carlos.get(`/opportunities/${o.id}/approval`)).json();
    expect(a.pending.requiredLevel).toBe('diretoria');
    expect(a.pending.route.map((x: { kind: string }) => x.kind)).toEqual(['padrao', 'escalada']);
    expect(a.pending.escalationDueAt).toBeNull();
    // Gerência não decide mais depois de escalado
    ok(await carlos.post(`/approval-requests/${r.id}/decision`, { decision: 'aprovada' }), 403);
    ok(await carlos.post(`/approval-requests/${r.id}/escalate`, { reason: 'De novo, por favor.' }), 422);
  });

  it('aprovador escolhido: Gestão decide; Diretoria escolhida tira a decisão da Gerência', async () => {
    const o = await newOpp('Cliente Aprovador Escolhido Fictício');
    const g = ok(await lucas.post(`/opportunities/${o.id}/approval/requests`, { negotiationType: 'novo_servico', proposedMonthlyCents: o.price, justification: 'Escolho a Gestão para este caso.', route: 'escolhido', approver: 'gerencia' }), 201).json();
    expect(g).toMatchObject({ requiredLevel: 'gerencia', route: 'escolhido', escalationDueAt: null });
    const d = ok(await lucas.post(`/opportunities/${o.id}/approval/requests`, { negotiationType: 'novo_servico', proposedMonthlyCents: o.price, justification: 'Cliente estratégico: Diretoria decide.', route: 'escolhido', approver: 'diretoria' }), 201).json();
    expect(d.requiredLevel).toBe('diretoria');
    ok(await carlos.post(`/approval-requests/${d.id}/decision`, { decision: 'aprovada' }), 403);
    const list = ok(await carlos.get('/approvals?status=todas')).json().items as { id: string; requiredLevel: string; canDecide: boolean }[];
    expect(list.find((x) => x.id === d.id)).toMatchObject({ requiredLevel: 'diretoria', canDecide: false });
  });

  it('sem decisão em 24h no fluxo padrão, sobe sozinho para a Diretoria (uma vez só)', async () => {
    const o = await newOpp('Cliente Escalonamento Automático Fictício');
    const r = ok(await lucas.post(`/opportunities/${o.id}/approval/requests`, { negotiationType: 'novo_servico', proposedMonthlyCents: o.price, justification: 'Pedido que vai ficar parado.' }), 201).json();
    // simula o pedido criado há 25h (tabela append-only: o teste copia a linha com a data antiga)
    const [row] = await ctx.db.select().from(s.approvalRequests).where(eq(s.approvalRequests.id, r.id));
    await ctx.db.execute(sql`select set_config('isp.allow_purge', 'on', false)`);
    const old = { ...row!, id: undefined, version: row!.version + 1, createdAt: new Date(Date.now() - 25 * 3_600_000) };
    delete (old as { id?: string }).id;
    const [copy] = await ctx.db.insert(s.approvalRequests).values(old).returning();
    await ctx.db.insert(s.approvalRoutings).values({ tenantId: row!.tenantId, requestId: copy!.id, level: 'gerencia', kind: 'padrao' });
    await ctx.db.execute(sql`select set_config('isp.allow_purge', 'off', false)`);
    const first = await escalateOverdueApprovals(ctx.db, row!.tenantId);
    expect(first.map((x) => x.id)).toContain(copy!.id);
    expect(first.map((x) => x.id)).not.toContain(r.id);
    expect((await escalateOverdueApprovals(ctx.db, row!.tenantId)).map((x) => x.id)).not.toContain(copy!.id);
    const list = ok(await carlos.get('/approvals?status=todas')).json().items as { id: string; requiredLevel: string; route: string | null; canDecide: boolean }[];
    expect(list.find((x) => x.id === copy!.id)).toMatchObject({ requiredLevel: 'diretoria', canDecide: false });
    expect(list.find((x) => x.id === copy!.id)!.route).toContain('Escalado sozinho');
    expect(list.find((x) => x.id === r.id)).toMatchObject({ requiredLevel: 'gerencia', canDecide: true });
  });
});
