/**
 * Pacto de compromisso da Sprint: o modelo do e-mail que a liderança envia aos envolvidos ao abrir a Sprint.
 * A liderança escreve os textos com {{variáveis}}; os números, as tabelas e as entregas o sistema monta.
 */
export type SprintPactSections = { distribuicao: boolean; capacidade: boolean; atencao: boolean; entregas: boolean };
export type SprintPactTemplate = {
  assunto: string;
  /** primeiro parágrafo */
  abertura: string;
  /** compromisso do time, em destaque */
  compromissoTime: string;
  /** uma frase por pessoa, antes das entregas dela */
  compromissoPessoa: string;
  /** fecho e assinatura */
  encerramento: string;
  secoes: SprintPactSections;
};

export const SPRINT_PACT_LIMITS = { assunto: 200, abertura: 2000, compromissoTime: 2000, compromissoPessoa: 500, encerramento: 1500 } as const;

export const DEFAULT_SPRINT_PACT: SprintPactTemplate = {
  assunto: 'Pacto de compromisso · Sprint {{quadro}} · {{inicio}} a {{fim}}',
  abertura: 'Time,\n\nAbrimos a Sprint de {{quadro}} da semana de {{inicio}} a {{fim}}. Este e-mail registra o que combinamos: o que vamos entregar, quem responde por cada entrega e como a nossa capacidade foi distribuída.',
  compromissoTime: 'Nós, do time de {{quadro}}, nos comprometemos com o objetivo da semana: {{objetivo}}.\n\nSão {{entregas}} entregas e {{horas}} de trabalho comprometidas, {{ocupacao}} da nossa capacidade. Se algo ameaçar uma entrega, avisamos no mesmo dia, para decidir juntos antes do prazo.',
  compromissoPessoa: 'Eu, {{pessoa}}, me comprometo com {{pessoa.entregas}} entrega(s), {{pessoa.horas}} de trabalho, até {{pessoa.prazo_final}}.',
  encerramento: 'Contamos com cada um. O resultado será apresentado no encerramento da Sprint, com o que foi entregue e o que aprendemos.\n\n{{remetente}}\nLiderança de {{quadro}}',
  secoes: { distribuicao: true, capacidade: true, atencao: true, entregas: true },
};

/** Tipo de Sprint: semanal dos departamentos (em horas e capacidade) ou quinzenal do Marketing (entregas e investimento). */
export type SprintPactKind = 'departamento' | 'marketing';

/** Variáveis do modelo, com o que cada uma vira, e em que tipo de Sprint existem. */
export const SPRINT_PACT_VARIABLES: { key: string; label: string; where: 'todos' | 'pessoa'; kinds: SprintPactKind[] }[] = [
  { key: 'quadro', label: 'Nome do quadro (ex.: Comercial e Contratos)', where: 'todos', kinds: ['departamento', 'marketing'] },
  { key: 'inicio', label: 'Primeiro dia da Sprint (dd/mm/aaaa)', where: 'todos', kinds: ['departamento', 'marketing'] },
  { key: 'fim', label: 'Último dia da Sprint', where: 'todos', kinds: ['departamento', 'marketing'] },
  { key: 'objetivo', label: 'Objetivo da Sprint', where: 'todos', kinds: ['departamento', 'marketing'] },
  { key: 'entregas', label: 'Quantidade de entregas comprometidas', where: 'todos', kinds: ['departamento', 'marketing'] },
  { key: 'horas', label: 'Horas comprometidas', where: 'todos', kinds: ['departamento'] },
  { key: 'capacidade', label: 'Capacidade disponível do time em horas', where: 'todos', kinds: ['departamento'] },
  { key: 'ocupacao', label: 'Percentual da capacidade usado', where: 'todos', kinds: ['departamento'] },
  { key: 'valor_negociacoes', label: 'Valor das negociações abertas ligadas às entregas', where: 'todos', kinds: ['departamento'] },
  { key: 'investimento', label: 'Investimento previsto (orçamento + brindes das entregas)', where: 'todos', kinds: ['marketing'] },
  { key: 'prioridade_alta', label: 'Entregas de prioridade alta', where: 'todos', kinds: ['marketing'] },
  { key: 'abriu', label: 'Quem abriu a Sprint', where: 'todos', kinds: ['departamento', 'marketing'] },
  { key: 'remetente', label: 'Quem está enviando', where: 'todos', kinds: ['departamento', 'marketing'] },
  { key: 'pessoa', label: 'Nome da pessoa (só no compromisso individual)', where: 'pessoa', kinds: ['departamento', 'marketing'] },
  { key: 'pessoa.entregas', label: 'Entregas da pessoa', where: 'pessoa', kinds: ['departamento', 'marketing'] },
  { key: 'pessoa.horas', label: 'Horas comprometidas da pessoa', where: 'pessoa', kinds: ['departamento'] },
  { key: 'pessoa.prazo_final', label: 'Prazo da última entrega da pessoa (ou o fim da Sprint)', where: 'pessoa', kinds: ['departamento', 'marketing'] },
];

/** Texto padrão do pacto do Marketing: quinzena, entregas e investimento (sem horas). */
export const DEFAULT_MKT_SPRINT_PACT: SprintPactTemplate = {
  assunto: 'Pacto de compromisso · Sprint de Marketing · {{inicio}} a {{fim}}',
  abertura: 'Time,\n\nAbrimos a Sprint de Marketing de {{inicio}} a {{fim}}. Este e-mail registra o que combinamos para a quinzena: o que vamos entregar, quem responde por cada entrega e o investimento previsto.',
  compromissoTime: 'Nós, do time de Marketing, nos comprometemos com o objetivo da quinzena: {{objetivo}}.\n\nSão {{entregas}} entregas, {{prioridade_alta}} delas de prioridade alta, com investimento previsto de {{investimento}}. O escopo está fechado: o que chegar agora entra por fura-fila, com aprovação da liderança. Se algo ameaçar uma entrega, avisamos no mesmo dia.',
  compromissoPessoa: 'Eu, {{pessoa}}, me comprometo com {{pessoa.entregas}} entrega(s) até {{pessoa.prazo_final}}.',
  encerramento: 'Contamos com cada um. O resultado será apresentado no encerramento da Sprint, com o que foi entregue, os destaques e o que aprendemos.\n\n{{remetente}}\nLiderança de Marketing',
  secoes: { distribuicao: true, capacidade: false, atencao: true, entregas: true },
};

/** Variáveis escritas que não existem (erro de digitação) — avisadas antes de salvar. */
export function unknownPactVariables(t: Pick<SprintPactTemplate, 'assunto' | 'abertura' | 'compromissoTime' | 'compromissoPessoa' | 'encerramento'>, kind: SprintPactKind = 'departamento'): string[] {
  const known = new Set(SPRINT_PACT_VARIABLES.filter((v) => v.kinds.includes(kind)).map((v) => v.key));
  const personOnly = new Set(SPRINT_PACT_VARIABLES.filter((v) => v.where === 'pessoa').map((v) => v.key));
  const out = new Set<string>();
  for (const field of ['assunto', 'abertura', 'compromissoTime', 'compromissoPessoa', 'encerramento'] as const) {
    const text = t[field] ?? '';
    for (const m of text.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) {
      const k = m[1]!;
      if (!known.has(k) || (personOnly.has(k) && field !== 'compromissoPessoa')) out.add(k);
    }
  }
  return [...out];
}
