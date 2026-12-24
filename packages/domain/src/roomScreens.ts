/**
 * Perfil "Relatórios" (23/12/2026): usuários que ficam logados nas TVs das salas.
 * O perfil conhece todos os relatórios do sistema; cada usuário mostra só os que foram marcados para ele.
 * É só leitura, e o servidor recusa tudo o que não pertence aos relatórios marcados.
 */
import type { AccessLevel, Module } from './access';
import { MODULE_OWNER, featureDef, type BusinessModule, type FeatureKey, type ModuleDecision } from './modules';

export const ROOM_PROFILE = 'relatorios' as const;
export type RoomScreenDef = {
  key: string; group: string; label: string;
  /** tela do sistema que a TV abre */ path: string;
  /** módulos técnicos de que a tela precisa */ modules: readonly Module[];
  feature?: FeatureKey;
  /** chamadas da API que a tela faz (padrão da rota, sem /api/v1); fora delas o servidor recusa */ routes: readonly string[];
};
const at = (group: string, module: readonly Module[], feature: FeatureKey | undefined) => (key: string, label: string, path: string, ...routes: string[]): RoomScreenDef => ({ key, group, label, path, modules: module, feature, routes: routes.map((r) => `GET ${r}`) });
const sales = at('Comercial', ['relatorios'], 'relatorios.comercial'), insight = at('Inteligência', ['inteligencia'], 'relatorios.comercial'), deals = at('Contratos', ['contratos'], 'contratos.contratos');
const cs = at('Sucesso do Cliente', ['clientes', 'oportunidades'], 'crm.sucesso_cliente'), digital = at('Marketing', ['campanhas'], 'marketing.digital'), studio = at('Marketing', ['campanhas'], 'marketing.studio');

/** Todos os relatórios e painéis do sistema que abrem numa TV. Tela nova só aparece aqui depois de cadastrada, com as chamadas dela. */
export const ROOM_SCREENS: readonly RoomScreenDef[] = [
  sales('vendas_geral', 'Visão geral de vendas', '/reports?tab=geral', '/reports/overview'),
  sales('vendas', 'Vendas', '/reports?tab=vendas', '/reports/overview'),
  sales('leads', 'Leads', '/reports?tab=leads', '/reports/overview'),
  sales('oportunidades', 'Oportunidades', '/reports?tab=oportunidades', '/reports/overview'),
  { ...sales('contas', 'Contas', '/reports?tab=clientes', '/reports/overview', '/customers/summary'), modules: ['relatorios', 'clientes'] },
  { ...sales('atividades', 'Atividades', '/reports?tab=atividades', '/reports/overview', '/activities'), modules: ['relatorios', 'atividades'] },
  sales('comissoes', 'Comissões', '/reports?tab=comissoes', '/reports/commissions'),
  sales('portas', 'Portas CTO', '/reports?tab=portas', '/reports/ports'),
  insight('indicadores', 'Indicadores principais', '/intelligence?v=indicadores', '/intelligence/kpis', '/intelligence/kpis/context', '/intelligence/revenue'),
  insight('inteligencia_geral', 'Inteligência geral', '/intelligence?v=geral', '/intelligence/general', '/intelligence/heatmap'),
  insight('inteligencia_comercial', 'Inteligência comercial', '/intelligence?v=comercial', '/intelligence/overview', '/intelligence/general', '/intelligence/stage-funnel'),
  insight('negocio', 'Negócio', '/intelligence?v=negocio', '/intelligence/general', '/intelligence/heatmap'),
  insight('relacionamento', 'Relacionamento com o cliente', '/intelligence?v=relacionamento', '/intelligence/general', '/intelligence/heatmap'),
  insight('concorrentes', 'Concorrentes', '/intelligence?v=concorrentes', '/intelligence/competitors'),
  insight('precos', 'Preços por item', '/intelligence?v=precos', '/intelligence/bid-item-prices'),
  deals('contratos_painel', 'Painel de contratos', '/contracts?t=painel', '/contracts/view', '/contracts/dashboard', '/contracts/attention', '/comm/approvals', '/contracts/reports/full', '/contracts/reports/expiring'),
  deals('contratos_atencao', 'Central de atenção', '/contracts?t=atencao', '/contracts/view', '/contracts/attention'),
  deals('contratos_calendario', 'Calendário de contratos', '/contracts?t=calendario', '/contracts/view', '/contracts/calendar', '/contracts/attention'),
  deals('contratos_funil', 'Funil de contratos', '/contracts?t=funil', '/contracts/view', '/contracts', '/contracts/attention'),
  deals('contratos_empenhos', 'Controle de empenhos', '/contracts?t=empenhos', '/contracts/view', '/contracts/commitment-portfolio', '/contracts/attention'),
  { ...deals('contratos_atas', 'Atas de registro de preços', '/contracts?t=atas', '/contracts/view', '/arps/dashboard', '/arps', '/contracts/attention'), feature: 'contratos.atas' },
  cs('cs_carteira', 'Carteira', '/sucesso', '/cs/csms', '/cs/portfolio', '/cs/config'),
  cs('cs_atencao', 'Contas que precisam de atenção', '/sucesso?t=atencao', '/cs/csms', '/cs/portfolio', '/cs/config'),
  cs('cs_cobertura', 'Cobertura', '/sucesso?t=cobertura', '/cs/csms', '/cs/portfolio', '/cs/config', '/cs/coverage'),
  digital('marketing_geral', 'Visão geral do marketing', '/marketing/digital', '/marketing/digital', '/marketing/studio/channel-status', '/marketing/studio/metrics', '/marketing/studio/overview', '/marketing/studio/registry'),
  studio('marketing_canais', 'Indicadores por canal', '/marketing/studio?tab=metrics', '/marketing/studio/channel-report', '/marketing/studio/entries', '/marketing/studio/tasks', '/marketing/studio/metrics', '/marketing/studio/registry', '/marketing/studio/connections'),
  studio('marketing_editorial', 'Calendário editorial', '/marketing/studio?tab=editorial', '/marketing/studio/entries', '/marketing/studio/tasks', '/marketing/studio/campaigns', '/marketing/studio/accounts'),
  { ...studio('marketing_trafego', 'Gestão de tráfego', '/marketing/trafego', '/marketing/trafego/report', '/marketing/studio/entries', '/marketing/studio/tasks'), feature: 'marketing.trafego' },
  { ...at('Marketing', ['clientes', 'campanhas'], 'marketing.abm')('abm', 'ABM', '/abm', '/abm') },
  at('Times', ['resultados', 'desempenho'], 'gestao_time.times')('times_painel', 'Painel dos times', '/times', '/times/performance', '/times/gamificacao', '/results/overview', '/interventions', '/times/ferias'),
  at('Times', ['desempenho'], 'gestao_time.desempenho')('times_metas', 'Metas e indicadores', '/times/metas', '/performance/goals'),
  at('Projetos', ['projetos', 'inteligencia'], 'projetos.projetos')('projetos', 'Carteira de projetos', '/intelligence?v=projetos', '/projects/portfolio'),
  { ...at('Operação', ['inicio'], undefined)('chamados', 'Dados Planejados (chamados)', '/dados-planejados', '/dados-planejados'), routes: ['GET /dados-planejados', 'POST /dados-planejados/tick'] },
  // chamados do GLPI separados por visão: o que está atribuído ao Comercial e o que o Comercial pediu a outros times
  { ...at('Operação', ['inicio'], undefined)('chamados_atribuidos', 'Chamados do GLPI · Atribuídos', '/dados-planejados?v=atribuidos', '/dados-planejados'), routes: ['GET /dados-planejados', 'POST /dados-planejados/tick'] },
  { ...at('Operação', ['inicio'], undefined)('chamados_requisitados', 'Chamados do GLPI · Requisitados', '/dados-planejados?v=requisitados', '/dados-planejados'), routes: ['GET /dados-planejados', 'POST /dados-planejados/tick'] },
];
export const ROOM_SCREEN_KEYS = ROOM_SCREENS.map((x) => x.key);
export const ROOM_GROUPS = [...new Set(ROOM_SCREENS.map((x) => x.group))];

export const ROOM_ALERTS = ['vendas', 'contratos', 'aprovacoes', 'atividades'] as const;
export type RoomAlert = (typeof ROOM_ALERTS)[number];
export const ROOM_ALERT_LABELS: Record<RoomAlert, string> = { vendas: 'Venda fechada', contratos: 'Prazos de contratos', aprovacoes: 'Aprovações pendentes', atividades: 'Atividades atrasadas' };
export const ROOM_ALERT_HINTS: Record<RoomAlert, string> = { vendas: 'Comemora na tela a cada venda.', contratos: 'Vencidos e dos próximos 7 dias.', aprovacoes: 'Quantas esperam decisão.', atividades: 'Quantas passaram do prazo.' };
const ALERT_MODULE: Record<RoomAlert, Module> = { vendas: 'oportunidades', contratos: 'contratos', aprovacoes: 'oportunidades', atividades: 'atividades' };

export const ROOM_SECONDS = { min: 15, max: 600, default: 45 } as const;
/** `teamIds` vazio = números da empresa toda; com times, só o das pessoas deles. */
export type RoomConfig = { screens: string[]; alerts: string[]; message: string | null; seconds: number; teamIds: string[]; showMoney: boolean };
export const EMPTY_ROOM: RoomConfig = { screens: [], alerts: [], message: null, seconds: ROOM_SECONDS.default, teamIds: [], showMoney: false };

export const roomScreens = (keys: readonly string[]) => keys.map((k) => ROOM_SCREENS.find((x) => x.key === k)).filter((x): x is RoomScreenDef => !!x);
/** Só os módulos das telas e dos avisos marcados, nunca acima do nível do perfil. Configurações, nunca. Chamados (início) são sempre da empresa. */
export function roomAccess(profile: Record<Module, AccessLevel>, cfg: RoomConfig): Record<Module, AccessLevel> {
  const need = new Set<Module>([...roomScreens(cfg.screens).flatMap((x) => x.modules), ...cfg.alerts.map((a) => ALERT_MODULE[a as RoomAlert])]);
  return Object.fromEntries((Object.entries(profile) as [Module, AccessLevel][]).map(([m, l]) => [m, m === 'configuracoes' || !need.has(m) ? 'nenhum' : m !== 'inicio' && cfg.teamIds.length && l === 'total' ? 'equipe' : l])) as Record<Module, AccessLevel>;
}
const ROOM_BASE = ['GET /me', 'POST /auth/logout', 'GET /sala/alertas', 'GET /meta/version', 'GET /meta/lookups', 'GET /meta/area'];
/** Tudo o que a TV pode chamar. O resto é recusado, inclusive rota nova. */
export function roomMayCall(cfg: RoomConfig, method: string, url: string) {
  const call = `${method.toUpperCase()} ${url}`;
  return ROOM_BASE.includes(call) || (call === 'GET /opportunities/recent-wins' && cfg.alerts.includes('vendas')) || roomScreens(cfg.screens).some((x) => x.routes.includes(call));
}

/** Por que uma tela marcada não aparece na TV: o módulo dela não está liberado para o usuário da sala, ou a funcionalidade está desligada na empresa. null = aparece. */
export type RoomScreenBlock = { kind: 'modulo'; module: BusinessModule; reason: ModuleDecision['reason'] } | { kind: 'funcionalidade'; feature: FeatureKey; label: string };
export function roomScreenBlock(x: RoomScreenDef, modules: Record<BusinessModule, boolean>, reasons: Partial<Record<BusinessModule, ModuleDecision['reason']>>, disabledFeatures: readonly string[]): RoomScreenBlock | null {
  const owners = [...new Set([...x.modules.map((m) => MODULE_OWNER[m]), ...(x.feature ? [featureDef(x.feature).module] : [])])].filter((m): m is BusinessModule => m !== 'fundacao');
  for (const m of owners) if (!modules[m]) return { kind: 'modulo', module: m, reason: reasons[m] ?? 'nao_liberado' };
  if (x.feature) {
    const f = featureDef(x.feature);
    if ((f.requires ?? []).some((m) => !modules[m])) { const m = (f.requires ?? []).find((r) => !modules[r])!; return { kind: 'modulo', module: m, reason: reasons[m] ?? 'nao_liberado' }; }
    if (disabledFeatures.includes(x.feature) || (f.within && disabledFeatures.includes(f.within))) return { kind: 'funcionalidade', feature: x.feature, label: f.label };
  }
  return null;
}

