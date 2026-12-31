/**
 * Central de notificações (30/12/2026): o catálogo de tudo o que o sistema avisa, em todos os canais.
 * Chaves:
 *  - sino (interna): `<módulo>.<evento>` como gravado em user_notifications; `*` cobre famílias (ex.: contratos.alerta_*);
 *  - e-mail: `email.<tipo>` como gravado em email_messages.kind;
 *  - WhatsApp: `whatsapp.<origem>` (cada ponto de envio do sistema).
 * O que não estiver no catálogo e aparecer nos registros também é mostrado ("descoberto"), para nada ficar de fora.
 */
export const NOTIFICATION_CHANNELS = ['interna', 'email', 'whatsapp'] as const;
export type CentralChannel = (typeof NOTIFICATION_CHANNELS)[number];
export const NOTIFICATION_CHANNEL_LABELS: Record<CentralChannel, string> = { interna: 'Sino (no sistema)', email: 'E-mail', whatsapp: 'WhatsApp' };
export type NotificationKind = 'evento' | 'rotina' | 'transacional';
export const NOTIFICATION_KIND_LABELS: Record<NotificationKind, string> = { evento: 'Quando acontece', rotina: 'Rotina programada', transacional: 'Transacional' };

export type NotificationDef = {
  key: string; label: string; area: string; channel: CentralChannel; kind: NotificationKind;
  /** obrigatória: não desliga (segurança, acesso, comunicação urgente) */
  mandatory?: boolean;
  /** rotina: quando roda por padrão */
  schedule?: string;
};

const sino = (area: string, list: [string, string, (Partial<NotificationDef>)?][]): NotificationDef[] => list.map(([key, label, x]) => ({ key, label, area, channel: 'interna', kind: 'evento', ...x }));
const mail = (area: string, list: [string, string, (Partial<NotificationDef>)?][]): NotificationDef[] => list.map(([key, label, x]) => ({ key: `email.${key}`, label, area, channel: 'email', kind: 'evento', ...x }));
const wa = (area: string, list: [string, string, (Partial<NotificationDef>)?][]): NotificationDef[] => list.map(([key, label, x]) => ({ key: `whatsapp.${key}`, label, area, channel: 'whatsapp', kind: 'evento', ...x }));
const DAILY = 'Todo dia às 07:00';

export const NOTIFICATION_CATALOG: NotificationDef[] = [
  ...sino('Pessoas & Cultura', [
    ['pessoas.mencao', 'Menção em publicação ou comentário'], ['pessoas.institucional', 'Publicação institucional'], ['pessoas.comentario', 'Comentário na minha publicação'],
    ['pessoas.resposta', 'Resposta ao meu comentário'], ['pessoas.reconhecimento', 'Reconhecimento recebido'], ['pessoas.convite_comunidade', 'Convite para comunidade'],
    ['pessoas.participacao_aprovada', 'Participação em comunidade aprovada'], ['pessoas.comunicado', 'Comunicado oficial'],
    ['pessoas.comunicado_urgente', 'Comunicado oficial urgente', { mandatory: true }], ['pessoas.comunicado_pendente', 'Comunicado com confirmação de leitura pendente', { mandatory: true, kind: 'rotina', schedule: DAILY }],
    ['pessoas.moderacao', 'Atualização de moderação', { mandatory: true }], ['pessoas.feedback', 'Feedback recebido', { mandatory: true }],
    ['pessoas.feedback_ciencia', 'Ciência ou manifestação no feedback que enviei'], ['pessoas.feedback_mediacao', 'Mediação de feedback confidencial', { mandatory: true }],
  ]),
  ...sino('Gestão de Contratos', [
    ['contratos.alerta_*', 'Alertas do contrato (renovação, reajuste, garantia, documentos, encerramento)', { kind: 'rotina', schedule: DAILY }],
    ['contratos.tarefa_*', 'Atividades do roteiro do contrato (criada, vence, vencida, devolvida, concluída, escalonada)'],
    ['contratos.conversao_pendente', 'Conversão de item aguardando decisão'], ['contratos.conversao_decidida', 'Conversão de item decidida'],
  ]),
  ...sino('Comercial', [['oportunidades.automacao', 'Automações da negociação']]),
  ...sino('Jornadas', [['jornadas.automacao', 'Automações das jornadas']]),
  ...sino('Marketing', [
    ['marketing.mkt_atribuida', 'Tarefa do Marketing atribuída'], ['marketing.mkt_prazo', 'Prazo de tarefa do Marketing', { kind: 'rotina', schedule: DAILY }],
    ['marketing.mkt_fura_fila', 'Fura-fila no quadro do Marketing'], ['marketing.mkt_alerta', 'Alerta de reputação e redes'], ['marketing.*', 'Outros avisos do Marketing'],
  ]),
  ...sino('Quadros de Tarefas', [
    ['quadro.sprint_aberta', 'Sprint aberta'], ['quadro.sprint_encerrada', 'Sprint encerrada'], ['quadro.fura_fila_solicitado', 'Fura-fila solicitado'],
    ['quadro.fura_fila_aprovacao', 'Fura-fila aguardando aprovação'], ['quadro.fura_fila_incluida', 'Fura-fila incluído na Sprint'],
    ['quadro.dependencia_em_risco', 'Dependência entre times em risco', { kind: 'rotina', schedule: DAILY }],
    ['atividades.checklist_responsavel', 'Item de checklist atribuído'], ['atividades.setor_marcado', 'Setor marcado em um cartão'],
  ]),
  ...sino('Orçamento', [
    ['orcamento.pagamento_a_vencer', 'Pagamento vence em breve', { kind: 'rotina', schedule: DAILY }], ['orcamento.pagamento_vencido', 'Pagamento vencido', { kind: 'rotina', schedule: DAILY }],
    ['orcamento.limite_alerta', 'Centro de custo perto do limite'], ['orcamento.limite_excedido', 'Centro de custo acima do limite'], ['orcamento.*', 'Outros avisos do orçamento (fechamento, aprovações)'],
  ]),
  ...sino('Brindes e compliance', [['brindes.*', 'Solicitações de brinde (aguardando, aprovada, rejeitada, ajustes, pendência, execução)']]),
  ...mail('Comercial', [
    ['alerta_atividades', 'Resumo diário de atividades', { kind: 'rotina', schedule: DAILY }], ['alerta_lead_atribuido', 'Lead atribuído'], ['alerta_venda_fechada', 'Venda fechada'],
    ['negociacao', 'Mensagens da negociação'], ['automacao', 'Automações da negociação'], ['aprovacao', 'Pedidos de aprovação'], ['habilitacao', 'Habilitação em licitação'],
  ]),
  ...mail('Gestão de Contratos', [
    ['contrato_alerta', 'Alertas do contrato', { kind: 'rotina', schedule: DAILY }], ['contrato_atividade', 'Atividades do roteiro do contrato'], ['resumo_contratos', 'Resumo de contratos', { kind: 'rotina', schedule: DAILY }],
    ['contrato_relatorio', 'Relatórios do contrato ao cliente'], ['relatorio_medicao', 'Relatório de medição'], ['medicao_mensal', 'Medição mensal', { kind: 'rotina', schedule: DAILY }],
    ['contrato_esteira', 'Esteira de comunicação do contrato'], ['oficio', 'Ofícios'],
  ]),
  ...mail('Sucesso do Cliente', [['cs_alerta', 'Alertas do Sucesso do Cliente', { kind: 'rotina', schedule: DAILY }], ['cs_escalonamento', 'Escalonamento do Sucesso do Cliente'], ['cs_jornada', 'Jornada do cliente'], ['pesquisa', 'Pesquisas (NPS/CSAT)']]),
  ...mail('Marketing', [['mkt_alerta', 'Alertas de reputação e redes'], ['mkt_newsletter', 'Newsletter'], ['mkt_sprint', 'Pacto da Sprint do Marketing']]),
  ...mail('Quadros de Tarefas', [['sprint_planejamento', 'Pacto de compromisso da Sprint']]),
  ...mail('Orçamento', [['orcamento_relatorio', 'Relatórios do orçamento', { kind: 'rotina', schedule: DAILY }], ['brindes_compliance', 'Compliance de brindes']]),
  ...mail('Pessoas & Cultura', [['pessoas_aviso', 'Avisos de Pessoas & Cultura'], ['alerta_ferias', 'Férias', { kind: 'rotina', schedule: DAILY }]]),
  ...mail('Dados e integrações', [['dados_planejados', 'Dados planejados (SLA do GLPI)', { kind: 'rotina', schedule: 'A cada 5 minutos' }]]),
  ...mail('Acesso e segurança', [['senha_redefinir', 'Redefinição de senha', { mandatory: true, kind: 'transacional' }], ['teste', 'Envio de teste (configuração do SMTP)', { mandatory: true, kind: 'transacional' }]]),
  ...wa('Gestão de Contratos', [['contratos_alertas', 'Alertas do contrato', { kind: 'rotina', schedule: DAILY }], ['contratos_tarefas', 'Atividades do roteiro do contrato'], ['contratos_escalonamento', 'Escalonamento de atividade vencida', { kind: 'rotina', schedule: DAILY }], ['contratos_esteira', 'Esteira de comunicação do contrato'], ['contratos_relatorios', 'Relatórios do contrato ao cliente']]),
  ...wa('Comercial', [['negociacao', 'Mensagens da negociação'], ['automacoes', 'Automações'], ['aprovacoes', 'Pedidos de aprovação'], ['sprint_documentos', 'Documentos enviados pela Sprint comercial']]),
  ...wa('Pessoas & Cultura', [['pessoas', 'Avisos de Pessoas & Cultura']]),
  ...wa('Sucesso do Cliente', [['pesquisa', 'Convites de pesquisa']]),
  ...wa('Brindes e compliance', [['brindes', 'Compliance de brindes']]),
  ...wa('Dados e integrações', [['glpi_sla', 'SLA dos chamados (GLPI)', { kind: 'rotina', schedule: 'A cada 5 minutos' }]]),
  ...wa('Acesso e segurança', [['teste', 'Envio de teste (modelos de WhatsApp)', { mandatory: true, kind: 'transacional' }]]),
];

/** O item do catálogo que responde por uma chave (exata ou família com *). */
export function notificationDefOf(key: string): NotificationDef | undefined {
  return NOTIFICATION_CATALOG.find((d) => d.key === key) ?? NOTIFICATION_CATALOG.filter((d) => d.key.endsWith('*') && key.startsWith(d.key.slice(0, -1))).sort((a, b) => b.key.length - a.key.length)[0];
}

/** Notificação personalizada: quando roda. */
export type CustomSchedule =
  | { kind: 'unica'; at: string }
  | { kind: 'diaria'; time: string }
  | { kind: 'semanal'; time: string; days: number[] }
  | { kind: 'mensal'; time: string; day: number };

/** Próxima execução (UTC) depois de `after`, no fuso da empresa. null = não roda mais (única já passou). */
export function nextRun(s: CustomSchedule, after: Date, timeZone: string): Date | null {
  if (s.kind === 'unica') { const d = zoned(s.at.slice(0, 10), s.at.slice(11, 16) || '08:00', timeZone); return d > after ? d : null; }
  const [hh, mm] = s.time.split(':').map(Number) as [number, number];
  const time = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(after);
  for (let i = 0; i < 400; i++) {
    const day = addDaysIso(today, i);
    const d = zoned(day, time, timeZone);
    if (d <= after) continue;
    const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
    const dom = Number(day.slice(8, 10));
    if (s.kind === 'diaria' || (s.kind === 'semanal' && s.days.includes(dow)) || (s.kind === 'mensal' && dom === Math.min(s.day, lastDom(day)))) return d;
  }
  return null;
}
const addDaysIso = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const lastDom = (iso: string) => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).getUTCDate();
/** Data e hora locais do fuso → instante UTC. */
function zoned(day: string, time: string, timeZone: string): Date {
  const guess = new Date(`${day}T${time}:00Z`);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(guess).map((p) => [p.type, p.value]));
  const local = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return new Date(guess.getTime() - (local - guess.getTime()));
}
