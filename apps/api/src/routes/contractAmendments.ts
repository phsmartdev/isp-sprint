/** Termos aditivos com o limite legal de alteração e a sugestão de reajuste pelo índice oficial (Banco Central). */
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { AMENDMENT_KINDS, AMENDMENT_LABELS, CONTRACT_ITEM_KINDS, q4, addDays, addMonths, amendmentError, amendmentLimits, contractValuesFromItems, itemKindOf, originalValue, type AmendmentKind, isMeasured } from '@isp/domain';
import { defineRoute, IdParams } from '../http/route';
import { forbidden, unprocessable } from '../http/errors';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { brl } from '../services/email';
import { addEvent, currentVersion, hasSector, isAdmin, loadContract, newVersion, normDesc } from '../services/contracts';
import { level } from '../services/scope';
import { adjustmentSuggestion } from '../services/indices';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.number().int().min(0).max(1_000_000_000_000);
const Delta = z.object({ valueCents: money.default(0), monthlyCents: money.default(0) });
const ItemIn = z.object({ planId: z.string().uuid().nullable().default(null), description: z.string().trim().min(2).max(200), qty: z.number().positive().max(1_000_000_000).refine((n) => q4(n) / 10_000 === n), unitCents: z.number().min(0).max(1_000_000_000_000).refine((n) => Math.round(n * 100) / 100 === n), kind: z.enum(CONTRACT_ITEM_KINDS).optional(), recurring: z.boolean().optional(), itemNumber: z.string().max(20).nullable().optional(), arpItemNumber: z.string().max(20).nullable().optional(), unit: z.string().max(20).nullable().optional() });
/** Aditivo: uma ou mais finalidades. Aceita também o formato antigo (uma finalidade em "kind"). */
const AmendmentBody = z.object({
  number: z.string().trim().min(1).max(40), signedOn: day, description: z.string().trim().min(5).max(1000), reforma: z.boolean().default(false), acordo: z.boolean().default(false),
  purposes: z.object({
    acrescimo: Delta.optional(), supressao: Delta.optional(), reequilibrio: Delta.optional(),
    // prazo: nova data de término ou a duração somada ao término atual (meses e/ou dias)
    prazo: z.object({ newEndAt: day.optional(), months: z.number().int().min(0).max(600).optional(), days: z.number().int().min(0).max(3650).optional() }).optional(),
    // reajuste do contrato todo (pct) ou de itens específicos (índice do item na lista e o % de cada um)
    reajuste: z.object({ pct: z.number().min(-100).max(1000).optional(), items: z.array(z.object({ index: z.number().int().min(0).max(49), pct: z.number().min(-100).max(1000) })).max(50).optional() }).optional(),
    itens: z.literal(true).optional(), outro: z.literal(true).optional(),
  }).optional(),
  items: z.array(ItemIn).max(50).optional(),
  // formato antigo
  kind: z.enum(AMENDMENT_KINDS).optional(), valueDeltaCents: money.optional(), monthlyDeltaCents: money.optional(), newEndAt: day.nullable().optional(),
});
type Purposes = NonNullable<z.infer<typeof AmendmentBody>['purposes']>;
function purposesOf(b: z.infer<typeof AmendmentBody>): Purposes {
  if (b.purposes && Object.keys(b.purposes).length) return Object.fromEntries(Object.entries(b.purposes).filter(([, v]) => v !== undefined)) as Purposes;
  if (!b.kind) return {};
  const d = { valueCents: b.valueDeltaCents ?? 0, monthlyCents: b.monthlyDeltaCents ?? 0 };
  if (b.kind === 'acrescimo' || b.kind === 'supressao' || b.kind === 'reequilibrio') return { [b.kind]: d, ...(b.newEndAt ? { prazo: { newEndAt: b.newEndAt } } : {}) } as Purposes;
  if (b.kind === 'prazo') return { prazo: { newEndAt: b.newEndAt ?? '' } };
  return { [b.kind]: true } as Purposes;
}
const canManage = (auth: Parameters<typeof isAdmin>[0]) => isAdmin(auth) || level(auth, 'contratos') === 'total' || hasSector(auth, ['administracao', 'inteligencia_comercial', 'juridico', 'diretoria']);
// limite de 25% (50% em reforma): Lei 14.133 art. 125, Lei 8.666 art. 65 §1º e Lei 13.303 art. 81 §1º
const publicRegime = (c: { kind: string; legalRegime: string }) => c.kind === 'publico' && ['lei_14133', 'lei_8666', 'lei_13303'].includes(c.legalRegime);

async function summary(db: Parameters<typeof currentVersion>[0], c: { id: string; kind: string; legalRegime: string }) {
  const [first] = await db.select().from(s.contractVersions).where(eq(s.contractVersions.contractId, c.id)).orderBy(asc(s.contractVersions.version)).limit(1);
  const list = await db.select().from(s.contractAmendments).where(eq(s.contractAmendments.contractId, c.id)).orderBy(asc(s.contractAmendments.signedOn), asc(s.contractAmendments.createdAt));
  const base = first ? originalValue({ totalCents: first.totalCents, monthlyCents: first.monthlyCents, termMonths: first.termMonths }) : 0;
  const reforma = list.some((a) => a.reforma);
  // itens como foram vendidos (versão 1, criada a partir dos produtos da oportunidade): referência fixa, o reajuste não muda
  const soldItems = ((first?.items ?? []) as { description: string; qty: number; unitCents: number }[]).map((i) => ({ description: i.description, qty: i.qty, unitCents: i.unitCents }));
  return { list, limits: amendmentLimits(base, list, reforma), legalLimit: publicRegime(c), soldItems };
}

export const contractAmendmentRoutes = [
  defineRoute({
    method: 'GET', url: '/contracts/:id/year-values', summary: 'Valor mensal do contrato por ano (para comparar receita sem o efeito do reajuste)', tag: 'Contratos', module: 'contratos', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const c = await loadContract(app.db, auth, params.id);
      const rows = await app.db.select({ id: s.contractYearValues.id, year: s.contractYearValues.year, monthlyCents: s.contractYearValues.monthlyCents, onlyAdjustment: s.contractYearValues.onlyAdjustment, note: s.contractYearValues.note, createdAt: s.contractYearValues.createdAt, supersededAt: s.contractYearValues.supersededAt, by: s.users.name })
        .from(s.contractYearValues).leftJoin(s.users, eq(s.users.id, s.contractYearValues.createdBy)).where(eq(s.contractYearValues.contractId, c.id)).orderBy(desc(s.contractYearValues.year), desc(s.contractYearValues.createdAt));
      return { items: rows, canManage: canManage(auth) };
    },
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/year-values', summary: 'Informa quanto o contrato valia por mês num ano (corrigir grava novo valor e guarda o anterior)', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: z.object({ year: z.number().int().min(2000).max(2100), monthlyCents: z.number().int().min(0).max(1_000_000_000_000), onlyAdjustment: z.boolean().default(true), note: z.string().trim().max(500).nullable().optional() }),
    handler: async ({ app, auth, params, body, req, reply }) => {
      const c = await loadContract(app.db, auth, params.id);
      if (!canManage(auth)) throw forbidden('O valor por ano é informado pela gestão de contratos, Inteligência Comercial, Jurídico ou Diretoria.');
      if (body.year >= Number(new Date().toISOString().slice(0, 4)) + 1) throw unprocessable('Informe um ano que já passou ou o atual.');
      const id = await app.db.transaction(async (tx) => {
        await tx.update(s.contractYearValues).set({ supersededAt: new Date() }).where(and(eq(s.contractYearValues.contractId, c.id), eq(s.contractYearValues.year, body.year), isNull(s.contractYearValues.supersededAt)));
        const [r] = await tx.insert(s.contractYearValues).values({ tenantId: auth.tenantId, contractId: c.id, year: body.year, monthlyCents: body.monthlyCents, onlyAdjustment: body.onlyAdjustment, note: body.note ?? null, createdBy: auth.userId }).returning({ id: s.contractYearValues.id });
        await addEvent(tx, auth.tenantId, c.id, auth.userId, 'valor_ano', `Valor mensal em ${body.year} informado: ${brl(body.monthlyCents)}${body.onlyAdjustment ? ' (diferença para o valor atual é reajuste)' : ''}.`, { year: body.year, monthlyCents: body.monthlyCents });
        return r!.id;
      });
      await audit(app.db, req, { action: 'contract.year_value', entityType: 'contract', entityId: c.id, metadata: { year: body.year, monthlyCents: body.monthlyCents } });
      reply.code(201);
      return { id };
    },
  }),
  defineRoute({
    method: 'GET', url: '/contracts/:id/amendments', summary: 'Aditivos do contrato e o uso do limite legal de acréscimo e supressão', tag: 'Contratos', module: 'contratos', params: IdParams,
    handler: async ({ app, auth, params }) => {
      const c = await loadContract(app.db, auth, params.id);
      const r = await summary(app.db, c);
      return { items: r.list.map((a) => ({ ...a, label: AMENDMENT_LABELS[a.kind as keyof typeof AMENDMENT_LABELS] })), limits: r.limits, legalLimit: r.legalLimit, soldItems: r.soldItems, canManage: canManage(auth) };
    },
  }),
  defineRoute({
    method: 'POST', url: '/contracts/:id/amendments', summary: 'Registra termo aditivo com uma ou mais finalidades (acréscimo, supressão, prorrogação, reajuste, reequilíbrio, itens) e gera uma nova versão do contrato', tag: 'Contratos', module: 'contratos', params: IdParams,
    body: AmendmentBody,
    handler: async ({ app, auth, params, body, req, reply }) => {
      const c = await loadContract(app.db, auth, params.id);
      if (!canManage(auth)) throw forbidden('Aditivos são registrados pela gestão de contratos, Inteligência Comercial, Jurídico ou Diretoria.');
      if (c.stage === 'arquivado') throw unprocessable('Contrato arquivado não recebe aditivo. Reabra o contrato antes, se for o caso.');
      if (c.stage === 'cadastro_validacao') throw unprocessable('Contrato ainda em validação: ajuste os dados direto em Editar. Aditivo é para contrato validado.');
      const p = purposesOf(body);
      const kinds = Object.keys(p) as AmendmentKind[];
      if (!kinds.length) throw unprocessable('Escolha ao menos uma finalidade do aditivo.', [{ path: 'purposes', message: 'Obrigatório' }]);
      if (p.acrescimo && !p.acrescimo.valueCents) throw unprocessable('Informe o valor do acréscimo.', [{ path: 'purposes.acrescimo.valueCents', message: 'Obrigatório' }]);
      if (p.supressao && !p.supressao.valueCents) throw unprocessable('Informe o valor da supressão.', [{ path: 'purposes.supressao.valueCents', message: 'Obrigatório' }]);
      if (p.prazo && !p.prazo.newEndAt && !p.prazo.months && !p.prazo.days) throw unprocessable('Informe o novo término ou quanto o prazo aumenta (meses ou dias).', [{ path: 'purposes.prazo', message: 'Obrigatório' }]);
      if (p.reajuste && !p.reajuste.pct && !p.reajuste.items?.some((i) => i.pct)) throw unprocessable('Informe o percentual do reajuste do contrato ou de ao menos um item.', [{ path: 'purposes.reajuste.pct', message: 'Obrigatório' }]);
      if (p.itens && !body.items?.length) throw unprocessable('Informe os itens do contrato depois do aditivo.', [{ path: 'items', message: 'Obrigatório' }]);
      const groupId = randomUUID();
      const out = await app.db.transaction(async (tx) => {
        const r = await summary(tx, c);
        const limits = body.reforma ? amendmentLimits(r.limits.baseCents, r.list, true) : r.limits;
        for (const k of ['acrescimo', 'supressao'] as const) {
          const x = p[k];
          if (!x) continue;
          const err = amendmentError(r.legalLimit, limits, { kind: k, valueDeltaCents: x.valueCents ?? 0, acordo: body.acordo });
          if (err) throw unprocessable(err, [{ path: `purposes.${k}.valueCents`, message: 'Acima do limite legal' }]);
        }
        const cur = await currentVersion(tx, c);
        // duração somada ao término atual: +meses, depois +dias
        const byDuration = !!p.prazo && !p.prazo.newEndAt && !!(p.prazo.months || p.prazo.days);
        if (byDuration && !cur.endAt) throw unprocessable('O contrato não tem término cadastrado: informe a nova data de término.', [{ path: 'purposes.prazo.newEndAt', message: 'Obrigatório' }]);
        // conta a partir do dia seguinte ao término (fim em 30/11 + 1 mês = 31/12)
        const newEndAt = p.prazo?.newEndAt ?? (byDuration ? addDays(addMonths(addDays(cur.endAt!, 1), p.prazo!.months ?? 0), (p.prazo!.days ?? 0) - 1) : null);
        if (newEndAt && cur.endAt && newEndAt <= cur.endAt) throw unprocessable('O novo término precisa ser depois do atual.');
        if (newEndAt && c.legalLimitAt && newEndAt > c.legalLimitAt) throw unprocessable(`O novo término passa do limite total de vigência (${c.legalLimitAt}).`);
        // valores: itens novos (se houver) → reajuste → acréscimos/supressões/reequilíbrio
        let items = body.items?.length ? body.items.map((i) => ({ ...i, kind: itemKindOf(i) })) : cur.items;
        let monthly = body.items?.length ? contractValuesFromItems(items, null).monthlyCents : cur.monthlyCents;
        let total = cur.totalCents;
        let adjDelta = 0;
        let itemAdjustments: { description: string; pct: number; fromCents: number; toCents: number }[] | null = null;
        const perItem = (p.reajuste?.items ?? []).filter((x) => x.pct);
        if (perItem.length) {
          // reajuste só dos itens escolhidos, cada um com o seu %
          const before = monthly;
          for (const x of perItem) if (x.index >= items.length) throw unprocessable('Item do reajuste não existe na lista do contrato.', [{ path: 'purposes.reajuste.items', message: 'Item inválido' }]);
          itemAdjustments = [];
          items = items.map((i, n) => {
            const x = perItem.find((y) => y.index === n);
            if (!x) return i;
            const to = Math.round(i.unitCents * (1 + x.pct / 100) * 100) / 100;
            itemAdjustments!.push({ description: i.description, pct: x.pct, fromCents: i.unitCents, toCents: to });
            return { ...i, unitCents: to };
          });
          monthly = contractValuesFromItems(items, null).monthlyCents;
          adjDelta = monthly - before;
        } else if (p.reajuste?.pct) {
          const f = 1 + p.reajuste.pct / 100;
          const before = monthly;
          items = items.map((i) => ({ ...i, unitCents: Math.round(i.unitCents * f * 100) / 100 }));
          monthly = Math.round(monthly * f);
          adjDelta = monthly - before;
        }
        const add = (k: 'acrescimo' | 'supressao' | 'reequilibrio', sign: 1 | -1) => {
          const x = p[k];
          if (!x) return;
          if (x.monthlyCents) monthly = Math.max(0, monthly + sign * x.monthlyCents);
          if (x.valueCents && total !== null) total = Math.max(0, total + sign * x.valueCents);
        };
        add('acrescimo', 1); add('supressao', -1); add('reequilibrio', 1);
        const patch: Parameters<typeof newVersion>[3] = { effectiveFrom: body.signedOn };
        if (monthly !== cur.monthlyCents) patch.monthlyCents = monthly;
        if (total !== cur.totalCents) patch.totalCents = total;
        if (JSON.stringify(items) !== JSON.stringify(cur.items)) patch.items = items;
        if (newEndAt) { patch.endAt = newEndAt; patch.renewalAt = addDays(newEndAt, 1); }
        // meses a mais na vigência: pelos meses informados ou pela diferença entre o término atual e o novo
        const extraMonths = !newEndAt || !cur.endAt ? 0 : byDuration ? (p.prazo!.months ?? 0) : (() => {
          let m = 0;
          while (m < 240 && addDays(addMonths(addDays(cur.endAt!, 1), m + 1), -1) <= newEndAt) m++;
          return m;
        })();
        // renovação: a vigência passa a ser o novo período (do dia seguinte ao término anterior até o novo término), com o
        // prazo do período; nunca menor que o período anterior (contratos de 12 meses renováveis até o limite legal)
        if (newEndAt && cur.endAt) {
          if (cur.termMonths && extraMonths < cur.termMonths) throw unprocessable(`Renovação por ${extraMonths || 'menos de 1'} mês(es): o novo período precisa ser de no mínimo ${cur.termMonths} meses, o mesmo prazo do período anterior.`, [{ path: 'purposes.prazo', message: `Mínimo ${cur.termMonths} meses` }]);
          patch.startAt = addDays(cur.endAt, 1);
          if (extraMonths) patch.termMonths = extraMonths;
        }
        // prorrogação/renovação: a quantidade dos recorrentes no Controle de Empenhos passa a ser a do novo período
        // (franquia × meses do período); as medições do período anterior não consomem o período novo
        // valor global = o do período: renovar pelo mesmo prazo mantém o global; período maior soma só os meses a mais
        let renewalCents = 0;
        if (extraMonths) {
          renewalCents = contractValuesFromItems(items, null).monthlyCents * Math.max(0, extraMonths - (cur.termMonths ?? extraMonths));
          if (renewalCents && total !== null) total += renewalCents;
          if (renewalCents && patch.totalCents === undefined && total !== cur.totalCents) patch.totalCents = total;
        }
        const labels = kinds.map((k) => AMENDMENT_LABELS[k]).join(' + ');
        if (patch.totalCents === undefined && total !== cur.totalCents) patch.totalCents = total;
        const v = await newVersion(tx, c, auth.userId, patch, 'aditivo', `Termo aditivo ${body.number} (${labels}): ${body.description}`);
        if (extraMonths) {
          const rec = await tx.select().from(s.contractLines).where(and(eq(s.contractLines.contractId, c.id), eq(s.contractLines.classification, 'recorrente')));
          for (const l of rec) if ((l.monthlyQty4 ?? 0) > 0) await tx.update(s.contractLines).set({ qty4: l.monthlyQty4! * extraMonths, updatedAt: new Date() }).where(eq(s.contractLines.id, l.id));
          await tx.update(s.contracts).set({ renewed: true }).where(eq(s.contracts.id, c.id));
        }
        const franchises: { lineId: string; itemNumber: string; previousMonthlyQty4: number | null; monthlyQty4: number }[] = [];
        if (p.itens && patch.items) {
          const lines = await tx.select().from(s.contractLines).where(eq(s.contractLines.contractId, c.id));
          for (const next of items) {
            if (itemKindOf(next) !== 'recorrente') continue;
            const matching = (prev: s.ContractItem) => next.itemNumber && prev.itemNumber
              ? next.itemNumber === prev.itemNumber && (next.arpItemNumber ?? null) === (prev.arpItemNumber ?? null)
              : normDesc(next.description) === normDesc(prev.description);
            const prior = cur.items.filter(matching);
            if (prior.length !== 1 || prior[0]!.qty === next.qty || itemKindOf(prior[0]!) !== 'recorrente') continue;
            const linked = lines.filter((l) => l.classification === 'recorrente' && matching({ ...next, description: l.description, itemNumber: l.itemNumber, arpItemNumber: l.arpItemNumber }));
            if (linked.length !== 1) continue;
            const l = linked[0]!;
            const monthlyQty4 = q4(next.qty);
            if (l.monthlyQty4 === monthlyQty4) continue;
            await tx.update(s.contractLines).set({ monthlyQty4, updatedAt: new Date() }).where(eq(s.contractLines.id, l.id));
            franchises.push({ lineId: l.id, itemNumber: l.itemNumber, previousMonthlyQty4: l.monthlyQty4, monthlyQty4 });
          }
        }
        const sign = (k: AmendmentKind) => (k === 'supressao' ? -1 : 1);
        const rows = kinds.map((k) => {
          const x = p[k] as { valueCents?: number; monthlyCents?: number } | undefined;
          return {
            tenantId: auth.tenantId, contractId: c.id, number: body.number, kind: k, signedOn: body.signedOn, groupId, version: v.version, createdBy: auth.userId,
            valueDeltaCents: sign(k) * (x?.valueCents ?? 0), monthlyDeltaCents: k === 'reajuste' ? adjDelta : sign(k) * (x?.monthlyCents ?? 0),
            newEndAt: k === 'prazo' ? newEndAt : null, extendMonths: k === 'prazo' && byDuration ? p.prazo!.months ?? null : null, extendDays: k === 'prazo' && byDuration ? p.prazo!.days ?? null : null, adjustmentPct: k === 'reajuste' && !itemAdjustments ? p.reajuste!.pct ?? null : null, itemAdjustments: k === 'reajuste' ? itemAdjustments : null,
            reforma: k === 'acrescimo' && body.reforma, acordo: k === 'supressao' && body.acordo, description: body.description,
          };
        });
        const ins = await tx.insert(s.contractAmendments).values(rows).returning({ id: s.contractAmendments.id });
        // medição: o acréscimo vira crédito de saldo
        if (isMeasured(c.billingType) && p.acrescimo?.valueCents) {
          await tx.insert(s.contractLedger).values({ tenantId: auth.tenantId, contractId: c.id, kind: 'credito', amountCents: p.acrescimo.valueCents, occurredOn: body.signedOn, description: `Termo aditivo ${body.number} (acréscimo)`, createdBy: auth.userId });
        }
        const parts = [
          p.acrescimo?.valueCents ? `acréscimo de ${brl(p.acrescimo.valueCents)}` : '', p.supressao?.valueCents ? `supressão de ${brl(p.supressao.valueCents)}` : '',
          itemAdjustments ? `reajuste de ${itemAdjustments.map((x) => `${x.description} ${x.pct.toLocaleString('pt-BR')}%`).join(', ')}` : p.reajuste?.pct ? `reajuste de ${p.reajuste.pct.toLocaleString('pt-BR')}%` : '', p.reequilibrio?.valueCents ? `reequilíbrio de ${brl(p.reequilibrio.valueCents)}` : '',
          newEndAt ? `${byDuration ? `prazo +${[p.prazo!.months ? `${p.prazo!.months} ${p.prazo!.months === 1 ? 'mês' : 'meses'}` : '', p.prazo!.days ? `${p.prazo!.days} dia(s)` : ''].filter(Boolean).join(' e ')}, ` : ''}novo término ${newEndAt}` : '', patch.items ? 'itens atualizados' : '',
          ...franchises.map((f) => `franquia do item ${f.itemNumber}: ${f.previousMonthlyQty4 == null ? 'não informada' : (f.previousMonthlyQty4 / 10_000).toLocaleString('pt-BR')} → ${(f.monthlyQty4 / 10_000).toLocaleString('pt-BR')} por mês`),
        ].filter(Boolean).join('; ');
        await addEvent(tx, auth.tenantId, c.id, auth.userId, 'aditivo', `Termo aditivo ${body.number} (${labels})${parts ? `: ${parts}` : ''}. Versão ${v.version}.`, { amendmentIds: ins.map((x) => x.id), groupId, version: v.version, ...(franchises.length ? { franchises } : {}) });
        return ins[0]!.id;
      });
      await audit(app.db, req, { action: 'contract.amendment', entityType: 'contract', entityId: c.id, metadata: { kinds, number: body.number } });
      reply.code(201);
      return { id: out, groupId };
    },
  }),
  defineRoute({
    method: 'GET', url: '/contracts/:id/adjustment-suggestion', summary: 'Reajuste sugerido: acumulado do índice do contrato nos 12 meses antes do aniversário (Banco Central)', tag: 'Contratos', module: 'contratos', params: IdParams,
    query: z.object({ anniversary: day }),
    handler: async ({ app, auth, params, query }) => {
      const c = await loadContract(app.db, auth, params.id);
      const v = await currentVersion(app.db, c);
      return adjustmentSuggestion(v.adjustmentIndex, query.anniversary, v.monthlyCents);
    },
  }),
];
