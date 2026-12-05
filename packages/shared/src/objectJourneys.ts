/**
 * Jornadas de qualquer objeto (05/12/2026): além das jornadas de venda (oportunidades, em `pipelines`), a empresa cria
 * jornadas de leads, contratos, atividades, contas do Sucesso do Cliente e chamados do GLPI, cada uma com etapas e
 * automações (gatilho → ações) próprias. As de oportunidade continuam no motor de sempre.
 */
import { z } from 'zod';
import { CONTRACT_STAGES, CONTRACT_STAGE_LABELS, LEAD_STATUSES, LEAD_STATUS_LABELS } from '@isp/domain';

export const JOURNEY_OBJECTS = ['lead', 'contrato', 'atividade', 'conta', 'chamado'] as const;
export type JourneyObject = (typeof JOURNEY_OBJECTS)[number];
export const JOURNEY_OBJECT_LABELS: Record<JourneyObject, string> = {
  lead: 'Leads', contrato: 'Contratos', atividade: 'Atividades e tarefas', conta: 'Contas (Sucesso do Cliente)', chamado: 'Chamados do GLPI',
};
/** Nome no singular, para frases ("Lead criado"). */
export const JOURNEY_OBJECT_ONE: Record<JourneyObject, string> = { lead: 'Lead', contrato: 'Contrato', atividade: 'Atividade', conta: 'Conta', chamado: 'Chamado' };
/** Módulo técnico de acesso de cada objeto (quem pode ver a jornada no quadro). */
export const JOURNEY_OBJECT_MODULE = { lead: 'leads', contrato: 'contratos', atividade: 'atividades', conta: 'clientes', chamado: 'inicio' } as const satisfies Record<JourneyObject, string>;

/** Parâmetro que o gatilho pede: etapa da jornada, número de dias, um valor de situação ou a nota máxima do NPS. */
export type TriggerParam = 'etapa' | 'etapa_opcional' | 'dias' | 'valor' | 'nota';
export type ObjectTriggerDef = { tipo: string; label: string; params: TriggerParam[]; hint?: string; /** verificado pelo agendamento (não por um evento) */ timed?: boolean };

const COMMON: ObjectTriggerDef[] = [
  { tipo: 'entrou_na_etapa', label: 'Entrou na etapa da jornada', params: ['etapa'] },
  { tipo: 'parado', label: 'Parado na etapa da jornada por X dias', params: ['etapa_opcional', 'dias'], timed: true, hint: 'Conferido pelo agendamento; dispara uma vez por entrada na etapa.' },
];

export const OBJECT_TRIGGERS: Record<JourneyObject, ObjectTriggerDef[]> = {
  lead: [
    { tipo: 'criado', label: 'Lead criado', params: [] },
    { tipo: 'status_mudou', label: 'Situação do lead mudou para…', params: ['valor'] },
    { tipo: 'sem_contato', label: 'Sem contato há X dias', params: ['dias'], timed: true, hint: 'Conta desde o último contato (ou da criação, se nunca houve contato). Dispara uma vez por período sem contato.' },
    ...COMMON,
  ],
  contrato: [
    { tipo: 'criado', label: 'Contrato cadastrado', params: [] },
    { tipo: 'fase_mudou', label: 'Contrato mudou para a fase…', params: ['valor'] },
    { tipo: 'vencendo', label: 'Vigência termina em X dias', params: ['dias'], timed: true, hint: 'Pela data de fim da versão atual. Dispara uma vez por data de fim.' },
    ...COMMON,
  ],
  atividade: [
    { tipo: 'criado', label: 'Atividade ou tarefa criada', params: [] },
    { tipo: 'concluida', label: 'Atividade concluída', params: [] },
    { tipo: 'atrasada', label: 'Atrasada há X dias', params: ['dias'], timed: true, hint: 'Prazo vencido e ainda aberta. Dispara uma vez por prazo.' },
    ...COMMON,
  ],
  conta: [
    { tipo: 'pesquisa_respondida', label: 'Respondeu pesquisa (NPS até a nota…)', params: ['nota'], hint: 'Sem nota: qualquer resposta. Com nota: só respostas com NPS até ela (ex.: 6 = detratores).' },
    ...COMMON,
  ],
  chamado: [
    { tipo: 'criado', label: 'Chamado entrou na fila', params: [] },
    { tipo: 'solucionado', label: 'Chamado solucionado', params: [] },
    { tipo: 'atrasado', label: 'Prazo de solução (SLA) estourado', params: [], timed: true, hint: 'Conferido a cada 5 minutos. Dispara uma vez por chamado.' },
    ...COMMON,
  ],
};
export const objectTrigger = (object: JourneyObject, tipo: string) => OBJECT_TRIGGERS[object].find((t) => t.tipo === tipo);

/** Valores possíveis do parâmetro `valor` (situação do lead, fase do contrato). */
export const TRIGGER_VALUE_OPTIONS: Partial<Record<JourneyObject, Record<string, [string, string][]>>> = {
  lead: { status_mudou: LEAD_STATUSES.map((v) => [v, LEAD_STATUS_LABELS[v]]) },
  contrato: { fase_mudou: CONTRACT_STAGES.map((v) => [v, CONTRACT_STAGE_LABELS[v]]) },
};

export const OBJECT_ACTION_TYPES = ['criar_tarefa', 'notificar', 'enviar_email', 'mover_etapa', 'atribuir'] as const;
export type ObjectActionType = (typeof OBJECT_ACTION_TYPES)[number];
export const OBJECT_ACTION_LABELS: Record<ObjectActionType, string> = {
  criar_tarefa: 'Criar tarefa', notificar: 'Notificar o responsável', enviar_email: 'Enviar e-mail', mover_etapa: 'Mover para etapa da jornada', atribuir: 'Trocar o responsável',
};
/** Objetos cujo responsável pode ser trocado pela automação. */
export const ASSIGNABLE_OBJECTS: readonly JourneyObject[] = ['lead', 'atividade', 'conta'];
export const OBJECT_EMAIL_VARIABLES = ['objeto.nome', 'cliente.nome', 'responsavel.nome', 'etapa.nome', 'jornada.nome', 'link', 'empresa.nome'];

const slug = z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, 'Use letras minúsculas, números e _ (2 a 40 caracteres, começando por letra)');
const text = (max: number) => z.string().trim().min(1, 'Não pode ficar vazio').max(max);
/** 'dono' = o responsável do objeto; senão o id de um usuário. */
const person = z.string().trim().min(3).max(200);

export const ObjectTriggerSchema = z.object({
  tipo: z.string().trim().min(2).max(40),
  etapa: slug.optional().nullable(),
  dias: z.number().int().min(1).max(365).optional().nullable(),
  valor: z.string().trim().min(1).max(40).optional().nullable(),
  nota: z.number().int().min(0).max(10).optional().nullable(),
});
export const ObjectActionSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('criar_tarefa'), titulo: text(200), tipoAtividade: z.enum(['tarefa', 'ligacao', 'reuniao', 'email', 'whatsapp', 'visita']).default('tarefa'), prazoDias: z.number().int().min(0).max(365).default(1), responsavel: person.default('dono') }),
  z.object({ tipo: z.literal('notificar'), mensagem: text(500), canais: z.array(z.enum(['sistema', 'email'])).min(1).max(2).default(['sistema']) }),
  z.object({ tipo: z.literal('enviar_email'), para: z.enum(['responsavel', 'cliente', 'gerencia']), assunto: text(200), corpo: text(5000) }),
  z.object({ tipo: z.literal('mover_etapa'), etapa: slug }),
  z.object({ tipo: z.literal('atribuir'), responsavel: person }),
]);
export const ObjectAutomationSchema = z.object({
  nome: text(80),
  ativo: z.boolean().default(true),
  gatilho: ObjectTriggerSchema,
  acoes: z.array(ObjectActionSchema).min(1).max(10),
});
export type ObjectAutomation = z.infer<typeof ObjectAutomationSchema>;
export type ObjectAction = z.infer<typeof ObjectActionSchema>;
export type ObjectTrigger = z.infer<typeof ObjectTriggerSchema>;

export const OBJECT_STAGE_KINDS = ['open', 'done', 'canceled'] as const;
export type ObjectStageKind = (typeof OBJECT_STAGE_KINDS)[number];
export const OBJECT_STAGE_KIND_LABELS: Record<ObjectStageKind, string> = { open: 'Em andamento', done: 'Concluída', canceled: 'Cancelada' };
export const ObjectStageSchema = z.object({ key: slug.optional(), name: text(60), kind: z.enum(OBJECT_STAGE_KINDS).default('open'), color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().nullable() });
export const ObjectJourneyUpsert = z.object({
  object: z.enum(JOURNEY_OBJECTS),
  name: text(80),
  description: z.string().trim().max(300).optional().nullable(),
  /** todo objeto novo entra na primeira etapa */
  autoEnter: z.boolean().default(false),
});
export const ObjectStagesPut = z.object({ stages: z.array(ObjectStageSchema).min(1).max(15) });

/** Problemas da automação para a jornada (gatilho existe no objeto, parâmetros, etapas e ações compatíveis). */
export function checkObjectAutomation(a: ObjectAutomation, object: JourneyObject, stageKeys: string[]): string[] {
  const out: string[] = [];
  const t = objectTrigger(object, a.gatilho.tipo);
  if (!t) return [`O gatilho “${a.gatilho.tipo}” não existe para ${JOURNEY_OBJECT_LABELS[object].toLowerCase()}.`];
  if (t.params.includes('etapa') && (!a.gatilho.etapa || !stageKeys.includes(a.gatilho.etapa))) out.push('Escolha uma etapa desta jornada para o gatilho.');
  if (t.params.includes('etapa_opcional') && a.gatilho.etapa && !stageKeys.includes(a.gatilho.etapa)) out.push('A etapa do gatilho não existe nesta jornada.');
  if (t.params.includes('dias') && !a.gatilho.dias) out.push('Informe o número de dias do gatilho.');
  if (t.params.includes('valor')) {
    const opts = TRIGGER_VALUE_OPTIONS[object]?.[t.tipo] ?? [];
    if (!a.gatilho.valor || !opts.some(([v]) => v === a.gatilho.valor)) out.push('Escolha a situação do gatilho.');
  }
  for (const ac of a.acoes) {
    if (ac.tipo === 'mover_etapa' && !stageKeys.includes(ac.etapa)) out.push(`A etapa “${ac.etapa}” não existe nesta jornada.`);
    if (ac.tipo === 'atribuir' && !ASSIGNABLE_OBJECTS.includes(object)) out.push(`${JOURNEY_OBJECT_LABELS[object]} não têm responsável que a automação possa trocar.`);
  }
  return out;
}

/** Descrição curta do gatilho, para listas. */
export function describeObjectTrigger(object: JourneyObject, g: ObjectTrigger, stageName: (k: string) => string) {
  const t = objectTrigger(object, g.tipo);
  if (!t) return g.tipo;
  if (g.tipo === 'entrou_na_etapa') return `Quando entrar em “${stageName(g.etapa ?? '')}”`;
  if (g.tipo === 'parado') return `Quando ficar ${g.dias} dia(s) parado${g.etapa ? ` em “${stageName(g.etapa)}”` : ''}`;
  if (t.params.includes('valor')) return `Quando ${t.label.replace('…', '').toLowerCase()} “${TRIGGER_VALUE_OPTIONS[object]?.[t.tipo]?.find(([v]) => v === g.valor)?.[1] ?? g.valor}”`;
  if (t.params.includes('dias')) return `Quando: ${t.label.replace('X', String(g.dias)).toLowerCase()}`;
  if (t.params.includes('nota')) return g.nota == null ? 'Quando responder qualquer pesquisa' : `Quando responder pesquisa com NPS até ${g.nota}`;
  return `Quando: ${t.label.toLowerCase()}`;
}
