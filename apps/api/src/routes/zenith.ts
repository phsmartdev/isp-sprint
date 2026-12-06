/**
 * Integração Zenith — preparação dos campos. Monta, a partir do CRM e do cadastro Zenith do contrato, exatamente o que
 * as telas do Zenith pedem (Novo Cliente e Modelagem de Contrato) e aponta o que falta. Ainda não envia: o envio
 * depende da API do Zenith (endpoints e autenticação a receber).
 */
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { needsZenith, SLA_DEFAULTS, SLA_METRIC_LABELS, DEFAULT_ZENITH_LISTS, ZENITH_SLA_FALLBACK, ZENITH_SLA_HOUR_KEYS, ZENITH_MODALITIES, normalizeZenith, zenithErrors, zenithFields, zenithContractNumber, zenithContractPayload, zenithNotSent, matchZenithCompany, type ZenithContract, type ZenithLists } from '@isp/domain';
import { unprocessable } from '../http/errors';
import { addEvent } from '../services/contracts';
import { integrationRow, logEvent } from '../services/integrations';
import { zenithApi, zenithConfig, type ZenithCfg } from '../services/zenith';
import { mirrorOf, runZenithSend, zenithFingerprint, lastZenithOk } from '../services/zenithSync';
import type { AuthContext } from '../http/context';
import { defineRoute, IdParams } from '../http/route';
import { audit } from '../services/audit';
import { currentVersion, loadContract } from '../services/contracts';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';

const Contact = z.object({ name: z.string().trim().max(200), email: z.string().trim().max(200).nullable().default(null), phone: z.string().trim().max(40).nullable().default(null) });
export const ZenithBody = z.object({
  modality: z.enum(ZENITH_MODALITIES), holderCompany: z.string().trim().max(200), alias: z.string().trim().max(200),
  managedNetwork: z.boolean().nullable(), publicIp: z.boolean().nullable(), unlimitedBalance: z.boolean().default(false),
  cdiUnits: z.number().int().min(0).max(1_000_000).nullable(), cdmUnits: z.number().int().min(0).max(1_000_000).nullable(),
  slaType: z.string().trim().max(120),
  slaHours: z.object(Object.fromEntries(ZENITH_SLA_HOUR_KEYS.map((k) => [k, z.number().int().min(0).max(10_000).nullable().optional()]))).partial().default({}),
  availabilityPct: z.number().min(0).max(100).nullable().default(null), packetLossPct: z.number().min(0).max(100).nullable().default(null), techContact: Contact, adminContact: Contact,
}).superRefine((v, ctx) => { for (const e of zenithErrors(v as ZenithContract)) ctx.addIssue({ code: 'custom', path: e.path.split('.'), message: `Cadastro Zenith: ${e.message}` }); })
  .transform((v) => normalizeZenith(v as ZenithContract));

/** Tipos de SLA lidos do Zenith por empresa: 10 min em cache (2 min quando o Zenith falha, para não travar o formulário). */
const slaCache = new Map<string, { at: number; ttl: number; v: Pick<ZenithLists, 'slaTypes' | 'slaSource'> }>();
export async function zenithSlaTypesOf(db: DbOrTx, tenantId: string, fresh = false): Promise<Pick<ZenithLists, 'slaTypes' | 'slaSource'>> {
  const hit = slaCache.get(tenantId);
  if (!fresh && hit && Date.now() - hit.at < hit.ttl) return hit.v;
  let v: Pick<ZenithLists, 'slaTypes' | 'slaSource'> = { slaTypes: ZENITH_SLA_FALLBACK, slaSource: 'padrao' };
  let ttl = 120_000;
  try {
    const cfg = await zenithConfig(db, tenantId);
    const list = await zenithApi.slaTypes(cfg);
    if (list.length) { v = { slaTypes: list, slaSource: 'zenith' }; ttl = 600_000; }
  } catch { /* integração desligada ou Zenith fora do ar: lista padrão */ }
  slaCache.set(tenantId, { at: Date.now(), ttl, v });
  return v;
}

export async function zenithListsOf(db: DbOrTx, tenantId: string, fresh = false): Promise<ZenithLists> {
  const [r] = await db.select({ v: sql<{ holders?: string[] } | null>`${s.contractSettings.settings} -> 'zenith'` }).from(s.contractSettings).where(eq(s.contractSettings.tenantId, tenantId)).limit(1);
  return { ...DEFAULT_ZENITH_LISTS, holders: r?.v?.holders ?? [], ...(await zenithSlaTypesOf(db, tenantId, fresh)) };
}

/** As metas do cadastro Zenith viram as metas de SLA do contrato (a mesma tabela da aba Execução); mudar substitui a anterior. */
export async function syncZenithSlas(db: DbOrTx, tenantId: string, contractId: string, z: ZenithContract | null | undefined, actorId: string) {
  if (!z) return;
  for (const [metric, value] of [['disponibilidade', z.availabilityPct], ['perda_pacotes', z.packetLossPct]] as const) {
    if (value == null) continue;
    const [cur] = await db.select({ id: s.contractSlas.id, target: s.contractSlas.target }).from(s.contractSlas).where(and(eq(s.contractSlas.contractId, contractId), eq(s.contractSlas.metric, metric), isNull(s.contractSlas.supersededAt))).orderBy(desc(s.contractSlas.createdAt)).limit(1);
    if (cur && cur.target === value) continue;
    if (cur) await db.update(s.contractSlas).set({ supersededAt: new Date() }).where(eq(s.contractSlas.id, cur.id));
    await db.insert(s.contractSlas).values({ tenantId, contractId, metric, label: SLA_METRIC_LABELS[metric], target: value, unit: SLA_DEFAULTS[metric].unit, direction: SLA_DEFAULTS[metric].direction, createdBy: actorId });
  }
}

export const zenithRoutes = [
  defineRoute({
    method: 'GET', url: '/contracts/zenith-lists', summary: 'Listas do cadastro Zenith (empresas detentoras e tipos de SLA lidos do Zenith)', tag: 'Contratos', module: 'contratos',
    query: z.object({ fresh: z.enum(['0', '1']).default('0') }),
    handler: async ({ app, auth, query }) => zenithListsOf(app.db, auth.tenantId, query.fresh === '1'),
  }),
  defineRoute({
    method: 'PUT', url: '/admin/contract-settings/zenith', summary: 'Salva as listas do cadastro Zenith', tag: 'Contratos', module: 'configuracoes', min: 'total',
    // tipos de SLA não são mais salvos aqui: vêm do Zenith (slaTypes é aceito e ignorado, para clientes antigos)
    body: z.object({ holders: z.array(z.string().trim().min(2).max(200)).max(50), slaTypes: z.array(z.string()).optional() }),
    handler: async ({ app, auth, body, req }) => {
      const v = { holders: [...new Set(body.holders)] };
      await app.db.insert(s.contractSettings).values({ tenantId: auth.tenantId, settings: { zenith: v }, updatedBy: auth.userId })
        .onConflictDoUpdate({ target: s.contractSettings.tenantId, set: { settings: sql`${s.contractSettings.settings} || ${JSON.stringify({ zenith: v })}::jsonb`, updatedBy: auth.userId, updatedAt: new Date() } });
      await audit(app.db, req, { action: 'contract.settings.zenith', entityType: 'tenant', entityId: auth.tenantId, metadata: v });
      return v;
    },
  }),
  defineRoute({
    method: 'GET', url: '/contracts/:id/zenith', summary: 'Espelho do Zenith: cada campo com valor, origem (CRM ou cadastro Zenith) e pendências', tag: 'Contratos', module: 'contratos', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const m = await mirrorOf(app.db, auth, await loadContract(app.db, auth, params.id));
      if (!m.applicable) return { applicable: false as const, serviceType: m.serviceType, fields: [], missing: [], ready: false, zenith: null, sending: 'desligado' as const, link: null, history: [], notSent: [] };
      const integ = await integrationRow(app.db, auth.tenantId, 'zenith');
      const history = await app.db.select({ id: s.zenithSyncs.id, status: s.zenithSyncs.status, action: s.zenithSyncs.action, message: s.zenithSyncs.message, zenithClienteId: s.zenithSyncs.zenithClienteId, zenithContratoId: s.zenithSyncs.zenithContratoId, createdAt: s.zenithSyncs.createdAt, actorName: s.users.name })
        .from(s.zenithSyncs).leftJoin(s.users, eq(s.users.id, s.zenithSyncs.actorId)).where(eq(s.zenithSyncs.contractId, m.contract.id)).orderBy(desc(s.zenithSyncs.createdAt)).limit(10);
      const link = history.find((h) => h.status === 'ok') ?? null;
      const lastOk = await lastZenithOk(app.db, m.contract.id);
      const outdated = !!lastOk && !m.missing.length && (lastOk.payload as { fingerprint?: string } | null)?.fingerprint !== zenithFingerprint(m);
      return {
        applicable: true as const, serviceType: m.serviceType, fields: m.fields, missing: m.missing, ready: !m.missing.length, zenith: m.zenith,
        sending: integ.enabled && integ.config.baseUrl ? ('pronto' as const) : ('desligado' as const),
        number: m.number, link, history, outdated, notSent: zenithNotSent(m.zenith),
      };
    },
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/zenith/send', summary: 'Envia (ou atualiza) o cliente e o contrato no Zenith', tag: 'Contratos', module: 'contratos', params: IdParams,
    handler: async ({ app, auth, params, req }) => {
      const m = await mirrorOf(app.db, auth, await loadContract(app.db, auth, params.id));
      if (!m.applicable) throw unprocessable('Só contratos de serviços de telecom vão para o Zenith.');
      if (m.missing.length) throw unprocessable(`Complete antes de enviar: ${m.missing.join(', ')}.`);
      if (!m.number) throw unprocessable('O contrato precisa de número para ir ao Zenith.');
      const cfg = await zenithConfig(app.db, auth.tenantId);
      const r = await runZenithSend(app.db, cfg, auth.tenantId, m, auth.userId, false);
      if (r.ok) await audit(app.db, req, { action: 'contract.zenith.send', entityType: 'contract', entityId: m.contract.id, metadata: { action: r.action, zenithContratoId: r.zenithContratoId } });
      return r;
    },
  }),
  defineRoute({
    method: 'POST', url: '/admin/integrations/zenith/test', summary: 'Confere endereço, usuário e senha do Zenith', tag: 'Integrações', module: 'configuracoes', min: 'total',
    handler: async ({ app, auth }) => {
      let c: ZenithCfg;
      try { c = await zenithConfig(app.db, auth.tenantId, { requireEnabled: false }); } catch (e) { return { ok: false, message: (e as Error).message }; }
      try {
        const emps = await zenithApi.ping(c);
        const message = `Conectado. Empresas do grupo no Zenith: ${emps.map((e) => e.nome).join(', ') || 'nenhuma cadastrada'}.`;
        await logEvent(app.db, auth.tenantId, 'zenith', 'recebido', `Teste de conexão: ${message}`);
        return { ok: true, message };
      } catch (e) {
        await logEvent(app.db, auth.tenantId, 'zenith', 'erro', `Teste de conexão: ${(e as Error).message}`);
        return { ok: false, message: (e as Error).message };
      }
    },
  }),
];
