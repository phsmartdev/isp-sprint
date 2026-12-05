/**
 * Integração Zenith — preparação dos campos. Monta, a partir do CRM e do cadastro Zenith do contrato, exatamente o que
 * as telas do Zenith pedem (Novo Cliente e Modelagem de Contrato) e aponta o que falta. Ainda não envia: o envio
 * depende da API do Zenith (endpoints e autenticação a receber).
 */
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { needsZenith, SLA_DEFAULTS, SLA_METRIC_LABELS, DEFAULT_ZENITH_LISTS, ZENITH_MODALITIES, normalizeZenith, zenithErrors, zenithFields, zenithContractNumber, zenithContractPayload, zenithNotSent, matchZenithCompany, type ZenithContract, type ZenithLists } from '@isp/domain';
import { unprocessable } from '../http/errors';
import { addEvent } from '../services/contracts';
import { integrationRow, logEvent } from '../services/integrations';
import { zenithApi, zenithConfig, ZenithError, type ZenithCfg } from '../services/zenith';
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
  slaType: z.string().trim().max(120), availabilityPct: z.number().min(0).max(100).nullable().default(null), packetLossPct: z.number().min(0).max(100).nullable().default(null), techContact: Contact, adminContact: Contact,
}).superRefine((v, ctx) => { for (const e of zenithErrors(v as ZenithContract)) ctx.addIssue({ code: 'custom', path: e.path.split('.'), message: `Cadastro Zenith: ${e.message}` }); })
  .transform((v) => normalizeZenith(v as ZenithContract));

export async function zenithListsOf(db: DbOrTx, tenantId: string): Promise<ZenithLists> {
  const [r] = await db.select({ v: sql<ZenithLists | null>`${s.contractSettings.settings} -> 'zenith'` }).from(s.contractSettings).where(eq(s.contractSettings.tenantId, tenantId)).limit(1);
  return { ...DEFAULT_ZENITH_LISTS, ...(r?.v ?? {}) };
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

const SLA_FIELD = { disponibilidade: 'availabilityPct', perda_pacotes: 'packetLossPct' } as const;


/** Espelho do contrato no formato do Zenith (usado pela tela e pelo envio). */
async function mirrorOf(db: DbOrTx, auth: AuthContext, contractId: string) {
  const c = await loadContract(db, auth, contractId);
  const v = await currentVersion(db, c);
  if (!needsZenith(v.serviceType)) return { applicable: false as const, serviceType: v.serviceType };
  const [contact] = await db.select({ name: s.contacts.name, document: s.contacts.document }).from(s.contacts).where(eq(s.contacts.id, c.contactId)).limit(1);
  const [csa] = await db.select({ snap: s.csAccounts.snapshot }).from(s.csAccounts).where(and(eq(s.csAccounts.tenantId, auth.tenantId), eq(s.csAccounts.contactId, c.contactId))).limit(1);
  let ipc = ((csa?.snap as { ipc?: { total?: number | null } } | null)?.ipc?.total) ?? null;
  if (ipc == null) {
    const [a] = await db.select({ score: s.csAssessments.score }).from(s.csAssessments).where(and(eq(s.csAssessments.tenantId, auth.tenantId), eq(s.csAssessments.contactId, c.contactId), eq(s.csAssessments.kind, 'ipc'), eq(s.csAssessments.level, 'completa'))).orderBy(desc(s.csAssessments.createdAt)).limit(1);
    ipc = a?.score ?? null;
  }
  // subclientes: contas das quais este cliente é matriz/controladora
  const subs = await db.select({ name: s.contacts.name, document: s.contacts.document }).from(s.accountRelations).innerJoin(s.contacts, eq(s.contacts.id, s.accountRelations.toContactId))
    .where(and(eq(s.accountRelations.tenantId, auth.tenantId), eq(s.accountRelations.fromContactId, c.contactId), eq(s.accountRelations.kind, 'matriz'), eq(s.accountRelations.active, true)));
  const slaRows = await db.select({ metric: s.contractSlas.metric, target: s.contractSlas.target }).from(s.contractSlas)
    .where(and(eq(s.contractSlas.contractId, c.id), isNull(s.contractSlas.supersededAt), inArray(s.contractSlas.metric, Object.keys(SLA_FIELD)))).orderBy(desc(s.contractSlas.createdAt));
  const slas = { availabilityPct: null as number | null, packetLossPct: null as number | null };
  for (const r of slaRows) { const k = SLA_FIELD[r.metric as keyof typeof SLA_FIELD]; if (slas[k] == null) slas[k] = r.target; }
  const zenith = (v.zenith as ZenithContract | null) ?? null;
  const out = zenithFields({ client: { name: contact?.name ?? '', document: contact?.document ?? null, ipc, subclients: subs }, contract: { number: v.number, zenith }, slas });
  return {
    applicable: true as const, serviceType: v.serviceType, contract: c, version: v, zenith, ipc, client: { name: contact?.name ?? '', document: contact?.document ?? null },
    number: zenithContractNumber(v.number, (v as { startAt?: string | null }).startAt ?? null), ...out,
  };
}

const fmtCnpj = (d: string) => (d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : d);

/** Envia (ou atualiza) cliente e contrato no Zenith. Idempotente: reaproveita os ids do último envio ou encontra pelo CNPJ/número. */
async function sendToZenith(db: DbOrTx, cfg: ZenithCfg, auth: AuthContext, m: Extract<Awaited<ReturnType<typeof mirrorOf>>, { applicable: true }>) {
  const z = m.zenith!;
  const [last] = await db.select().from(s.zenithSyncs).where(and(eq(s.zenithSyncs.contractId, m.contract.id), eq(s.zenithSyncs.status, 'ok'))).orderBy(desc(s.zenithSyncs.createdAt)).limit(1);
  const doc = (m.client.document ?? '').replace(/\D/g, '');
  // 1. cliente
  const clienteBody = { nome: m.client.name.slice(0, 255), icp: m.ipc };
  let clienteId = last?.zenithClienteId ?? (await zenithApi.findCliente(cfg, doc))?.id ?? null;
  if (clienteId) {
    try { await zenithApi.updateCliente(cfg, clienteId, clienteBody); }
    catch (e) { if ((e as ZenithError).httpStatus !== 404) throw e; clienteId = (await zenithApi.findCliente(cfg, doc))?.id ?? null; }
  }
  if (!clienteId) clienteId = (await zenithApi.createCliente(cfg, { ...clienteBody, cnpj: fmtCnpj(doc), criado_no_crm: new Date(m.contract.createdAt as unknown as string).toISOString().slice(0, 10) })).id;
  // 2. empresa detentora = filial da oportunidade
  const [branch] = await db.select({ cnpj: s.salesBranches.cnpj }).from(s.salesBranches).where(and(eq(s.salesBranches.tenantId, auth.tenantId), eq(s.salesBranches.name, z.holderCompany))).limit(1);
  const emp = matchZenithCompany(await zenithApi.empresas(cfg), { name: z.holderCompany, document: branch?.cnpj ?? null });
  if (!emp) throw new ZenithError(`A empresa detentora "${z.holderCompany}" não foi encontrada em Empresas do Grupo no Zenith. Cadastre-a lá (com o CNPJ da filial) e envie de novo.`, 422);
  // 3. contrato
  const payload = zenithContractPayload(z, { number: m.number!, clienteId, empresaId: emp.id });
  let contratoId = last?.zenithContratoId ?? null;
  let action: 'criado' | 'atualizado' | 'vinculado' = 'atualizado';
  if (contratoId) {
    try { await zenithApi.updateContrato(cfg, contratoId, payload); }
    catch (e) { if ((e as ZenithError).httpStatus !== 404) throw e; contratoId = null; }
  }
  if (!contratoId) {
    const found = await zenithApi.findContrato(cfg, m.number!, clienteId);
    if (found) { contratoId = found.id; action = 'vinculado'; await zenithApi.updateContrato(cfg, contratoId, payload); }
    else { contratoId = (await zenithApi.createContrato(cfg, payload)).id; action = 'criado'; }
  }
  return { clienteId, contratoId, action, payload: { cliente: clienteBody, contrato: payload, empresa: emp.nome } };
}

export const zenithRoutes = [
  defineRoute({
    method: 'GET', url: '/contracts/zenith-lists', summary: 'Listas do cadastro Zenith (empresas detentoras e tipos de SLA)', tag: 'Contratos', module: 'contratos',
    handler: async ({ app, auth }) => zenithListsOf(app.db, auth.tenantId),
  }),
  defineRoute({
    method: 'PUT', url: '/admin/contract-settings/zenith', summary: 'Salva as listas do cadastro Zenith', tag: 'Contratos', module: 'configuracoes', min: 'total',
    body: z.object({ holders: z.array(z.string().trim().min(2).max(200)).max(50), slaTypes: z.array(z.string().trim().min(2).max(120)).min(1, 'Deixe ao menos um tipo de SLA').max(50) }),
    handler: async ({ app, auth, body, req }) => {
      const v = { holders: [...new Set(body.holders)], slaTypes: [...new Set(body.slaTypes)] };
      await app.db.insert(s.contractSettings).values({ tenantId: auth.tenantId, settings: { zenith: v }, updatedBy: auth.userId })
        .onConflictDoUpdate({ target: s.contractSettings.tenantId, set: { settings: sql`${s.contractSettings.settings} || ${JSON.stringify({ zenith: v })}::jsonb`, updatedBy: auth.userId, updatedAt: new Date() } });
      await audit(app.db, req, { action: 'contract.settings.zenith', entityType: 'tenant', entityId: auth.tenantId, metadata: v });
      return v;
    },
  }),
  defineRoute({
    method: 'GET', url: '/contracts/:id/zenith', summary: 'Espelho do Zenith: cada campo com valor, origem (CRM ou cadastro Zenith) e pendências', tag: 'Contratos', module: 'contratos', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const m = await mirrorOf(app.db, auth, params.id);
      if (!m.applicable) return { applicable: false as const, serviceType: m.serviceType, fields: [], missing: [], ready: false, zenith: null, sending: 'desligado' as const, link: null, history: [], notSent: [] };
      const integ = await integrationRow(app.db, auth.tenantId, 'zenith');
      const history = await app.db.select({ id: s.zenithSyncs.id, status: s.zenithSyncs.status, action: s.zenithSyncs.action, message: s.zenithSyncs.message, zenithClienteId: s.zenithSyncs.zenithClienteId, zenithContratoId: s.zenithSyncs.zenithContratoId, createdAt: s.zenithSyncs.createdAt, actorName: s.users.name })
        .from(s.zenithSyncs).leftJoin(s.users, eq(s.users.id, s.zenithSyncs.actorId)).where(eq(s.zenithSyncs.contractId, m.contract.id)).orderBy(desc(s.zenithSyncs.createdAt)).limit(10);
      const link = history.find((h) => h.status === 'ok') ?? null;
      return {
        applicable: true as const, serviceType: m.serviceType, fields: m.fields, missing: m.missing, ready: !m.missing.length, zenith: m.zenith,
        sending: integ.enabled && integ.config.baseUrl ? ('pronto' as const) : ('desligado' as const),
        number: m.number, link, history, notSent: zenithNotSent(m.zenith),
      };
    },
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/zenith/send', summary: 'Envia (ou atualiza) o cliente e o contrato no Zenith', tag: 'Contratos', module: 'contratos', params: IdParams,
    handler: async ({ app, auth, params, req }) => {
      const m = await mirrorOf(app.db, auth, params.id);
      if (!m.applicable) throw unprocessable('Só contratos de serviços de telecom vão para o Zenith.');
      if (m.missing.length) throw unprocessable(`Complete antes de enviar: ${m.missing.join(', ')}.`);
      if (!m.number) throw unprocessable('O contrato precisa de número para ir ao Zenith.');
      const cfg = await zenithConfig(app.db, auth.tenantId);
      try {
        const r = await sendToZenith(app.db, cfg, auth, m);
        const msg = r.action === 'criado' ? `Contrato ${m.number} criado no Zenith (nº interno ${r.contratoId}).` : r.action === 'vinculado' ? `Contrato ${m.number} já existia no Zenith: vinculado e atualizado.` : `Contrato ${m.number} atualizado no Zenith.`;
        await app.db.insert(s.zenithSyncs).values({ tenantId: auth.tenantId, contractId: m.contract.id, versionId: m.version.id, status: 'ok', action: r.action, zenithClienteId: r.clienteId, zenithContratoId: r.contratoId, message: msg, payload: r.payload, actorId: auth.userId });
        await addEvent(app.db, auth.tenantId, m.contract.id, auth.userId, 'zenith', msg, { action: r.action, zenithContratoId: r.contratoId });
        await logEvent(app.db, auth.tenantId, 'zenith', 'recebido', msg);
        await audit(app.db, req, { action: 'contract.zenith.send', entityType: 'contract', entityId: m.contract.id, metadata: { action: r.action, zenithContratoId: r.contratoId } });
        return { ok: true as const, message: msg, action: r.action, zenithContratoId: r.contratoId };
      } catch (e) {
        if (!(e instanceof ZenithError)) throw e;
        await app.db.insert(s.zenithSyncs).values({ tenantId: auth.tenantId, contractId: m.contract.id, versionId: m.version.id, status: 'erro', message: e.message.slice(0, 1000), actorId: auth.userId });
        await logEvent(app.db, auth.tenantId, 'zenith', 'erro', e.message);
        return { ok: false as const, message: e.message };
      }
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
