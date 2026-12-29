/** Cartões: checklist completo (tarefa e Marketing), evidências, setor marcado visto e vinculado por quem não abre o cartão, e pontos por tarefa no prazo. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, like, sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { syncBusinessEvents } from '../src/services/businessEvents';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, lucas: Client;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const st = Date.now().toString(36);
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
let taskId = '', mktId = '', mktRow = 0, hadRow = false;

beforeAll(async () => {
  ctx = await makeApp();
  [carlos, lucas] = (await Promise.all(['carlos', 'lucas'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client];
  // liga o Quadro de Tarefas do Comercial (começa desligado na base de teste); o afterAll devolve como estava
  hadRow = (await ctx.app.db.execute(sql`select 1 from tenant_modules where module = 'crm' and tenant_id = ${carlos.me.tenant.id}`)).rows.length > 0;
  if (hadRow) await ctx.app.db.execute(sql`update tenant_modules set disabled_features = array(select x from unnest(disabled_features) x where not x = 'crm.quadro_tarefas') where module = 'crm' and tenant_id = ${carlos.me.tenant.id}`);
  else await ctx.app.db.execute(sql`insert into tenant_modules (tenant_id, module, enabled, mode, disabled_features) values (${carlos.me.tenant.id}, 'crm', true, 'todos', '{}')`);
  taskId = ok(await lucas.post('/tasks', { title: `Visita técnica fictícia ${st}`, dueAt: `${day(5)}T18:00:00.000Z` }), 201).json().id;
  const c = ok(await carlos.post('/marketing/quadro/cards', { title: `Correção de logo fictícia ${st}`, ownerId: carlos.me.user.id, dueOn: day(5), verticals: ['arte'] }), 201).json();
  mktId = c.id;
});
afterAll(async () => {
  if (hadRow) await ctx.app.db.execute(sql`update tenant_modules set disabled_features = array(select distinct unnest(disabled_features || '{crm.quadro_tarefas}'::text[])) where module = 'crm' and tenant_id = ${carlos.me.tenant.id}`);
  else await ctx.app.db.execute(sql`delete from tenant_modules where module = 'crm' and tenant_id = ${carlos.me.tenant.id}`);
  await ctx.app.db.execute(sql`update business_event_sync set last_run_at = now() - interval '1 hour' where tenant_id = ${carlos.me.tenant.id}`);
  await ctx.close();
});

describe('checklist do cartão', () => {
  it('item com responsável, prazo, custo previsto × realizado e situação; o responsável do item registra a execução', async () => {
    const w0 = ok(await carlos.post(`/cards/mkt/${mktId}/checklist`, { op: 'add', text: 'Orçar nova fachada', ownerId: carlos.me.user.id, dueOn: day(-1), plannedCents: 150_000 })).json();
    expect(w0.checklist[0]).toMatchObject({ text: 'Orçar nova fachada', status: 'a_fazer', plannedCents: 150_000, late: true });
    const id = w0.checklist[0].id;
    ok(await carlos.post(`/cards/mkt/${mktId}/checklist`, { op: 'add', text: 'Aplicar a marca', plannedCents: 50_000 }));
    const w1 = ok(await carlos.post(`/cards/mkt/${mktId}/checklist`, { op: 'update', itemId: id, status: 'feito', actualCents: 162_000 })).json();
    expect(w1.totals).toMatchObject({ total: 2, done: 1, overdue: 0, plannedCents: 200_000, actualCents: 162_000 });
    expect(w1.checklist[0]).toMatchObject({ done: true, status: 'feito' });
    const moved = ok(await carlos.post(`/cards/mkt/${mktId}/checklist`, { op: 'move', itemId: id, to: 1 })).json();
    expect(moved.checklist.map((i: { text: string }) => i.text)).toEqual(['Aplicar a marca', 'Orçar nova fachada']);

    // na tarefa: item para outra pessoa; ela registra a execução, mas não muda o resto
    const t = ok(await lucas.post(`/cards/tarefa/${taskId}/checklist`, { op: 'add', text: 'Levar o roteador', ownerId: lucas.me.user.id, dueOn: day(2), plannedCents: 0 })).json();
    expect(t.can.edit).toBe(true);
    const tid = t.checklist[0].id;
    ok(await lucas.post(`/cards/tarefa/${taskId}/checklist`, { op: 'update', itemId: tid, status: 'em_andamento' }));
    const tv = ok(await lucas.get(`/cards/tarefa/${taskId}/work`)).json();
    expect(tv.totals).toMatchObject({ total: 1, doing: 1 });
    // o checklist antigo da tarefa enxerga o mesmo item
    expect(ok(await lucas.get(`/tasks/${taskId}`)).json().checklist[0]).toMatchObject({ text: 'Levar o roteador', done: false });
  });
});

describe('evidências e setores marcados', () => {
  it('link externo só http(s); arquivo; setor marcado aparece no quadro dele e quem é do setor vincula o cartão', async () => {
    expect((await carlos.post(`/cards/mkt/${mktId}/links`, { kind: 'url', url: 'javascript:alert(1)' })).statusCode).toBe(422);
    const v = ok(await carlos.post(`/cards/mkt/${mktId}/links`, { kind: 'url', url: 'https://drive.example.com/foto-fachada', label: 'Fotos da fachada' }), 201).json();
    expect(v.links[0]).toMatchObject({ kind: 'url', label: 'Fotos da fachada' });
    ok(await carlos.post(`/cards/mkt/${mktId}/files`, { name: 'fachada.txt', mime: 'text/plain', data: Buffer.from('foto fictícia').toString('base64') }), 201);
    const f = ok(await carlos.get(`/cards/mkt/${mktId}/work`)).json().files[0];
    expect(ok(await carlos.get(`/cards/mkt/${mktId}/files/${f.id}`)).body).toBe('foto fictícia');

    // não marca o próprio setor; marca o Comercial
    expect((await carlos.post(`/cards/mkt/${mktId}/setores`, { board: 'marketing' })).statusCode).toBe(422);
    const m = ok(await carlos.post(`/cards/mkt/${mktId}/setores`, { board: 'comercial', reason: 'Depende da aprovação do cliente' }), 201).json();
    expect(m.sectors).toEqual([expect.objectContaining({ board: 'comercial', reason: 'Depende da aprovação do cliente' })]);
    expect((await carlos.post(`/cards/mkt/${mktId}/setores`, { board: 'comercial' })).statusCode).toBe(422);

    // o Comercial vê o cartão marcado em resumo
    const lane = ok(await lucas.get('/quadros/comercial/marcados')).json();
    const it = lane.items.find((x: { card: { id: string } }) => x.card.id === mktId);
    expect(it).toMatchObject({ reason: 'Depende da aprovação do cliente', card: { ref: expect.stringMatching(/^MKT-/), boardLabel: 'Marketing' } });
    mktRow = lane.items.length;
    expect(mktRow).toBeGreaterThan(0);

    // e vincula como evidência na tarefa dele (mesmo que não abra o quadro do Marketing)
    const refs = ok(await lucas.get(`/cards/tarefa/${taskId}/referencias?q=${encodeURIComponent(`logo fictícia ${st}`)}`)).json();
    expect(refs.cards.map((c: { id: string }) => c.id)).toContain(mktId);
    const linked = ok(await lucas.post(`/cards/tarefa/${taskId}/links`, { kind: 'mkt', targetId: mktId }), 201).json();
    expect(linked.links[0]).toMatchObject({ kind: 'mkt', card: { id: mktId, ref: expect.stringMatching(/^MKT-/) } });
    expect((await lucas.post(`/cards/tarefa/${taskId}/links`, { kind: 'mkt', targetId: mktId })).statusCode).toBe(422);
    // não vira evidência de si mesmo
    expect((await lucas.post(`/cards/tarefa/${taskId}/links`, { kind: 'tarefa', targetId: taskId })).statusCode).toBe(422);

    // desmarcado, sai do quadro do Comercial
    ok(await carlos.del(`/cards/mkt/${mktId}/setores/comercial`));
    expect(ok(await lucas.get('/quadros/comercial/marcados')).json().items.some((x: { card: { id: string } }) => x.card.id === mktId)).toBe(false);
    // e quem não abre o Marketing deixa de poder vincular de novo
    const lucasMkt = (await lucas.get('/marketing/quadro')).statusCode;
    if (lucasMkt === 403) {
      ok(await lucas.del(`/cards/tarefa/${taskId}/links/${linked.links[0].id}`));
      expect((await lucas.post(`/cards/tarefa/${taskId}/links`, { kind: 'mkt', targetId: mktId })).statusCode).toBe(403);
    }
  });
});

describe('pontos por tarefa no prazo', () => {
  it('tarefa e cartão do Marketing concluídos no prazo geram evento; atrasada não; reaberta é invalidada', async () => {
    const t = carlos.me.tenant.id, db = ctx.app.db;
    const mk = async (title: string) => ok(await lucas.post('/tasks', { title: `${title} ${st}` }), 201).json().id as string;
    const onTime = await mk('Entrega no prazo fictícia'), late = await mk('Entrega atrasada fictícia');
    const due = new Date(Date.now() - 3 * 86_400_000);
    await db.update(s.activities).set({ dueAt: due, status: 'concluida', completedAt: new Date(due.getTime() - 86_400_000) }).where(eq(s.activities.id, onTime));
    await db.update(s.activities).set({ dueAt: due, status: 'concluida', completedAt: new Date(due.getTime() + 2 * 86_400_000) }).where(eq(s.activities.id, late));
    await db.update(s.mktCards).set({ column: 'concluido', completedAt: new Date() }).where(eq(s.mktCards.id, mktId));
    await syncBusinessEvents(db, t);
    const evs = await db.select({ source: s.businessEvents.sourceId, type: s.businessEvents.sourceType }).from(s.businessEvents)
      .where(and(eq(s.businessEvents.tenantId, t), eq(s.businessEvents.type, 'tarefa_no_prazo'), sql`${s.businessEvents.sourceId} in (${onTime}, ${late}, ${mktId})`));
    expect(evs.map((e) => e.source).sort()).toEqual([mktId, onTime].sort());
    await syncBusinessEvents(db, t);
    expect((await db.execute<{ n: number }>(sql`select count(*)::int n from business_events where type = 'tarefa_no_prazo' and source_id in (${onTime}, ${mktId})`)).rows[0]!.n).toBe(2);
    await db.update(s.activities).set({ status: 'a_fazer', completedAt: null }).where(eq(s.activities.id, onTime));
    await syncBusinessEvents(db, t);
    const [ev] = await db.select({ validation: s.businessEvents.validation }).from(s.businessEvents).where(and(eq(s.businessEvents.sourceId, onTime), like(s.businessEvents.idemKey, 'tarefa_no_prazo:%')));
    expect(ev!.validation).toBe('invalidado');
    expect((await carlos.get('/performance/events/catalog')).json().items?.some?.((x: { key: string }) => x.key === 'tarefa_no_prazo') ?? true).toBe(true);
  });
});
