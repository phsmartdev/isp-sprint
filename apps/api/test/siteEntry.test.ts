/** Formulário do site (WordPress) entrando direto numa etapa do funil, com tarefa de retorno. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
beforeAll(async () => { ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); });
afterAll(async () => {
  await carlos.put('/admin/integrations/site', { enabled: true, config: { defaultOwnerId: null, sourceName: 'Site', entryStage: null }, secrets: {} });
  await ctx.close();
});

describe('Formulário do site → etapa do funil', () => {
  it('valida a etapa, cria a oportunidade na etapa escolhida com os dados e a tarefa de retorno', async () => {
    const pipe = (await carlos.get('/meta/lookups')).json().pipelines.find((p: { isDefault: boolean }) => p.isDefault);
    const open = pipe.stages.filter((s: { kind: string }) => s.kind === 'open');
    const stage = open[1] ?? open[0];
    const won = pipe.stages.find((s: { kind: string }) => s.kind === 'won');
    const entryStage = `${pipe.id}:${stage.key}`;
    const me = (await carlos.get('/me')).json();
    const ownerId = me.user?.id ?? me.id;
    // sem responsável, etapa ganha ou etapa inexistente: recusado
    expect((await carlos.put('/admin/integrations/site', { enabled: true, config: { entryStage, defaultOwnerId: null }, secrets: {} })).statusCode).toBe(422);
    expect((await carlos.put('/admin/integrations/site', { enabled: true, config: { entryStage: `${pipe.id}:${won.key}`, defaultOwnerId: ownerId }, secrets: {} })).statusCode).toBe(422);
    expect((await carlos.put('/admin/integrations/site', { enabled: true, config: { entryStage: `${pipe.id}:nao_existe`, defaultOwnerId: ownerId }, secrets: {} })).statusCode).toBe(422);
    ok(await carlos.put('/admin/integrations/site', { enabled: true, config: { entryStage, defaultOwnerId: ownerId, sourceName: 'Site BKT' }, secrets: {} }));

    const site = (await carlos.get('/admin/integrations')).json().items.find((i: { kind: string }) => i.kind === 'site');
    expect(site.fields.map((f: { key: string }) => f.key)).toContain('entryStage');
    const path = new URL(site.webhookUrl).pathname;
    const st = Date.now().toString(36);
    // formato do Contact Form 7 (via plugin BKT RevOps Forms)
    const r = await ctx.app.inject({ method: 'POST', url: path, headers: { origin: 'https://www.bktele.test', 'content-type': 'application/json' }, payload: {
      'your-name': 'Maria Fictícia', 'your-email': `maria.${st}@empresa.test`, 'your-phone': '(79) 99999-0000', empresa: `Empresa Fictícia ${st}`,
      cnpj: '11.222.333/0001-81', cidade: 'Aracaju', setor: 'Setor público', solucao: 'Cidades Inteligentes', consentimento: '1', 'your-message': 'Quero link dedicado de 500 Mega', utm_source: 'google', pagina: 'https://www.bktele.test/contato', _wpcf7: '123',
    } });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().status).toBe('oportunidade_criada');

    const [o] = (await ctx.db.execute<{ id: string; stage: string; pipeline_id: string; owner_id: string; title: string; contact: string; document: string | null; city: string | null; lead_status: string }>(sql`
      select o.id, o.stage, o.pipeline_id, o.owner_id, o.title, c.name contact, c.document, c.city, l.status lead_status
      from opportunities o join contacts c on c.id = o.contact_id join leads l on l.id = o.lead_id
      where c.name = ${`Empresa Fictícia ${st}`}`)).rows;
    expect(o).toBeTruthy();
    expect(o!.stage).toBe(stage.key);
    expect(o!.pipeline_id).toBe(pipe.id);
    expect(o!.owner_id).toBe(ownerId);
    expect(o!.title).toBe(`Empresa Fictícia ${st} — Cidades Inteligentes`);
    expect(o!.document).toBe('11222333000181');
    expect(o!.city).toBe('Aracaju');
    expect(o!.lead_status).toBe('convertido');
    const [extra] = (await ctx.db.execute<{ nature: string; segment: string; notes: string; next_action: string; person: string; role: string }>(sql`
      select c.nature, c.segment, o.notes, o.next_action, p.name person, l.role from opportunities o join contacts c on c.id = o.contact_id
      join stakeholder_links l on l.entity_id = o.id and l.entity_type = 'oportunidade' join account_stakeholders a on a.id = l.stakeholder_id join people p on p.id = a.person_id
      where o.id = ${o!.id}`)).rows;
    expect(extra).toMatchObject({ nature: 'publica', segment: 'governamental', next_action: 'Retornar contato do site', person: 'Maria Fictícia', role: 'contato_principal' });
    expect(extra!.notes).toContain('Quero link dedicado de 500 Mega');
    expect(extra!.notes).toContain('Interesse: Cidades Inteligentes');
    const [a] = (await ctx.db.execute<{ title: string; type: string; notes: string; priority: string }>(sql`select title, type, notes, priority from activities where opportunity_id = ${o!.id}`)).rows;
    expect(a).toMatchObject({ title: 'Retornar contato do site', type: 'ligacao', priority: 'alta' });
    expect(a!.notes).toContain('Quero link dedicado de 500 Mega');
    expect(a!.notes).toContain('Contato: Maria Fictícia');
    expect(a!.notes).toContain('utm_source: google');
    expect(a!.notes).not.toContain('_wpcf7');
    const events = (await carlos.get('/admin/integrations')).json().events.map((e: { status: string }) => e.status);
    expect(events).toContain('oportunidade_criada');

    // sem etapa configurada: continua entrando como lead
    ok(await carlos.put('/admin/integrations/site', { enabled: true, config: { entryStage: null, defaultOwnerId: ownerId }, secrets: {} }));
    const r2 = await ctx.app.inject({ method: 'POST', url: path, headers: { 'content-type': 'application/json' }, payload: { nome: 'Só Lead Fictício', email: `lead.${st}@x.test` } });
    expect(r2.json().status).toBe('lead_criado');

    // a mesma pessoa preenche de novo depois que a etapa foi configurada: o lead aberto vai para o funil
    ok(await carlos.put('/admin/integrations/site', { enabled: true, config: { entryStage, defaultOwnerId: ownerId }, secrets: {} }));
    const r3 = await ctx.app.inject({ method: 'POST', url: path, headers: { 'content-type': 'application/json' }, payload: { nome: 'Só Lead Fictício', email: `lead.${st}@x.test`, mensagem: 'Voltei: quero uma proposta' } });
    expect(r3.json().status).toBe('oportunidade_criada');
    const [o2] = (await ctx.db.execute<{ stage: string; lead_status: string; notes: string }>(sql`
      select o.stage, l.status lead_status, a.notes from opportunities o join leads l on l.id = o.lead_id join contacts c on c.id = o.contact_id
      join activities a on a.opportunity_id = o.id where c.email = ${`lead.${st}@x.test`}`)).rows;
    expect(o2).toMatchObject({ stage: stage.key, lead_status: 'convertido' });
    expect(o2!.notes).toContain('Voltei: quero uma proposta');
  });

  it('WordPress: Elementor urlencoded pelos rótulos, formato avançado e multipart do Contact Form 7 entram com os dados certos', async () => {
    ok(await carlos.put('/admin/integrations/site', { enabled: true, config: { entryStage: null, defaultOwnerId: null, sourceName: 'Site' }, secrets: {} }));
    const site = (await carlos.get('/admin/integrations')).json().items.find((i: { kind: string }) => i.kind === 'site');
    const path = new URL(site.webhookUrl).pathname, st = Date.now().toString(36);
    const lead = async (email: string) => (await ctx.db.execute<{ name: string; phone: string | null; email: string }>(sql`select c.name, c.phone, c.email from leads l join contacts c on c.id = l.contact_id where lower(c.email) = ${email} order by l.created_at desc limit 1`)).rows[0];
    // Elementor (webhook simples): chaves são os rótulos dos campos, corpo urlencoded
    const form = new URLSearchParams({ 'Nome completo': 'Maria Fictícia', 'E-mail': `Maria.${st}@Exemplo.test`, 'Telefone / WhatsApp': '(79) 99999-1234', 'Sua mensagem': 'Quero link dedicado', form_id: 'abc123', 'Page URL': 'https://grupobkt.com.br/contato/' });
    const r1 = await ctx.app.inject({ method: 'POST', url: path, headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://grupobkt.com.br' }, payload: form.toString() });
    expect(r1.statusCode, r1.body).toBe(201);
    expect(await lead(`maria.${st}@exemplo.test`)).toMatchObject({ name: 'Maria Fictícia', email: `maria.${st}@exemplo.test`, phone: '(79) 99999-1234' });
    // Elementor avançado: { fields: { id: { title, value } } }
    const r2 = await ctx.app.inject({ method: 'POST', url: path, headers: { 'content-type': 'application/json' }, payload: { form: { id: 'f1', name: 'Contato' }, fields: { name: { id: 'name', title: 'Nome', value: 'João Fictício' }, field_a1: { id: 'field_a1', title: 'E-mail corporativo', value: `joao.${st}@exemplo.test` }, message: { id: 'message', title: 'Mensagem', value: 'Preciso de proposta' } } } });
    expect(r2.statusCode, r2.body).toBe(201);
    expect(await lead(`joao.${st}@exemplo.test`)).toMatchObject({ name: 'João Fictício' });
    // Contact Form 7 com multipart/form-data
    const b = '----bktform', part = (n: string, v: string) => `--${b}\r\nContent-Disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`;
    const body = part('your-name', 'Ana Fictícia') + part('your-email', `ana.${st}@exemplo.test`) + part('your-message', 'Olá, BKT') + part('_wpcf7', '12') + `--${b}--\r\n`;
    const r3 = await ctx.app.inject({ method: 'POST', url: path, headers: { 'content-type': `multipart/form-data; boundary=${b}` }, payload: Buffer.from(body, 'utf8') });
    expect(r3.statusCode, r3.body).toBe(201);
    expect(await lead(`ana.${st}@exemplo.test`)).toMatchObject({ name: 'Ana Fictícia' });
    // sem nenhum dado de contato: recusado com o motivo registrado
    const r4 = await ctx.app.inject({ method: 'POST', url: path, headers: { 'content-type': 'application/json' }, payload: { qualquer: 'coisa' } });
    expect(r4.statusCode).toBe(422);
  });
});
