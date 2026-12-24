/** Painel do orçamento (fase 4): central de aprovações, alertas do Guardião e conformidade, com o que falta em cada indicador. */
import { z } from 'zod';
import { atomicWrites, defineRoute } from '../http/route';
import { costCentersOf } from '../services/budget';
import { alertsOf, approvalsFor, complianceOf, missingOf } from '../services/budgetPanel';
import { todayIn } from '../services/vacations';

const M = { module: 'orcamento' } as const;
const KEYS = ['documentos', 'origem', 'aprovacoes', 'auditoria', 'conferencias', 'duplicidades'] as const;
const scope = async (db: Parameters<typeof costCentersOf>[0], auth: Parameters<typeof costCentersOf>[1], costCenterId?: string) => (await costCentersOf(db, auth, true)).filter((c) => c.kind !== 'area' && (!costCenterId || c.id === costCenterId));

export const budgetPanelRoutes = atomicWrites([
  defineRoute({
    method: 'GET', url: '/budget/painel', summary: 'Painel do orçamento: o que espera a decisão desta pessoa (com a alçada e a segregação de cada tela), alertas preventivos do Guardião no trimestre e conformidade do ano', tag: 'Orçamento', ...M,
    query: z.object({ year: z.coerce.number().int().min(2000).max(2100).optional(), quarter: z.coerce.number().int().min(1).max(4).optional(), costCenterId: z.string().uuid().optional() }),
    handler: async ({ app, auth, query }) => {
      const today = todayIn(auth.timezone), year = query.year ?? Number(today.slice(0, 4)), quarter = query.quarter ?? Math.ceil(Number(today.slice(5, 7)) / 3);
      const centers = await scope(app.db, auth, query.costCenterId);
      const [approvals, alerts, compliance] = [await approvalsFor(app.db, auth, centers), await alertsOf(app.db, auth, centers, year, quarter), await complianceOf(app.db, auth, centers.map((c) => c.id), year)];
      return { year, quarter, centers: centers.map((c) => ({ id: c.id, code: c.code, name: c.name })), approvals, alerts, compliance };
    },
  }),
  defineRoute({
    method: 'GET', url: '/budget/painel/faltas', summary: 'O que falta num indicador de conformidade (até 200 registros), para regularizar', tag: 'Orçamento', ...M,
    query: z.object({ indicador: z.enum(KEYS), year: z.coerce.number().int().min(2000).max(2100), costCenterId: z.string().uuid().optional() }),
    handler: async ({ app, auth, query }) => ({ items: await missingOf(app.db, auth, (await scope(app.db, auth, query.costCenterId)).map((c) => c.id), query.year, query.indicador) }),
  }),
]);
