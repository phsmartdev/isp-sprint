/** Modelos de WhatsApp com escalonamento por nível (Operação, Liderança, Gestão, Diretoria). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { defaultWaTemplate, renderWa, unknownWaVars, waLevelAt } from '@isp/domain';
import { login, makeApp, type Client } from './helpers';
import { runWaEscalations } from '../src/services/waEscalation';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client;
let tenantId: string;
const stamp = Date.now();
const H = 3_600_000;

beforeAll(async () => {
  ctx = await makeApp();
  carlos = await login(ctx.app, 'carlos@yepnet.test');
  tenantId = carlos.me.tenant.id;
});
afterAll(async () => {
  await ctx.db.execute(sql`delete from wa_templates where tenant_id = ${tenantId}`);
  await ctx.close();
});

describe('regras do modelo', () => {
  it('quando cada nível sai e troca das variáveis', () => {
    const first = new Date('2026-12-01T10:00:00Z'), due = new Date('2026-12-02T10:00:00Z');
    expect(waLevelAt({ base: 'prazo', hours: -4 }, first, due)!.toISOString()).toBe('2026-12-02T06:00:00.000Z');
    expect(waLevelAt({ base: 'aviso', hours: 2 }, first, due)!.toISOString()).toBe('2026-12-01T12:00:00.000Z');
    expect(waLevelAt({ base: 'prazo', hours: 1 }, first, null)).toBeNull();
    expect(renderWa('Olá {{destinatario.nome}}, {{ cliente.nome }} {{x.y}}', { 'destinatario.nome': 'Ana', 'cliente.nome': 'ACME' })).toBe('Olá Ana, ACME —');
    expect(unknownWaVars('aprovacao', '{{cliente.nome}} {{chamado.numero}}')).toEqual(['chamado.numero']);
  });
});

describe('configuração', () => {
  it('lista os 4 avisos, recusa variável inexistente e prazo em aviso sem prazo, e salva', async () => {
    const list = (await carlos.get('/admin/wa-templates')).json();
    expect(list.items.map((i: { event: string }) => i.event)).toEqual(['glpi_chamado', 'contrato_alerta', 'contrato_atividade', 'aprovacao']);
    const t = defaultWaTemplate('aprovacao');
    const bad = await carlos.put('/admin/wa-templates/aprovacao', { ...t, levels: { ...t.levels, gestao: { ...t.levels.gestao, message: 'Oi {{chamado.numero}}' } } });
    expect(bad.statusCode).toBe(422);
    const noDue = await carlos.put('/admin/wa-templates/aprovacao', { ...t, levels: { ...t.levels, gestao: { ...t.levels.gestao, base: 'prazo' } } });
    expect(noDue.statusCode).toBe(422);
    const okr = await carlos.put('/admin/wa-templates/aprovacao', { ...t, enabled: false });
    expect(okr.statusCode, okr.body).toBe(200);
  });
});

describe('escalonamento de atividade de contrato', () => {
  it('Operação antes do prazo, Liderança depois; não repete; pendência resolvida não sobe; antigas não disparam', async () => {
    const [ct] = (await ctx.db.execute<{ id: string; code: string }>(sql`select id, code from contracts where tenant_id = ${tenantId} order by created_at limit 1`)).rows;
    const me = carlos.me.user.id;
    const [mine] = (await ctx.db.execute<{ sectors: string[] }>(sql`select sectors from users where id = ${me}`)).rows;
    const sector = mine!.sectors[0] ?? 'comercial';
    await ctx.db.execute(sql`update users set sectors = array[${sector}]::text[], phone = '11988887777' where id = ${me}`);
    const [leader] = (await ctx.db.execute<{ id: string }>(sql`select id from users where tenant_id = ${tenantId} and id <> ${me} and active order by email limit 1`)).rows;
    await ctx.db.execute(sql`update users set sector_role = 'lideranca', sector_viewer = false, sectors = array[${sector}]::text[] where id = ${leader!.id}`);

    const now = new Date();
    const title = `Enviar relatório ${stamp}`;
    const [a] = (await ctx.db.execute<{ id: string }>(sql`insert into activities (tenant_id, type, title, owner_id, contract_id, due_at, created_at) values (${tenantId}, 'tarefa', ${title}, ${me}, ${ct!.id}, ${new Date(now.getTime() - 3 * H)}, ${new Date(now.getTime() - 30 * H)}) returning id`)).rows;
    const [old] = (await ctx.db.execute<{ id: string }>(sql`insert into activities (tenant_id, type, title, owner_id, contract_id, due_at, created_at) values (${tenantId}, 'tarefa', ${`Antiga ${stamp}`}, ${me}, ${ct!.id}, ${new Date(now.getTime() - 40 * 24 * H)}, ${new Date(now.getTime() - 50 * 24 * H)}) returning id`)).rows;

    const t = defaultWaTemplate('contrato_atividade');
    const put = await carlos.put('/admin/wa-templates/contrato_atividade', { ...t, enabled: true, sectors: [] });
    expect(put.statusCode, put.body).toBe(200);

    await runWaEscalations(ctx.db, ctx.app.config, tenantId, now);
    const sends = async (id: string) => (await ctx.db.execute<{ level: string; user_id: string; status: string; message: string }>(sql`select level, user_id, status, message from wa_escalation_sends where subject_id = ${`atividade:${id}`} order by level`)).rows;
    let rows = await sends(a!.id);
    expect(rows.map((r) => `${r.level}:${r.user_id === me ? 'eu' : r.user_id === leader!.id ? 'lider' : 'outro'}`).sort()).toEqual(['lideranca:lider', 'operador:eu']);
    expect(rows.find((r) => r.level === 'operador')!.message).toContain(title);
    expect(rows.find((r) => r.level === 'operador')!.status).toBe('nao_configurado'); // sem Z-API nos testes
    expect(await sends(old!.id)).toEqual([]);

    // de novo: nada repetido
    await runWaEscalations(ctx.db, ctx.app.config, tenantId, now);
    expect((await sends(a!.id)).length).toBe(2);

    // concluída: a Gestão (8 h depois do prazo) não recebe mais
    await ctx.db.execute(sql`update activities set status = 'concluida', completed_at = now() where id = ${a!.id}`);
    await runWaEscalations(ctx.db, ctx.app.config, tenantId, new Date(now.getTime() + 10 * H));
    rows = await sends(a!.id);
    expect(rows.some((r) => r.level === 'gestao')).toBe(false);

    const hist = (await carlos.get('/admin/wa-sends')).json();
    expect(hist.items.some((x: { subject: string }) => x.subject?.startsWith(title))).toBe(true);
  });
});

describe('aviso de abertura', () => {
  it('sai para a Operação assim que a pendência surge, uma vez; antes dos níveis pelo prazo; antigas não recebem', async () => {
    const [ct] = (await ctx.db.execute<{ id: string }>(sql`select id from contracts where tenant_id = ${tenantId} order by created_at limit 1`)).rows;
    const me = carlos.me.user.id;
    const now = new Date();
    const title = `Nova atividade ${stamp}`;
    // surgiu há 1 h, vence em 2 dias: a Operação pelo prazo (4 h antes) ainda não sai, a abertura sim
    const [a] = (await ctx.db.execute<{ id: string }>(sql`insert into activities (tenant_id, type, title, owner_id, contract_id, due_at, created_at) values (${tenantId}, 'tarefa', ${title}, ${me}, ${ct!.id}, ${new Date(now.getTime() + 48 * H)}, ${new Date(now.getTime() - 1 * H)}) returning id`)).rows;
    // surgiu há 3 dias: não é mais "nova"
    const [old] = (await ctx.db.execute<{ id: string }>(sql`insert into activities (tenant_id, type, title, owner_id, contract_id, due_at, created_at) values (${tenantId}, 'tarefa', ${`Velha ${stamp}`}, ${me}, ${ct!.id}, ${new Date(now.getTime() + 48 * H)}, ${new Date(now.getTime() - 72 * H)}) returning id`)).rows;

    const t = defaultWaTemplate('contrato_atividade');
    const bad = await carlos.put('/admin/wa-templates/contrato_atividade', { ...t, opening: { enabled: true, message: 'Oi {{chamado.numero}}' } });
    expect(bad.statusCode).toBe(422);
    const put = await carlos.put('/admin/wa-templates/contrato_atividade', { ...t, enabled: true, opening: { enabled: true, message: 'Nova: {{atividade.titulo}} ({{nivel}})' } });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json().template.opening.enabled).toBe(true);

    await runWaEscalations(ctx.db, ctx.app.config, tenantId, now);
    const sends = async (id: string) => (await ctx.db.execute<{ level: string; user_id: string; message: string }>(sql`select level, user_id, message from wa_escalation_sends where subject_id = ${`atividade:${id}`}`)).rows;
    const rows = await sends(a!.id);
    expect(rows.map((r) => r.level)).toEqual(['abertura']);
    expect(rows[0]!).toMatchObject({ user_id: me, message: `Nova: ${title} (Abertura)` });
    expect(await sends(old!.id)).toEqual([]);
    await runWaEscalations(ctx.db, ctx.app.config, tenantId, now);
    expect((await sends(a!.id)).length).toBe(1);
    // o histórico mostra os 150 envios mais recentes: confere antes da rodada simulada no futuro,
    // que gera um envio para cada pendência da base e empurraria este para fora da lista
    const hist = (await carlos.get('/admin/wa-sends')).json();
    expect(hist.items.some((x: { level: string; subject: string }) => x.level === 'abertura' && x.subject?.startsWith(title))).toBe(true);
    // perto do prazo, a Operação também recebe o nível normal
    await runWaEscalations(ctx.db, ctx.app.config, tenantId, new Date(now.getTime() + 45 * H));
    expect((await sends(a!.id)).map((r) => r.level).sort()).toEqual(['abertura', 'operador']);
  });
});
