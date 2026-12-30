/**
 * Escalonamento de WhatsApp por nível (05/12/2026). Roda na rotina de 5 em 5 minutos (/cron/glpi-sla) e na diária.
 * Para cada aviso ligado em Configurações → Modelos de WhatsApp:
 *  1. lista as pendências abertas (chamados, alertas, atividades, aprovações);
 *  2. para cada nível ligado, calcula quando ele sai (regra do modelo) e, se já passou e a pendência segue aberta, envia;
 *  3. reserva o envio (pendência + nível + pessoa) antes de mandar: nunca repete, mesmo com duas rotinas ao mesmo tempo.
 * Com o modelo ligado, o WhatsApp antigo daquele aviso (texto fixo) deixa de sair; e-mail e aviso no sistema seguem iguais.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  ALERT_LABELS, APPROVAL_LEVEL_LABELS, DEFAULT_SLA_SETTINGS, WA_SEND_LEVEL_LABELS, glpiWaDetails, waOpeningDue, WA_EVENTS, WA_LEVELS, isOpenStatus, normalizeWaTemplate, renderWa, ticketDue, waLevelAt, waSituation, waSpan,
  type AlertKind, type ApprovalLevel, type WaEvent, type WaLevel, type WaSendLevel, type WaTemplate,
} from '@isp/domain';
import type { Config } from '../config';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { publicLink } from './alerts';
import { zapiCfg } from './contractNotify';
import { glpiConfig } from './glpi';
import { sendZapiText, waPhone } from './whatsapp';
import { notificationAllowed, SUPPRESSED_TEXT } from './notificationGate';
export { waTemplateOn } from './waTemplateOn';

/** Pendência aberta: quem precisa agir (Operação), quando surgiu, prazo e as variáveis do modelo. */
export type WaSubject = { id: string; label: string; firstAt: Date; dueAt: Date | null; actors: string[]; vars: Record<string, string> };
type U = { id: string; name: string; phone: string | null; sectors: string[]; sectorRole: string; active: boolean; sectorViewer: boolean; glpiGroupIds?: number[] };

export async function waTemplatesOf(db: DbOrTx, tenantId: string): Promise<Record<WaEvent, WaTemplate>> {
  const rows = await db.select().from(s.waTemplates).where(eq(s.waTemplates.tenantId, tenantId));
  return Object.fromEntries(WA_EVENTS.map((e) => [e, normalizeWaTemplate(e, rows.find((r) => r.event === e)?.config)])) as Record<WaEvent, WaTemplate>;
}

const fmtWhen = (d: Date | null, tz: string) => (d ? d.toLocaleString('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'sem prazo');
const brl = (cents: number | null | undefined) => (cents === null || cents === undefined ? '' : (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
/** Data sem hora (alerta de contrato) = fim do dia no fuso da empresa (aproximação: -03:00). */
const endOfDay = (d: string | null) => (d ? new Date(`${d}T23:59:00-03:00`) : null);

/** Pendências abertas de cada aviso. Limitadas aos últimos `maxAgeDays` + prazos próximos, para não varrer a base inteira. */
export async function collectWaSubjects(db: DbOrTx, config: Config, tenantId: string, event: WaEvent, users: Map<string, U>, now: Date): Promise<WaSubject[]> {
  const name = (id: string | null | undefined) => (id ? users.get(id)?.name ?? '' : '');
  if (event === 'glpi_chamado') {
    const [set] = await db.select().from(s.glpiSlaSettings).where(eq(s.glpiSlaSettings.tenantId, tenantId)).limit(1);
    if (!set?.enabled) return [];
    const sla = { ...DEFAULT_SLA_SETTINGS, ...(set.settings as object) } as typeof DEFAULT_SLA_SETTINGS;
    const [tn] = await db.select({ tz: s.tenants.timezone }).from(s.tenants).where(eq(s.tenants.id, tenantId)).limit(1);
    const tz = tn?.tz ?? 'America/Sao_Paulo';
    const glpi = await glpiConfig(db, tenantId).catch(() => null);
    const rows = await db.select().from(s.glpiQueueTickets).where(and(eq(s.glpiQueueTickets.tenantId, tenantId), isNull(s.glpiQueueTickets.removedAt), isNull(s.glpiQueueTickets.solvedAt), isNull(s.glpiQueueTickets.closedAt)));
    const byGroup = (g: number[]) => [...users.values()].filter((u) => u.glpiGroupIds?.some((x) => g.includes(x))).map((u) => u.id);
    return rows.filter((r) => isOpenStatus(r.status)).map((r) => {
      const due = ticketDue(r, sla, tz);
      const actors = r.userIds.length ? r.userIds : byGroup(r.groupIds);
      return {
        id: `glpi:${r.glpiId}`, label: `Chamado #${r.glpiId} · ${r.title}`.slice(0, 200), firstAt: r.openedAt, dueAt: due, actors,
        vars: {
          'chamado.numero': String(r.glpiId), 'chamado.titulo': r.title, 'chamado.detalhes': glpiWaDetails(r.content), 'chamado.aberto_por': r.requesterName ?? '', 'cliente.nome': r.entityName ?? '', 'grupo.nome': r.groupNames.join(', '),
          'responsavel.nome': r.glpiUserNames.join(', ') || 'sem responsável', 'link.glpi': glpi ? `${glpi.baseUrl}/front/ticket.form.php?id=${r.glpiId}` : '',
          link: publicLink(config, '/dados-planejados'), prazo: fmtWhen(due, tz),
        },
      };
    });
  }
  if (event === 'contrato_alerta') {
    const rows = await db.select({ id: s.contractAlerts.id, kind: s.contractAlerts.kind, dueAt: s.contractAlerts.dueAt, ownerId: s.contractAlerts.ownerId, detail: s.contractAlerts.detail, createdAt: s.contractAlerts.createdAt, contractId: s.contracts.id, code: s.contracts.code, commercialOwnerId: s.contracts.commercialOwnerId, client: s.contacts.name })
      .from(s.contractAlerts).innerJoin(s.contracts, eq(s.contracts.id, s.contractAlerts.contractId)).innerJoin(s.contacts, eq(s.contacts.id, s.contracts.contactId))
      .where(and(eq(s.contractAlerts.tenantId, tenantId), eq(s.contractAlerts.status, 'aberto')));
    return rows.map((r) => {
      const owner = r.ownerId ?? r.commercialOwnerId;
      const due = endOfDay(r.dueAt);
      return {
        id: `alerta:${r.id}`, label: `${ALERT_LABELS[r.kind as AlertKind] ?? r.kind} · CT-${r.code} · ${r.client}`.slice(0, 200), firstAt: r.createdAt, dueAt: due, actors: owner ? [owner] : [],
        vars: { 'contrato.numero': `CT-${r.code}`, 'cliente.nome': r.client, 'alerta.tipo': ALERT_LABELS[r.kind as AlertKind] ?? r.kind, 'alerta.detalhe': r.detail ?? '', 'responsavel.nome': name(owner), link: publicLink(config, `/contracts/${r.contractId}`), prazo: fmtWhen(due, 'America/Sao_Paulo') },
      };
    });
  }
  if (event === 'contrato_atividade') {
    const rows = await db.select({ id: s.activities.id, title: s.activities.title, dueAt: s.activities.dueAt, ownerId: s.activities.ownerId, createdAt: s.activities.createdAt, contractId: s.contracts.id, code: s.contracts.code, client: s.contacts.name })
      .from(s.activities).innerJoin(s.contracts, eq(s.contracts.id, s.activities.contractId)).innerJoin(s.contacts, eq(s.contacts.id, s.contracts.contactId))
      .where(and(eq(s.activities.tenantId, tenantId), isNull(s.activities.deletedAt), isNull(s.activities.completedAt), sql`${s.activities.status} not in ('concluida','cancelada')`,
        sql`${s.activities.dueAt} is not null`, sql`${s.activities.dueAt} < ${new Date(now.getTime() + 31 * 86_400_000)}`));
    return rows.map((r) => ({
      id: `atividade:${r.id}`, label: `${r.title} · CT-${r.code}`.slice(0, 200), firstAt: r.createdAt, dueAt: r.dueAt, actors: [r.ownerId],
      vars: { 'contrato.numero': `CT-${r.code}`, 'cliente.nome': r.client, 'atividade.titulo': r.title, 'responsavel.nome': name(r.ownerId), link: publicLink(config, `/contracts/${r.contractId}`), prazo: fmtWhen(r.dueAt, 'America/Sao_Paulo') },
    }));
  }
  // aprovação: pedido mais recente da oportunidade, ainda sem decisão
  const rows = await db.execute<{ id: string; opportunity_id: string; requested_by: string; required_level: string; discount_bp: number; proposed_monthly_cents: string; created_at: string; code: string | null; client: string }>(sql`
    select r.id, r.opportunity_id, r.requested_by, r.required_level, r.discount_bp, r.proposed_monthly_cents, r.created_at, o.code::text as code, c.name as client
      from approval_requests r join opportunities o on o.id = r.opportunity_id join contacts c on c.id = o.contact_id
     where r.tenant_id = ${tenantId} and o.deleted_at is null
       and not exists (select 1 from approval_decisions d where d.request_id = r.id)
       and r.version = (select max(x.version) from approval_requests x where x.opportunity_id = r.opportunity_id)`);
  const { approversFor } = await import('../routes/approvals');
  const out: WaSubject[] = [];
  for (const r of rows.rows) {
    const actors = (await approversFor(db, tenantId, r.required_level as ApprovalLevel, r.requested_by)).map((u) => u.id);
    out.push({
      id: `aprovacao:${r.id}`, label: `Aprovação OP-${r.code ?? ''} · ${r.client}`.slice(0, 200), firstAt: new Date(r.created_at), dueAt: null, actors,
      vars: {
        'oportunidade.codigo': `OP-${r.code ?? ''}`, 'cliente.nome': r.client, 'solicitante.nome': name(r.requested_by), alcada: APPROVAL_LEVEL_LABELS[r.required_level as ApprovalLevel] ?? r.required_level,
        desconto: `${(r.discount_bp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`, valor: brl(Number(r.proposed_monthly_cents)), link: publicLink(config, `/opportunities/${r.opportunity_id}/aprovacao`), prazo: 'sem prazo',
      },
    });
  }
  return out;
}

/** Quem recebe o nível: Operação = quem precisa agir; os demais = cargo do nível nos setores do modelo (ou nos setores de quem precisa agir). */
export function waRecipients(level: WaLevel, subject: Pick<WaSubject, 'actors'>, tpl: Pick<WaTemplate, 'sectors'>, users: Map<string, U>) {
  const active = (u: U | undefined): u is U => !!u && u.active;
  if (level === 'operador') return subject.actors.map((id) => users.get(id)).filter(active);
  const sectors = tpl.sectors.length ? tpl.sectors : [...new Set(subject.actors.flatMap((id) => users.get(id)?.sectors ?? []))];
  return [...users.values()].filter((u) => u.active && !u.sectorViewer && u.sectorRole === level && (!sectors.length || u.sectors.some((x) => sectors.includes(x))));
}

const MAX_PER_RUN = 300;

/** Uma passada do escalonamento numa empresa. Devolve quantos envios foram tentados por status. */
export async function runWaEscalations(db: DbOrTx, config: Config, tenantId: string, now = new Date()) {
  const tpls = await waTemplatesOf(db, tenantId);
  // GLPI possui uma única régua em Dados Planejados (inclui resumo diário).
  const on = WA_EVENTS.filter((e) => e !== 'glpi_chamado' && tpls[e].enabled);
  const out: Record<string, number> = {};
  if (!on.length) return out;
  const urows = await db.select({ id: s.users.id, name: s.users.name, phone: s.users.phone, sectors: s.users.sectors, sectorRole: s.users.sectorRole, active: s.users.active, sectorViewer: s.users.sectorViewer, glpiGroupIds: s.users.glpiGroupIds })
    .from(s.users).where(eq(s.users.tenantId, tenantId));
  const users = new Map<string, U>(urows.map((u) => [u.id, u]));
  const zapi = await zapiCfg(db, tenantId);
  let budget = MAX_PER_RUN;
  for (const event of on) {
    const tpl = tpls[event];
    const subjects = await collectWaSubjects(db, config, tenantId, event, users, now);
    for (const sub of subjects) {
      // aviso de abertura (para a Operação, assim que surge) e depois os níveis, cada um na sua regra
      const steps: { level: WaSendLevel; message: string; to: WaLevel }[] = [];
      if (tpl.opening.enabled && waOpeningDue(sub.firstAt, now)) steps.push({ level: 'abertura', message: tpl.opening.message, to: 'operador' });
      for (const level of WA_LEVELS) {
        const cfg = tpl.levels[level];
        if (!cfg.enabled) continue;
        const at = waLevelAt(cfg, sub.firstAt, sub.dueAt);
        // não saiu ainda, ou passou há muito tempo (ligar o modelo não dispara avisos de pendências antigas)
        if (!at || at > now || now.getTime() - at.getTime() > tpl.maxAgeDays * 86_400_000) continue;
        steps.push({ level, message: cfg.message, to: level });
      }
      for (const { level, message, to } of steps) {
        for (const u of waRecipients(to, sub, tpl, users)) {
          if (budget <= 0) return { ...out, limite: 1 };
          const vars = { ...sub.vars, 'destinatario.nome': u.name.split(' ')[0] ?? u.name, nivel: WA_SEND_LEVEL_LABELS[level], situacao: waSituation(sub.dueAt, now), aberto_ha: waSpan(now.getTime() - sub.firstAt.getTime()) };
          const text = renderWa(message, vars);
          const phone = waPhone(u.phone);
          const [claim] = await db.insert(s.waEscalationSends).values({ tenantId, event, subjectId: sub.id, subjectLabel: sub.label, level, userId: u.id, phone, message: text.slice(0, 4000) })
            .onConflictDoNothing().returning({ id: s.waEscalationSends.id });
          if (!claim) continue;
          budget--;
          let status: 'enviado' | 'falhou' | 'sem_contato' | 'nao_configurado' = 'enviado', error: string | null = null;
          if (!phone) { status = 'sem_contato'; error = 'Sem WhatsApp no cadastro do usuário.'; }
          else if (!zapi) { status = 'nao_configurado'; error = 'WhatsApp (Z-API) não configurado.'; }
          else if (!(await notificationAllowed(db, tenantId, 'whatsapp.contratos_escalonamento'))) { status = 'nao_configurado'; error = SUPPRESSED_TEXT; }
          else { try { await sendZapiText(zapi, phone, text); } catch (e) { status = 'falhou'; error = (e as Error).message.slice(0, 300); } }
          await db.update(s.waEscalationSends).set({ status, error }).where(eq(s.waEscalationSends.id, claim.id));
          out[status] = (out[status] ?? 0) + 1;
        }
      }
    }
  }
  return out;
}

/** Todas as empresas com algum modelo ligado. */
export async function runWaEscalationsAll(db: DbOrTx, config: Config) {
  const ts = await db.selectDistinct({ t: s.waTemplates.tenantId }).from(s.waTemplates).where(sql`coalesce((${s.waTemplates.config}->>'enabled')::boolean, false)`);
  const res: Record<string, unknown> = {};
  for (const { t } of ts) {
    try { res[t] = await runWaEscalations(db, config, t); } catch (e) { res[t] = { error: (e as Error).message }; }
  }
  return res;
}

/** Último envio de cada pessoa por pendência e nível (para a tela de histórico). */
export async function recentWaSends(db: DbOrTx, tenantId: string, limit = 100) {
  return db.select({ id: s.waEscalationSends.id, event: s.waEscalationSends.event, subject: s.waEscalationSends.subjectLabel, level: s.waEscalationSends.level, user: s.users.name, status: s.waEscalationSends.status, error: s.waEscalationSends.error, message: s.waEscalationSends.message, at: s.waEscalationSends.sentAt })
    .from(s.waEscalationSends).innerJoin(s.users, eq(s.users.id, s.waEscalationSends.userId))
    .where(eq(s.waEscalationSends.tenantId, tenantId)).orderBy(sql`${s.waEscalationSends.sentAt} desc`).limit(limit);
}
