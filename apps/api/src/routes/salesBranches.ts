/** Filiais da venda (ex.: BKT Soluções, UPNET): lista da empresa, mantida pela gerência. Desativar não apaga histórico. */
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { FISCAL_KINDS, TAX_REGIMES, TAX_REGIME_LABELS, isValidCnpj } from '@isp/shared';
import { defineRoute, IdParams } from '../http/route';
import { notFound, unprocessable } from '../http/errors';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { ensureSalesBranches } from '../services/opportunities';

export const salesBranchRoutes = [
  defineRoute({
    method: 'GET', url: '/admin/sales-branches', summary: 'Filiais da venda (ativas e desativadas)', tag: 'Configurações', module: 'configuracoes', min: 'total',
    handler: async ({ app, auth }) => {
      await ensureSalesBranches(app.db, auth.tenantId);
      return { items: await app.db.select().from(s.salesBranches).where(eq(s.salesBranches.tenantId, auth.tenantId)).orderBy(asc(s.salesBranches.position), asc(s.salesBranches.name)) };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/sales-branches', summary: 'Salva a lista de filiais (incluir, renomear, ordenar, desativar)', tag: 'Configurações', module: 'configuracoes', min: 'total',
    body: z.object({ items: z.array(z.object({ id: z.string().uuid().nullable(), name: z.string().trim().min(2).max(80), active: z.boolean(), fiscalKinds: z.array(z.enum(FISCAL_KINDS)).max(FISCAL_KINDS.length).default([]),
      cnpj: z.string().trim().max(20).nullable().default(null), taxRegime: z.enum(TAX_REGIMES).nullable().default(null),
      city: z.string().trim().max(80).nullable().default(null), state: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).nullable().default(null),
    })).max(30) }),
    handler: async ({ app, auth, body, req }) => app.db.transaction(async (tx) => {
      const names = body.items.map((i) => i.name.toLowerCase());
      if (new Set(names).size !== names.length) throw unprocessable('Há filiais com o mesmo nome.');
      if (!body.items.some((i) => i.active)) throw unprocessable('Deixe pelo menos uma filial ativa.');
      const badCnpj = body.items.find((i) => i.cnpj && !isValidCnpj(i.cnpj));
      if (badCnpj) throw unprocessable(`CNPJ inválido na filial ${badCnpj.name}.`);
      const emitter = (i: (typeof body.items)[number]) => ({ cnpj: i.cnpj ? i.cnpj.replace(/\D/g, '') : null, taxRegime: i.taxRegime, city: i.city || null, state: i.state || null });
      for (const [position, it] of body.items.entries()) {
        if (it.id) await tx.update(s.salesBranches).set({ name: it.name, active: it.active, position, fiscalKinds: it.fiscalKinds, ...emitter(it) }).where(and(eq(s.salesBranches.id, it.id), eq(s.salesBranches.tenantId, auth.tenantId)));
        else await tx.insert(s.salesBranches).values({ tenantId: auth.tenantId, name: it.name, active: it.active, position, fiscalKinds: it.fiscalKinds, ...emitter(it) });
      }
      await audit(tx, req, { action: 'sales_branches.update', entityType: 'tenant', entityId: auth.tenantId, metadata: { items: body.items.map((i) => `${i.name}${i.active ? '' : ' (desativada)'}${i.fiscalKinds.length ? ` [${i.fiscalKinds.join(', ')}]` : ''}${i.cnpj ? ` CNPJ ${i.cnpj}` : ''}${i.taxRegime ? ` ${TAX_REGIME_LABELS[i.taxRegime]}` : ''}`) } });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'PUT', url: '/admin/sales-branches/:id/proposal-data', summary: 'Dados da filial nas propostas: razão social, IE, endereço, CEP, telefone, e-mail e dados bancários (variáveis empresa.* e banco.*)', tag: 'Configurações', module: 'configuracoes', min: 'total', params: IdParams,
    body: z.object({
      legalName: z.string().trim().max(160).default(''), ie: z.string().trim().max(40).default(''), address: z.string().trim().max(300).default(''), postalCode: z.string().trim().max(12).default(''),
      phone: z.string().trim().max(40).default(''), email: z.string().trim().max(160).default(''), bankName: z.string().trim().max(80).default(''), bankAgency: z.string().trim().max(20).default(''), bankAccount: z.string().trim().max(30).default(''),
    }),
    handler: async ({ app, auth, params, body, req }) => {
      const [b] = await app.db.select({ id: s.salesBranches.id }).from(s.salesBranches).where(and(eq(s.salesBranches.id, params.id), eq(s.salesBranches.tenantId, auth.tenantId)));
      if (!b) throw notFound('Filial não encontrada.');
      if (body.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.email)) throw unprocessable('E-mail inválido.', [{ path: 'email', message: 'E-mail inválido' }]);
      await app.db.update(s.salesBranches).set({ proposalData: body }).where(eq(s.salesBranches.id, b.id));
      await audit(app.db, req, { action: 'sales_branches.proposal_data', entityType: 'tenant', entityId: auth.tenantId, metadata: { branchId: b.id, fields: Object.keys(body).filter((k) => (body as Record<string, string>)[k]) } });
      return { ok: true };
    },
  }),
];
