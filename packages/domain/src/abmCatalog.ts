/**
 * ABM — clusters, ficha ABM da conta e catálogo de canais (Playbook ABM, fase 2). Regras puras.
 * Canal = meio; ativação = ação nesse meio; play = sequência de ativações. Nada aqui ativa plataforma externa.
 */
import { CHANNEL_GROUPS, CHANNEL_MATRIX, type ChannelPriority } from './abmPlaybook';
import type { StakeholderRole } from './stakeholders';

// ------------------------------------------------------------------ clusters por desafio
export const DEFAULT_ABM_CLUSTERS = [
  { name: 'Segurança pública', problem: 'Cidades inteligentes; conectividade crítica, videomonitoramento.' },
  { name: 'Educação', problem: 'Conectividade escolar, rede óptica e tecnologia educacional.' },
  { name: 'Governo digital', problem: 'Comunicação de dados e modernização de redes.' },
  { name: 'Enterprise e utilities', problem: 'Links dedicados, continuidade, BKLOUD, colocation, VDI e BK Box.' },
] as const;

// ------------------------------------------------------------------ evidências da conta
export const EVIDENCE_VALIDATIONS = ['hipotese', 'em_validacao', 'validada'] as const;
export type EvidenceValidation = (typeof EVIDENCE_VALIDATIONS)[number];
export const EVIDENCE_VALIDATION_LABELS: Record<EvidenceValidation, string> = { hipotese: 'Hipótese', em_validacao: 'Em validação', validada: 'Validada' };
export const EVIDENCE_ORIGINS = ['site_oficial', 'diario_oficial', 'portal_transparencia', 'edital', 'noticia', 'reuniao', 'crm', 'cliente', 'outro'] as const;
export type EvidenceOrigin = (typeof EVIDENCE_ORIGINS)[number];
export const EVIDENCE_ORIGIN_LABELS: Record<EvidenceOrigin, string> = {
  site_oficial: 'Site oficial', diario_oficial: 'Diário oficial', portal_transparencia: 'Portal da transparência', edital: 'Edital', noticia: 'Notícia',
  reuniao: 'Reunião', crm: 'Registro no CRM', cliente: 'Informado pelo cliente', outro: 'Outro',
};
/** Só links http(s): nada de javascript:, data: ou caminhos locais. */
export function safeUrl(u: string | null | undefined): string | null {
  if (!u?.trim()) return null;
  try { const x = new URL(u.trim()); return x.protocol === 'https:' || x.protocol === 'http:' ? x.toString() : null; } catch { return null; }
}

// ------------------------------------------------------------------ funções ABM sobre os papéis de stakeholder que já existem
export const ABM_FUNCTIONS = ['demandante', 'gestor_tecnico', 'compras', 'decisor', 'financeiro'] as const;
export type AbmFunction = (typeof ABM_FUNCTIONS)[number];
export const ABM_FUNCTION_LABELS: Record<AbmFunction, string> = {
  demandante: 'Demandante', gestor_tecnico: 'Gestor técnico', compras: 'Administrativo / compras', decisor: 'Decisor institucional', financeiro: 'Financeiro / operações',
};
/** Correspondência com os papéis do cadastro de stakeholders (sem classificação nova). */
export const ABM_FUNCTION_ROLES: Record<AbmFunction, StakeholderRole[]> = {
  demandante: ['usuario', 'patrocinador'], gestor_tecnico: ['gestor_tecnico', 'avaliador_tecnico'], compras: ['responsavel_contratacao', 'fiscal_contrato'],
  decisor: ['decisor', 'gestor_politico'], financeiro: ['aprovador_financeiro'],
};
/** Funções esperadas: financeiro/operações só em B2B. */
export const expectedFunctions = (market: 'B2G' | 'B2B'): AbmFunction[] => (market === 'B2B' ? [...ABM_FUNCTIONS] : ABM_FUNCTIONS.filter((f) => f !== 'financeiro'));

/** Cobertura de stakeholders: funções esperadas com ao menos um contato (validado = com e-mail ou telefone). */
export function stakeholderCoverage(market: 'B2G' | 'B2B', people: { roles: string[]; reachable: boolean }[]) {
  const exp = expectedFunctions(market);
  const rows = exp.map((f) => {
    const who = people.filter((p) => p.roles.some((r) => (ABM_FUNCTION_ROLES[f] as string[]).includes(r)));
    return { fn: f, mapped: who.length, reachable: who.filter((p) => p.reachable).length };
  });
  const covered = rows.filter((r) => r.reachable > 0).length;
  return { rows, covered, expected: exp.length, pct: exp.length ? Math.round((covered / exp.length) * 100) : null };
}

/** Alertas da ficha: dados incompletos, sem responsável, sem próximo passo. */
export function profileAlerts(a: { score: number | null; classKey: string | null; ownerId: string | null; nextAction: string | null; hypothesis: string | null; clusters: number; coveragePct: number | null }) {
  const out: string[] = [];
  if (a.score == null) out.push('Sem score IPC completo: corrigir no Sucesso do Cliente.');
  if (!a.classKey) out.push('Sem classe estratégica: corrigir na classificação da conta.');
  if (!a.ownerId) out.push('Conta sem responsável no CRM.');
  if (!a.nextAction?.trim()) out.push('Conta sem próximo passo.');
  if (!a.hypothesis?.trim()) out.push('Sem hipótese registrada.');
  if (!a.clusters) out.push('Conta sem cluster.');
  if (a.coveragePct != null && a.coveragePct < 50) out.push('Menos da metade das funções esperadas tem contato.');
  return out;
}

// ------------------------------------------------------------------ catálogo de canais
export const ABM_CHANNEL_GROUP_KEYS = CHANNEL_GROUPS.map((g) => g.key) as unknown as readonly ['proprios', 'relacionamento', 'experiencia', 'pagos', 'conquistados'];
export type AbmChannelGroup = (typeof CHANNEL_GROUPS)[number]['key'];
export const ABM_CHANNEL_GROUP_LABELS = Object.fromEntries(CHANNEL_GROUPS.map((g) => [g.key, g.label])) as Record<AbmChannelGroup, string>;
export const ABM_CHANNEL_STATUSES = ['ativo', 'em_avaliacao', 'inativo'] as const;
export type AbmChannelStatus = (typeof ABM_CHANNEL_STATUSES)[number];
export const ABM_CHANNEL_STATUS_LABELS: Record<AbmChannelStatus, string> = { ativo: 'Ativo', em_avaliacao: 'Em avaliação', inativo: 'Inativo' };
export const CHANNEL_PRIORITIES: ChannelPriority[] = ['Alta', 'Média', 'Seletiva'];
export type ChannelMatrix = Record<AbmChannelGroup, [ChannelPriority, ChannelPriority, ChannelPriority]>;
export const DEFAULT_CHANNEL_MATRIX: ChannelMatrix = CHANNEL_MATRIX as ChannelMatrix;
export function validateChannelMatrix(m: unknown): m is ChannelMatrix {
  if (!m || typeof m !== 'object') return false;
  return ABM_CHANNEL_GROUP_KEYS.every((k) => { const r = (m as Record<string, unknown>)[k]; return Array.isArray(r) && r.length === 3 && r.every((x) => (CHANNEL_PRIORITIES as string[]).includes(x as string)); });
}
/** Canais da especificação. Entram "em avaliação": ativar exige responsável. */
export const DEFAULT_ABM_CHANNELS: { group: AbmChannelGroup; name: string }[] = [
  ...['Site', 'Blog', 'LinkedIn', 'Instagram', 'YouTube', 'Newsletter'].map((name) => ({ group: 'proprios' as const, name })),
  ...['E-mail', 'WhatsApp corporativo', 'Visitas', 'Reuniões'].map((name) => ({ group: 'relacionamento' as const, name })),
  ...['Workshops', 'Eventos', 'Webinars', 'Demonstrações'].map((name) => ({ group: 'experiencia' as const, name })),
  ...['LinkedIn Ads', 'Google Ads', 'Meta Ads', 'Mídia regional'].map((name) => ({ group: 'pagos' as const, name })),
  ...['Imprensa', 'Associações', 'Cases autorizados'].map((name) => ({ group: 'conquistados' as const, name })),
];
/** Canal ativo precisa de responsável. */
export function channelError(c: { status: AbmChannelStatus; ownerId: string | null }): string | null {
  return c.status === 'ativo' && !c.ownerId ? 'Para ativar o canal, defina o responsável.' : null;
}
