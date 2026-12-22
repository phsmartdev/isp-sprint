import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { adAccounts, adDaily, adLinks, adSettings } from '../src/db/marketingAds';
import { metaResult } from '../src/services/adsMeta';
import { isBrandQuery, socialKpis, socialSeries } from '../src/services/channelReport';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>, boss: Client, tenantId: string, old: typeof s.tenantModules.$inferSelect | undefined, campaignId = '', leadId = '', abmId = '';
const ok = (r: { statusCode: number; body: string }) => expect(r.statusCode, r.body).toBeLessThan(300);
const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const report = async (q = '') => { const r = await boss.get(`/marketing/trafego/report?from=${day(10)}&to=${day(1)}${q}`); ok(r); return r.json(); };
const wipe = async () => { for (const t of [adDaily, adAccounts, adLinks, adSettings]) await ctx.db.delete(t).where(eq(t.tenantId, tenantId)); };
beforeAll(async () => {
  process.env.SETTINGS_SECRET ??= 'a'.repeat(64);
  ctx = await makeApp(); boss = await login(ctx.app, 'carlos@yepnet.test'); tenantId = boss.me.tenant.id; const key = and(eq(s.tenantModules.tenantId, tenantId), eq(s.tenantModules.module, 'marketing')); [old] = await ctx.db.select().from(s.tenantModules).where(key);
  await ctx.db.insert(s.tenantModules).values({ tenantId, module: 'marketing', enabled: true, mode: 'todos', disabledFeatures: [] }).onConflictDoUpdate({ target: [s.tenantModules.tenantId, s.tenantModules.module], set: { enabled: true, mode: 'todos', disabledFeatures: [] } });
  await wipe(); const [c] = await ctx.db.insert(s.campaigns).values({ tenantId, name: 'Prefeituras Digitais Teste' }).returning(); campaignId = c!.id;
  const [person] = await ctx.db.insert(s.contacts).values({ tenantId, name: 'Prefeitura Tráfego Teste', segment: 'governamental' } as typeof s.contacts.$inferInsert).returning(); const [l] = await ctx.db.insert(s.leads).values({ tenantId, contactId: person!.id, campaignId, status: 'qualificado', createdAt: new Date(Date.now() - 3 * 86400000) }).returning(); leadId = l!.id;
  const [a] = await ctx.db.insert(s.abmAccounts).values({ tenantId, contactId: person!.id, ownerId: boss.me.user.id, reason: 'teste' }).returning(); abmId = a!.id;
});
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  if (!ctx) return; await wipe(); const [l] = await ctx.db.select().from(s.leads).where(eq(s.leads.id, leadId)); await ctx.db.delete(s.abmAccounts).where(eq(s.abmAccounts.id, abmId)); await ctx.db.delete(s.leads).where(eq(s.leads.id, leadId)); await ctx.db.delete(s.campaigns).where(eq(s.campaigns.id, campaignId)); if (l) await ctx.db.delete(s.contacts).where(eq(s.contacts.id, l.contactId));
  const key = and(eq(s.tenantModules.tenantId, tenantId), eq(s.tenantModules.module, 'marketing')); if (old) await ctx.db.update(s.tenantModules).set({ enabled: old.enabled, mode: old.mode, disabledFeatures: old.disabledFeatures }).where(key); else await ctx.db.delete(s.tenantModules).where(key); await ctx.close();
});
describe('Relatório de tráfego pago', () => {
  const sheet = () => ['Campanha;Dia;Custo;Impr.;Cliques;Conversões', `prefeituras_digitais_teste;${day(3)};500,00;20000;400;25`, `Campanha parada;${day(3)};900,00;30000;200;0`, `Campanha parada;${day(15)};100,00;5000;50;2`].join('\n');
  it('confere antes de gravar, não soma em dobro e cruza com lead e conta-alvo', async () => {
    const send = (save: boolean, text = sheet()) => boss.post('/marketing/trafego/importar', { platform: 'google_ads', text, save });
    const preview = await send(false); ok(preview); expect(preview.json()).toMatchObject({ rows: 3, campaigns: 2, spendCents: 150000 }); expect((await report()).campaigns).toHaveLength(0);
    ok(await send(true)); ok(await send(true)); const r = await report();
    expect(r.totals).toMatchObject({ spendCents: 140000, contacts: 25 }); expect(r.previous.spendCents).toBe(10000);
    const good = r.campaigns.find((c: { name: string }) => c.name.startsWith('prefeituras')), bad = r.campaigns.find((c: { name: string }) => c.name === 'Campanha parada');
    expect(good).toMatchObject({ crmCampaignId: campaignId, crmAuto: true, crm: { leads: 1, qualified: 1, accounts: 1 } }); expect(bad.decision).toMatchObject({ verdict: 'pausar', wasteCents: 90000 }); expect(r.abm).toEqual([{ id: abmId, name: 'Prefeitura Tráfego Teste', campaignId }]);
    ok(await boss.put('/marketing/trafego/metas', { monthlyBudgetCents: 500000, targetCprCents: 3000 })); const goal = await report(); expect(goal.campaigns.find((c: { name: string }) => c.name.startsWith('prefeituras')).decision.verdict).toBe('escalar'); expect(goal.settings.targetCprCents).toBe(3000);
    expect((await send(false, 'a;b\n1;2')).statusCode).toBe(422);
  });
  it('conecta a Meta só com leitura, usa a frequência da plataforma e guarda o token cifrado', async () => {
    const calls: string[] = []; vi.stubGlobal('fetch', vi.fn(async (url: URL, init: RequestInit) => {
      const u = new URL(String(url)); calls.push((init.method ?? 'GET') + ' ' + u.pathname); expect(u.search).not.toContain('SEGREDO'); expect(u.hostname).toBe('graph.facebook.com');
      const body = u.pathname.endsWith('/campaigns') ? { data: [{ id: '77', name: 'Leads Meta', objective: 'OUTCOME_LEADS', effective_status: 'ACTIVE' }] } : u.pathname.endsWith('/insights') ? (u.searchParams.get('level') === 'campaign' ? { data: [{ campaign_id: '77', reach: '4000', frequency: '4.6' }] } : { data: [{ campaign_id: '77', campaign_name: 'Leads Meta', ad_name: 'Vídeo 1', date_start: day(2), spend: '120.50', impressions: '9000', inline_link_clicks: '80', objective: 'OUTCOME_LEADS', actions: [{ action_type: 'lead', value: '6' }, { action_type: 'onsite_conversion.lead_grouped', value: '6' }] }] }) : { name: 'BKT Anúncios', currency: 'BRL' };
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    const r = await boss.post('/marketing/trafego/contas', { accountId: 'act_123456789', token: 'SEGREDO'.repeat(5) }); ok(r); expect(r.json()).toMatchObject({ name: 'BKT Anúncios', rows: 1 }); expect(calls.every((c) => c.startsWith('GET '))).toBe(true);
    const data = await report('&platform=meta_ads'); expect(data.campaigns[0]).toMatchObject({ name: 'Leads Meta', frequency: 4.6, status: 'ACTIVE', now: { spendCents: 12050, results: 6 }, ads: [{ ad: 'Vídeo 1' }] }); expect(JSON.stringify(data)).not.toMatch(/SEGREDO|encrypted/i);
    const [a] = await ctx.db.select().from(adAccounts).where(eq(adAccounts.tenantId, tenantId)); expect(a!.encryptedToken).not.toContain('SEGREDO');
    expect((await boss.post('/marketing/trafego/importar', { platform: 'meta_ads', text: sheet(), save: true })).statusCode).toBe(422);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 190 } }), { status: 400 }))); expect((await boss.post(`/marketing/trafego/contas/${a!.id}/coletar`, {})).json().detail).toMatch(/expirou/); expect((await report('&platform=meta_ads')).campaigns).toHaveLength(1);
  });
  it('escolhe o resultado certo por objetivo, sem contar o mesmo lead duas vezes', () => {
    const a = (action_type: string, value: number) => ({ action_type, value }); expect(metaResult('OUTCOME_LEADS', [a('lead', 6), a('onsite_conversion.lead_grouped', 6), a('onsite_conversion.messaging_conversation_started_7d', 2)], 50)).toEqual({ type: 'contato', results: 8 });
    expect(metaResult('OUTCOME_AWARENESS', [a('lead', 1)], 5).type).toBe('marca'); expect(metaResult('OUTCOME_TRAFFIC', [a('landing_page_view', 40)], 50)).toEqual({ type: 'visita', results: 40 });
  });
});
describe('Indicadores por canal', () => {
  const row = (metric: string, value: number, startOn: string, endOn: string, basis = 'periodo') => ({ metric, value, startOn, endOn, basis, method: 'api', profile: 'p', scope: 'proprio' }) as never;
  const range = { from: '2026-12-01', to: '2026-12-10' }, pick = (k: ReturnType<typeof socialKpis>, key: string) => k.find((x) => x.key === key)!;
  it('compara a mesma janela e calcula taxa só com números da mesma janela', () => {
    const k = socialKpis('instagram', [row('alcance', 1000, '2026-12-01', '2026-12-10'), row('curtidas', 40, '2026-12-01', '2026-12-10'), row('comentarios', 10, '2026-12-01', '2026-12-10'), row('alcance', 800, '2026-11-21', '2026-11-30'), row('curtidas', 999, '2026-12-01', '2026-12-05'), row('seguidores', 100, '2026-11-30', '2026-11-30', 'estoque'), row('seguidores', 130, '2026-12-10', '2026-12-10', 'estoque')], range);
    expect(pick(k, 'alcance')).toMatchObject({ value: 1000, previous: 800 }); expect(pick(k, 'engajamento').value).toBe(5); expect(pick(k, 'novos').value).toBe(30); expect(pick(k, 'cliques')).toMatchObject({ value: null, note: 'Ainda sem dado' }); expect(k.map((x) => x.key)).not.toContain('impressoes');
  });
  it('YouTube mostra o que cresceu no período, não o total desde sempre', () => {
    const rows = [row('visualizacoes', 5000, '2026-11-30', '2026-11-30', 'acumulado'), row('visualizacoes', 5600, '2026-12-10', '2026-12-10', 'acumulado'), row('visualizacoes', 5300, '2026-12-05', '2026-12-05', 'acumulado')]; const k = socialKpis('youtube', rows, range); expect(pick(k, 'visualizacoes').value).toBe(600); expect(pick(k, 'total').value).toBe(5600); expect(socialSeries('youtube', rows, range)[0]!.points).toHaveLength(2);
  });
  it('reconhece busca pela marca', () => { for (const q of ['bkt', 'bk telecom aracaju', 'bktele', 'grupo bkt']) expect(isBrandQuery(q), q).toBe(true); for (const q of ['internet para empresas', 'bkto', 'cidades inteligentes']) expect(isBrandQuery(q), q).toBe(false); });
  it('responde com o motivo quando o canal não está ligado', async () => { const r = await boss.get(`/marketing/studio/channel-report?channel=newsletter&from=${day(30)}&to=${day(1)}`); ok(r); expect(r.json()).toMatchObject({ channel: 'newsletter', status: 'empty' }); expect(r.json().kpis.map((k: { label: string }) => k.label)).toContain('Taxa de abertura'); });
});
