/**
 * RevOps Gestão no celular (ADR-148): rotas exclusivas da visão mobile. Todas exigem um dos perfis Gestão, Direção ou
 * Administrador (lista fechada, conferida a cada requisição) e a funcionalidade `gestao_time.mobile` aberta. O resto da
 * tela usa as rotas que o RevOps já tem, cada uma com o próprio RBAC e escopo; aqui ficam só o arranque e o chamado do
 * GLPI aberto fora do RevOps (Dados Planejados), que a rota de acompanhamento atual não cobre.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { isOpenStatus, mobileEligible, parseTimeline, ticketDue, ticketSituation, SITUATION_LABELS } from '@isp/domain';
import { defineRoute, type RouteDef } from '../http/route';
import { AppError, forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { level } from '../services/scope';
import { audit } from '../services/audit';
import { GlpiError, glpiCall, glpiConfig, glpiFollowup } from '../services/glpi';
import { settingsOf, slaSettingsRow } from '../services/glpiSla';

/** Fail-closed: perfil fora da lista, funcionalidade fechada ou sessão sem perfis = acesso restrito (mensagem genérica). */
export function assertMobile(auth: AuthContext) {
  if (!mobileEligible(auth)) throw forbidden('Acesso restrito. O RevOps Gestão é para Gestão, Direção e Administração; continue pelo RevOps completo.');
}

const OPEN = (st: number | null) => isOpenStatus(st);

/** Mesma regra de visibilidade da fila dos Dados Planejados: quem vê tudo, o executor, os grupos dele ou quem abriu. */
async function visibleTicket(db: DbOrTx, auth: AuthContext, id: string) {
  const [r] = await db.select().from(s.glpiQueueTickets).where(and(eq(s.glpiQueueTickets.id, id), eq(s.glpiQueueTickets.tenantId, auth.tenantId), isNull(s.glpiQueueTickets.removedAt))).limit(1);
  // mesmo 404 para "não existe" e "não é seu": um id adivinhado não revela nada
  if (!r) throw notFound('Chamado não encontrado.');
  const [me] = await db.select({ glpiGroupIds: s.users.glpiGroupIds, glpiUserId: s.users.glpiUserId, name: s.users.name }).from(s.users).where(eq(s.users.id, auth.userId)).limit(1);
  const myGroups = me?.glpiGroupIds ?? [];
  const team = r.userIds.includes(auth.userId) || r.groupIds.some((g) => myGroups.includes(g));
  const requester = r.requesterUserIds.includes(auth.userId) || r.relatedUserIds.includes(auth.userId);
  const all = level(auth, 'inicio') === 'total';
  if (!all && !team && !requester) throw notFound('Chamado não encontrado.');
  // nota privada: só quem é da equipe que executa (pessoa ou grupo do GLPI); perfil, sozinho, não abre nota privada
  return { r, me, canPrivate: team };
}

export const gestaoMobileRoutes: RouteDef<any, any, any>[] = [
  defineRoute({
    method: 'GET', url: '/gestao-mobile/bootstrap', summary: 'Arranque do RevOps Gestão: confere o perfil (Gestão, Direção ou Administrador) e diz quais seções a pessoa pode ver', tag: 'RevOps Gestão', anyAuthenticated: true,
    handler: async ({ auth, reply }) => {
      assertMobile(auth);
      reply.header('cache-control', 'private, no-store');
      const can = (m: keyof AuthContext['access']) => auth.access[m] !== 'nenhum';
      const on = (f: string) => !auth.disabledFeatures.includes(f);
      return {
        user: { id: auth.userId, name: auth.name ?? null }, tenant: { id: auth.tenantId, timezone: auth.timezone },
        sections: {
          resultados: can('desempenho') && on('gestao_time.desempenho'),
          comercial: can('oportunidades') && on('crm.oportunidades'),
          carteira: can('inteligencia') || can('contratos'),
          intervencoes: can('resultados') && on('gestao_time.times'),
          quadros: can('atividades'),
          chamados: can('inicio'),
          aprovacoes: can('oportunidades'),
        },
      };
    },
  }),

  defineRoute({
    method: 'GET', url: '/gestao-mobile/chamados/:id', summary: 'Chamado da fila do GLPI (Dados Planejados) com a linha do tempo lida agora no GLPI; nota privada só para a equipe que executa', tag: 'RevOps Gestão', anyAuthenticated: true,
    params: z.object({ id: z.string().uuid() }),
    rateLimit: () => ({ max: 60, timeWindow: '1 minute' }),
    handler: async ({ app, auth, params, reply }) => {
      assertMobile(auth);
      reply.header('cache-control', 'private, no-store');
      const { r, canPrivate } = await visibleTicket(app.db, auth, params.id);
      const set = settingsOf(await slaSettingsRow(app.db, auth.tenantId));
      const due = ticketDue(r, set, auth.timezone);
      const situation = OPEN(r.status) ? ticketSituation({ ...r, assignedUserIds: r.glpiUserIds }, new Date(), set, auth.timezone) : null;
      const cfg = await glpiConfig(app.db, auth.tenantId).catch(() => null);
      let timeline: { state: 'available' | 'unavailable'; items: { id: string; kind: string; author: string | null; text: string; isPrivate: boolean; at: string | null }[]; error?: string } = { state: 'unavailable', items: [] };
      if (cfg && r.entityId != null) {
        try {
          const raw = parseTimeline(await glpiCall<unknown>(cfg, 'GET', `/Assistance/Ticket/${r.glpiId}/Timeline`, { entityId: r.entityId }));
          timeline = { state: 'available', items: raw.filter((e) => canPrivate || !e.isPrivate).map((e) => ({ id: e.externalId, kind: e.kind, author: e.author, text: e.text, isPrivate: e.isPrivate, at: e.occurredAt })).reverse() };
        } catch (e) { timeline = { state: 'unavailable', items: [], error: e instanceof GlpiError ? 'O GLPI não respondeu agora. Tente de novo em instantes.' : 'Falha ao ler o histórico no GLPI.' }; }
      } else timeline.error = cfg ? 'Chamado sem entidade registrada; abra no GLPI.' : 'GLPI não configurado.';
      return {
        id: r.id, glpiId: r.glpiId, title: r.title, entity: r.entityName, category: r.categoryName, requester: r.requesterName, status: r.status, statusName: r.statusName, priority: r.priority,
        groups: r.groupNames, assignees: r.glpiUserNames, unassigned: !r.glpiUserIds.length, openedAt: r.openedAt, due, situation, situationLabel: situation ? SITUATION_LABELS[situation] : null,
        firstResponse: r.firstResponseAt ? { at: r.firstResponseAt, by: r.firstResponseBy } : null, lastSyncAt: r.glpiUpdatedAt,
        approvalsPending: r.approvals.filter((a) => a.status === 2).length,
        timeline, canReply: !!cfg && r.entityId != null && OPEN(r.status), canPrivate,
        glpiUrl: cfg ? `${cfg.baseUrl}/front/ticket.form.php?id=${r.glpiId}` : null,
      };
    },
  }),

  defineRoute({
    method: 'POST', url: '/gestao-mobile/chamados/:id/acompanhamentos', summary: 'Responde no chamado do GLPI (acompanhamento público ou nota privada da equipe), com trava de duplo envio e conferência no GLPI', tag: 'RevOps Gestão', anyAuthenticated: true,
    params: z.object({ id: z.string().uuid() }),
    body: z.object({ text: z.string().trim().min(3, 'Escreva pelo menos 3 caracteres.').max(10_000), isPrivate: z.boolean().default(false), idempotencyKey: z.string().uuid() }),
    rateLimit: () => ({ max: 20, timeWindow: '1 minute' }),
    handler: async ({ app, auth, params, body, req, reply }) => {
      assertMobile(auth);
      reply.header('cache-control', 'private, no-store');
      const { r, me, canPrivate } = await visibleTicket(app.db, auth, params.id);
      if (body.isPrivate && !canPrivate) throw forbidden('Nota privada é só para quem é da equipe que executa o chamado no GLPI.');
      if (!OPEN(r.status)) throw unprocessable('O chamado está solucionado ou fechado no GLPI. Abra no GLPI se precisar reabrir.');
      const cfg = await glpiConfig(app.db, auth.tenantId).catch(() => null);
      if (!cfg || r.entityId == null) throw unprocessable('Não dá para responder por aqui: GLPI não configurado ou chamado sem entidade. Use "Abrir no GLPI".');

      // trava: o mesmo envio (mesma chave) nunca vira dois acompanhamentos
      const [claimed] = await app.db.insert(s.mobileGlpiActions).values({ tenantId: auth.tenantId, idempotencyKey: body.idempotencyKey, queueTicketId: r.id, glpiId: r.glpiId, kind: 'followup', isPrivate: body.isPrivate, createdBy: auth.userId })
        .onConflictDoNothing().returning();
      if (!claimed) {
        const [prev] = await app.db.select().from(s.mobileGlpiActions).where(and(eq(s.mobileGlpiActions.tenantId, auth.tenantId), eq(s.mobileGlpiActions.idempotencyKey, body.idempotencyKey))).limit(1);
        if (!prev || prev.createdBy !== auth.userId || prev.queueTicketId !== r.id) throw unprocessable('Envio inválido. Recarregue o chamado.');
        return { status: prev.status, duplicate: true, externalId: prev.externalId };
      }
      let followupId: number | null = null;
      try {
        const f = await glpiFollowup(cfg, r.glpiId, r.entityId, me?.name ?? 'usuário', body.text, body.isPrivate);
        followupId = f.id;
      } catch (e) {
        // erro claro do GLPI = não gravou; tempo esgotado ou conexão caída = resultado incerto (conferir antes de reenviar)
        const definite = e instanceof GlpiError && e.glpiStatus != null && e.glpiStatus >= 400 && e.glpiStatus < 500;
        const status = definite ? 'falhou' : 'incerto';
        await app.db.update(s.mobileGlpiActions).set({ status, error: (e as Error).message.slice(0, 300), updatedAt: new Date() }).where(eq(s.mobileGlpiActions.id, claimed.id));
        await audit(app.db, req, { action: 'glpi.queue_followup', entityType: 'glpi_queue_ticket', entityId: r.id, metadata: { glpiId: r.glpiId, entityId: r.entityId, isPrivate: body.isPrivate, result: status, via: 'gestao-mobile' } });
        if (definite) throw new AppError(502, 'Falha no GLPI', e instanceof GlpiError ? e.message : 'O GLPI recusou o acompanhamento.');
        reply.code(202);
        return { status, duplicate: false, externalId: null };
      }
      // conferência na origem: o acompanhamento precisa aparecer na linha do tempo do GLPI
      const externalId = `Followup:${followupId}`;
      let confirmed = false;
      try {
        const tl = parseTimeline(await glpiCall<unknown>(cfg, 'GET', `/Assistance/Ticket/${r.glpiId}/Timeline`, { entityId: r.entityId }));
        confirmed = tl.some((e) => e.externalId === externalId);
      } catch { confirmed = false; }
      const status = confirmed ? 'confirmado' : 'incerto';
      await app.db.update(s.mobileGlpiActions).set({ status, externalId, updatedAt: new Date() }).where(eq(s.mobileGlpiActions.id, claimed.id));
      await audit(app.db, req, { action: 'glpi.queue_followup', entityType: 'glpi_queue_ticket', entityId: r.id, metadata: { glpiId: r.glpiId, entityId: r.entityId, isPrivate: body.isPrivate, externalId, result: status, via: 'gestao-mobile', humanAuthor: me?.name ?? null } });
      reply.code(confirmed ? 201 : 202);
      return { status, duplicate: false, externalId };
    },
  }),
];
