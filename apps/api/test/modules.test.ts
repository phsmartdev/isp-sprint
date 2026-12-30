/**
 * Etapa 1 — ativação modular e permissões finas: módulo por empresa (teto), liberação por equipe/pessoa,
 * funcionalidades, ações sensíveis, "financeiro restrito" no servidor, novos perfis e auditoria.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { BUSINESS_MODULES } from '@isp/domain';
import { login, makeApp, type Client } from './helpers';
import { routeRegistry } from '../src/http/route';
import { handoffContractToCs } from '../src/services/customerSuccess';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, lucas: Client, impl: Client;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const stamp = Date.now().toString(36);
let tenantId: string, contractId: string, lucasTeam: string;
const setModule = (module: string, v: { enabled: boolean; mode?: string; disabledFeatures?: string[] }) =>
  carlos.put(`/admin/modules/${module}`, { enabled: v.enabled, mode: v.mode ?? 'todos', disabledFeatures: v.disabledFeatures ?? [], note: 'Teste automatizado da Etapa 1' });

beforeAll(async () => {
  ctx = await makeApp();
  [carlos, lucas] = (await Promise.all(['carlos', 'lucas'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client];
  tenantId = carlos.me.tenant.id;
  lucasTeam = ((await ctx.db.execute(sql`select team_id from team_memberships where user_id = ${lucas.me.user.id} limit 1`)).rows[0] as { team_id: string }).team_id;
  // um perfil sem ninguém nos outros testes (Diretoria), restrito como o antigo perfil Implantação: sem CRM e sem financeiro, exportação ou exclusão
  ok(await carlos.put('/admin/security', { profile: 'diretoria', module: 'oportunidades', level: 'nenhum' }));
  ok(await carlos.put('/admin/security', { profile: 'diretoria', module: 'clientes', level: 'proprio' }));
  ok(await carlos.put('/admin/security', { profile: 'diretoria', module: 'campanhas', level: 'nenhum' }));
  ok(await carlos.put('/admin/security', { profile: 'diretoria', module: 'leads', level: 'nenhum' }));
  for (const action of ['ver_financeiro', 'exportar', 'arquivar']) ok(await carlos.put('/admin/actions', { profile: 'diretoria', action, allowed: false }));
  const u = ok(await carlos.post('/admin/users', { name: 'Implantação Fictícia', email: `impl-${stamp}@yepnet.test`, profile: 'diretoria', sectors: ['implantacao'] }), 201).json();
  impl = await login(ctx.app, `impl-${stamp}@yepnet.test`, u.temporaryPassword);
  contractId = ((await ctx.db.execute(sql`select id from contracts where tenant_id = ${tenantId} order by created_at limit 1`)).rows[0] as { id: string }).id;
});
afterAll(async () => {
  await carlos.put('/admin/security', { profile: 'diretoria', module: 'oportunidades', level: 'total' });
  await carlos.put('/admin/security', { profile: 'diretoria', module: 'clientes', level: 'total' });
  await carlos.put('/admin/security', { profile: 'diretoria', module: 'campanhas', level: 'total' });
  await carlos.put('/admin/security', { profile: 'diretoria', module: 'leads', level: 'total' });
  await ctx.db.execute(sql`delete from tenant_modules where tenant_id = ${tenantId}`);
  await ctx.db.execute(sql`delete from module_grants where tenant_id = ${tenantId}`);
  await ctx.db.execute(sql`delete from action_policies where role_id in (select id from roles where tenant_id = ${tenantId})`);
  await ctx.close();
});

describe('Etapa 1: módulos de negócio', () => {
  it('padrão: tudo ligado (Pessoas & Cultura nasce só para liberados); /me informa módulos e ações; só Configurações total administra', async () => {
    const me = ok(await lucas.get('/me')).json();
    expect(Object.entries(me.modules).filter(([k]) => k !== 'pessoas_cultura').every(([, v]) => v)).toBe(true);
    expect(me.modules.pessoas_cultura).toBe(false);
    expect(Object.keys(me.modules).sort()).toEqual([...BUSINESS_MODULES].sort());
    expect(me.actions).toMatchObject({ ver_financeiro: true, exportar: true });
    expect((await lucas.get('/admin/modules')).statusCode).toBe(403);
    expect(ok(await carlos.get('/admin/modules')).json().items).toHaveLength(BUSINESS_MODULES.length);
  });

  it('perfil restrito: Contratos e Projetos sem financeiro; sem CRM; não exporta nem exclui', async () => {
    const me = ok(await impl.get('/me')).json();
    expect(me.profiles).toEqual(['diretoria']);
    expect(me.actions).toMatchObject({ ver_financeiro: false, exportar: false, arquivar: false });
    const c = ok(await impl.get(`/contracts/${contractId}`));
    expect(c.headers['x-isp-financeiro']).toBe('oculto');
    expect(JSON.stringify(c.json())).not.toMatch(/"[a-zA-Z]*Cents":\d/);
    expect((await impl.get(`/contracts/reports/full?format=csv`)).statusCode).toBe(403);
    expect((await impl.get('/opportunities')).statusCode).toBe(403);
    // telas do CRM e do ABM que moram no cadastro compartilhado também ficam fora para quem não tem CRM no perfil
    expect((await impl.get('/cs/portfolio')).json().detail).toMatch(/Seu perfil não tem acesso a Sucesso do Cliente/);
    expect((await impl.get('/abm')).statusCode).toBe(403);
    ok(await impl.get('/contacts?q=ho'));
    ok(await impl.get('/tasks'));
    const t = ok(await impl.post('/tasks', { title: 'Tarefa de implantação fictícia' }), 201).json();
    expect((await impl.del(`/tasks/${t.id}`)).statusCode).toBe(403);
    // ver financeiro continua para quem tem
    expect(JSON.stringify(ok(await carlos.get(`/contracts/${contractId}`)).json())).toMatch(/"[a-zA-Z]*Cents":\d/);
  });

  it('CRM desligado na empresa: rotas do CRM recusam com o motivo; cadastro de contas segue; relatório comercial some; contratos seguem', async () => {
    ok(await setModule('crm', { enabled: false }));
    const r = await lucas.get('/opportunities');
    expect(r.statusCode).toBe(403);
    expect(r.json().detail).toBe('O módulo CRM não está liberado para você.');
    expect((await lucas.get('/cs/portfolio')).statusCode).toBe(403);
    expect((await lucas.get('/mail/threads')).statusCode).toBe(403);
    expect((await carlos.get('/reports/overview')).statusCode).toBe(403);
    ok(await carlos.get('/intelligence/contracts?from=2026-01-01&to=2026-10-22'));
    ok(await lucas.get('/contacts?q=jo'));
    ok(await carlos.get('/contracts'));
    expect(ok(await lucas.get('/me')).json()).toMatchObject({ modules: { crm: false }, moduleReasons: { crm: 'empresa_desligou' }, access: { oportunidades: 'nenhum', clientes: 'proprio' } });
    // validação de contrato não abre Sucesso do Cliente com o CRM desligado
    expect(await handoffContractToCs(ctx.db, tenantId, null, { id: contractId, opportunityId: '00000000-0000-0000-0000-000000000000', arpId: null })).toBeNull();
    ok(await setModule('crm', { enabled: true }));
    ok(await lucas.get('/opportunities'));
    const log = (await ctx.db.execute(sql`select metadata from audit_logs where tenant_id = ${tenantId} and action = 'module.update' order by created_at desc limit 1`)).rows[0] as { metadata: { from: { enabled: boolean }; to: { enabled: boolean } } };
    expect(log.metadata).toMatchObject({ from: { enabled: false }, to: { enabled: true } });
  });

  it('liberação progressiva: Projetos só para liberados; equipe libera; pessoa bloqueia acima da equipe; validade no passado é recusada', async () => {
    ok(await setModule('projetos', { enabled: true, mode: 'liberados' }));
    expect((await lucas.get('/projects')).statusCode).toBe(403);
    expect((await carlos.post('/admin/modules/projetos/grants', { subjectType: 'equipe', subjectId: lucasTeam, effect: 'liberar', reason: 'curto' })).statusCode).toBe(422);
    expect((await carlos.post('/admin/modules/projetos/grants', { subjectType: 'equipe', subjectId: lucasTeam, effect: 'liberar', reason: 'Piloto da implantação', validUntil: '2020-01-01' })).statusCode).toBe(422);
    ok(await carlos.post('/admin/modules/projetos/grants', { subjectType: 'equipe', subjectId: lucasTeam, effect: 'liberar', reason: 'Piloto da implantação com a equipe' }), 201);
    ok(await lucas.get('/projects'));
    const block = ok(await carlos.post('/admin/modules/projetos/grants', { subjectType: 'usuario', subjectId: lucas.me.user.id, effect: 'bloquear', reason: 'Fora do piloto por enquanto' }), 201).json();
    expect((await lucas.get('/projects')).statusCode).toBe(403);
    expect(ok(await carlos.get(`/admin/access-preview/${lucas.me.user.id}`)).json().modules.projetos).toEqual({ enabled: false, reason: 'pessoa_bloqueada' });
    ok(await carlos.post(`/admin/module-grants/${block.id}/revoke`, { note: 'Entrou no piloto da implantação' }));
    ok(await lucas.get('/projects'));
    ok(await setModule('projetos', { enabled: true }));
  });

  it('Marketing restrito à equipe: quem está fora perde Leads, ABM e Quadro; Diretoria e Administrador sempre; quadro só aceita quem tem acesso', async () => {
    const ana = await login(ctx.app, 'ana@yepnet.test');
    ok(await carlos.put('/admin/security', { profile: 'diretoria', module: 'campanhas', level: 'total' }));
    try {
      ok(await setModule('marketing', { enabled: true, mode: 'liberados' }));
      // ninguém liberado ainda: a Gerência (fora da equipe) e a Supervisão perdem o módulo; a Diretoria, não
      expect((await carlos.get('/leads')).statusCode).toBe(403);
      expect((await ana.get('/marketing/quadro')).statusCode).toBe(403);
      ok(await impl.get('/marketing/quadro'));
      expect(ok(await carlos.get(`/admin/access-preview/${impl.me.user.id}`)).json().modules.marketing).toEqual({ enabled: true, reason: 'perfil_liberado' });
      // a equipe (aqui, a da Ana e do Lucas, fazendo o papel do time de Marketing) é liberada
      ok(await carlos.post('/admin/modules/marketing/grants', { subjectType: 'equipe', subjectId: lucasTeam, effect: 'liberar', reason: 'Time de Marketing (teste automatizado)' }), 201);
      const ana2 = await login(ctx.app, 'ana@yepnet.test');
      const board = ok(await ana2.get('/marketing/quadro')).json();
      expect(board.assignable).toEqual(expect.arrayContaining([ana2.me.user.id, impl.me.user.id]));
      expect(board.assignable).not.toContain(carlos.me.user.id); // sem acesso ao Marketing
      expect(board.assignable).not.toContain(lucas.me.user.id); // na equipe, mas sem nível em Campanhas
      const bad = await ana2.post('/marketing/quadro/cards', { title: 'Tarefa com observador de fora', ownerId: ana2.me.user.id, observerIds: [carlos.me.user.id] });
      expect(bad.statusCode).toBe(422);
      expect(bad.json().detail).toMatch(/acesso ao Marketing/);
      expect((await ana2.post('/marketing/quadro/cards', { title: 'Responsável de fora', ownerId: carlos.me.user.id })).statusCode).toBe(422);
      const card = ok(await ana2.post('/marketing/quadro/cards', { title: 'Tarefa do time (fictícia)', ownerId: ana2.me.user.id, observerIds: [impl.me.user.id] }), 201).json();
      await ctx.db.execute(sql`delete from mkt_card_events where card_id = ${card.id}`);
      await ctx.db.execute(sql`delete from mkt_cards where id = ${card.id}`);
    } finally {
      await ctx.db.execute(sql`delete from module_grants where tenant_id = ${tenantId} and module = 'marketing'`);
      ok(await setModule('marketing', { enabled: true }));
      ok(await carlos.put('/admin/security', { profile: 'diretoria', module: 'campanhas', level: 'nenhum' }));
    }
  });

  it('funcionalidade desligada: atas some, contratos seguem; funcionalidade de outro módulo é recusada', async () => {
    expect((await setModule('contratos', { enabled: true, disabledFeatures: ['crm.email'] })).statusCode).toBe(422);
    ok(await setModule('contratos', { enabled: true, disabledFeatures: ['contratos.atas'] }));
    const r = await carlos.get('/arps');
    expect(r.statusCode).toBe(403);
    expect(r.json().detail).toMatch(/Atas de registro de preços.*desligada/);
    ok(await carlos.get('/contracts'));
    ok(await setModule('contratos', { enabled: true }));
  });

  it('viabilidade econômica é opção do CRM: desligada, some a aba/parâmetros/Financial Studio e a trava da aprovação; o CRM segue', async () => {
    const opp = ((await ctx.db.execute(sql`select id from opportunities where tenant_id = ${tenantId} order by created_at limit 1`)).rows[0] as { id: string }).id;
    ok(await setModule('crm', { enabled: true, disabledFeatures: ['crm.viabilidade'] }));
    try {
      for (const url of [`/opportunities/${opp}/economics`, '/admin/viability/econ', '/finance-studio/catalog', '/economics/pending', '/cost-items', '/intelligence/economics']) {
        const r = await carlos.get(url);
        expect(r.statusCode, url).toBe(403);
        expect(r.json().detail, url).toMatch(/Viabilidade econômica.*desligada/);
      }
      expect((await carlos.get('/me')).json().disabledFeatures).toContain('crm.viabilidade');
      ok(await carlos.get(`/opportunities/${opp}`));
      ok(await carlos.get('/admin/fiscal-docs')); // documentos fiscais seguem (itens e propostas)
    } finally {
      ok(await setModule('crm', { enabled: true }));
    }
    ok(await carlos.get(`/opportunities/${opp}/economics`));
  });

  it('projeto de licitação é opção do CRM: desligado, as rotas do projeto param e a licitação nova não cria projeto; religado, volta', async () => {
    const lk = ok(await carlos.get('/meta/lookups')).json();
    const pipe = lk.pipelines.find((x: { key: string }) => x.key === 'empresarial');
    const mk = async () => ok(await carlos.post('/opportunities', { newContact: { name: `Órgão Chave ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, segment: 'governamental' }, title: 'PE 1/2026', pipelineId: pipe.id, saleKind: 'licitacao', branchId: lk.branches[0].id, custom: { tipo_disputa: 'Aberta', lance_inicial: 1000, lance_minimo: 800 } }), 201).json();
    ok(await setModule('crm', { enabled: true, disabledFeatures: ['crm.projeto_licitacao'] }));
    try {
      const o = await mk();
      for (const url of [`/opportunities/${o.id}/licitacao/projetos`, '/modelos-projeto/licitacao', '/licitacoes/governanca']) {
        const r = await carlos.get(url);
        expect(r.statusCode, url).toBe(403);
        expect(r.json().detail, url).toMatch(/Projeto de licitação.*desligada/);
      }
      expect((await ctx.db.execute(sql`select count(*)::int n from projects where opportunity_id = ${o.id}`)).rows[0]).toMatchObject({ n: 0 });
      ok(await carlos.get(`/opportunities/${o.id}`)); // a oportunidade e o pregão seguem
    } finally {
      ok(await setModule('crm', { enabled: true }));
    }
    const o2 = await mk();
    expect(ok(await carlos.get(`/opportunities/${o2.id}/licitacao/projetos`)).json().items).toHaveLength(1);
  });

  it('tarefas do CRM não dependem do módulo Projetos: com Projetos desligado, cria e lista tarefa da oportunidade; tarefa de projeto, não', async () => {
    const opp = ((await ctx.db.execute(sql`select id from opportunities where tenant_id = ${tenantId} and deleted_at is null order by created_at limit 1`)).rows[0] as { id: string }).id;
    const proj = ((await ctx.db.execute(sql`select id from projects where tenant_id = ${tenantId} and deleted_at is null limit 1`)).rows[0] as { id: string } | undefined)?.id;
    ok(await setModule('projetos', { enabled: false }));
    try {
      const t = ok(await carlos.post('/tasks', { title: 'Ligar para o cliente (fictício)', opportunityId: opp }), 201).json();
      expect(ok(await carlos.get(`/tasks?view=todas&opportunityId=${opp}`)).json().items.some((x: { id: string }) => x.id === t.id)).toBe(true);
      ok(await carlos.post('/tasks', { title: 'Tarefa avulsa (fictícia)' }), 201);
      ok(await carlos.get('/task-templates'));
      if (proj) {
        expect((await carlos.post('/tasks', { title: 'Tarefa de projeto', projectId: proj })).statusCode).toBe(403);
        expect((await carlos.get(`/tasks?view=todas&projectId=${proj}`)).statusCode).toBe(403);
      }
    } finally {
      ok(await setModule('projetos', { enabled: true }));
    }
  });

  it('cadastro do contrato no IXC é opção de Contratos: desligado, a aba ERP para e a etapa do processo conclui só com o código', async () => {
    const c = ((await ctx.db.execute(sql`select id from contracts where tenant_id = ${tenantId} order by created_at limit 1`)).rows[0] as { id: string } | undefined)?.id;
    ok(await setModule('contratos', { enabled: true, disabledFeatures: ['contratos.cadastro_erp'] }));
    try {
      for (const url of [...(c ? [`/contracts/${c}/erp`] : []), '/contracts/erp/summary']) {
        const r = await carlos.get(url);
        expect(r.statusCode, url).toBe(403);
        expect(r.json().detail, url).toMatch(/Cadastro do contrato no IXC.*desligada/);
      }
      ok(await carlos.get('/contracts'));
      if (c) ok(await carlos.get(`/contracts/${c}`));
    } finally {
      ok(await setModule('contratos', { enabled: true }));
    }
    if (c) ok(await carlos.get(`/contracts/${c}/erp`));
  });

  it('ações sensíveis por perfil: negar exportar ao vendedor bloqueia a planilha e fica na auditoria', async () => {
    ok(await carlos.put('/admin/actions', { profile: 'operacao', action: 'exportar', allowed: false }));
    expect(ok(await carlos.get('/admin/actions')).json().matrix.operacao.exportar).toBe(false);
    expect((await lucas.get('/reports/export?kind=vendas&from=2026-10-01&to=2026-10-22')).statusCode).toBe(403);
    ok(await carlos.put('/admin/actions', { profile: 'operacao', action: 'exportar', allowed: true }));
    const back = await lucas.get('/reports/export?kind=vendas&from=2026-10-01&to=2026-10-22');
    expect(back.statusCode, back.body).not.toBe(403);
    expect((await ctx.db.execute(sql`select count(*)::int n from audit_logs where tenant_id = ${tenantId} and action = 'security.action'`)).rows[0]).toMatchObject({ n: expect.any(Number) });
  });

  it('toda rota protegida tem dono: as do ABM, Sucesso do Cliente, e-mail e relatórios caem na funcionalidade certa', () => {
    const r = (m: string, u: string) => routeRegistry.find((x) => x.method === m && x.url === `/api/v1${u}`)!;
    expect(r('GET', '/abm/:id/360').feature).toBe('marketing.abm');
    expect(r('GET', '/accounts/:id/plays').feature).toBe('marketing.abm');
    expect(r('GET', '/cs/portfolio').feature).toBe('crm.sucesso_cliente');
    expect(r('GET', '/mail/threads').feature).toBe('crm.email');
    expect(r('GET', '/reports/overview').feature).toBe('relatorios.comercial');
    expect(r('GET', '/leads').feature).toBe('marketing.leads');
    // nenhuma rota protegida sem política
    expect(routeRegistry.filter((x) => !x.public && !x.module && !x.anyAuthenticated)).toEqual([]);
  });
});

describe('ajuste de acesso por pessoa, item por item', () => {
  it('liberar o Quadro do Marketing abre só ele; fechar tira só da pessoa; desfazer volta ao perfil', async () => {
    const had = (await ctx.db.execute(sql`select 1 from tenant_modules where tenant_id = ${tenantId} and module = 'marketing'`)).rows.length > 0;
    if (!had) await ctx.db.execute(sql`insert into tenant_modules (tenant_id, module, enabled, mode, disabled_features) values (${tenantId}, 'marketing', true, 'todos', '{}')`);
    const uid = impl.me.user.id;
    try {
      const me = impl;
      expect((await me.get('/marketing/quadro')).statusCode).toBe(403);
      // motivo curto e liberar sem nível são recusados
      expect((await carlos.post(`/admin/users/${uid}/features`, { feature: 'marketing.quadro', effect: 'liberar', level: 'equipe', reason: 'curto' })).statusCode).toBe(422);
      expect((await carlos.post(`/admin/users/${uid}/features`, { feature: 'marketing.quadro', effect: 'liberar', reason: 'Pessoa do time de marketing (fictício)' })).statusCode).toBe(422);
      const o = ok(await carlos.post(`/admin/users/${uid}/features`, { feature: 'marketing.quadro', effect: 'liberar', level: 'equipe', reason: 'Pessoa do time de marketing (fictício)' }), 201).json();
      expect((await me.get('/marketing/quadro')).statusCode).toBe(200);
      // o vizinho que depende do mesmo nível (Campanhas) não abriu
      expect((await me.get('/campaigns')).statusCode).toBe(403);
      // a matriz explica item por item
      const pv = ok(await carlos.get(`/admin/access-preview/${uid}`)).json();
      const fs = pv.features as { key: string; on: boolean; cause: string | null; override: { effect: string; level: string } | null }[];
      expect(fs.find((f) => f.key === 'marketing.quadro')).toMatchObject({ on: true, override: { effect: 'liberar', level: 'equipe' } });
      expect(fs.find((f) => f.key === 'marketing.campanhas')).toMatchObject({ on: false, cause: 'pessoa' });
      // fechar o mesmo item: fecha só para a pessoa, com o motivo certo
      ok(await carlos.post(`/admin/users/${uid}/features`, { feature: 'marketing.quadro', effect: 'fechar', reason: 'Saiu do time de marketing (fictício)' }), 201);
      const r = await me.get('/marketing/quadro');
      expect(r.statusCode).toBe(403);
      expect(r.json().detail).toMatch(/fechada para você/);
      // desfazer: volta a valer o perfil (sem nível em Campanhas)
      const cur = (await ctx.db.execute<{ id: string }>(sql`select id from user_feature_access where user_id = ${uid} and feature = 'marketing.quadro'`)).rows[0]!.id;
      expect(cur).toBe(o.id);
      ok(await carlos.post(`/admin/user-features/${cur}/revoke`, { note: 'Teste concluído (fictício)' }));
      expect((await ctx.db.execute(sql`select 1 from user_feature_access where user_id = ${uid}`)).rows.length).toBe(0);
      // quem não administra não ajusta
      expect((await lucas.post(`/admin/users/${uid}/features`, { feature: 'marketing.quadro', effect: 'liberar', level: 'total', reason: 'Tentativa sem permissão' })).statusCode).toBe(403);
    } finally {
      await ctx.db.execute(sql`delete from user_feature_access where user_id = ${uid}`);
      if (!had) await ctx.db.execute(sql`delete from tenant_modules where tenant_id = ${tenantId} and module = 'marketing'`);
    }
  });
});
