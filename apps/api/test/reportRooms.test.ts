/** Perfil Relatórios (TV de sala): só leitura, só as telas marcadas, recorte por time, valores e avisos. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { ROOM_SCREENS, ROOM_SCREEN_KEYS } from '@isp/domain';
import { login, makeApp, type Client } from './helpers';
import { routeRegistry } from '../src/http/route';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, tv: Client, id: string, email: string, pass: string, team: string;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const room = (x: object = {}) => ({ screens: ['vendas'], alerts: [], message: null, seconds: 30, teamIds: [], showMoney: false, ...x });
const set = async (x: object) => ok(await carlos.patch(`/admin/users/${id}`, { room: room(x) })), me = async () => ok(await tv.get('/me')).json(), q = '?from=2026-01-01&to=2026-12-31';

beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); email = `sala-${Date.now().toString(36)}@yepnet.test`;
  const u = ok(await carlos.post('/admin/users', { name: 'Sala Comercial', email, profile: 'relatorios', room: room() }), 201).json(); id = u.id; pass = u.temporaryPassword;
  tv = await login(ctx.app, email, pass); team = ok(await carlos.get('/admin/users')).json().teams[0].id;
});
afterAll(async () => { await ctx.close(); });

describe('TV de sala', () => {
  it('toda chamada cadastrada nas telas existe na API', () => {
    const known = new Set(routeRegistry.map((r) => `${r.method} ${r.url.replace('/api/v1', '')}`));
    expect(ROOM_SCREENS.flatMap((x) => x.routes).filter((r) => !known.has(r))).toEqual([]);
    expect(new Set(ROOM_SCREEN_KEYS).size).toBe(ROOM_SCREEN_KEYS.length);
  });
  it('abre só o relatório marcado; os outros, a escrita e o resto do sistema são recusados', async () => {
    expect((await me()).room).toMatchObject({ screens: ['vendas'], seconds: 30 }); ok(await tv.get(`/reports/overview${q}`));
    for (const u of [`/reports/commissions${q}`, `/reports/export${q}&kind=vendas`, '/contracts/dashboard', '/opportunities', '/customers', '/admin/users', '/budget/structure', '/me/mentions']) expect((await tv.get(u)).statusCode, u).toBe(403);
    for (const r of [tv.post('/opportunities', {}), tv.post('/activities', {}), tv.patch(`/admin/users/${id}`, { name: 'Outro' })]) expect((await r).statusCode).toBe(403);
  });
  it('mudar as telas vale na próxima chamada, na ordem escolhida; módulo desligado tira a tela sem apagar a escolha', async () => {
    await set({ screens: ['contratos_atencao', 'comissoes'] }); expect((await me()).room.screens).toEqual(['contratos_atencao', 'comissoes']);
    ok(await tv.get('/contracts/attention')); ok(await tv.get(`/reports/commissions${q}`)); expect((await tv.get(`/reports/overview${q}`)).statusCode).toBe(403); expect((await tv.get('/contracts/dashboard')).statusCode).toBe(403);
    const cur = ok(await carlos.get('/admin/modules')).json().items.find((m: { key: string }) => m.key === 'contratos'), body = (enabled: boolean) => ({ enabled, mode: cur.mode, disabledFeatures: cur.disabledFeatures, note: 'Teste da TV da sala' });
    ok(await carlos.put('/admin/modules/contratos', body(false)));
    try { expect((await me()).room.screens).toEqual(['comissoes']); expect((await tv.get('/contracts/attention')).statusCode).toBe(403); } finally { ok(await carlos.put('/admin/modules/contratos', body(cur.enabled))); }
    expect((await me()).room.screens).toEqual(['contratos_atencao', 'comissoes']);
  });
  it('valores saem ocultos até liberar; com times, os números são só deles', async () => {
    await set({}); expect((await tv.get(`/reports/overview${q}`)).headers['x-isp-financeiro']).toBe('oculto');
    await set({ showMoney: true }); const all = ok(await tv.get(`/reports/overview${q}`)); expect(all.headers['x-isp-financeiro']).toBeUndefined(); expect((await me()).access.relatorios).toBe('total');
    await set({ showMoney: true, teamIds: [team] }); const m = await me(), members = (await ctx.db.execute(sql`select user_id from team_memberships where team_id=${team}`)).rows.map((r) => (r as { user_id: string }).user_id);
    expect(m.access.relatorios).toBe('equipe'); expect([...m.teamMemberIds].sort()).toEqual([...new Set([...members, id])].sort()); expect(m.teamIds).toEqual([]);
    ok(await tv.get(`/reports/overview${q}`)); expect((await carlos.patch(`/admin/users/${id}`, { room: room({ teamIds: ['00000000-0000-4000-8000-000000000000'] }) })).statusCode).toBe(422);
  });
  it('avisos: só os tipos marcados, com o recado', async () => {
    await set({ message: 'Reunião geral às 16h' }); expect(ok(await tv.get('/sala/alertas')).json().items).toEqual([{ key: 'recado', tone: 'info', text: 'Reunião geral às 16h' }]); expect((await tv.get(`/opportunities/recent-wins?since=${new Date().toISOString()}`)).statusCode).toBe(403);
    await ctx.db.execute(sql`insert into activities(tenant_id,type,title,owner_id,due_at) select tenant_id,'ligacao','Atraso fictício',id,now()-interval '2 days' from users where email='lucas@yepnet.test'`);
    await set({ alerts: ['vendas', 'contratos', 'aprovacoes', 'atividades'] }); expect(ok(await tv.get('/sala/alertas')).json().items.map((i: { key: string }) => i.key)).toContain('atividades'); ok(await tv.get(`/opportunities/recent-wins?since=${new Date().toISOString()}`));
    expect((await carlos.get('/sala/alertas')).statusCode).toBe(403);
  });
  it('sem nada marcado não abre nada; não recebe trabalho; sessão longa que cai ao desativar; sair do perfil apaga a configuração', async () => {
    await set({ screens: [] }); const m = await me(); expect(m.room.screens).toEqual([]); expect(new Set(Object.values(m.access))).toEqual(new Set(['nenhum'])); expect((await tv.get(`/reports/overview${q}`)).statusCode).toBe(403);
    expect(ok(await carlos.get('/meta/lookups')).json().users.some((u: { id: string }) => u.id === id)).toBe(false);
    const [s] = (await ctx.db.execute(sql`select extract(epoch from expires_at-now())/86400 as d from sessions where user_id=${id} and revoked_at is null order by expires_at desc limit 1`)).rows as { d: string }[]; expect(Number(s!.d)).toBeGreaterThan(29);
    ok(await carlos.patch(`/admin/users/${id}`, { active: false })); expect((await tv.get('/me')).statusCode).toBe(401); ok(await carlos.patch(`/admin/users/${id}`, { active: true, profile: 'operacao' }));
    expect((await ctx.db.execute(sql`select 1 from report_rooms where user_id=${id}`)).rows).toHaveLength(0);
  });
  it('a matriz de acessos usa a mesma decisão', async () => {
    const d = ok(await carlos.get('/admin/access-matrix?view=perfil')).json(); expect(d.columns.map((c: { id: string }) => c.id)).toContain('relatorios');
  });

  it('relatório de módulo não liberado para a sala: o cadastro mostra o motivo; liberado, aparece na TV. Chamados por visão', async () => {
    const note = 'Teste automatizado da sala de relatórios', [mod] = (await ctx.db.execute(sql`select enabled, mode, disabled_features from tenant_modules where tenant_id=${carlos.me.tenant.id} and module='projetos'`)).rows as { enabled: boolean; mode: string; disabled_features: string[] }[];
    const e2 = `sala2-${Date.now().toString(36)}@yepnet.test`, u2 = ok(await carlos.post('/admin/users', { name: 'Sala Operação', email: e2, profile: 'relatorios', room: room() }), 201).json(), id2 = u2.id as string, tv2 = await login(ctx.app, e2, u2.temporaryPassword);
    const set2 = async (x: object) => ok(await carlos.patch(`/admin/users/${id2}`, { room: room(x) })), me2 = async () => ok(await tv2.get('/me')).json();
    try {
      ok(await carlos.put('/admin/modules/projetos', { enabled: true, mode: 'liberados', disabledFeatures: mod?.disabled_features ?? [], note }));
      await set2({ screens: ['projetos', 'chamados_atribuidos', 'chamados_requisitados'] });
      const st = ok(await carlos.post(`/admin/users/${id2}/room-status`, { screens: ['projetos', 'chamados_atribuidos', 'chamados_requisitados'] })).json();
      expect(st.hidden).toEqual([{ key: 'projetos', label: 'Carteira de projetos', block: { kind: 'modulo', module: 'projetos', reason: 'nao_liberado' } }]);
      expect((await me2()).room.screens).toEqual(['chamados_atribuidos', 'chamados_requisitados']);
      ok(await tv2.get('/dados-planejados?view=requisitados'));
      ok(await carlos.post('/admin/modules/projetos/grants', { subjectType: 'usuario', subjectId: id2, effect: 'liberar', reason: note }), 201);
      expect(ok(await carlos.post(`/admin/users/${id2}/room-status`, { screens: ['projetos'] })).json().hidden).toEqual([]);
      expect((await me2()).room.screens).toEqual(['projetos', 'chamados_atribuidos', 'chamados_requisitados']);
    } finally {
      await ctx.db.execute(sql`delete from module_grants where tenant_id=${carlos.me.tenant.id} and module='projetos' and subject_id=${id2}`);
      await carlos.patch(`/admin/users/${id2}`, { active: false });
      ok(await carlos.put('/admin/modules/projetos', { enabled: mod?.enabled ?? true, mode: mod?.mode ?? 'todos', disabledFeatures: mod?.disabled_features ?? [], note }));
    }
  });
});

