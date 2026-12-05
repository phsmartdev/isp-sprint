/**
 * Zenith: espelho do contrato, envio e REENVIO AUTOMÁTICO (ADR-097/098).
 * Depois do primeiro envio manual, qualquer mudança no que o Zenith recebe (contrato, cadastro Zenith, conta, CNPJ,
 * ICP, filial) é reenviada sozinha: ao salvar o contrato ou a conta, e na rotina diária (pega o que muda em outros
 * lugares, como o Score IPC). A "impressão digital" do que foi enviado evita reenvio sem mudança.
 */
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { needsZenith, zenithFields, zenithContractNumber, zenithContractPayload, matchZenithCompany, type ZenithContract } from '@isp/domain';
import type { AuthContext } from '../http/context';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { addEvent, currentVersion } from './contracts';
import { integrationRow, logEvent } from './integrations';
import { zenithApi, zenithConfig, ZenithError, type ZenithCfg } from './zenith';

type ContractRow = typeof s.contracts.$inferSelect;

export const SLA_FIELD = { disponibilidade: 'availabilityPct', perda_pacotes: 'packetLossPct' } as const;


/** Espelho do contrato no formato do Zenith (usado pela tela e pelo envio). */
export async function mirrorOf(db: DbOrTx, auth: Pick<AuthContext, 'tenantId'>, c: ContractRow) {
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
export type Mirror = Extract<Awaited<ReturnType<typeof mirrorOf>>, { applicable: true }>;
export async function sendToZenith(db: DbOrTx, cfg: ZenithCfg, auth: Pick<AuthContext, 'tenantId'>, m: Mirror) {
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
    const found = await zenithApi.findContrato(cfg, m.number!);
    if (found && found.cliente !== clienteId) {
      throw new ZenithError(`O Zenith já tem o contrato ${m.number} cadastrado para outro cliente${found.cliente_nome ? ` (${found.cliente_nome})` : ''}. Confira o número ou o cliente no Zenith antes de enviar.`, 422);
    }
    if (found) { contratoId = found.id; action = 'vinculado'; await zenithApi.updateContrato(cfg, contratoId, payload); }
    else { contratoId = (await zenithApi.createContrato(cfg, payload)).id; action = 'criado'; }
  }
  return { clienteId, contratoId, action, payload: { cliente: clienteBody, contrato: payload, empresa: emp.nome } };
}


/** Impressão digital do que vai ao Zenith (sem ids do Zenith): muda quando qualquer dado enviado muda. */
export function zenithFingerprint(m: Mirror) {
  const z = m.zenith!;
  const data = { nome: m.client.name, cnpj: (m.client.document ?? '').replace(/\D/g, ''), icp: m.ipc, holder: z.holderCompany, contrato: zenithContractPayload(z, { number: m.number ?? '', clienteId: 0, empresaId: null }) };
  return createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 32);
}

/** Envia e registra (manual ou automático). Retorna o resultado para a tela. */
export async function runZenithSend(db: DbOrTx, cfg: ZenithCfg, tenantId: string, m: Mirror, actorId: string | null, auto: boolean) {
  const fingerprint = zenithFingerprint(m);
  const prefix = auto ? 'Atualização automática: ' : '';
  try {
    const r = await sendToZenith(db, cfg, { tenantId }, m);
    const msg = prefix + (r.action === 'criado' ? `Contrato ${m.number} criado no Zenith (nº interno ${r.contratoId}).` : r.action === 'vinculado' ? `Contrato ${m.number} já existia no Zenith: vinculado e atualizado.` : `Contrato ${m.number} atualizado no Zenith.`);
    await db.insert(s.zenithSyncs).values({ tenantId, contractId: m.contract.id, versionId: m.version.id, status: 'ok', action: r.action, zenithClienteId: r.clienteId, zenithContratoId: r.contratoId, message: msg, payload: { ...r.payload, fingerprint, auto }, actorId });
    await addEvent(db, tenantId, m.contract.id, actorId, 'zenith', msg, { action: r.action, zenithContratoId: r.contratoId, auto });
    await logEvent(db, tenantId, 'zenith', 'recebido', msg);
    return { ok: true as const, message: msg, action: r.action, zenithContratoId: r.contratoId };
  } catch (e) {
    if (!(e instanceof ZenithError)) throw e;
    const msg = prefix + e.message;
    await db.insert(s.zenithSyncs).values({ tenantId, contractId: m.contract.id, versionId: m.version.id, status: 'erro', message: msg.slice(0, 1000), payload: { contrato: zenithContractPayload(m.zenith!, { number: m.number ?? '', clienteId: 0, empresaId: null }), fingerprint, auto }, actorId });
    await logEvent(db, tenantId, 'zenith', 'erro', msg);
    return { ok: false as const, message: msg };
  }
}

/** Último envio com sucesso do contrato (ou null: nunca foi ao Zenith, então nada é reenviado sozinho). */
export async function lastZenithOk(db: DbOrTx, contractId: string) {
  const [r] = await db.select().from(s.zenithSyncs).where(and(eq(s.zenithSyncs.contractId, contractId), eq(s.zenithSyncs.status, 'ok'))).orderBy(desc(s.zenithSyncs.createdAt)).limit(1);
  return r ?? null;
}

/**
 * Reenvio automático dos contratos indicados que já estão no Zenith e mudaram desde o último envio.
 * Nunca lança: falhas ficam no histórico do contrato (e a pendência aparece na aba Zenith).
 */
export async function zenithAutoSync(db: DbOrTx, tenantId: string, contractIds: string[], actorId: string | null) {
  if (!contractIds.length) return { sent: 0, failed: 0, skipped: 0 };
  const integ = await integrationRow(db, tenantId, 'zenith').catch(() => null);
  if (!integ?.enabled) return { sent: 0, failed: 0, skipped: contractIds.length };
  let cfg: ZenithCfg;
  try { cfg = await zenithConfig(db, tenantId); } catch { return { sent: 0, failed: 0, skipped: contractIds.length }; }
  const out = { sent: 0, failed: 0, skipped: 0 };
  for (const id of contractIds) {
    try {
      const last = await lastZenithOk(db, id);
      if (!last) { out.skipped++; continue; }
      const [c] = await db.select().from(s.contracts).where(and(eq(s.contracts.id, id), eq(s.contracts.tenantId, tenantId))).limit(1);
      if (!c) { out.skipped++; continue; }
      const m = await mirrorOf(db, { tenantId }, c);
      if (!m.applicable || m.missing.length || !m.number) { out.skipped++; continue; }
      const fp = zenithFingerprint(m);
      if ((last.payload as { fingerprint?: string } | null)?.fingerprint === fp) { out.skipped++; continue; }
      // a última tentativa automática já falhou com estes mesmos dados: não insiste a cada salvamento (a rotina diária tenta de novo)
      const r = await runZenithSend(db, cfg, tenantId, m, actorId, true);
      if (r.ok) out.sent++; else out.failed++;
    } catch { out.failed++; }
  }
  return out;
}

/** Contratos de uma conta que já foram ao Zenith (para reenviar quando nome, CNPJ ou ICP mudam). */
export async function zenithContractsOfContact(db: DbOrTx, tenantId: string, contactId: string) {
  const rows = await db.selectDistinct({ id: s.zenithSyncs.contractId }).from(s.zenithSyncs).innerJoin(s.contracts, eq(s.contracts.id, s.zenithSyncs.contractId))
    .where(and(eq(s.zenithSyncs.tenantId, tenantId), eq(s.zenithSyncs.status, 'ok'), eq(s.contracts.contactId, contactId)));
  return rows.map((r) => r.id);
}

/** Rotina diária: todos os contratos já enviados do tenant. */
export async function zenithDailySweep(db: DbOrTx, tenantId: string) {
  const rows = await db.selectDistinct({ id: s.zenithSyncs.contractId }).from(s.zenithSyncs).where(and(eq(s.zenithSyncs.tenantId, tenantId), eq(s.zenithSyncs.status, 'ok')));
  return zenithAutoSync(db, tenantId, rows.map((r) => r.id), null);
}
