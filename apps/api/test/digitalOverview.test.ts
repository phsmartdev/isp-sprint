import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, like } from 'drizzle-orm';
import { digitalEntities, digitalProfiles } from '../src/db/marketingRegistry';
import { studioMetrics } from '../src/db/marketingStudio';
import { plus } from '../src/services/channelReport';
import { digitalOverview, total } from '../src/services/digitalOverview';
import { login, makeApp } from './helpers';

// Data no futuro: nenhum dado dos outros testes cai nesta janela.
const TODAY = '2031-01-31', FROM = '2031-01-01', TO = '2031-01-30';
let ctx: Awaited<ReturnType<typeof makeApp>>, tenantId: string, actorId: string, entity = '', client: Awaited<ReturnType<typeof login>>;
beforeAll(async () => { ctx = await makeApp(); client = await login(ctx.app, 'carlos@yepnet.test'); tenantId = client.me.tenant.id; actorId = client.me.user.id; });
afterAll(async () => { if (!ctx) return; await ctx.db.delete(studioMetrics).where(and(eq(studioMetrics.tenantId, tenantId), like(studioMetrics.profile, 'ov-%'))); if (entity) { await ctx.db.delete(digitalProfiles).where(eq(digitalProfiles.entityId, entity)); await ctx.db.delete(digitalEntities).where(inArray(digitalEntities.id, [entity])); } await ctx.close(); });

describe('visão geral somando as redes', () => {
  it('soma o último número de cada rede, mesmo coletado em dias diferentes, e diz o que falta', async () => {
    const [own] = await ctx.db.insert(digitalEntities).values({ tenantId, scope: 'proprio', name: 'BKT visão geral teste' }).returning(); entity = own!.id;
    const profile = (channel: string, active = true) => ({ tenantId, entityId: entity, channel, name: channel, profileUrl: `https://exemplo.com/ov-${channel}${active ? '' : '-velho'}`, profileId: `ov-${channel}${active ? '' : '-velho'}`, active });
    await ctx.db.insert(digitalProfiles).values([profile('instagram'), profile('linkedin'), profile('facebook'), profile('tiktok'), profile('linkedin', false)]);
    const row = (channel: string, metric: string, value: number, startOn: string, endOn = startOn, basis = 'periodo', profileId = `ov-${channel}`) => ({ tenantId, actorId, channel, profile: profileId, scope: 'proprio', metric, basis, startOn, endOn, value, source: 'https://exemplo.com', method: 'api' }) as typeof studioMetrics.$inferInsert;
    await ctx.db.insert(studioMetrics).values([
      row('instagram', 'seguidores', 100, TODAY, TODAY, 'estoque'), row('instagram', 'seguidores', 80, '2030-12-30', '2030-12-30', 'estoque'),
      row('linkedin', 'seguidores', 50, '2031-01-20', '2031-01-20', 'estoque'), row('linkedin', 'seguidores', 45, '2030-12-28', '2030-12-28', 'estoque'),
      row('linkedin', 'seguidores', 999, TODAY, TODAY, 'estoque', 'ov-linkedin-velho'), row('newsletter', 'inscritos', 7, '2031-01-15', '2031-01-15', 'estoque'),
      row('instagram', 'visualizacoes', 1000, FROM, TO), row('linkedin', 'impressoes', 300, FROM, TO), row('instagram', 'cliques', 12, FROM, TO),
      // Facebook chega dia a dia: vale a soma dos 30 dias, não o último.
      ...Array.from({ length: 30 }, (_, i) => row('facebook', 'visualizacoes', 10, plus(FROM, i))), ...Array.from({ length: 30 }, (_, i) => row('facebook', 'visualizacoes', 5, plus(FROM, i - 30))),
    ]);
    const { cards: c, from, to } = await digitalOverview(ctx.db, tenantId, TODAY); expect([from, to]).toEqual([FROM, TO]);
    expect(c.audiencia).toMatchObject({ value: 157, previous: null }); expect(c.audiencia.parts.map((p) => [p.channel, p.value, p.previous])).toEqual([['instagram', 100, 80], ['linkedin', 50, 45], ['newsletter', 7, null]]);
    expect(c.audiencia.missing).toEqual(expect.arrayContaining(['facebook', 'tiktok']));
    expect(c.impressoes.value).toBe(1600); expect(c.impressoes.parts.find((p) => p.channel === 'facebook')).toMatchObject({ value: 300, previous: 150 }); expect(c.impressoes.missing).toContain('tiktok');
    expect(c.cliques.parts.find((p) => p.channel === 'instagram')).toMatchObject({ value: 12 });
  });
  it('sem parcelas fica vazio, nunca zero; variação só com todas as parcelas comparáveis', () => {
    const part = (value: number, previous: number | null) => ({ channel: 'x', value, previous, note: '' });
    expect(total([])).toMatchObject({ value: null, previous: null }); expect(total([part(5, 4), part(3, 2)])).toMatchObject({ value: 8, previous: 6 }); expect(total([part(5, 4), part(3, null)]).previous).toBeNull();
  });
  it('a rota responde os seis indicadores', async () => { const r = await client.get('/marketing/studio/overview'); if (r.statusCode === 200) expect(Object.keys(r.json().cards).sort()).toEqual(['audiencia', 'cliques', 'engajamento', 'impressoes', 'publicacoes', 'sessoes']); else expect(r.statusCode).toBe(403); });
});
