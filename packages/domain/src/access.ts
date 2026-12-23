/**
 * Controle de acesso por MÓDULO e NÍVEL (decisão de 17/10/2026).
 *
 * - Próprio  → o usuário vê e trabalha só a própria carteira (padrão da operação).
 * - Equipe   → vê os times que LIDERA, somados; nunca outros times (padrão da supervisão).
 * - Total    → vê 100% da empresa (padrão da gerência, que também administra Configurações).
 * - Sem acesso → o módulo some do menu e a API recusa.
 *
 * Os níveis valem por PERFIL (sem exceção por usuário) e são editáveis pela gerência
 * em Configurações → Segurança. O servidor é a única autoridade.
 */

export const MODULES = ['inicio', 'leads', 'oportunidades', 'clientes', 'atividades', 'relatorios', 'campanhas', 'contratos', 'projetos', 'desempenho', 'resultados', 'inteligencia', 'email', 'orcamento', 'pessoas', 'configuracoes'] as const;
export type Module = (typeof MODULES)[number];

export const MODULE_LABELS: Record<Module, string> = {
  inicio: 'Início',
  leads: 'Leads',
  oportunidades: 'Oportunidades',
  clientes: 'Contas',
  atividades: 'Atividades',
  relatorios: 'Relatórios',
  campanhas: 'Campanhas',
  contratos: 'Gestão de Contratos',
  orcamento: 'Recursos e Orçamento',
  projetos: 'Projetos e tarefas',
  desempenho: 'Desempenho',
  resultados: 'Gestão de Times',
  inteligencia: 'Inteligência',
  email: 'E-mail',
  pessoas: 'Pessoas & Gestão',
  configuracoes: 'Configurações',
};

export const ACCESS_LEVELS = ['nenhum', 'proprio', 'equipe', 'total'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];
export const LEVEL_LABELS: Record<AccessLevel, string> = { nenhum: 'Sem acesso', proprio: 'Próprio', equipe: 'Equipe', total: 'Total' };
export const LEVEL_RANK: Record<AccessLevel, number> = { nenhum: 0, proprio: 1, equipe: 2, total: 3 };

/** Configurações não tem "carteira": só faz sentido sem acesso ou total. */
export function allowedLevels(m: Module): readonly AccessLevel[] {
  return m === 'configuracoes' ? ['nenhum', 'total'] : ACCESS_LEVELS;
}

/**
 * Perfis de acesso (decisão de 07/11/2026): Administrador, Diretoria, Gerência, Supervisão e Operação.
 * Vendedor e Analista viraram Operação (níveis padrão do antigo Vendedor; ajustáveis em Segurança).
 */
/**
 * Cargo da pessoa nos setores, na hierarquia Diretoria > Gestão > Liderança > Operação (mais o Observador, que só vê).
 * Diretoria, Gestão e Liderança executam e entram na lista de aprovadores (pela alçada do perfil); Operação executa; Observador só acompanha.
 */
export const SECTOR_ROLES = ['diretoria', 'gestao', 'lideranca', 'operador', 'observador'] as const;
export type SectorRole = (typeof SECTOR_ROLES)[number];
export const SECTOR_ROLE_LABELS: Record<SectorRole, string> = { diretoria: 'Diretoria', gestao: 'Gestão', lideranca: 'Liderança', operador: 'Operação', observador: 'Observador' };
export const SECTOR_ROLE_HINTS: Record<SectorRole, string> = {
  diretoria: 'Topo do setor: executa e entra na lista de aprovadores (pela alçada do perfil).',
  gestao: 'Gere o setor abaixo da Diretoria: executa e entra na lista de aprovadores (pela alçada do perfil).',
  lideranca: 'Lidera o time no setor: executa e entra na lista de aprovadores (pela alçada do perfil).',
  operador: 'Recebe as tarefas do setor e conclui etapas; não aprova.',
  observador: 'Acompanha o que o setor vê, sem receber tarefas, concluir etapas ou aprovar.',
};
/** Quem aprova no setor: Diretoria, Gestão e Liderança. */
export const isApproverSectorRole = (r: string | null | undefined) => r === 'diretoria' || r === 'gestao' || r === 'lideranca';
/** Cargo inicial pelo perfil: Diretoria → Diretoria; Gerência → Gestão; Supervisão e Administrador → Liderança; demais → Operação. */
export const defaultSectorRole = (profile: string): SectorRole => (profile === 'diretoria' ? 'diretoria' : profile === 'gerencia' ? 'gestao' : ['supervisor', 'administrador'].includes(profile) ? 'lideranca' : 'operador');
export const PROFILE_KEYS = ['administrador', 'diretoria', 'gerencia', 'supervisor', 'operacao', 'relatorios'] as const;
export type ProfileKey = (typeof PROFILE_KEYS)[number];
export const PROFILE_LABELS: Record<ProfileKey, string> = { administrador: 'Administrador', diretoria: 'Diretoria', gerencia: 'Gerência', supervisor: 'Supervisão', operacao: 'Operação', relatorios: 'Relatórios (TV de sala)' };
/** Perfis que administram o sistema (Configurações sempre em Total; não podem tirar o próprio acesso). */
export const ADMIN_PROFILES: readonly ProfileKey[] = ['administrador', 'diretoria', 'gerencia'];

export const DEFAULT_ACCESS: Record<ProfileKey, Record<Module, AccessLevel>> = {
  administrador: { inicio: 'total', leads: 'total', oportunidades: 'total', clientes: 'total', atividades: 'total', relatorios: 'total', campanhas: 'total', contratos: 'total', projetos: 'total', desempenho: 'total', resultados: 'total', inteligencia: 'total', email: 'total', orcamento: 'total', pessoas: 'total', configuracoes: 'total' },
  operacao: { inicio: 'proprio', leads: 'proprio', oportunidades: 'proprio', clientes: 'proprio', atividades: 'proprio', relatorios: 'proprio', campanhas: 'nenhum', contratos: 'proprio', projetos: 'proprio', desempenho: 'proprio', resultados: 'proprio', inteligencia: 'nenhum', email: 'proprio', orcamento: 'nenhum', pessoas: 'proprio', configuracoes: 'nenhum' },
  supervisor: { inicio: 'equipe', leads: 'equipe', oportunidades: 'equipe', clientes: 'equipe', atividades: 'equipe', relatorios: 'equipe', campanhas: 'equipe', contratos: 'equipe', projetos: 'equipe', desempenho: 'equipe', resultados: 'equipe', inteligencia: 'equipe', email: 'equipe', orcamento: 'proprio', pessoas: 'equipe', configuracoes: 'nenhum' },
  diretoria: { inicio: 'total', leads: 'total', oportunidades: 'total', clientes: 'total', atividades: 'total', relatorios: 'total', campanhas: 'total', contratos: 'total', projetos: 'total', desempenho: 'total', resultados: 'total', inteligencia: 'total', email: 'total', orcamento: 'total', pessoas: 'equipe', configuracoes: 'total' },
  gerencia: { inicio: 'total', leads: 'total', oportunidades: 'total', clientes: 'total', atividades: 'total', relatorios: 'total', campanhas: 'total', contratos: 'total', projetos: 'total', desempenho: 'total', resultados: 'total', inteligencia: 'total', email: 'total', orcamento: 'total', pessoas: 'equipe', configuracoes: 'total' },
  // telas das salas: o perfil alcança todos os relatórios; cada usuário só vê os marcados para ele (roomScreens.ts)
  relatorios: { inicio: 'total', leads: 'total', oportunidades: 'total', clientes: 'total', atividades: 'total', relatorios: 'total', campanhas: 'total', contratos: 'total', projetos: 'total', desempenho: 'total', resultados: 'total', inteligencia: 'total', email: 'nenhum', orcamento: 'nenhum', pessoas: 'nenhum', configuracoes: 'nenhum' },
};

export function atLeast(level: AccessLevel | undefined, min: AccessLevel) {
  return LEVEL_RANK[level ?? 'nenhum'] >= LEVEL_RANK[min];
}

/** Um usuário pode ter mais de um perfil: vale o maior nível de cada módulo. */
export function mergeLevels(levels: AccessLevel[]): AccessLevel {
  return levels.reduce<AccessLevel>((best, l) => (LEVEL_RANK[l] > LEVEL_RANK[best] ? l : best), 'nenhum');
}

export function isModule(v: string): v is Module {
  return (MODULES as readonly string[]).includes(v);
}
export function isLevel(v: string): v is AccessLevel {
  return (ACCESS_LEVELS as readonly string[]).includes(v);
}

/** Contexto visual do Início, independente dos níveis de acesso. */
export const HOME_MODELS = ['comercial', 'marketing', 'sucesso_cliente', 'geral'] as const;
export type HomeModel = (typeof HOME_MODELS)[number];
export const HOME_LABELS: Record<HomeModel, string> = { comercial: 'Comercial', marketing: 'Marketing', sucesso_cliente: 'Sucesso do Cliente', geral: 'Geral' };
export function chooseHome(models: readonly HomeModel[], preferred: string | null, isCsm: boolean): HomeModel {
  if (preferred && models.includes(preferred as HomeModel)) return preferred as HomeModel;
  if (isCsm && models.includes('sucesso_cliente')) return 'sucesso_cliente';
  return models.find((m) => m !== 'geral') ?? 'geral';
}
