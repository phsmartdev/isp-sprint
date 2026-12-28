/**
 * Playbook ABM BKT (treinamento na Central de Playbooks): dados e regras das simulações.
 * Tudo aqui é didático e fictício: não grava, não envia e não consulta nada real.
 * As regras de avaliação e de retorno seguem a especificação de 28/12/2026 (seções 4.1 a 4.5).
 */

// ------------------------------------------------------------------ score IPC (simulação, sete critérios, 20 a 100; mesma pontuação padrão do Sucesso do Cliente)
export const SIM_IPC_CRITERIA = [
  { key: 'tamanho', label: 'Tamanho da conta (ACV anual consolidado)', points: [10, 20, 30], levels: ['Small', 'Middle', 'Large'] },
  { key: 'potencial', label: 'Potencial de receita adicional', points: [10, 15, 20], levels: ['Baixo', 'Médio', 'Alto'] },
  { key: 'segmento', label: 'Segmento / setor de atuação', points: [0, 5, 10], levels: ['Baixa aderência', 'Média aderência', 'Alta aderência'] },
  { key: 'criticidade', label: 'Necessidade / criticidade do serviço', points: [0, 5, 10], levels: ['Baixa', 'Média', 'Alta'] },
  { key: 'tempo', label: 'Tempo de relacionamento', points: [0, 5, 10], levels: ['Menos de 6 meses', '6 a 24 meses', 'Mais de 24 meses'] },
  { key: 'relacionamento', label: 'Grau de relacionamento / acesso', points: [0, 5, 10], levels: ['Restrito', 'Intermediário', 'Alto'] },
  { key: 'maturidade', label: 'Nível de preparação / maturidade da conta', points: [0, 5, 10], levels: ['Baixa', 'Intermediária', 'Alta'] },
] as const;
export type SimIpcKey = (typeof SIM_IPC_CRITERIA)[number]['key'];
/** Faixas só para o exercício: as oficiais são definidas pela gestão e ficam no RevOps (nunca inventadas na operação). */
/** Faixas definidas pela gestão (28/12/2026): Tier 1 acima de 90, Tier 2 de 80 a 90, Tier 3 abaixo de 80. */
export const SIM_TIER_BANDS = { tier1From: 91, tier2From: 80 } as const;
export type SimTier = 1 | 2 | 3;
export function simIpc(levels: Partial<Record<SimIpcKey, 0 | 1 | 2>>) {
  const parts = SIM_IPC_CRITERIA.map((c) => ({ key: c.key, level: levels[c.key] ?? null, points: levels[c.key] == null ? null : c.points[levels[c.key]!] }));
  const complete = parts.every((p) => p.level !== null);
  const total = parts.reduce((t, p) => t + (p.points ?? 0), 0);
  const tier: SimTier | null = complete ? (total >= SIM_TIER_BANDS.tier1From ? 1 : total >= SIM_TIER_BANDS.tier2From ? 2 : 3) : null;
  return { parts, complete, total, tier, min: 20, max: 100 };
}
export const TIER_INFO: Record<SimTier, { name: string; mode: string; how: string }> = {
  1: { name: 'Tier 1', mode: '1:1', how: 'Plano exclusivo, pesquisa profunda, conteúdo personalizado e relacionamento consultivo.' },
  2: { name: 'Tier 2', mode: '1:Few', how: 'Pequenos clusters por problema, plays compartilhadas e personalização setorial.' },
  3: { name: 'Tier 3', mode: '1:Many', how: 'Ações segmentadas em escala, conteúdo e educação de mercado.' },
};

// ------------------------------------------------------------------ classe estratégica (tag qualitativa do CRM)
export const STRATEGIC_CLASSES = ['Reputação', 'Potencial', 'Expansão', 'Aposta Estratégica'] as const;
export type StrategicClass = (typeof STRATEGIC_CLASSES)[number];
export const CLASS_INFO: Record<StrategicClass, { purpose: string; activation: string; kpi: string }> = {
  Reputação: { purpose: 'Valor de imagem, credibilidade ou referência institucional.', activation: 'Case autorizado, conteúdo técnico, evento institucional.', kpi: 'Case autorizado, participação qualificada ou reconhecimento institucional comprovado.' },
  Potencial: { purpose: 'Oportunidade de receita futura ainda a qualificar.', activation: 'Pesquisa da conta, material consultivo, diagnóstico.', kpi: 'Necessidade identificada, reunião qualificada ou oportunidade vinculada ao CRM.' },
  Expansão: { purpose: 'Crescimento em cliente da carteira atual.', activation: 'Revisão de consumo e saúde, upsell ou cross-sell.', kpi: 'Oportunidade de cross-sell/upsell, ampliação ou receita adicional comprovada.' },
  'Aposta Estratégica': { purpose: 'Tese de investimento ou posicionamento ainda a validar.', activation: 'Piloto consultivo, pesquisa e demonstração controlada.', kpi: 'Hipótese validada por estudo de viabilidade, sessão técnica ou piloto documentado.' },
};

// ------------------------------------------------------------------ stakeholders (mapa de papéis)
export const SIM_ROLES = [
  { key: 'ti', label: 'TI / gestor técnico', message: 'Sua operação possui unidades críticas? Podemos avaliar cenários de redundância e continuidade.', proof: 'SLA, cobertura e desenho técnico de redundância.', channel: 'Reunião técnica e e-mail com one-page' },
  { key: 'gestor', label: 'Decisor institucional', message: 'Como a conectividade sustenta as metas do órgão ou da empresa neste ano?', proof: 'Case autorizado de cliente do mesmo setor.', channel: 'Reunião de diagnóstico e evento institucional' },
  { key: 'compras', label: 'Administrativo / compras', message: 'Quais requisitos e documentos o processo de contratação exige?', proof: 'Documentação, certidões e referência de contratos anteriores.', channel: 'E-mail formal e canal oficial' },
  { key: 'financeiro', label: 'Financeiro / operações (B2B)', message: 'Quanto custa uma hora de indisponibilidade na sua operação?', proof: 'Comparativo de custo total (TCO) e impacto de indisponibilidade.', channel: 'Reunião de decisão com modelagem de cenários' },
  { key: 'demandante', label: 'Área demandante', message: 'Que problema do dia a dia a conectividade resolve para a sua equipe?', proof: 'Exemplo prático de uso e depoimento de usuário.', channel: 'Visita e workshop' },
] as const;

// ------------------------------------------------------------------ canais e matriz por Tier
export const CHANNEL_GROUPS = [
  { key: 'proprios', label: 'Próprios', channels: 'Site, blog, LinkedIn, Instagram, YouTube, newsletter', purpose: 'Autoridade e conteúdo' },
  { key: 'relacionamento', label: 'Relacionamento', channels: 'E-mail, WhatsApp corporativo, visitas e reuniões', purpose: 'Diálogo autorizado e avanço' },
  { key: 'experiencia', label: 'Experiência', channels: 'Workshops, eventos, webinars, demos', purpose: 'Educação e validação técnica' },
  { key: 'pagos', label: 'Pagos', channels: 'LinkedIn Ads, Google Ads, Meta Ads, mídia regional', purpose: 'Distribuição segmentada' },
  { key: 'conquistados', label: 'Conquistados', channels: 'Imprensa, associações e cases autorizados', purpose: 'Credibilidade e reputação' },
] as const;
export type ChannelPriority = 'Alta' | 'Média' | 'Seletiva';
/** Matriz sugerida (editável na operação, sem obrigar canal). */
export const CHANNEL_MATRIX: Record<(typeof CHANNEL_GROUPS)[number]['key'], [ChannelPriority, ChannelPriority, ChannelPriority]> = {
  proprios: ['Alta', 'Alta', 'Alta'], relacionamento: ['Alta', 'Alta', 'Seletiva'], experiencia: ['Alta', 'Alta', 'Seletiva'], pagos: ['Seletiva', 'Média', 'Alta'], conquistados: ['Seletiva', 'Média', 'Média'],
};

// ------------------------------------------------------------------ modelos de play (ilustrativos)
export type PlayModel = { key: string; market: 'B2G' | 'B2B'; title: string; tier: SimTier; classes: StrategicClass[]; objective: string; audience: string; goal: string; steps: { when: string; who: string; what: string }[]; caution: string };
export const PLAY_MODELS: PlayModel[] = [
  {
    key: 'seguranca', market: 'B2G', title: 'Segurança pública', tier: 2, classes: ['Reputação', 'Potencial'],
    objective: 'Mapear demandas de videomonitoramento e educar órgãos municipais.', audience: 'Gestores de segurança, TI e operação; case RIMA autorizado e atualizado.',
    goal: 'Cinco contas mapeadas, três engajadas e duas agendas institucionais qualificadas.',
    steps: [
      { when: 'Semana 1', who: 'Comercial e Marketing', what: 'Comercial mapeia prioridades e fontes públicas; Marketing organiza fichas de cinco contas.' },
      { when: 'Semana 2', who: 'Marketing e Produto', what: 'Publicam artigo e case técnico em canais institucionais.' },
      { when: 'Semana 3', who: 'Pré-Vendas', what: 'Realiza webinar aberto, com checklist e perguntas frequentes.' },
      { when: 'Semana 4', who: 'Comercial', what: 'Registra dúvidas, pedidos formais e próximos passos autorizados.' },
    ],
    caution: 'Não considerar engajamento apenas por visualização de postagem.',
  },
  {
    key: 'educacao', market: 'B2G', title: 'Educação conectada', tier: 2, classes: ['Potencial'],
    objective: 'Validar conectividade escolar e soluções digitais.', audience: 'Secretarias, TI e diretores; Escola Conceito ou GPON-SE, se validados e autorizados.',
    goal: 'Cinco secretarias mapeadas, três participações qualificadas e duas demandas documentadas.',
    steps: [
      { when: 'Semana 1', who: 'Comercial', what: 'Pesquisa planos públicos, escolas e programas.' },
      { when: 'Semana 2', who: 'Marketing e Produto', what: 'Publicam guia consultivo de conectividade e tecnologia.' },
      { when: 'Semana 3', who: 'Pré-Vendas', what: 'Realiza demonstração educacional aberta de solução ou rede óptica.' },
      { when: 'Semana 4', who: 'Comercial', what: 'Consolida evidências, requisitos e manifestações formais de interesse.' },
    ],
    caution: 'Observância aos procedimentos oficiais, isonomia, integridade e políticas de compliance da BKT em todas as ações.',
  },
  {
    key: 'continuidade', market: 'B2B', title: 'Operação sempre conectada', tier: 1, classes: ['Potencial'],
    objective: 'Qualificar necessidade de links dedicados e redundância em unidades críticas.', audience: 'TI, operações, financeiro e compras; SLA, cobertura e cases autorizados.',
    goal: 'Um diagnóstico, cobertura de três funções e uma oportunidade qualificada.',
    steps: [
      { when: 'Dias 1–5', who: 'Comercial e Pré-Vendas', what: 'Comercial valida unidades, sinais de risco e interlocutores; Pré-Vendas revisa aderência.' },
      { when: 'Dias 6–10', who: 'Marketing e Comercial', what: 'Marketing prepara one-page sobre continuidade; Comercial envia abordagem personalizada para TI.' },
      { when: 'Dias 11–20', who: 'Comercial e Pré-Vendas', what: 'Conduzem diagnóstico: criticidade, falhas, prazo, redundância e impacto de indisponibilidade.' },
      { when: 'Dias 21–30', who: 'Pré-Vendas e Comercial', what: 'Pré-Vendas modela alternativas e custo total (TCO); Comercial propõe reunião de decisão.' },
    ],
    caution: 'Medir qualidade da oportunidade, não volume de mensagens.',
  },
  {
    key: 'expansao', market: 'B2B', title: 'Expansão de infraestrutura', tier: 1, classes: ['Expansão'],
    objective: 'Validar BKLOUD, colocation, VDI ou energia na carteira existente.', audience: 'CSM, TI e financeiro; Health Score, consumo, SLA e dados autorizados.',
    goal: 'Uma conta saudável revisada, uma sessão técnica e uma hipótese de expansão validada.',
    steps: [
      { when: 'Semana 1', who: 'CSM', what: 'Revisa saúde, consumo, contrato e oportunidades reais.' },
      { when: 'Semana 2', who: 'Marketing', what: 'Prepara case ou conteúdo contextualizado sobre migração e continuidade.' },
      { when: 'Semana 3', who: 'CSM e Pré-Vendas', what: 'Conduzem sessão técnica sobre carga, segurança, custo e restrições.' },
      { when: 'Semana 4', who: 'Produto e Comercial', what: 'Definem alternativa e escopo inicial; registram próximos passos.' },
    ],
    caution: 'Se o Health Score revelar risco material, encaminhar recuperação antes da abordagem de expansão. Não confundir pedido de suporte com oportunidade.',
  },
];
export const PLAY_STAGES = ['Conhecer', 'Construir autoridade', 'Engajar', 'Demonstrar', 'Qualificar'] as const;

// ------------------------------------------------------------------ avaliação da play (4.1 e 4.2)
export type PlayResult = 'bem_sucedida' | 'parcial' | 'sem_sucesso' | 'em_avaliacao' | 'cancelada';
export const PLAY_RESULT_LABELS: Record<PlayResult, string> = { bem_sucedida: 'Bem-sucedida', parcial: 'Parcialmente bem-sucedida', sem_sucesso: 'Sem sucesso', em_avaliacao: 'Em avaliação', cancelada: 'Cancelada' };
export type EvalInput = {
  requiredDone: number; requiredActive: number; engagedAccounts: number; targetAccounts: number;
  /** indicador crescente: base, meta e realizado verificado (null = sem dado) */
  baseline: number; target: number; realized: number | null; evidenceValidated: boolean;
  windowOpen: boolean; cancelled?: boolean; partialMin?: number | null;
};
/** Execução, engajamento e resultado são dimensões separadas; ausência de dado nunca vira zero. */
export function evaluatePlay(i: EvalInput) {
  const execution = i.requiredActive > 0 ? Math.round((i.requiredDone / i.requiredActive) * 100) : null;
  const engagement = i.targetAccounts > 0 ? Math.round((i.engagedAccounts / i.targetAccounts) * 100) : null;
  let result: PlayResult, why: string;
  if (i.cancelled) { result = 'cancelada'; why = 'Execução cancelada com justificativa: sai do denominador de sucesso.'; }
  else if (i.realized === null || !i.evidenceValidated) {
    result = i.windowOpen || i.realized === null ? 'em_avaliacao' : 'em_avaliacao';
    why = i.realized === null ? 'Sem medição do indicador: ausência de dado não é zero.' : 'Há valor informado, mas a evidência ainda não foi validada.';
  } else if (i.realized >= i.target) { result = 'bem_sucedida'; why = 'Meta principal atingida e evidência validada.'; }
  else if (i.realized > i.baseline && i.realized >= (i.partialMin ?? i.baseline + Number.EPSILON)) { result = i.windowOpen ? 'em_avaliacao' : 'parcial'; why = i.windowOpen ? 'Evolução comprovada, mas a janela ainda está aberta: a meta pode ser atingida.' : 'Evolução relevante comprovada, mas a meta não foi alcançada.'; }
  else { result = i.windowOpen ? 'em_avaliacao' : 'sem_sucesso'; why = i.windowOpen ? 'Janela aberta: ainda não dá para concluir.' : 'Janela encerrada e evidências suficientes de que não houve evolução relevante.'; }
  return { execution, engagement, result, why, executionLabel: execution === null ? 'Não iniciado' : `${execution}%` };
}
/** Taxa de sucesso do trimestre: bem-sucedidas ÷ (bem-sucedidas + parciais + sem sucesso). Em avaliação e canceladas ficam fora. */
export function successRate(results: PlayResult[]) {
  const ok = results.filter((r) => r === 'bem_sucedida').length, evaluated = results.filter((r) => r === 'bem_sucedida' || r === 'parcial' || r === 'sem_sucesso').length;
  return { evaluated, success: ok, pending: results.filter((r) => r === 'em_avaliacao').length, cancelled: results.filter((r) => r === 'cancelada').length, rate: evaluated ? Math.round((ok / evaluated) * 1000) / 10 : null };
}

// ------------------------------------------------------------------ investimento e retorno (4.4 e 4.5), em centavos
export type ReturnInput = { plannedCents: number; currentCents: number; realizedCents: number; committedCents: number; pipelineCents: number; revenueCents: number | null; variableCostsCents: number | null };
export function playReturn(i: ReturnInput) {
  const available = i.currentCents - i.realizedCents - i.committedCents, deviation = i.realizedCents - i.currentCents;
  const margin = i.revenueCents === null || i.variableCostsCents === null ? null : i.revenueCents - i.variableCostsCents;
  const roi: number | 'em_apuracao' | 'nao_aplicavel' = i.realizedCents <= 0 ? 'nao_aplicavel' : margin === null ? 'em_apuracao' : Math.round(((margin - i.realizedCents) / i.realizedCents) * 1000) / 10;
  return { available, deviation, margin, roi, roiLabel: roi === 'nao_aplicavel' ? 'Não aplicável' : roi === 'em_apuracao' ? 'Em apuração' : `${roi}%`, pipelineIsNotReturn: true as const };
}
