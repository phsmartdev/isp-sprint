import { and, asc, eq, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { budgetPace, decideCampaigns, sameName, sumAds, type AdCampaign, type AdDay, type ResultType } from '@isp/domain';
import type { DB, DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { adAccounts, adDaily as d, adLinks, adSettings } from '../db/marketingAds';
import { AppError } from '../http/errors';
import { decryptSecret } from './email';
import { readMetaAds } from './adsMeta';
import { usersWithModule } from './moduleAccess';

export const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
export const spanOf = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
export const todayIn = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());

/** Troca os dias recebidos pelos novos: importar duas vezes ou recoletar nunca soma em dobro. */
export async function replaceDays(tx: DbOrTx, scope: { tenantId: string; platform: string; source: 'api' | 'planilha'; accountId: string }, rows: AdDay[], range?: { from: string; to: string }) {
  const days = range ? null : [...new Set(rows.map((r) => r.day))];
  await tx.delete(d).where(and(eq(d.tenantId, scope.tenantId), eq(d.platform, scope.platform), eq(d.source, scope.source), eq(d.accountId, scope.accountId), range ? and(gte(d.day, range.from), lte(d.day, range.to)) : inArray(d.day, days!.length ? days! : ['1900-01-01'])));
  for (let i = 0; i < rows.length; i += 500) await tx.insert(d).values(rows.slice(i, i + 500).map((r) => ({ ...r, ...scope })));
}
export async function collectAdAccount(db: DB, id: string, tenantId: string, today: string) {
  const [a] = await db.select().from(adAccounts).where(and(eq(adAccounts.id, id), eq(adAccounts.tenantId, tenantId))); if (!a) return 0;
  await db.update(adAccounts).set({ lastAttemptAt: new Date() }).where(eq(adAccounts.id, id));
  // A Meta ainda ajusta resultados de dias recentes; a primeira coleta traz mais histórico para haver comparação.
  const from = addDays(today, a.lastSuccessAt ? -28 : -90);
  try {
    const { rows, snapshot } = await readMetaAds({ accountId: a.accountId, apiVersion: a.apiVersion, token: decryptSecret(a.encryptedToken) ?? '' }, from, today);
    await db.transaction(async (tx) => { await replaceDays(tx, { tenantId, platform: a.platform, source: 'api', accountId: a.accountId }, rows, { from, to: today }); await tx.update(adAccounts).set({ snapshot, lastSuccessAt: new Date(), lastError: null }).where(eq(adAccounts.id, id)); });
    return rows.length;
  } catch (e) { await db.update(adAccounts).set({ lastError: e instanceof AppError ? e.message : 'A coleta falhou.' }).where(eq(adAccounts.id, id)); throw e; }
}
export async function collectAdsDaily(db: DB, tenantId: string, today: string) {
  const cut = new Date(Date.now() - 6 * 3600_000), rows = await db.select({ id: adAccounts.id, by: adAccounts.configuredBy }).from(adAccounts).where(and(eq(adAccounts.tenantId, tenantId), or(isNull(adAccounts.lastAttemptAt), lt(adAccounts.lastAttemptAt, cut))));
  const allowed = rows.length ? await usersWithModule(db, tenantId, 'marketing', 'campanhas') : new Set<string>(); let ok = 0;
  for (const r of rows) if (r.by && allowed.has(r.by)) try { await collectAdAccount(db, r.id, tenantId, today); ok++; } catch { /* o motivo fica na conta e aparece na tela */ }
  return ok;
}

const agg = { spendCents: sql<number>`sum(${d.spendCents})::float8`, impressions: sql<number>`sum(${d.impressions})::float8`, clicks: sql<number>`sum(${d.clicks})::float8`, results: sql<number>`sum(${d.results})::float8` };
const ZERO = { spendCents: 0, impressions: 0, clicks: 0, results: 0 };
type Crm = { leads: number; qualified: number; opportunities: number; won: number; wonCents: number; pipelineCents: number; accounts: number };
const NONE: Crm = { leads: 0, qualified: 0, opportunities: 0, won: 0, wonCents: 0, pipelineCents: 0, accounts: 0 };

/** O que os anúncios viraram no RevOps, pela campanha marcada no lead e na oportunidade. */
async function crmOf(db: DbOrTx, tenantId: string, ids: string[], from: string, to: string, tz: string): Promise<{ by: Map<string, Crm>; accounts: { id: string; name: string; campaignId: string }[] }> {
  const by = new Map<string, Crm>(); if (!ids.length) return { by, accounts: [] };
  const start = sql`(${from}::date)::timestamp at time zone ${tz}`, end = sql`(${to}::date + 1)::timestamp at time zone ${tz}`;
  const [leads, opps, accounts] = await Promise.all([
    db.select({ id: s.leads.campaignId, n: sql<number>`count(*)::int`, q: sql<number>`count(*) filter (where ${s.leads.status} in ('qualificado','convertido'))::int` }).from(s.leads).where(and(eq(s.leads.tenantId, tenantId), isNull(s.leads.deletedAt), inArray(s.leads.campaignId, ids), sql`${s.leads.createdAt} >= ${start} and ${s.leads.createdAt} < ${end}`)).groupBy(s.leads.campaignId),
    db.select({ id: s.opportunities.campaignId, n: sql<number>`count(*)::int`, won: sql<number>`count(*) filter (where ${s.opportunities.stage} = 'ganha')::int`, wonCents: sql<number>`coalesce(sum(${s.opportunities.valueCents}) filter (where ${s.opportunities.stage} = 'ganha'),0)::float8`, open: sql<number>`coalesce(sum(${s.opportunities.valueCents}) filter (where ${s.opportunities.stage} not in ('ganha','perdida')),0)::float8` }).from(s.opportunities).where(and(eq(s.opportunities.tenantId, tenantId), isNull(s.opportunities.deletedAt), inArray(s.opportunities.campaignId, ids), sql`${s.opportunities.createdAt} >= ${start} and ${s.opportunities.createdAt} < ${end}`)).groupBy(s.opportunities.campaignId),
    db.execute(sql`select distinct a.id, c.name, x.campaign_id as "campaignId" from abm_accounts a join contacts c on c.id = a.contact_id join (select contact_id, campaign_id from leads where tenant_id = ${tenantId} and deleted_at is null and campaign_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`,`)}) and created_at >= ${start} and created_at < ${end} union select contact_id, campaign_id from opportunities where tenant_id = ${tenantId} and deleted_at is null and campaign_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`,`)}) and created_at >= ${start} and created_at < ${end}) x on x.contact_id = a.contact_id where a.tenant_id = ${tenantId} order by c.name limit 200`),
  ]);
  const at = (id: string) => { if (!by.has(id)) by.set(id, { ...NONE }); return by.get(id)!; };
  for (const l of leads) Object.assign(at(l.id!), { leads: l.n, qualified: l.q }); for (const o of opps) Object.assign(at(o.id!), { opportunities: o.n, won: o.won, wonCents: o.wonCents, pipelineCents: o.open });
  const list = accounts.rows as { id: string; name: string; campaignId: string }[]; for (const a of list) at(a.campaignId).accounts++;
  return { by, accounts: list };
}

export async function adReport(db: DbOrTx, tenantId: string, q: { from: string; to: string; platform?: string }, tz: string) {
  const span = spanOf(q.from, q.to), before = { from: addDays(q.from, -span), to: addDays(q.from, -1) }, today = todayIn(tz), month = today.slice(0, 7);
  const base = and(eq(d.tenantId, tenantId), q.platform ? eq(d.platform, q.platform) : undefined), within = (a: string, b: string) => and(base, gte(d.day, a), lte(d.day, b));
  const cols = { platform: d.platform, key: d.campaignKey, name: sql<string>`(array_agg(${d.campaign} order by ${d.day} desc))[1]`, resultType: sql<ResultType>`(array_agg(${d.resultType} order by ${d.day} desc))[1]`, ...agg };
  const [now, prev, daily, ads, accounts, links, [settings], campaigns, [spent], [last]] = await Promise.all([
    db.select(cols).from(d).where(within(q.from, q.to)).groupBy(d.platform, d.campaignKey), db.select(cols).from(d).where(within(before.from, before.to)).groupBy(d.platform, d.campaignKey),
    db.select({ day: d.day, ...agg, contacts: sql<number>`coalesce(sum(${d.results}) filter (where ${d.resultType} in ('contato','venda')),0)::float8`, contactSpend: sql<number>`coalesce(sum(${d.spendCents}) filter (where ${d.resultType} in ('contato','venda')),0)::float8` }).from(d).where(within(q.from, q.to)).groupBy(d.day).orderBy(asc(d.day)),
    db.select({ platform: d.platform, key: d.campaignKey, ad: d.ad, ...agg }).from(d).where(and(within(q.from, q.to), sql`${d.ad} <> ''`)).groupBy(d.platform, d.campaignKey, d.ad).orderBy(sql`sum(${d.spendCents}) desc`).limit(500),
    db.select({ id: adAccounts.id, platform: adAccounts.platform, name: adAccounts.name, accountId: adAccounts.accountId, snapshot: adAccounts.snapshot, lastSuccessAt: adAccounts.lastSuccessAt, lastError: adAccounts.lastError }).from(adAccounts).where(eq(adAccounts.tenantId, tenantId)),
    db.select().from(adLinks).where(eq(adLinks.tenantId, tenantId)), db.select().from(adSettings).where(eq(adSettings.tenantId, tenantId)), db.select({ id: s.campaigns.id, name: s.campaigns.name }).from(s.campaigns).where(eq(s.campaigns.tenantId, tenantId)).orderBy(asc(s.campaigns.name)),
    db.select({ cents: sql<number>`coalesce(sum(${d.spendCents}),0)::float8` }).from(d).where(and(eq(d.tenantId, tenantId), gte(d.day, month + '-01'), lte(d.day, today))), db.select({ day: sql<string | null>`max(${d.day})::text` }).from(d).where(base),
  ]);
  const id = (r: { platform: string; key: string }) => r.platform + '|' + r.key, freq = (r: { platform: string; key: string }) => accounts.find((a) => a.platform === r.platform && a.snapshot[r.key])?.snapshot[r.key] ?? null;
  const list = now.map((r): AdCampaign => ({ key: id(r), name: r.name, resultType: r.resultType, now: { spendCents: r.spendCents, impressions: r.impressions, clicks: r.clicks, results: r.results }, before: prev.find((p) => id(p) === id(r)) ?? ZERO, frequency: freq(r)?.frequency ?? null }));
  const verdicts = decideCampaigns(list, { cprCents: settings?.targetCprCents }), linkOf = (r: { platform: string; key: string; name: string }) => links.find((l) => l.platform === r.platform && l.campaignKey === r.key)?.campaignId ?? campaigns.find((c) => sameName(c.name, r.name))?.id ?? null;
  const linked = new Map(now.map((r) => [id(r), linkOf(r)])), ids = [...new Set([...linked.values()].filter((x): x is string => !!x))], prevIds = [...new Set(prev.map(linkOf).filter((x): x is string => !!x))];
  const [crm, crmPrev] = await Promise.all([crmOf(db, tenantId, ids, q.from, q.to, tz), crmOf(db, tenantId, prevIds, before.from, before.to, tz)]);
  const total = (m: Map<string, Crm>) => [...m.values()].reduce((a, c) => ({ leads: a.leads + c.leads, qualified: a.qualified + c.qualified, opportunities: a.opportunities + c.opportunities, won: a.won + c.won, wonCents: a.wonCents + c.wonCents, pipelineCents: a.pipelineCents + c.pipelineCents, accounts: 0 }), { ...NONE });
  const uniq = (l: { id: string }[]) => new Set(l.map((x) => x.id)).size, conv = (rows: typeof now) => sumAds(rows.filter((r) => ['contato', 'venda'].includes(r.resultType))), dim = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  return {
    period: { from: q.from, to: q.to }, before, lastDay: last?.day ?? null,
    totals: { ...sumAds(now), contacts: conv(now).results, contactSpendCents: conv(now).spendCents }, previous: { ...sumAds(prev), contacts: conv(prev).results, contactSpendCents: conv(prev).spendCents },
    crm: { ...total(crm.by), accounts: uniq(crm.accounts) }, crmPrevious: { ...total(crmPrev.by), accounts: uniq(crmPrev.accounts) }, abm: crm.accounts,
    settings: { monthlyBudgetCents: settings?.monthlyBudgetCents ?? null, targetCprCents: settings?.targetCprCents ?? null }, pace: { spentCents: spent?.cents ?? 0, ...budgetPace({ budgetCents: settings?.monthlyBudgetCents ?? null, spentCents: spent?.cents ?? 0, day: Number((last?.day?.startsWith(month) ? last.day : today).slice(8)), daysInMonth: dim }) },
    daily, campaigns: now.map((r) => ({ id: id(r), platform: r.platform, key: r.key, name: r.name, resultType: r.resultType, status: freq(r)?.status ?? null, frequency: freq(r)?.frequency ?? null, now: list.find((l) => l.key === id(r))!.now, before: list.find((l) => l.key === id(r))!.before, decision: verdicts.get(id(r))!, crmCampaignId: linked.get(id(r)) ?? null, crmAuto: !links.some((l) => l.platform === r.platform && l.campaignKey === r.key), crm: linked.get(id(r)) ? crm.by.get(linked.get(id(r))!) ?? NONE : null, ads: ads.filter((a) => id(a) === id(r)).map(({ ad, spendCents, impressions, clicks, results }) => ({ ad, spendCents, impressions, clicks, results })) })).sort((a, b) => b.now.spendCents - a.now.spendCents),
    crmCampaigns: campaigns, accounts: accounts.map(({ snapshot: _s, ...a }) => a),
  };
}
