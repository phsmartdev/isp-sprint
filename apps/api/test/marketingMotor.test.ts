/** Marketing no mesmo motor dos quadros (30/12/2026): cartão ↔ tarefa sincronizados nos dois sentidos; o quadro do Marketing é nativo. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client;
const st = Date.now().toString(36);
const ok = <R extends { statusCode: number; body: string }>(r: R, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
let hadRow = false, tid = '';
beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); tid = carlos.me.tenant.id;
  hadRow = (await ctx.db.execute(sql`select 1 from tenant_modules where module = 'marketing' and tenant_id = ${tid}`)).rows.length > 0;
  if (!hadRow) await ctx.db.execute(sql`insert into tenant_modules (tenant_id, module, enabled, mode, disabled_features) values (${tid}, 'marketing', true, 'todos', '{}')`);
  carlos = await login(ctx.app, 'carlos@yepnet.test');
});
afterAll(async () => {
  await ctx.db.execute(sql`update activities set deleted_at = now() where tenant_id = ${tid} and title like ${`%${st}%`}`);
  if (!hadRow) await ctx.db.execute(sql`delete from tenant_modules where module = 'marketing' and tenant_id = ${tid}`);
  await ctx.close();
});

it('cartão do quadro antigo vira tarefa do motor comum e as mudanças passam dos dois lados', async () => {
  // responsável sem cartões em execução (o limite do rito é 3 por pessoa)
  const me = (await ctx.db.execute<{ id: string }>(sql`select id from users where email = 'ana@yepnet.test'`)).rows[0]!.id;
  const card = ok(await carlos.post('/marketing/quadro/cards', { title: `Campanha motor ${st}`, ownerId: me, allocation: 'testes', briefing: 'Briefing **fictício**', priority: 'alta' }), 201).json();
  const [row] = (await ctx.db.execute<{ activity_id: string }>(sql`select activity_id from mkt_cards where id = ${card.id}`)).rows;
  expect(row!.activity_id).toBeTruthy();
  const aid = row!.activity_id;
  let t = ok(await carlos.get(`/tasks/${aid}`)).json();
  expect(t).toMatchObject({ title: `Campanha motor ${st}`, notes: 'Briefing **fictício**', priority: 'alta' });
  expect(t.planning).toMatchObject({ boardKey: 'marketing', category: 'hipotese', marketingCard: { id: card.id } });
  // cartão → tarefa
  const c1 = ok(await carlos.get(`/marketing/quadro/cards/${card.id}`)).json();
  ok(await carlos.patch(`/marketing/quadro/cards/${card.id}`, { rowVersion: c1.rowVersion, column: 'em_execucao', title: `Campanha motor revisada ${st}` }));
  t = ok(await carlos.get(`/tasks/${aid}`)).json();
  expect(t).toMatchObject({ status: 'em_andamento', title: `Campanha motor revisada ${st}` });
  // tarefa → cartão
  ok(await carlos.patch(`/tasks/${aid}`, { rowVersion: t.rowVersion, title: `Campanha pela tarefa ${st}`, status: 'concluida' }));
  const c2 = ok(await carlos.get(`/marketing/quadro/cards/${card.id}`)).json();
  expect(c2).toMatchObject({ title: `Campanha pela tarefa ${st}`, column: 'concluido' });
  expect(c2.completedAt).toBeTruthy();
});

it('tarefa lançada no quadro do Marketing ganha o cartão (orçamento, brindes, estúdio) e aparece nativa no quadro', async () => {
  const t = ok(await carlos.post('/tasks', { title: `Post motor ${st}`, boardKey: 'marketing' }), 201).json();
  const [card] = (await ctx.db.execute<{ id: string; code: number; column: string }>(sql`select id, code, "column" from mkt_cards where activity_id = ${t.id}`)).rows;
  expect(card).toMatchObject({ column: 'backlog' });
  expect(card!.code).toBeGreaterThan(0);
  const board = ok(await carlos.get('/quadros/marketing?includeDone=true')).json();
  const items = board.items.filter((i: { title: string }) => i.title.includes(st));
  expect(items.some((i: { id: string; readOnly: boolean }) => i.id === t.id && !i.readOnly)).toBe(true);
  // nada de espelho duplicado
  expect(items.some((i: { id: string }) => String(i.id).startsWith('mkt:'))).toBe(false);
  // frente principal do Marketing: lançadas no quadro
  expect(items.find((i: { id: string }) => i.id === t.id).front).toMatchObject({ kind: 'quadro' });
});

it('quadro do Marketing: só quem está liberado no módulo entra e conta como pessoa do quadro, seja qual for o cargo', async () => {
  // as pessoas do quadro (capacidade e responsáveis) são as liberadas no módulo
  const plan = ok(await carlos.get('/quadros/marketing/planejamento')).json();
  const allowed = (await ctx.db.execute<{ id: string }>(sql`select id from users where tenant_id = ${tid} and active`)).rows.map((r) => r.id);
  const { usersWithModule } = await import('../src/services/moduleAccess');
  const inModule = await usersWithModule(ctx.db, tid, 'marketing', 'campanhas');
  expect(plan.capacity.people.map((p: { userId: string }) => p.userId).sort()).toEqual([...inModule].filter((u) => allowed.includes(u)).sort());
  // gerente bloqueado no módulo: não abre, não configura e não vê o quadro na configuração
  await ctx.db.execute(sql`insert into module_grants (tenant_id, module, subject_type, subject_id, effect, reason) values (${tid}, 'marketing', 'usuario', ${carlos.me.user.id}, 'bloquear', 'teste fictício')`);
  try {
    const c2 = await login(ctx.app, 'carlos@yepnet.test');
    expect(c2.me.user.id).toBe(carlos.me.user.id);
    expect((await c2.get('/quadros/marketing')).statusCode).toBe(403);
    expect((await c2.put('/quadros/marketing/config', { teamIds: [], wipLimit: 3, wipCountsWaiting: false })).statusCode).toBe(403);
    const cfg = ok(await c2.get('/quadros/configuracao')).json().items as { key: string }[];
    expect(cfg.map((b) => b.key)).not.toContain('marketing');
    // e não pode ser responsável por tarefa do Marketing
    expect((await carlos.post('/tasks', { title: `Sem acesso ${st}`, boardKey: 'marketing', ownerId: carlos.me.user.id })).statusCode).toBe(422);
  } finally {
    await ctx.db.execute(sql`delete from module_grants where tenant_id = ${tid} and module = 'marketing' and subject_id = ${carlos.me.user.id}`);
  }
});

it('pessoas do quadro: a gestão escolhe entre os liberados no módulo, recusa quem não é, e pode voltar ao automático', async () => {
  const items = (await carlos.get('/quadros/configuracao')).json().items as { key: string; candidates: { id: string }[]; members: { id: string }[]; membersAuto: boolean }[];
  const mk = items.find((b) => b.key === 'marketing')!;
  expect(mk.membersAuto).toBe(true);
  expect(mk.members.map((m) => m.id).sort()).toEqual(mk.candidates.map((m) => m.id).sort());
  const pick = mk.candidates.slice(0, 2).map((c) => c.id);
  const put = (memberIds: string[] | null) => carlos.put('/quadros/marketing/config', { teamIds: [], wipLimit: 3, wipCountsWaiting: false, memberIds });
  try {
    ok(await put(pick));
    const plan = ok(await carlos.get('/quadros/marketing/planejamento')).json();
    expect(plan.capacity.people.map((p: { userId: string }) => p.userId).sort()).toEqual([...pick].sort());
    const after = ((await carlos.get('/quadros/configuracao')).json().items as typeof items).find((b) => b.key === 'marketing')!;
    expect(after).toMatchObject({ membersAuto: false });
    expect(after.members.map((m) => m.id).sort()).toEqual([...pick].sort());
    // quem não está liberado no módulo não entra
    const outsider = (await ctx.db.execute<{ id: string }>(sql`select id from users where tenant_id = ${tid} and active and not (id = any(${`{${mk.candidates.map((c) => c.id).join(',')}}`}::uuid[])) limit 1`)).rows[0];
    if (outsider) expect((await put([...pick, outsider.id])).statusCode).toBe(422);
  } finally {
    ok(await put(null));
  }
});
