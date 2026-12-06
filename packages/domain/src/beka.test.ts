import { describe, expect, it } from 'vitest';
import { bekaEligible, budgetCheck, canTransitionSkill, costMicroUsd, microUsdToBrlCents, parseSkillMd, pickModel, safeRelPath, validateSkillPackage, type AiModel } from './beka';

describe('Béka · escopo', () => {
  it('só licitação é elegível (B2G não basta)', () => {
    expect(bekaEligible({ saleKind: 'licitacao' })).toBe(true);
    for (const k of ['adesao_ata', 'consumo_contrato', 'venda_consultiva', null, undefined]) expect(bekaEligible({ saleKind: k })).toBe(false);
  });
});

describe('Béka · SKILL.md', () => {
  it('lê frontmatter com texto em bloco, lista, mapa e aspas', () => {
    const r = parseSkillMd(`---\nname: minha-skill\ndescription: >\n  Faz uma coisa\n  em duas linhas.\nallowed-tools: [get_opportunity, get_document_content]\nmetadata:\n  categoria: licitacoes\n  versao: "2"\n---\n# Corpo\nPasso 1.`);
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.frontmatter).toMatchObject({ name: 'minha-skill', description: 'Faz uma coisa em duas linhas.', 'allowed-tools': ['get_opportunity', 'get_document_content'], metadata: { categoria: 'licitacoes', versao: '2' } }); expect(r.body).toBe('# Corpo\nPasso 1.'); }
  });
  it('recusa âncoras, aliases e tags do YAML e arquivo sem frontmatter', () => {
    expect(parseSkillMd('---\nname: &a x\n---\n').ok).toBe(false);
    expect(parseSkillMd('---\nname: !!python/object x\n---\n').ok).toBe(false);
    expect(parseSkillMd('# sem frontmatter').ok).toBe(false);
  });
  it('valida nome, descrição, caminhos e classifica compatibilidade', () => {
    const md = (extra = '') => `---\nname: boa-skill\ndescription: Descreve.\n${extra}---\nUse references/a.md`;
    expect(validateSkillPackage('boa-skill', [{ path: 'SKILL.md', size: 10, text: md() }, { path: 'references/a.md', size: 1, text: 'x' }]).compatibility).toBe('compativel');
    expect(validateSkillPackage('boa-skill', [{ path: 'SKILL.md', size: 10, text: md() }, { path: 'scripts/run.py', size: 1, text: 'print(1)' }]).compatibility).toBe('restricoes');
    expect(validateSkillPackage('boa-skill', [{ path: 'SKILL.md', size: 10, text: md('allowed-tools: bash\n') }]).compatibility).toBe('requer_configuracao');
    expect(validateSkillPackage('boa-skill', [{ path: 'SKILL.md', size: 10, text: md() + '\napi_key: abc' }]).compatibility).toBe('requer_revisao');
    const bad = validateSkillPackage('x', [{ path: 'SKILL.md', size: 10, text: '---\nname: Nome_Ruim\n---\nx' }]);
    expect(bad.compatibility).toBe('incompativel');
    expect(bad.errors.join(' ')).toMatch(/description/);
    expect(safeRelPath('../x')).toBe(false); expect(safeRelPath('/etc/x')).toBe(false); expect(safeRelPath('a\\b')).toBe(false); expect(safeRelPath('references/a.md')).toBe(true);
  });
  it('ciclo de vida: ativa só depois de aprovada; arquivada é final', () => {
    expect(canTransitionSkill('aguardando_revisao', 'ativa')).toBe(false);
    expect(canTransitionSkill('aprovada', 'ativa')).toBe(true);
    expect(canTransitionSkill('arquivada', 'ativa')).toBe(false);
  });
});

describe('Béka · roteamento e custo', () => {
  const models: AiModel[] = [
    { id: '1', provider: 'openai', modelId: 'gpt-economico', label: 'GPT econ', active: true, tier: 'economico' },
    { id: '2', provider: 'anthropic', modelId: 'claude-avancado', label: 'Claude av', active: true, tier: 'avancado' },
    { id: '3', provider: 'anthropic', modelId: 'claude-economico', label: 'Claude econ', active: true, tier: 'economico' },
  ];
  it('econômico GPT para extração, Claude avançado para interpretação complexa, com fallback no outro provedor', () => {
    const all = { openai: true, anthropic: true };
    expect(pickModel({ activity: 'extracao', models, routes: [], available: all })).toMatchObject({ primary: { modelId: 'gpt-economico' }, fallback: { modelId: 'claude-economico' } });
    expect(pickModel({ activity: 'clausulas', models, routes: [], available: all })?.primary.modelId).toBe('claude-avancado');
    expect(pickModel({ activity: 'extracao', models, routes: [{ activity: 'extracao', provider: 'anthropic', modelId: 'claude-economico' }], available: all })?.primary.modelId).toBe('claude-economico');
    expect(pickModel({ activity: 'extracao', models, routes: [], available: { openai: false, anthropic: true } })?.primary.provider).toBe('anthropic');
    expect(pickModel({ activity: 'extracao', models, routes: [], available: { openai: false, anthropic: false } })).toBeNull();
  });
  it('custo em micro-dólares e reais; sem preço = sem custo calculado', () => {
    const micro = costMicroUsd({ input: 1_000_000, output: 100_000, cacheRead: 0 }, { inputPerM: '0.15', outputPerM: '0.60' });
    expect(micro).toBe(210_000);
    expect(microUsdToBrlCents(micro!, 5.5)).toBe(116);
    expect(costMicroUsd({ input: 1, output: 1 }, null)).toBeNull();
  });
  it('orçamento: mês, provedor, oportunidade, execução e alerta', () => {
    const spend = { monthBrlCents: 9_000, providerMonthBrlCents: { openai: 5_000 }, opportunityBrlCents: 400 };
    expect(budgetCheck({ monthlyBrlCents: 10_000 }, spend, { provider: 'openai', brlCents: 2_000, tokens: 10 })).toMatchObject({ ok: false });
    expect(budgetCheck({ perProviderBrlCents: { openai: 5_500 } }, spend, { provider: 'openai', brlCents: 600, tokens: 10 })).toMatchObject({ ok: false });
    expect(budgetCheck({ perOpportunityBrlCents: 500 }, spend, { provider: 'anthropic', brlCents: 200, tokens: 10 })).toMatchObject({ ok: false });
    expect(budgetCheck({ perRunTokens: 100 }, spend, { provider: 'anthropic', brlCents: 0, tokens: 101 })).toMatchObject({ ok: false });
    expect(budgetCheck({ monthlyBrlCents: 10_000, alertPct: 90 }, spend, { provider: 'openai', brlCents: 100, tokens: 10 })).toEqual({ ok: true, alert: true });
    expect(budgetCheck({ monthlyBrlCents: 1 }, spend, { provider: 'openai', brlCents: 100, tokens: 10 }, { override: true })).toMatchObject({ ok: true });
  });
});
