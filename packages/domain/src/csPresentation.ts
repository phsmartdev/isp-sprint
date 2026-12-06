/**
 * Apresentação da conta no Sucesso do Cliente: andamento e saúde de cada contrato e da conta inteira.
 * Só sinais com dado real (prazo, jornada, consumo, tarefas). Dado ausente não vira "ok": o sinal simplesmente não aparece.
 */
export type SignalTone = 'ok' | 'atencao' | 'risco';
export type ContractSignal = { key: 'prazo' | 'jornada' | 'consumo' | 'tarefas'; label: string; tone: SignalTone; text: string };
export const SIGNAL_TONE_LABELS: Record<SignalTone, string> = { ok: 'Em dia', atencao: 'Atenção', risco: 'Risco' };

export type ContractSignalInput = {
  daysToEnd: number | null;
  journey: { late: number; total: number; done: number } | null;
  /** só contratos com saldo (medição/frequente); recorrente não tem */
  consumption: { share: number | null; elapsedShare: number | null; exhaustAt: string | null } | null;
  endAt: string | null;
  tasks: { open: number; late: number };
};

export function contractSignals(x: ContractSignalInput): ContractSignal[] {
  const out: ContractSignal[] = [];
  if (x.daysToEnd !== null) {
    out.push(x.daysToEnd < 0 ? { key: 'prazo', label: 'Prazo', tone: 'risco', text: `Vigência encerrada há ${-x.daysToEnd} dia(s)` }
      : x.daysToEnd <= 30 ? { key: 'prazo', label: 'Prazo', tone: 'risco', text: `Vence em ${x.daysToEnd} dia(s)` }
      : x.daysToEnd <= 90 ? { key: 'prazo', label: 'Prazo', tone: 'atencao', text: `Vence em ${x.daysToEnd} dias: hora da renovação` }
      : { key: 'prazo', label: 'Prazo', tone: 'ok', text: `${x.daysToEnd} dias de vigência pela frente` });
  }
  if (!x.journey) out.push({ key: 'jornada', label: 'Jornada', tone: 'atencao', text: 'Sem jornada iniciada' });
  else if (x.journey.late >= 2) out.push({ key: 'jornada', label: 'Jornada', tone: 'risco', text: `${x.journey.late} marcos atrasados` });
  else if (x.journey.late === 1) out.push({ key: 'jornada', label: 'Jornada', tone: 'atencao', text: '1 marco atrasado' });
  else out.push({ key: 'jornada', label: 'Jornada', tone: 'ok', text: `${x.journey.done} de ${x.journey.total} marcos concluídos, sem atraso` });
  const c = x.consumption;
  if (c && c.share !== null) {
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    if (c.exhaustAt && x.endAt && c.exhaustAt < x.endAt) out.push({ key: 'consumo', label: 'Consumo', tone: 'risco', text: `No ritmo atual o saldo acaba antes do fim da vigência (${pct(c.share)} consumido)` });
    else if (c.elapsedShare !== null && c.share - c.elapsedShare > 0.15) out.push({ key: 'consumo', label: 'Consumo', tone: 'atencao', text: `Consumo acima do ritmo: ${pct(c.share)} do saldo em ${pct(c.elapsedShare)} da vigência` });
    else if (c.elapsedShare !== null && c.elapsedShare - c.share > 0.3) out.push({ key: 'consumo', label: 'Consumo', tone: 'atencao', text: `Consumo abaixo do previsto: ${pct(c.share)} do saldo em ${pct(c.elapsedShare)} da vigência` });
    else out.push({ key: 'consumo', label: 'Consumo', tone: 'ok', text: `${pct(c.share)} consumido${c.elapsedShare !== null ? ` em ${pct(c.elapsedShare)} da vigência` : ''}` });
  }
  if (x.tasks.late) out.push({ key: 'tarefas', label: 'Tarefas', tone: x.tasks.late >= 3 ? 'risco' : 'atencao', text: `${x.tasks.late} tarefa(s) atrasada(s)` });
  else if (x.tasks.open) out.push({ key: 'tarefas', label: 'Tarefas', tone: 'ok', text: `${x.tasks.open} tarefa(s) em aberto, nenhuma atrasada` });
  return out;
}

/** O pior sinal manda; sem sinal nenhum, não há como dizer (null). */
export function worstTone(signals: { tone: SignalTone }[]): SignalTone | null {
  if (!signals.length) return null;
  return signals.some((s) => s.tone === 'risco') ? 'risco' : signals.some((s) => s.tone === 'atencao') ? 'atencao' : 'ok';
}

/** Macro etapas do playbook de CS (funil do Sucesso do Cliente) e a referência de prazo de cada uma. */
export const CS_MACRO_STAGES: { key: 'onboarding' | 'ongoing' | 'expansao'; name: string; ref: string; stages: string[] }[] = [
  { key: 'onboarding', name: 'Onboarding', ref: '90 dias', stages: ['analise_demanda', 'planejamento', 'entrega', 'acompanhamento_inicial'] },
  { key: 'ongoing', name: 'Ongoing', ref: '180 dias', stages: ['adocao_engajamento', 'consolidacao_valor'] },
  { key: 'expansao', name: 'Expansão', ref: '90 dias antes da renovação', stages: ['expansao'] },
];
export const csMacroOf = (stage: string) => CS_MACRO_STAGES.find((m) => m.stages.includes(stage)) ?? null;
