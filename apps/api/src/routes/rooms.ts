/** TV de sala (perfil Relatórios): os avisos que passam no rodapé. As telas vêm em /me e abrem as rotas de sempre. */
import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { ALERT_LABELS, type AlertKind } from '@isp/domain';
import * as s from '../db/schema';
import { defineRoute } from '../http/route';
import { forbidden } from '../http/errors';
import { todayIn } from '../services/accessGovernance';

type Item = { key: string; tone: 'critico' | 'atencao' | 'info'; text: string };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const roomRoutes = [
  defineRoute({
    method: 'GET', url: '/sala/alertas', summary: 'Avisos da TV da sala: só os tipos marcados para o usuário, no recorte de times dele', tag: 'Relatórios', anyAuthenticated: true,
    handler: async ({ app, auth }) => {
      if (!auth.room) throw forbidden('Só os usuários com perfil Relatórios têm tela de sala.');
      const { alerts, teamIds, message } = auth.room, items: Item[] = [], on = (k: string) => alerts.includes(k), mine = (col: Parameters<typeof inArray>[0]) => (teamIds.length ? inArray(col, auth.teamMemberIds) : undefined);
      if (message) items.push({ key: 'recado', tone: 'info', text: message });
      if (on('contratos') && auth.access.contratos !== 'nenhum') {
        const today = todayIn(auth.timezone), until = new Date(Date.parse(`${today}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10), a = s.contractAlerts;
        const where = and(eq(a.tenantId, auth.tenantId), eq(a.status, 'aberto'), lte(a.dueAt, until), mine(a.ownerId));
        const [[n], rows] = await Promise.all([
          app.db.select({ late: sql<number>`count(*) filter (where ${a.dueAt} < ${today})::int`, soon: sql<number>`count(*) filter (where ${a.dueAt} >= ${today})::int` }).from(a).innerJoin(s.contracts, eq(s.contracts.id, a.contractId)).where(where),
          app.db.select({ id: a.id, kind: a.kind, dueAt: a.dueAt, account: s.contacts.name }).from(a).innerJoin(s.contracts, eq(s.contracts.id, a.contractId)).innerJoin(s.contacts, eq(s.contacts.id, s.contracts.contactId)).where(where).orderBy(asc(a.dueAt)).limit(5),
        ]);
        if (n!.late) items.push({ key: 'contratos-vencidos', tone: 'critico', text: plural(n!.late, 'prazo de contrato vencido', 'prazos de contratos vencidos') });
        if (n!.soon) items.push({ key: 'contratos-semana', tone: 'atencao', text: `${plural(n!.soon, 'prazo de contrato', 'prazos de contratos')} nos próximos 7 dias` });
        for (const r of rows) items.push({ key: r.id, tone: r.dueAt! < today ? 'critico' : 'atencao', text: `${r.account}: ${(ALERT_LABELS[r.kind as AlertKind] ?? r.kind).toLowerCase()}, ${r.dueAt!.split('-').reverse().slice(0, 2).join('/')}` });
      }
      if (on('aprovacoes') && auth.access.oportunidades !== 'nenhum') {
        const [r] = await app.db.select({ n: sql<number>`count(*)::int` }).from(s.approvalRequests).where(and(eq(s.approvalRequests.tenantId, auth.tenantId), sql`not exists (select 1 from approval_decisions d where d.request_id = ${s.approvalRequests.id})`, mine(s.approvalRequests.requestedBy)));
        if (r!.n) items.push({ key: 'aprovacoes', tone: 'atencao', text: `${plural(r!.n, 'negociação espera', 'negociações esperam')} aprovação` });
      }
      if (on('atividades') && auth.access.atividades !== 'nenhum') {
        const a = s.activities, [r] = await app.db.select({ n: sql<number>`count(*)::int` }).from(a).where(and(eq(a.tenantId, auth.tenantId), isNull(a.completedAt), isNull(a.deletedAt), sql`${a.dueAt} < now()`, mine(a.ownerId)));
        if (r!.n) items.push({ key: 'atividades', tone: 'critico', text: plural(r!.n, 'atividade atrasada', 'atividades atrasadas') });
      }
      return { items };
    },
  }),
];
