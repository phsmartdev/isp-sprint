import { and, eq, gte, lte } from 'drizzle-orm';
import { z } from 'zod';
import { AD_PLATFORMS, parseAdSheet, type AdPlatform } from '@isp/domain';
import { defineRoute, IdParams } from '../http/route';
import { forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import * as s from '../db/schema';
import { adAccounts, adDaily, adLinks, adSettings } from '../db/marketingAds';
import { socialConnections } from '../db/marketingSocial';
import { audit } from '../services/audit';
import { decryptSecret, encryptSecret } from '../services/email';
import { metaAccountName } from '../services/adsMeta';
import { adReport, addDays, collectAdAccount, replaceDays, spanOf, todayIn } from '../services/adTraffic';

const M = { tag: 'Marketing · Tráfego', module: 'campanhas' as const };
const human = (a: AuthContext) => { if (a.sessionId.startsWith('api:') || a.sessionId.startsWith('mcp:')) throw forbidden('Esta ação exige sessão humana.'); };
const Platform = z.enum(Object.keys(AD_PLATFORMS) as [AdPlatform, ...AdPlatform[]]);
const cents = z.number().int().min(100).max(100_000_000_00).nullable();

export const adTrafficRoutes = [
  defineRoute({
    method: 'GET', url: '/marketing/trafego/report', summary: 'Relatório de tráfego pago: números, comparação, decisões e o que virou no CRM', ...M,
    query: z.object({ from: z.string().date(), to: z.string().date(), platform: Platform.optional() }).refine((q) => q.from <= q.to && spanOf(q.from, q.to) <= 366, 'Escolha um período de até um ano.'),
    handler: async ({ app, auth, query }) => adReport(app.db, auth.tenantId, query, auth.timezone),
  }),
  defineRoute({
    method: 'PUT', url: '/marketing/trafego/metas', summary: 'Verba do mês e meta de custo por contato', ...M, min: 'equipe', body: z.object({ monthlyBudgetCents: cents, targetCprCents: cents }),
    handler: async ({ app, auth, req, body }) => { human(auth); return app.db.transaction(async (tx) => { const v = { ...body, updatedBy: auth.userId, updatedAt: new Date() }; await tx.insert(adSettings).values({ tenantId: auth.tenantId, ...v }).onConflictDoUpdate({ target: adSettings.tenantId, set: v }); await audit(tx, req, { action: 'marketing.trafego.metas', metadata: body }); return { ok: true }; }); },
  }),
  defineRoute({
    method: 'POST', url: '/marketing/trafego/importar', summary: 'Ler ou gravar a planilha exportada do gerenciador de anúncios', ...M, min: 'equipe', bodyLimit: 6 * 1024 * 1024, body: z.object({ platform: Platform, text: z.string().min(10).max(5_000_000), save: z.boolean() }),
    handler: async ({ app, auth, req, body }) => {
      human(auth); const sheet = parseAdSheet(body.text); if (sheet.error) throw unprocessable(sheet.error); if (sheet.rows.length > 50_000) throw unprocessable('Planilha grande demais. Importe em partes, por mês.');
      const today = todayIn(auth.timezone), days = sheet.rows.map((r) => r.day).sort(), first = days[0]!, last = days.at(-1)!; if (last > today) throw unprocessable('A planilha tem datas no futuro. Confira o formato do dia.');
      // A mesma campanha pela API e pela planilha contaria o gasto duas vezes.
      const [live] = await app.db.select({ id: adAccounts.id }).from(adAccounts).where(and(eq(adAccounts.tenantId, auth.tenantId), eq(adAccounts.platform, body.platform))).limit(1); const [collected] = await app.db.select({ day: adDaily.day }).from(adDaily).where(and(eq(adDaily.tenantId, auth.tenantId), eq(adDaily.platform, body.platform), eq(adDaily.source, 'api'), gte(adDaily.day, first), lte(adDaily.day, last))).limit(1); if (collected) throw unprocessable('Parte destes dias já foi coletada da plataforma. Importe só os dias que faltam.');
      if (live) throw unprocessable(`${AD_PLATFORMS[body.platform]} já está conectada e atualiza sozinha. Importar a planilha contaria o gasto em dobro.`);
      if (body.save) await app.db.transaction(async (tx) => { await replaceDays(tx, { tenantId: auth.tenantId, platform: body.platform, source: 'planilha', accountId: '' }, sheet.rows); await audit(tx, req, { action: 'marketing.trafego.importar', metadata: { platform: body.platform, rows: sheet.rows.length, first, last } }); });
      return { saved: body.save, rows: sheet.rows.length, skipped: sheet.skipped, first, last, campaigns: new Set(sheet.rows.map((r) => r.campaignKey)).size, spendCents: sheet.rows.reduce((n, r) => n + r.spendCents, 0), results: sheet.rows.reduce((n, r) => n + r.results, 0) };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/marketing/trafego/vinculo', summary: 'Ligar a campanha do anúncio à campanha do RevOps', ...M, min: 'equipe', body: z.object({ platform: Platform, campaignKey: z.string().min(1).max(200), campaignId: z.string().uuid().nullable() }),
    handler: async ({ app, auth, body }) => {
      human(auth); const key = and(eq(adLinks.tenantId, auth.tenantId), eq(adLinks.platform, body.platform), eq(adLinks.campaignKey, body.campaignKey));
      if (!body.campaignId) { await app.db.delete(adLinks).where(key); return { ok: true }; }
      const [c] = await app.db.select({ id: s.campaigns.id }).from(s.campaigns).where(and(eq(s.campaigns.tenantId, auth.tenantId), eq(s.campaigns.id, body.campaignId))); if (!c) throw unprocessable('Campanha inválida.');
      await app.db.insert(adLinks).values({ tenantId: auth.tenantId, platform: body.platform, campaignKey: body.campaignKey, campaignId: c.id }).onConflictDoUpdate({ target: [adLinks.tenantId, adLinks.platform, adLinks.campaignKey], set: { campaignId: c.id } }); return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/marketing/trafego/contas', summary: 'Conectar conta de anúncios da Meta (somente leitura)', ...M, min: 'total', rateLimit: () => ({ max: 10, timeWindow: '1 minute' }), body: z.object({ accountId: z.string().trim().transform((v) => v.replace(/^act_/, '')).pipe(z.string().regex(/^\d{5,25}$/, 'Use só os números da conta de anúncios.')), apiVersion: z.string().regex(/^v\d{2}\.0$/).optional(), token: z.string().trim().min(20).max(2000).optional() }),
    handler: async ({ app, auth, req, body }) => {
      human(auth); let token = body.token;
      const [c] = await app.db.select({ t: socialConnections.encryptedToken, v: socialConnections.apiVersion }).from(socialConnections).where(and(eq(socialConnections.tenantId, auth.tenantId), eq(socialConnections.channel, 'instagram'))).limit(1), apiVersion = body.apiVersion ?? c?.v ?? 'v25.0';
      if (!token) token = c ? decryptSecret(c.t) ?? undefined : undefined; if (!token) throw unprocessable('Cole um token da Meta com a permissão ads_read.');
      const name = await metaAccountName({ accountId: body.accountId, apiVersion, token }), v = { name, apiVersion, encryptedToken: encryptSecret(token), configuredBy: auth.userId, lastError: null };
      const id = await app.db.transaction(async (tx) => {
        const [a] = await tx.insert(adAccounts).values({ tenantId: auth.tenantId, platform: 'meta_ads', accountId: body.accountId, ...v }).onConflictDoUpdate({ target: [adAccounts.tenantId, adAccounts.platform, adAccounts.accountId], set: v }).returning({ id: adAccounts.id });
        // Com a conta ligada, os dias dela vêm da Meta; a planilha antiga da mesma plataforma sairia somada junto.
        const today = todayIn(auth.timezone); await tx.delete(adDaily).where(and(eq(adDaily.tenantId, auth.tenantId), eq(adDaily.platform, 'meta_ads'), eq(adDaily.source, 'planilha'), gte(adDaily.day, addDays(today, -90))));
        await audit(tx, req, { action: 'marketing.trafego.conectar', entityId: a!.id, metadata: { accountId: body.accountId } }); return a!.id;
      });
      return { id, name, rows: await collectAdAccount(app.db, id, auth.tenantId, todayIn(auth.timezone)) };
    },
  }),
  defineRoute({ method: 'POST', url: '/marketing/trafego/contas/:id/coletar', summary: 'Atualizar os números da conta agora', ...M, params: IdParams, rateLimit: () => ({ max: 4, timeWindow: '1 minute' }), handler: async ({ app, auth, params }) => { human(auth); return { rows: await collectAdAccount(app.db, params.id, auth.tenantId, todayIn(auth.timezone)) }; } }),
  defineRoute({
    method: 'DELETE', url: '/marketing/trafego/contas/:id', summary: 'Desconectar a conta de anúncios (o histórico fica)', ...M, min: 'total', params: IdParams,
    handler: async ({ app, auth, req, params }) => { human(auth); return app.db.transaction(async (tx) => { const [a] = await tx.delete(adAccounts).where(and(eq(adAccounts.tenantId, auth.tenantId), eq(adAccounts.id, params.id))).returning({ id: adAccounts.id }); if (!a) throw notFound('Conta não encontrada.'); await audit(tx, req, { action: 'marketing.trafego.desconectar', entityId: a.id }); return { ok: true }; }); },
  }),
];
