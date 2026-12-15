/**
 * Formulário do site (pedido do Paulo, 15/12: "fale conosco" do WordPress da BKT entrando no CRM numa etapa específica).
 * Depois que o lead é criado, se a integração tem "Onde o contato entra" = uma etapa do funil, o lead vira
 * oportunidade nessa etapa, no nome do responsável configurado, com uma tarefa de retorno (ligação) para hoje.
 * Se algo impedir (responsável inativo, fora da jornada, campo obrigatório do funil), o contato fica como lead
 * e o motivo aparece nos eventos da integração: nenhum formulário se perde.
 */
import type { FastifyRequest } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import type { DB, DbOrTx } from '../db/client';
import type { Config } from '../config';
import * as s from '../db/schema';
import { authForUser } from '../http/context';
import { unprocessable } from '../http/errors';
import { runAutomations } from './automations';
import { pipelinesOf } from './instructions';
import { logEvent } from './integrations';
import { createOpportunity } from './opportunities';

/** Valor guardado na configuração: "<id do funil>:<chave da etapa>"; vazio = só lead. */
export function parseEntryStage(v?: string | null) {
  const m = /^([0-9a-f-]{36}):([A-Za-z0-9_-]{1,80})$/.exec(v ?? '');
  return m ? { pipelineId: m[1]!, stage: m[2]! } : null;
}

/** Confere a etapa escolhida ao salvar: funil ativo, etapa aberta e responsável definido. */
export async function assertEntryStage(db: DbOrTx, tenantId: string, config: Record<string, string | null>) {
  const raw = config.entryStage;
  if (!raw) return;
  const entry = parseEntryStage(raw);
  const pipe = entry && (await pipelinesOf(db, tenantId)).find((p) => p.id === entry.pipelineId);
  const stage = pipe?.stages.find((st) => st.key === entry!.stage);
  if (!pipe || !stage) throw unprocessable('Etapa de entrada inválida.', [{ path: 'config.entryStage', message: 'Escolha um funil ativo e uma etapa dele' }]);
  if (stage.kind !== 'open') throw unprocessable('A etapa de entrada precisa ser uma etapa aberta.', [{ path: 'config.entryStage', message: 'Ganha ou perdida não recebe contato novo' }]);
  if (!config.defaultOwnerId) throw unprocessable('Para entrar como oportunidade, escolha o responsável.', [{ path: 'config.defaultOwnerId', message: 'Toda oportunidade tem um responsável' }]);
}

type NewLead = { leadId: string; contactId: string; ownerId: string | null; sourceId: string; channel: string; title: string; notes: string | null };

/** Site e Meta (Lead Ads): o lead recém-criado vira oportunidade na etapa configurada. */
export async function promoteSiteLead(db: DB, config: Config, req: FastifyRequest, integ: typeof s.integrations.$inferSelect, lead: NewLead) {
  const kind = integ.kind as 'site' | 'meta';
  const entry = parseEntryStage(integ.config.entryStage);
  if (!entry) return null;
  const keep = (why: string) => logEvent(db, integ.tenantId, kind, 'aviso', `${lead.title}: ficou como lead (${why}).`, lead.leadId).then(() => null);
  if (!lead.ownerId) return keep('sem responsável configurado');
  const auth = await authForUser(db, integ.tenantId, lead.ownerId);
  if (!auth) return keep('responsável inativo');
  const pipe = (await pipelinesOf(db, integ.tenantId)).find((p) => p.id === entry.pipelineId);
  const stage = pipe?.stages.find((st) => st.key === entry.stage && st.kind === 'open');
  if (!pipe || !stage) return keep('a etapa configurada não existe mais');
  // a auditoria da criação registra o responsável como autor, com o IP e o código da requisição do formulário
  const asOwner = Object.assign(Object.create(req) as FastifyRequest, { auth });
  try {
    const oppId = await db.transaction(async (tx) => {
      const opp = await createOpportunity(tx, auth, asOwner, {
        contactId: lead.contactId, leadId: lead.leadId, ownerId: lead.ownerId, sourceId: lead.sourceId, campaignId: null,
        reasons: [], title: `${lead.title} — ${kind === 'meta' ? 'anúncio Facebook/Instagram' : 'contato pelo site'}`, channel: lead.channel, pipelineId: pipe.id, stage: stage.key,
      });
      await tx.update(s.leads).set({ status: 'convertido', convertedOpportunityId: opp.id, updatedAt: new Date() }).where(and(eq(s.leads.id, lead.leadId), eq(s.leads.tenantId, integ.tenantId)));
      await tx.insert(s.activities).values({
        tenantId: integ.tenantId, type: 'ligacao', title: kind === 'meta' ? 'Retornar contato do anúncio' : 'Retornar contato do site', priority: 'alta', dueAt: new Date(),
        notes: lead.notes, ownerId: lead.ownerId!, opportunityId: opp.id, leadId: lead.leadId, contactId: lead.contactId,
      });
      return opp.id;
    });
    await logEvent(db, integ.tenantId, kind, 'oportunidade_criada', `${lead.title} → ${pipe.name} › ${stage.name}`, lead.leadId);
    await runAutomations(db, config, integ.tenantId, lead.ownerId, oppId, { type: 'criada' }).catch((e) => req.log.warn({ err: e }, 'automações do formulário do site'));
    return oppId;
  } catch (e) {
    return keep((e as Error).message.slice(0, 200));
  }
}

/**
 * O mesmo contato preencheu de novo e já tinha lead aberto (ainda não convertido): com etapa configurada,
 * esse lead também vai para o funil (senão a pessoa ficaria parada na fila de leads para sempre).
 */
export async function promoteOpenLead(db: DB, config: Config, req: FastifyRequest, integ: typeof s.integrations.$inferSelect, leadId: string, message: string | null) {
  if (!parseEntryStage(integ.config.entryStage)) return null;
  const [l] = await db.select({ id: s.leads.id, contactId: s.leads.contactId, ownerId: s.leads.ownerId, sourceId: s.leads.sourceId, channel: s.leads.channel, status: s.leads.status, converted: s.leads.convertedOpportunityId, notes: s.leads.notes, name: s.contacts.name })
    .from(s.leads).innerJoin(s.contacts, eq(s.contacts.id, s.leads.contactId))
    .where(and(eq(s.leads.id, leadId), eq(s.leads.tenantId, integ.tenantId), isNull(s.leads.convertedOpportunityId))).limit(1);
  if (!l || l.status === 'convertido' || l.status === 'descartado') return null;
  let sourceId = l.sourceId;
  if (!sourceId) {
    const [src] = await db.select({ id: s.leadSources.id }).from(s.leadSources).where(eq(s.leadSources.tenantId, integ.tenantId)).limit(1);
    sourceId = src?.id ?? null;
  }
  if (!sourceId) return null;
  const notes = [message, l.notes].filter(Boolean).join('\n\n') || null;
  return promoteSiteLead(db, config, req, integ, {
    leadId: l.id, contactId: l.contactId, ownerId: l.ownerId ?? integ.config.defaultOwnerId ?? null, sourceId,
    channel: l.channel ?? (integ.config.sourceName || 'Site'), title: l.name, notes,
  });
}
