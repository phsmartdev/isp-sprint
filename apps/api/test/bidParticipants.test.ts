/** Participantes da licitação: ranking por lote, vencedores, histórico e restrição ao tipo Licitação. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let lucas: Client, rafael: Client, carlos: Client;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };

beforeAll(async () => {
  ctx = await makeApp();
  lucas = await login(ctx.app, 'lucas@yepnet.test');
  rafael = await login(ctx.app, 'rafael@yepnet.test');
  carlos = await login(ctx.app, 'carlos@yepnet.test');
});
afterAll(async () => ctx.close());

async function newOpp(saleKind: string) {
  const lk = ok(await lucas.get('/meta/lookups')).json();
  const p = lk.pipelines.find((x: { key: string }) => x.key === 'empresarial');
  return ok(await lucas.post('/opportunities', { newContact: { name: `Conta Pregão ${Date.now().toString(36)}`, segment: 'governamental' }, pipelineId: p.id, saleKind, branchId: lk.branches[0].id, ...(saleKind === 'licitacao' ? { custom: { tipo_disputa: 'Aberta', lance_inicial: 1000, lance_minimo: 800 } } : {}) }), 201).json();
}

describe('Participantes da licitação', () => {
  it('ranking por lote, um vencedor por lote, histórico, conflito de versão', async () => {
    const o = await newOpp('licitacao');
    const two = await lucas.put(`/opportunities/${o.id}/bid-participants`, { rowVersion: o.rowVersion, items: [{ company: 'Rede Alfa', bidCents: 100, winner: true }, { company: 'Rede Beta', bidCents: 90, winner: true }] });
    expect(two.statusCode).toBe(422);
    expect(two.json().detail).toMatch(/Lote único/);
    const r = ok(await lucas.put(`/opportunities/${o.id}/bid-participants`, { rowVersion: o.rowVersion, items: [
      { company: 'Nossa empresa', isUs: true, lot: '1', bidCents: 250000, winner: true },
      { company: 'Rede Alfa', document: '11.222.333/0001-81', lot: '1', bidCents: 260000 },
      { company: 'Rede Alfa', document: '11222333000181', lot: '2', bidCents: 120000, winner: true },
      { company: 'Rede Beta', lot: '2', bidCents: 110000, status: 'desclassificado' },
    ] })).json();
    expect(r.items.map((x: { rank: number | null }) => x.rank)).toEqual([1, 2, 1, null]);
    expect(r.items[1].document).toBe('11222333000181');
    const got = ok(await lucas.get(`/opportunities/${o.id}/bid-participants`)).json();
    expect(got.items.filter((x: { winner: boolean }) => x.winner)).toHaveLength(2);
    expect((await lucas.put(`/opportunities/${o.id}/bid-participants`, { rowVersion: o.rowVersion, items: [] })).statusCode).toBe(409);
    const tl = ok(await lucas.get(`/opportunities/${o.id}/timeline`)).json();
    expect(JSON.stringify(tl.items)).toMatch(/Rede Alfa \(lote 2: 1200\.00, vencedora\)/);
    expect((await rafael.get(`/opportunities/${o.id}/bid-participants`)).statusCode).toBe(404);
  });
  it('só em licitação', async () => {
    const o = await newOpp('venda_consultiva');
    const r = await lucas.put(`/opportunities/${o.id}/bid-participants`, { rowVersion: o.rowVersion, items: [{ company: 'Rede Alfa', bidCents: 1 }] });
    expect(r.statusCode).toBe(422);
  });
  it('linha do tempo do pregão (append-only) e inteligência por concorrente', async () => {
    const doc = '44555666000172';
    const a = await newOpp('licitacao');
    const b = await newOpp('licitacao');
    ok(await lucas.put(`/opportunities/${a.id}/bid-participants`, { rowVersion: a.rowVersion, items: [{ company: 'Nós', isUs: true, bidCents: 100000, winner: true }, { company: 'Rede Ômega', document: doc, bidCents: 110000 }] }));
    ok(await lucas.put(`/opportunities/${b.id}/bid-participants`, { rowVersion: b.rowVersion, items: [{ company: 'Nós', isUs: true, bidCents: 210000 }, { company: 'Rede Omega Telecom', document: doc, bidCents: 200000, winner: true }] }));
    const when = new Date(Date.now() - 3600_000).toISOString();
    ok(await lucas.post(`/opportunities/${b.id}/bid-actions`, { company: 'Rede Omega Telecom', document: doc, kind: 'lance', amountCents: 205000, occurredAt: when }), 201);
    ok(await lucas.post(`/opportunities/${b.id}/bid-actions`, { company: 'Rede Omega Telecom', document: doc, kind: 'recurso', description: 'Recurso contra nossa habilitação', occurredAt: new Date().toISOString() }), 201);
    expect((await lucas.post(`/opportunities/${b.id}/bid-actions`, { company: 'X Ltda', kind: 'lance', occurredAt: new Date(Date.now() + 86400_000).toISOString() })).statusCode).toBe(422);
    const tl = ok(await lucas.get(`/opportunities/${b.id}/bid-actions`)).json();
    expect(tl.items.map((x: { kind: string }) => x.kind)).toEqual(['lance', 'recurso']);
    const list = ok(await carlos.get('/intelligence/competitors?q=omega')).json();
    const c = list.items.find((x: { document: string }) => x.document === doc);
    expect(c).toMatchObject({ bids: 2, wins: 1, ourWinsAgainst: 1, theirWinsAgainstUs: 1, avgBidCents: 155000, name: expect.stringMatching(/Omega|Ômega/) });
    const det = ok(await carlos.get(`/intelligence/competitors/${encodeURIComponent(c.key)}`)).json();
    expect(det.pregoes).toHaveLength(2);
    const pb = det.pregoes.find((p: { opportunityId: string }) => p.opportunityId === b.id);
    expect(pb.lots[0]).toMatchObject({ them: { rank: 1, winner: true }, us: { rank: 2, winner: false }, winner: { isUs: false } });
    expect(det.actionsByKind).toMatchObject({ lance: 1, recurso: 1 });
  });
  it('nosso lance: lotes e valores entram no ranking com o nome da filial; concorrentes ficam; vitória do lote se mantém', async () => {
    const o = await newOpp('licitacao');
    let r = ok(await lucas.put(`/opportunities/${o.id}/bid-participants`, { rowVersion: o.rowVersion, items: [{ company: 'Rede Delta', lot: '1', bidCents: 9000 }, { company: 'Rede Delta', lot: '2', bidCents: 5000, winner: true }] })).json();
    r = ok(await lucas.put(`/opportunities/${o.id}/bid-participants/ours`, { rowVersion: r.rowVersion, items: [{ lot: '1', bidCents: 8000 }, { lot: '2', bidCents: 6000 }] })).json();
    const us = r.items.filter((x: { isUs: boolean }) => x.isUs);
    expect(us).toHaveLength(2);
    expect(us[0].company).toMatch(/BKT|UPNET/);
    expect(r.items.find((x: { isUs: boolean; lot: string }) => x.isUs && x.lot === '1').rank).toBe(1);
    expect(r.items.find((x: { isUs: boolean; lot: string }) => x.isUs && x.lot === '2').rank).toBe(2);
    expect(r.items.filter((x: { isUs: boolean }) => !x.isUs)).toHaveLength(2);
    // marca nossa vitória no lote 1 pela lista e muda só o valor: a vitória continua
    r = ok(await lucas.put(`/opportunities/${o.id}/bid-participants`, { rowVersion: r.rowVersion, items: r.items.map((x: Record<string, unknown>) => ({ company: x.company, document: x.document, lot: x.lot, bidCents: x.bidCents, status: x.status, isUs: x.isUs, winner: x.isUs && x.lot === '1' ? true : x.winner })) })).json();
    r = ok(await lucas.put(`/opportunities/${o.id}/bid-participants/ours`, { rowVersion: r.rowVersion, items: [{ lot: '1', bidCents: 7900 }] })).json();
    expect(r.items.find((x: { isUs: boolean }) => x.isUs)).toMatchObject({ lot: '1', bidCents: 7900, winner: true });
    expect((await lucas.put(`/opportunities/${o.id}/bid-participants/ours`, { rowVersion: r.rowVersion, items: [{ lot: '1', bidCents: 1 }, { lot: '1', bidCents: 2 }] })).statusCode).toBe(422);
    const tl = ok(await lucas.get(`/opportunities/${o.id}/timeline`)).json();
    expect(JSON.stringify(tl.items)).toMatch(/nosso lance/);
  });
});

describe('cadastro da licitação', () => {
  it('pede tipo de disputa (Aberta, Fechada, Fechada-Aberta, Aberta-Fechada); lance inicial e lance mínimo opcionais (ADR-086)', async () => {
    const lk = ok(await lucas.get('/meta/lookups')).json();
    const p = lk.pipelines.find((x: { key: string }) => x.key === 'empresarial');
    const field = (k: string) => p.fields.find((f: { key: string }) => f.key === k);
    expect(field('tipo_disputa')).toMatchObject({ required: true, options: ['Aberta', 'Fechada', 'Fechada-Aberta', 'Aberta-Fechada'] });
    expect(field('lance_inicial')).toMatchObject({ required: false, type: 'moeda' });
    expect(field('lance_minimo')).toMatchObject({ required: false, type: 'moeda' });
    const base = { newContact: { name: `Órgão Disputa ${Date.now().toString(36)}`, segment: 'governamental' }, pipelineId: p.id, saleKind: 'licitacao', branchId: lk.branches[0].id };
    const r = await lucas.post('/opportunities', base);
    expect(r.statusCode).toBe(422);
    const paths = r.json().errors.map((e: { path: string }) => e.path);
    expect(paths).toContain('custom.tipo_disputa');
    expect(paths).not.toContain('custom.lance_inicial');
    expect(paths).not.toContain('custom.lance_minimo');
    expect((await lucas.post('/opportunities', { ...base, custom: { tipo_disputa: 'Dispensa', lance_inicial: 1000, lance_minimo: 800 } })).statusCode).toBe(422);
    ok(await lucas.post('/opportunities', { ...base, custom: { tipo_disputa: 'Fechada-Aberta', lance_inicial: 1000, lance_minimo: 800 } }), 201);
    ok(await lucas.post('/opportunities', { ...base, newContact: { name: `Órgão Sem Lance ${Date.now().toString(36)}`, segment: 'governamental' }, custom: { tipo_disputa: 'Aberta' } }), 201);
  });
});
