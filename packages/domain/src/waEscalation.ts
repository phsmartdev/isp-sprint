/**
 * Modelos de WhatsApp com escalonamento por nível (05/12/2026).
 * Para cada aviso com prazo (chamado GLPI, alerta de contrato, atividade de contrato, aprovação pendente) a empresa escreve
 * um modelo por nível — Operação, Liderança, Gestão e Diretoria — com variáveis ({{cliente.nome}}, {{prazo}}...).
 * Cada nível tem a sua regra de quando sai, configurável no modelo:
 *  - base "aviso": X horas depois que a pendência surgiu, se ainda não foi resolvida;
 *  - base "prazo": X horas em relação ao prazo (negativo = antes de vencer, positivo = depois de vencido).
 * Operação = quem precisa agir; os demais níveis = pessoas com aquele cargo (Usuários → cargo no setor) nos setores do modelo.
 * Além dos níveis, o modelo pode ter o aviso de abertura (06/12/2026): mensagem própria para a Operação assim que a pendência
 * surge, uma vez só, independente dos níveis pelo prazo.
 */
import type { SectorRole } from './access';

export const WA_LEVELS = ['operador', 'lideranca', 'gestao', 'diretoria'] as const satisfies readonly SectorRole[];
export type WaLevel = (typeof WA_LEVELS)[number];
export const WA_LEVEL_LABELS: Record<WaLevel, string> = { operador: 'Operação', lideranca: 'Liderança', gestao: 'Gestão', diretoria: 'Diretoria' };
export const WA_LEVEL_HINTS: Record<WaLevel, string> = {
  operador: 'Quem precisa agir: responsável pelo chamado, pelo alerta, pela atividade ou quem tem alçada para aprovar.',
  lideranca: 'Pessoas com cargo Liderança nos setores do modelo.',
  gestao: 'Pessoas com cargo Gestão nos setores do modelo.',
  diretoria: 'Pessoas com cargo Diretoria nos setores do modelo.',
};

/** Envio registrado: um dos níveis ou o aviso de abertura. */
export const WA_SEND_LEVELS = [...WA_LEVELS, 'abertura'] as const;
export type WaSendLevel = (typeof WA_SEND_LEVELS)[number];
export const WA_SEND_LEVEL_LABELS: Record<WaSendLevel, string> = { ...WA_LEVEL_LABELS, abertura: 'Abertura' };
/** O aviso de abertura só sai para pendências que surgiram há até isso (ligar o modelo não avisa as antigas como novas). */
export const WA_OPENING_MAX_HOURS = 24;

export const WA_EVENTS = ['glpi_chamado', 'contrato_alerta', 'contrato_atividade', 'aprovacao'] as const;
export type WaEvent = (typeof WA_EVENTS)[number];

export type WaVar = { key: string; label: string; sample: string };
const COMMON: WaVar[] = [
  { key: 'destinatario.nome', label: 'Primeiro nome de quem recebe', sample: 'Ana' },
  { key: 'nivel', label: 'Nível do aviso', sample: 'Liderança' },
  { key: 'prazo', label: 'Prazo (data e hora)', sample: '06/12/2026 18:00' },
  { key: 'situacao', label: 'Situação do prazo', sample: 'venceu há 3 h' },
  { key: 'aberto_ha', label: 'Tempo desde que surgiu', sample: '5 h' },
  { key: 'link', label: 'Link no RevOps', sample: 'https://revops.exemplo.com.br/...' },
];

export const WA_EVENT_INFO: Record<WaEvent, { label: string; desc: string; hasDeadline: boolean; vars: WaVar[] }> = {
  glpi_chamado: {
    label: 'Chamado do GLPI', desc: 'Chamados abertos dos Dados Planejados, enquanto não forem solucionados.', hasDeadline: true,
    vars: [
      { key: 'chamado.numero', label: 'Número do chamado', sample: '48213' },
      { key: 'chamado.titulo', label: 'Título do chamado', sample: 'Lentidão no link da unidade Centro' },
      { key: 'chamado.detalhes', label: 'Descrição do chamado (até 1000 caracteres)', sample: 'Desde ontem o link da unidade Centro está lento.\nCircuito: 123' },
      { key: 'chamado.aberto_por', label: 'Quem abriu o chamado', sample: 'Maria Souza' },
      { key: 'cliente.nome', label: 'Cliente (entidade)', sample: 'Prefeitura de Exemplo' },
      { key: 'grupo.nome', label: 'Grupo atribuído', sample: 'Comercial Corporativo' },
      { key: 'responsavel.nome', label: 'Responsável no GLPI', sample: 'Carlos Souza' },
      { key: 'link.glpi', label: 'Link do chamado no GLPI', sample: 'https://glpi.exemplo.com.br/front/ticket.form.php?id=48213' },
    ],
  },
  contrato_alerta: {
    label: 'Alerta de contrato', desc: 'Alertas abertos do monitoramento diário (renovação, reajuste, saldo, empenho...), até serem concluídos.', hasDeadline: true,
    vars: [
      { key: 'contrato.numero', label: 'Código do contrato', sample: 'CT-0142' },
      { key: 'cliente.nome', label: 'Cliente', sample: 'Hospital Exemplo' },
      { key: 'alerta.tipo', label: 'Tipo do alerta', sample: 'Renovação' },
      { key: 'alerta.detalhe', label: 'Detalhe do alerta', sample: 'Vigência termina em 60 dias.' },
      { key: 'responsavel.nome', label: 'Responsável pelo alerta', sample: 'Carlos Souza' },
    ],
  },
  contrato_atividade: {
    label: 'Atividade de contrato', desc: 'Atividades dos contratos (matriz de responsabilidades) não concluídas, com prazo.', hasDeadline: true,
    vars: [
      { key: 'contrato.numero', label: 'Código do contrato', sample: 'CT-0142' },
      { key: 'cliente.nome', label: 'Cliente', sample: 'Hospital Exemplo' },
      { key: 'atividade.titulo', label: 'Atividade', sample: 'Enviar relatório mensal de medição' },
      { key: 'responsavel.nome', label: 'Responsável pela atividade', sample: 'Carlos Souza' },
    ],
  },
  aprovacao: {
    label: 'Aprovação pendente', desc: 'Pedidos de aprovação de desconto ou condição ainda sem decisão. Não têm prazo: use a regra "depois do aviso".', hasDeadline: false,
    vars: [
      { key: 'oportunidade.codigo', label: 'Código da oportunidade', sample: 'OP-1093' },
      { key: 'cliente.nome', label: 'Cliente', sample: 'Indústria Exemplo' },
      { key: 'solicitante.nome', label: 'Quem pediu', sample: 'Carlos Souza' },
      { key: 'alcada', label: 'Alçada exigida', sample: 'Gerência' },
      { key: 'desconto', label: 'Desconto pedido', sample: '12,5%' },
      { key: 'valor', label: 'Mensalidade proposta', sample: 'R$ 4.500,00' },
    ],
  },
};

export const waVarsOf = (event: WaEvent): WaVar[] => [...WA_EVENT_INFO[event].vars, ...COMMON];

export type WaRuleBase = 'aviso' | 'prazo';
export const WA_RULE_LABELS: Record<WaRuleBase, string> = { aviso: 'Horas depois que a pendência surgiu', prazo: 'Horas em relação ao prazo' };
export type WaLevelCfg = { enabled: boolean; base: WaRuleBase; hours: number; message: string };
/** Aviso de abertura: vai para a Operação (quem precisa agir) assim que a pendência surge. */
export type WaOpeningCfg = { enabled: boolean; message: string };
export type WaTemplate = { enabled: boolean; sectors: string[]; maxAgeDays: number; opening: WaOpeningCfg; levels: Record<WaLevel, WaLevelCfg> };

const OPENING_MSG: Record<WaEvent, string> = {
  glpi_chamado: '*Novo chamado #{{chamado.numero}}*\n{{chamado.titulo}}\nCliente: {{cliente.nome}}\nAberto por: {{chamado.aberto_por}}\nPrazo: {{prazo}}\n\n*Detalhes*\n{{chamado.detalhes}}\n\n{{destinatario.nome}}, assuma o chamado: {{link.glpi}}',
  contrato_alerta: '*Novo alerta: {{alerta.tipo}}*\nContrato {{contrato.numero}} · {{cliente.nome}}\n{{alerta.detalhe}}\nPrazo: {{prazo}}\n\n{{link}}',
  contrato_atividade: '*Nova atividade para você*\n{{atividade.titulo}}\nContrato {{contrato.numero}} · {{cliente.nome}}\nPrazo: {{prazo}}\n\n{{link}}',
  aprovacao: '*Nova aprovação para você*\n{{oportunidade.codigo}} · {{cliente.nome}}\nDesconto {{desconto}} · {{valor}}/mês · alçada {{alcada}}\nPedido por {{solicitante.nome}}\n\n{{link}}',
};

const MSG: Record<WaEvent, Record<WaLevel, string>> = {
  glpi_chamado: {
    operador: '*Chamado #{{chamado.numero}}* · {{situacao}}\n{{chamado.titulo}}\nCliente: {{cliente.nome}}\nPrazo: {{prazo}}\n\n{{destinatario.nome}}, assuma e solucione: {{link.glpi}}',
    lideranca: '*[Liderança] Chamado #{{chamado.numero}} {{situacao}}*\n{{chamado.titulo}} · {{cliente.nome}}\nGrupo: {{grupo.nome}} · Responsável: {{responsavel.nome}}\n\n{{destinatario.nome}}, apoie o time para resolver: {{link.glpi}}',
    gestao: '*[Gestão] Chamado #{{chamado.numero}} {{situacao}}*\n{{chamado.titulo}} · {{cliente.nome}}\nResponsável: {{responsavel.nome}} · aberto há {{aberto_ha}}\n\nAcompanhe: {{link}}',
    diretoria: '*[Diretoria] Chamado #{{chamado.numero}} {{situacao}}*\n{{cliente.nome}} · {{chamado.titulo}}\nAberto há {{aberto_ha}}, ainda sem solução.\n\n{{link}}',
  },
  contrato_alerta: {
    operador: '*{{alerta.tipo}}* · contrato {{contrato.numero}}\n{{cliente.nome}}\n{{alerta.detalhe}}\nPrazo: {{prazo}} ({{situacao}})\n\n{{link}}',
    lideranca: '*[Liderança] {{alerta.tipo}} sem tratativa*\nContrato {{contrato.numero}} · {{cliente.nome}}\nResponsável: {{responsavel.nome}} · {{situacao}}\n\n{{link}}',
    gestao: '*[Gestão] {{alerta.tipo}} pendente*\nContrato {{contrato.numero}} · {{cliente.nome}}\n{{alerta.detalhe}}\nResponsável: {{responsavel.nome}}\n\n{{link}}',
    diretoria: '*[Diretoria] {{alerta.tipo}} sem tratativa*\nContrato {{contrato.numero}} · {{cliente.nome}} · {{situacao}}\n\n{{link}}',
  },
  contrato_atividade: {
    operador: '*Atividade {{situacao}}*\n{{atividade.titulo}}\nContrato {{contrato.numero}} · {{cliente.nome}}\nPrazo: {{prazo}}\n\n{{link}}',
    lideranca: '*[Liderança] Atividade {{situacao}}*\n{{atividade.titulo}}\nContrato {{contrato.numero}} · {{cliente.nome}}\nResponsável: {{responsavel.nome}}\n\n{{link}}',
    gestao: '*[Gestão] Atividade {{situacao}}*\n{{atividade.titulo}} · contrato {{contrato.numero}}\nResponsável: {{responsavel.nome}}\n\n{{link}}',
    diretoria: '*[Diretoria] Atividade de contrato {{situacao}}*\n{{atividade.titulo}} · {{cliente.nome}}\n\n{{link}}',
  },
  aprovacao: {
    operador: '*Aprovação aguardando você*\n{{oportunidade.codigo}} · {{cliente.nome}}\nDesconto {{desconto}} · {{valor}}/mês · alçada {{alcada}}\nPedido por {{solicitante.nome}} há {{aberto_ha}}\n\n{{link}}',
    lideranca: '*[Liderança] Aprovação parada há {{aberto_ha}}*\n{{oportunidade.codigo}} · {{cliente.nome}} · alçada {{alcada}}\n\n{{link}}',
    gestao: '*[Gestão] Aprovação parada há {{aberto_ha}}*\n{{oportunidade.codigo}} · {{cliente.nome}}\nDesconto {{desconto}} · {{valor}}/mês\n\n{{link}}',
    diretoria: '*[Diretoria] Aprovação sem decisão há {{aberto_ha}}*\n{{oportunidade.codigo}} · {{cliente.nome}}\n\n{{link}}',
  },
};

/** Regras iniciais: com prazo, Operação 4 h antes de vencer e o resto sobe depois de vencido; sem prazo, sobe pelo tempo parado. */
const RULES: Record<'prazo' | 'aviso', Record<WaLevel, { base: WaRuleBase; hours: number; enabled: boolean }>> = {
  prazo: { operador: { base: 'prazo', hours: -4, enabled: true }, lideranca: { base: 'prazo', hours: 2, enabled: true }, gestao: { base: 'prazo', hours: 8, enabled: true }, diretoria: { base: 'prazo', hours: 24, enabled: false } },
  aviso: { operador: { base: 'aviso', hours: 0, enabled: true }, lideranca: { base: 'aviso', hours: 4, enabled: true }, gestao: { base: 'aviso', hours: 24, enabled: true }, diretoria: { base: 'aviso', hours: 48, enabled: false } },
};

export function defaultWaTemplate(event: WaEvent): WaTemplate {
  const r = RULES[WA_EVENT_INFO[event].hasDeadline ? 'prazo' : 'aviso'];
  return { enabled: false, sectors: [], maxAgeDays: 7, opening: { enabled: false, message: OPENING_MSG[event] }, levels: Object.fromEntries(WA_LEVELS.map((l) => [l, { ...r[l], message: MSG[event][l] }])) as Record<WaLevel, WaLevelCfg> };
}

/** Lê o gravado: o que faltar vem do padrão; valores fora da faixa são corrigidos. */
export function normalizeWaTemplate(event: WaEvent, raw: unknown): WaTemplate {
  const d = defaultWaTemplate(event);
  const x = (raw && typeof raw === 'object' ? raw : {}) as Partial<WaTemplate>;
  const lv = (x.levels ?? {}) as Partial<Record<WaLevel, Partial<WaLevelCfg>>>;
  const op = (x.opening ?? {}) as Partial<WaOpeningCfg>;
  return {
    opening: { enabled: typeof op.enabled === 'boolean' ? op.enabled : d.opening.enabled, message: typeof op.message === 'string' && op.message.trim() ? op.message : d.opening.message },
    enabled: typeof x.enabled === 'boolean' ? x.enabled : d.enabled,
    sectors: Array.isArray(x.sectors) ? [...new Set(x.sectors.filter((v): v is string => typeof v === 'string'))] : d.sectors,
    maxAgeDays: Number.isFinite(x.maxAgeDays) ? Math.min(90, Math.max(1, Math.round(x.maxAgeDays!))) : d.maxAgeDays,
    levels: Object.fromEntries(WA_LEVELS.map((l) => {
      const v = lv[l] ?? {};
      const base: WaRuleBase = v.base === 'prazo' && WA_EVENT_INFO[event].hasDeadline ? 'prazo' : v.base === 'aviso' ? 'aviso' : d.levels[l].base;
      const hours = Number.isFinite(v.hours) ? Math.min(720, Math.max(base === 'prazo' ? -720 : 0, Number(v.hours))) : d.levels[l].hours;
      return [l, { enabled: typeof v.enabled === 'boolean' ? v.enabled : d.levels[l].enabled, base, hours, message: typeof v.message === 'string' && v.message.trim() ? v.message : d.levels[l].message }];
    })) as Record<WaLevel, WaLevelCfg>,
  };
}

const VAR_RE = /\{\{\s*([a-z_.]+)\s*\}\}/gi;
/** Troca {{variavel}} pelo valor; variável sem valor vira "—". */
export function renderWa(text: string, vars: Record<string, string | null | undefined>) {
  return text.replace(VAR_RE, (_m, k: string) => { const v = vars[k.toLowerCase()]; return v === null || v === undefined || v === '' ? '—' : v; });
}
/** Variáveis usadas no texto que não existem para o aviso. */
export function unknownWaVars(event: WaEvent, text: string) {
  const known = new Set(waVarsOf(event).map((v) => v.key));
  return [...new Set([...text.matchAll(VAR_RE)].map((m) => m[1]!.toLowerCase()))].filter((k) => !known.has(k));
}
export const waSampleVars = (event: WaEvent, level: WaSendLevel): Record<string, string> => ({ ...Object.fromEntries(waVarsOf(event).map((v) => [v.key, v.sample])), nivel: WA_SEND_LEVEL_LABELS[level] });

/** O aviso de abertura ainda vale para a pendência (surgiu há até WA_OPENING_MAX_HOURS e não no futuro). */
export const waOpeningDue = (firstAt: Date, now: Date) => firstAt.getTime() <= now.getTime() && now.getTime() - firstAt.getTime() <= WA_OPENING_MAX_HOURS * 3_600_000;

/** Quando o nível deve sair para a pendência; null = a regra não se aplica (base prazo sem prazo). */
export function waLevelAt(cfg: Pick<WaLevelCfg, 'base' | 'hours'>, firstAt: Date, dueAt: Date | null): Date | null {
  if (cfg.base === 'prazo') return dueAt ? new Date(dueAt.getTime() + cfg.hours * 3_600_000) : null;
  return new Date(firstAt.getTime() + cfg.hours * 3_600_000);
}

/** "3 h", "2 dias", "15 min" */
export function waSpan(ms: number) {
  const m = Math.max(0, Math.round(Math.abs(ms) / 60_000));
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} dias`;
}
/** "vence em 3 h" / "venceu há 2 dias" / "sem prazo" */
export function waSituation(dueAt: Date | null, now: Date) {
  if (!dueAt) return 'sem prazo';
  const d = dueAt.getTime() - now.getTime();
  return d >= 0 ? `vence em ${waSpan(d)}` : `venceu há ${waSpan(d)}`;
}
/** Texto da regra para a tela: "4 h antes do prazo", "na hora", "2 h depois do aviso". */
export function describeWaRule(cfg: Pick<WaLevelCfg, 'base' | 'hours'>) {
  if (cfg.base === 'aviso') return cfg.hours === 0 ? 'assim que surgir' : `${cfg.hours} h sem resolver`;
  return cfg.hours === 0 ? 'no vencimento' : cfg.hours < 0 ? `${-cfg.hours} h antes do prazo` : `${cfg.hours} h depois do prazo`;
}
