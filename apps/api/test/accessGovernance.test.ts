/**
 * Central de governança: matriz, prévia de impacto, revisão e lote de ações usam a decisão real da sessão,
 * não gravam antes da hora, respeitam a empresa e não se atropelam quando duas pessoas salvam juntas.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { BUSINESS_MODULES, FEATURES, FEATURE_LEVELS, featureStatus, type BusinessModule } from '@isp/domain';
import { login, makeApp, type Client } from './helpers';
import { authForUser } from '../src/http/context';
import { routeRegistry } from '../src/http/route';
import { authOf, loadSnapshot } from '../src/services/accessGovernance';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, lucas: Client, t: string, team: string;
const other = { tenant: '', user: '', team: '', grant: '' };
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const note = 'Teste automatizado da governança', cfg = (p: object = {}) => ({ enabled: true, mode: 'todos', disabledFeatures: [] as string[], ...p });
const one = async <T,>(q: ReturnType<typeof sql>) => (await ctx.db.execute(q)).rows[0] as T;
const state = async () => JSON.stringify(await one(sql`select (select json_agg(x order by module) from tenant_modules x where tenant_id=${t}) m, (select json_agg(x order by id) from module_grants x where tenant_id=${t}) g, (select json_agg(x order by role_id, action) from action_policies x) a, (select count(*) from audit_logs where tenant_id=${t}) n`));
const clean = async () => { await ctx.db.execute(sql`delete from module_grants where tenant_id=${t}`); await ctx.db.execute(sql`delete from tenant_modules where tenant_id=${t}`); await ctx.db.execute(sql`delete from action_policies where role_id in (select id from roles where tenant_id=${t})`); };

beforeAll(async () => {
  ctx = await makeApp();
  [carlos, lucas] = (await Promise.all(['carlos', 'lucas'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client];
  t = carlos.me.tenant.id; team = (await one<{ team_id: string }>(sql`select team_id from team_memberships where user_id=${lucas.me.user.id} limit 1`)).team_id;
  await clean();
  const slug = `gov-${Date.now().toString(36)}`;
  other.tenant = (await one<{ id: string }>(sql`insert into tenants(name, slug) values ('Outra empresa', ${slug}) returning id`)).id;
  other.user = (await one<{ id: string }>(sql`insert into users(tenant_id,name,email,password_hash) values (${other.tenant},'Pessoa de fora',${`${slug}@fora.test`},'x') returning id`)).id;
  other.team = (await one<{ id: string }>(sql`insert into teams(tenant_id,name) values (${other.tenant},'Equipe de fora') returning id`)).id;
  other.grant = (await one<{ id: string }>(sql`insert into module_grants(tenant_id,module,subject_type,subject_id,effect,reason) values (${other.tenant},'crm','usuario',${other.user},'bloquear','regra da outra empresa') returning id`)).id;
});
afterAll(async () => {
  await clean();
  await ctx.db.execute(sql`delete from module_grants where tenant_id=${other.tenant}`); await ctx.db.execute(sql`delete from users where tenant_id=${other.tenant}`); await ctx.db.execute(sql`delete from teams where tenant_id=${other.tenant}`); await ctx.db.execute(sql`delete from tenants where id=${other.tenant}`);
  await ctx.close();
});

describe('governança de acesso', () => {
  it('o mapa de níveis das funcionalidades bate com o registro de rotas', () => {
    expect(Object.keys(FEATURE_LEVELS).sort()).toEqual(FEATURES.map((f) => f.key).sort());
    for (const f of FEATURES) { const used = new Set(routeRegistry.filter((r) => r.feature === f.key && r.module && r.module !== 'configuracoes').map((r) => r.module!)); if (used.size) for (const m of FEATURE_LEVELS[f.key]) expect(used.has(m), `${f.key}: ${m}`).toBe(true); }
  });

  it('a leitura em lote decide igual à sessão, pessoa a pessoa, em configurações variadas', async () => {
    const users = (await ctx.db.execute<{ id: string }>(sql`select id from users where tenant_id=${t} and active`)).rows;
    const setups = [async () => {}, async () => { ok(await carlos.put('/admin/modules/crm', { ...cfg({ enabled: false }), note })); }, async () => { ok(await carlos.put('/admin/modules/projetos', { ...cfg({ mode: 'liberados' }), note })); ok(await carlos.post('/admin/modules/projetos/grants', { subjectType: 'equipe', subjectId: team, effect: 'liberar', reason: note }), 201); }, async () => { ok(await carlos.post('/admin/modules/projetos/grants', { subjectType: 'usuario', subjectId: lucas.me.user.id, effect: 'bloquear', reason: note, validUntil: '2099-01-01' }), 201); ok(await carlos.put('/admin/actions', { profile: 'operacao', action: 'exportar', allowed: false })); }];
    for (const apply of setups) {
      await apply(); const snap = await loadSnapshot(ctx.db, t);
      expect(snap.people.map((p) => p.userId).sort()).toEqual(users.map((u) => u.id).sort());
      for (const p of snap.people) { const a = authOf(snap, p), b = (await authForUser(ctx.db, t, p.userId))!; for (const k of ['access', 'profileAccess', 'modules', 'moduleReasons', 'actions'] as const) expect(a[k], `${p.name} ${k}`).toEqual(b[k]); expect([...a.disabledFeatures].sort()).toEqual([...b.disabledFeatures].sort()); expect([...a.profiles].sort()).toEqual([...b.profiles].sort()); }
    }
    // a célula da matriz e a prévia contam a mesma coisa
    const col = (ok(await carlos.get('/admin/access-matrix?pageSize=50')).json().columns as { id: string; cells: Record<BusinessModule, { kind: string; on: number; reason: string }> }[]).find((c) => c.id === lucas.me.user.id)!;
    const pv = ok(await carlos.get(`/admin/access-preview/${lucas.me.user.id}`)).json();
    for (const m of BUSINESS_MODULES) expect(col.cells[m].on).toBe(pv.features.filter((f: { module: string; on: boolean }) => f.module === m && f.on).length);
    expect(col.cells.projetos).toMatchObject({ kind: 'bloqueado', on: 0, reason: 'pessoa_bloqueada' }); expect(col.cells.crm.kind).toBe('sem');
    expect(pv.rules).toEqual(expect.arrayContaining([expect.objectContaining({ module: 'projetos', subjectType: 'usuario', effect: 'bloquear' }), expect.objectContaining({ subjectType: 'equipe', effect: 'liberar' })])); expect(pv.teams.length).toBeGreaterThan(0);
    await clean();
  });

  it('a prévia de impacto não grava nada e acerta quem perde acesso quando a mudança é aplicada', async () => {
    const people = (await loadSnapshot(ctx.db, t)).people.map((p) => p.userId), feats = async (id: string) => { const a = (await authForUser(ctx.db, t, id))!; return FEATURES.filter((f) => featureStatus(f.key, a.modules, a.disabledFeatures, a.access).on).length; };
    for (const [m, body] of [['crm', cfg({ enabled: false })], ['contratos', cfg({ disabledFeatures: ['contratos.atas'] })], ['marketing', cfg({ mode: 'liberados' })]] as const) {
      const was = await Promise.all(people.map(feats)), before = await state();
      const r = ok(await carlos.post(`/admin/modules/${m}/impact`, { type: 'modulo', ...body })).json();
      expect(await state()).toBe(before);
      ok(await carlos.put(`/admin/modules/${m}`, { ...body, note }));
      const now = await Promise.all(people.map(feats));
      expect(r.confirmed.lose.items.map((x: { id: string }) => x.id).sort()).toEqual(people.filter((_, i) => now[i]! < was[i]!).sort()); expect(r.confirmed.gain.items.map((x: { id: string }) => x.id).sort()).toEqual(people.filter((_, i) => now[i]! > was[i]!).sort());
      if (m === 'crm') expect(r.confirmed.features.find((f: { key: string }) => f.key === 'relatorios.comercial')).toMatchObject({ external: true });
      await clean();
    }
    const before = await state(), rule = ok(await carlos.post('/admin/modules/crm/impact', { type: 'regra', subjectType: 'usuario', subjectId: lucas.me.user.id, effect: 'bloquear' })).json();
    expect(rule.confirmed.lose.items.map((x: { id: string }) => x.id)).toEqual([lucas.me.user.id]); expect(rule.confirmed.teams.find((x: { id: string }) => x.id === team)).toMatchObject({ affected: 1 }); expect(await state()).toBe(before);
    const act = ok(await carlos.post('/admin/actions/impact', { changes: [{ profile: 'operacao', action: 'exportar', allowed: false }] })).json();
    expect(act.items[0].lose.items.map((x: { id: string }) => x.id)).toContain(lucas.me.user.id); expect(await state()).toBe(before);
    expect((await carlos.post('/admin/modules/crm/impact', { type: 'modulo', ...cfg({ disabledFeatures: ['contratos.atas'] }) })).statusCode).toBe(422);
  });

  it('duas pessoas salvando ao mesmo tempo: a segunda recebe 409 e nada se perde; sem `expected`, o contrato antigo continua', async () => {
    const expected = cfg({ disabledFeatures: ['crm.quadro_tarefas'] });
    const rs = await Promise.all([carlos.put('/admin/modules/crm', { ...cfg({ disabledFeatures: ['crm.email'] }), note, expected }), carlos.put('/admin/modules/crm', { ...cfg({ mode: 'liberados' }), note, expected })]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await one<{ n: number }>(sql`select count(*)::int n from audit_logs where tenant_id=${t} and action='module.update' and metadata->>'note'=${note} and entity_id='crm' and created_at > now() - interval '3 seconds'`)).n).toBeGreaterThanOrEqual(1);
    ok(await carlos.put('/admin/modules/crm', { ...cfg(), note }));
    await clean();
  });

  it('lote de ações: motivo obrigatório, tudo ou nada, repetida recusada, e fica na auditoria com antes e depois', async () => {
    const a = { profile: 'operacao', action: 'exportar', allowed: false }, b = { profile: 'operacao', action: 'arquivar', allowed: false };
    expect((await carlos.put('/admin/actions/batch', { changes: [a], note: 'curto' })).statusCode).toBe(422); expect((await carlos.put('/admin/actions/batch', { changes: [a, a], note })).statusCode).toBe(422);
    const before = await state(); expect((await carlos.put('/admin/actions/batch', { changes: [a, { ...b, allowed: true }], note })).statusCode).toBe(409); expect(await state()).toBe(before);
    ok(await carlos.put('/admin/actions/batch', { changes: [a, b], note }));
    expect(ok(await lucas.get('/me')).json().actions).toMatchObject({ exportar: false, arquivar: false }); expect((await lucas.get('/reports/export?kind=vendas&from=2026-10-01&to=2026-10-22')).statusCode).toBe(403);
    const log = ok(await carlos.get('/admin/logs?group=acesso&pageSize=5')).json(); expect(log.items[0].label).toBe('Alterou ação sensível'); expect(log.items[0].details).toMatch(/Operação · .*permitida → negada\. Motivo: Teste/);
    await clean();
  });

  it('regra nova substitui a do mesmo alvo, guarda a anterior na auditoria e para de valer assim que é retirada', async () => {
    ok(await carlos.put('/admin/modules/projetos', { ...cfg({ mode: 'liberados' }), note })); const rule = (effect: string) => carlos.post('/admin/modules/projetos/grants', { subjectType: 'usuario', subjectId: lucas.me.user.id, effect, reason: note });
    ok(await rule('bloquear'), 201); expect((await lucas.get('/projects')).statusCode).toBe(403);
    const g = ok(await rule('liberar'), 201).json(); ok(await lucas.get('/projects')); expect((await one<{ n: number }>(sql`select count(*)::int n from module_grants where tenant_id=${t} and module='projetos'`)).n).toBe(1);
    ok(await carlos.post(`/admin/module-grants/${g.id}/revoke`, { note })); expect((await lucas.get('/projects')).statusCode).toBe(403); expect((await carlos.post(`/admin/module-grants/${g.id}/revoke`, { note })).statusCode).toBe(404);
    const h = ok(await carlos.get('/admin/logs?module=projetos&pageSize=10')).json().items as { label: string; details: string; entityId: string }[];
    expect(h.every((x) => x.entityId === 'projetos')).toBe(true); expect(h[1]!.details).toMatch(/Liberou a pessoa .* \(antes: bloqueada\)/); expect(h[0]!.details).toMatch(/Retirou a liberação de pessoa/);
    // regra vencida não vale e aparece na revisão
    await ctx.db.execute(sql`insert into module_grants(tenant_id,module,subject_type,subject_id,effect,reason,valid_until) values (${t},'projetos','usuario',${lucas.me.user.id},'liberar','regra antiga de teste','2020-01-01')`);
    expect((await lucas.get('/projects')).statusCode).toBe(403);
    const codes = (ok(await carlos.get('/admin/access-review')).json().items as { code: string; module?: string }[]).filter((x) => x.module === 'projetos').map((x) => x.code); expect(codes).toEqual(expect.arrayContaining(['sem_liberacao', 'vencida_usuario']));
    await clean();
  });

  it('dependência: relatório comercial aparece como parado quando o CRM é desligado; catálogo diz o que o servidor barra', async () => {
    ok(await carlos.put('/admin/modules/crm', { ...cfg({ enabled: false }), note }));
    const items = ok(await carlos.get('/admin/modules')).json().items as { key: string; features: { key: string; state: string; enforced: boolean }[]; dependents: { key: string }[] }[], feat = (k: string) => items.flatMap((m) => m.features).find((f) => f.key === k)!;
    expect(feat('relatorios.comercial')).toMatchObject({ state: 'dependencia', enforced: true }); expect(items.find((m) => m.key === 'crm')!.dependents.map((d) => d.key)).toEqual(['relatorios.comercial']); expect(feat('contratos.contratos').enforced).toBe(false);
    expect((ok(await carlos.get('/admin/access-review')).json().items as { code: string }[]).some((x) => x.code === 'dependencia')).toBe(true);
    await clean();
  });

  it('só quem administra: todas as rotas da central recusam os demais, sem gravar', async () => {
    const before = await state(), id = lucas.me.user.id, grant = '00000000-0000-4000-8000-000000000001';
    for (const r of [lucas.get('/admin/modules'), lucas.get('/admin/access-matrix'), lucas.get('/admin/access-matrix?view=perfil'), lucas.get('/admin/access-matrix?view=equipe'), lucas.get('/admin/access-review'), lucas.get(`/admin/access-preview/${id}`), lucas.get('/admin/logs?group=acesso'), lucas.get('/admin/actions'), lucas.put('/admin/modules/crm', { ...cfg(), note }), lucas.post('/admin/modules/crm/impact', { type: 'modulo', ...cfg() }), lucas.post('/admin/modules/crm/grants', { subjectType: 'usuario', subjectId: id, effect: 'liberar', reason: note }), lucas.post(`/admin/module-grants/${grant}/revoke`, { note }), lucas.put('/admin/actions/batch', { changes: [{ profile: 'operacao', action: 'exportar', allowed: false }], note }), lucas.post('/admin/actions/impact', { changes: [{ profile: 'operacao', action: 'exportar', allowed: false }] })]) expect((await r).statusCode).toBe(403);
    expect((await ctx.app.inject({ url: '/api/v1/admin/access-matrix' })).statusCode).toBe(401); expect(await state()).toBe(before);
  });

  it('outra empresa: não aparece, não é simulada, liberada nem alterada; identificadores manipulados são recusados', async () => {
    expect((await carlos.get(`/admin/access-preview/${other.user}`)).statusCode).toBe(404); expect((await carlos.post(`/admin/module-grants/${other.grant}/revoke`, { note })).statusCode).toBe(404);
    for (const [subjectType, subjectId] of [['usuario', other.user], ['equipe', other.team]]) { expect((await carlos.post('/admin/modules/crm/grants', { subjectType, subjectId, effect: 'liberar', reason: note })).statusCode).toBe(422); expect((await carlos.post('/admin/modules/crm/impact', { type: 'regra', subjectType, subjectId, effect: 'liberar' })).statusCode).toBe(422); }
    expect((await carlos.post('/admin/modules/crm/impact', { type: 'retirar', grantId: other.grant })).statusCode).toBe(404);
    for (const url of ['/admin/access-matrix?pageSize=50', '/admin/access-matrix?view=equipe&pageSize=50', '/admin/access-review', '/admin/modules', `/admin/access-matrix?team=${other.team}`]) expect(ok(await carlos.get(url)).body).not.toMatch(/de fora|da outra empresa/);
    // tenantId no corpo é ignorado
    ok(await carlos.put('/admin/modules/produto', { ...cfg(), note, tenantId: other.tenant })); expect((await one<{ n: number }>(sql`select count(*)::int n from tenant_modules where tenant_id=${other.tenant}`)).n).toBe(0); expect((await one<{ n: number }>(sql`select count(*)::int n from module_grants where id=${other.grant}`)).n).toBe(1);
    for (const url of ['/admin/access-preview/1%27%20or%201=1', '/admin/access-matrix?team=abc', '/admin/access-matrix?pageSize=5000', '/admin/access-matrix?profile=raiz']) expect((await carlos.get(url)).statusCode).toBe(422);
    expect((await carlos.put('/admin/modules/inexistente', { ...cfg(), note })).statusCode).toBe(422); await clean();
  });

  it('a matriz não faz uma consulta por pessoa, busca sem acento e pagina', async () => {
    const pool = (ctx.db as unknown as { $client: { query: (...a: unknown[]) => unknown } }).$client, spy = vi.spyOn(pool, 'query'), count = async (url: string) => { spy.mockClear(); ok(await carlos.get(url)); return spy.mock.calls.length; };
    const small = await count('/admin/access-matrix?pageSize=1'), big = await count('/admin/access-matrix?pageSize=50'); expect(small).toBeGreaterThan(0); expect(big, 'uma a mais é a renovação da sessão').toBeLessThanOrEqual(small + 1); spy.mockRestore();
    const p1 = ok(await carlos.get('/admin/access-matrix?pageSize=2')).json(), p2 = ok(await carlos.get('/admin/access-matrix?pageSize=2&page=2')).json(); expect(p1.columns).toHaveLength(2); expect(p1.columns[0].id).not.toBe(p2.columns[0]?.id); expect(p1.total).toBe(p2.total);
    expect(ok(await carlos.get('/admin/access-matrix?q=LÚCAS')).json().columns.map((c: { id: string }) => c.id)).toContain(lucas.me.user.id);
    const perfil = ok(await carlos.get('/admin/access-matrix?view=perfil')).json(); expect(perfil.columns).toHaveLength(5); const eq = ok(await carlos.get('/admin/access-matrix?view=equipe')).json(); expect(eq.columns[0].cells.crm).toMatchObject({ total: expect.any(Number), on: expect.any(Number) });
  });
});
