/** ABM fase 2: clusters, ficha ABM da conta (evidências, cobertura, alertas) e catálogo de canais com a matriz. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { login, makeApp, type Client } from './helpers';
import * as s from '../src/db/schema';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, lucas: Client;
let acc = '';
beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); lucas = await login(ctx.app, 'lucas@yepnet.test');
  const t = carlos.me.tenant.id, owner = carlos.me.user.id;
  const [c] = await ctx.db.insert(s.contacts).values({ tenantId: t, name: `Prefeitura Ficha ${Date.now()}`, segment: 'governamental', nature: 'publica', ownerId: owner, createdBy: owner }).returning({ id: s.contacts.id });
  acc = c!.id;
  await ctx.db.insert(s.csAssessments).values({ tenantId: t, contactId: acc, kind: 'ipc', data: {}, score: 92, level: 'completa', actorId: owner });
  for (const [name, roles, email] of [['Secretária', ['decisor'], 'sec@pref.gov.br'], ['Diretor de TI', ['gestor_tecnico'], null]] as const) {
    const [p] = await ctx.db.insert(s.people).values({ tenantId: t, name, email }).returning({ id: s.people.id });
    await ctx.db.insert(s.accountStakeholders).values({ tenantId: t, contactId: acc, personId: p!.id, roles: [...roles] });
  }
});
afterAll(async () => { await ctx.close(); });

describe('ABM — clusters, ficha e canais', () => {
  it('clusters da especificação criados uma vez; só a gestão cria', async () => {
    const [a, b] = await Promise.all([carlos.get('/abm/clusters'), carlos.get('/abm/clusters')]);
    expect(a.statusCode, a.body).toBe(200); expect(b.statusCode).toBe(200);
    const names = (await carlos.get('/abm/clusters')).json().items.map((x: { name: string }) => x.name);
    expect(names.slice(0, 4)).toEqual(['Segurança pública', 'Educação', 'Governo digital', 'Enterprise e utilities']);
    expect(names.filter((n: string) => n === 'Educação')).toHaveLength(1);
    expect((await lucas.post('/abm/clusters', { name: 'Saúde' })).statusCode).toBe(403);
    expect((await carlos.post('/abm/clusters', { name: 'educação' })).statusCode).toBe(422);
  });
  it('ficha: CRM só leitura, alertas, cobertura B2G, clusters e trilha', async () => {
    let f = (await carlos.get(`/abm/accounts/${acc}/profile`)).json();
    expect(f.crm).toMatchObject({ score: 92, tier: 1, classKey: null, pending: ['sem_classe'] });
    expect(f.account.market).toBe('B2G');
    expect(f.coverage).toMatchObject({ expected: 4, covered: 1 });
    expect(f.alerts).toEqual(expect.arrayContaining(['Conta sem próximo passo.', 'Conta sem cluster.', 'Sem hipótese registrada.']));
    const seg = f.allClusters.find((c: { name: string }) => c.name === 'Segurança pública').id;
    expect((await carlos.put(`/abm/accounts/${acc}/clusters`, { clusterIds: [seg] })).statusCode).toBe(200);
    expect((await carlos.put(`/abm/accounts/${acc}/profile`, { hypothesis: 'Ampliar videomonitoramento nas escolas', potentialRevenueCents: 50_000_000, portfolio: 'Cidades inteligentes', nextAction: 'Reunião diagnóstica', nextActionOn: '2027-01-20' })).statusCode).toBe(200);
    f = (await carlos.get(`/abm/accounts/${acc}/profile`)).json();
    expect(f.clusters.map((c: { name: string }) => c.name)).toEqual(['Segurança pública']);
    expect(f.profile).toMatchObject({ potentialRevenueCents: 50_000_000, nextAction: 'Reunião diagnóstica' });
    expect(f.alerts).not.toContain('Conta sem próximo passo.');
    expect(f.history.map((h: { type: string }) => h.type)).toEqual(expect.arrayContaining(['clusters_alterados', 'ficha_alterada']));
    // conflito de versão
    expect((await carlos.put(`/abm/accounts/${acc}/profile`, { rowVersion: 99, hypothesis: null, potentialRevenueCents: null, portfolio: null, nextAction: null, nextActionOn: null })).statusCode).toBe(409);
  });
  it('evidências: só link http(s), validação com trilha e arquivamento sem apagar', async () => {
    expect((await carlos.post(`/abm/accounts/${acc}/evidences`, { origin: 'noticia', url: 'javascript:alert(1)', observedOn: '2026-12-01', note: 'Notícia sobre o edital' })).statusCode).toBe(422);
    const r = await carlos.post(`/abm/accounts/${acc}/evidences`, { origin: 'diario_oficial', url: 'https://diario.exemplo.gov.br/2026/12/01', observedOn: '2026-12-01', note: 'Publicação do plano municipal de segurança' });
    expect(r.statusCode, r.body).toBe(201); const id = r.json().id;
    expect((await carlos.patch(`/abm/evidences/${id}`, { validation: 'validada' })).statusCode).toBe(200);
    let f = (await carlos.get(`/abm/accounts/${acc}/profile`)).json();
    expect(f.evidenceSummary).toMatchObject({ validada: 1 });
    expect((await carlos.post(`/abm/evidences/${id}/archive`, { reason: 'Link desatualizado' })).statusCode).toBe(200);
    f = (await carlos.get(`/abm/accounts/${acc}/profile`)).json();
    expect(f.evidences).toHaveLength(0); expect(f.archivedEvidences).toBe(1);
  });
  it('conta fora da carteira não abre a ficha', async () => {
    expect((await lucas.get(`/abm/accounts/${acc}/profile`)).statusCode).toBe(404);
  });
  it('canais: catálogo padrão em avaliação, ativar exige responsável, matriz versionada', async () => {
    const d = (await carlos.get('/abm/channels')).json();
    expect(d.items.length).toBeGreaterThanOrEqual(21);
    expect(d.items.every((c: { status: string }) => c.status === 'em_avaliacao' || c.status === 'ativo' || c.status === 'inativo')).toBe(true);
    expect(d.matrix.pagos).toEqual(['Seletiva', 'Média', 'Alta']);
    const li = d.items.find((c: { name: string }) => c.name === 'LinkedIn');
    expect((await carlos.patch(`/abm/channels/${li.id}`, { rowVersion: li.rowVersion, status: 'ativo' })).statusCode).toBe(422);
    const ok = await carlos.patch(`/abm/channels/${li.id}`, { rowVersion: li.rowVersion, status: 'ativo', ownerId: carlos.me.user.id, kpi: 'Engajamento das contas-alvo', plannedCostCents: 0 });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await lucas.patch(`/abm/channels/${li.id}`, { rowVersion: li.rowVersion + 1, status: 'inativo' })).statusCode).toBe(403);
    const m = { ...d.matrix, pagos: ['Média', 'Média', 'Alta'] };
    expect((await carlos.put('/abm/channels/matrix', { matrix: { ...m, pagos: ['X', 'Média', 'Alta'] }, note: 'teste inválido' })).statusCode).toBe(422);
    expect((await carlos.put('/abm/channels/matrix', { matrix: m, note: 'Pagos médios no Tier 1' })).statusCode).toBe(200);
    expect((await carlos.get('/abm/channels')).json().matrix.pagos).toEqual(['Média', 'Média', 'Alta']);
    // as faixas de Tier continuam lá
    expect((await carlos.get('/abm/plans')).json().bands).toMatchObject({ tier1Above: 90, tier2From: 80 });
    await carlos.put('/abm/channels/matrix', { matrix: d.matrix, note: 'Volta ao padrão' });
  });
});
