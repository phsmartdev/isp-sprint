/** Jornadas de qualquer objeto (leads, contratos, atividades, contas, chamados) e exclusão de jornada vazia. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';
import { drainObjectEvents, runTimedObjectTriggers } from '../src/services/objectJourneys';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client;
let tenantId: string;
const stamp = Date.now();
const task = (titulo: string) => ({ tipo: 'criar_tarefa', titulo, tipoAtividade: 'tarefa', prazoDias: 1, responsavel: 'dono' });
const count = async (q: ReturnType<typeof sql>) => Number(((await ctx.db.execute(q)).rows[0] as { n: number }).n);
const tasksTitled = (title: string) => count(sql`select count(*)::int n from activities where tenant_id = ${tenantId} and title = ${title}`);
/** espera o processamento automático (depois da resposta) e processa o que restar */
const settle = async () => { await new Promise((r) => setTimeout(r, 700)); await drainObjectEvents(ctx.db, ctx.app.config, tenantId); };

const journey = async (object: string, name: string, autoEnter = false) => {
  const r = await carlos.post('/admin/object-journeys', { object, name: `${name} ${stamp}`, autoEnter });
  expect(r.statusCode, r.body).toBe(201);
  return r.json().id as string;
};
const automation = async (journeyId: string, nome: string, gatilho: Record<string, unknown>, acoes: unknown[]) => {
  const r = await carlos.post(`/admin/object-journeys/${journeyId}/automations`, { nome, ativo: true, gatilho, acoes });
  expect(r.statusCode, r.body).toBe(201);
  return r.json().id as string;
};

beforeAll(async () => {
  ctx = await makeApp();
  carlos = await login(ctx.app, 'carlos@yepnet.test');
  tenantId = carlos.me.tenant.id;
});
afterAll(async () => {
  // não deixa jornadas ativas gerando eventos para os outros testes
  await ctx.db.execute(sql`update object_journeys set active = false where tenant_id = ${tenantId}`);
  await ctx.close();
});

describe('jornadas de leads', () => {
  it('entrada automática, gatilho "criado" e "situação mudou" movendo de etapa (que dispara "entrou na etapa")', async () => {
    const j = await journey('lead', 'Leads');
    await ctx.db.execute(sql`update object_journeys set auto_enter = true where id = ${j}`);
    await automation(j, 'Boas-vindas', { tipo: 'criado' }, [task(`Ligar lead novo ${stamp}`)]);
    await automation(j, 'Qualificou', { tipo: 'status_mudou', valor: 'qualificado' }, [{ tipo: 'mover_etapa', etapa: 'qualificado' }]);
    await automation(j, 'Chegou em qualificado', { tipo: 'entrou_na_etapa', etapa: 'qualificado' }, [task(`Agendar visita ${stamp}`), { tipo: 'notificar', mensagem: 'Lead {{objeto.nome}} em {{etapa.nome}}', canais: ['sistema'] }]);

    const lead = (await carlos.post('/leads', { name: `Lead Jornada ${stamp}`, ownerId: carlos.me.user.id })).json();
    await settle();
    const board = (await carlos.get(`/object-journeys/${j}/board`)).json();
    expect(board.items.find((i: { objectId: string }) => i.objectId === lead.id)?.stage).toBe('novo');
    expect(await tasksTitled(`Ligar lead novo ${stamp}`)).toBe(1);
    expect(await count(sql`select count(*)::int n from activities where lead_id = ${lead.id} and title = ${`Ligar lead novo ${stamp}`}`)).toBe(1);

    const upd = await carlos.patch(`/leads/${lead.id}`, { status: 'qualificado', rowVersion: lead.rowVersion });
    expect(upd.statusCode, upd.body).toBe(200);
    await settle();
    const after = (await carlos.get(`/object-journeys/${j}/board`)).json();
    expect(after.items.find((i: { objectId: string }) => i.objectId === lead.id)?.stage).toBe('qualificado');
    expect(await tasksTitled(`Agendar visita ${stamp}`)).toBe(1);
    expect(await count(sql`select count(*)::int n from user_notifications where user_id = ${carlos.me.user.id} and module = 'jornadas' and body like ${`Lead Lead Jornada ${stamp}%`}`)).toBe(1);
  });

  it('gatilho que não existe no objeto e etapa inexistente são recusados', async () => {
    const j = await journey('lead', 'Validação');
    expect((await carlos.post(`/admin/object-journeys/${j}/automations`, { nome: 'x', gatilho: { tipo: 'vencendo', dias: 5 }, acoes: [task('x')] })).statusCode).toBe(422);
    expect((await carlos.post(`/admin/object-journeys/${j}/automations`, { nome: 'x', gatilho: { tipo: 'criado' }, acoes: [{ tipo: 'mover_etapa', etapa: 'nao_existe' }] })).statusCode).toBe(422);
    const c = await journey('chamado', 'Chamados');
    expect((await carlos.post(`/admin/object-journeys/${c}/automations`, { nome: 'x', gatilho: { tipo: 'criado' }, acoes: [{ tipo: 'atribuir', responsavel: 'dono' }] })).statusCode).toBe(422);
  });
});

describe('jornadas de atividades e contratos', () => {
  it('tarefa criada pela automação não dispara a jornada de novo (sem repetição)', async () => {
    const j = await journey('atividade', 'Atividades');
    await automation(j, 'Toda tarefa gera revisão', { tipo: 'criado' }, [task(`Revisar ${stamp}`)]);
    const r = await carlos.post('/activities', { type: 'tarefa', title: `Tarefa origem ${stamp}`, dueAt: new Date().toISOString() });
    expect(r.statusCode, r.body).toBe(201);
    await settle();
    await settle();
    expect(await tasksTitled(`Revisar ${stamp}`)).toBe(1);
    await ctx.db.execute(sql`update object_journeys set active = false where id = ${j}`);
  });

  it('atividade atrasada dispara uma vez por prazo', async () => {
    const j = await journey('atividade', 'Atrasos');
    await automation(j, 'Atrasou', { tipo: 'atrasada', dias: 1 }, [{ tipo: 'notificar', mensagem: 'Atrasada: {{objeto.nome}}', canais: ['sistema'] }]);
    const [a] = (await ctx.db.execute(sql`insert into activities (tenant_id, type, title, due_at, owner_id, priority) values (${tenantId}, 'tarefa', ${`Atrasada ${stamp}`}, now() - interval '3 days', ${carlos.me.user.id}, 'media') returning id`)).rows as { id: string }[];
    await runTimedObjectTriggers(ctx.db, ctx.app.config);
    await runTimedObjectTriggers(ctx.db, ctx.app.config);
    expect(await count(sql`select count(*)::int n from object_journey_runs where object_id = ${a!.id} and status = 'ok'`)).toBe(1);
    // novo prazo vencido: dispara de novo
    await ctx.db.execute(sql`update activities set due_at = now() - interval '2 days' where id = ${a!.id}`);
    await runTimedObjectTriggers(ctx.db, ctx.app.config);
    expect(await count(sql`select count(*)::int n from object_journey_runs where object_id = ${a!.id} and status = 'ok'`)).toBe(2);
    await ctx.db.execute(sql`update object_journeys set active = false where id = ${j}`);
  });

  it('contrato mudou de fase (qualquer caminho, pelo banco) e "parado na etapa"', async () => {
    const [k] = (await ctx.db.execute(sql`select id, stage from contracts where tenant_id = ${tenantId} and stage <> 'renovacao' limit 1`)).rows as { id: string; stage: string }[];
    expect(k).toBeTruthy();
    const j = await journey('contrato', 'Contratos');
    await automation(j, 'Renovação', { tipo: 'fase_mudou', valor: 'renovacao' }, [{ tipo: 'mover_etapa', etapa: 'renovacao' }]);
    await automation(j, 'Parado na renovação', { tipo: 'parado', etapa: 'renovacao', dias: 2 }, [{ tipo: 'notificar', mensagem: 'Renovação parada', canais: ['sistema'] }]);
    await ctx.db.execute(sql`update contracts set stage = 'renovacao' where id = ${k!.id}`);
    await settle();
    const board = (await carlos.get(`/object-journeys/${j}/board`)).json();
    const item = board.items.find((i: { objectId: string }) => i.objectId === k!.id);
    expect(item?.stage).toBe('renovacao');
    await runTimedObjectTriggers(ctx.db, ctx.app.config);
    expect(await count(sql`select count(*)::int n from object_journey_runs r join object_journey_automations a on a.id = r.automation_id where a.journey_id = ${j} and a.name = 'Parado na renovação'`)).toBe(0);
    await ctx.db.execute(sql`update object_journey_items set stage_changed_at = now() - interval '3 days' where id = ${item.id}`);
    await runTimedObjectTriggers(ctx.db, ctx.app.config);
    await runTimedObjectTriggers(ctx.db, ctx.app.config);
    expect(await count(sql`select count(*)::int n from object_journey_runs r join object_journey_automations a on a.id = r.automation_id where a.journey_id = ${j} and a.name = 'Parado na renovação'`)).toBe(1);
    await ctx.db.execute(sql`update contracts set stage = ${k!.stage} where id = ${k!.id}`);
    await settle();
    await ctx.db.execute(sql`update object_journeys set active = false where id = ${j}`);
  });
});

describe('quadro e exclusão', () => {
  it('inclui, move e tira item; jornada com histórico não é excluída, jornada vazia é', async () => {
    const j = await journey('conta', 'Contas');
    const [c] = (await ctx.db.execute(sql`select id, name from contacts where tenant_id = ${tenantId} and deleted_at is null limit 1`)).rows as { id: string; name: string }[];
    const found = (await carlos.get(`/object-journeys/${j}/candidates?q=${encodeURIComponent(c!.name.slice(0, 6))}`)).json();
    expect(found.items.some((x: { objectId: string }) => x.objectId === c!.id)).toBe(true);
    expect((await carlos.post(`/object-journeys/${j}/items`, { objectId: c!.id })).statusCode).toBe(201);
    const item = (await carlos.get(`/object-journeys/${j}/board`)).json().items[0];
    expect(item.stage).toBe('onboarding');
    expect((await carlos.patch(`/object-journey-items/${item.id}`, { stage: 'adocao' })).json().stage).toBe('adocao');
    expect((await carlos.patch(`/object-journey-items/${item.id}`, { stage: 'nao_existe' })).statusCode).toBe(422);
    expect((await carlos.del(`/object-journey-items/${item.id}`)).statusCode).toBe(204);
    expect((await carlos.get(`/object-journeys/${j}/board`)).json().items).toHaveLength(0);

    const list = (await carlos.get('/admin/object-journeys')).json().items;
    expect(list.find((x: { id: string }) => x.id === j).deletable).toBe(false);
    expect((await carlos.del(`/admin/object-journeys/${j}`)).statusCode).toBe(422);
    expect((await carlos.post(`/admin/object-journeys/${j}/deactivate`)).statusCode).toBe(200);

    const empty = await journey('chamado', 'Vazia');
    await automation(empty, 'Algo', { tipo: 'criado' }, [task('nunca')]);
    expect((await carlos.del(`/admin/object-journeys/${empty}`)).statusCode).toBe(204);
    expect(await count(sql`select count(*)::int n from object_journey_automations where journey_id = ${empty}`)).toBe(0);
  });

  it('jornada de venda: só exclui se vazia, não padrão e sem duplicação apontando para ela', async () => {
    const vazia = (await carlos.post('/admin/journeys', { name: `Venda vazia ${stamp}`, description: null, segments: [], copyFromId: null })).json().id;
    const destino = (await carlos.post('/admin/journeys', { name: `Venda destino ${stamp}`, description: null, segments: [], copyFromId: null })).json().id;
    const [dest] = (await ctx.db.execute(sql`select key from pipelines where id = ${destino}`)).rows as { key: string }[];
    const r = await carlos.post(`/admin/journeys/${vazia}/automations`, { nome: 'Duplica', ativo: true, gatilho: { tipo: 'ganha', excecoes: [] }, acoes: [{ tipo: 'duplicar', jornada: dest!.key, etapa: null, responsavel: 'mesmo' }] });
    expect(r.statusCode, r.body).toBe(201);
    expect((await carlos.del(`/admin/journeys/${destino}`)).statusCode).toBe(422); // referenciada pela duplicação
    expect((await carlos.del(`/admin/journeys/${vazia}`)).statusCode).toBe(204);
    expect((await carlos.del(`/admin/journeys/${destino}`)).statusCode).toBe(204);
    expect(await count(sql`select count(*)::int n from pipelines where id in (${vazia}, ${destino})`)).toBe(0);

    const [def] = (await ctx.db.execute(sql`select id from pipelines where tenant_id = ${tenantId} and is_default limit 1`)).rows as { id: string }[];
    expect((await carlos.del(`/admin/journeys/${def!.id}`)).statusCode).toBe(422);
    const [used] = (await ctx.db.execute(sql`select p.id from pipelines p where p.tenant_id = ${tenantId} and not p.is_default and exists (select 1 from opportunities o where o.pipeline_id = p.id) limit 1`)).rows as { id: string }[];
    if (used) expect((await carlos.del(`/admin/journeys/${used.id}`)).statusCode).toBe(422);
  });
});
