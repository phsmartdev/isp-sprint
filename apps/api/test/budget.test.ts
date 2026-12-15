/** Recursos e Orçamento (Política de Orçamento — Anexo I). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { joinCostCenters, leaveCostCenters, login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, ana: Client, lucas: Client, dir: Client;
const ok = <R extends { statusCode: number; body: string }>(r: R, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const now = new Date();
const year = now.getFullYear();
const quarter = Math.ceil((now.getMonth() + 1) / 3);
const month = `${year}-${String(now.getMonth() + 1).padStart(2, '0')}`;
const today = now.toISOString().slice(0, 10);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');
let ccMkt = '', ccCom = '', crm = '', midia = '', passagens = '';

beforeAll(async () => {
  ctx = await makeApp();
  [carlos, ana, lucas] = (await Promise.all(['carlos', 'ana', 'lucas'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client, Client];
  // Diretoria (aprovação final do orçamento e decisão do Budget Guardião)
  const email = `diretoria-orc-${Date.now().toString(36)}@yepnet.test`;
  const u = ok(await carlos.post('/admin/users', { name: 'Diretora Fictícia', email, profile: 'diretoria', teamIds: [] }), 201).json();
  dir = await login(ctx.app, email, u.temporaryPassword);
});
afterAll(async () => { await leaveCostCenters(ctx, carlos); await ctx.close(); });

describe('estrutura: plano de contas e centros de custo', () => {
  it('Diretoria cria a estrutura sugerida e contas novas; código segue a hierarquia; vendedor sem acesso', async () => {
    expect((await lucas.get('/budget/structure')).statusCode).toBe(403);
    expect((await ana.post('/budget/setup')).statusCode).toBe(403);
    expect(ok(await carlos.post('/budget/setup')).json()).toMatchObject({ costCenters: 6 }); // área Comercial + 5 setores
    expect(ok(await carlos.post('/budget/setup')).json()).toMatchObject({ accounts: 0, costCenters: 0 }); // idempotente
    await joinCostCenters(ctx, carlos);
    const st = ok(await carlos.get('/budget/structure')).json();
    const acc = (code: string) => st.accounts.find((a: { code: string }) => a.code === code);
    crm = acc('3.2.01').id; midia = acc('3.1.01').id; passagens = acc('3.3.01').id;
    expect(acc('3.2')).toMatchObject({ leaf: false, path: 'Despesas da área comercial › Ferramentas' });
    expect((await carlos.post('/budget/accounts', { parentId: acc('3.2').id, code: '3.3.09', name: 'Errada' })).statusCode).toBe(422);
    const n = ok(await carlos.post('/budget/accounts', { parentId: acc('3.2').id, code: '3.2.04', name: 'Inteligência artificial' }), 201).json();
    expect(n.nature).toBe('despesa');
    ccMkt = st.costCenters.find((c: { code: string }) => c.code === 'MKT').id;
    ccCom = st.costCenters.find((c: { code: string }) => c.code === 'COM').id;
    ok(await carlos.patch(`/budget/cost-centers/${ccMkt}`, { leaderId: ana.me.user.id }));
    // líder só vê o próprio centro
    const mine = ok(await ana.get('/budget/structure')).json().costCenters;
    // e os centros dos times que ela lidera (cada time é um centro de custo)
    const codes = mine.map((c: { code: string }) => c.code);
    expect(codes).toContain('MKT');
    expect(codes.filter((c: string) => c !== 'MKT').every((c: string) => c.startsWith('T-'))).toBe(true);
    expect(codes).not.toContain('COM');
    expect((await ana.get(`/budget/plan?year=${year}&quarter=${quarter}&costCenterId=${ccCom}`)).statusCode).toBe(403);
  });
});

describe('planejamento trimestral e aprovação da Diretoria', () => {
  let lines: string[] = [];
  it('líder planeja o quê, como e quando; mesmo item em outra categoria é recusado; categoria não recebe lançamento', async () => {
    const a = ok(await ana.post('/budget/plan/lines', { costCenterId: ccMkt, accountId: midia, what: 'Campanha de mídia paga', how: 'Google e LinkedIn', month, amountCents: 1_000_000, itemType: 'midia' }), 201).json();
    const b = ok(await ana.post('/budget/plan/lines', { costCenterId: ccMkt, accountId: crm, what: 'Licença do CRM', month, amountCents: 300_000, itemType: 'software' }), 201).json();
    const c = ok(await ana.post('/budget/plan/lines', { costCenterId: ccMkt, accountId: passagens, what: 'Viagem a feira', month, amountCents: 200_000, itemType: 'viagem' }), 201).json();
    lines = [a.id, b.id, c.id];
    expect((await ana.post('/budget/plan/lines', { costCenterId: ccMkt, accountId: midia, what: 'licença  do crm', month, amountCents: 1000 })).statusCode).toBe(422);
    const st = ok(await carlos.get('/budget/structure')).json();
    const cat = st.accounts.find((x: { code: string }) => x.code === '3.1').id;
    expect((await ana.post('/budget/plan/lines', { costCenterId: ccMkt, accountId: cat, what: 'Na categoria', month, amountCents: 1000 })).json().detail).toMatch(/subcategoria/);
  });
  it('liderança envia à Gerência; Gerência recusa um item e aprova o resto (vai à Diretoria); Diretoria aprova; plano aprovado não recebe item novo', async () => {
    expect(ok(await ana.post('/budget/plan/submit', { costCenterId: ccMkt, year, quarter })).json()).toMatchObject({ lines: 3, totalCents: 1_500_000, stage: 'gerencia' });
    const plan = ok(await ana.get(`/budget/plan?year=${year}&quarter=${quarter}&costCenterId=${ccMkt}`)).json();
    expect(plan.plan.status).toBe('em_aprovacao');
    expect((await ana.post('/budget/plan/decide', { planId: plan.plan.id, decision: 'aprovar' })).statusCode).toBe(403);
    expect((await carlos.post('/budget/plan/decide', { planId: plan.plan.id, lineIds: [lines[2]], decision: 'recusar' })).statusCode).toBe(422); // motivo obrigatório
    ok(await carlos.post('/budget/plan/decide', { planId: plan.plan.id, lineIds: [lines[2]], decision: 'recusar', note: 'Feira fora da estratégia do trimestre' }));
    expect(ok(await carlos.post('/budget/plan/decide', { planId: plan.plan.id, decision: 'aprovar' })).json()).toMatchObject({ lines: 2, totalCents: 1_300_000, planStatus: 'em_aprovacao' });
    const fwd = ok(await ana.get(`/budget/plan?year=${year}&quarter=${quarter}&costCenterId=${ccMkt}`)).json();
    expect(fwd.lines.filter((l: { status: string }) => l.status === 'em_aprovacao').map((l: { approvalStage: string }) => l.approvalStage)).toEqual(['diretoria', 'diretoria']);
    expect((await carlos.post('/budget/plan/decide', { planId: plan.plan.id, decision: 'aprovar' })).statusCode).toBe(422); // com a Diretoria agora
    expect(ok(await dir.post('/budget/plan/decide', { planId: plan.plan.id, decision: 'aprovar' })).json()).toMatchObject({ lines: 2, totalCents: 1_300_000, planStatus: 'aprovado' });
    expect((await ana.post('/budget/plan/lines', { costCenterId: ccMkt, accountId: midia, what: 'Outra', month, amountCents: 1000 })).json().detail).toMatch(/Budget Guardião/);
    const q = ok(await carlos.get(`/budget/quarter?year=${year}&quarter=${quarter}`)).json();
    expect(q.items.find((i: { costCenter: { code: string } }) => i.costCenter.code === 'MKT')).toMatchObject({ planStatus: 'aprovado', approved: 1_300_000, realized: 0, band: 'subexecucao' });
  });
});

describe('consumo pelo líder, Budget Guardião e revisão mensal', () => {
  it('gasto exige checagem com o Financeiro e saldo; acima do aprovado só com Guardião', async () => {
    const base = { costCenterId: ccMkt, accountId: midia, occurredOn: today, description: 'Mídia LinkedIn (fictício)', paymentMethod: 'cartao_corporativo' };
    expect((await ana.post('/budget/expenses', { ...base, amountCents: 400_000, financeCheck: false })).json().detail).toMatch(/Financeiro/);
    ok(await ana.post('/budget/expenses', { ...base, amountCents: 900_000, financeCheck: true, doc: { name: 'nota.pdf', data: PDF } }), 201);
    const over = await ana.post('/budget/expenses', { ...base, amountCents: 300_000, financeCheck: true });
    expect(over.statusCode).toBe(422);
    expect(over.json().detail).toMatch(/Budget Guardião/);
    // Guardião: só a Gerência pede, sempre com a aprovação da Diretoria
    expect((await ana.post('/budget/adjustments', { costCenterId: ccMkt, accountId: midia, month, deltaCents: 150_000, justification: 'Campanha com retorno acima do previsto' })).statusCode).toBe(403);
    expect((await carlos.post('/budget/adjustments', { costCenterId: ccMkt, accountId: midia, month, deltaCents: 150_000, justification: 'curta' })).statusCode).toBe(422);
    const g1 = ok(await carlos.post('/budget/adjustments', { costCenterId: ccMkt, accountId: midia, month, deltaCents: 150_000, justification: 'Campanha com retorno acima do previsto' }), 201).json();
    expect(g1).toMatchObject({ status: 'pendente', needsDirector: true });
    expect((await carlos.post(`/budget/adjustments/${g1.id}/decide`, { approve: true })).statusCode).toBe(403);
    ok(await dir.post(`/budget/adjustments/${g1.id}/decide`, { approve: true }));
    ok(await ana.post('/budget/expenses', { ...base, amountCents: 250_000, financeCheck: true }), 201);
    const big = ok(await carlos.post('/budget/adjustments', { costCenterId: ccMkt, accountId: midia, month, deltaCents: 100_000, justification: 'Ampliação da campanha para nova região' }), 201).json();
    expect(big).toMatchObject({ status: 'pendente', needsDirector: true });
    expect((await ana.post(`/budget/adjustments/${big.id}/decide`, { approve: true })).statusCode).toBe(403);
    ok(await dir.post(`/budget/adjustments/${big.id}/decide`, { approve: true, note: 'Ok, região prioritária' }));
    // remanejar saldo entre contas do centro: só a Gerência; o total não muda
    const tr = { costCenterId: ccMkt, fromAccountId: midia, toAccountId: crm, month, amountCents: 50_000, justification: 'Mídia rendeu mais; reforço na licença do CRM' };
    expect((await ana.post('/budget/transfers', tr)).statusCode).toBe(403);
    expect((await carlos.post('/budget/transfers', { ...tr, amountCents: 999_999_999 })).statusCode).toBe(422);
    ok(await carlos.post('/budget/transfers', tr), 201);
    const q = ok(await ana.get(`/budget/quarter?year=${year}&quarter=${quarter}`)).json().items[0];
    expect(q).toMatchObject({ approved: 1_300_000, adjusted: 250_000, planned: 1_550_000, realized: 1_150_000 });
    const pl = ok(await ana.get(`/budget/plan?year=${year}&quarter=${quarter}&costCenterId=${ccMkt}`)).json();
    expect(pl.accounts.find((a: { accountId: string }) => a.accountId === crm).adjusted).toBe(50_000);
    expect(q.band).toBe('adequada');
  });
  it('revisão do mês aponta desvio acima de 15% por categoria e registra a justificativa; histórico reporta à Diretoria', async () => {
    let r = ok(await ana.get(`/budget/review?costCenterId=${ccMkt}&month=${month}`)).json();
    const ferr = r.items.find((i: { code: string }) => i.code === '3.2');
    expect(ferr).toMatchObject({ planned: 350_000, realized: 0, needsJustification: true });
    expect(r.pending).toBeGreaterThan(0);
    ok(await ana.post('/budget/reviews', { costCenterId: ccMkt, month, accountId: ferr.accountId, justification: 'Licença renovada só no próximo mês' }), 201);
    r = ok(await ana.get(`/budget/review?costCenterId=${ccMkt}&month=${month}`)).json();
    expect(r.items.find((i: { code: string }) => i.code === '3.2').justification).toMatch(/próximo mês/);
    const ev = ok(await carlos.get('/budget/events?limit=50')).json().items.map((e: { summary: string }) => e.summary).join('\n');
    expect(ev).toMatch(/Budget Guardião MKT: Gerência pediu acréscimo/);
    expect(ev).toMatch(/Gerência recusou 1 item/);
    expect(ev).toMatch(/Gerência aprovou e enviou à Diretoria/);
    expect(ev).toMatch(/Remanejamento MKT/);
  });
});

describe('lançamentos na tela principal e supervisão', () => {
  it('lista os itens com o executado; baixa no item; supervisão não exclui nem altera valor; gestão pode', async () => {
    let d = ok(await ana.get(`/budget/items?year=${year}&quarter=${quarter}`)).json();
    expect(d.can).toMatchObject({ create: true, delete: false, editAmount: false, cancelBaixa: false, approve: false });
    const crmLine = d.items.find((i: { what: string }) => i.what === 'Licença do CRM');
    expect(crmLine).toMatchObject({ status: 'aprovado', executedCents: 0, paid: 'aberto', costCenter: { code: 'MKT' } });
    // baixa no próprio item (parcial e depois o restante)
    const base = { costCenterId: ccMkt, accountId: crm, lineId: crmLine.id, occurredOn: today, description: 'Licença do CRM', paymentMethod: 'boleto', financeCheck: true };
    const b1 = ok(await ana.post('/budget/expenses', { ...base, amountCents: 100_000 }), 201).json();
    d = ok(await ana.get(`/budget/items?year=${year}&quarter=${quarter}`)).json();
    expect(d.items.find((i: { id: string }) => i.id === crmLine.id)).toMatchObject({ executedCents: 100_000, paid: 'parcial' });
    ok(await ana.post('/budget/expenses', { ...base, amountCents: 200_000 }), 201);
    const done = ok(await ana.get(`/budget/items?year=${year}&quarter=${quarter}`)).json().items.find((i: { id: string }) => i.id === crmLine.id);
    expect(done).toMatchObject({ executedCents: 300_000, paid: 'pago' });
    expect(done.baixas).toHaveLength(2);
    // supervisão: não cancela baixa, não exclui item e não muda valor (mas lança e altera a descrição)
    ok(await ana.post(`/budget/expenses/${b1.id}/cancel`, { reason: 'Lançada em duplicidade' }), 403);
    const next = quarter === 4 ? `${year + 1}-01` : `${year}-${String(quarter * 3 + 1).padStart(2, '0')}`;
    const draft = ok(await ana.post('/budget/plan/lines', { costCenterId: ccMkt, accountId: midia, what: 'Mídia do próximo trimestre', month: next, amountCents: 50_000, itemType: 'midia' }), 201).json();
    ok(await ana.patch(`/budget/plan/lines/${draft.id}`, { amountCents: 60_000 }), 403);
    ok(await ana.patch(`/budget/plan/lines/${draft.id}`, { what: 'Mídia paga do próximo trimestre' }));
    ok(await ana.del(`/budget/plan/lines/${draft.id}`), 403);
    // gestão pode
    ok(await carlos.patch(`/budget/plan/lines/${draft.id}`, { amountCents: 60_000 }));
    ok(await carlos.del(`/budget/plan/lines/${draft.id}`));
    ok(await carlos.post(`/budget/expenses/${b1.id}/cancel`, { reason: 'Lançada em duplicidade' }));
    expect(ok(await carlos.get(`/budget/items?year=${year}&quarter=${quarter}`)).json().can).toMatchObject({ delete: true, editAmount: true, approve: true });
  });
});

describe('recursos: softwares, contratos, ativos e compras', () => {
  it('licença sem senha (Vault), em dólar com cotação, entra no planejamento; compra específica pede Jurídico e Diretoria', async () => {
    const lic = { kind: 'software', costCenterId: ccCom, accountId: crm, name: 'Ferramenta de prospecção (fictícia)', currency: 'USD', amountCents: 10_000, period: 'mensal', startOn: `${year}-01-01`, paymentMethod: 'cartao_corporativo' };
    expect((await carlos.post('/budget/resources', { ...lic, fxRate: 5.4, notes: 'senha: 123456' })).json().detail).toMatch(/Vault/);
    expect((await carlos.post('/budget/resources', lic)).json().detail).toMatch(/cotação/);
    expect((await carlos.post('/budget/resources', { ...lic, fxRate: 5.4, vaultRegistered: true })).json().detail).toMatch(/referência/);
    ok(await carlos.post('/budget/resources', { ...lic, fxRate: 5.4, vaultRegistered: true, vaultRef: 'Comercial/Prospecção' }), 201);
    const list = ok(await carlos.get('/budget/resources?kind=software')).json().items;
    expect(list[0]).toMatchObject({ monthlyBrlCents: 54_000, pending: [] });
    expect(ok(await carlos.post('/budget/plan/import-resources', { costCenterId: ccCom, year, quarter })).json().created).toBe(3);
    expect(ok(await carlos.post('/budget/plan/import-resources', { costCenterId: ccCom, year, quarter })).json().created).toBe(0);
    const p = ok(await carlos.post('/budget/purchases', { costCenterId: ccCom, title: 'Notebooks para o time', specification: 'Notebook 16 GB, SSD 512 GB, garantia de 3 anos', kind: 'especifica', estimatedCents: 3_000_000 }), 201).json();
    expect((await carlos.patch(`/budget/purchases/${p.id}`, { status: 'comprado', financeCheck: true })).json().detail).toMatch(/Jurídico/);
    ok(await carlos.patch(`/budget/purchases/${p.id}`, { financeCheck: true, legalReview: true, directorSigned: true, quotes: [{ supplier: 'Fornecedor Fictício', amountCents: 2_900_000, chosen: true }] }));
    ok(await carlos.patch(`/budget/purchases/${p.id}`, { status: 'comprado' }));
    ok(await carlos.post('/budget/assets', { costCenterId: ccCom, name: 'Notebook 01', tag: 'PAT-0001', category: 'notebook', acquiredOn: `${year - 1}-01-15`, valueCents: 600_000, usefulLifeMonths: 36 }), 201);
    const assets = ok(await carlos.get('/budget/assets')).json().items;
    expect(assets[0].bookValueCents).toBeLessThan(600_000);
    const rep = ok(await carlos.get(`/budget/report?year=${year}&quarter=${quarter}`)).json();
    expect(rep.sectors.map((x: { costCenter: { code: string } }) => x.costCenter.code)).toEqual(expect.arrayContaining(['MKT', 'COM']));
    expect(rep.recurring).toMatchObject({ count: 1, monthlyCents: 54_000, withoutVault: 0 });
    expect(rep.assets.count).toBe(1);
  });
});

describe('associação do centro de custo: Dono do orçamento e Responsável pela execução', () => {
  it('dono só gestor (pode ser mais de um); execução só supervisão ou gestão; quem executa não planeja', async () => {
    const code = `AS${Date.now().toString(36).slice(-6).toUpperCase()}`;
    expect((await carlos.post('/budget/cost-centers', { code, name: 'Centro associado', ownerIds: [lucas.me.user.id] })).statusCode).toBe(422); // vendedor não é gestor
    expect((await carlos.post('/budget/cost-centers', { code, name: 'Centro associado', ownerIds: [carlos.me.user.id], executorIds: [lucas.me.user.id] })).statusCode).toBe(422);
    const cc = ok(await carlos.post('/budget/cost-centers', { code, name: 'Centro associado', ownerIds: [carlos.me.user.id, dir.me.user.id], executorIds: [ana.me.user.id] }), 201).json();
    const st = ok(await ana.get('/budget/structure')).json();
    expect(st.costCenters.find((c: { id: string }) => c.id === cc.id)).toMatchObject({ myRole: 'execucao', ownerNames: expect.arrayContaining(['Diretora Fictícia']) });
    const plan = ok(await ana.get(`/budget/plan?year=${year}&quarter=${quarter}&costCenterId=${cc.id}`)).json();
    expect(plan).toMatchObject({ canEdit: false, canExecute: true, myRole: 'execucao' });
    const r = await ana.post('/budget/plan/lines', { costCenterId: cc.id, accountId: midia, what: 'Campanha associada', month, amountCents: 10_000, itemType: 'midia' });
    expect(r.statusCode).toBe(403);
    expect(r.json().detail).toMatch(/Dono do orçamento/);
    expect((await lucas.get(`/budget/plan?year=${year}&quarter=${quarter}&costCenterId=${cc.id}`)).statusCode).toBe(403);
  });
});
