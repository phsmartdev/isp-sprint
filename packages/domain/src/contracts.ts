/**
 * Gestão de Contratos: regras puras (sem banco).
 * - Etapas do funil, setores, regimes jurídicos, tipos de documento e roteiros de cada processo.
 * - Datas de alerta (renovação, encerramento, garantia, reajuste) e cálculo de reajuste.
 * O sistema sugere datas e prazos; a decisão jurídica (prorrogar ou não) é sempre de uma pessoa responsável.
 */

import { DATE_TEMPLATE_VARIABLES } from './dateVars';
export const CONTRACT_STAGES = ['cadastro_validacao', 'implantacao', 'vigente', 'renovacao', 'reajuste', 'encerramento', 'arquivado'] as const;
export type ContractStage = (typeof CONTRACT_STAGES)[number];
export const CONTRACT_STAGE_LABELS: Record<ContractStage, string> = {
  cadastro_validacao: 'Cadastro e validação',
  implantacao: 'Implantação',
  vigente: 'Contrato vigente',
  renovacao: 'Renovação',
  reajuste: 'Reajuste',
  encerramento: 'Encerramento',
  arquivado: 'Arquivado',
};

export const SECTORS = ['comercial', 'inteligencia_comercial', 'financeiro', 'juridico', 'sucesso_cliente', 'diretoria', 'administracao', 'implantacao'] as const;
export type Sector = (typeof SECTORS)[number];
export const SECTOR_LABELS: Record<Sector, string> = {
  comercial: 'Comercial',
  inteligencia_comercial: 'Inteligência Comercial',
  financeiro: 'Financeiro',
  juridico: 'Jurídico',
  sucesso_cliente: 'Sucesso do Cliente',
  diretoria: 'Diretoria',
  administracao: 'Administração',
  implantacao: 'Implantação e entrega',
};

export const CONTRACT_KINDS = ['privado', 'publico'] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];
export const LEGAL_REGIMES = ['privado', 'lei_8666', 'lei_14133', 'lei_13303', 'outro'] as const;
export type LegalRegime = (typeof LEGAL_REGIMES)[number];
export const LEGAL_REGIME_LABELS: Record<LegalRegime, string> = {
  privado: 'Direito privado (Código Civil)',
  lei_8666: 'Lei 8.666/1993',
  lei_14133: 'Lei 14.133/2021',
  lei_13303: 'Lei 13.303/2016 (estatais)',
  outro: 'Outro regime',
};
/**
 * Prazo total de referência para serviços contínuos, só como SUGESTÃO para o campo "limite legal":
 * Lei 8.666 art. 57, II (até 60 meses), Lei 14.133 art. 107 (até 10 anos) e Lei 13.303 art. 71 (até 5 anos). Quem valida é o responsável.
 */
export const LEGAL_REFERENCE_MONTHS: Partial<Record<LegalRegime, number>> = { lei_8666: 60, lei_14133: 120, lei_13303: 60 };

/** Natureza da conta: a informada; sem ela, governamental = pública e o resto privada. */
export const CONTACT_NATURES = ['publica', 'privada'] as const;
export type AccountNatureKind = (typeof CONTACT_NATURES)[number];
export const CONTACT_NATURE_LABELS: Record<AccountNatureKind, string> = { publica: 'Pública', privada: 'Privada' };
export const natureOf = (a: { nature?: string | null; segment?: string | null }): AccountNatureKind => (a.nature === 'publica' || a.nature === 'privada' ? a.nature : a.segment === 'governamental' ? 'publica' : 'privada');

export const DOC_TYPES = ['CONTRATO', 'ADITIVO', 'OFICIO', 'PROPOSTA', 'GARANTIA', 'APOSTILAMENTO', 'NOTA DE EMPENHO', 'TERMO DE ENCERRAMENTO', 'PARECER JURIDICO', 'COMUNICADO', 'OUTRO'] as const;
export type DocType = (typeof DOC_TYPES)[number];
export const DOC_FOLDERS = ['Ativos', 'Encerrados'] as const;

const clean = (v: string) => v.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Nome padrão: AAMMDD - TIPO DO DOCUMENTO - CLIENTE - RESUMO DO OBJETO */
export function documentName(dateIso: string, type: string, client: string, summary: string) {
  const [y, m, d] = dateIso.slice(0, 10).split('-');
  return `${y!.slice(2)}${m}${d} - ${clean(type).toUpperCase()} - ${clean(client).toUpperCase()} - ${clean(summary).toUpperCase()}`.slice(0, 200);
}

// ------------------------------------------------------------------ datas
const DAY = 86_400_000;
const toUtc = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
export const isoDate = (t: number) => new Date(t).toISOString().slice(0, 10);
export function addDays(iso: string, days: number) { return isoDate(toUtc(iso) + days * DAY); }
export function daysBetween(from: string, to: string) { return Math.round((toUtc(to) - toUtc(from)) / DAY); }
export function addMonths(iso: string, months: number) {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7) - 1 + months, d = +iso.slice(8, 10);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return isoDate(Date.UTC(y, m, Math.min(d, last)));
}
/** Término a partir do início e do prazo em meses (último dia de vigência). */
export function endFromTerm(start: string, months: number) { return addDays(addMonths(start, months), -1); }
/** Próximo aniversário da data-base a partir de hoje (inclusive). */
export function nextAnniversary(baseDate: string, today: string) {
  let y = +today.slice(0, 4);
  let cand = `${y}-${baseDate.slice(5)}`;
  if (cand.slice(5) === '02-29') cand = addDays(`${y}-03-01`, -1);
  if (cand < today) { y++; cand = `${y}-${baseDate.slice(5)}`; if (cand.slice(5) === '02-29') cand = addDays(`${y}-03-01`, -1); }
  return cand < baseDate ? baseDate : cand;
}

/** Valor reajustado em centavos (arredondado). */
export function adjustedCents(currentCents: number, pct: number) { return Math.round(currentCents * (1 + pct / 100)); }

export const DEFAULT_CONTRACT_SETTINGS = {
  renewalAlertDays: 60,
  closureNoticeDays: 90,
  closureFinalDays: 30,
  guaranteeAlertDays: 30,
  adjustmentAlertDays: 30,
  provisioningSlaDays: 5,
  implantationSlaDays: 30,
  signatureSlaDays: 10,
  ccEmail: 'contratos@bktele.com.br',
  renewalSubject: 'Ofício de Renovação Contratual – Contrato [Nº] – Cliente [Nome]',
  closureSubject: 'Encerramento Contratual Imediato – Contrato [Nº]',
  /** Resumo diário por e-mail da central de atenção (pessoas com itens e gestão de contratos). */
  dailyDigest: true,
};
export type ContractSettings = typeof DEFAULT_CONTRACT_SETTINGS & { financeEmail: string | null; deliveryEmail: string | null; oficioTemplate: string };

// ------------------------------------------------------------------ abas e painel
/** Abas da Gestão de Contratos, na ordem do menu. Cada aba é uma permissão por perfil (Configurações → Módulos e liberação → Contratos). */
/** Telas do módulo. Parâmetros (modelos, responsabilidades) ficam em Configurações, não aqui (04/11/2026). */
/**
 * Relatórios e Comunicações deixaram de ser abas em 30/11/2026: viraram seções do Painel (liberadas por usuário).
 * O Quadro de Tarefas também saiu do módulo: as tarefas de contratos ficam no quadro do Comercial (mesmo time).
 */
export const CONTRACT_TABS = ['painel', 'atencao', 'lista', 'funil', 'atestados', 'atas', 'empenhos', 'calendario'] as const;
export type ContractTab = (typeof CONTRACT_TABS)[number];
export const CONTRACT_TAB_LABELS: Record<ContractTab, string> = {
  atencao: 'Central de atenção', painel: 'Painel', funil: 'Funil', lista: 'Lista de contratos', atestados: 'Atestados',
  atas: 'Atas de registro de preços', empenhos: 'Controle de Empenhos', calendario: 'Calendário',
};
/** Abas que viram submenu de Gestão de Contratos na barra lateral; as demais ficam juntas no item "Contratos". */
export const CONTRACT_MENU_TABS = ['painel', 'atencao', 'lista', 'funil', 'atestados', 'atas', 'empenhos', 'calendario'] as const satisfies readonly ContractTab[];
export const isContractTab = (t: unknown): t is ContractTab => CONTRACT_TABS.includes(t as ContractTab);
/** Abas negadas por perfil (chave = perfil). Sem registro = todas liberadas, como antes. */
export type ContractTabAccess = Partial<Record<string, ContractTab[]>>;
/** Liberação por usuário (chave = id do usuário): lista exata dos subitens liberados. Sem registro = segue o perfil. */
export type ContractUserTabs = Partial<Record<string, ContractTab[]>>;
/**
 * Abas que a pessoa vê: liberada se QUALQUER perfil dela libera (mesma regra do maior nível na matriz).
 * Se a pessoa tem liberação própria (por usuário), ela vale no lugar da regra por perfil.
 * Vale para todos, inclusive a administração: a configuração fica em Configurações, fora das abas.
 */
export function allowedContractTabs(denied: ContractTabAccess, profiles: string[], own?: readonly ContractTab[] | null): ContractTab[] {
  if (own) return CONTRACT_TABS.filter((t) => own.includes(t));
  if (!profiles.length) return [...CONTRACT_TABS];
  return CONTRACT_TABS.filter((t) => profiles.some((p) => !(denied[p] ?? []).includes(t)));
}

/** Seções do Painel de contratos, configuráveis (ordem e visibilidade) em Configurações → Módulos e liberação → Contratos. */
/**
 * Seções do Painel. Perfil da carteira, estratificações e o gráfico de vencimentos em 12 meses saíram em 04/11/2026:
 * não ajudavam a decidir nem a operar. No lugar entrou "Operação" (o que exige ação).
 */
export const DASHBOARD_SECTIONS = ['indicadores', 'risco', 'desempenho', 'saude', 'acao', 'vencimentos', 'reajustes', 'clientes', 'etapas', 'faturamento', 'executivo', 'comunicacoes', 'relatorio', 'vencem_mes', 'indicadores_link'] as const;
export type DashboardSection = (typeof DASHBOARD_SECTIONS)[number];
export const DASHBOARD_SECTION_LABELS: Record<DashboardSection, string> = {
  indicadores: 'Indicadores (total, MRR, vencendo em 30/60/90 dias, receita em risco)',
  risco: 'Receita em risco por janela (já vencidos, 30, 60, 90 e 180 dias)',
  desempenho: 'Desempenho da operação (renovação no prazo, reajustes, SLA, aceite, Cadastro ERP) nos últimos 12 meses',
  saude: 'Saúde da carteira, Cadastro ERP por situação e indicadores operacionais',
  acao: 'Contratos que pedem ação (clique abre a vida do contrato)',
  vencimentos: 'Receita que vence em 12 meses, pela situação da renovação',
  reajustes: 'Reajustes dos próximos 90 dias e carteira por responsável',
  clientes: 'Concentração por cliente (Pareto) e medição com saldo baixo',
  etapas: 'Etapas, próximos vencimentos e notificações',
  faturamento: 'Faturamento por tipo no período',
  executivo: 'Visão executiva (carteira, backlog e dependência dos maiores clientes)',
  comunicacoes: 'Comunicações: aprovações e envios das esteiras de comunicação',
  relatorio: 'Relatório completo da carteira (impressão e planilha)',
  vencem_mes: 'Relatório de contratos que vencem no mês (planilha)',
  indicadores_link: 'Atalho para os indicadores contratuais (Inteligência)',
};
/** Seções que vieram das antigas abas Comunicações e Relatórios. */
export const DASHBOARD_REPORT_SECTIONS = ['comunicacoes', 'relatorio', 'vencem_mes', 'indicadores_link'] as const satisfies readonly DashboardSection[];
/** Painel por usuário (chave = id do usuário): ordem e seções ocultas próprias. Sem registro = segue o padrão da empresa. */
export type ContractUserDashboards = Partial<Record<string, { order: DashboardSection[]; hidden: DashboardSection[] }>>;
/** Painel efetivo de uma pessoa: o padrão da empresa, com a ordem e as seções do usuário quando houver. */
export function dashboardFor(company: DashboardConfig, own?: { order: unknown; hidden: unknown } | null): DashboardConfig {
  if (!own) return company;
  const n = normalizeDashboard({ order: own.order, hidden: own.hidden, layout: DASHBOARD_LAYOUT });
  return { ...company, order: n.order, hidden: n.hidden };
}
export type DashboardConfig = { order: DashboardSection[]; hidden: DashboardSection[]; compactValues: boolean; layout?: number };
/** Versão do arranjo padrão: ordem gravada antes desta versão volta ao padrão novo (as seções ocultas são mantidas). */
export const DASHBOARD_LAYOUT = 3;
/** Padrão: faturamento e visão executiva no fim do painel. */
export const DEFAULT_DASHBOARD: DashboardConfig = { order: [...DASHBOARD_SECTIONS], hidden: [], compactValues: true, layout: DASHBOARD_LAYOUT };
/** Lê a configuração gravada: ignora seções desconhecidas e acrescenta no fim as que faltarem (seções novas). */
export function normalizeDashboard(v: unknown): DashboardConfig {
  const x = (v && typeof v === 'object' ? v : {}) as Partial<Record<keyof DashboardConfig, unknown>>;
  const known = (a: unknown) => (Array.isArray(a) ? a.filter((k): k is DashboardSection => DASHBOARD_SECTIONS.includes(k as DashboardSection)) : []);
  const order = x.layout === DASHBOARD_LAYOUT ? [...new Set(known(x.order))] : [];
  return {
    layout: DASHBOARD_LAYOUT,
    order: [...order, ...DASHBOARD_SECTIONS.filter((k) => !order.includes(k))],
    hidden: [...new Set(known(x.hidden))],
    compactValues: typeof x.compactValues === 'boolean' ? x.compactValues : DEFAULT_DASHBOARD.compactValues,
  };
}

export const ALERT_KINDS = ['renovacao', 'reajuste', 'garantia', 'documento_pendente', 'assinatura', 'provisionamento', 'implantacao', 'encerramento_90', 'encerramento_30', 'consumo_acelerado', 'consumo_lento', 'saldo_baixo', 'esgotamento', 'empenho_baixo', 'sem_empenho', 'relatorio_mensal'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export const ALERT_LABELS: Record<AlertKind, string> = {
  renovacao: 'Renovação',
  reajuste: 'Reajuste',
  garantia: 'Garantia/seguro vencendo',
  documento_pendente: 'Documento pendente',
  assinatura: 'Assinatura pendente',
  provisionamento: 'Provisionamento de faturamento',
  implantacao: 'Implantação atrasada',
  encerramento_90: 'Encerramento em 90 dias',
  encerramento_30: 'Encerramento em 30 dias',
  consumo_acelerado: 'Consumo acima do ritmo',
  consumo_lento: 'Consumo abaixo do ritmo',
  saldo_baixo: 'Saldo baixo',
  esgotamento: 'Saldo acaba antes da vigência',
  empenho_baixo: 'Empenho perto do fim',
  sem_empenho: 'Sem empenho com saldo',
  relatorio_mensal: 'Relatório mensal a enviar',
};

// ------------------------------------------------------------------ parametrização da comunicação
/**
 * Canais de comunicação da ferramenta: aviso no sistema (sino do topo), e-mail (SMTP/Gmail configurado),
 * WhatsApp (Z-API) e tarefa no Quadro do Comercial. Cada tipo de alerta/notificação escolhe os seus (30/11/2026).
 */
export const NOTICE_CHANNELS = ['sistema', 'email', 'whatsapp', 'tarefa'] as const;
export type NoticeChannel = (typeof NOTICE_CHANNELS)[number];
export const NOTICE_CHANNEL_LABELS: Record<NoticeChannel, string> = { sistema: 'Aviso no sistema', email: 'E-mail', whatsapp: 'WhatsApp', tarefa: 'Tarefa' };
export const NOTICE_CHANNEL_HINTS: Record<NoticeChannel, string> = {
  sistema: 'Sino do topo da tela, com link para o contrato.',
  email: 'Pelo servidor de e-mail (SMTP) configurado em Configurações.',
  whatsapp: 'Pela Z-API (Configurações → Integrações), para o WhatsApp do cadastro do usuário.',
  tarefa: 'Cria a tarefa para quem executa (aparece no Quadro de Tarefas do Comercial).',
};
/** Avisos das atividades de contrato (matriz de responsabilidades). */
export const COMM_TASK_EVENTS = ['tarefa_criada', 'tarefa_vence_em_breve', 'tarefa_vencida', 'tarefa_devolvida', 'tarefa_concluida', 'tarefa_escalada'] as const;
export type CommTaskEvent = (typeof COMM_TASK_EVENTS)[number];
/** Tudo o que a Gestão de Contratos comunica: alertas do monitoramento, avisos das atividades e o resumo diário. */
export const CONTRACT_COMM_TYPES = [...ALERT_KINDS, ...COMM_TASK_EVENTS, 'resumo_diario'] as const;
export type ContractCommType = (typeof CONTRACT_COMM_TYPES)[number];
export const CONTRACT_COMM_GROUPS: { key: string; label: string; hint: string; types: readonly ContractCommType[] }[] = [
  { key: 'alertas', label: 'Alertas do monitoramento diário', hint: 'Gerados pela rotina das 7h a partir dos prazos acima. Desligar todos os canais mantém o alerta na Central de atenção, sem avisar ninguém.', types: ALERT_KINDS },
  { key: 'atividades', label: 'Avisos das atividades de contrato', hint: 'Quem recebe sai da matriz de responsabilidades. Vale para os usuários; atores externos recebem pelos canais do cadastro deles.', types: COMM_TASK_EVENTS },
  { key: 'resumo', label: 'Resumo', hint: '', types: ['resumo_diario'] },
];
export const CONTRACT_COMM_LABELS: Record<ContractCommType, string> = {
  ...ALERT_LABELS,
  tarefa_criada: 'Atividade criada', tarefa_vence_em_breve: 'Atividade perto de vencer', tarefa_vencida: 'Atividade vencida',
  tarefa_devolvida: 'Atividade devolvida', tarefa_concluida: 'Atividade concluída', tarefa_escalada: 'Escalonamento por atraso',
  resumo_diario: 'Resumo diário da central de atenção',
};
/** Canais que fazem sentido para cada tipo (tarefa só existe para alertas; o resumo diário é por e-mail). */
export function commChannelsAllowed(t: ContractCommType): readonly NoticeChannel[] {
  if (t === 'resumo_diario') return ['email'];
  if ((COMM_TASK_EVENTS as readonly string[]).includes(t)) return ['sistema', 'email', 'whatsapp'];
  return NOTICE_CHANNELS;
}
/** Alertas que já mandavam e-mail antes da parametrização (o padrão repete o comportamento anterior). */
const ALERTS_WITH_EMAIL: readonly AlertKind[] = ['renovacao', 'encerramento_90', 'encerramento_30', 'consumo_acelerado', 'consumo_lento', 'saldo_baixo', 'esgotamento', 'empenho_baixo', 'sem_empenho', 'relatorio_mensal'];
export type ContractCommConfig = Record<ContractCommType, NoticeChannel[]>;
export const DEFAULT_CONTRACT_COMM: ContractCommConfig = Object.fromEntries(CONTRACT_COMM_TYPES.map((t) => [t,
  t === 'resumo_diario' || (COMM_TASK_EVENTS as readonly string[]).includes(t) ? ['email']
    : ALERTS_WITH_EMAIL.includes(t as AlertKind) ? ['tarefa', 'email'] : ['tarefa'],
])) as ContractCommConfig;
/** Lê a configuração gravada: tipos novos entram com o padrão; canais fora do permitido são descartados. */
export function normalizeContractComm(v: unknown, dailyDigest?: boolean): ContractCommConfig {
  const x = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out = {} as ContractCommConfig;
  for (const t of CONTRACT_COMM_TYPES) {
    const ok = commChannelsAllowed(t);
    const raw = x[t];
    out[t] = Array.isArray(raw) ? [...new Set(raw.filter((c): c is NoticeChannel => ok.includes(c as NoticeChannel)))] : [...DEFAULT_CONTRACT_COMM[t]];
  }
  // o resumo diário nasceu como liga/desliga: sem parametrização gravada, segue o interruptor antigo
  if (!Array.isArray(x.resumo_diario) && dailyDigest === false) out.resumo_diario = [];
  return out;
}

export type AlertInput = {
  today: string;
  stage: ContractStage;
  endAt: string | null;
  /** Encerramento previsto: sem renovação, limite legal atingido ou decisão registrada. */
  closureExpected: boolean;
  closureAt: string | null;
  guaranteeExpiresAt: string | null;
  adjustmentBaseDate: string | null;
  signedAt: string | null;
  activationAt: string | null;
  validatedAt: string | null;
  hasSignedContractDoc: boolean;
  provisioningDone: boolean;
  openSignatureSince: string | null;
  /** Medição: indicador de consumo (null quando não se aplica). */
  consumption?: ConsumptionIndicator | null;
  /** Contrato público: empenhos com saldo (null quando não se aplica). */
  commitments?: { id: string; number: string; share: number | null; available: number }[] | null;
  isPublic?: boolean;
  /** Relatório mensal exigido pelo contrato (null quando não se aplica). */
  report?: ReportTerms | null;
};
export type DueAlert = { kind: AlertKind; cycleKey: string; dueAt: string };

/**
 * Alertas que já deveriam existir hoje. O ciclo (cycleKey) garante um alerta por evento:
 * a mesma renovação não gera dois alertas, mas a próxima vigência gera um novo.
 */
export function dueAlerts(i: AlertInput, cfg: Pick<typeof DEFAULT_CONTRACT_SETTINGS, 'renewalAlertDays' | 'closureNoticeDays' | 'closureFinalDays' | 'guaranteeAlertDays' | 'adjustmentAlertDays' | 'provisioningSlaDays' | 'implantationSlaDays' | 'signatureSlaDays'>): DueAlert[] {
  const out: DueAlert[] = [];
  if (i.stage === 'arquivado') return out;
  const at = (date: string, days: number) => addDays(date, -days);
  const closingDate = i.closureExpected ? i.closureAt ?? i.endAt : null;
  if (i.endAt && !i.closureExpected && i.stage !== 'encerramento' && i.stage !== 'cadastro_validacao') {
    const d = at(i.endAt, cfg.renewalAlertDays);
    if (i.today >= d) out.push({ kind: 'renovacao', cycleKey: i.endAt, dueAt: i.endAt });
  }
  if (closingDate) {
    if (i.today >= at(closingDate, cfg.closureNoticeDays)) out.push({ kind: 'encerramento_90', cycleKey: closingDate, dueAt: closingDate });
    if (i.today >= at(closingDate, cfg.closureFinalDays)) out.push({ kind: 'encerramento_30', cycleKey: closingDate, dueAt: closingDate });
  }
  if (i.guaranteeExpiresAt && i.today >= at(i.guaranteeExpiresAt, cfg.guaranteeAlertDays)) out.push({ kind: 'garantia', cycleKey: i.guaranteeExpiresAt, dueAt: i.guaranteeExpiresAt });
  if (i.adjustmentBaseDate && i.stage !== 'cadastro_validacao' && i.stage !== 'encerramento') {
    const next = nextAnniversary(i.adjustmentBaseDate, addDays(i.today, -cfg.adjustmentAlertDays));
    // o aniversário da própria data-base (ano da assinatura) não gera reajuste
    if (next > i.adjustmentBaseDate && i.today >= at(next, cfg.adjustmentAlertDays)) out.push({ kind: 'reajuste', cycleKey: next, dueAt: next });
  }
  if (i.validatedAt) {
    const v = i.validatedAt.slice(0, 10);
    if (!i.provisioningDone && i.today >= addDays(v, cfg.provisioningSlaDays)) out.push({ kind: 'provisionamento', cycleKey: v, dueAt: addDays(v, cfg.provisioningSlaDays) });
    if (!i.activationAt && i.today >= addDays(v, cfg.implantationSlaDays)) out.push({ kind: 'implantacao', cycleKey: v, dueAt: addDays(v, cfg.implantationSlaDays) });
    if (!i.hasSignedContractDoc) out.push({ kind: 'documento_pendente', cycleKey: `contrato:${v}`, dueAt: addDays(v, 7) });
  }
  // consumo (medição): ritmo, saldo e esgotamento — um alerta por mês/nível, para não repetir todo dia
  const k = i.consumption;
  const month = i.today.slice(0, 7);
  if (k && (i.stage === 'vigente' || i.stage === 'renovacao' || i.stage === 'reajuste' || i.stage === 'implantacao')) {
    if (k.pace === 'acelerado') out.push({ kind: 'consumo_acelerado', cycleKey: month, dueAt: addDays(i.today, 7) });
    if (k.pace === 'lento') out.push({ kind: 'consumo_lento', cycleKey: month, dueAt: addDays(i.today, 15) });
    if (k.lowBalance) out.push({ kind: 'saldo_baixo', cycleKey: `${k.credited}`, dueAt: addDays(i.today, 7) });
    if (k.exhaustBeforeEnd && k.exhaustAt) out.push({ kind: 'esgotamento', cycleKey: k.exhaustAt.slice(0, 7), dueAt: k.exhaustAt });
  }
  // empenho (público): cada empenho perto do fim; contrato vigente sem nenhum empenho com saldo (por ano)
  if (i.isPublic && i.commitments && (i.stage === 'vigente' || i.stage === 'renovacao' || i.stage === 'reajuste' || i.stage === 'implantacao')) {
    for (const c of i.commitments) if (c.share !== null && c.share >= 0.8 && c.available > 0) out.push({ kind: 'empenho_baixo', cycleKey: c.id, dueAt: addDays(i.today, 10) });
    if (!i.commitments.some((c) => c.available > 0)) out.push({ kind: 'sem_empenho', cycleKey: i.today.slice(0, 4), dueAt: addDays(i.today, 5) });
  }
  // relatório mensal: um alerta por mês, X dias antes do prazo de envio (sem antecedência definida, não alerta)
  const rd = i.report?.required && i.report.dueDay && i.report.alertDaysBefore != null ? nextReportDue(i.report.dueDay, i.today) : null;
  if (rd && (i.stage === 'vigente' || i.stage === 'renovacao' || i.stage === 'reajuste' || i.stage === 'implantacao') && i.today >= addDays(rd, -i.report!.alertDaysBefore!)) out.push({ kind: 'relatorio_mensal', cycleKey: rd.slice(0, 7), dueAt: rd });
  if (i.openSignatureSince && i.today >= addDays(i.openSignatureSince.slice(0, 10), cfg.signatureSlaDays)) out.push({ kind: 'assinatura', cycleKey: i.openSignatureSince.slice(0, 10), dueAt: addDays(i.openSignatureSince.slice(0, 10), cfg.signatureSlaDays) });
  return out;
}

// ------------------------------------------------------------------ roteiros dos processos
export type StepRequirement = 'nota' | 'erp' | 'documento' | 'data' | 'decisao' | 'valores';
export type StepDef = { key: string; label: string; sectors: Sector[]; requires?: StepRequirement; docType?: DocType; optional?: boolean; hint?: string };
export const PROCESS_KINDS = ['implantacao', 'renovacao', 'reajuste', 'encerramento'] as const;
export type ProcessKind = (typeof PROCESS_KINDS)[number];
export const PROCESS_LABELS: Record<ProcessKind, string> = { implantacao: 'Implantação', renovacao: 'Renovação', reajuste: 'Reajuste', encerramento: 'Encerramento' };

const IMPLANTACAO: StepDef[] = [
  { key: 'erp_cadastro', label: 'Cadastrar/atualizar no ERP', sectors: ['administracao', 'financeiro'], requires: 'erp', hint: 'Informe o código do cliente/contrato no ERP. A integração automática depende do ERP configurado.' },
  { key: 'provisionamento', label: 'Provisionamento do faturamento (Financeiro)', sectors: ['financeiro'], requires: 'nota' },
  { key: 'documento_assinado', label: 'Anexar contrato assinado', sectors: ['comercial', 'administracao'], requires: 'documento', docType: 'CONTRATO' },
  { key: 'implantacao_entrega', label: 'Implantação e entrega', sectors: ['implantacao', 'sucesso_cliente'], requires: 'nota' },
  { key: 'ativacao_tecnica', label: 'Ativação técnica', sectors: ['implantacao'], requires: 'data' },
  { key: 'inicio_faturamento', label: 'Início do faturamento', sectors: ['financeiro'], requires: 'data' },
];
const RENOVACAO_PUBLICA: StepDef[] = [
  { key: 'verificar_prorrogacao', label: 'Verificar possibilidade de prorrogação e regime jurídico', sectors: ['inteligencia_comercial', 'juridico'], requires: 'decisao', hint: 'Validação de uma pessoa responsável. O sistema não decide a elegibilidade.' },
  { key: 'gerar_oficio', label: 'Gerar ofício de renovação (modelo institucional)', sectors: ['inteligencia_comercial'], requires: 'documento', docType: 'OFICIO' },
  { key: 'enviar_oficio', label: 'Enviar ofício por e-mail ao cliente', sectors: ['inteligencia_comercial'], requires: 'nota' },
  { key: 'manifestacao_cliente', label: 'Registrar manifestação do cliente', sectors: ['inteligencia_comercial', 'comercial'], requires: 'decisao' },
  { key: 'solicitar_aditivo', label: 'Solicitar termo aditivo', sectors: ['inteligencia_comercial'], requires: 'nota' },
  { key: 'analisar_aditivo', label: 'Analisar vigência, partes, valores e objeto do aditivo', sectors: ['inteligencia_comercial', 'juridico'], requires: 'nota' },
  { key: 'juridico', label: 'Encaminhar inconsistências ao Jurídico', sectors: ['juridico'], requires: 'nota', optional: true, hint: 'Pule se não houver inconsistências.' },
  { key: 'assinatura_diretoria', label: 'Assinatura da Diretoria', sectors: ['diretoria'], requires: 'data' },
  { key: 'assinatura_cliente', label: 'Assinatura do cliente', sectors: ['inteligencia_comercial', 'comercial'], requires: 'data' },
  { key: 'pdf_assinado', label: 'Anexar PDF final assinado', sectors: ['inteligencia_comercial', 'administracao'], requires: 'documento', docType: 'ADITIVO' },
  { key: 'erp', label: 'Atualizar dados no ERP', sectors: ['administracao', 'financeiro'], requires: 'erp' },
  { key: 'nova_vigencia', label: 'Registrar nova vigência (Contrato Renovado)', sectors: ['inteligencia_comercial'], requires: 'valores' },
];
const RENOVACAO_PRIVADA: StepDef[] = [
  { key: 'revisao_condicoes', label: 'Revisar condições atuais (Comercial e CSM)', sectors: ['comercial', 'sucesso_cliente'], requires: 'nota' },
  { key: 'proposta_continuidade', label: 'Registrar proposta de continuidade', sectors: ['comercial'], requires: 'nota' },
  { key: 'renegociacao', label: 'Renegociar valores, escopo e condições', sectors: ['comercial'], requires: 'nota', optional: true },
  { key: 'formalizacao', label: 'Formalizar aditivo ou novo contrato', sectors: ['comercial', 'juridico'], requires: 'documento', docType: 'ADITIVO' },
  { key: 'assinatura_diretoria', label: 'Assinatura da Diretoria', sectors: ['diretoria'], requires: 'data' },
  { key: 'assinatura_cliente', label: 'Assinatura do cliente', sectors: ['comercial'], requires: 'data' },
  { key: 'erp', label: 'Atualizar dados no ERP', sectors: ['administracao', 'financeiro'], requires: 'erp' },
  { key: 'nova_vigencia', label: 'Registrar nova vigência e agendar próxima renovação', sectors: ['comercial', 'inteligencia_comercial'], requires: 'valores' },
];
const REAJUSTE: StepDef[] = [
  { key: 'calculo', label: 'Calcular reajuste (índice e percentual)', sectors: ['financeiro', 'inteligencia_comercial'], requires: 'valores' },
  { key: 'aprovacao', label: 'Aprovação', sectors: ['diretoria', 'financeiro'], requires: 'decisao' },
  { key: 'comunicacao', label: 'Comunicar o cliente', sectors: ['comercial', 'inteligencia_comercial'], requires: 'nota' },
  { key: 'documentacao', label: 'Documentação (apostilamento/comunicado)', sectors: ['inteligencia_comercial', 'administracao'], requires: 'documento', docType: 'APOSTILAMENTO', optional: true },
  { key: 'aplicacao', label: 'Aplicar novo valor (data de aplicação)', sectors: ['financeiro'], requires: 'data' },
  { key: 'erp', label: 'Atualizar no ERP', sectors: ['financeiro', 'administracao'], requires: 'erp' },
];
const ENCERRAMENTO: StepDef[] = [
  { key: 'aviso_90', label: 'Aviso de 90 dias a Comercial e Financeiro', sectors: ['comercial', 'financeiro'], requires: 'nota', hint: 'Enviado automaticamente; registre as providências.' },
  { key: 'validacao_cs', label: 'Validação com Sucesso do Cliente', sectors: ['sucesso_cliente'], requires: 'decisao' },
  { key: 'desmobilizacao', label: 'Cancelamento/desmobilização', sectors: ['implantacao', 'sucesso_cliente'], requires: 'nota' },
  { key: 'faturamento_final', label: 'Faturamento final', sectors: ['financeiro'], requires: 'nota' },
  { key: 'baixa_operacional', label: 'Confirmar baixa operacional', sectors: ['implantacao', 'sucesso_cliente'], requires: 'nota' },
  { key: 'baixa_financeira', label: 'Confirmar baixa financeira', sectors: ['financeiro'], requires: 'nota' },
  { key: 'erp', label: 'Atualizar ERP', sectors: ['financeiro', 'administracao'], requires: 'erp' },
  { key: 'arquivamento', label: 'Arquivar documentos (nota final, responsável e local)', sectors: ['administracao', 'inteligencia_comercial'], requires: 'nota' },
];

/** Setores do sistema que têm etapas nos processos de contrato (podem ser renomeados, não excluídos). */
export const PROCESS_SECTORS: Sector[] = [...new Set([IMPLANTACAO, RENOVACAO_PUBLICA, RENOVACAO_PRIVADA, REAJUSTE, ENCERRAMENTO].flat().flatMap((x) => x.sectors))];
/** Chave de setor (do sistema ou criado pela empresa). */
export const SECTOR_KEY = /^[a-z0-9_]{2,40}$/;
export type SectorInfo = { key: string; label: string; system: boolean; processSteps: boolean };
/** Nome do setor: o da empresa (quando informado) ou o padrão do sistema. */
export const sectorLabel = (key: string, list?: { key: string; label: string }[] | null) => list?.find((x) => x.key === key)?.label ?? (SECTOR_LABELS as Record<string, string>)[key] ?? key;

export function processSteps(kind: ProcessKind, contractKind: ContractKind): StepDef[] {
  if (kind === 'implantacao') return IMPLANTACAO;
  if (kind === 'renovacao') return contractKind === 'publico' ? RENOVACAO_PUBLICA : RENOVACAO_PRIVADA;
  if (kind === 'reajuste') return REAJUSTE;
  return ENCERRAMENTO;
}

/** Texto com variáveis {{chave}} (ofício, e-mails). Variável sem valor fica em branco. */
export function fillTemplate(t: string, vars: Record<string, string | number | null | undefined>) {
  return t.replace(/\{\{\s*([a-z0-9_.]+)\s*\}\}/gi, (_m, k: string) => String(vars[k] ?? ''));
}
/** Assunto com [Nº] e [Nome]. */
export function fillSubject(t: string, number: string, client: string) {
  return t.replace(/\[N[ºo°]\]/gi, number).replace(/\[Nome\]/gi, client);
}

export const DEFAULT_OFICIO = `{{cidade}}, {{data_extenso}}

Ofício nº {{oficio_numero}}

Ao(À) {{cliente.nome}}
{{cliente.endereco}}

Assunto: Renovação do Contrato nº {{contrato.numero}}

Prezados(as),

Cumprimentando-os, a {{empresa.nome}} vem manifestar interesse na prorrogação do Contrato nº {{contrato.numero}}, cujo objeto é {{contrato.objeto}}, com vigência atual de {{contrato.inicio}} a {{contrato.termino}}.

Solicitamos a manifestação dessa instituição quanto à renovação por mais {{renovacao.meses}} meses, mantidas as condições contratuais vigentes, no valor mensal de {{contrato.valor_mensal}}.

Permanecemos à disposição para os esclarecimentos necessários.

Atenciosamente,

{{responsavel.nome}}
{{empresa.nome}}`;

// ------------------------------------------------------------------ tipos de contrato e extrato
export const BILLING_TYPES = ['recorrente', 'frequente', 'medicao', 'hibrido'] as const;
export type BillingType = (typeof BILLING_TYPES)[number];
export const BILLING_TYPE_LABELS: Record<BillingType, string> = { recorrente: 'Recorrente', frequente: 'Frequente', medicao: 'Medição', hibrido: 'Híbrido' };
export const BILLING_TYPE_HINTS: Record<BillingType, string> = {
  recorrente: 'Mensalidade fixa durante a vigência.',
  frequente: 'Cobranças lançadas a cada ocorrência, com valor variável.',
  medicao: 'Saldo contratado consumido pelas negociações (oportunidades).',
  hibrido: 'Mensalidade (itens recorrentes) e medição (saldo consumido pelas negociações) no mesmo contrato.',
};
/** Tem medição (saldo consumido por medição/negociação): Medição e Híbrido. */
export const isMeasured = (t: string | null | undefined) => t === 'medicao' || t === 'hibrido';
/** Tipo pelo que o contrato tem: recorrente + medição/venda = Híbrido; mantém Frequente. */
export function billingTypeFor(current: BillingType, has: { recurring: boolean; measured: boolean }): BillingType {
  if (current === 'frequente') return current;
  if (has.recurring && has.measured) return 'hibrido';
  if (current === 'hibrido') return has.recurring ? 'recorrente' : 'medicao';
  return current;
}
export const LEDGER_KINDS = ['credito', 'consumo', 'estorno', 'faturamento'] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];
export const LEDGER_LABELS: Record<LedgerKind, string> = { credito: 'Crédito de saldo', consumo: 'Consumo', estorno: 'Estorno', faturamento: 'Lançamento de faturamento' };

/** Saldo do contrato por medição: créditos − consumos + estornos. */
export function ledgerTotals(entries: { kind: string; amountCents: number }[]) {
  const sum = (k: string) => entries.filter((e) => e.kind === k).reduce((a, e) => a + e.amountCents, 0);
  const credited = sum('credito'), consumed = sum('consumo') - sum('estorno'), billed = sum('faturamento');
  return { credited, consumed, billed, available: credited - consumed, usedShare: credited ? consumed / credited : null };
}

/**
 * Faturamento do período por tipo (registrado no CRM até o ERP ser integrado):
 * recorrente = mensalidade × meses de vigência ativos no período (previsto);
 * frequente = lançamentos de faturamento; medição = consumos líquidos.
 */
export function recurringBilledInPeriod(monthlyCents: number, billingStart: string | null, endAt: string | null, from: string, to: string) {
  if (!billingStart || monthlyCents <= 0) return 0;
  let months = 0;
  let cur = `${from.slice(0, 7)}-01`;
  while (cur <= to) {
    const monthEnd = addDays(addMonths(cur, 1), -1);
    if (billingStart <= monthEnd && (!endAt || endAt >= cur)) months++;
    cur = addMonths(cur, 1);
  }
  return months * monthlyCents;
}

/** Variáveis do sistema disponíveis nos modelos de contrato. */
export const CONTRACT_TEMPLATE_VARIABLES: { key: string; label: string }[] = [
  { key: 'cliente.nome', label: 'Nome/razão social do cliente' }, { key: 'cliente.documento', label: 'CPF/CNPJ' }, { key: 'cliente.email', label: 'E-mail do cliente' },
  { key: 'cliente.telefone', label: 'Telefone do cliente' }, { key: 'cliente.endereco', label: 'Endereço do cliente' },
  { key: 'contrato.numero', label: 'Número do contrato' }, { key: 'contrato.codigo', label: 'Código interno (CT-…)' }, { key: 'contrato.objeto', label: 'Objeto' },
  { key: 'contrato.tipo', label: 'Tipo (Recorrente, Frequente, Medição)' }, { key: 'contrato.assinatura', label: 'Data de assinatura' },
  { key: 'contrato.inicio', label: 'Início da vigência' }, { key: 'contrato.termino', label: 'Término da vigência' }, { key: 'contrato.prazo_meses', label: 'Prazo em meses' },
  { key: 'contrato.valor_mensal', label: 'Valor mensal (R$)' }, { key: 'contrato.valor_global', label: 'Valor global (R$)' }, { key: 'contrato.saldo', label: 'Saldo contratado (medição)' },
  { key: 'contrato.dia_faturamento', label: 'Dia de faturamento' }, { key: 'contrato.condicoes_faturamento', label: 'Condições de faturamento' },
  { key: 'contrato.indice_reajuste', label: 'Índice de reajuste' }, { key: 'contrato.data_base', label: 'Data-base do reajuste' }, { key: 'contrato.condicoes_especificas', label: 'Condições específicas' },
  { key: 'contrato.orgao', label: 'Órgão contratante (público)' }, { key: 'contrato.processo', label: 'Processo administrativo' },
  { key: 'contrato.itens_texto', label: 'Itens em texto (uma linha por item)' },
  { key: 'responsavel.nome', label: 'Responsável comercial' }, { key: 'empresa.nome', label: 'Nome da empresa' },
  ...DATE_TEMPLATE_VARIABLES.map((v) => ({ key: v.key, label: `${v.label} (ex.: ${v.example})` })),
];
/** Bloco de repetição para a tabela de itens: {{#itens}} {{descricao}} {{quantidade}} {{valor_unitario}} {{valor_total}} {{/itens}} */
export const CONTRACT_ITEM_LOOP = ['descricao', 'quantidade', 'valor_unitario', 'valor_total'];

// ------------------------------------------------------------------ consumo (medição) e empenho (público)
export type ConsumptionPace = 'sem_dados' | 'no_ritmo' | 'acelerado' | 'lento' | 'esgotado';
export const PACE_LABELS: Record<ConsumptionPace, string> = { sem_dados: 'Sem dados suficientes', no_ritmo: 'No ritmo', acelerado: 'Acima do ritmo', lento: 'Abaixo do ritmo', esgotado: 'Saldo esgotado' };
export type ConsumptionIndicator = {
  credited: number; consumed: number; remaining: number; share: number | null; elapsedShare: number | null; gapPp: number | null;
  pace: ConsumptionPace; avgMonthlyCents: number | null; exhaustAt: string | null; exhaustBeforeEnd: boolean; lowBalance: boolean; unusedAtEndCents: number | null;
};
export const CONSUMPTION_RULES = { fastGap: 0.15, slowGap: 0.25, slowMinElapsed: 0.3, lowBalance: 0.15 };

/**
 * Ritmo do consumo: % consumido contra % da vigência já decorrida. Projeção pela média dos últimos 3 meses com consumo:
 * quando o saldo acaba (e se acaba antes do fim) ou quanto sobra no fim (receita contratada que não vira faturamento).
 */
export function consumptionIndicator(i: { credited: number; consumed: number; startAt: string | null; endAt: string | null; today: string; monthly: { month: string; cents: number }[] }, rules = CONSUMPTION_RULES): ConsumptionIndicator {
  const remaining = i.credited - i.consumed;
  const share = i.credited > 0 ? i.consumed / i.credited : null;
  const elapsedShare = i.startAt && i.endAt && i.endAt > i.startAt ? Math.max(0, Math.min(1, daysBetween(i.startAt, i.today) / Math.max(1, daysBetween(i.startAt, i.endAt)))) : null;
  const gapPp = share !== null && elapsedShare !== null ? Math.round((share - elapsedShare) * 1000) / 10 : null;
  const recent = [...i.monthly].filter((m) => m.month <= i.today.slice(0, 7)).sort((a, b) => b.month.localeCompare(a.month)).slice(0, 3).filter((m) => m.cents > 0);
  const avgMonthlyCents = recent.length ? Math.round(recent.reduce((t, m) => t + m.cents, 0) / recent.length) : null;
  let exhaustAt: string | null = null;
  if (remaining > 0 && avgMonthlyCents && avgMonthlyCents > 0) exhaustAt = addDays(i.today, Math.round((remaining / avgMonthlyCents) * 30.44));
  const exhaustBeforeEnd = !!(exhaustAt && i.endAt && exhaustAt < i.endAt && i.today < i.endAt);
  const monthsLeft = i.endAt && i.today < i.endAt ? daysBetween(i.today, i.endAt) / 30.44 : 0;
  const unusedAtEndCents = avgMonthlyCents !== null && i.endAt ? Math.max(0, Math.round(remaining - avgMonthlyCents * monthsLeft)) : null;
  let pace: ConsumptionPace = 'sem_dados';
  if (i.credited > 0 && remaining <= 0) pace = 'esgotado';
  else if (share !== null && elapsedShare !== null && elapsedShare > 0.05) {
    if (share - elapsedShare > rules.fastGap) pace = 'acelerado';
    else if (elapsedShare >= rules.slowMinElapsed && elapsedShare - share > rules.slowGap) pace = 'lento';
    else pace = 'no_ritmo';
  }
  const lowBalance = i.credited > 0 && remaining > 0 && remaining / i.credited <= rules.lowBalance;
  return { credited: i.credited, consumed: i.consumed, remaining, share, elapsedShare, gapPp, pace, avgMonthlyCents, exhaustAt, exhaustBeforeEnd, lowBalance, unusedAtEndCents };
}

/** Consumo líquido por mês (consumos − estornos), para a curva e a projeção. */
export function monthlyConsumption(entries: { kind: string; amountCents: number; occurredOn: string }[]) {
  const map = new Map<string, number>();
  for (const e of entries) {
    if (e.kind !== 'consumo' && e.kind !== 'estorno') continue;
    const m = e.occurredOn.slice(0, 7);
    map.set(m, (map.get(m) ?? 0) + (e.kind === 'consumo' ? e.amountCents : -e.amountCents));
  }
  return [...map.entries()].map(([month, cents]) => ({ month, cents })).sort((a, b) => a.month.localeCompare(b.month));
}

/**
 * Saldo de cada empenho: valor empenhado − o que foi faturado contra ele (consumos/lançamentos ligados, estornos devolvem).
 * Empenho anulado não tem saldo.
 */
export function commitmentBalances(commitments: { id: string; amountCents: number; cancelled: boolean }[], uses: { commitmentId: string | null; kind: string; amountCents: number }[]) {
  return commitments.map((c) => {
    const used = uses.filter((u) => u.commitmentId === c.id).reduce((t, u) => t + (u.kind === 'estorno' ? -u.amountCents : u.amountCents), 0);
    const available = c.cancelled ? 0 : c.amountCents - used;
    return { id: c.id, used, available, share: c.amountCents > 0 ? used / c.amountCents : null };
  });
}

// ------------------------------------------------------------------ habilitação (certidões da empresa, por filial)
export const COMPANY_DOC_KINDS = ['cnd_federal', 'crf_fgts', 'cndt', 'cnd_estadual', 'cnd_municipal', 'alvara', 'falencia', 'outro'] as const;
export type CompanyDocKind = (typeof COMPANY_DOC_KINDS)[number];
export const COMPANY_DOC_LABELS: Record<CompanyDocKind, string> = {
  cnd_federal: 'CND Federal (Receita/PGFN)', crf_fgts: 'CRF do FGTS', cndt: 'CNDT (débitos trabalhistas)', cnd_estadual: 'CND Estadual', cnd_municipal: 'CND Municipal',
  alvara: 'Alvará de funcionamento', falencia: 'Certidão de falência e recuperação judicial', outro: 'Outro documento',
};
/** Exigidas para manter contrato público (regularidade fiscal e trabalhista). */
export const REQUIRED_PUBLIC_DOCS: CompanyDocKind[] = ['cnd_federal', 'crf_fgts', 'cndt', 'cnd_estadual', 'cnd_municipal'];
export type DocStatus = 'valida' | 'vence_30' | 'vence_15' | 'vence_7' | 'vencida' | 'falta';
export const DOC_STATUS_LABELS: Record<DocStatus, string> = { valida: 'Válida', vence_30: 'Vence em até 30 dias', vence_15: 'Vence em até 15 dias', vence_7: 'Vence em até 7 dias', vencida: 'Vencida', falta: 'Não cadastrada' };
/** Situação pela validade (o último dia da validade ainda vale). */
export function docStatus(expiresOn: string | null | undefined, today: string): { status: DocStatus; days: number | null } {
  if (!expiresOn) return { status: 'falta', days: null };
  const days = daysBetween(today, expiresOn);
  return { status: days < 0 ? 'vencida' : days <= 7 ? 'vence_7' : days <= 15 ? 'vence_15' : days <= 30 ? 'vence_30' : 'valida', days };
}

// ------------------------------------------------------------------ aditivos (limite legal) e reajuste por índice oficial
/** Finalidades de um termo aditivo. Um aditivo pode ter várias (ex.: prorrogação + reajuste + supressão). */
export const AMENDMENT_KINDS = ['acrescimo', 'supressao', 'prazo', 'reajuste', 'reequilibrio', 'itens', 'outro'] as const;
export type AmendmentKind = (typeof AMENDMENT_KINDS)[number];
export const AMENDMENT_LABELS: Record<AmendmentKind, string> = {
  acrescimo: 'Acréscimo de valor/quantidade', supressao: 'Supressão', prazo: 'Prorrogação de prazo', reajuste: 'Reajuste',
  reequilibrio: 'Reequilíbrio econômico-financeiro', itens: 'Alteração dos itens', outro: 'Outro',
};

/** Valor original do contrato (base do limite): valor global da 1ª versão; sem ele, mensal × prazo. */
export function originalValue(v: { totalCents: number | null; monthlyCents: number; termMonths: number | null }) {
  return v.totalCents && v.totalCents > 0 ? v.totalCents : v.monthlyCents * (v.termMonths ?? 12);
}

/**
 * Uso do limite legal de alteração (Lei 14.133 art. 125 / Lei 8.666 art. 65 §1º): acréscimos e supressões são somados
 * separadamente (sem compensar um com o outro), sobre o valor inicial atualizado. Limite: 25% (50% em reforma).
 * Supressão acima do limite só por acordo entre as partes.
 */
export function amendmentLimits(baseCents: number, list: { kind: string; valueDeltaCents: number }[], reforma = false) {
  const limitPct = reforma ? 0.5 : 0.25;
  const add = list.filter((a) => a.kind === 'acrescimo').reduce((t, a) => t + Math.abs(a.valueDeltaCents), 0);
  const sup = list.filter((a) => a.kind === 'supressao').reduce((t, a) => t + Math.abs(a.valueDeltaCents), 0);
  const cap = Math.round(baseCents * limitPct);
  return {
    baseCents, limitPct, capCents: cap,
    acrescimo: { cents: add, share: baseCents ? add / baseCents : null, remainingCents: Math.max(0, cap - add) },
    supressao: { cents: sup, share: baseCents ? sup / baseCents : null, remainingCents: Math.max(0, Math.round(baseCents * 0.25) - sup) },
  };
}

/** Erro de limite para um novo aditivo em contrato público (null = permitido). */
export function amendmentError(isPublicRegime: boolean, limits: ReturnType<typeof amendmentLimits>, a: { kind: string; valueDeltaCents: number; acordo?: boolean }) {
  if (!isPublicRegime) return null;
  const v = Math.abs(a.valueDeltaCents);
  const fmt = (c: number) => `R$ ${(c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (a.kind === 'acrescimo' && v > limits.acrescimo.remainingCents) return `Acima do limite legal de acréscimo (${Math.round(limits.limitPct * 100)}% do valor inicial): restam ${fmt(limits.acrescimo.remainingCents)}.`;
  if (a.kind === 'supressao' && !a.acordo && v > limits.supressao.remainingCents) return `Supressão acima de 25% do valor inicial só com acordo entre as partes: restam ${fmt(limits.supressao.remainingCents)}.`;
  return null;
}

/** Série mensal do índice (Banco Central, SGS) pelo nome do índice informado no contrato. IST (Anatel) não tem série no SGS. */
export const INDEX_SGS: Record<string, number> = { IPCA: 433, INPC: 188, 'IGP-M': 189, 'IGP-DI': 190 };
export function indexCodeOf(name: string | null | undefined): { key: string; code: number } | null {
  const n = (name ?? '').toUpperCase().replace(/\s+/g, '');
  if (n.includes('IGP-M') || n.includes('IGPM')) return { key: 'IGP-M', code: 189 };
  if (n.includes('IGP-DI') || n.includes('IGPDI')) return { key: 'IGP-DI', code: 190 };
  if (n.includes('IPCA')) return { key: 'IPCA', code: 433 };
  if (n.includes('INPC')) return { key: 'INPC', code: 188 };
  return null;
}
/** Os 12 meses que antecedem o aniversário (ex.: aniversário 2026-03-10 → mar/2025 a fev/2026). */
export function adjustmentWindow(anniversary: string) {
  const end = addMonths(`${anniversary.slice(0, 7)}-01`, -1);
  return { from: addMonths(end, -11), to: end };
}
/** Acumulado de variações mensais em %: Π(1 + v/100) − 1, em % com 4 casas. */
export function accumulatedPct(monthly: number[]) {
  const f = monthly.reduce((t, v) => t * (1 + v / 100), 1);
  return Math.round((f - 1) * 1_000_000) / 10_000;
}

// ------------------------------------------------------------------ central de atenção e painel executivo
export const ATTENTION_LEVELS = ['critica', 'alta', 'media'] as const;
export type AttentionLevel = (typeof ATTENTION_LEVELS)[number];
export const ATTENTION_LEVEL_LABELS: Record<AttentionLevel, string> = { critica: 'Crítico', alta: 'Alto', media: 'Atenção' };
/** Gravidade de cada notificação antes do prazo. Vencida sobe um nível. */
export const ALERT_BASE_LEVEL: Record<AlertKind, AttentionLevel> = {
  renovacao: 'alta', reajuste: 'media', garantia: 'alta', documento_pendente: 'media', assinatura: 'alta', provisionamento: 'alta', implantacao: 'alta',
  encerramento_90: 'alta', encerramento_30: 'critica', consumo_acelerado: 'alta', consumo_lento: 'media', saldo_baixo: 'alta', esgotamento: 'critica', empenho_baixo: 'alta', sem_empenho: 'critica', relatorio_mensal: 'media',
};
const up = (l: AttentionLevel): AttentionLevel => (l === 'media' ? 'alta' : 'critica');
/** Nível final: vencido sobe um nível; a 3 dias do prazo, "atenção" vira "alto". */
export function attentionLevel(base: AttentionLevel, dueAt: string | null, today: string): AttentionLevel {
  if (!dueAt) return base;
  const d = daysBetween(today, dueAt);
  if (d < 0) return up(base);
  if (d <= 3 && base === 'media') return 'alta';
  return base;
}
/**
 * Prioridade para ordenar a central: gravidade primeiro, depois atraso, proximidade do prazo e valor em jogo.
 * Um crítico sempre vem antes de um alto, que vem antes de "atenção".
 */
export function attentionScore(level: AttentionLevel, dueAt: string | null, today: string, valueCents: number) {
  const w = level === 'critica' ? 30_000 : level === 'alta' ? 20_000 : 10_000;
  const d = dueAt ? daysBetween(today, dueAt) : 30;
  const time = d < 0 ? 300 + Math.min(60, -d) * 5 : Math.max(0, 30 - d) * 5;
  const money = valueCents > 0 ? Math.min(400, Math.round(Math.log10(valueCents / 100 + 1) * 60)) : 0;
  return w + time + money;
}

/** Valor anual de um contrato para concentração e risco: mensal × 12; sem mensal, o global proporcional a 12 meses. */
export function annualValueCents(r: { monthlyCents: number; totalCents: number | null; termMonths: number | null }) {
  if (r.monthlyCents > 0) return r.monthlyCents * 12;
  if (r.totalCents) return Math.round((r.totalCents / Math.max(1, r.termMonths ?? 12)) * 12);
  return 0;
}
/**
 * Backlog: o que ainda falta faturar do contratado.
 * Recorrente = mensal × meses restantes; medição = saldo disponível; frequente = global − faturado.
 */
export function backlogCents(r: { billingType: string; monthlyCents: number; totalCents: number | null; endAt: string | null }, today: string, ledger: { available: number; billed: number }) {
  if (isMeasured(r.billingType)) return Math.max(0, ledger.available);
  if (r.billingType === 'frequente') return r.totalCents ? Math.max(0, r.totalCents - ledger.billed) : 0;
  if (!r.endAt || r.endAt < today) return 0;
  const months = Math.max(0, Math.round((daysBetween(today, r.endAt) / 30.4) * 10) / 10);
  return Math.round(r.monthlyCents * months);
}
/**
 * Receita em risco por janela: contratos que terminam dentro da janela sem renovação concluída,
 * ou com encerramento previsto (data de encerramento, ou término, dentro da janela).
 */
export function revenueAtRisk(list: { endAt: string | null; closureExpected: boolean; closureAt: string | null; renewed: boolean; annualCents: number; monthlyCents: number }[], today: string, windows = [30, 60, 90, 180]) {
  return windows.map((days) => {
    const limit = addDays(today, days);
    const hit = list.filter((r) => {
      const when = r.closureExpected ? (r.closureAt ?? r.endAt) : r.renewed ? null : r.endAt;
      return !!when && when <= limit && (when >= today || r.closureExpected);
    });
    const closing = hit.filter((r) => r.closureExpected);
    return { days, n: hit.length, monthlyCents: hit.reduce((t, r) => t + r.monthlyCents, 0), annualCents: hit.reduce((t, r) => t + r.annualCents, 0), closureN: closing.length, closureCents: closing.reduce((t, r) => t + r.monthlyCents, 0) };
  });
}
/** Concentração da carteira por cliente: participação do maior, dos 5 maiores e o índice HHI (0 a 10.000). */
export function concentration(values: { key: string; name: string; cents: number }[]) {
  const total = values.reduce((t, v) => t + v.cents, 0);
  const sorted = [...values].filter((v) => v.cents > 0).sort((a, b) => b.cents - a.cents);
  if (!total) return { totalCents: 0, top1: null, top1Share: null, top5Share: null, hhi: null, level: null as 'baixa' | 'moderada' | 'alta' | null };
  const share = (v: number) => v / total;
  const hhi = Math.round(sorted.reduce((t, v) => t + (share(v.cents) * 100) ** 2, 0));
  return {
    totalCents: total, top1: sorted[0] ? { key: sorted[0].key, name: sorted[0].name, cents: sorted[0].cents } : null,
    top1Share: share(sorted[0]?.cents ?? 0), top5Share: share(sorted.slice(0, 5).reduce((t, v) => t + v.cents, 0)), hhi,
    level: (hhi >= 2500 ? 'alta' : hhi >= 1500 ? 'moderada' : 'baixa') as 'baixa' | 'moderada' | 'alta',
  };
}

/**
 * Classificação do item do contrato (decisão de 05/11/2026):
 * - recorrente: mensalidade (entra no valor mensal e na recorrência);
 * - venda: pagamento único (equipamento, instalação, serviço pontual);
 * - consumo: valor estimado consumido sob demanda/medição (não é recorrência).
 */
export const CONTRACT_ITEM_KINDS = ['recorrente', 'venda', 'consumo'] as const;
export type ContractItemKind = (typeof CONTRACT_ITEM_KINDS)[number];
export const CONTRACT_ITEM_KIND_LABELS: Record<ContractItemKind, string> = { recorrente: 'Recorrente', venda: 'Venda', consumo: 'Consumo' };
/** Classificação do item (itens antigos: marcação "recurring"; sem nada, recorrente). */
export const itemKindOf = (i: { kind?: string | null; recurring?: boolean }): ContractItemKind =>
  (CONTRACT_ITEM_KINDS as readonly string[]).includes(i.kind ?? '') ? (i.kind as ContractItemKind) : i.recurring === false ? 'venda' : 'recorrente';

/**
 * Valores do contrato a partir dos itens: mensal (recorrência) = só os itens recorrentes; global = mensal × prazo (meses)
 * + vendas + consumo (somados uma única vez). Sem prazo, o global fica sem cálculo (null).
 */
export function contractItemAmounts(item: { qty: number; unitCents: number; kind?: string | null; recurring?: boolean }, termMonths: number | null | undefined) {
  const recurring = itemKindOf(item) === 'recorrente';
  const quantity4 = Math.round(Math.max(0, item.qty) * 10_000);
  const price4 = Math.round(Math.max(0, item.unitCents) * 100);
  const amountCents = (quantity: number) => Number((BigInt(quantity) * BigInt(price4) + 500_000n) / 1_000_000n);
  const months = termMonths && termMonths > 0 ? termMonths : null;
  // recorrente: preço unitário × quantidade (valor do mês) e só depois × meses de vigência
  const monthly = recurring ? amountCents(quantity4) : null;
  return {
    monthlyQty: recurring ? quantity4 / 10_000 : null,
    monthlyCents: monthly,
    quantityInTerm: recurring ? (months === null ? null : quantity4 * months / 10_000) : quantity4 / 10_000,
    // venda/consumo (medição): preço unitário × quantidade, sem multiplicar pela vigência
    valueInTermCents: recurring ? (months === null ? null : monthly! * months) : amountCents(quantity4),
  };
}

/** Franquia mensal de uma linha recorrente: a informada; sem ela, o contratado dividido pelos meses de vigência. */
export function recurringMonthlyQty4(l: { classification: string; qty4: number; monthlyQty4?: number | null }, termMonths: number | null | undefined): number {
  if (l.classification !== 'recorrente') return 0;
  if (l.monthlyQty4 && l.monthlyQty4 > 0) return l.monthlyQty4;
  return termMonths && termMonths > 0 && l.qty4 > 0 ? Math.round(l.qty4 / termMonths) : 0;
}

/** Valor contratado de uma linha do controle: recorrente = (franquia × preço) × meses; demais = quantidade × preço. */
export function lineContractedCents(l: { classification: string; qty4: number; monthlyQty4?: number | null }, price4: number) {
  const v = (q4: number) => Number((BigInt(Math.round(q4)) * BigInt(Math.round(price4)) + 500_000n) / 1_000_000n);
  if (l.classification === 'recorrente' && l.monthlyQty4 && l.monthlyQty4 > 0 && l.qty4 % l.monthlyQty4 === 0) return v(l.monthlyQty4) * (l.qty4 / l.monthlyQty4);
  return v(l.qty4);
}

export function contractValuesFromItems(items: readonly { qty: number; unitCents: number; kind?: string | null; recurring?: boolean }[], termMonths: number | null | undefined) {
  const sum = (k: ContractItemKind) => items.filter((i) => itemKindOf(i) === k).reduce((a, i) => a + contractItemAmounts(i, 1).valueInTermCents!, 0);
  const monthlyCents = sum('recorrente'), oneTimeCents = sum('venda'), consumptionCents = sum('consumo');
  const totalCents = termMonths && termMonths > 0
    ? items.reduce((total, item) => total + contractItemAmounts(item, termMonths).valueInTermCents!, 0) : null;
  return { monthlyCents, oneTimeCents, consumptionCents, totalCents };
}


// ------------------------------------------------------------------ relatório mensal do contrato
/**
 * Relatório mensal exigido pelo contrato: quais relatórios (técnico e/ou de medição, marcados à parte), setor que envia,
 * quem valida, dia do mês do envio e antecedência do alerta. Contratos antigos (sem as marcações) = relatório técnico.
 */
export type ReportTerms = { required: boolean; technical?: boolean; measurement?: boolean; sector: string | null; validatorId: string | null; dueDay: number | null; alertDaysBefore: number | null };

/** Relatórios exigidos: técnico e/ou de medição (antigo `required` sem marcação = técnico). */
export function reportKinds(t: ReportTerms | null | undefined): { technical: boolean; measurement: boolean } {
  if (!t?.required) return { technical: false, measurement: false };
  if (t.technical === undefined && t.measurement === undefined) return { technical: true, measurement: false };
  return { technical: !!t.technical, measurement: !!t.measurement };
}
/** "relatório técnico", "relatório de medição" ou "relatórios técnico e de medição". */
export function reportKindsLabel(t: ReportTerms | null | undefined): string {
  const k = reportKinds(t);
  return k.technical && k.measurement ? 'relatórios técnico e de medição' : k.measurement ? 'relatório de medição' : 'relatório técnico';
}

/** Prazo de envio deste mês (dia limitado ao fim do mês); se já passou, o do mês seguinte. */
export function nextReportDue(dueDay: number, today: string): string {
  const at = (ym: string) => {
    const [y, m] = ym.split('-').map(Number) as [number, number];
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${ym}-${String(Math.min(Math.max(1, dueDay), last)).padStart(2, '0')}`;
  };
  const cur = at(today.slice(0, 7));
  if (cur >= today) return cur;
  const [y, m] = today.slice(0, 7).split('-').map(Number) as [number, number];
  return at(m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`);
}

/** Termos válidos para salvar: exigido pede setor, validador e dia do envio. */
export function reportTermsIssues(t: ReportTerms | null | undefined): { path: string; message: string }[] {
  if (!t?.required) return [];
  const out: { path: string; message: string }[] = [];
  if (!t.sector) out.push({ path: 'reportTerms.sector', message: 'Informe o setor responsável pelo envio.' });
  if (!t.validatorId) out.push({ path: 'reportTerms.validatorId', message: 'Informe quem valida o relatório.' });
  if (!t.dueDay) out.push({ path: 'reportTerms.dueDay', message: 'Informe o dia do envio mensal.' });
  return out;
}

/** Mensagens da rotina de relatório: aviso de inclusão na rotina e lembrete antes do prazo. */
export const REPORT_MESSAGE_KINDS = ['inicio_rotina', 'lembrete'] as const;
export type ReportMessageKind = (typeof REPORT_MESSAGE_KINDS)[number];
export const REPORT_MESSAGE_LABELS: Record<ReportMessageKind, string> = { inicio_rotina: 'Inclusão na rotina', lembrete: 'Lembrete antes do envio' };
export const REPORT_CHANNELS = ['email', 'whatsapp', 'glpi'] as const;
export type ReportChannel = (typeof REPORT_CHANNELS)[number];
export const REPORT_CHANNEL_LABELS: Record<ReportChannel, string> = { email: 'E-mail', whatsapp: 'WhatsApp', glpi: 'Chamado no GLPI' };
export const REPORT_VARIABLES = [
  ['destinatario', 'Nome de quem recebe'], ['cliente', 'Nome do cliente'], ['contrato', 'Número do contrato'], ['codigo', 'Código CT'], ['objeto', 'Objeto do contrato'],
  ['relatorios', 'Relatórios exigidos (técnico e/ou de medição)'], ['setor', 'Setor responsável pelo envio'], ['validador', 'Quem valida'], ['dia_envio', 'Dia do envio mensal'], ['proximo_envio', 'Próximo prazo de envio'], ['dias_para_envio', 'Dias até o prazo'], ['empresa', 'Nome da empresa'],
] as const;
export type ReportMessage = { channels: ReportChannel[]; subject: string; body: string; whatsapp: string; glpi: { entityId: number | null; groupId: number | null; categoryId: number | null } };
export type ReportMessages = Partial<Record<ReportMessageKind, ReportMessage>>;
