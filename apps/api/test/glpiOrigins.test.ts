/**
 * GLPI de qualquer origem (06/12/2026): chamado interno (sem entidade = entidade da própria empresa), chamado da conta
 * (aba Atendimento/OS), pagamento a partir do lançamento do orçamento com modelo de chamado, e anexos (API REST v1).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { renderGlpiTemplate } from '@isp/domain';
import { login, makeApp, type Client } from './helpers';
import { GLPI_CREDS, startFakeGlpi, type FakeGlpi } from './fakeGlpi';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let glpi: FakeGlpi;
let carlos: Client, ana: Client, lucas: Client;
const ok = <R extends { statusCode: number; body: string }>(r: R, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const stamp = Date.now().toString(36);
const year = new Date().getFullYear();
const month = `${year}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');
let lineId = '', payableId = '', contactId = '';

beforeAll(async () => {
  ctx = await makeApp();
  glpi = await startFakeGlpi();
  [carlos, ana, lucas] = (await Promise.all(['carlos', 'ana', 'lucas'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client, Client];
  ok(await carlos.put('/admin/integrations/glpi', { enabled: true, config: { baseUrl: glpi.url, clientId: GLPI_CREDS.clientId, username: GLPI_CREDS.username, internalEntityId: '0' }, secrets: { clientSecret: GLPI_CREDS.clientSecret, password: GLPI_CREDS.password, webhookSecret: 'segredo-webhook-origens' } }));
  // orçamento: centro de custo da Ana, lançamento com documento e um título a pagar
  ok(await carlos.post('/budget/setup'));
  const st = ok(await carlos.get('/budget/structure')).json();
  const acc = st.accounts.find((a: { code: string }) => a.code === '3.1.03').id;
  const cc = ok(await carlos.post('/budget/cost-centers', { code: `GL${stamp.slice(-4)}`, name: 'Centro GLPI', leaderId: ana.me.user.id, executorIds: [ana.me.user.id] }), 201).json().id;
  lineId = ok(await ana.post('/budget/central/lines', { costCenterId: cc, accountId: acc, what: 'Licença de software de monitoramento', qty: 1, unitCents: 1_200_00, month, justification: 'Renovação anual' }), 201).json().items[0].id;
  ok(await ana.post(`/budget/lines/${lineId}/documents`, { kind: 'nota_fiscal', doc: { name: 'nf-123.pdf', data: PDF } }), 201);
  const [p] = (await ctx.db.execute(sql`insert into budget_payables (tenant_id, line_id, cost_center_id, invoice_number, amount_cents, competence, due_on)
    select tenant_id, id, cost_center_id, 'NF-123', 120000, ${month}, ${`${month}-20`} from budget_lines where id = ${lineId} returning id`)).rows as { id: string }[];
  payableId = p!.id;
  contactId = ok(await lucas.post('/contacts', { name: `Clínica Chamados ${stamp}`, segment: 'empresarial', nature: 'privada' }), 201).json().id;
});
afterAll(async () => {
  await ctx.db.execute(sql`update integrations set enabled = false where kind = 'glpi'`);
  await glpi.close();
  await ctx.close();
});

describe('chamados GLPI de qualquer origem', () => {
  it('interno: sem entidade, abre na entidade da própria empresa (0) e aparece em "meus internos"', async () => {
    const r = ok(await lucas.post('/glpi-tickets', { origin: { kind: 'interno' }, type: 2, urgency: 3, title: 'Notebook sem acesso à VPN', content: 'Desde hoje cedo a VPN não conecta no notebook do comercial.' }), 201).json();
    expect(r).toMatchObject({ internal: true, warning: null });
    expect(glpi.tickets.get(r.glpiId)).toMatchObject({ entity: 0, name: 'Notebook sem acesso à VPN' });
    const mine = ok(await lucas.get('/glpi-tickets?internal=true')).json().items;
    expect(mine.find((t: { glpiId: number }) => t.glpiId === r.glpiId)).toMatchObject({ internal: true, origin: 'interno', entityName: 'Interno (própria empresa)' });
    // outra pessoa (sem gestão) não vê o interno de quem abriu
    expect((await ana.post(`/glpi-tickets/${r.id}/sync`)).statusCode).toBe(404);
  });

  it('conta: chamado com anexo vai para a entidade do cliente; a aba Atendimento/OS lista com o anexo', async () => {
    const r = ok(await lucas.post('/glpi-tickets', {
      origin: { kind: 'conta', id: contactId }, entityId: 4, entityName: 'Hospital São Lucas', type: 1, urgency: 4,
      title: 'Lentidão no link principal', content: 'Cliente relata lentidão desde ontem à tarde, prints em anexo.',
      files: [{ name: 'print.png', mime: 'image/png', base64: Buffer.from('fake-png').toString('base64') }],
      billable: true,
    }), 201).json();
    expect(r).toMatchObject({ internal: false, attachments: 1, warning: null });
    const t = glpi.tickets.get(r.glpiId)!;
    expect(t.entity).toBe(4);
    expect(t.timeline.filter((x) => x.type === 'Document').map((x) => x.item.filename)).toEqual(['print.png']);
    const list = ok(await lucas.get(`/glpi-tickets?contactId=${contactId}`)).json().items;
    expect(list[0]).toMatchObject({ glpiId: r.glpiId, origin: 'conta', billable: true, attachments: [{ name: 'print.png', glpiDocumentId: expect.any(Number), error: null }] });
  });

  it('orçamento: modelo "Pagamento de orçamento" com as variáveis do lançamento e do título; NF do lançamento anexada', async () => {
    const tpls = ok(await ana.get('/glpi/templates?purpose=pagamento')).json();
    const tpl = tpls.items.find((x: { purpose: string }) => x.purpose === 'pagamento');
    expect(tpl).toMatchObject({ name: 'Pagamento de orçamento', entityMode: 'interno' });
    const cx = ok(await ana.get(`/glpi/context?kind=orcamento&id=${lineId}&payableId=${payableId}`)).json();
    expect(cx.vars).toMatchObject({ descricao: 'Licença de software de monitoramento', nota_fiscal: 'NF-123', parcela: '1/1', vencimento: `20/${month.slice(5)}/${year}` });
    expect(cx.docs.map((d: { name: string }) => d.name)).toEqual(['nf-123.pdf']);
    const title = renderGlpiTemplate(tpl.title, cx.vars).text, content = renderGlpiTemplate(tpl.content, cx.vars).text;
    expect(title).toContain('R$');
    const r = ok(await ana.post('/glpi-tickets', { origin: { kind: 'orcamento', id: lineId, payableId }, templateId: tpl.id, type: tpl.type, urgency: tpl.urgency, title, content, budgetDocumentIds: [cx.docs[0].id] }), 201).json();
    expect(r).toMatchObject({ internal: true, attachments: 1 });
    expect(glpi.tickets.get(r.glpiId)!.timeline.some((x) => x.type === 'Document' && x.item.filename === 'nf-123.pdf')).toBe(true);
    const list = ok(await ana.get(`/glpi-tickets?budgetLineId=${lineId}`)).json().items;
    expect(list[0]).toMatchObject({ origin: 'orcamento', budgetLineId: lineId });
    // registro no histórico do lançamento
    const ev = (await ctx.db.execute(sql`select action from budget_events where entity_id = ${lineId} and action = 'chamado_pagamento'`)).rows;
    expect(ev).toHaveLength(1);
    // quem não vê o centro de custo não abre chamado do lançamento
    expect((await lucas.post('/glpi-tickets', { origin: { kind: 'orcamento', id: lineId }, type: 2, urgency: 3, title: 'Pagamento indevido', content: 'Tentativa de abrir sem acesso ao centro.' })).statusCode).toBe(404);
  });

  it('anexo grande (licitação): sobe em partes de 8 MB e segue para o GLPI em segundo plano', async () => {
    const size = 21 * 1024 * 1024 + 123;
    const up = ok(await lucas.post('/glpi/uploads', { name: 'edital-completo.pdf', mime: 'application/pdf', size }), 201).json();
    expect(up.chunks).toBe(3);
    const buf = Buffer.alloc(size, 7);
    for (let n = 0; n < up.chunks; n++) {
      const part = buf.subarray(n * up.chunkBytes, Math.min(size, (n + 1) * up.chunkBytes));
      const r = await ctx.app.inject({ method: 'PUT', url: `/api/v1/glpi/uploads/${up.id}/chunks/${n}`, headers: { cookie: lucas.cookie, 'content-type': 'application/octet-stream' }, payload: part });
      expect(r.statusCode, r.body).toBe(200);
    }
    // parte com tamanho errado é recusada; envio de outra pessoa não é usado
    expect((await ctx.app.inject({ method: 'PUT', url: `/api/v1/glpi/uploads/${up.id}/chunks/0`, headers: { cookie: lucas.cookie, 'content-type': 'application/octet-stream' }, payload: Buffer.alloc(10) })).statusCode).toBe(422);
    expect((await ana.post('/glpi-tickets', { origin: { kind: 'interno' }, type: 2, urgency: 3, title: 'Uso indevido do envio', content: 'Tentando usar o arquivo de outra pessoa.', uploadIds: [up.id] })).statusCode).toBe(422);
    const r = ok(await lucas.post('/glpi-tickets', { origin: { kind: 'interno' }, type: 2, urgency: 3, title: 'Edital para análise jurídica', content: 'Segue o edital completo do pregão para análise.', uploadIds: [up.id] }), 201).json();
    expect(r.sending).toBe(1);
    let att: { status: string; error: string | null }[] = [];
    for (let i = 0; i < 40; i++) {
      att = ok(await lucas.get('/glpi-tickets?internal=true')).json().items.find((t: { glpiId: number }) => t.glpiId === r.glpiId).attachments;
      if (att[0]?.status !== 'enviando') break;
      await new Promise((ok2) => setTimeout(ok2, 100));
    }
    expect(att).toMatchObject([{ status: 'enviado', error: null }]);
    expect(glpi.tickets.get(r.glpiId)!.timeline.some((x) => x.type === 'Document' && x.item.filename === 'edital-completo.pdf')).toBe(true);
    // acima do limite configurado não começa
    expect((await lucas.post('/glpi/uploads', { name: 'enorme.zip', size: 600 * 1024 * 1024 })).statusCode).toBe(422);
  });

  it('catálogo de serviços: lê formulários, categorias, perguntas e destinos do GLPI', async () => {
    expect(ok(await lucas.get('/glpi/catalog')).json().catalog).toBeNull();
    expect((await lucas.post('/admin/glpi/catalog/sync')).statusCode).toBe(403);
    const s = ok(await carlos.post('/admin/glpi/catalog/sync')).json();
    expect(s).toMatchObject({ forms: 2, active: 2, categories: 2, errors: [] });
    const c = ok(await lucas.get('/glpi/catalog')).json();
    expect(c.catalog.categories.map((x: { path: string }) => x.path)).toEqual(['Licitações', 'TI']);
    const f = c.catalog.forms.find((x: { name: string }) => x.name === 'Acesso a sistema');
    expect(f.sections[0].questions[0]).toMatchObject({ name: 'Sistema', mandatory: true, options: ['ERP', 'CRM'] });
    expect(f.destinations).toEqual([{ id: 7, name: 'Chamado', itemtype: 'Ticket' }]);
  });

  it('modelos: a gestão cria e desativa; quem não é admin não mexe', async () => {
    const t = ok(await carlos.post('/admin/glpi/templates', { name: `Acesso a sistema ${stamp}`, purpose: 'geral', title: 'Acesso: {{solicitante}}', content: 'Pedido de acesso aberto por {{solicitante}} em {{data_hoje}}.', entityMode: 'interno' }), 201).json();
    expect((await lucas.patch(`/admin/glpi/templates/${t.id}`, { active: false })).statusCode).toBe(403);
    ok(await carlos.patch(`/admin/glpi/templates/${t.id}`, { active: false }));
    expect(ok(await lucas.get('/glpi/templates')).json().items.some((x: { id: string }) => x.id === t.id)).toBe(false);
  });
});
