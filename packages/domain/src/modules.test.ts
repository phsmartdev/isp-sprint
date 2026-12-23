import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCESS, MODULES, type AccessLevel, type Module } from './access';
import { BUSINESS_MODULES, FEATURES, MODULE_OWNER, accessSummary, featureStatus, defaultTenantModule, featureOn, gateAccess, mergeActions, moduleDecision, redactMoney, routeFeature, type BusinessModule, type ModuleGrant } from './modules';

const all = (v: boolean) => Object.fromEntries(BUSINESS_MODULES.map((m) => [m, v])) as Record<BusinessModule, boolean>;
const today = '2026-10-22';
const user = { id: 'u1', teamIds: ['t1'] };
const g = (p: Partial<ModuleGrant>): ModuleGrant => ({ module: 'projetos', subjectType: 'usuario', subjectId: 'u1', effect: 'liberar', validUntil: null, ...p });

describe('módulos de negócio', () => {
  it('todo módulo técnico tem dono; fundação nunca é desligada', () => {
    expect(Object.keys(MODULE_OWNER).sort()).toEqual([...MODULES].sort());
    const gated = gateAccess(DEFAULT_ACCESS.gerencia, { ...all(true), crm: false, contratos: false });
    expect(gated.oportunidades).toBe('nenhum');
    expect(gated.contratos).toBe('nenhum');
    expect(gated.clientes).toBe('total'); // cadastro compartilhado
    expect(gated.configuracoes).toBe('total');
    expect(gated.projetos).toBe('total');
  });

  it('decisão: empresa é teto; pessoa vence equipe; bloqueio vence; validade vencida não vale', () => {
    const on = defaultTenantModule('projetos');
    expect(moduleDecision(on, [], user, today)).toEqual({ enabled: true, reason: 'todos' });
    expect(moduleDecision({ ...on, enabled: false }, [g({})], user, today).reason).toBe('empresa_desligou');
    const only = { ...on, mode: 'liberados' as const };
    expect(moduleDecision(only, [], user, today).reason).toBe('nao_liberado');
    expect(moduleDecision(only, [g({ subjectType: 'equipe', subjectId: 't1' })], user, today).reason).toBe('equipe_liberada');
    expect(moduleDecision(only, [g({ subjectType: 'equipe', subjectId: 't1' }), g({ effect: 'bloquear' })], user, today).reason).toBe('pessoa_bloqueada');
    expect(moduleDecision(on, [g({ subjectType: 'equipe', subjectId: 't1', effect: 'bloquear' }), g({})], user, today).reason).toBe('pessoa_liberada');
    // Marketing: Diretoria e Administrador sempre (mesmo só para liberados ou com a equipe bloqueada); o bloqueio individual vence
    const mkt = { module: 'marketing' as const, enabled: true, mode: 'liberados' as const, disabledFeatures: [] };
    expect(moduleDecision(mkt, [], { ...user, profiles: ['diretoria'] }, today)).toEqual({ enabled: true, reason: 'perfil_liberado' });
    expect(moduleDecision(mkt, [], { ...user, profiles: ['operacao'] }, today).enabled).toBe(false);
    expect(moduleDecision(mkt, [{ module: 'marketing', subjectType: 'usuario', subjectId: user.id, effect: 'bloquear', validUntil: null }], { ...user, profiles: ['administrador'] }, today).enabled).toBe(false);
    expect(moduleDecision({ ...mkt, enabled: false }, [], { ...user, profiles: ['diretoria'] }, today).enabled).toBe(false);
    // outros módulos não mudam
    expect(moduleDecision({ ...mkt, module: 'pessoas_cultura' }, [], { ...user, profiles: ['diretoria'] }, today).enabled).toBe(false);
    expect(moduleDecision(only, [g({ validUntil: '2026-10-21' })], user, today).reason).toBe('nao_liberado');
    expect(moduleDecision(only, [g({ module: 'crm' })], user, today).reason).toBe('nao_liberado');
  });

  it('funcionalidades: regra de rota e dependência do módulo de origem', () => {
    expect(routeFeature('GET', '/abm/:id/360')).toBe('marketing.abm');
    expect(routeFeature('PUT', '/abm/settings')).toBeNull();
    expect(routeFeature('GET', '/leads/summary')).toBe('marketing.leads');
    expect(routeFeature('GET', '/marketing/digital/seo/dominios')).toBe('marketing.seo'); expect(routeFeature('GET', '/marketing/digital/reputacao/base')).toBe('marketing.digital');
    expect(featureOn('marketing.seo', all(true), [])).toBe(true); expect(featureOn('marketing.seo', all(true), ['marketing.digital'])).toBe(false); expect(featureOn('marketing.digital', all(true), ['marketing.seo'])).toBe(true); expect(defaultTenantModule('marketing').disabledFeatures).toEqual(['marketing.seo']);
    expect(routeFeature('GET', '/tasks')).toBeNull(); // tarefas do CRM não dependem do módulo Projetos
    expect(routeFeature('POST', '/tasks')).toBeNull();
    expect(routeFeature('POST', '/task-templates')).toBe('projetos.tarefas');
    expect(routeFeature('PATCH', '/tasks/:id')).toBeNull(); // a tarefa é compartilhada
    expect(routeFeature('GET', '/activities')).toBe('crm.atividades');
    expect(routeFeature('POST', '/activities')).toBeNull();
    expect(routeFeature('GET', '/arp-import-mappings')).toBe('contratos.atas');
    expect(routeFeature('GET', '/intelligence/contracts')).toBe('relatorios.contratos');
    expect(routeFeature('GET', '/intelligence/overview')).toBe('relatorios.comercial');
    expect(routeFeature('GET', '/contracts/:id')).toBeNull();
    expect(featureOn('relatorios.comercial', { ...all(true), crm: false }, [])).toBe(false);
    expect(featureOn('relatorios.contratos', { ...all(true), crm: false }, [])).toBe(true);
    expect(featureOn('contratos.atas', all(true), ['contratos.atas'])).toBe(false);
  });

  it('ações: qualquer perfil que permita vale; financeiro some da resposta', () => {
    expect(mergeActions([{ action: 'exportar', allowed: false }, { action: 'exportar', allowed: true }]).exportar).toBe(true);
    expect(mergeActions([]).ver_financeiro).toBe(false);
    const r = redactMoney({ id: 'c1', valueCents: 900000, items: [{ unitCents: 100, description: 'Link' }], kpis: { ltv: 10, count: 3 }, at: new Date('2026-01-01') });
    expect(r).toEqual({ id: 'c1', valueCents: null, items: [{ unitCents: null, description: 'Link' }], kpis: { ltv: null, count: 3 }, at: new Date('2026-01-01') });
  });
});

describe('situação da funcionalidade (governança)', () => {
  const full = Object.fromEntries(MODULES.map((m) => [m, 'total'])) as Record<Module, AccessLevel>;
  it('nunca abre o que featureOn fecha, e explica a causa', () => {
    for (const f of FEATURES) for (const m of BUSINESS_MODULES) for (const off of [[], [f.key], ['marketing.digital']]) {
      const en = { ...all(true), [m]: false }, st = featureStatus(f.key, en, off, full);
      expect(st.on, f.key).toBe(featureOn(f.key, en, off, full)); expect(st.cause === null).toBe(st.on);
    }
    expect(featureStatus('marketing.seo', all(true), ['marketing.digital'], full)).toMatchObject({ on: false, cause: 'funcionalidade_maior', blockedBy: 'marketing.digital' });
    expect(featureStatus('relatorios.comercial', { ...all(true), crm: false }, [], full)).toMatchObject({ on: false, cause: 'dependencia', blockedBy: 'crm' });
    expect(featureStatus('contratos.atas', all(true), [], { ...full, contratos: 'nenhum' })).toMatchObject({ on: false, cause: 'perfil' });
  });
  it('resumo: integral conta só o que a empresa mantém ligado; bloqueio explícito aparece como bloqueio', () => {
    expect(accessSummary('contratos', 'todos', all(true), ['contratos.atas'], full)).toEqual({ kind: 'integral', on: 3, total: 3 });
    expect(accessSummary('relatorios', 'todos', { ...all(true), crm: false }, [], full)).toEqual({ kind: 'parcial', on: 1, total: 2 });
    expect(accessSummary('crm', 'pessoa_bloqueada', { ...all(true), crm: false }, [], full)).toMatchObject({ kind: 'bloqueado', on: 0 });
    expect(accessSummary('crm', 'todos', all(true), [], DEFAULT_ACCESS.operacao).on).toBeGreaterThan(0);
  });
});
