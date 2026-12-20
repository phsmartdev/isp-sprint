import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { mymindResolve, mymindShiftCycle } from '@isp/domain';
import { login, makeApp, type Client } from './helpers';

/**
 * MyMind (ADR-096): exclusividade por identidade, isolamento entre donos, captura com snapshot imutável,
 * linha do tempo interna, vínculos, continuidade entre ciclos e nada exposto no OpenAPI.
 */
let ctx: Awaited<ReturnType<typeof makeApp>>;
let lucas: Client, ana: Client, carlos: Client;
let taskId: string;

beforeAll(async () => {
  ctx = await makeApp({ MYMIND_OWNERS: 'Lucas@yepnet.test, ana@yepnet.test' });
  lucas = await login(ctx.app, 'lucas@yepnet.test');
  ana = await login(ctx.app, 'ana@yepnet.test');
  carlos = await login(ctx.app, 'carlos@yepnet.test');
  await ctx.db.execute(sql`delete from mymind_audit; delete from mymind_links; delete from mymind_evidences; delete from mymind_sources; delete from mymind_updates; delete from mymind_events;`);
  const t = (await lucas.get('/tasks?limit=5')).json() as { items: { id: string }[] };
  taskId = t.items[0]!.id;
});
afterAll(async () => {
  await ctx.db.execute(sql`delete from mymind_audit; delete from mymind_links; delete from mymind_evidences; delete from mymind_sources; delete from mymind_updates; delete from mymind_events;`);
  await ctx.close();
});

describe('MyMind', () => {
  it('reconhece a tela pelo endereço (padrão de integração)', () => {
    expect(mymindResolve('/contracts/85dc37db-99c9-4c9e-8cf4-d1896690ec6e?tab=empenhos')).toMatchObject({ kind: 'contrato', entityId: '85dc37db-99c9-4c9e-8cf4-d1896690ec6e', filters: { tab: 'empenhos' } });
    expect(mymindResolve('/tarefas?task=85dc37db-99c9-4c9e-8cf4-d1896690ec6e&mmOpen=1')).toMatchObject({ kind: 'tarefa', filters: {} });
    expect(mymindResolve('/opportunities?stage=ganho')).toMatchObject({ kind: 'tela', module: 'Oportunidades', entityId: null, filters: { stage: 'ganho' } });
    expect(mymindShiftCycle('2026-01', -1)).toBe('2025-12');
  });

  it('para quem não é dono (inclusive a gerência) as rotas não existem, e nada aparece no OpenAPI', async () => {
    expect((await carlos.get('/mymind/access')).statusCode).toBe(404);
    expect((await carlos.get('/mymind/events')).statusCode).toBe(404);
    expect((await carlos.post('/mymind/events', { title: 'Tentativa', category: 'problema' })).statusCode).toBe(404);
    expect((await lucas.get('/mymind/access')).json()).toEqual({ enabled: true });
    const spec = await ctx.app.inject({ method: 'GET', url: '/api/v1/openapi.json', headers: { cookie: carlos.cookie } });
    expect(spec.body).not.toContain('/mymind');
  });

  let eventId: string;
  it('captura o contexto da tela no servidor e guarda o snapshot com a fonte', async () => {
    const pre = (await lucas.get(`/mymind/context?url=${encodeURIComponent(`/tarefas?task=${taskId}`)}`)).json();
    expect(pre.context).toMatchObject({ kind: 'tarefa', module: 'Tarefas', entityId: taskId, available: true });
    expect(pre.context.snapshot.fields.find((f: { key: string }) => f.key === 'titulo')).toBeTruthy();
    const r = await lucas.post('/mymind/events', { title: 'Atraso recorrente na entrega da tarefa', category: 'problema', sphere: 'fora', criticality: 'alta', summary: 'Cliente cobrou', tags: ['entrega'], source: { url: `/tarefas?task=${taskId}` }, evidence: { name: 'print.txt', mime: 'text/plain', data: Buffer.from('evidência').toString('base64') } });
    expect(r.statusCode).toBe(200);
    eventId = r.json().id;
    const d = (await lucas.get(`/mymind/events/${eventId}`)).json();
    expect(d.updates.map((u: { kind: string }) => u.kind)).toEqual(['registro']);
    expect(d.sources).toHaveLength(1);
    expect(d.sources[0]).toMatchObject({ kind: 'tarefa', entityId: taskId, url: `/tarefas?task=${taskId}` });
    expect(d.evidences[0]).toMatchObject({ name: 'print.txt', hasFile: true });
    const f = await ctx.app.inject({ method: 'GET', url: `/api/v1/mymind/evidences/${d.evidences[0].id}/file`, headers: { cookie: lucas.cookie } });
    expect(f.body).toBe('evidência');
    // mesmo registro de novo → sugere o acontecimento existente (evita duplicidade)
    const again = (await lucas.get(`/mymind/context?url=${encodeURIComponent(`/tarefas?task=${taskId}`)}`)).json();
    expect(again.suggestions[0]).toMatchObject({ id: eventId, sameRecord: true });
  });

  it('o snapshot não muda; o estado atual é comparado à parte', async () => {
    const d = (await lucas.get(`/mymind/events/${eventId}`)).json();
    const before = d.sources[0].snapshot.fields.find((f: { key: string }) => f.key === 'titulo').value;
    await ctx.db.execute(sql`update activities set title = 'Título alterado depois' where id = ${taskId}`);
    const cur = (await lucas.get(`/mymind/sources/${d.sources[0].id}/current`)).json();
    expect(cur.available).toBe(true);
    expect(cur.changes).toContainEqual(expect.objectContaining({ key: 'titulo', before, now: 'Título alterado depois' }));
    const again = (await lucas.get(`/mymind/events/${eventId}`)).json();
    expect(again.sources[0].snapshot.fields.find((f: { key: string }) => f.key === 'titulo').value).toBe(before);
    await ctx.db.execute(sql`update activities set title = ${before} where id = ${taskId}`);
  });

  it('dono não vê o MyMind de outro dono', async () => {
    expect((await ana.get(`/mymind/events/${eventId}`)).statusCode).toBe(404);
    expect((await ana.get('/mymind/events')).json().items).toHaveLength(0);
    expect((await ana.post(`/mymind/events/${eventId}/updates`, { kind: 'esclarecimento', body: 'x' })).statusCode).toBe(404);
  });

  it('esclarecimentos, resolução e reabertura entram na linha do tempo interna', async () => {
    expect((await lucas.post(`/mymind/events/${eventId}/updates`, { kind: 'esclarecimento', body: 'Causa: fornecedor' })).statusCode).toBe(200);
    expect((await lucas.patch(`/mymind/events/${eventId}`, { status: 'resolvido', statusNote: 'Fornecedor trocado' })).json()).toMatchObject({ status: 'resolvido' });
    expect((await lucas.patch(`/mymind/events/${eventId}`, { status: 'aberto' })).json()).toMatchObject({ status: 'aberto', resolvedOn: null });
    const d = (await lucas.get(`/mymind/events/${eventId}`)).json();
    expect(d.updates.map((u: { kind: string }) => u.kind)).toEqual(['registro', 'esclarecimento', 'resolucao', 'reabertura']);
  });

  it('itens vivos de meses anteriores continuam no ciclo atual; vínculos nos dois sentidos', async () => {
    const tl = (await lucas.get('/mymind/events')).json();
    const prev = mymindShiftCycle(tl.cycle, -1);
    const old = (await lucas.post('/mymind/events', { title: 'Risco de renovação do cliente', category: 'risco', occurredOn: `${prev}-10` })).json();
    const closed = (await lucas.post('/mymind/events', { title: 'Ganho antigo', category: 'ganho', occurredOn: `${prev}-11` })).json();
    await lucas.patch(`/mymind/events/${closed.id}`, { status: 'resolvido' });
    const now = (await lucas.get('/mymind/events')).json();
    expect(now.items.find((i: { id: string }) => i.id === old.id)).toMatchObject({ carried: true });
    expect(now.items.find((i: { id: string }) => i.id === closed.id)).toBeUndefined();
    expect(now.kpis.vindosDeAntes).toBe(1);
    expect((await lucas.get(`/mymind/events?cycle=${prev}`)).json().items.map((i: { id: string }) => i.id)).toEqual(expect.arrayContaining([old.id, closed.id]));
    expect((await lucas.post(`/mymind/events/${eventId}/links`, { toId: old.id, kind: 'causa' })).statusCode).toBe(200);
    const o = (await lucas.get(`/mymind/events/${old.id}`)).json();
    expect(o.links).toContainEqual(expect.objectContaining({ otherId: eventId, kind: 'causa', direction: 'entrada' }));
    expect((await lucas.get('/mymind/events?category=problema')).json().items.every((i: { category: string }) => i.category === 'problema')).toBe(true);
    expect((await lucas.get('/mymind/events?q=fornecedor')).json().items).toHaveLength(0);
    expect((await lucas.get('/mymind/events?module=Tarefas')).json().items.map((i: { id: string }) => i.id)).toEqual([eventId]);
  });

  it('busca global recupera esclarecimentos e registros resolvidos de ciclos anteriores, sem cruzar donos', async () => {
    const matches = (await lucas.get('/mymind/search?q=fornecedor')).json().items;
    expect(matches).toContainEqual(expect.objectContaining({ id: eventId, matchUpdate: expect.stringMatching(/fornecedor/i) }));
    const older = (await lucas.get('/mymind/search?q=Ganho%20antigo')).json().items;
    expect(older).toContainEqual(expect.objectContaining({ title: 'Ganho antigo', status: 'resolvido' }));
    expect((await ana.get('/mymind/search?q=fornecedor')).json().items).toHaveLength(0);
    expect((await carlos.get('/mymind/search?q=fornecedor')).statusCode).toBe(404);
  });

  it('revisão privada prioriza itens relevantes e não revela acontecimentos a outro dono', async () => {
    const response = await lucas.get('/mymind/review?period=month');
    expect(response.statusCode).toBe(200);
    const review = response.json();
    expect(review.counts.critical).toBeGreaterThanOrEqual(1);
    expect(review.priorities).toContainEqual(expect.objectContaining({ id: eventId, criticality: 'alta' }));
    const other = (await ana.get('/mymind/review?period=day')).json();
    expect(other.priorities).toHaveLength(0);
    expect(other.counts.critical).toBe(0);
    expect((await carlos.get('/mymind/review')).statusCode).toBe(404);
  });

  it('auditoria privada registra as ações do dono', async () => {
    const r = (await ctx.db.execute(sql`select count(*)::int n from mymind_audit where action = 'event.create'`)) as unknown as { rows: { n: number }[] };
    expect(r.rows[0]!.n).toBe(3);
  });
});
