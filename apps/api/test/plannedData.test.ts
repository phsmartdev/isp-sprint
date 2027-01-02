/** Dados Planejados: chamados do GLPI dos grupos e pessoas do Comercial, SLA universal, nível de serviço e avisos. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';
import { GLPI_CREDS, startFakeGlpi, type FakeGlpi } from './fakeGlpi';
import { setTransportFactory } from '../src/services/email';
import { runGlpiSla } from '../src/services/glpiSla';
import * as s from '../src/db/schema';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let glpi: FakeGlpi;
let carlos: Client, lucas: Client, ana: Client, rafael: Client;
let tenantId = '';
const sent: { to: string; subject: string; text: string; html?: string }[] = [];
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
// quarta-feira 25/11/2026, 14:00 em Brasília
const NOW = new Date('2026-11-25T17:00:00Z');
const ids: Record<string, number> = {};

beforeAll(async () => {
  // o painel calcula a situação com a hora atual: o relógio fica na data dos chamados de teste (não depende do dia em que roda)
  vi.useFakeTimers({ toFake: ['Date'], now: NOW, shouldAdvanceTime: true });
  ctx = await makeApp();
  glpi = await startFakeGlpi();
  [carlos, lucas, ana, rafael] = (await Promise.all(['carlos', 'lucas', 'ana', 'rafael'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client, Client, Client];
  const [u] = await ctx.db.select({ t: s.users.tenantId }).from(s.users).where(eq(s.users.email, 'carlos@yepnet.test')).limit(1);
  tenantId = u!.t;
  setTransportFactory(() => ({ sendMail: async (m: (typeof sent)[number]) => { sent.push(m); return { messageId: `m${sent.length}` }; } }) as never);
  ok(await carlos.put('/admin/smtp', { host: 'smtp.exemplo.test', port: 587, secure: false, username: 'u', password: 'x', fromName: 'RevOps', fromEmail: 'avisos@yepnet.test', replyTo: null, enabled: true }));
  ok(await carlos.put('/admin/integrations/glpi', { enabled: true, config: { baseUrl: glpi.url, clientId: GLPI_CREDS.clientId, username: GLPI_CREDS.username }, secrets: { clientSecret: GLPI_CREDS.clientSecret, password: GLPI_CREDS.password } }));
});
afterAll(async () => {
  await carlos.put('/admin/smtp', { host: 'smtp.exemplo.test', port: 587, secure: false, username: 'u', fromName: 'RevOps', fromEmail: 'avisos@yepnet.test', replyTo: null, enabled: false });
  await ctx.db.execute(sql`update integrations set enabled = false where kind = 'glpi'`);
  await ctx.db.execute(sql`update glpi_sla_settings set enabled = false`);
  await ctx.db.execute(sql`update users set glpi_user_id = null, glpi_user_name = null, glpi_group_ids = '{}', glpi_group_names = '{}'`);
  setTransportFactory(null);
  await glpi.close();
  await ctx.close();
  vi.useRealTimers();
});

describe('Dados Planejados', () => {
  it('cadastro: usuário e grupos do GLPI de cada pessoa (busca no GLPI)', async () => {
    const users = ok(await carlos.get('/admin/glpi/users?q=lucas')).json().items;
    expect(users).toEqual([{ id: 31, name: 'Lucas Lima (lucas.lima)' }]);
    expect(ok(await carlos.get('/admin/glpi/groups?q=comer')).json().items).toEqual([{ id: 21, name: 'Comercial' }]);
    expect((await lucas.get('/admin/glpi/users')).statusCode).toBe(403);
    ok(await carlos.patch(`/admin/users/${lucas.me.user.id}`, { glpiUserId: 31, glpiUserName: 'Lucas Lima (lucas.lima)', glpiGroups: [{ id: 21, name: 'Comercial' }] }));
    ok(await carlos.patch(`/admin/users/${ana.me.user.id}`, { glpiUserId: 32, glpiUserName: 'Ana Souza (ana.souza)', glpiGroups: [{ id: 21, name: 'Comercial' }] }));
    const list = ok(await carlos.get('/admin/users')).json().users as { id: string; glpiUserId: number | null; glpiGroupIds: number[] }[];
    expect(list.find((u) => u.id === lucas.me.user.id)).toMatchObject({ glpiUserId: 31, glpiGroupIds: [21] });
  });

  it('SLA universal em horas úteis: lê o GLPI, separa atrasado, sem responsável e nível de serviço; avisa por e-mail sem repetir', async () => {
    ok(await carlos.put('/admin/dados-planejados', {
      enabled: true, rootEntityId: 0, managerIds: [carlos.me.user.id], groupLeaders: { '21': [ana.me.user.id] },
      settings: { goalPct: 95, slaSource: 'universal', solveHours: 8, ownHours: 2, businessHoursOnly: true, businessStart: 8, businessEnd: 18, businessDays: [1, 2, 3, 4, 5], warnHours: [4, 1], unassignedMinutes: 60, repeatLateHours: 2, escalateAfterHours: 4, digestHour: 8, email: true, whatsapp: true },
    }));
    // A: do Lucas, aberto ontem 9:00 → 8 h úteis = ontem 17:00 → atrasado há 21 h (escala)
    ids.A = glpi.seed({ name: 'Revisão de proposta: link 200 Mb', date: '2026-11-24 09:00:00', team: [{ type: 'Group', id: 21 }, { type: 'User', id: 31 }] });
    // B: do grupo, sem responsável há 1 h 30
    ids.B = glpi.seed({ name: 'Aditivo de contrato: 3 pontos', date: '2026-11-25 12:30:00', team: [{ type: 'Group', id: 21 }] });
    // C: de outro grupo (NOC): fora do painel
    ids.C = glpi.seed({ name: 'Queda de link', date: '2026-11-25 10:00:00', team: [{ type: 'Group', id: 11 }] });
    // D: resolvido no prazo; E: resolvido fora (aberto sexta 9:00, prazo sexta 17:00, resolvido terça)
    ids.D = glpi.seed({ name: 'Proposta Escola Modelo', date: '2026-11-23 09:00:00', status: 5, date_solve: '2026-11-23 11:00:00', team: [{ type: 'Group', id: 21 }, { type: 'User', id: 31 }] });
    ids.E = glpi.seed({ name: 'Renovação Clínica Modelo', date: '2026-11-20 09:00:00', status: 6, date_solve: '2026-11-24 10:00:00', team: [{ type: 'Group', id: 21 }, { type: 'User', id: 31 }] });

    sent.length = 0;
    const r = await runGlpiSla(ctx.db, ctx.app.config, tenantId, { force: true, now: NOW });
    expect(r).toMatchObject({ sync: { stored: 4 } });
    const d = ok(await carlos.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json();
    expect(d.kpi).toMatchObject({ open: 2, late: 1, unassigned: 1, solved: 2, solvedLate: 1, serviceLevel: 50 });
    expect(d.pending.map((p: { glpiId: number }) => p.glpiId)).toEqual([ids.A, ids.B]);
    expect(d.pending[0]).toMatchObject({ situation: 'atrasado', assignees: ['lucas.lima'], groups: ['Comercial'], todo: 'assumir e solucionar' });
    expect(d.pending[0].glpiUrl).toBe(`${glpi.url}/front/ticket.form.php?id=${ids.A}`);
    expect(d.pending[1]).toMatchObject({ unassigned: true });
    expect(d.byGroup[0]).toMatchObject({ name: 'Comercial', open: 2, late: 1, serviceLevel: 50 });
    expect(d.sla).toMatchObject({ source: 'universal', solveHours: 8, businessHoursOnly: true });

    // Apenas o escalonamento e o resumo consolidado são enviados. Sem rajada por chamado.
    const to = (email: string, re: RegExp) => sent.some((m) => m.to === email && re.test(m.subject));
    expect(sent.every((m) => !/^\[(VENCEU|SEM RESPONSÁVEL|A VENCER|CHEGOU)\]/.test(m.subject))).toBe(true);
    expect(to('carlos@yepnet.test', new RegExp(`\\[ESCALADO PARA A GESTÃO\\] #${ids.A}`))).toBe(true);
    expect(to('lucas@yepnet.test', /^Dados Planejados —/)).toBe(true);
    const summaries = sent.filter((m) => m.subject.startsWith('Dados Planejados —'));
    expect(summaries.filter((m) => m.to === 'ana@yepnet.test')).toHaveLength(1);
    expect(summaries.find((m) => m.to === 'ana@yepnet.test')!.text).toContain(`#${ids.B}`);
    expect(summaries.find((m) => m.to === 'lucas@yepnet.test')!.html).toContain(`ticket.form.php?id=${ids.A}`);
    expect(sent.some((m) => m.text.includes(`#${ids.C} `))).toBe(false);
    const n = sent.length;
    await runGlpiSla(ctx.db, ctx.app.config, tenantId, { force: true, now: new Date(NOW.getTime() + 2 * 3_600_000) });
    expect(sent.length).toBe(n); // mesmo após duas horas, nada repete
    expect(ok(await carlos.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json().pending[0].lastAlert).toMatchObject({ channels: ['email'] });
  });

  it('cada um vê os seus e os dos seus grupos; reatribuído para fora do Comercial sai do painel', async () => {
    expect(ok(await lucas.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json().kpi.open).toBe(2);
    expect(ok(await rafael.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json().kpi.open).toBe(0);
    expect((await rafael.get('/admin/dados-planejados')).statusCode).toBe(403);
    // a tela chama a rotina: roda e, logo depois, não roda de novo (no máximo a cada 4 minutos)
    ok(await lucas.post('/dados-planejados/tick'));
    expect(ok(await ana.post('/dados-planejados/tick')).json()).toEqual({ ran: false });
    const t = glpi.tickets.get(ids.B!)!;
    t.team = [{ type: 'Group', id: 11, role: 'assigned' }];
    t.date_mod = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(NOW.getTime() + 121 * 60_000));
    await runGlpiSla(ctx.db, ctx.app.config, tenantId, { force: true, now: new Date(NOW.getTime() + 140 * 60_000) });
    const d = ok(await carlos.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json();
    expect(d.pending.map((p: { glpiId: number }) => p.glpiId)).toEqual([ids.A]);
    const cfg = ok(await carlos.get('/admin/dados-planejados')).json();
    expect(cfg.groups).toEqual([{ id: 21, name: 'Comercial', members: expect.arrayContaining(['Lucas Lima', 'Ana Souza']) }]);
    expect(cfg.recent.length).toBeGreaterThan(0);
  });

  it('perfil da integração sem direito recursivo: lê também cada subentidade; a releitura completa traz o que ficou de fora', async () => {
    glpi.setRecursion(false);
    try {
      ids.F = glpi.seed({ name: 'Chamado na subentidade', entity: 4, date: '2026-11-25 13:00:00', team: [{ type: 'User', id: 31 }] });
      const r = (await runGlpiSla(ctx.db, ctx.app.config, tenantId, { force: true, full: true, now: new Date(NOW.getTime() + 30 * 60_000) })) as { sync: { entities: { name: string }[] } };
      expect(r.sync.entities.map((e) => e.name)).toContain('Raiz > Clientes > Hospital São Lucas');
      const d = ok(await carlos.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json();
      expect(d.pending.map((p: { glpiId: number }) => p.glpiId)).toContain(ids.F);
      // pela rota do botão "Ler GLPI agora"
      const run = ok(await carlos.post('/admin/dados-planejados/run')).json();
      expect(run.sync.read).toBeGreaterThan(0);
    } finally { glpi.setRecursion(true); }
  });

  it('1º atendimento pela primeira mensagem do Comercial; menções e pedidos de aprovação no painel e nas listas', async () => {
    const at = (h: string) => `2026-11-25 ${h}:00`;
    const mention = (id: number, name: string) => `<p>Olá <span data-user-mention="true" data-user-id="${id}">@${name}</span>, pode ver?</p>`;
    // G: do Comercial, aberto pelo técnico (requerente); a Ana responde 40 min depois citando o Lucas
    ids.G = glpi.seed({ name: 'Proposta com 1ª resposta', date: at('09:00'), team: [{ type: 'Group', id: 21 }, { type: 'User', id: 33, role: 'requester' }], timeline: [
      { type: 'Followup', item: { id: 9001, user: { id: 33, name: 'tecnico.noc' }, content: '<p>complemento do requerente</p>', date: at('09:10') } },
      { type: 'Followup', item: { id: 9002, user: { id: 32, name: 'ana.souza' }, content: mention(31, 'Lucas'), date: at('09:40') } },
    ] });
    // H: do NOC (fora do Comercial): cita a Ana e pede aprovação ao Lucas
    ids.H = glpi.seed({ name: 'Mudança de rota', date: at('10:00'), team: [{ type: 'Group', id: 11 }], timeline: [
      { type: 'Followup', item: { id: 9003, user: { id: 33, name: 'tecnico.noc' }, content: mention(32, 'Ana'), date: at('10:30') } },
      { type: 'Validation', item: { id: 9004, requester: { id: 33, name: 'tecnico.noc' }, requested_approver_type: 'User', requested_approver_id: 31, status: 2, submission_date: at('10:45') } },
    ] });
    // I: do NOC, aprovação do grupo Comercial já decidida (não fica pendente)
    ids.I = glpi.seed({ name: 'Compra de ONU', date: at('10:00'), team: [{ type: 'Group', id: 11 }], timeline: [
      { type: 'Validation', item: { id: 9005, requester: { id: 33, name: 'tecnico.noc' }, requested_approver_type: 'Group', requested_approver_id: 21, status: 3, submission_date: at('10:05'), approval_date: at('11:00') } },
    ] });
    await runGlpiSla(ctx.db, ctx.app.config, tenantId, { force: true, full: true, now: new Date(NOW.getTime() + 40 * 60_000) });
    const d = ok(await carlos.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json();
    const g = d.pending.find((p: { glpiId: number }) => p.glpiId === ids.G);
    expect(g.firstResponse.by).toBe('Ana Souza');
    expect(d.kpi).toMatchObject({ firstResponseCount: 1, firstResponseMin: 40, approvalsPending: 1, mentionsOpen: 2 });
    expect(d.pending.map((p: { glpiId: number }) => p.glpiId)).not.toContain(ids.H); // só citado: fora das pendências de SLA
    expect(d.mentions).toEqual(expect.arrayContaining([
      expect.objectContaining({ glpiId: ids.H, person: 'Ana Souza', by: 'tecnico.noc', answeredAt: null }),
      expect.objectContaining({ glpiId: ids.G, person: 'Lucas Lima', by: 'ana.souza', answeredAt: null }),
    ]));
    expect(d.approvals).toEqual([expect.objectContaining({ glpiId: ids.H, approver: 'Lucas Lima', requester: 'tecnico.noc', isGroup: false })]);
    expect(d.approvals[0].waiting).toMatch(/^há /);
    // a pessoa citada recebe o aviso da menção (uma vez)
    const avisos = await ctx.db.select({ userId: s.glpiSlaAlerts.userId, key: s.glpiSlaAlerts.alertKey }).from(s.glpiSlaAlerts).where(eq(s.glpiSlaAlerts.stage, 'mencao'));
    expect(avisos.some((a) => a.userId === ana.me.user.id && a.key.startsWith(`${ids.H}:mencao:`))).toBe(true);
    // o Lucas responde no H depois da menção à Ana? não conta; a Ana responde: menção respondida
    glpi.tickets.get(ids.H!)!.timeline.push({ type: 'Followup', item: { id: 9006, user: { id: 32, name: 'ana.souza' }, content: '<p>Vi, ok.</p>', date: at('11:30') } });
    glpi.tickets.get(ids.H!)!.date_mod = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(NOW.getTime() + 45 * 60_000));
    await runGlpiSla(ctx.db, ctx.app.config, tenantId, { force: true, now: new Date(NOW.getTime() + 50 * 60_000) });
    const d2 = ok(await carlos.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json();
    // respondida sai da lista (pedido do Paulo, 01/01/2027) e continua na contagem do período
    expect(d2.mentions.find((m: { glpiId: number; person: string }) => m.glpiId === ids.H && m.person === 'Ana Souza')).toBeUndefined();
    expect(d2.kpi.mentionsOpen).toBe(1);
    expect(d2.kpi.mentions).toBe(2);
    // filtro por pessoa e escopo: o Lucas vê a aprovação dele; o Rafael (sem grupo) não vê nada
    expect(ok(await carlos.get(`/dados-planejados?from=2026-11-01&to=2026-11-30&userId=${ana.me.user.id}`)).json().approvals).toEqual([]);
    expect(ok(await lucas.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json().approvals).toHaveLength(1);
    const rf = ok(await rafael.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json();
    expect(rf.mentions).toEqual([]);
    expect(rf.approvals).toEqual([]);
  });

  it('visão Requisitados: chamados abertos pelo Comercial e atendidos por outro time; menção em chamado fechado sai da lista', async () => {
    const at = (h: string) => `2026-11-25 ${h}:00`;
    // J: o Lucas pediu ao NOC; o técnico do NOC é o responsável
    ids.J = glpi.seed({ name: 'Liberar porta no firewall', date: at('08:30'), team: [{ type: 'User', id: 31, role: 'requester' }, { type: 'Group', id: 11 }, { type: 'User', id: 33 }] });
    // K: fechado, aberto em outubro; hoje alguém cita a Ana
    ids.K = glpi.seed({ name: 'Contrato antigo', date: '2026-10-01 09:00:00', status: 6, team: [{ type: 'Group', id: 11 }], timeline: [
      { type: 'Followup', item: { id: 9101, user: { id: 33, name: 'tecnico.noc' }, content: '<p><span data-user-mention="true" data-user-id="32">@Ana</span> precisa do aditivo</p>', date: at('12:00') } },
    ] });
    await runGlpiSla(ctx.db, ctx.app.config, tenantId, { force: true, full: true, now: new Date(NOW.getTime() + 60 * 60_000) });
    const atr = ok(await carlos.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json();
    expect(atr.pending.map((p: { glpiId: number }) => p.glpiId)).not.toContain(ids.J);
    const req = ok(await carlos.get('/dados-planejados?from=2026-11-01&to=2026-11-30&view=requisitados')).json();
    expect(req.view).toBe('requisitados');
    expect(req.pending.map((p: { glpiId: number }) => p.glpiId)).toEqual([ids.J]);
    expect(req.pending[0]).toMatchObject({ assignees: ['tecnico.noc'], unassigned: false, groups: ['NOC'] });
    expect(req.byGroup).toEqual([]);
    expect(ok(await lucas.get('/dados-planejados?from=2026-11-01&to=2026-11-30&view=requisitados')).json().pending).toHaveLength(1);
    expect(ok(await carlos.get(`/dados-planejados?from=2026-11-01&to=2026-11-30&view=requisitados&userId=${ana.me.user.id}`)).json().pending).toHaveLength(0);
    expect(ok(await rafael.get('/dados-planejados?from=2026-11-01&to=2026-11-30&view=requisitados')).json().pending).toHaveLength(0);
    // chamado fechado não pede mais ação: a menção nele sai da lista (pedido do Paulo, 01/01/2027)
    const m = ok(await carlos.get('/dados-planejados?from=2026-11-20&to=2026-11-30')).json().mentions;
    expect(m.map((x: { glpiId: number }) => x.glpiId)).not.toContain(ids.K);
    // o J não gera aviso de SLA para o Comercial (não está atribuído a ele)
    const sent = await ctx.db.execute(sql`select count(*)::int as n from glpi_sla_alerts a join glpi_queue_tickets t on t.id = a.ticket_id where t.glpi_id = ${ids.J!}`);
    expect((sent as unknown as { rows: { n: number }[] }).rows?.[0]?.n ?? (sent as unknown as { n: number }[])[0]?.n).toBe(0);
  });

  it('setores: geral e filtrado por setor no mesmo painel; o grupo do setor entra no monitoramento', async () => {
    const cfg = ok(await carlos.get('/admin/dados-planejados')).json();
    expect(cfg.sectors.map((x: { name: string }) => x.name)).toEqual(['Comercial', 'Marketing', 'Sucesso do Cliente', 'Produto']);
    ok(await carlos.put('/admin/dados-planejados', { enabled: cfg.enabled, rootEntityId: cfg.rootEntityId, managerIds: cfg.managerIds, groupLeaders: cfg.groupLeaders, settings: cfg.settings,
      sectors: [{ name: 'Comercial', groupIds: [21], groupNames: ['Comercial'] }, { name: 'Produto', groupIds: [11], groupNames: ['NOC'] }, { name: 'Marketing', groupIds: [], groupNames: [] }] }));
    const all = ok(await carlos.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json();
    expect(all.filters.sectors).toEqual(['Comercial', 'Produto']);
    expect(all.bySector.map((x: { name: string }) => x.name)).toEqual(['Comercial', 'Produto']);
    const prod = ok(await carlos.get('/dados-planejados?from=2026-11-01&to=2026-11-30&sector=Produto')).json();
    expect(prod.pending.map((p: { glpiId: number }) => p.glpiId)).toContain(ids.H);
    expect(prod.pending.every((p: { groups: string[] }) => p.groups.some((g) => g !== 'Comercial'))).toBe(true);
    const com = ok(await carlos.get('/dados-planejados?from=2026-11-01&to=2026-11-30&sector=Comercial')).json();
    expect(com.pending.map((p: { glpiId: number }) => p.glpiId)).not.toContain(ids.H);
  });

  it('chamado da integração anterior (o GLPI atual não o enxerga) sai da lista e dos avisos na releitura completa; os outros ficam', async () => {
    const before = ok(await carlos.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json();
    const model = (await ctx.db.execute(sql`select group_ids, group_names, user_ids from glpi_queue_tickets where tenant_id=${tenantId} and removed_at is null and status < 5 and cardinality(group_ids) > 0 limit 1`)).rows[0] as { group_ids: number[]; group_names: string[]; user_ids: string[] };
    await ctx.db.insert(s.glpiQueueTickets).values({ tenantId, glpiId: 990001, title: 'Chamado da integração antiga', status: 2, statusName: 'Em atendimento', openedAt: new Date('2026-11-20T12:00:00Z'), groupIds: model.group_ids, groupNames: model.group_names, userIds: model.user_ids });
    const mid = ok(await carlos.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json();
    expect(mid.pending.map((p: { glpiId: number }) => p.glpiId)).toContain(990001);
    const run = ok(await carlos.post('/admin/dados-planejados/run')).json();
    expect(run.sync.removed).toBe(1);
    const after = ok(await carlos.get('/dados-planejados?from=2026-11-01&to=2026-11-30')).json();
    expect(after.pending.map((p: { glpiId: number }) => p.glpiId)).not.toContain(990001);
    const kept = new Set(after.pending.map((p: { glpiId: number }) => p.glpiId)); expect(before.pending.filter((p: { glpiId: number }) => !kept.has(p.glpiId))).toEqual([]);
    expect((await ctx.db.execute(sql`select removed_reason from glpi_queue_tickets where tenant_id=${tenantId} and glpi_id=990001`)).rows[0]).toEqual({ removed_reason: 'Não existe no GLPI da integração atual' });
    // releitura de novo não conta o mesmo chamado outra vez
    expect(ok(await carlos.post('/admin/dados-planejados/run')).json().sync.removed).toBe(0);
  });

  it('busca do usuário do GLPI: nas subentidades, pelo número e, sem permissão, pelos chamados já lidos', async () => {
    try {
      glpi.setUsers('subentidades');
      expect(ok(await carlos.get('/admin/glpi/users?q=lucas')).json().items).toEqual([{ id: 31, name: 'Lucas Lima (lucas.lima)' }]);
      expect(ok(await carlos.get('/admin/glpi/users?q=32')).json().items).toEqual([{ id: 32, name: 'Ana Souza (ana.souza)' }]);
      expect(ok(await carlos.get('/admin/glpi/users?q=999')).json().items).toEqual([]);
      glpi.setUsers('recusa');
      const none = await carlos.get('/admin/glpi/users?q=ninguem-aqui'); expect(none.statusCode).toBe(502); expect(none.body).toMatch(/Administração › Usuários: Ler/);
      const [seen] = (await ctx.db.execute(sql`select u.id, u.name from glpi_queue_tickets t, unnest(t.glpi_user_ids, t.glpi_user_names) as u(id, name) where t.tenant_id=${tenantId} limit 1`)).rows as { id: number; name: string }[];
      const r = ok(await carlos.get(`/admin/glpi/users?q=${encodeURIComponent(seen!.name.slice(0, 4))}`)).json();
      expect(r.items).toContainEqual({ id: Number(seen!.id), name: `${seen!.name} (visto nos chamados)` }); expect(r.warning).toMatch(/Administração › Usuários: Ler/);
    } finally { glpi.setUsers('todos'); }
  });
});

