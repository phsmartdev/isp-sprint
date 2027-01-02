/** Dados Planejados: painel de SLA dos chamados do GLPI atribuídos ao Comercial, configuração da régua e rotina. */
import { timingSafeEqual } from 'node:crypto';
import { runObjectJourneyRoutine } from '../services/objectJourneys';
import { runWaEscalationsAll } from '../services/waEscalation';
import { and, desc, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DEFAULT_SLA_SETTINGS, SITUATION_LABELS, dueText, isOpenStatus, localParts, serviceLevel, ticketDue, ticketSituation, type Situation } from '@isp/domain';
import { defineRoute } from '../http/route';
import { AppError, unauthorized } from '../http/errors';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { level } from '../services/scope';
import { GlpiError, glpiConfig, glpiGroups, glpiUsers } from '../services/glpi';
import { glpiPeople, isMonitored, isWatched, runGlpiSla, runGlpiSlaAll, settingsOf, slaSettingsRow } from '../services/glpiSla';
import { syncLinkedEntitiesAll } from '../services/glpiEntity';
import { runApprovalEscalations } from './approvals';
import { ticketDeals } from '../services/dealLinks';

const ADMIN = { module: 'configuracoes' as const, min: 'total' as const };
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const H = 3_600_000;

const SettingsBody = z.object({
  enabled: z.boolean(),
  rootEntityId: z.number().int().min(0).max(1_000_000).default(0),
  managerIds: z.array(z.string().uuid()).max(30).default([]),
  groupLeaders: z.record(z.string().regex(/^\d+$/), z.array(z.string().uuid()).max(20)).default({}),
  sectors: z.array(z.object({ name: z.string().trim().min(2).max(60), groupIds: z.array(z.number().int().positive()).max(30), groupNames: z.array(z.string().max(200)).max(30) })).max(12).optional(),
  settings: z.object({
    goalPct: z.number().min(1).max(100), slaSource: z.enum(['universal', 'glpi']), solveHours: z.number().min(0).max(2000), ownHours: z.number().min(0).max(2000), businessHoursOnly: z.boolean(),
    businessStart: z.number().int().min(0).max(23), businessEnd: z.number().int().min(1).max(24), businessDays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    warnHours: z.array(z.number().min(0.25).max(168)).max(4), unassignedMinutes: z.number().int().min(5).max(10_080), repeatLateHours: z.number().min(0.5).max(72),
    escalateAfterHours: z.number().min(0).max(720), digestHour: z.number().int().min(0).max(23), email: z.boolean(), whatsapp: z.boolean(),
    notifications: z.object({
      days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
      start: z.number().int().min(0).max(23), end: z.number().int().min(1).max(24),
      criticalOutsideHours: z.boolean(),
      email: z.object({ digest: z.boolean(), critical: z.boolean(), mention: z.boolean() }),
      whatsapp: z.object({ digest: z.boolean(), critical: z.boolean(), mention: z.boolean() }),
    }).refine((p) => p.end > p.start, { message: 'Fim dos avisos deve ser posterior ao início.' }).optional(),
    // gamificação: prazo para responder menção e aprovação (vazio = o prazo para assumir)
    mentionReplyHours: z.number().min(0.25).max(720).nullable().optional(), approvalReplyHours: z.number().min(0.25).max(720).nullable().optional(),
  }),
});

/** Recusa ou falha do GLPI vira resposta com o motivo (não erro interno). */
const glpiHttp = (e: unknown) => (e instanceof GlpiError ? new AppError(e.status === 404 ? 404 : 502, 'Falha no GLPI', e.message) : e);

export const plannedDataRoutes = [
  defineRoute({
    method: 'GET', url: '/dados-planejados', summary: 'Chamados do GLPI atribuídos aos grupos e pessoas do Comercial: pendências, prazos, nível de serviço e volume', tag: 'Dados Planejados', module: 'inicio',
    query: z.object({ group: z.coerce.number().int().optional(), sector: z.string().max(60).optional(), userId: z.string().uuid().optional(), from: day.optional(), to: day.optional(), view: z.enum(['atribuidos', 'requisitados']).default('atribuidos') }),
    handler: async ({ app, auth, query }) => {
      const st = await slaSettingsRow(app.db, auth.tenantId);
      const set = settingsOf(st);
      const [tn] = await app.db.select({ tz: s.tenants.timezone }).from(s.tenants).where(eq(s.tenants.id, auth.tenantId)).limit(1);
      const tz = tn?.tz ?? 'America/Sao_Paulo';
      const now = new Date();
      const today = localParts(now, tz).date;
      const to = query.to ?? today;
      const from = query.from ?? new Date(new Date(`${to}T12:00:00Z`).getTime() - 29 * 86_400_000).toISOString().slice(0, 10);
      const { people, groups } = await glpiPeople(app.db, auth.tenantId);
      const [me] = await app.db.select({ glpiGroupIds: s.users.glpiGroupIds }).from(s.users).where(eq(s.users.id, auth.userId)).limit(1);
      const all = level(auth, 'inicio') === 'total';
      // abertos (qualquer data) + os do período (abertos ou resolvidos nele)
      const fromTs = new Date(new Date(`${from}T00:00:00Z`).getTime() - 86_400_000);
      const base = await app.db.select().from(s.glpiQueueTickets).where(and(eq(s.glpiQueueTickets.tenantId, auth.tenantId), isNull(s.glpiQueueTickets.removedAt),
        or(isNull(s.glpiQueueTickets.status), lt(s.glpiQueueTickets.status, 5), gte(s.glpiQueueTickets.openedAt, fromTs), gte(s.glpiQueueTickets.solvedAt, fromTs))));
      const groupsOf = new Map(people.map((p) => [p.id, p.glpiGroupIds]));
      const myGroups = me?.glpiGroupIds ?? [];
      // pessoa visível para quem não vê tudo: ela mesma ou alguém dos seus grupos
      const seesPerson = (userId: string | null) => all || (!!userId && (userId === auth.userId || (groupsOf.get(userId) ?? []).some((g) => myGroups.includes(g))));
      // setor (Comercial, Marketing, Sucesso do Cliente, Produto): os grupos do GLPI dele
      const sectors = (st.sectors ?? []).filter((x) => x.groupIds.length);
      const sectorGroups = query.sector ? new Set(sectors.find((x) => x.name === query.sector)?.groupIds ?? [-1]) : null;
      const inSector = (gs: number[]) => !sectorGroups || gs.some((g) => sectorGroups.has(g));
      const personInSector = (userId: string | null) => !sectorGroups || (!!userId && inSector(groupsOf.get(userId) ?? []));
      const personOk = (userId: string | null, groupId: number | null = null) =>
        (sectorGroups ? (groupId != null ? sectorGroups.has(groupId) : personInSector(userId)) : true) &&
        (!query.userId || userId === query.userId) && (query.group === undefined || groupId === query.group || (!!userId && (groupsOf.get(userId) ?? []).includes(query.group)))
        && (seesPerson(userId) || (groupId != null && (all || myGroups.includes(groupId))));
      const requested = query.view === 'requisitados';
      const rows = requested
        // Requisitados: chamados abertos por pessoas do Comercial (atendidos por qualquer time)
        ? base.filter((r) => r.requesterUserIds.some((u) => seesPerson(u) && personInSector(u) && (!query.userId || u === query.userId) && (query.group === undefined || (groupsOf.get(u) ?? []).includes(query.group))))
        : base
          .filter((r) => isMonitored(r, groups))
          // quem não vê tudo: os seus e os dos seus grupos
          .filter((r) => all || r.userIds.includes(auth.userId) || r.groupIds.some((g) => myGroups.includes(g)))
          .filter((r) => query.group === undefined || r.groupIds.includes(query.group))
          .filter((r) => inSector(r.groupIds) || r.userIds.some((u) => sectorGroups && personInSector(u)))
          .filter((r) => !query.userId || r.userIds.includes(query.userId));
      const inPeriod = (d: Date | null) => { if (!d) return false; const x = localParts(d, tz).date; return x >= from && x <= to; };
      const enriched = rows.map((r) => {
        const due = ticketDue(r, set, tz);
        const sit = ticketSituation({ ...r, assignedUserIds: r.glpiUserIds }, now, set, tz);
        return { r, due, sit };
      });
      const open = enriched.filter((x) => isOpenStatus(x.r.status));
      const solved = enriched.filter((x) => !isOpenStatus(x.r.status) && inPeriod(x.r.solvedAt ?? x.r.closedAt));
      const soonIn = (x: (typeof open)[number], h: number) => x.due && x.due.getTime() - now.getTime() <= h * H && x.due.getTime() > now.getTime();
      // último aviso de cada chamado
      const ids = open.map((x) => x.r.id);
      const alerts = ids.length ? await app.db.select({ ticketId: s.glpiSlaAlerts.ticketId, stage: s.glpiSlaAlerts.stage, channel: s.glpiSlaAlerts.channel, ok: s.glpiSlaAlerts.ok, sentAt: s.glpiSlaAlerts.sentAt, userName: s.users.name })
        .from(s.glpiSlaAlerts).innerJoin(s.users, eq(s.users.id, s.glpiSlaAlerts.userId)).where(and(eq(s.glpiSlaAlerts.tenantId, auth.tenantId), inArray(s.glpiSlaAlerts.ticketId, ids))).orderBy(desc(s.glpiSlaAlerts.sentAt)) : [];
      const lastAlert = new Map<string, { stage: string; channels: string[]; names: string[]; sentAt: Date }>();
      for (const a of alerts) {
        if (!a.ticketId || !a.ok) continue;
        const cur = lastAlert.get(a.ticketId);
        if (!cur) lastAlert.set(a.ticketId, { stage: a.stage, channels: [a.channel], names: [a.userName], sentAt: a.sentAt });
        else if (cur.stage === a.stage && Math.abs(cur.sentAt.getTime() - a.sentAt.getTime()) < 10 * 60_000) {
          if (!cur.channels.includes(a.channel)) cur.channels.push(a.channel);
          if (!cur.names.includes(a.userName)) cur.names.push(a.userName);
        }
      }
      const order: Record<string, number> = { atrasado: 0, a_vencer: 1, no_prazo: 2, sem_prazo: 3 };
      const cfg = await glpiConfig(app.db, auth.tenantId).catch(() => null);
      // quanto cada chamado vale para a BK (ADR-149): oportunidades vinculadas que a pessoa vê
      const deals = await ticketDeals(app.db, auth, open.map((x) => x.r.glpiId));
      const pending = open.sort((a, b) => (order[a.sit]! - order[b.sit]!) || ((a.due?.getTime() ?? Infinity) - (b.due?.getTime() ?? Infinity))).map((x) => ({
        id: x.r.id, glpiId: x.r.glpiId, title: x.r.title, client: x.r.entityName, groups: x.r.groupNames, situation: x.sit, situationLabel: SITUATION_LABELS[x.sit],
        assignees: x.r.glpiUserNames, unassigned: !x.r.glpiUserIds.length, statusName: x.r.statusName, openedAt: x.r.openedAt, due: x.due, dueText: dueText(x.due, now),
        todo: x.r.takenAt ? 'solucionar' : 'assumir e solucionar', glpiUrl: cfg ? `${cfg.baseUrl}/front/ticket.form.php?id=${x.r.glpiId}` : null,
        lastAlert: lastAlert.get(x.r.id) ?? null, firstResponse: x.r.firstResponseAt ? { at: x.r.firstResponseAt, by: x.r.firstResponseBy } : null,
        deal: (() => { const d = deals.get(x.r.glpiId); return d ? { count: d.count, valueCents: d.valueCents, hidden: d.hidden } : null; })(),
      }));
      // menções às pessoas do Comercial (chamados abertos) e pedidos de aprovação aguardando
      const link = (glpiId: number) => (cfg ? `${cfg.baseUrl}/front/ticket.form.php?id=${glpiId}` : null);
      // menções e aprovações podem acontecer a qualquer momento, em qualquer situação do chamado: sem resposta (de
      // qualquer data) e as respondidas no período; aprovações aguardando, de qualquer data
      const watched = await app.db.select().from(s.glpiQueueTickets).where(and(eq(s.glpiQueueTickets.tenantId, auth.tenantId), isNull(s.glpiQueueTickets.removedAt),
        sql`(jsonb_array_length(${s.glpiQueueTickets.mentions}) > 0 or jsonb_array_length(${s.glpiQueueTickets.approvals}) > 0)`));
      const inPeriodIso = (v: string | null) => !!v && inPeriod(new Date(v));
      // a lista mostra só o que ainda pede ação: menção sem resposta e aprovação aguardando, em chamado aberto
      // (respondidas e chamados fechados saem da lista — pedido do Paulo, 01/01/2027); as respondidas do período seguem na contagem
      const answeredInPeriod = watched.filter(isWatched).flatMap((r) => r.mentions.filter((m) => personOk(m.userId) && m.answeredAt && inPeriodIso(m.at))).length;
      const mentions = watched.filter(isWatched).filter((r) => isOpenStatus(r.status)).flatMap((r) => r.mentions.filter((m) => personOk(m.userId) && !m.answeredAt).map((m) => ({
        id: `${r.id}:${m.userId}`, glpiId: r.glpiId, title: r.title, client: r.entityName, person: m.name, by: m.by, at: m.at, answeredAt: m.answeredAt, statusName: r.statusName, glpiUrl: link(r.glpiId),
      }))).sort((a, b) => Number(!!a.answeredAt) - Number(!!b.answeredAt) || (b.at ?? '').localeCompare(a.at ?? ''));
      const approvals = watched.filter((r) => isOpenStatus(r.status)).flatMap((r) => r.approvals.filter((a) => a.status === 2 && personOk(a.userId, a.groupId)).map((a) => ({
        id: `${r.id}:${a.validationId}`, glpiId: r.glpiId, title: r.title, client: r.entityName, approver: a.name, isGroup: a.groupId != null, requester: a.requester, at: a.at,
        waiting: a.at ? dueText(new Date(a.at), now).replace(/^vence(u)? /, '') : null, statusName: r.statusName, glpiUrl: link(r.glpiId),
      }))).sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
      const sits = (list: typeof enriched) => list.map((x) => x.sit);
      const kpi = {
        open: open.length, ok: open.filter((x) => x.sit === 'no_prazo' || x.sit === 'sem_prazo').length, soon: open.filter((x) => x.sit === 'a_vencer').length,
        soon4h: open.filter((x) => soonIn(x, 4)).length, late: open.filter((x) => x.sit === 'atrasado').length,
        unassigned: open.filter((x) => !x.r.glpiUserIds.length).length,
        serviceLevel: serviceLevel(sits(solved)), solved: solved.length, solvedLate: solved.filter((x) => x.sit === 'resolvido_fora').length,
        // 1º atendimento: da abertura até a primeira mensagem de alguém do Comercial ligado ao GLPI
        firstResponseMin: (() => { const xs = enriched.filter((x) => x.r.firstResponseAt && inPeriod(x.r.openedAt)).map((x) => (x.r.firstResponseAt!.getTime() - x.r.openedAt.getTime()) / 60_000).filter((m) => m >= 0); return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null; })(),
        firstResponseCount: enriched.filter((x) => x.r.firstResponseAt && inPeriod(x.r.openedAt)).length,
        mentionsOpen: mentions.length, mentions: mentions.length + answeredInPeriod, approvalsPending: approvals.length,
        oldestLate: (() => { const l = open.filter((x) => x.sit === 'atrasado').sort((a, b) => a.due!.getTime() - b.due!.getTime())[0]; return l ? { glpiId: l.r.glpiId, dueText: dueText(l.due, now), unassigned: !l.r.glpiUserIds.length, group: l.r.groupNames.join(', ') } : null; })(),
      };
      // volume por dia (abertos e resolvidos no período)
      const days: { date: string; opened: number; solved: number; solvedLate: number }[] = [];
      for (let d = new Date(`${from}T12:00:00Z`); d.toISOString().slice(0, 10) <= to && days.length < 92; d = new Date(d.getTime() + 86_400_000)) days.push({ date: d.toISOString().slice(0, 10), opened: 0, solved: 0, solvedLate: 0 });
      const byDate = new Map(days.map((d) => [d.date, d]));
      for (const x of enriched) {
        const o = byDate.get(localParts(x.r.openedAt, tz).date); if (o) o.opened++;
        const sd = x.r.solvedAt ?? x.r.closedAt;
        if (!isOpenStatus(x.r.status) && sd) { const v = byDate.get(localParts(sd, tz).date); if (v) { v.solved++; if (x.sit === 'resolvido_fora') v.solvedLate++; } }
      }
      // hora a hora (dia da semana × hora da abertura) no período
      const heat = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
      for (const x of enriched) if (inPeriod(x.r.openedAt)) { const p = localParts(x.r.openedAt, tz); heat[p.weekday]![p.hour]!++; }
      // por grupo e pessoa
      const line = (list: typeof enriched) => {
        const o = list.filter((x) => isOpenStatus(x.r.status));
        const sv = list.filter((x) => !isOpenStatus(x.r.status) && inPeriod(x.r.solvedAt ?? x.r.closedAt));
        return { open: o.length, ok: o.filter((x) => x.sit === 'no_prazo' || x.sit === 'sem_prazo').length, soon: o.filter((x) => x.sit === 'a_vencer').length, late: o.filter((x) => x.sit === 'atrasado').length, solved: sv.length, serviceLevel: serviceLevel(sits(sv)) };
      };
      const byGroup = [...groups].filter(([g]) => (query.group === undefined || g === query.group) && (!sectorGroups || sectorGroups.has(g))).map(([g, name]) => {
        const list = enriched.filter((x) => x.r.groupIds.includes(g));
        const ppl = people.filter((p) => p.glpiGroupIds.includes(g)).map((p) => ({ userId: p.id, name: p.name, ...line(list.filter((x) => x.r.userIds.includes(p.id))) }));
        const noOwner = list.filter((x) => !x.r.glpiUserIds.length);
        return { groupId: g, name, ...line(list), people: [...ppl.filter((p) => p.open || p.solved), ...(noOwner.length ? [{ userId: null, name: 'Sem responsável', ...line(noOwner) }] : [])] };
      }).filter((g) => !requested && (all || me?.glpiGroupIds.includes(g.groupId)));
      // visão geral por setor (no mesmo painel): uma linha por setor
      const bySector = requested ? [] : sectors.filter((x) => !query.sector || x.name === query.sector).map((x) => {
        const set = new Set(x.groupIds);
        return { name: x.name, ...line(enriched.filter((e) => e.r.groupIds.some((g) => set.has(g)))) };
      });
      return {
        configured: { enabled: st.enabled, glpi: !!cfg, people: people.length, groups: groups.size }, lastSyncAt: st.lastSyncAt, lastError: st.lastError, bySector,
        period: { from, to }, view: query.view, sla: { source: set.slaSource, solveHours: set.solveHours, ownHours: set.ownHours, businessHoursOnly: set.businessHoursOnly, goalPct: set.goalPct },
        kpi, pending, mentions, approvals, days, heat, byGroup,
        filters: { sectors: sectors.map((x) => x.name), groups: [...groups].map(([id, name]) => ({ id, name })).filter((g) => all || me?.glpiGroupIds.includes(g.id)), people: (all ? people : people.filter((p) => p.glpiGroupIds.some((g) => me?.glpiGroupIds.includes(g)))).map((p) => ({ id: p.id, name: p.name })) },
        canConfigure: level(auth, 'configuracoes') === 'total',
      };
    },
  }),

  defineRoute({
    method: 'POST', url: '/dados-planejados/tick', summary: 'Lê o GLPI e manda os avisos que venceram (no máximo a cada 4 minutos por empresa; chamado pela tela aberta)', tag: 'Dados Planejados', anyAuthenticated: true,
    handler: async ({ app, auth }) => {
      const r = await runGlpiSla(app.db, app.config, auth.tenantId);
      return { ran: !('skipped' in r) };
    },
  }),

  defineRoute({
    method: 'GET', url: '/admin/dados-planejados', summary: 'Configuração dos Dados Planejados: SLA universal, régua de avisos, líderes dos grupos e gestão', tag: 'Dados Planejados', ...ADMIN,
    handler: async ({ app, auth }) => {
      const st = await slaSettingsRow(app.db, auth.tenantId);
      const { people, groups } = await glpiPeople(app.db, auth.tenantId);
      const recent = await app.db.select({ stage: s.glpiSlaAlerts.stage, channel: s.glpiSlaAlerts.channel, ok: s.glpiSlaAlerts.ok, error: s.glpiSlaAlerts.error, sentAt: s.glpiSlaAlerts.sentAt, alertKey: s.glpiSlaAlerts.alertKey, userName: s.users.name })
        .from(s.glpiSlaAlerts).innerJoin(s.users, eq(s.users.id, s.glpiSlaAlerts.userId)).where(eq(s.glpiSlaAlerts.tenantId, auth.tenantId)).orderBy(desc(s.glpiSlaAlerts.sentAt)).limit(30);
      return {
        enabled: st.enabled, rootEntityId: st.rootEntityId, managerIds: st.managerIds, groupLeaders: st.groupLeaders, settings: settingsOf(st), defaults: DEFAULT_SLA_SETTINGS,
        sectors: st.sectors?.length ? st.sectors : ['Comercial', 'Marketing', 'Sucesso do Cliente', 'Produto'].map((name) => ({ name, groupIds: [] as number[], groupNames: [] as string[] })),
        groups: [...groups].map(([id, name]) => ({ id, name, members: people.filter((p) => p.glpiGroupIds.includes(id)).map((p) => p.name) })),
        people: people.map((p) => ({ id: p.id, name: p.name, hasPhone: !!p.phone })), lastSyncAt: st.lastSyncAt, lastRunAt: st.lastRunAt, lastError: st.lastError, recent,
      };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/dados-planejados', summary: 'Salva a configuração dos Dados Planejados', tag: 'Dados Planejados', ...ADMIN, body: SettingsBody,
    handler: async ({ app, auth, body, req }) => {
      if (body.settings.businessEnd <= body.settings.businessStart) throw new AppError(422, 'Horário inválido', 'O fim do horário comercial precisa ser depois do início.');
      const ids = [...new Set([...body.managerIds, ...Object.values(body.groupLeaders).flat()])];
      if (ids.length) {
        const ok = await app.db.select({ id: s.users.id }).from(s.users).where(and(eq(s.users.tenantId, auth.tenantId), inArray(s.users.id, ids)));
        if (ok.length !== ids.length) throw new AppError(422, 'Pessoa inválida', 'Escolha pessoas da empresa.');
      }
      const st = await slaSettingsRow(app.db, auth.tenantId);
      const policy = body.settings.notifications ?? settingsOf(st).notifications!;
      if ((body.settings.email && policy.email.digest || body.settings.whatsapp && policy.whatsapp.digest) && (body.settings.digestHour < policy.start || body.settings.digestHour >= policy.end))
        throw new AppError(422, 'Horário inválido', 'O resumo diário precisa estar dentro da janela dos avisos.');
      await app.db.update(s.glpiSlaSettings).set({ enabled: body.enabled, rootEntityId: body.rootEntityId, managerIds: body.managerIds, groupLeaders: body.groupLeaders, settings: { ...settingsOf(st), ...body.settings }, ...(body.sectors ? { sectors: body.sectors } : {}), updatedBy: auth.userId, updatedAt: new Date() })
        .where(eq(s.glpiSlaSettings.tenantId, auth.tenantId));
      await audit(app.db, req, { action: 'dados_planejados.config', entityType: 'tenant', entityId: auth.tenantId, metadata: { enabled: body.enabled, sla: body.settings.slaSource, solveHours: body.settings.solveHours } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/admin/dados-planejados/run', summary: 'Lê o GLPI e confere os avisos agora', tag: 'Dados Planejados', ...ADMIN,
    // releitura completa (45 dias): pega o que uma leitura incremental anterior possa ter deixado de fora
    handler: async ({ app, auth }) => runGlpiSla(app.db, app.config, auth.tenantId, { force: true, full: true }),
  }),
  defineRoute({
    method: 'GET', url: '/admin/glpi/users', summary: 'Usuários do GLPI (para o cadastro de usuários)', tag: 'Dados Planejados', ...ADMIN, query: z.object({ q: z.string().max(80).optional() }),
    handler: async ({ app, auth, query }) => {
      // quem já aparece nos chamados lidos (atribuído na equipe): não depende de permissão para listar usuários no GLPI
      const term = (query.q ?? '').trim().toLowerCase();
      const seen = term ? (await app.db.execute<{ id: number; name: string }>(sql`select distinct u.id, u.name from glpi_queue_tickets t, unnest(t.glpi_user_ids, t.glpi_user_names) as u(id, name)
        where t.tenant_id = ${auth.tenantId} and (lower(u.name) like ${'%' + term + '%'} or u.id::text = ${term}) limit 20`)).rows : [];
      const st = await slaSettingsRow(app.db, auth.tenantId);
      let items: { id: number; name: string }[] = [], error: Error | null = null;
      try { items = await glpiUsers(await glpiConfig(app.db, auth.tenantId), query.q, st.rootEntityId); } catch (e) { error = e as Error; }
      for (const u of seen) if (!items.some((x) => x.id === Number(u.id))) items.push({ id: Number(u.id), name: `${u.name} (visto nos chamados)` });
      if (!items.length && error) throw glpiHttp(error);
      return { items, warning: error?.message ?? null };
    },
  }),
  defineRoute({
    method: 'GET', url: '/admin/glpi/groups', summary: 'Grupos do GLPI (para o cadastro de usuários)', tag: 'Dados Planejados', ...ADMIN, query: z.object({ q: z.string().max(80).optional() }),
    handler: async ({ app, auth, query }) => { try { return { items: (await glpiGroups(await glpiConfig(app.db, auth.tenantId), query.q)).map((g) => ({ id: g.id, name: g.completename ?? g.name })) }; } catch (e) { throw glpiHttp(e); } },
  }),
  defineRoute({
    method: 'GET', url: '/cron/glpi-sla', summary: 'Rotina dos Dados Planejados para um agendador externo (a cada 5 min). Exige Authorization: Bearer CRON_SECRET.', tag: 'Dados Planejados', public: true,
    handler: async ({ app, req }) => {
      const secret = app.config.cronSecret;
      if (!secret) throw new AppError(503, 'Agendamento desligado', 'Defina CRON_SECRET.');
      const given = Buffer.from(String(req.headers.authorization ?? ''));
      const expected = Buffer.from(`Bearer ${secret}`);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw unauthorized();
      // aproveita a rotina frequente para escalar aprovações paradas há 24h (fluxo padrão)
      const approvalEscalations = await runApprovalEscalations(app).catch(() => 0);
      const glpi = await runGlpiSlaAll(app.db, app.config);
      // jornadas de objetos: fila de eventos e gatilhos por tempo (parado, vencendo, atrasada, SLA estourado)
      const objectJourneys = await runObjectJourneyRoutine(app.db, app.config).catch((e) => ({ error: (e as Error).message }));
      // modelos de WhatsApp por nível: escalonamento dos avisos com prazo
      const waEscalations = await runWaEscalationsAll(app.db, app.config).catch((e) => ({ error: (e as Error).message }));
      // chamados das entidades do GLPI vinculadas às contas e contratos (Sucesso do Cliente)
      const glpiEntities = await syncLinkedEntitiesAll(app.db).catch((e) => ({ error: (e as Error).message }));
      return { ...glpi, approvalEscalations, objectJourneys, waEscalations, glpiEntities };
    },
  }),
];
