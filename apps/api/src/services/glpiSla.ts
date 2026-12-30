/**
 * Dados Planejados: lê do GLPI os chamados atribuídos aos grupos e às pessoas do Comercial (mapeados no cadastro de
 * usuários), calcula prazo e nível de serviço pelo SLA configurado e manda os avisos por e-mail e WhatsApp.
 *
 * Leitura (API de alto nível do GLPI 11): GET /Assistance/Ticket com filtro RSQL em date_mod, paginado por start/limit,
 * na entidade raiz configurada com as subentidades (GLPI-Entity + GLPI-Entity-Recursive). A equipe do chamado vem no
 * campo `team` ([{ type: 'User'|'Group', id, name, role }]); quando a lista não traz, lê /Assistance/Ticket/{id}/TeamMember.
 * Prazos do GLPI: resolution_date (solucionar; sem ele, internal_resolution_date) e take_into_account_date (assumido em).
 *
 * Validação real pendente: conferido contra o GLPI simulado dos testes; os nomes de campo seguem o esquema público da API.
 */
import { and, desc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import {
  ALERT_STAGE_LABELS, DEFAULT_SLA_SETTINGS, GLPI_WA_DETAILS_MAX, dueText, glpiContentText, glpiWaDetails, glpiStatusLabel, localParts, slaOutboundChannels, ticketDue,
  type AlertStage, type SlaSettings,
} from '@isp/domain';
import type { Config } from '../config';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { GlpiError, glpiCall, glpiConfig, glpiDate, type GlpiCfg } from './glpi';
import { brandMailHtml, emailLink, emailMetrics } from './emailBrand';
import { sendAlert, smtpConfig } from './email';
import { emailTemplateOf, renderTemplate } from '@isp/shared';
import { getActiveInstruction } from './instructions';
import { publicLink } from './alerts';
import { zapiCfg } from './contractNotify';
import { sendZapiText, waPhone } from './whatsapp';
import { notificationAllowed, SUPPRESSED_TEXT } from './notificationGate';

type Row = typeof s.glpiQueueTickets.$inferSelect;
type Ref = { id?: number; name?: string | null; completename?: string | null } | number | null | undefined;
type HlTeam = { type?: string; itemtype?: string; id?: number; items_id?: number; name?: string | null; role?: string | number }[];
type HlTicket = {
  id: number; name?: string; status?: Ref; entity?: Ref; category?: Ref; priority?: Ref; user_recipient?: Ref;
  date?: string | null; date_creation?: string | null; date_mod?: string | null; date_solve?: string | null; date_close?: string | null;
  resolution_date?: string | null; internal_resolution_date?: string | null; take_into_account_date?: string | null; time_to_own?: string | null;
  team?: HlTeam; content?: string | null;
};
type HlTimeline = { type?: string; item?: Record<string, unknown> }[];
type Mention = Row['mentions'][number];
type Approval = Row['approvals'][number];

const refId = (r: Ref) => (typeof r === 'number' ? r : r?.id ?? null);
const refName = (r: Ref) => (typeof r === 'object' && r ? r.completename ?? r.name ?? null : null);

export async function slaSettingsRow(db: DbOrTx, tenantId: string) {
  const [r] = await db.select().from(s.glpiSlaSettings).where(eq(s.glpiSlaSettings.tenantId, tenantId)).limit(1);
  if (r) return r;
  const [created] = await db.insert(s.glpiSlaSettings).values({ tenantId }).onConflictDoNothing().returning();
  return created ?? (await db.select().from(s.glpiSlaSettings).where(eq(s.glpiSlaSettings.tenantId, tenantId)).limit(1))[0]!;
}
export const settingsOf = (r: { settings: Record<string, unknown> }): SlaSettings => ({ ...DEFAULT_SLA_SETTINGS, ...(r.settings as Partial<SlaSettings>) });

/** Quem do RevOps está ligado ao GLPI: usuário e grupos. Os grupos monitorados são os grupos dessas pessoas. */
export async function glpiPeople(db: DbOrTx, tenantId: string) {
  const people = await db.select({ id: s.users.id, name: s.users.name, email: s.users.email, phone: s.users.phone, glpiUserId: s.users.glpiUserId, glpiGroupIds: s.users.glpiGroupIds, glpiGroupNames: s.users.glpiGroupNames })
    .from(s.users).where(and(eq(s.users.tenantId, tenantId), eq(s.users.active, true)));
  const mapped = people.filter((p) => p.glpiUserId || p.glpiGroupIds.length);
  const groups = new Map<number, string>();
  // grupos dos setores configurados entram no monitoramento mesmo sem ninguém ligado a eles no cadastro
  const [st] = await db.select({ sectors: s.glpiSlaSettings.sectors }).from(s.glpiSlaSettings).where(eq(s.glpiSlaSettings.tenantId, tenantId)).limit(1);
  for (const sec of st?.sectors ?? []) sec.groupIds.forEach((g, i) => groups.set(g, sec.groupNames[i] ?? `Grupo ${g}`));
  for (const p of mapped) p.glpiGroupIds.forEach((g, i) => { if (!groups.has(g)) groups.set(g, p.glpiGroupNames[i] ?? `Grupo ${g}`); });
  return { people: mapped, all: people, groups, userIds: new Set(mapped.map((p) => p.glpiUserId).filter((x): x is number => !!x)) };
}

function teamOf(t: HlTeam | undefined) {
  const assigned = (t ?? []).filter((m) => m.role === 'assigned' || m.role === 2 || m.role === '2');
  const kind = (m: HlTeam[number]) => (m.type ?? m.itemtype ?? '').toLowerCase();
  const pick = (k: string) => assigned.filter((m) => kind(m) === k).map((m) => ({ id: Number(m.id ?? m.items_id), name: m.name ?? null })).filter((m) => Number.isFinite(m.id));
  return { groups: pick('group'), users: pick('user') };
}

/** Quem abriu o chamado (requerentes): a mensagem deles não conta como 1º atendimento. */
function requestersOf(t: HlTeam | undefined) {
  return new Set((t ?? []).filter((m) => (m.role === 'requester' || m.role === 1 || m.role === '1') && (m.type ?? m.itemtype ?? '').toLowerCase() === 'user').map((m) => Number(m.id ?? m.items_id)));
}

/** Desfaz as entidades HTML (nomeadas e numéricas). O GLPI guarda o texto rico escapado (&#60;span&#62;, &lt;span&gt;),
 * às vezes duas vezes (&amp;lt;): repete até estabilizar. */
export function decodeGlpiHtml(html: string): string {
  const named: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', nbsp: ' ' };
  let cur = html;
  for (let i = 0; i < 3; i++) {
    const next = cur.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code: string) => {
      if (code[0] === '#') { const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1)); return Number.isFinite(n) ? String.fromCodePoint(n) : all; }
      return named[code.toLowerCase()] ?? all;
    });
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

/** Usuários citados (@) num texto rico do GLPI: <span data-user-mention="true" data-user-id="N">@Nome</span>, com o
 * nome que aparece (@Nome): serve para achar quem está no cadastro sem o usuário do GLPI ligado. */
export function mentionedGlpiUsers(html: string | null | undefined): { id: number; name: string | null }[] {
  if (!html) return [];
  const src = decodeGlpiHtml(html);
  const out = new Map<number, string | null>();
  for (const m of src.matchAll(/<[^>]*data-user-mention[^>]*>([^<]*)/gi)) {
    const id = m[0].match(/data-user-id\s*=\s*["']?(\d+)/i);
    if (id) out.set(Number(id[1]), (m[1] ?? '').replace(/^@/, '').trim() || null);
  }
  return [...out].map(([id, name]) => ({ id, name }));
}

export function mentionedGlpiIds(html: string | null | undefined): number[] {
  return mentionedGlpiUsers(html).map((m) => m.id);
}

type People = { byGlpiUser: Map<number, string>; names: Map<string, string>; groups: Map<number, string>; byName?: Map<string, string> };
const normName = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Chave do nome sem depender da ordem: o GLPI pode mostrar "Sobrenome Nome" (formato de nomes da instalação). */
const nameKey = (v: string) => normName(v).split(' ').filter(Boolean).sort().join(' ');
/** Acha a pessoa pelo nome da menção: nome igual (em qualquer ordem) ou, se só uma pessoa bater, todas as palavras da
 * menção dentro do nome do cadastro ("@Ana Souza" → "Ana Paula Souza"). */
function personByName(name: string, byName: Map<string, string> | undefined): string | undefined {
  if (!byName || !name) return undefined;
  const k = nameKey(name);
  if (!k) return undefined;
  const exact = byName.get(k);
  if (exact) return exact;
  const words = k.split(' ');
  const hits = new Set<string>();
  for (const [key, id] of byName) { const ks = new Set(key.split(' ')); if (words.every((w) => ks.has(w))) hits.add(id); }
  return hits.size === 1 ? [...hits][0] : undefined;
}
/**
 * Fatos da linha do tempo para o Comercial: 1º atendimento (primeira mensagem de uma pessoa ligada, que não seja
 * requerente), menções às pessoas ligadas (a mais recente de cada uma, e se ela respondeu depois) e pedidos de
 * aprovação para pessoas ou grupos monitorados. Datas no formato do GLPI, interpretadas no fuso da empresa.
 */
export function timelineFacts(t: { content?: string | null; openedAt: Date; requesterName?: string | null }, timeline: HlTimeline, requesters: Set<number>, p: People, tz: string) {
  const msgs: { author: number | null; authorName: string | null; at: Date | null; content: string }[] = [];
  const approvals: Approval[] = [];
  for (const row of timeline) {
    const it = row.item ?? {};
    if (row.type === 'Validation') {
      const type = String(it.requested_approver_type ?? it.itemtype_target ?? 'User').toLowerCase();
      const target = Number(it.requested_approver_id ?? it.items_id_target ?? refId(it.approver as Ref) ?? NaN);
      const userId = type === 'user' ? p.byGlpiUser.get(target) ?? null : null;
      const groupId = type === 'group' && p.groups.has(target) ? target : null;
      if (!userId && groupId == null) continue;
      const status = Number(typeof it.status === 'object' && it.status ? (it.status as { id?: number }).id : it.status) || 2;
      approvals.push({
        validationId: Number(it.id), userId, groupId, name: userId ? p.names.get(userId) ?? 'Pessoa' : p.groups.get(groupId!) ?? `Grupo ${groupId}`,
        requester: refName(it.requester as Ref) ?? refName(it.user as Ref), at: glpiDate((it.submission_date ?? it.date_creation ?? null) as string | null, tz)?.toISOString() ?? null, status,
        decidedAt: status === 3 || status === 4 ? glpiDate((it.approval_date ?? it.date_mod ?? null) as string | null, tz)?.toISOString() ?? null : null,
      });
      continue;
    }
    if (row.type !== 'Followup' && row.type !== 'Task' && row.type !== 'Solution') continue;
    const author = refId((it.user ?? it.users_id) as Ref);
    msgs.push({ author: author == null ? null : Number(author), authorName: refName(it.user as Ref), at: glpiDate((it.date ?? it.date_creation ?? null) as string | null, tz), content: String(it.content ?? '') });
  }
  msgs.sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
  const first = msgs.find((m) => m.author != null && p.byGlpiUser.has(m.author) && !requesters.has(m.author));
  // menções: a descrição (do requerente, na abertura) e cada mensagem; fica a mais recente de cada pessoa
  const byUser = new Map<string, Mention>();
  const unmatched = new Map<number, string | null>();
  const sources = [{ author: null as number | null, authorName: t.requesterName ?? null, at: t.openedAt as Date | null, content: t.content ?? '' }, ...msgs];
  for (const m of sources) for (const { id: g, name } of mentionedGlpiUsers(m.content)) {
    // pessoa ligada pelo usuário do GLPI; sem ele (só pelos grupos), pelo nome que aparece na menção
    const userId = p.byGlpiUser.get(g) ?? (name ? personByName(name, p.byName) : undefined);
    if (!userId) { unmatched.set(g, name); continue; }
    if (m.author === g) continue;
    const answered = msgs.find((x) => x.author === g && m.at && x.at && x.at.getTime() > m.at.getTime());
    byUser.set(userId, { userId, name: p.names.get(userId) ?? 'Pessoa', by: m.authorName, at: m.at?.toISOString() ?? null, answeredAt: answered?.at?.toISOString() ?? null });
  }
  return {
    firstResponseAt: first?.at ?? null, firstResponseBy: first ? p.names.get(p.byGlpiUser.get(first.author!)!) ?? first.authorName : null,
    mentions: [...byUser.values()], approvals, unmatched: [...unmatched].map(([id, name]) => ({ id, name })),
  };
}

export const glpiTs = (d: Date, tz: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
};

/** Lê do GLPI o que mudou desde a última leitura e grava os chamados dos grupos e pessoas mapeados. */
export async function syncGlpiQueue(db: DbOrTx, tenantId: string, now = new Date(), opts: { full?: boolean } = {}) {
  const st = await slaSettingsRow(db, tenantId);
  const cfg = await glpiConfig(db, tenantId);
  const [tn] = await db.select({ tz: s.tenants.timezone }).from(s.tenants).where(eq(s.tenants.id, tenantId)).limit(1);
  const tz = tn?.tz ?? 'America/Sao_Paulo';
  const { people, all, groups, userIds } = await glpiPeople(db, tenantId);
  if (!people.length) return { read: 0, stored: 0, note: 'Ninguém ligado ao GLPI no cadastro de usuários.' };
  const byGlpiUser = new Map(people.filter((p) => p.glpiUserId).map((p) => [p.glpiUserId!, p.id]));
  // margem de 10 min sobre a última leitura; na primeira (ou numa releitura completa), os últimos 45 dias
  const since = st.lastSyncAt && !opts.full ? new Date(st.lastSyncAt.getTime() - 10 * 60_000) : new Date(now.getTime() - 45 * 86_400_000);
  const filter = `date_mod=ge="${glpiTs(since, tz)}"`;
  let read = 0, stored = 0;
  const limit = 100;
  // a raiz com as filhas (GLPI-Entity-Recursive) e, além dela, cada entidade visível: se o perfil da integração não
  // tiver direito recursivo, o GLPI ignora o pedido recursivo e os chamados das subentidades ficariam de fora
  let entities: { id: number; name: string }[] = [];
  try {
    const list = await glpiCall<{ id: number; name?: string; completename?: string }[]>(cfg, 'GET', '/Administration/Entity', { query: { limit: 200 }, entityId: st.rootEntityId, recursive: true });
    entities = (Array.isArray(list) ? list : []).filter((e) => Number.isFinite(Number(e.id)) && Number(e.id) !== st.rootEntityId).slice(0, 50).map((e) => ({ id: Number(e.id), name: e.completename ?? e.name ?? `Entidade ${e.id}` }));
  } catch { /* sem leitura das entidades: fica a raiz recursiva */ }
  const scopes = [{ entityId: st.rootEntityId, recursive: true }, ...entities.map((e) => ({ entityId: e.id, recursive: false }))];
  const seen = new Set<number>();
  let timelineReads = 0;
  // pelo nome: qualquer pessoa ativa sem usuário do GLPI ligado (também quem não está em grupo nenhum)
  const ppl: People = { byGlpiUser, names: new Map(all.map((p) => [p.id, p.name])), groups, byName: new Map(all.filter((p) => !p.glpiUserId).map((p) => [nameKey(p.name), p.id])) };
  let mentionsFound = 0;
  const unlinked = new Map<number, string | null>();
  const seenEntities = new Map<string, number>();
  for (const scope of scopes) for (let page = 0, start = 0; page < 30; page++, start += limit) {
    let list: HlTicket[];
    // a raiz é obrigatória (erro sobe); uma subentidade sem permissão só fica de fora
    try { list = await glpiCall<HlTicket[]>(cfg, 'GET', '/Assistance/Ticket', { query: { filter, limit, start, sort: 'date_mod' }, ...scope }); }
    catch (e) { if (scope.recursive) throw e; break; }
    const items = Array.isArray(list) ? list : [];
    for (const t of items) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      read++;
      const en = refName(t.entity) ?? 'Entidade ' + (refId(t.entity) ?? '?');
      seenEntities.set(en, (seenEntities.get(en) ?? 0) + 1);
      let team = t.team;
      if (!team) {
        try { team = await glpiCall<HlTeam>(cfg, 'GET', `/Assistance/Ticket/${t.id}/TeamMember`, { entityId: refId(t.entity) ?? st.rootEntityId }); } catch { team = []; }
      }
      const { groups: gs, users: us } = teamOf(team);
      const assigned = gs.some((g) => groups.has(g.id)) || us.some((u) => userIds.has(u.id));
      const [existing] = await db.select({ id: s.glpiQueueTickets.id }).from(s.glpiQueueTickets).where(and(eq(s.glpiQueueTickets.tenantId, tenantId), eq(s.glpiQueueTickets.glpiId, t.id))).limit(1);
      const status = refId(t.status);
      const openedAt = glpiDate(t.date ?? t.date_creation, tz) ?? now;
      // requerentes que são do Comercial (visão "Requisitados")
      const reqGlpi = requestersOf(team);
      const requesterUserIds = [...reqGlpi].map((g) => byGlpiUser.get(g)).filter((x): x is string => !!x);
      // linha do tempo: 1º atendimento, menções e aprovações. As menções podem vir a qualquer momento, em qualquer
      // situação do chamado: lê a de todo chamado alterado (no máximo 300 por leitura)
      let facts: ReturnType<typeof timelineFacts> | null = null;
      if (timelineReads < 300) {
        timelineReads++;
        try {
          const tl = await glpiCall<HlTimeline>(cfg, 'GET', `/Assistance/Ticket/${t.id}/Timeline`, { entityId: refId(t.entity) ?? st.rootEntityId });
          facts = timelineFacts({ content: t.content, openedAt, requesterName: refName(t.user_recipient) }, Array.isArray(tl) ? tl : [], reqGlpi, ppl, tz);
        } catch { /* sem a linha do tempo: mantém o que já estava gravado */ }
        if (facts) { mentionsFound += facts.mentions.length; for (const u of facts.unmatched) unlinked.set(u.id, u.name); }
      }
      const watched = !!facts && (facts.mentions.length > 0 || facts.approvals.length > 0);
      if (!assigned && !watched && !requesterUserIds.length && !existing) continue;
      const values = {
        tenantId, glpiId: t.id, entityId: refId(t.entity), entityName: refName(t.entity), title: (t.name ?? `Chamado ${t.id}`).slice(0, 300),
        categoryName: refName(t.category), content: glpiContentText(t.content) || null, requesterName: refName(t.user_recipient), status, statusName: refName(t.status) ?? glpiStatusLabel(status), priority: refId(t.priority),
        openedAt,
        dueSolveAt: glpiDate(t.resolution_date ?? t.internal_resolution_date, tz), dueOwnAt: glpiDate(t.time_to_own, tz), takenAt: glpiDate(t.take_into_account_date, tz),
        solvedAt: glpiDate(t.date_solve, tz) ?? (status && status >= 5 ? glpiDate(t.date_close, tz) : null), closedAt: glpiDate(t.date_close, tz),
        // a equipe atribuída inteira (também de outros times, para a visão Requisitados). O monitoramento do Comercial
        // (painel Atribuídos e avisos) olha só os grupos monitorados e as pessoas ligadas: reatribuído para fora, sai
        groupIds: gs.map((g) => g.id), groupNames: gs.map((g) => g.name ?? groups.get(g.id) ?? `Grupo ${g.id}`),
        glpiUserIds: us.map((u) => u.id), glpiUserNames: us.map((u) => u.name ?? `Usuário ${u.id}`),
        userIds: us.map((u) => byGlpiUser.get(u.id)).filter((x): x is string => !!x), requesterUserIds,
        ...(facts ? {
          firstResponseAt: facts.firstResponseAt, firstResponseBy: facts.firstResponseBy, mentions: facts.mentions, approvals: facts.approvals,
          relatedUserIds: [...new Set([...facts.mentions.map((m) => m.userId), ...facts.approvals.map((a) => a.userId).filter((x): x is string => !!x)])],
        } : {}),
        glpiUpdatedAt: t.date_mod ?? null, lastSyncAt: now, removedAt: null, removedReason: null,
      };
      const { tenantId: _t, glpiId: _g, ...upd } = values;
      await db.insert(s.glpiQueueTickets).values(values).onConflictDoUpdate({ target: [s.glpiQueueTickets.tenantId, s.glpiQueueTickets.glpiId], set: upd });
      stored++;
    }
    if (items.length < limit) break;
  }
  // releitura completa: confere no GLPI cada chamado da cópia local que esta leitura não trouxe. O que a integração
  // atual não enxerga (404 ou 403: de outra instância ou de outro usuário de integração) sai da lista e dos avisos.
  // Erro de rede ou do servidor não remove nada.
  let removed = 0;
  if (opts.full) {
    const local = await db.select({ id: s.glpiQueueTickets.id, glpiId: s.glpiQueueTickets.glpiId, entityId: s.glpiQueueTickets.entityId, title: s.glpiQueueTickets.title }).from(s.glpiQueueTickets)
      .where(and(eq(s.glpiQueueTickets.tenantId, tenantId), isNull(s.glpiQueueTickets.removedAt))).orderBy(desc(s.glpiQueueTickets.lastSyncAt)).limit(2000);
    let checks = 0;
    for (const r of local) {
      if (seen.has(r.glpiId) || checks >= 300) continue;
      checks++;
      try {
        const t = await glpiCall<HlTicket>(cfg, 'GET', `/Assistance/Ticket/${r.glpiId}`, { entityId: r.entityId ?? st.rootEntityId });
        // mesmo número, outro chamado (outra instalação do GLPI): sai, sem copiar nada dele
        const name = (t?.name ?? `Chamado ${r.glpiId}`).slice(0, 300);
        if (name !== r.title) { await db.update(s.glpiQueueTickets).set({ removedAt: now, removedReason: 'No GLPI da integração atual este número é de outro chamado' }).where(eq(s.glpiQueueTickets.id, r.id)); removed++; continue; }
        const status = refId(t?.status);
        if (status != null) await db.update(s.glpiQueueTickets).set({ status, statusName: refName(t.status) ?? glpiStatusLabel(status), solvedAt: glpiDate(t.date_solve, tz) ?? (status >= 5 ? glpiDate(t.date_close, tz) : null), closedAt: glpiDate(t.date_close, tz), lastSyncAt: now }).where(eq(s.glpiQueueTickets.id, r.id));
      } catch (e) {
        const code = e instanceof GlpiError ? e.glpiStatus : null;
        if (code === 404 || code === 403) {
          await db.update(s.glpiQueueTickets).set({ removedAt: now, removedReason: code === 404 ? 'Não existe no GLPI da integração atual' : 'A integração atual não tem acesso a este chamado' }).where(eq(s.glpiQueueTickets.id, r.id));
          removed++;
        }
      }
    }
  }
  await db.update(s.glpiSlaSettings).set({ lastSyncAt: now, lastError: null }).where(eq(s.glpiSlaSettings.tenantId, tenantId));
  return { read, stored, removed, entitiesRead: scopes.length, entities: [...seenEntities].map(([name, count]) => ({ name, count })), mentionsFound, unlinkedMentions: [...unlinked].slice(0, 20).map(([id, name]) => ({ id, name })) };
}

// ------------------------------------------------------------------ avisos

type Person = { id: string; name: string; email: string; phone: string | null };
const glpiLink = (cfg: GlpiCfg | null, id: number) => (cfg ? `${cfg.baseUrl}/front/ticket.form.php?id=${id}` : null);
const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmtWhen = (d: Date | null, tz: string) => (d ? new Intl.DateTimeFormat('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d) : 'sem prazo');

const STAGE_COLOR: Record<AlertStage, string> = { chegou: '#2F5986', sem_dono: '#C62828', vence: '#B7791F', venceu: '#C62828', escalado: '#2D3339', mencao: '#2F5986' };

/** Até quantos caracteres da descrição vão no WhatsApp do chamado novo (o resto fica no link do GLPI). */
export const WA_DETAILS_MAX = GLPI_WA_DETAILS_MAX;
/** Bloco "Detalhes" do WhatsApp: quem abriu e a descrição do chamado, cortada em WA_DETAILS_MAX. */
export function waDetails(content: string | null | undefined, requester?: string | null) {
  const t = (content ?? '').trim();
  if (!t && !requester) return '';
  const body = glpiWaDetails(t);
  return `\n\n*Detalhes*${requester ? `\nAberto por: ${requester}` : ''}${body ? `\n${body}` : ''}`;
}

/** Texto do modelo em parágrafos (linha em branco separa), sem HTML de quem edita. */
const paragraphs = (t: string) => t.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');

/** Texto do aviso: quem, o quê e até quando. */
export function alertMessage(stage: AlertStage, r: Row, who: { forName: string; isAssignee: boolean; mentionBy?: string | null }, due: Date | null, now: Date, tz: string, links: { glpi: string | null; revops: string }, tpl?: { assunto: string; corpo: string; empresa: string }) {
  const resp = r.glpiUserNames.length ? r.glpiUserNames.join(', ') : 'ninguém assumiu';
  const head = {
    chegou: 'Novo chamado para o seu grupo',
    sem_dono: 'Chamado sem responsável',
    vence: `Vence ${dueText(due, now).replace('vence ', '')}`,
    venceu: `ATRASADO: ${dueText(due, now)}`,
    escalado: `Escalado: ${dueText(due, now)}`,
    mencao: `${who.mentionBy ?? 'Alguém'} mencionou você no chamado`,
  }[stage];
  const what = stage === 'mencao' ? 'responder a menção no chamado' : r.takenAt ? 'solucionar' : 'assumir e solucionar';
  const lines = [
    `Chamado #${r.glpiId} · ${r.title}`,
    `Cliente: ${r.entityName ?? '—'} · Grupo: ${r.groupNames.join(', ') || '—'}`,
    `Responsável: ${who.isAssignee ? 'você' : resp}`,
    `Falta: ${what} · Prazo: ${fmtWhen(due, tz)}`,
  ];
  // modelo editável (Configurações → E-mail): assunto e texto de abertura; o quadro do chamado e os botões vêm sempre
  const vars = tpl && { 'usuario.nome': who.forName, 'chamado.numero': r.glpiId, 'chamado.titulo': r.title, 'chamado.cliente': r.entityName ?? '—', 'chamado.grupo': r.groupNames.join(', ') || '—', 'chamado.responsavel': who.isAssignee ? 'você' : resp, 'chamado.falta': what, 'chamado.prazo': fmtWhen(due, tz), 'prazo.situacao': due ? dueText(due, now) : 'sem prazo', link_glpi: links.glpi ?? '', link: links.revops, 'empresa.nome': tpl.empresa };
  const intro = vars ? renderTemplate(tpl!.corpo, vars).trim() : null;
  const subject = (vars ? renderTemplate(tpl!.assunto, vars) : `[${ALERT_STAGE_LABELS[stage].toUpperCase()}] #${r.glpiId} ${r.title}${due ? ` · ${dueText(due, now)}` : ''}`).slice(0, 180);
  const text = `${intro ?? `${who.forName}, ${head.toLowerCase()}.`}\n\n${lines.join('\n')}\n\n${links.glpi ? `Abrir no GLPI: ${links.glpi}\n` : ''}Ver no RevOps: ${links.revops}`;
  // chamado novo: leva também a descrição (só na abertura; os avisos seguintes não repetem)
  const details = stage === 'chegou' ? waDetails(r.content, r.requesterName) : '';
  const wa = `*${head}*\n${lines.join('\n')}${details}${links.glpi ? `\n\n${links.glpi}` : ''}`;
  const color = STAGE_COLOR[stage];
  const row = (k: string, v: string, strong = false) => `<tr><td style="padding:8px 12px;border-bottom:1px solid #E1E5EA;font-size:12px;color:#5F6B76;width:110px">${k}</td><td style="padding:8px 12px;border-bottom:1px solid #E1E5EA;font-size:14px;color:${strong ? color : '#2D3339'};font-weight:${strong ? 700 : 600}">${v}</td></tr>`;
  const bodyHtml = `${intro ? paragraphs(intro) : `<p style="margin:0 0 18px">Olá, ${esc(who.forName)}. <b style="color:${color}">${esc(head.toLowerCase())}</b>.</p>`}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #E1E5EA;border-left:4px solid ${color};margin-bottom:22px">
${row('Chamado', `#${r.glpiId} · ${esc(r.title)}`)}${row('Cliente', esc(r.entityName ?? '—'))}${row('Grupo', esc(r.groupNames.join(', ') || '—'))}${row('Responsável', who.isAssignee ? 'você' : esc(resp))}${row('O que falta', what)}${row('Prazo', `${esc(fmtWhen(due, tz))}${due ? ` (${esc(dueText(due, now))})` : ''}`, stage !== 'chegou')}
</table>`;
  const html = brandMailHtml({ audience: 'interno', module: 'Dados Planejados', subject, title: head, bodyHtml,
    cta: { label: links.glpi ? 'Abrir no GLPI' : 'Ver no RevOps', href: links.glpi ?? links.revops },
    secondary: links.glpi ? { label: 'Ver no RevOps', href: links.revops } : undefined });
  return { subject, text, wa, html };
}

async function deliver(db: DbOrTx, tenantId: string, key: string, stage: string, ticketId: string | null, p: Person, ch: 'email' | 'whatsapp', msg: { subject: string; text: string; html: string; wa: string }, zapi: Awaited<ReturnType<typeof zapiCfg>>) {
  // reserva antes de enviar: com duas rotinas ao mesmo tempo, só uma envia
  const [claim] = await db.insert(s.glpiSlaAlerts).values({ tenantId, ticketId, alertKey: key, stage, userId: p.id, channel: ch, ok: false }).onConflictDoNothing().returning({ id: s.glpiSlaAlerts.id });
  if (!claim) return 0;
  let ok = false, error: string | null = null;
  try {
    if (ch === 'email') {
      const r = await sendAlert(db, { tenantId, kind: 'dados_planejados', to: p.email, subject: msg.subject, text: msg.text, html: msg.html });
      ok = !!r && 'ok' in r && r.ok; if (!ok) error = r && 'error' in r ? r.error : 'Falha no envio';
    } else {
      const ph = waPhone(p.phone);
      if (!ph || !zapi) error = !ph ? 'Sem WhatsApp no cadastro do usuário' : 'Z-API não configurada';
      else if (!(await notificationAllowed(db, tenantId, 'whatsapp.glpi_sla'))) error = SUPPRESSED_TEXT;
      else { await sendZapiText(zapi, ph, msg.wa); ok = true; }
    }
  } catch (e) { error = (e as Error).message.slice(0, 300); }
  await db.update(s.glpiSlaAlerts).set({ ok, error }).where(eq(s.glpiSlaAlerts.id, claim.id));
  return ok ? 1 : 0;
}

/** Visível no painel: atribuído a uma pessoa mapeada ou a um grupo monitorado. */
export const isMonitored = (r: Pick<Row, 'groupIds' | 'userIds'>, groups: Map<number, string>) => r.userIds.length > 0 || r.groupIds.some((g) => groups.has(g));
/** Chamado que cita alguém do Comercial ou pede aprovação a alguém (ou a um grupo) do Comercial. */
export const isWatched = (r: Pick<Row, 'mentions' | 'approvals'>) => r.mentions.length > 0 || r.approvals.length > 0;

/** Manda os avisos que já deveriam ter saído (régua) e o resumo diário. */
export async function runSlaAlerts(db: DbOrTx, config: Config, tenantId: string, now = new Date()) {
  const st = await slaSettingsRow(db, tenantId);
  const set = settingsOf(st);
  const [tn] = await db.select({ tz: s.tenants.timezone }).from(s.tenants).where(eq(s.tenants.id, tenantId)).limit(1);
  const tz = tn?.tz ?? 'America/Sao_Paulo';
  const { all, groups } = await glpiPeople(db, tenantId);
  const byId = new Map(all.map((p) => [p.id, p]));
  const cfg = await glpiConfig(db, tenantId).catch(() => null);
  const email = set.email && !!(await smtpConfig(db, tenantId))?.enabled;
  const zapi = set.whatsapp ? await zapiCfg(db, tenantId) : null;
  const channels: ('email' | 'whatsapp')[] = [...(email ? ['email' as const] : []), ...(set.whatsapp && zapi ? ['whatsapp' as const] : [])];
  if (!channels.length) return { sent: 0, note: 'Nenhum canal pronto (SMTP ou Z-API).' };
  const rows = (await db.select().from(s.glpiQueueTickets).where(and(eq(s.glpiQueueTickets.tenantId, tenantId), isNull(s.glpiQueueTickets.removedAt), or(isNull(s.glpiQueueTickets.status), lt(s.glpiQueueTickets.status, 5)))))
    .filter((r) => isMonitored(r, groups));
  const managers = [...new Set(st.managerIds)].filter((id) => byId.has(id));
  const leaders = (r: Row) => [...new Set(r.groupIds.flatMap((g) => st.groupLeaders[String(g)] ?? []))].filter((id) => byId.has(id));
  const groupApprovers = (groupId: number) => {
    const ids = (st.groupLeaders[String(groupId)] ?? []).filter((id) => byId.has(id));
    return ids.length ? ids : managers;
  };
  const outbound = (event: 'digest' | 'critical' | 'mention') => slaOutboundChannels(set, event, now, tz).filter((ch) => channels.includes(ch));
  const criticalChannels = outbound('critical');
  const mentionChannels = outbound('mention');
  const digestChannels = outbound('digest');
  let sent = 0;
  const revops = publicLink(config, '/dados-planejados');
  const inst = (await getActiveInstruction(db, tenantId)).content, [tenant] = await db.select({ name: s.tenants.name }).from(s.tenants).where(eq(s.tenants.id, tenantId)).limit(1), empresa = tenant?.name ?? '';
  const escTpl = { ...emailTemplateOf(inst, 'alerta_chamado_escalado'), empresa }, digestTpl = emailTemplateOf(inst, 'resumo_chamados');
  for (const r of rows) {
    const due = ticketDue(r, set, tz);
    if (!due) continue;
    const sinceEscalation = now.getTime() - due.getTime() - set.escalateAfterHours * 3_600_000;
    // Pendências antigas entram no resumo, sem rajada de escalonamentos na ativação.
    if (sinceEscalation < 0 || sinceEscalation > 24 * 3_600_000) continue;
    const to = managers.length ? managers : leaders(r);
    for (const uid of to) {
      const p = byId.get(uid)!;
      const msg = alertMessage('escalado', r, { forName: p.name.split(' ')[0]!, isAssignee: r.userIds.includes(uid) }, due, now, tz, { glpi: glpiLink(cfg, r.glpiId), revops }, escTpl);
      // Mantém chave histórica: atualizar a régua não reenvia o escalonamento já registrado.
      for (const ch of criticalChannels) sent += await deliver(db, tenantId, `${r.glpiId}:escalado`, 'escalado', r.id, p, ch, msg, zapi);
    }
  }
  if (!mentionChannels.length && !digestChannels.length) return { sent };
  const watched = await db.select().from(s.glpiQueueTickets).where(and(eq(s.glpiQueueTickets.tenantId, tenantId), isNull(s.glpiQueueTickets.removedAt), sql`(jsonb_array_length(${s.glpiQueueTickets.mentions}) > 0 or jsonb_array_length(${s.glpiQueueTickets.approvals}) > 0)`));
  for (const r of watched) for (const m of r.mentions) {
    if (m.answeredAt || !m.at || now.getTime() - new Date(m.at).getTime() > 3 * 86_400_000) continue;
    const p = byId.get(m.userId);
    if (!p) continue;
    const msg = alertMessage('mencao', r, { forName: p.name.split(' ')[0]!, isAssignee: r.userIds.includes(p.id), mentionBy: m.by }, ticketDue(r, set, tz), now, tz, { glpi: glpiLink(cfg, r.glpiId), revops });
    for (const ch of mentionChannels) sent += await deliver(db, tenantId, `${r.glpiId}:mencao:${m.userId}:${m.at}`, 'mencao', r.id, p, ch, msg, zapi);
  }
  if (!digestChannels.length) return { sent };
  const today = localParts(now, tz).date;
  type Entry = { r: Row; due: Date | null; flags: Set<string> };
  const targets = new Map<string, Map<number, Entry>>();
  const add = (uid: string, r: Row, due: Date | null, flags: string[]) => {
    if (!byId.has(uid) || !flags.length) return;
    let list = targets.get(uid);
    if (!list) targets.set(uid, list = new Map());
    let entry = list.get(r.glpiId);
    if (!entry) list.set(r.glpiId, entry = { r, due, flags: new Set() });
    for (const flag of flags) entry.flags.add(flag);
  };
  for (const r of rows) {
    const due = ticketDue(r, set, tz);
    const flags: string[] = [];
    if (due && due <= now) flags.push('Atrasado');
    else if (due && (localParts(due, tz).date === today || set.warnHours.some((h) => due.getTime() - now.getTime() <= h * 3_600_000))) flags.push('A vencer');
    if (!r.glpiUserIds.length && now.getTime() - r.openedAt.getTime() >= set.unassignedMinutes * 60_000) flags.push('Sem responsável');
    const groupLeaders = leaders(r);
    const recipients = new Set([...r.userIds, ...groupLeaders, ...managers]);
    for (const uid of recipients) add(uid, r, due, flags);
  }
  for (const r of watched) {
    const due = ticketDue(r, set, tz);
    for (const m of r.mentions) if (!m.answeredAt && m.at) add(m.userId, r, due, ['Menção sem resposta']);
    for (const a of r.approvals) if (a.status === 2 && !a.decidedAt) {
      const to = a.userId ? [a.userId] : a.groupId != null ? groupApprovers(a.groupId) : [];
      for (const uid of to) add(uid, r, due, ['Aprovação pendente']);
    }
    // Gestão recebe as pendências do universo monitorado, não menções privadas em outros grupos.
    if (isMonitored(r, groups)) for (const uid of managers) {
      if (r.mentions.some((m) => !m.answeredAt && m.at)) add(uid, r, due, ['Menção sem resposta']);
      if (r.approvals.some((a) => a.status === 2 && !a.decidedAt)) add(uid, r, due, ['Aprovação pendente']);
    }
  }
  for (const [uid, entries] of targets) {
    const person = byId.get(uid)!;
    const list = [...entries.values()].sort((a, b) => Number(b.flags.has('Atrasado')) - Number(a.flags.has('Atrasado')) || (a.due?.getTime() ?? Infinity) - (b.due?.getTime() ?? Infinity));
    const stats = ['Atrasado', 'A vencer', 'Sem responsável', 'Menção sem resposta', 'Aprovação pendente'].map((label) => `${list.filter((e) => e.flags.has(label)).length} · ${label}`);
    const line = (e: Entry) => `#${e.r.glpiId} ${e.r.title} — ${[...e.flags].join(' / ')}`;
    const count = (label: string) => list.filter((e) => e.flags.has(label)).length;
    const dv = { 'usuario.nome': person.name.split(' ')[0]!, quantidade: list.length, atrasados: count('Atrasado'), a_vencer: count('A vencer'), sem_responsavel: count('Sem responsável'), mencoes: count('Menção sem resposta'), aprovacoes: count('Aprovação pendente'), link: revops, 'empresa.nome': empresa };
    const subject = renderTemplate(digestTpl.assunto, dv).slice(0, 180), intro = renderTemplate(digestTpl.corpo, dv).trim();
    const remaining = (limit: number) => list.length > limit ? `\n… e mais ${list.length - limit}. Confira no RevOps.` : '';
    const text = `${intro}\n\n${stats.join('\n')}\n\n${list.slice(0, 40).map(line).join('\n')}${remaining(40)}\n\n${revops}`;
    const labels = ['Atrasado', 'A vencer', 'Sem responsável', 'Menção sem resposta', 'Aprovação pendente'];
    const metrics = emailMetrics(labels.map((label) => ({ label, value: list.filter((e) => e.flags.has(label)).length, tone: label === 'Atrasado' ? 'danger' : label === 'A vencer' ? 'warning' : 'neutral' })));
    const bodyHtml = `${paragraphs(intro)}${metrics}<ul style="padding-left:18px;margin:0 0 20px">${list.slice(0, 40).map((entry) => `<li style="margin:6px 0">${cfg ? emailLink(glpiLink(cfg, entry.r.glpiId)!, `#${entry.r.glpiId}`) : `#${entry.r.glpiId}`} ${esc(entry.r.title)} · <b>${esc([...entry.flags].join(' / '))}</b></li>`).join('')}</ul><p>${esc(remaining(40))}</p>`;
    const html = brandMailHtml({ audience: 'interno', module: 'Dados Planejados', subject, title: 'Suas prioridades de hoje', bodyHtml, cta: { label: 'Acessar minhas pendências', href: revops }, footer: 'Comunicação interna · RevOps BKT. Resumo automático de Dados Planejados.' });
    const wa = `*Dados Planejados · Prioridades do dia*\n${stats.join('\n')}\n\n${list.slice(0, 10).map(line).join('\n')}${remaining(10)}\n\n${revops}`;
    for (const ch of digestChannels) sent += await deliver(db, tenantId, `resumo:${today}`, 'resumo', null, person, ch, { subject, text, html, wa }, zapi);
  }
  return { sent };
}

/**
 * Rotina: lê o GLPI e manda os avisos. Roda no máximo a cada 4 minutos por empresa (a tela de quem está usando a
 * ferramenta e o agendamento externo chamam; quem chegar primeiro roda). `force` ignora o intervalo.
 */
export async function runGlpiSla(db: DbOrTx, config: Config, tenantId: string, opts: { force?: boolean; full?: boolean; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const st = await slaSettingsRow(db, tenantId);
  if (!st.enabled) return { skipped: 'desligado' };
  const claimed = await db.update(s.glpiSlaSettings).set({ lastRunAt: now })
    .where(and(eq(s.glpiSlaSettings.tenantId, tenantId), opts.force ? sql`true` : or(isNull(s.glpiSlaSettings.lastRunAt), lt(s.glpiSlaSettings.lastRunAt, new Date(now.getTime() - 4 * 60_000)))))
    .returning({ t: s.glpiSlaSettings.tenantId });
  if (!claimed.length) return { skipped: 'recente' };
  let sync: unknown;
  try { sync = await syncGlpiQueue(db, tenantId, now, { full: opts.full }); }
  catch (e) {
    await db.update(s.glpiSlaSettings).set({ lastError: (e as Error).message.slice(0, 300) }).where(eq(s.glpiSlaSettings.tenantId, tenantId));
    sync = { error: (e as Error).message };
    return { sync, alerts: { sent: 0, note: 'Leitura GLPI falhou; avisos suspensos para evitar dados desatualizados.' } };
  }
  const alerts = await runSlaAlerts(db, config, tenantId, now).catch((e) => ({ error: (e as Error).message }));
  return { sync, alerts };
}

export async function runGlpiSlaAll(db: DbOrTx, config: Config) {
  const rows = await db.select({ tenantId: s.glpiSlaSettings.tenantId }).from(s.glpiSlaSettings).where(eq(s.glpiSlaSettings.enabled, true));
  const out: Record<string, unknown> = {};
  for (const r of rows) out[r.tenantId] = await runGlpiSla(db, config, r.tenantId).catch((e) => ({ error: (e as Error).message }));
  return out;
}

