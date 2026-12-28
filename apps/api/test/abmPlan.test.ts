/** ABM — plano trimestral e pirâmide: base do CRM, Tier pelas faixas, seleção, aprovação, fechamento congelado e acesso. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';
import * as s from '../src/db/schema';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, lucas: Client;
const year = 2030 + Math.floor(Math.random() * 60);
const ids: Record<string, string> = {};
beforeAll(async () => {
  ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); lucas = await login(ctx.app, 'lucas@yepnet.test');
  const t = carlos.me.tenant.id, owner = carlos.me.user.id, tag = `PlanoT${year}`;
  const mk = async (name: string, score: number | null, classKey: string | null, nature: 'publica' | 'privada') => {
    const [c] = await ctx.db.insert(s.contacts).values({ tenantId: t, name: `${tag} ${name}`, segment: nature === 'publica' ? 'governamental' : 'empresarial', nature, ownerId: owner, createdBy: owner }).returning({ id: s.contacts.id });
    if (score != null) await ctx.db.insert(s.csAssessments).values({ tenantId: t, contactId: c!.id, kind: 'ipc', data: {}, score, level: 'completa', actorId: owner });
    if (classKey) await ctx.db.insert(s.contactClassifications).values({ tenantId: t, contactId: c!.id, classKey });
    ids[name] = c!.id;
  };
  await mk('Alfa', 95, 'Reputação', 'publica'); await mk('Beta', 90, 'Expansão', 'privada'); await mk('Gama', 80, 'Potencial', 'privada'); await mk('Delta', 79, 'Potencial', 'publica'); await mk('SemIpc', null, 'Potencial', 'privada'); await mk('SemClasse', 85, null, 'privada');
});
afterAll(async () => { await ctx.close(); });

describe('ABM — plano trimestral', () => {
  let plan = '';
  const view = async () => { const r = await carlos.get(`/abm/plans/${plan}`); expect(r.statusCode, r.body).toBe(200); return r.json(); };
  it('cria o plano do trimestre, sem copiar contas, e não duplica o trimestre', async () => {
    const r = await carlos.post('/abm/plans', { year, quarter: 1, objective: null, capacity: { '1': 1 } }); expect(r.statusCode, r.body).toBe(201); plan = r.json().id;
    expect((await carlos.post('/abm/plans', { year, quarter: 1 })).statusCode).toBe(422);
    const v = await view(); expect(v.plan).toMatchObject({ status: 'rascunho', startsOn: `${year}-01-01`, endsOn: `${year}-03-31` }); expect(v.accounts).toHaveLength(0);
    expect(v.bands).toMatchObject({ tier1Above: 90, tier2From: 80 });
  });
  it('base elegível do CRM com Tier pelas faixas e filtros', async () => {
    const r = await carlos.get(`/abm/plans/${plan}/base?q=PlanoT${year}`); expect(r.statusCode, r.body).toBe(200);
    const by = Object.fromEntries(r.json().items.map((x: { name: string }) => [x.name.split(' ')[1], x]));
    expect([by.Alfa.tier, by.Beta.tier, by.Gama.tier, by.Delta.tier, by.SemIpc.tier]).toEqual([1, 2, 2, 3, null]);
    expect(by.Alfa.market).toBe('B2G'); expect(by.SemIpc.pending).toEqual(['sem_ipc']); expect(by.SemClasse.pending).toEqual(['sem_classe']);
    expect((await carlos.get(`/abm/plans/${plan}/base?q=PlanoT${year}&tier=2`)).json().items).toHaveLength(3);
    expect((await carlos.get(`/abm/plans/${plan}/base?q=PlanoT${year}&market=B2G`)).json().items).toHaveLength(2);
  });
  it('seleção, pirâmide só das escolhidas, capacidade e pendências', async () => {
    expect((await carlos.post(`/abm/plans/${plan}/accounts`, { contactIds: [ids.Alfa, ids.Beta, ids.Delta, ids.SemIpc, ids.SemClasse] })).json()).toMatchObject({ added: 5 });
    const v = await view();
    const names = (cs: string[]) => cs.map((c) => v.accounts.find((a: { contactId: string }) => a.contactId === c).name.split(' ')[1]);
    expect(names(v.pyramid.tiers[0].accounts)).toEqual(['Alfa']); expect(names(v.pyramid.tiers[1].accounts)).toEqual(['Beta', 'SemClasse']); expect(names(v.pyramid.tiers[2].accounts)).toEqual(['Delta']);
    expect(v.pyramid.tiers[0]).toMatchObject({ capacity: 1, over: false });
    expect(names(v.pyramid.pending).sort()).toEqual(['SemClasse', 'SemIpc']);
    // a base deixa de oferecer quem já está no plano
    expect((await carlos.get(`/abm/plans/${plan}/base?q=PlanoT${year}`)).json().items.map((x: { name: string }) => x.name.split(' ')[1])).toEqual(['Gama']);
  });
  it('aprovar exige objetivo; depois a seleção muda só com motivo; o CRM atualiza o Tier sem mudar o pertencimento', async () => {
    let v = await view();
    expect((await carlos.post(`/abm/plans/${plan}/status`, { rowVersion: v.plan.rowVersion, to: 'aprovado' })).statusCode).toBe(422);
    await carlos.patch(`/abm/plans/${plan}`, { rowVersion: v.plan.rowVersion, objective: 'Gerar demandas qualificadas em segurança pública' });
    v = await view();
    const ok = await carlos.post(`/abm/plans/${plan}/status`, { rowVersion: v.plan.rowVersion, to: 'aprovado' }); expect(ok.statusCode, ok.body).toBe(200);
    v = await view(); expect(v.plan.bands).toMatchObject({ tier1Above: 90, tier2From: 80 });
    expect((await carlos.post(`/abm/plans/${plan}/accounts`, { contactIds: [ids.Gama] })).statusCode).toBe(422);
    expect((await carlos.post(`/abm/plans/${plan}/accounts`, { contactIds: [ids.Gama], justification: 'Pedido do Comercial' })).statusCode).toBe(200);
    expect((await carlos.post(`/abm/plans/${plan}/accounts/${ids.Gama}/remove`, {})).statusCode).toBe(422);
    expect((await carlos.post(`/abm/plans/${plan}/accounts/${ids.Gama}/remove`, { reason: 'Conta sem orçamento' })).statusCode).toBe(200);
    // nova avaliação no CRM: Delta sobe para Tier 2 e continua no plano
    await ctx.db.insert(s.csAssessments).values({ tenantId: carlos.me.tenant.id, contactId: ids.Delta!, kind: 'ipc', data: {}, score: 86, level: 'completa', actorId: carlos.me.user.id });
    v = await view(); const d = v.accounts.find((a: { contactId: string }) => a.contactId === ids.Delta); expect(d).toMatchObject({ score: 86, tier: 2 });
    // ajuste autorizado de Tier, com trilha
    expect((await carlos.post(`/abm/plans/${plan}/accounts/${ids.Beta}/tier`, { tier: 1, reason: 'Decisão da diretoria' })).statusCode).toBe(200);
    v = await view(); expect(v.accounts.find((a: { contactId: string }) => a.contactId === ids.Beta)).toMatchObject({ tier: 1, crmTier: 2, tierOverride: 1 });
    expect(v.events.map((e: { type: string }) => e.type)).toEqual(expect.arrayContaining(['criado', 'conta_incluida', 'status:aprovado', 'conta_retirada', 'tier_ajustado']));
  });
  it('encerrar congela score, Tier e classe; mudança posterior no CRM não muda o resultado', async () => {
    let v = await view();
    await carlos.post(`/abm/plans/${plan}/status`, { rowVersion: v.plan.rowVersion, to: 'em_execucao' }); v = await view();
    const r = await carlos.post(`/abm/plans/${plan}/status`, { rowVersion: v.plan.rowVersion, to: 'encerrado' }); expect(r.statusCode, r.body).toBe(200);
    await ctx.db.insert(s.csAssessments).values({ tenantId: carlos.me.tenant.id, contactId: ids.Alfa!, kind: 'ipc', data: {}, score: 40, level: 'completa', actorId: carlos.me.user.id });
    v = await view(); expect(v.accounts.find((a: { contactId: string }) => a.contactId === ids.Alfa)).toMatchObject({ score: 95, tier: 1, frozen: true });
    expect(v.accounts.find((a: { contactId: string }) => a.contactId === ids.Beta)).toMatchObject({ tier: 1 });
    expect((await carlos.post(`/abm/plans/${plan}/accounts`, { contactIds: [ids.Gama], justification: 'Tarde demais' })).statusCode).toBe(422);
  });
  it('reaproveitar é explícito e o próximo trimestre não vem preenchido', async () => {
    const r = await carlos.post('/abm/plans', { year, quarter: 2, objective: 'Continuidade' }); const next = r.json().id;
    expect((await carlos.get(`/abm/plans/${next}`)).json().accounts).toHaveLength(0);
    const reuse = (await carlos.get(`/abm/plans/${next}/reuse`)).json(); expect(reuse.from.quarter).toBe(1); expect(reuse.items.length).toBe(5);
  });
  it('acesso: quem não é gestão não aprova nem muda faixas, e só vê as contas da própria carteira', async () => {
    expect((await lucas.post('/abm/plans', { year, quarter: 3 })).statusCode).toBe(403);
    expect((await lucas.put('/abm/plans/bands', { tier1Above: 90, tier2From: 80, note: 'teste de acesso' })).statusCode).toBe(403);
    const r = await lucas.get(`/abm/plans/${plan}`); expect(r.statusCode).toBe(200);
    expect(r.json().accounts).toHaveLength(0); expect(r.json().hiddenAccounts).toBe(5);
  });
  it('faixas versionadas preservam o restante da configuração do ABM', async () => {
    const before = (await carlos.get('/abm/settings')).json();
    expect((await carlos.put('/abm/plans/bands', { tier1Above: 70, tier2From: 80, note: 'faixas inválidas' })).statusCode).toBe(422);
    const ok = await carlos.put('/abm/plans/bands', { tier1Above: 90, tier2From: 80, note: 'Faixas aprovadas pela gestão' }); expect(ok.statusCode, ok.body).toBe(200);
    expect((await carlos.get('/abm/settings')).json().influence).toEqual(before.influence);
    const [last] = (await ctx.db.execute(sql`select config from abm_settings where tenant_id = ${carlos.me.tenant.id} order by version desc limit 1`)).rows as { config: { tierBands: unknown } }[];
    expect(last!.config.tierBands).toEqual({ tier1Above: 90, tier2From: 80 });
  });
});
