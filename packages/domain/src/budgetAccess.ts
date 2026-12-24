/**
 * Papéis do orçamento (23/12/2026): Diretoria (uma pessoa, todos os centros), Gestão (centros atribuídos) e Liderança (um centro).
 * Só valem depois que a empresa ativa. Até lá, segue a regra anterior, pelos perfis do sistema.
 * Valem dentro de Recursos e Orçamento; não mudam nenhum outro módulo nem dão poder de administrador.
 */
import type { AccessLevel } from './access';

export const BUDGET_ACCESS_ROLES = ['diretoria', 'gestao', 'lideranca'] as const;
export type BudgetAccessRole = (typeof BUDGET_ACCESS_ROLES)[number];
export const BUDGET_ACCESS_LABELS: Record<BudgetAccessRole, string> = { diretoria: 'Diretoria', gestao: 'Gestão', lideranca: 'Liderança' };
export const BUDGET_ACCESS_HINTS: Record<BudgetAccessRole, string> = {
  diretoria: 'Uma pessoa só. Vê todos os centros, dá a aprovação final e reabre competências.',
  gestao: 'Planeja, acompanha e aprova a etapa da Gestão, só nos centros atribuídos.',
  lideranca: 'Executa em um centro só: movimentações, compras e recursos. Não planeja nem vê indicadores.',
};
/** Nível em Recursos e Orçamento que cada papel recebe quando a regra está ativa. Sem papel = sem acesso. */
export const BUDGET_ACCESS_LEVEL: Record<BudgetAccessRole, AccessLevel> = { diretoria: 'total', gestao: 'total', lideranca: 'proprio' };

/** O papel da pessoa quando a regra está ativa; `role: null` = ativa e sem papel (sem acesso). */
export type BudgetGrant = { role: BudgetAccessRole | null; costCenterIds: string[]; canConfigure: boolean };

/** Tudo o que a Liderança chama no orçamento. O que não está aqui é recusado, inclusive rota nova. */
export const LEADER_BUDGET_ROUTES: readonly string[] = [
  'GET /budget/structure', 'GET /budget/movements', 'GET /budget/events',
  'POST /budget/expenses', 'GET /budget/expenses/:id/document',
  'GET /budget/suppliers', 'POST /budget/suppliers', 'GET /budget/suppliers/:id/historico',
  'GET /budget/assets', 'POST /budget/assets', 'PATCH /budget/assets/:id',
  'GET /budget/resources', 'POST /budget/resources', 'PATCH /budget/resources/:id',
  'GET /budget/evidences', 'POST /budget/evidences', 'GET /budget/documents/:id', 'GET /budget/dossier/:entity/:id',
  'GET /budget/purchases', 'POST /budget/purchases', 'PATCH /budget/purchases/:id', 'POST /budget/purchases/:id/expense', 'POST /budget/purchases/:id/close',
];
export const leaderMayCall = (method: string, url: string) => LEADER_BUDGET_ROUTES.includes(`${method.toUpperCase()} ${url}`);

export type BudgetAccessRow = { userId: string; role: BudgetAccessRole; costCenterIds: string[]; canConfigure: boolean };
/** Confere os papéis. `toEnforce`: para ativar, a Diretoria precisa estar indicada. */
export function budgetAccessErrors(rows: BudgetAccessRow[], centers: { id: string; kind: string }[], toEnforce: boolean): string[] {
  const out: string[] = [], known = new Map(centers.map((c) => [c.id, c])), directors = rows.filter((r) => r.role === 'diretoria').length;
  if (new Set(rows.map((r) => r.userId)).size !== rows.length) out.push('A mesma pessoa aparece duas vezes.');
  if (directors > 1) out.push('Só uma pessoa pode ser a Diretoria do orçamento.');
  if (toEnforce && !directors) out.push('Indique quem é a Diretoria do orçamento antes de ativar.');
  if (rows.some((r) => r.costCenterIds.some((id) => !known.has(id)))) out.push('Há centro de custo inexistente ou inativo.');
  if (rows.some((r) => r.role === 'diretoria' && r.costCenterIds.length)) out.push('A Diretoria já vê todos os centros: não atribua centros a ela.');
  if (rows.some((r) => r.role === 'gestao' && !r.costCenterIds.length)) out.push('Cada pessoa da Gestão precisa de pelo menos um centro de custo.');
  if (rows.some((r) => r.role === 'lideranca' && new Set(r.costCenterIds).size !== 1)) out.push('Cada pessoa da Liderança precisa de exatamente um centro de custo.');
  if (rows.some((r) => r.role === 'lideranca' && r.costCenterIds.some((id) => known.get(id)?.kind === 'area'))) out.push('A Liderança fica em um setor ou time, não na área.');
  if (rows.some((r) => r.role === 'lideranca' && r.canConfigure)) out.push('A Liderança não configura o orçamento.');
  return out;
}
