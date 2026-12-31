/**
 * Etapa 1 — particionamento modular (22/10/2026).
 *
 * Sete módulos de negócio sobre os módulos técnicos de acesso (`MODULES`). A fundação (autenticação, usuários,
 * cadastros compartilhados, configurações…) não é módulo de negócio e está sempre ligada.
 *
 * Acesso efetivo = o MENOR entre:
 *   1. o módulo de negócio ligado para a empresa (teto) e liberado para a pessoa (equipe / exceção individual);
 *   2. o nível do perfil no módulo técnico (matriz de segurança, como sempre);
 *   3. a funcionalidade ligada na empresa;
 *   4. as ações sensíveis do perfil (exportar, ver financeiro…).
 * Nada aqui amplia acesso: a exceção individual só libera o MÓDULO, o nível continua o do perfil.
 */
import { LEVEL_RANK, mergeLevels, type AccessLevel, type Module } from './access';

export const BUSINESS_MODULES = ['crm', 'marketing', 'produto', 'gestao_time', 'contratos', 'projetos', 'relatorios', 'orcamento', 'pessoas_cultura'] as const;
export type BusinessModule = (typeof BUSINESS_MODULES)[number];
export const BUSINESS_MODULE_LABELS: Record<BusinessModule, string> = {
  crm: 'CRM', marketing: 'Marketing', produto: 'Produto', gestao_time: 'Gestão de Time', contratos: 'Contratos', projetos: 'Projetos', relatorios: 'Relatórios', orcamento: 'Recursos e Orçamento', pessoas_cultura: 'Pessoas & Gestão',
};
export const BUSINESS_MODULE_HINTS: Record<BusinessModule, string> = {
  crm: 'Oportunidades, propostas, aprovações, contas, atividades, Sucesso do Cliente e e-mail.',
  marketing: 'Leads, ABM e campanhas.',
  produto: 'Catálogo de planos e produtos para consulta (o cadastro do catálogo é compartilhado e continua disponível para CRM e Contratos).',
  gestao_time: 'Metas, indicadores, apuração, intervenções e rituais.',
  contratos: 'Contratos, processos por setor, renovações, reajustes, atas e modelos.',
  projetos: 'Projetos, marcos e o quadro de tarefas.',
  relatorios: 'Relatórios e Inteligência; cada seção depende do módulo de origem estar ligado.',
  orcamento: 'Planejamento orçamentário por centro de custo, gastos, Budget Guardião, ferramentas, softwares, contratos, compras e indicadores de custo.',
  pessoas_cultura: 'Pessoas & Gestão: Comunidade (Meu Espaço, feed, comunidades, reconhecimento e comunicados) e Feedback. Começa liberado só para quem a empresa escolher.',
};

/** Dono de negócio de cada módulo técnico. 'fundacao' = cadastro ou serviço compartilhado, nunca desligado. */
export const MODULE_OWNER: Record<Module, BusinessModule | 'fundacao'> = {
  inicio: 'fundacao', configuracoes: 'fundacao',
  clientes: 'fundacao', // contas e pessoas: cadastro compartilhado (Contratos usa sem o CRM)
  atividades: 'fundacao', // agenda e tarefas são compartilhadas (processos de contrato, projetos, CRM)
  oportunidades: 'crm', email: 'crm',
  leads: 'marketing', campanhas: 'marketing',
  contratos: 'contratos', projetos: 'projetos',
  desempenho: 'gestao_time', resultados: 'gestao_time',
  relatorios: 'relatorios', inteligencia: 'relatorios',
  orcamento: 'orcamento',
  pessoas: 'pessoas_cultura',
};

// ------------------------------------------------------------------ funcionalidades
export type FeatureDef = {
  key: string; module: BusinessModule; label: string;
  /** módulos de negócio que também precisam estar ligados */ requires?: BusinessModule[];
  /** funcionalidade maior que também precisa estar ligada */ within?: string;
  /** a pessoa precisa de nível em PELO MENOS UM destes módulos técnicos (para telas que moram num cadastro compartilhado) */ needs?: Module[];
};
export const FEATURES = [
  { key: 'crm.oportunidades', module: 'crm', label: 'Oportunidades, propostas e aprovações' },
  { key: 'crm.contas', module: 'crm', label: 'Lista e ficha de contas', needs: ['oportunidades'] },
  // abas da ficha da conta liberadas como opção do módulo (pedido do Paulo, 30/11/2026)
  { key: 'crm.conta_financeiro', module: 'crm', label: 'Aba Financeiro da conta (faturas e títulos do IXC; os valores ainda pedem "ver financeiro" no perfil)', needs: ['clientes'] },
  { key: 'crm.conta_brindes', module: 'crm', label: 'Aba Brindes da conta (brindes, apoios e patrocínios enviados)', needs: ['clientes'] },
  { key: 'crm.atividades', module: 'crm', label: 'Agenda de atividades comerciais', needs: ['oportunidades'] },
  { key: 'crm.sucesso_cliente', module: 'crm', label: 'Sucesso do Cliente (jornadas, kickoff, pesquisas)', needs: ['oportunidades'] },
  { key: 'crm.email', module: 'crm', label: 'E-mail corporativo' },
  { key: 'crm.chamados', module: 'crm', label: 'Chamados no GLPI a partir da negociação', needs: ['oportunidades'] },
  { key: 'crm.viabilidade', module: 'crm', label: 'Viabilidade econômica (motor financeiro, envelope fiscal, Financial Studio e decisão da viabilidade)', needs: ['oportunidades'] },
  { key: 'crm.quadro_tarefas', module: 'crm', label: 'Quadro de Tarefas do Comercial e Contratos (planejamento semanal, capacidade 70/20/10 e Sprint)', needs: ['atividades'] },
  { key: 'crm.quadro_sucesso', module: 'crm', label: 'Quadro de Tarefas do Sucesso do Cliente', needs: ['atividades'] },
  { key: 'crm.projeto_licitacao', module: 'crm', label: 'Projeto de licitação (rito em etapas, planejamento, prazos pelo edital, RACI, aprovações e Gantt)', needs: ['oportunidades'], requires: ['projetos'] },
  { key: 'marketing.leads', module: 'marketing', label: 'Leads' },
  { key: 'marketing.abm', module: 'marketing', label: 'ABM', needs: ['leads', 'campanhas'] },
  { key: 'marketing.campanhas', module: 'marketing', label: 'Campanhas' },
  { key: 'marketing.trafego', module: 'marketing', label: 'Gestão de Tráfego Pago', needs: ['campanhas'] },
  { key: 'marketing.studio', module: 'marketing', label: 'Estúdio de Marketing (editorial, aprovações, materiais, Bio e indicadores)', needs: ['campanhas'] },
  { key: 'marketing.digital', module: 'marketing', label: 'Inteligência Digital', needs: ['campanhas'] },
  { key: 'marketing.seo', module: 'marketing', label: 'SEO na Inteligência Digital (Search Console, PageSpeed e auditoria do site; o Google precisa conseguir abrir o site)', needs: ['campanhas'], within: 'marketing.digital' },
  { key: 'marketing.quadro', module: 'marketing', label: 'Quadro de tarefas do Marketing (Sprint, fura-fila, etiquetas, orçamento e brindes)' },
  { key: 'produto.quadro_tarefas', module: 'produto', label: 'Quadro de Tarefas do Produto', needs: ['atividades'] },
  { key: 'produto.catalogo', module: 'produto', label: 'Página de catálogo', needs: ['oportunidades', 'contratos'] },
  { key: 'gestao_time.desempenho', module: 'gestao_time', label: 'Metas e indicadores' },
  { key: 'gestao_time.times', module: 'gestao_time', label: 'Apuração, intervenções e rituais' },
  { key: 'gestao_time.mobile', module: 'gestao_time', label: 'RevOps Gestão no celular (só Gestão, Direção e Administrador)' },
  { key: 'contratos.contratos', module: 'contratos', label: 'Contratos' },
  { key: 'contratos.atas', module: 'contratos', label: 'Atas de registro de preços' },
  { key: 'contratos.modelos', module: 'contratos', label: 'Modelos de contratos e propostas' },
  { key: 'contratos.cadastro_erp', module: 'contratos', label: 'Cadastro do contrato no IXC (Cadastro ERP: preparar, conferir e acompanhar)' },
  { key: 'projetos.projetos', module: 'projetos', label: 'Projetos e marcos' },
  { key: 'projetos.tarefas', module: 'projetos', label: 'Quadro de tarefas' },
  { key: 'relatorios.comercial', module: 'relatorios', label: 'Relatórios e inteligência comercial', requires: ['crm'] },
  { key: 'relatorios.contratos', module: 'relatorios', label: 'Inteligência de contratos', requires: ['contratos'] },
  { key: 'orcamento.planejamento', module: 'orcamento', label: 'Planejamento, gastos, Budget Guardião e indicadores de custo' },
  { key: 'orcamento.recursos', module: 'orcamento', label: 'Ferramentas, softwares, contratos, assinaturas, compras e fornecedores' },
  { key: 'pessoas_cultura.experiencia', module: 'pessoas_cultura', label: 'Comunidade: Meu Espaço, feed, comunidades, perfis, reconhecimento e comunicados' },
  { key: 'pessoas_cultura.desenvolvimento', module: 'pessoas_cultura', label: 'Feedback: feedback situacional, 1:1 e desenvolvimento' },
] as const satisfies readonly FeatureDef[];
export type FeatureKey = (typeof FEATURES)[number]['key'];
export const featureDef = (k: FeatureKey): FeatureDef => FEATURES.find((f) => f.key === k)!;

/**
 * Regras de rota → funcionalidade, para o que mora num módulo técnico compartilhado ou de outro dono.
 * Avaliadas em ordem; a primeira que casa vale. `methods` vazio = todos. Padrões com `:id` como na definição da rota.
 * Rotas que não casam ficam só com a checagem do módulo técnico (cujo dono já desliga o que for preciso).
 */
export const ROUTE_FEATURE_RULES: { prefix: string; exact?: boolean; methods?: string[]; feature: FeatureKey | null }[] = [
  // abas da conta liberadas por opção do módulo
  { prefix: '/contacts/:id/ixc/financeiro', feature: 'crm.conta_financeiro' },
  { prefix: '/accounts/:id/brindes', feature: 'crm.conta_brindes' },
  { prefix: '/stakeholders/:id/brindes', feature: 'crm.conta_brindes' },
  // Pessoas & Gestão
  { prefix: '/pessoas/desenvolvimento', feature: 'pessoas_cultura.desenvolvimento' },
  { prefix: '/pessoas', feature: 'pessoas_cultura.experiencia' },
  // compartilhados que ficam na fundação mesmo começando com um prefixo de módulo
  { prefix: '/abm/settings', feature: null },
  { prefix: '/catalog/plans', feature: null },
  // Marketing
  { prefix: '/leads', feature: 'marketing.leads' },
  { prefix: '/campaigns', feature: 'marketing.campanhas' },
  { prefix: '/marketing/trafego', feature: 'marketing.trafego' },
  { prefix: '/marketing/studio/traffic', feature: 'marketing.trafego' },
  { prefix: '/marketing/studio/entries/:id/traffic', feature: 'marketing.trafego' },
  { prefix: '/marketing/studio', feature: 'marketing.studio' },
  { prefix: '/marketing/digital/seo', feature: 'marketing.seo' },
  { prefix: '/marketing/digital', feature: 'marketing.digital' },
  { prefix: '/home/digital', feature: 'marketing.digital', exact: true },
  { prefix: '/marketing/quadro', feature: 'marketing.quadro' },
  // Quadros de Tarefas dos departamentos (a rota de cada quadro confere a funcionalidade dele)
  { prefix: '/quadros', feature: null },
  { prefix: '/abm', feature: 'marketing.abm' },
  { prefix: '/accounts/:id/cadences', feature: 'marketing.abm' },
  { prefix: '/accounts/:id/coverage', feature: 'marketing.abm' },
  { prefix: '/accounts/:id/plays', feature: 'marketing.abm' },
  { prefix: '/accounts/:id/play-runs', feature: 'marketing.abm' },
  { prefix: '/play-runs', feature: 'marketing.abm' },
  // CRM: viabilidade econômica (aba da oportunidade, decisão, parâmetros, envelope fiscal, custos e Financial Studio)
  { prefix: '/opportunities/:id/economics', feature: 'crm.viabilidade' },
  { prefix: '/economics', feature: 'crm.viabilidade' },
  { prefix: '/admin/viability/econ', feature: 'crm.viabilidade' },
  { prefix: '/admin/viability/envelopes', feature: 'crm.viabilidade' },
  { prefix: '/admin/cost-items', feature: 'crm.viabilidade' },
  { prefix: '/cost-items', feature: 'crm.viabilidade' },
  { prefix: '/finance-studio', feature: 'crm.viabilidade' },
  { prefix: '/intelligence/economics', feature: 'crm.viabilidade' },
  // CRM: projeto de licitação (aba da oportunidade, planejamento, modelo do rito, RACI e aprovações)
  { prefix: '/opportunities/:id/licitacao', feature: 'crm.projeto_licitacao' },
  { prefix: '/projects/:id/licitacao', feature: 'crm.projeto_licitacao' },
  { prefix: '/modelos-projeto/licitacao', feature: 'crm.projeto_licitacao' },
  { prefix: '/licitacoes/aprovacoes', feature: 'crm.projeto_licitacao' },
  { prefix: '/licitacoes/governanca', feature: 'crm.projeto_licitacao' },
  // CRM dentro de módulos técnicos compartilhados
  { prefix: '/cs', feature: 'crm.sucesso_cliente' },
  { prefix: '/surveys', feature: 'crm.sucesso_cliente' },
  { prefix: '/survey-invites', feature: 'crm.sucesso_cliente' },
  { prefix: '/survey-updates', feature: 'crm.sucesso_cliente' },
  { prefix: '/accounts/:id/surveys', feature: 'crm.sucesso_cliente' },
  { prefix: '/accounts/:id/emails', feature: 'crm.email' },
  { prefix: '/mail', feature: 'crm.email' },
  { prefix: '/glpi', feature: 'crm.chamados' },
  { prefix: '/glpi-tickets', feature: 'crm.chamados' },
  { prefix: '/opportunities/:id/glpi-tickets', feature: 'crm.chamados' },
  { prefix: '/activities', exact: true, methods: ['GET'], feature: 'crm.atividades' },
  { prefix: '/activities/calendar', feature: 'crm.atividades' },
  { prefix: '/customers', exact: true, methods: ['GET'], feature: 'crm.contas' },
  // Projetos: só os modelos de tarefa (escrita) e os projetos; a tarefa em si é compartilhada (CRM, contratos, projetos):
  // criar e listar tarefas não depende do módulo Projetos (tarefa ligada a projeto é checada na própria rota)
  { prefix: '/task-templates', methods: ['GET'], feature: null },
  { prefix: '/task-templates', feature: 'projetos.tarefas' },
  { prefix: '/projects', feature: 'projetos.projetos' },
  // Contratos
  { prefix: '/arps', feature: 'contratos.atas' },
  { prefix: '/arp-', feature: 'contratos.atas' },
  { prefix: '/contract-templates', feature: 'contratos.modelos' },
  { prefix: '/contracts/:id/erp', feature: 'contratos.cadastro_erp' },
  { prefix: '/contracts/erp/summary', feature: 'contratos.cadastro_erp' },
  // Relatórios: cada seção exige o módulo de origem
  { prefix: '/intelligence/contracts', feature: 'relatorios.contratos' },
  { prefix: '/intelligence', feature: 'relatorios.comercial' },
  { prefix: '/reports', feature: 'relatorios.comercial' },
  // Recursos e Orçamento
  { prefix: '/budget/assets', feature: 'orcamento.recursos' },
  { prefix: '/budget/resources', feature: 'orcamento.recursos' },
  { prefix: '/budget/purchases', feature: 'orcamento.recursos' },
  { prefix: '/budget', feature: 'orcamento.planejamento' },
];

export function routeFeature(method: string, url: string): FeatureKey | null {
  for (const r of ROUTE_FEATURE_RULES) {
    if (r.methods && !r.methods.includes(method.toUpperCase())) continue;
    const hit = r.exact ? url === r.prefix : url === r.prefix || url.startsWith(r.prefix.endsWith('-') ? r.prefix : `${r.prefix}/`) || (r.prefix.endsWith('-') && url.startsWith(r.prefix));
    if (hit) return r.feature;
  }
  return null;
}

// ------------------------------------------------------------------ ativação
export const RELEASE_MODES = ['todos', 'liberados'] as const;
export type ReleaseMode = (typeof RELEASE_MODES)[number];
export const RELEASE_MODE_LABELS: Record<ReleaseMode, string> = { todos: 'Todos os perfis com acesso', liberados: 'Só equipes e pessoas liberadas' };
export type TenantModule = { module: BusinessModule; enabled: boolean; mode: ReleaseMode; disabledFeatures: string[] };
export type ModuleGrant = { module: BusinessModule; subjectType: 'equipe' | 'usuario'; subjectId: string; effect: 'liberar' | 'bloquear'; validUntil: string | null };

/** Sem configuração gravada = módulo ligado para todos (comportamento anterior à Etapa 1). */
/** Pessoas & Cultura nasce em teste: ligado, mas só para quem a empresa liberar (equipe ou pessoa). */
/** Funcionalidades que começam desligadas (a empresa liga quando for adotar): os Quadros de Tarefas dos departamentos. */
export const OPT_IN_FEATURES: Partial<Record<BusinessModule, string[]>> = { crm: ['crm.quadro_tarefas'], produto: ['produto.quadro_tarefas'], marketing: ['marketing.seo'] }; // Quadro do Sucesso do Cliente vem ligado desde 30/11/2026
export const defaultTenantModule = (module: BusinessModule): TenantModule => ({ module, enabled: true, mode: module === 'pessoas_cultura' ? 'liberados' : 'todos', disabledFeatures: [...(OPT_IN_FEATURES[module] ?? [])] });

export type ModuleDecision = { enabled: boolean; reason: 'empresa_desligou' | 'pessoa_bloqueada' | 'pessoa_liberada' | 'perfil_liberado' | 'equipe_bloqueada' | 'equipe_liberada' | 'todos' | 'nao_liberado' };

/**
 * Perfis que sempre têm o módulo (se a empresa o ligou), mesmo no modo "só equipes e pessoas liberadas"
 * e mesmo com a equipe bloqueada; só o bloqueio individual tira (decisão de 26/11/2026: Marketing restrito ao time
 * de Marketing, com Diretoria e Administrador sempre).
 */
export const ALWAYS_RELEASED_PROFILES: Partial<Record<BusinessModule, readonly string[]>> = { marketing: ['diretoria', 'administrador'] };

/** Decide se o módulo está ligado para a pessoa. A exceção individual vence a da equipe; bloqueio vence liberação no mesmo nível. */
export function moduleDecision(t: TenantModule, grants: ModuleGrant[], user: { id: string; teamIds: string[]; profiles?: readonly string[] }, today: string): ModuleDecision {
  if (!t.enabled) return { enabled: false, reason: 'empresa_desligou' };
  const live = grants.filter((g) => g.module === t.module && (!g.validUntil || g.validUntil >= today));
  const mine = live.filter((g) => g.subjectType === 'usuario' && g.subjectId === user.id);
  if (mine.some((g) => g.effect === 'bloquear')) return { enabled: false, reason: 'pessoa_bloqueada' };
  if (mine.some((g) => g.effect === 'liberar')) return { enabled: true, reason: 'pessoa_liberada' };
  if ((user.profiles ?? []).some((p) => ALWAYS_RELEASED_PROFILES[t.module]?.includes(p))) return { enabled: true, reason: 'perfil_liberado' };
  const teams = live.filter((g) => g.subjectType === 'equipe' && user.teamIds.includes(g.subjectId));
  if (teams.some((g) => g.effect === 'bloquear')) return { enabled: false, reason: 'equipe_bloqueada' };
  if (teams.some((g) => g.effect === 'liberar')) return { enabled: true, reason: 'equipe_liberada' };
  return t.mode === 'todos' ? { enabled: true, reason: 'todos' } : { enabled: false, reason: 'nao_liberado' };
}

/** Zera o nível dos módulos técnicos cujo dono de negócio está desligado para a pessoa. */
export function gateAccess(access: Record<Module, AccessLevel>, enabled: Record<BusinessModule, boolean>): Record<Module, AccessLevel> {
  return Object.fromEntries(Object.entries(access).map(([m, l]) => {
    const owner = MODULE_OWNER[m as Module];
    return [m, owner === 'fundacao' || enabled[owner] ? l : 'nenhum'];
  })) as Record<Module, AccessLevel>;
}

/** Funcionalidade disponível: módulo dela ligado, módulos exigidos ligados, não desligada pela empresa e, se a tela mora num cadastro compartilhado, a pessoa tem nível num dos módulos técnicos dela. */
export function featureOn(key: FeatureKey, enabled: Record<BusinessModule, boolean>, disabledFeatures: string[], access?: Record<Module, AccessLevel>) {
  const f = featureDef(key);
  const needOk = !f.needs || !access || f.needs.some((m) => access[m] && access[m] !== 'nenhum');
  return enabled[f.module] && (f.requires ?? []).every((m) => enabled[m]) && !disabledFeatures.includes(key) && !(f.within && disabledFeatures.includes(f.within)) && needOk;
}

/**
 * Módulos técnicos cujo nível abre as telas de cada funcionalidade (basta um). Só explica o acesso na governança:
 * quem decide continua sendo `featureOn` e o nível exigido em cada rota. Um teste confere este mapa com o registro de rotas.
 */
export const FEATURE_LEVELS: Record<FeatureKey, readonly Module[]> = {
  'crm.oportunidades': ['oportunidades'], 'crm.contas': ['clientes'], 'crm.conta_financeiro': ['clientes'], 'crm.conta_brindes': ['clientes'], 'crm.atividades': ['atividades'],
  'crm.sucesso_cliente': ['clientes'], 'crm.email': ['email'], 'crm.chamados': ['oportunidades'], 'crm.viabilidade': ['oportunidades'], 'crm.quadro_tarefas': ['atividades'],
  'crm.quadro_sucesso': ['atividades'], 'crm.projeto_licitacao': ['oportunidades'],
  'marketing.leads': ['leads'], 'marketing.abm': ['clientes'], 'marketing.campanhas': ['campanhas'], 'marketing.trafego': ['campanhas'], 'marketing.studio': ['campanhas'],
  'marketing.digital': ['campanhas'], 'marketing.seo': ['campanhas'], 'marketing.quadro': ['campanhas'],
  'produto.quadro_tarefas': ['atividades'], 'produto.catalogo': ['oportunidades', 'contratos'],
  'gestao_time.desempenho': ['desempenho'], 'gestao_time.times': ['resultados'], 'gestao_time.mobile': ['inicio'],
  'contratos.contratos': ['contratos'], 'contratos.atas': ['contratos'], 'contratos.modelos': ['contratos'], 'contratos.cadastro_erp': ['contratos'],
  'projetos.projetos': ['projetos'], 'projetos.tarefas': ['atividades'],
  'relatorios.comercial': ['relatorios', 'inteligencia'], 'relatorios.contratos': ['inteligencia'],
  'orcamento.planejamento': ['orcamento'], 'orcamento.recursos': ['orcamento'],
  'pessoas_cultura.experiencia': ['pessoas'], 'pessoas_cultura.desenvolvimento': ['pessoas'],
};

export type FeatureCause = 'modulo' | 'desligada' | 'dependencia' | 'funcionalidade_maior' | 'perfil' | 'pessoa';
export type FeatureStatus = { on: boolean; level: AccessLevel; cause: FeatureCause | null; /** módulo ou funcionalidade que impede */ blockedBy: string | null };
/** A decisão de `featureOn` mais o nível do perfil, com a causa quando não abre. */
export function featureStatus(key: FeatureKey, enabled: Record<BusinessModule, boolean>, disabledFeatures: string[], access: Record<Module, AccessLevel>, companyDisabled: string[] = disabledFeatures): FeatureStatus {
  const f = featureDef(key);
  const level = mergeLevels(FEATURE_LEVELS[key].map((m) => access[m] ?? 'nenhum'));
  if (featureOn(key, enabled, disabledFeatures, access)) return level === 'nenhum' ? { on: false, level, cause: 'perfil', blockedBy: null } : { on: true, level, cause: null, blockedBy: null };
  const no = (cause: FeatureCause, blockedBy: string | null = null): FeatureStatus => ({ on: false, level: 'nenhum', cause, blockedBy });
  if (!enabled[f.module]) return no('modulo', f.module);
  if (companyDisabled.includes(key)) return no('desligada');
  // fechada só para a pessoa (ajuste item por item)
  if (disabledFeatures.includes(key)) return no('pessoa');
  if (f.within && disabledFeatures.includes(f.within)) return no(companyDisabled.includes(f.within) ? 'funcionalidade_maior' : 'pessoa', f.within);
  const missing = (f.requires ?? []).find((m) => !enabled[m]);
  return missing ? no('dependencia', missing) : no('perfil');
}

export type AccessSummary = { kind: 'integral' | 'parcial' | 'sem' | 'bloqueado'; on: number; total: number };
/** Resumo do módulo para a pessoa: funcionalidades abertas entre as que a empresa mantém ligadas. */
export function accessSummary(module: BusinessModule, reason: ModuleDecision['reason'], enabled: Record<BusinessModule, boolean>, disabledFeatures: string[], access: Record<Module, AccessLevel>, companyDisabled: string[] = disabledFeatures): AccessSummary {
  // o total são as funcionalidades que a empresa mantém ligadas (as fechadas só para a pessoa contam como fechadas)
  const live = (FEATURES as readonly FeatureDef[]).filter((f) => f.module === module && !companyDisabled.includes(f.key) && !(f.within && companyDisabled.includes(f.within)));
  const on = live.filter((f) => featureStatus(f.key as FeatureKey, enabled, disabledFeatures, access).on).length;
  if (reason === 'pessoa_bloqueada' || reason === 'equipe_bloqueada') return { kind: 'bloqueado', on, total: live.length };
  return { kind: !on ? 'sem' : on === live.length ? 'integral' : 'parcial', on, total: live.length };
}

export function grantErrors(g: { effect: string; reason: string; validUntil: string | null }, today: string) {
  const e: string[] = [];
  if (g.reason.trim().length < 10) e.push('Explique o motivo (pelo menos 10 caracteres).');
  if (g.validUntil && g.validUntil < today) e.push('A validade não pode estar no passado.');
  return e;
}

// ------------------------------------------------------------------ ações sensíveis
export const SENSITIVE_ACTIONS = ['ver_financeiro', 'exportar', 'validar_contrato', 'editar_valores_contrato', 'arquivar', 'aprovar_viabilidade'] as const;
export type SensitiveAction = (typeof SENSITIVE_ACTIONS)[number];
export const SENSITIVE_ACTION_LABELS: Record<SensitiveAction, string> = {
  ver_financeiro: 'Ver valores financeiros (R$, faturamento, margem, comissão)',
  exportar: 'Exportar planilhas (CSV)',
  validar_contrato: 'Validar cadastro de contrato',
  editar_valores_contrato: 'Alterar valores de contrato',
  arquivar: 'Arquivar e excluir registros',
  aprovar_viabilidade: 'Aprovar ou devolver a viabilidade econômica (gestão e diretoria)',
};

/** Padrão por perfil. Os perfis anteriores à Etapa 1 mantêm tudo (nenhuma mudança de comportamento). */
export const DEFAULT_ACTIONS: Record<string, Record<SensitiveAction, boolean>> = {
  administrador: { ver_financeiro: true, exportar: true, validar_contrato: true, editar_valores_contrato: true, arquivar: true, aprovar_viabilidade: true },
  operacao: { ver_financeiro: true, exportar: true, validar_contrato: true, editar_valores_contrato: true, arquivar: true, aprovar_viabilidade: false },
  supervisor: { ver_financeiro: true, exportar: true, validar_contrato: true, editar_valores_contrato: true, arquivar: true, aprovar_viabilidade: false },
  diretoria: { ver_financeiro: true, exportar: true, validar_contrato: true, editar_valores_contrato: true, arquivar: true, aprovar_viabilidade: true },
  gerencia: { ver_financeiro: true, exportar: true, validar_contrato: true, editar_valores_contrato: true, arquivar: true, aprovar_viabilidade: true },
  relatorios: { ver_financeiro: false, exportar: false, validar_contrato: false, editar_valores_contrato: false, arquivar: false, aprovar_viabilidade: false },
};
/** Vários perfis: vale a permissão se QUALQUER perfil permitir (mesma regra do maior nível na matriz). */
export function mergeActions(rows: { action: string; allowed: boolean }[]): Record<SensitiveAction, boolean> {
  return Object.fromEntries(SENSITIVE_ACTIONS.map((a) => [a, rows.some((r) => r.action === a && r.allowed)])) as Record<SensitiveAction, boolean>;
}

/** Campos monetários que somem da resposta para quem não pode ver financeiro. */
export const isMoneyKey = (k: string) => /(Cents|_cents)$/.test(k) || ['ltv', 'cac', 'margin', 'marginPct', 'payback', 'commission'].includes(k);
export function redactMoney<T>(v: T): T {
  if (Array.isArray(v)) return v.map(redactMoney) as T;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, isMoneyKey(k) && (typeof x === 'number' || typeof x === 'string') ? null : redactMoney(x)])) as T;
  }
  return v;
}


// ------------------------------------------------------------------ ajuste por pessoa, item por item (30/12/2026)

/** Ajuste de uma funcionalidade para uma pessoa: liberar (com nível) ou fechar. Vale acima do perfil; a chave da empresa continua mandando. */
export type FeatureOverride = { id?: string; feature: string; effect: 'liberar' | 'fechar'; level: AccessLevel | null; validUntil?: string | null };

/**
 * Aplica os ajustes da pessoa sobre o nível do perfil (antes de desligar módulos).
 * - liberar: eleva, só para a pessoa, o nível do módulo técnico que abre o item;
 * - o que só abriria por causa dessa elevação, e não foi liberado, fica fechado (liberar um item não abre os vizinhos);
 * - fechar: o item fecha para a pessoa, mesmo com nível no perfil;
 * - item desligado na empresa continua desligado.
 */
export function applyFeatureOverrides(profile: Record<Module, AccessLevel>, companyDisabled: string[], overrides: FeatureOverride[], today: string) {
  const live = overrides.filter((o) => !o.validUntil || o.validUntil >= today);
  const access = { ...profile };
  const opened = new Set<string>(), closed = new Set<string>(), raised = new Set<Module>();
  for (const o of live) {
    if (!(FEATURES as readonly FeatureDef[]).some((f) => f.key === o.feature)) continue;
    if (o.effect === 'fechar') { closed.add(o.feature); continue; }
    if (companyDisabled.includes(o.feature)) continue;
    const m = FEATURE_LEVELS[o.feature as FeatureKey]?.[0];
    if (!m) continue;
    const lv = o.level && o.level !== 'nenhum' ? o.level : 'proprio';
    opened.add(o.feature);
    if (LEVEL_RANK[lv] > LEVEL_RANK[access[m] ?? 'nenhum']) { access[m] = lv; if ((profile[m] ?? 'nenhum') === 'nenhum') raised.add(m); }
  }
  if (raised.size) for (const f of FEATURES as readonly FeatureDef[]) {
    if (opened.has(f.key) || closed.has(f.key)) continue;
    const mods = FEATURE_LEVELS[f.key as FeatureKey] ?? [];
    const fromProfile = mods.some((m) => (profile[m] ?? 'nenhum') !== 'nenhum');
    if (!fromProfile && mods.some((m) => raised.has(m))) closed.add(f.key);
  }
  for (const k of opened) closed.delete(k);
  return { access, personalClosed: [...closed], personalOpened: [...opened] };
}
