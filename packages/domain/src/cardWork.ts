/**
 * Trabalho dentro do cartão (tarefas dos quadros e cartões do Marketing): checklist com responsável, prazo,
 * custo previsto × realizado e situação; evidências (arquivo ou vínculo) e setores marcados (dependência externa).
 */
import type { ChecklistItem } from './tasks';
import type { BoardKey } from './workBoards';
import type { Module } from './access';
import type { BusinessModule } from './modules';

export const CHECKLIST_STATUSES = ['a_fazer', 'em_andamento', 'feito'] as const;
export type ChecklistStatus = (typeof CHECKLIST_STATUSES)[number];
export const CHECKLIST_STATUS_LABELS: Record<ChecklistStatus, string> = { a_fazer: 'A fazer', em_andamento: 'Em andamento', feito: 'Feito' };

/** Situação do item; itens antigos só tinham "feito ou não". */
export const checklistStatus = (i: ChecklistItem): ChecklistStatus => (i.done ? 'feito' : i.status === 'em_andamento' ? 'em_andamento' : 'a_fazer');

/** Totais do checklist: itens feitos, atrasados (prazo passou e não está feito) e custos (null = nenhum item informou). */
export function checklistTotals(items: ChecklistItem[] | null | undefined, today: string) {
  const list = items ?? [];
  const sum = (k: 'plannedCents' | 'actualCents') => (list.some((i) => i[k] != null) ? list.reduce((s, i) => s + (i[k] ?? 0), 0) : null);
  return {
    total: list.length,
    done: list.filter((i) => i.done).length,
    doing: list.filter((i) => checklistStatus(i) === 'em_andamento').length,
    overdue: list.filter((i) => !i.done && !!i.dueOn && i.dueOn < today).length,
    plannedCents: sum('plannedCents'),
    actualCents: sum('actualCents'),
  };
}

export const CARD_TYPES = ['tarefa', 'mkt'] as const;
export type CardType = (typeof CARD_TYPES)[number];

/** Evidência em vínculo: endereço externo, negociação, tarefa de quadro ou cartão do Marketing. */
export const CARD_LINK_KINDS = ['url', 'oportunidade', 'tarefa', 'mkt'] as const;
export type CardLinkKind = (typeof CARD_LINK_KINDS)[number];
export const CARD_LINK_LABELS: Record<CardLinkKind, string> = { url: 'Link', oportunidade: 'Negociação', tarefa: 'Tarefa', mkt: 'Cartão do Marketing' };

/** Módulo de cada setor: responsável e observadores do cartão precisam ter acesso a ele. */
export const BOARD_ACCESS: Record<BoardKey, { module: BusinessModule; technical: Module }> = {
  comercial: { module: 'crm', technical: 'atividades' },
  sucesso_cliente: { module: 'crm', technical: 'clientes' },
  produto: { module: 'produto', technical: 'atividades' },
  marketing: { module: 'marketing', technical: 'campanhas' },
};
