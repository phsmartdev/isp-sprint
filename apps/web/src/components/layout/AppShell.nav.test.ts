import { describe, expect, it } from 'vitest';
import { FEATURES, MODULE_OWNER, featureDef, featureOn, type BusinessModule, type FeatureKey } from '@isp/domain';
import { NAV, navFeatureOn, type NavLeaf } from './AppShell';

const leaves: NavLeaf[] = NAV.flatMap((n) => ('children' in n ? n.children : [n]));
const featuresOf = (l: NavLeaf): FeatureKey[] => (!l.feature ? [] : typeof l.feature === 'string' ? [l.feature] : [...l.feature]);

/** Itens da fundação, que existem com qualquer combinação de módulos ligados. */
const FUNDACAO = ['/', '/dados-planejados', '/jornadas', '/times/organograma', '/integracao-ia', '/settings'];

describe('menu e liberação de módulos', () => {
  it('todo item de módulo de negócio declara a funcionalidade que o libera', () => {
    const semFuncionalidade = leaves.filter((l) => !l.feature && !FUNDACAO.includes(l.to)).map((l) => `${l.label} (${l.to})`);
    expect(semFuncionalidade).toEqual([]);
  });

  it('a funcionalidade do item pertence ao módulo de negócio dono do módulo técnico dele', () => {
    const errados = leaves.flatMap((l) => {
      const owner = MODULE_OWNER[l.module];
      if (owner === 'fundacao') return [];
      return featuresOf(l).filter((f) => featureDef(f).module !== owner).map((f) => `${l.label}: ${f} não é de ${owner}`);
    });
    expect(errados).toEqual([]);
  });

  it('desmarcar a funcionalidade na liberação tira o item do menu (e o grupo some quando fica vazio)', () => {
    const enabled = Object.fromEntries(['crm', 'marketing', 'produto', 'gestao_time', 'contratos', 'projetos', 'relatorios', 'orcamento', 'pessoas_cultura'].map((m) => [m, true])) as Record<BusinessModule, boolean>;
    const all = FEATURES.map((f) => f.key) as string[];
    const visible = (disabled: string[]) => leaves.filter((l) => navFeatureOn(l.feature, (f) => featureOn(f, enabled, disabled))).map((l) => l.label);

    expect(visible([])).toEqual(expect.arrayContaining(['Leads', 'Plays/Campanhas', 'E-mail', 'Projetos', 'Inteligência', 'Metas e indicadores']));
    const semMarketing = visible(['marketing.leads', 'marketing.campanhas', 'marketing.abm', 'marketing.quadro']);
    for (const label of ['Leads', 'ABM', 'Plays/Campanhas', 'Brindes', 'Quadro de tarefas']) expect(semMarketing).not.toContain(label);
    expect(visible(['crm.email'])).not.toContain('E-mail');
    expect(visible(['projetos.projetos'])).not.toContain('Projetos');
    // Inteligência fica enquanto uma das duas seções estiver ligada
    expect(visible(['relatorios.comercial'])).toContain('Inteligência');
    expect(visible(['relatorios.comercial', 'relatorios.contratos'])).not.toContain('Inteligência');
    // tudo desligado: sobra só a fundação
    expect(leaves.filter((l) => navFeatureOn(l.feature, (f) => featureOn(f, enabled, all))).map((l) => l.to).sort()).toEqual([...FUNDACAO].sort());
  });
});
