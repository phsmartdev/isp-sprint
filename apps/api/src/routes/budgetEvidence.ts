/** Central de evidências do orçamento: o que falta, o que espera validação, e o dossiê de cada operação. */
import { eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { EVIDENCE_STATES, type EvidenceState } from '@isp/domain';
import * as s from '../db/schema';
import { atomicWrites, defineRoute, IdParams } from '../http/route';
import { forbidden, unprocessable } from '../http/errors';
import { audit } from '../services/audit';
import { costCentersOf, decidesStages, isFinance, logBudget } from '../services/budget';
import { DocInput, decideEvidence, grantException, mayValidate, openEvidence, readEvidence, saveEvidence, stateSql, targetOf } from '../services/budgetEvidence';
import { DOSSIER_ENTITIES, dossierOf, dossierZip } from '../services/budgetDossier';

const M = { module: 'orcamento' as const, tag: 'Orçamento' }, uuid = z.string().uuid();
const DossierParams = z.object({ entity: z.enum(DOSSIER_ENTITIES), id: uuid });
type Row = { entity: 'gasto' | 'pagamento'; id: string; day: string; description: string; cents: number; center_id: string; center_code: string; center_name: string; created_by: string | null; created_name: string | null; state: EvidenceState; doc_id: string | null; doc_name: string | null; doc_by: string | null; doc_by_name: string | null; doc_note: string | null; doc_version: number | null; has_file: boolean; repeated: string | null };

export const budgetEvidenceRoutes = atomicWrites([
  defineRoute({
    method: 'GET', url: '/budget/evidences', summary: 'Despesas e pagamentos do período com a situação do documento, e a contagem por situação', ...M,
    query: z.object({ year: z.coerce.number().int().min(2020).max(2100), quarter: z.coerce.number().int().min(1).max(4).optional(), costCenterId: uuid.optional(), state: z.enum(EVIDENCE_STATES).optional(), page: z.coerce.number().int().min(1).max(10_000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }),
    handler: async ({ app, auth, query: q }) => {
      const leader = auth.budget?.role === 'lideranca', ccs = (await costCentersOf(app.db, auth, true)).filter((c) => c.kind !== 'area'), ids = ccs.filter((c) => !q.costCenterId || c.id === q.costCenterId).map((c) => c.id);
      const from = `${q.year}-${String(((q.quarter ?? 1) - 1) * 3 + 1).padStart(2, '0')}-01`, until = !q.quarter || q.quarter === 4 ? `${q.year + 1}-01-01` : `${q.year}-${String(q.quarter * 3 + 1).padStart(2, '0')}-01`;
      const centers = ids.length ? sql`in (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})` : sql`= null`;
      const ops: SQL = sql`with ops as (
        select 'gasto'::text entity, e.id, e.occurred_on as day, e.description, e.amount_cents cents, e.cost_center_id, e.created_by, ${stateSql('gasto', sql`e.id`)} state from budget_expenses e
          where e.tenant_id = ${auth.tenantId} and e.status = 'valido' and e.cost_center_id ${centers} and e.occurred_on >= ${from} and e.occurred_on < ${until}
        ${leader ? sql`` : sql`union all
        select 'pagamento', p.id, p.paid_on, l.what, p.amount_cents, l.cost_center_id, p.created_by, ${stateSql('pagamento', sql`p.id`)} from budget_payments p join budget_lines l on l.id = p.line_id
          where p.tenant_id = ${auth.tenantId} and p.kind = 'pagamento' and l.cost_center_id ${centers} and p.paid_on >= ${from} and p.paid_on < ${until} and not exists (select 1 from budget_payments r where r.reverses_id = p.id)`})`;
      const counts = (await app.db.execute(sql`${ops} select state, count(*)::int n, coalesce(sum(cents), 0)::float8 cents from ops group by state`)).rows as { state: EvidenceState; n: number; cents: number }[];
      const rows = (await app.db.execute(sql`${ops} select o.entity, o.id, to_char(o.day, 'YYYY-MM-DD') as day, o.description, o.cents::float8 cents, c.id center_id, c.code center_code, c.name center_name, o.created_by, u.name created_name, o.state,
          b.id doc_id, b.name doc_name, b.created_by doc_by, bu.name doc_by_name, b.decision_note doc_note, b.version doc_version, coalesce(b.size > 0, false) has_file,
          case when o.entity = 'gasto' and b.sha256 is not null then (select x.description from budget_documents t join budget_expenses x on x.id = t.entity_id and x.status = 'valido' where t.tenant_id = ${auth.tenantId} and t.cost_center_id = o.cost_center_id and t.sha256 = b.sha256 and t.entity = 'gasto' and t.entity_id <> o.id limit 1) end repeated
        from ops o join cost_centers c on c.id = o.cost_center_id left join users u on u.id = o.created_by
        left join lateral (select * from budget_documents d where d.entity = o.entity and d.entity_id = o.id and d.status <> 'substituida' and d.deleted_at is null order by d.version desc limit 1) b on true left join users bu on bu.id = b.created_by
        where ${q.state ? sql`o.state = ${q.state}` : sql`true`} order by o.day desc, o.id limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`)).rows as Row[];
      const by = Object.fromEntries(EVIDENCE_STATES.map((k) => { const c = counts.find((x) => x.state === k); return [k, { count: c?.n ?? 0, cents: c?.cents ?? 0 }]; })) as Record<EvidenceState, { count: number; cents: number }>;
      return {
        summary: by, total: q.state ? by[q.state].count : counts.reduce((a, c) => a + c.n, 0), page: q.page, pageSize: q.pageSize, centers: ccs.map((c) => ({ id: c.id, code: c.code, name: c.name })), canExcept: decidesStages(auth).includes('diretoria'),
        items: rows.map((r) => ({ entity: r.entity, id: r.id, day: r.day, description: r.description, amountCents: r.cents, center: { id: r.center_id, code: r.center_code, name: r.center_name }, createdByName: r.created_name, state: r.state, repeatedIn: r.repeated,
          doc: r.doc_id ? { id: r.doc_id, name: r.doc_name!, byName: r.doc_by_name, note: r.doc_note, version: r.doc_version!, hasFile: r.has_file } : null,
          can: { send: r.state !== 'validada' && (r.entity === 'gasto' || isFinance(auth)), validate: !!r.doc_id && (r.state === 'enviada' || r.state === 'validada') && mayValidate(auth, { uploadedBy: r.doc_by, createdBy: r.created_by }) } })),
      };
    },
  }),
  defineRoute({
    method: 'POST', url: '/budget/evidences', summary: 'Anexa ou troca o documento de uma despesa, pagamento ou compra. A versão anterior continua guardada', ...M, bodyLimit: 8_000_000,
    body: z.object({ entity: z.enum(['gasto', 'pagamento', 'compra']), entityId: uuid, kind: z.enum(['cotacao', 'pedido', 'nota_fiscal', 'entrega', 'comprovante', 'outro']).optional(), doc: DocInput }),
    handler: async ({ app, auth, body, reply }) => {
      const t = await targetOf(app.db, auth, body.entity, body.entityId, 'enviar');
      if (body.entity === 'gasto') { const [e] = await app.db.select({ status: s.budgetExpenses.status }).from(s.budgetExpenses).where(eq(s.budgetExpenses.id, body.entityId)); if (e!.status === 'cancelado') throw unprocessable('Despesa cancelada não recebe documento.'); }
      const r = await saveEvidence(app.db, auth, t, body.kind ?? (body.entity === 'pagamento' ? 'comprovante' : body.entity === 'gasto' ? 'nota_fiscal' : 'outro'), readEvidence(body.doc));
      reply.code(201); return r;
    },
  }),
  defineRoute({
    method: 'POST', url: '/budget/evidences/exception', summary: 'Diretoria autoriza uma despesa ou pagamento sem documento, com motivo', ...M, body: z.object({ entity: z.enum(['gasto', 'pagamento']), entityId: uuid, reason: z.string().trim().min(10, 'Explique o motivo (pelo menos 10 caracteres).').max(1000) }),
    handler: async ({ app, auth, body, reply }) => { const r = await grantException(app.db, auth, await targetOf(app.db, auth, body.entity, body.entityId, 'ver'), body.reason); reply.code(201); return r; },
  }),
  defineRoute({
    method: 'POST', url: '/budget/evidences/:id/decide', summary: 'Valida ou recusa um documento. Quem enviou ou lançou não decide', ...M, params: IdParams,
    body: z.object({ decision: z.enum(['validar', 'recusar']), note: z.string().trim().max(1000).nullable().optional() }).refine((b) => b.decision === 'validar' || (b.note ?? '').length >= 5, { message: 'Diga o que está errado no documento.', path: ['note'] }),
    handler: async ({ app, auth, params, body }) => decideEvidence(app.db, auth, params.id, body.decision, body.note || null),
  }),
  defineRoute({
    method: 'GET', url: '/budget/documents/:id', summary: 'Abre um documento do orçamento. O acesso fica registrado', ...M, params: IdParams,
    handler: async ({ app, auth, params, reply }) => { const f = await openEvidence(app.db, auth, params.id); return reply.header('content-type', f.mime).header('x-content-type-options', 'nosniff').header('cache-control', 'private, no-store').header('content-disposition', `attachment; filename="${encodeURIComponent(f.name)}"`).send(f.data); },
  }),
  defineRoute({
    method: 'GET', url: '/budget/dossier/:entity/:id', summary: 'Dossiê de um lançamento, despesa ou compra: valores, participantes, decisões, documentos, pendências e linha do tempo', ...M, params: DossierParams,
    handler: async ({ app, auth, params }) => dossierOf(app.db, auth, params.entity, params.id),
  }),
  defineRoute({
    method: 'GET', url: '/budget/dossier/:entity/:id/export', summary: 'Pacote de auditoria em ZIP: relatório, inventário com SHA-256 e documentos', ...M, params: DossierParams,
    handler: async ({ app, auth, params, req, reply }) => {
      if (!auth.actions.exportar) throw forbidden('Seu perfil não pode exportar.');
      const x = await dossierOf(app.db, auth, params.entity, params.id); if (!x.canExport) throw forbidden('A Liderança consulta o dossiê na tela.');
      if (!auth.actions.ver_financeiro) throw forbidden('O pacote tem valores e documentos financeiros, e seu perfil não vê valores.');
      const zip = await dossierZip(app.db, auth, x), t = await targetOf(app.db, auth, params.entity, params.id, 'ver');
      await logBudget(app.db, auth, t.costCenterId, params.entity, params.id, 'exportado', `Dossiê de “${x.title}” exportado com ${x.evidences.filter((k) => k.hasFile).length} documento(s).`);
      await audit(app.db, req, { action: 'budget.dossier_export', entityType: `budget_${params.entity}`, entityId: params.id });
      return reply.header('content-type', 'application/zip').header('cache-control', 'private, no-store').header('content-disposition', `attachment; filename="dossie-${(x.code ?? params.id.slice(0, 8)).toLowerCase()}.zip"`).send(zip);
    },
  }),
]);
