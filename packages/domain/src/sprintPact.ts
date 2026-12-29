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

/** Variáveis do modelo, com o que cada uma vira. */
export const SPRINT_PACT_VARIABLES: { key: string; label: string; where: 'todos' | 'pessoa' }[] = [
  { key: 'quadro', label: 'Nome do quadro (ex.: Comercial e Contratos)', where: 'todos' },
  { key: 'inicio', label: 'Primeiro dia da semana (dd/mm/aaaa)', where: 'todos' },
  { key: 'fim', label: 'Último dia útil da semana', where: 'todos' },
  { key: 'objetivo', label: 'Objetivo da Sprint', where: 'todos' },
  { key: 'entregas', label: 'Quantidade de entregas comprometidas', where: 'todos' },
  { key: 'horas', label: 'Horas comprometidas', where: 'todos' },
  { key: 'capacidade', label: 'Capacidade disponível do time em horas', where: 'todos' },
  { key: 'ocupacao', label: 'Percentual da capacidade usado', where: 'todos' },
  { key: 'valor_negociacoes', label: 'Valor das negociações abertas ligadas às entregas', where: 'todos' },
  { key: 'abriu', label: 'Quem abriu a Sprint', where: 'todos' },
  { key: 'remetente', label: 'Quem está enviando', where: 'todos' },
  { key: 'pessoa', label: 'Nome da pessoa (só no compromisso individual)', where: 'pessoa' },
  { key: 'pessoa.entregas', label: 'Entregas da pessoa', where: 'pessoa' },
  { key: 'pessoa.horas', label: 'Horas comprometidas da pessoa', where: 'pessoa' },
  { key: 'pessoa.prazo_final', label: 'Prazo da última entrega da pessoa (ou o fim da semana)', where: 'pessoa' },
];

/** Variáveis escritas que não existem (erro de digitação) — avisadas antes de salvar. */
export function unknownPactVariables(t: Pick<SprintPactTemplate, 'assunto' | 'abertura' | 'compromissoTime' | 'compromissoPessoa' | 'encerramento'>): string[] {
  const known = new Set(SPRINT_PACT_VARIABLES.map((v) => v.key));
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
