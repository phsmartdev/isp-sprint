/**
 * Ajustes de 30/11 (Contratos e Comercial): Lei 13.303 no regime, várias NEs num lançamento completo, natureza da conta
 * (pública/privada) levada à oportunidade e ao contrato, relatórios técnico e de medição separados, filtro avançado do funil
 * e consumo de contrato pelo empenho e item, com os itens entrando nos produtos da negociação.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const year = new Date().getFullYear();
const stamp = Date.now().toString().slice(-6);
let cid = '', contactId = '';
const L: Record<string, string> = {};

beforeAll(async () => {
  ctx = await makeApp();
  carlos = await login(ctx.app, 'carlos@yepnet.test');
});
afterAll(async () => ctx.close());

describe('conta pública ou privada', () => {
  it('o cadastro grava a natureza; sem ela, governamental vira pública', async () => {
    const pub = ok(await carlos.post('/contacts', { name: `Prefeitura Teste ${stamp}`, segment: 'empresarial', nature: 'publica' }), 201).json();
    expect(pub.nature).toBe('publica');
    const gov = ok(await carlos.post('/contacts', { name: `Autarquia Teste ${stamp}`, segment: 'governamental' }), 201).json();
    expect(gov.nature).toBe('publica');
    const priv = ok(await carlos.post('/contacts', { name: `Empresa Teste ${stamp}`, segment: 'empresarial' }), 201).json();
    expect(priv.nature).toBe('privada');
    contactId = pub.id;
  });

  it('contrato público sem órgão informado: o órgão contratante é a conta; regime 13.303 aceito', async () => {
    const c = ok(await carlos.post('/contracts', { contactId, billingType: 'medicao', kind: 'publico', legalRegime: 'lei_13303', commercialOwnerId: carlos.me.user.id, initialBalanceCents: 1_000_000,
      version: { number: `CT-${stamp}/${year}`, object: 'Rede óptica (teste)', signedAt: `${year}-01-10`, startAt: `${year}-01-10`, termMonths: 12, monthlyCents: 0, totalCents: 1_000_000, items: [], serviceType: 'outro',
        reportTerms: { required: false, technical: false, measurement: true, sector: 'financeiro', validatorId: carlos.me.user.id, dueDay: 5, alertDaysBefore: 2 } } }), 201).json();
    cid = c.id;
    const d = ok(await carlos.get(`/contracts/${cid}`)).json();
    expect(d.legalRegime).toBe('lei_13303');
    expect(d.current.publicTerms.agency).toBe(`Prefeitura Teste ${stamp}`);
    // relatório de medição marcado sozinho: exigido, só medição
    expect(d.current.reportTerms).toMatchObject({ required: true, technical: false, measurement: true });
  });
});

describe('notas de empenho', () => {
  it('lança várias NEs de uma vez, com dotação e observação; repetida no lote é recusada', async () => {
    const ln = ok(await carlos.post(`/contracts/${cid}/lines`, { items: [
      { itemNumber: '1', description: 'Fusão óptica (teste)', unit: 'UN', classification: 'demanda', qty: 100, price: 50 },
      { itemNumber: '2', description: 'Lançamento de cabo (teste)', unit: 'M', classification: 'demanda', qty: 1000, price: 5 },
    ] }), 201).json();
    [L['1'], L['2']] = ln.ids;
    const ne = (n: string) => `${year}NE${stamp}${n}`;
    ok(await carlos.post(`/contracts/${cid}/commitment-control/commitments/batch`, { commitments: [
      { number: ne('1'), issuedOn: `${year}-01-15`, items: [{ lineId: L['1']!, qty: 10 }] },
      { number: ne('1'), issuedOn: `${year}-01-15`, items: [{ lineId: L['2']!, qty: 10 }] },
    ] }), 422);
    // o lote todo respeita o que falta empenhar (as NEs anteriores do lote contam)
    ok(await carlos.post(`/contracts/${cid}/commitment-control/commitments/batch`, { commitments: [
      { number: ne('1'), issuedOn: `${year}-01-15`, items: [{ lineId: L['1']!, qty: 60 }] },
      { number: ne('2'), issuedOn: `${year}-01-16`, items: [{ lineId: L['1']!, qty: 60 }] },
    ] }), 422);
    const r = ok(await carlos.post(`/contracts/${cid}/commitment-control/commitments/batch`, { commitments: [
      { number: ne('1'), issuedOn: `${year}-01-15`, budgetLine: '12.361.0001 3.3.90.39', notes: 'Estimativo', items: [{ lineId: L['1']!, qty: 40, code: 'A-1' }, { lineId: L['2']!, qty: 500 }] },
      { number: ne('2'), issuedOn: `${year}-02-01`, budgetLine: '12.361.0001 3.3.90.40', items: [{ lineId: L['1']!, qty: 30 }] },
    ] }), 201).json();
    expect(r.ids).toHaveLength(2);
    const g = ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json();
    expect(g.commitments.map((c: { number: string; budgetLine: string }) => [c.number, c.budgetLine])).toEqual([[ne('1'), '12.361.0001 3.3.90.39'], [ne('2'), '12.361.0001 3.3.90.40']]);
    expect(g.commitments[0].notes).toBe('Estimativo');
    expect(g.lines.find((l: { id: string }) => l.id === L['1']).balance.committed4).toBe(700_000);
  });
});

describe('consumo de contrato na negociação', () => {
  it('escolhe empenho e item; os itens entram nos produtos; ao ganhar, baixa na NE escolhida', async () => {
    const o = ok(await carlos.post('/opportunities', { contactId, saleKind: 'consumo_contrato', customerSuccess: false, title: `Consumo ${stamp}` }), 201).json();
    const opts = ok(await carlos.get(`/opportunities/${o.id}/contract-items`)).json();
    const line = opts.contracts.find((x: { id: string }) => x.id === cid).lines.find((l: { id: string }) => l.id === L['1']);
    expect(line.commitments.map((c: { number: string }) => c.number)).toEqual([`${year}NE${stamp}1`, `${year}NE${stamp}2`]);
    const second = line.commitments[1];
    // pedir mais do que a NE escolhida tem
    ok(await carlos.put(`/opportunities/${o.id}/contract-items`, { contractId: cid, lines: [{ lineId: L['1'], qty: 31, commitmentItemId: second.commitmentItemId }] }), 422);
    ok(await carlos.put(`/opportunities/${o.id}/contract-items`, { contractId: cid, lines: [{ lineId: L['1'], qty: 20, commitmentItemId: second.commitmentItemId }, { lineId: L['2'], qty: 100 }] }));
    let items = ok(await carlos.get(`/opportunities/${o.id}/items`)).json().items as { description: string; qtyMilli: number; unitCents: number }[];
    expect(items.map((i) => [i.description, i.qtyMilli, i.unitCents])).toEqual([['Fusão óptica (teste)', 20_000, 5000], ['Lançamento de cabo (teste)', 100_000, 500]]);
    expect(ok(await carlos.get(`/opportunities/${o.id}`)).json().valueCents).toBe(20 * 5000 + 100 * 500);
    // tirar um item tira também o produto; os lançados à mão ficam
    ok(await carlos.put(`/opportunities/${o.id}/contract-items`, { contractId: cid, lines: [{ lineId: L['1'], qty: 20, commitmentItemId: second.commitmentItemId }] }));
    items = ok(await carlos.get(`/opportunities/${o.id}/items`)).json().items;
    expect(items.map((i) => i.description)).toEqual(['Fusão óptica (teste)']);
    // ganha: a medição baixa na NE escolhida (a segunda), não na mais antiga
    const full = ok(await carlos.get(`/opportunities/${o.id}`)).json();
    ok(await carlos.post(`/opportunities/${o.id}/transition`, { toStage: 'ganha', confirm: true, rowVersion: full.rowVersion }));
    const g = ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json();
    const vm = g.measurements.find((x: { opportunityId: string | null }) => x.opportunityId === o.id);
    expect(vm.items[0].allocations).toEqual([{ commitmentItemId: second.commitmentItemId, qty4: 200_000 }]);
  });
});

describe('filtro avançado do funil', () => {
  it('filtra por conta, solicitante, nome do deal e produto', async () => {
    const q = async (p: Record<string, string>) => (ok(await carlos.get(`/opportunities?status=todas&pageSize=100&${new URLSearchParams(p)}`)).json().items as { title: string }[]).map((x) => x.title);
    expect(await q({ contactId })).toContain(`Consumo ${stamp}`);
    expect(await q({ title: `consumo ${stamp}` })).toEqual([`Consumo ${stamp}`]);
    expect(await q({ product: 'Fusão óptica (teste)', contactId })).toEqual([`Consumo ${stamp}`]);
    expect(await q({ createdBy: carlos.me.user.id, contactId })).toContain(`Consumo ${stamp}`);
    const [other] = (await ctx.db.execute(sql`select id from users where email = 'lucas@yepnet.test'`)).rows as { id: string }[];
    expect(await q({ createdBy: other!.id, contactId })).toEqual([]);
    expect(await q({ dateField: 'fechamento', from: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()), contactId })).toContain(`Consumo ${stamp}`);
    const [op] = (await ctx.db.execute(sql`select pipeline_id from opportunities where contact_id = ${contactId} limit 1`)).rows as { pipeline_id: string }[];
    const pipe = ok(await carlos.get(`/pipeline?status=todas&pipelineId=${op!.pipeline_id}&product=${encodeURIComponent('Fusão óptica (teste)')}&contactId=${contactId}`)).json();
    expect(pipe.stages.reduce((a: number, s: { count: number }) => a + s.count, 0)).toBeGreaterThanOrEqual(1);
  });
});

describe('editar e excluir NE; valores na conta', () => {
  it('edita a NE sem descer abaixo do consumido; exclui só sem consumo nem oportunidade', async () => {
    const g = ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json();
    const [ne1, ne2] = g.commitments as { id: string; number: string; issuedOn: string; items: { lineId: string; qty4: number }[] }[];
    // NE2 teve 20 baixados pela oportunidade ganha: não desce de 20 e não pode ser excluída
    ok(await carlos.put(`/contracts/${cid}/commitment-control/commitments/${ne2!.id}`, { number: ne2!.number, issuedOn: ne2!.issuedOn, items: [{ lineId: L['1'], qty: 19 }] }), 422);
    ok(await carlos.put(`/contracts/${cid}/commitment-control/commitments/${ne2!.id}`, { number: ne2!.number, issuedOn: ne2!.issuedOn, budgetLine: 'nova dotação', items: [{ lineId: L['1'], qty: 25 }] }));
    // NE1: renomeia, muda a quantidade e tira um item; depois exclui
    const renamed = `${year}NE${stamp}9`;
    ok(await carlos.put(`/contracts/${cid}/commitment-control/commitments/${ne1!.id}`, { number: renamed, issuedOn: ne1!.issuedOn, notes: 'corrigida', items: [{ lineId: L['1'], qty: 45 }] }));
    const g2 = ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json();
    const e1 = g2.commitments.find((c: { id: string }) => c.id === ne1!.id);
    expect([e1.number, e1.notes, e1.items.length, e1.items[0].qty4]).toEqual([renamed, 'corrigida', 1, 450_000]);
    expect(g2.commitments.find((c: { id: string }) => c.id === ne2!.id).budgetLine).toBe('nova dotação');
    ok(await carlos.del(`/contracts/${cid}/commitment-control/commitments/${ne1!.id}`));
    const g3 = ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json();
    expect(g3.commitments.map((c: { id: string }) => c.id)).toEqual([ne2!.id]);
  });

  it('aba Contratos da conta: global, recorrente/venda/consumo, empenhado e consumido por item', async () => {
    const r = ok(await carlos.get(`/contacts/${contactId}/contract-values`)).json();
    const c = r.items.find((x: { id: string }) => x.id === cid);
    // itens por demanda: 100 × 50 + 1000 × 5 = 10.000
    expect([c.globalCents, c.consumoCents, c.recorrenteCents, c.vendaCents]).toEqual([1_000_000, 1_000_000, 0, 0]);
    expect(c.committedCents).toBe(25 * 5000);
    expect(c.consumedCents).toBe(20 * 5000);
    const l1 = c.lines.find((l: { lineId: string }) => l.lineId === L['1']);
    expect(l1.commitments).toEqual([{ number: `${year}NE${stamp}2`, qty4: 250_000, balance4: 50_000 }]);
  });

  it('exclui a NE mesmo usada por oportunidade: a medição em aberto é refeita sem ela; atestada bloqueia', async () => {
    const g = ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json();
    const ne2 = g.commitments[0] as { id: string };
    const vm = g.measurements.find((m: { opportunityId: string | null }) => m.opportunityId);
    ok(await carlos.del(`/contracts/${cid}/commitment-control/commitments/${ne2.id}`));
    const g2 = ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json();
    expect(g2.commitments).toEqual([]);
    const m2 = g2.measurements.find((m: { id: string }) => m.id === vm.id);
    expect(m2.items[0]).toMatchObject({ allocations: [], uncovered4: 200_000 });
  });

  it('produtos do contrato e itens da NE: incluir e excluir', async () => {
    ok(await carlos.del(`/contracts/${cid}/lines/${L['1']}`), 422); // tem medição (venda ganha)
    ok(await carlos.del(`/contracts/${cid}/lines/${L['2']}`));
    const [l3] = ok(await carlos.post(`/contracts/${cid}/lines`, { items: [{ itemNumber: '3', description: 'Emenda (teste)', unit: 'UN', classification: 'demanda', qty: 10, price: 20 }] }), 201).json().ids;
    const ne = `${year}NE${stamp}5`;
    ok(await carlos.post(`/contracts/${cid}/commitment-control/commitments/batch`, { commitments: [{ number: ne, issuedOn: `${year}-03-01`, items: [{ lineId: L['1']!, qty: 5 }, { lineId: l3, qty: 4 }] }] }), 201);
    let g = ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json();
    let n = g.commitments.find((c: { number: string }) => c.number === ne);
    const it3 = n.items.find((i: { lineId: string }) => i.lineId === l3);
    ok(await carlos.del(`/contracts/${cid}/commitment-items/${it3.id}`));
    g = ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json();
    n = g.commitments.find((c: { number: string }) => c.number === ne);
    expect(n.items.map((i: { lineId: string }) => i.lineId)).toEqual([L['1']]);
    ok(await carlos.del(`/contracts/${cid}/commitment-items/${n.items[0].id}`), 422); // único item: exclui a NE
    expect(g.lines.map((l: { id: string }) => l.id).sort()).toEqual([L['1'], l3].sort());
  });

  it('resumo da conta: valor anual pelos produtos do contrato, consumido, plano = objeto; endereços manuais', async () => {
    const d = ok(await carlos.get(`/contacts/${contactId}`)).json();
    // produtos: 100 × 50 + 10 × 20 = 5.200; consumido 20 × 50 = 1.000 (vigência de 12 meses → anual = total)
    expect(d.strategic.provisioned).toEqual({ totalCents: 520_000, consumedCents: 100_000 });
    expect(d.strategic.objects).toEqual(['Rede óptica (teste)']);
    // ADR-085: com NE no exercício, o ACV é o empenhado (não o provisionado)
    expect(d.strategic.acvCents).toBe(d.strategic.committed.cents);
    expect(d.strategic.committed.cents).toBeGreaterThan(0);
    const a = ok(await carlos.post(`/contacts/${contactId}/addresses`, { street: 'Rua Teste', number: '10', city: 'Aracaju', state: 'se' }), 201).json();
    ok(await carlos.patch(`/contacts/${contactId}/addresses/${a.id}`, { street: 'Rua Teste', number: '12', city: 'Aracaju', state: 'SE' }));
    let addrs = ok(await carlos.get(`/contacts/${contactId}`)).json().addresses as { id: string; number: string; state: string }[];
    expect(addrs.find((x) => x.id === a.id)).toMatchObject({ number: '12', state: 'SE' });
    ok(await carlos.del(`/contacts/${contactId}/addresses/${a.id}`));
    addrs = ok(await carlos.get(`/contacts/${contactId}`)).json().addresses;
    expect(addrs.find((x) => x.id === a.id)).toBeUndefined();
    ok(await carlos.patch(`/contacts/${contactId}`, { phone: '(79) 99999-0000' }));
    expect(ok(await carlos.get(`/contacts/${contactId}`)).json().phone).toBe('(79) 99999-0000');
  });

  it('várias NEs no ano até o saldo total do contrato; reforço só em NE válida; virada: seguir ou anular', async () => {
    const [l4] = ok(await carlos.post(`/contracts/${cid}/lines`, { items: [{ itemNumber: '4', description: 'Item do exercício (teste)', unit: 'UN', classification: 'demanda', qty: 10, price: 20 }] }), 201).json().ids;
    const ne = (n: string, y = year) => `${y}NE${stamp}${n}`;
    const post = (number: string, issuedOn: string, q: number, extra = {}) => carlos.post(`/contracts/${cid}/commitment-control/commitments`, { number, issuedOn, items: [{ lineId: l4, qty: q }], ...extra });
    ok(await post(ne('40', year - 1), `${year - 1}-05-02`, 6), 201);
    // o saldo de 6 da NE do ano passado morreu na virada (não seguiu): em `year` dá para empenhar os 10
    ok(await post(ne('41'), `${year}-04-02`, 4), 201);
    let g = ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json();
    const old = g.commitments.find((c: { number: string }) => c.number === ne('40', year - 1));
    const turn = (action: string) => carlos.post(`/contracts/${cid}/commitment-control/commitments/${old.id}/turnover`, { action });
    // reforço só em NE já lançada e válida no exercício
    ok(await carlos.post(`/contracts/${cid}/commitment-items/${old.items[0].id}/moves`, { kind: 'reforco', qty: 1, occurredOn: `${year}-04-02`, reason: 'reforço indevido' }), 422);
    // seguir com a NE antiga: os 6 passam a valer em `year` (10 − 6 − 4 = 0 livres)
    ok(await turn('seguir'));
    g = ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json();
    expect(g.commitments.find((c: { id: string }) => c.id === old.id).carriedToYear).toBe(year);
    expect(g.lines.find((l: { id: string }) => l.id === l4).balance.toCommit4).toBe(0);
    ok(await post(ne('42'), `${year}-04-02`, 1, { allowOver: true }), 422);
    ok(await turn('desfazer'));
    // mesma data, outra NE: 6 cabem; mais 1 passa do total (allowOver não libera mais)
    ok(await post(ne('42'), `${year}-04-02`, 6), 201);
    ok(await post(ne('43'), `${year}-04-02`, 1, { allowOver: true }), 422);
    ok(await turn('seguir'), 422); // levaria o contrato acima do total
    ok(await turn('anular'));
    g = ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json();
    const o2 = g.commitments.find((c: { id: string }) => c.id === old.id);
    expect([o2.balanceV4, o2.items[0].balance4, o2.items[0].moves[0].kind]).toEqual([0, 0, 'anulacao']);
    expect(g.commitments.filter((c: { number: string }) => [ne('41'), ne('42')].includes(c.number))).toHaveLength(2);
  });
});

describe('produtos do contrato no Controle de Empenhos; ACV pelo empenhado (ADR-085)', () => {
  it('produtos viram itens do controle; o ACV da conta é o empenhado no exercício', async () => {
    const acc = ok(await carlos.post('/contacts', { name: `Órgão ACV ${stamp}`, segment: 'governamental' }), 201).json();
    const items = [
      { planId: null, description: 'Optical Line Terminal (teste)', qty: 2, unitCents: 1_000_000, kind: 'venda' },
      { planId: null, description: 'Instalação de OLT (teste)', qty: 4, unitCents: 50_000, kind: 'consumo' },
    ];
    const c = ok(await carlos.post('/contracts', { contactId: acc.id, billingType: 'medicao', kind: 'publico', legalRegime: 'lei_14133', commercialOwnerId: carlos.me.user.id, initialBalanceCents: 2_200_000,
      version: { number: `CT-ACV-${stamp}`, object: 'OLT (teste)', signedAt: `${year}-01-10`, startAt: `${year}-01-10`, endAt: `${year + 1}-01-09`, termMonths: 12, monthlyCents: 0, totalCents: 2_200_000, items, serviceType: 'outro' } }), 201).json();
    let g = ok(await carlos.get(`/contracts/${c.id}/commitment-control`)).json();
    expect(g.lines.map((l: { description: string; qty4: number; price4: number; classification: string }) => [l.description, l.qty4, l.price4, l.classification]).sort())
      .toEqual([['Instalação de OLT (teste)', 40_000, 5_000_000, 'demanda'], ['Optical Line Terminal (teste)', 20_000, 100_000_000, 'fornecimento']]);
    expect(g.unsyncedProducts).toBe(0);
    expect(ok(await carlos.post(`/contracts/${c.id}/commitment-control/lines/from-products`, {})).json().created).toBe(0);
    const olt = g.lines.find((l: { description: string }) => l.description.startsWith('Optical'));
    // empenha 1 das 2 OLTs: R$ 10.000 é o ACV, não os R$ 22.000 dos produtos
    ok(await carlos.post(`/contracts/${c.id}/commitment-control/commitments`, { number: `${year}NE${stamp}77`, issuedOn: `${year}-02-01`, items: [{ lineId: olt.id, qty: 1 }] }), 201);
    const detail = ok(await carlos.get(`/contacts/${acc.id}`)).json();
    expect(detail.strategic.committed).toMatchObject({ year, cents: 1_000_000 });
    expect(detail.strategic.acvCents).toBe(1_000_000);
    g = ok(await carlos.get(`/contracts/${c.id}/commitment-control`)).json();
    expect(g.lines).toHaveLength(2);
  });
});

describe('relação de itens por NE (ADR-086)', () => {
  it('produto novo entra nos itens, NE casada pelo item, consumo = qtd − saldo na NE certa', async () => {
    const acc = ok(await carlos.post('/contacts', { name: `Órgão Relação ${stamp}`, segment: 'governamental' }), 201).json();
    const c = ok(await carlos.post('/contracts', { contactId: acc.id, billingType: 'medicao', kind: 'publico', legalRegime: 'lei_14133', commercialOwnerId: carlos.me.user.id, initialBalanceCents: 10_000_000,
      version: { number: `CT-REL-${stamp}`, object: 'Rede (teste)', signedAt: `${year}-01-10`, startAt: `${year}-01-10`, endAt: `${year + 1}-01-09`, termMonths: 12, monthlyCents: 0, totalCents: 10_000_000, items: [], serviceType: 'outro' } }), 201).json();
    const [onu] = ok(await carlos.post(`/contracts/${c.id}/lines`, { items: [{ itemNumber: '6', arpItemNumber: '15', description: 'Instalação e Configuração de ONU', unit: 'EVENTO', classification: 'demanda', qty: 49, price: 398.68 }] }), 201).json().ids;
    const n = (x: string) => `${year}NE${stamp}${x}`;
    const body = {
      newLines: [{ key: 'k1', itemNumber: '7', arpItemNumber: '17', description: 'Projeto executivo por metro', unit: 'METRO', classification: 'demanda', qty: 20000, price: 8.13 }],
      commitments: [
        { number: n('42'), issuedOn: `${year}-03-01`, items: [{ lineId: onu, qty: 25, code: '460267-6', saldo: 3 }] },
        { number: n('43'), issuedOn: `${year}-03-01`, items: [{ lineId: onu, qty: 24, code: '460267-6', saldo: 6 }, { newLineKey: 'k1', qty: 10000, code: '460270-6', saldo: 10000 }] },
      ],
      consumption: true,
    };
    // item novo com número que já existe é recusado (relacione em vez de incluir)
    ok(await carlos.post(`/contracts/${c.id}/commitment-control/commitments/import-relation`, { ...body, newLines: [{ ...body.newLines[0], itemNumber: '6', arpItemNumber: '15' }] }), 422);
    const r = ok(await carlos.post(`/contracts/${c.id}/commitment-control/commitments/import-relation`, body), 201).json();
    expect(r).toMatchObject({ commitments: 2, newLines: 1, createdMeasurements: 1 });
    const g = ok(await carlos.get(`/contracts/${c.id}/commitment-control`)).json();
    const bal = (num: string) => g.commitments.find((x: { number: string }) => x.number === num).items.map((i: { balance4: number }) => i.balance4);
    expect(bal(n('42'))).toEqual([30_000]);
    expect(bal(n('43')).sort((a: number, b: number) => a - b)).toEqual([60_000, 100_000_000]);
    expect(g.lines.find((l: { itemNumber: string }) => l.itemNumber === '7')).toMatchObject({ arpItemNumber: '17', qty4: 200_000_000 });
    // a mesma NE de novo: recusada (já lançada)
    ok(await carlos.post(`/contracts/${c.id}/commitment-control/commitments/import-relation`, { commitments: [body.commitments[0]] }), 422);
    // desfazer: as NEs importadas saem com o consumo anterior; o item novo volta a aceitar correção
    const ids = g.commitments.filter((x: { number: string }) => [n('42'), n('43')].includes(x.number)).map((x: { id: string }) => x.id);
    ok(await carlos.post(`/contracts/${c.id}/commitment-control/commitments/bulk-delete`, { ids }));
    const g2 = ok(await carlos.get(`/contracts/${c.id}/commitment-control`)).json();
    expect(g2.commitments).toHaveLength(0);
    expect(g2.measurements.filter((m: { title: string }) => m.title.startsWith('Consumo anterior'))).toHaveLength(0);
    // preço da conferência vai para a NE (o do contrato não muda)
    ok(await carlos.post(`/contracts/${c.id}/commitment-control/commitments/import-relation`, { commitments: [{ number: n('44'), issuedOn: `${year}-03-01`, items: [{ lineId: onu, qty: 10, price: 400 }] }] }), 201);
    const g3 = ok(await carlos.get(`/contracts/${c.id}/commitment-control`)).json();
    expect(g3.commitments[0].items[0].price4).toBe(4_000_000);
    expect(g3.lines.find((l: { id: string }) => l.id === onu).price4).toBe(3_986_800);
  });
});

describe('seleção de itens para excluir (ADR-088)', () => {
  it('tira produtos do contrato (nova versão) e os itens do controle sem medição; exclui itens do controle em lote', async () => {
    const acc = ok(await carlos.post('/contacts', { name: `Órgão Seleção ${stamp}`, segment: 'governamental' }), 201).json();
    const items = ['A', 'B', 'C'].map((x) => ({ planId: null, description: `Produto ${x} (seleção)`, qty: 2, unitCents: 10_000, kind: 'consumo' }));
    const c = ok(await carlos.post('/contracts', { contactId: acc.id, billingType: 'medicao', kind: 'publico', legalRegime: 'lei_14133', commercialOwnerId: carlos.me.user.id, initialBalanceCents: 60_000,
      version: { number: `CT-SEL-${stamp}`, object: 'Seleção (teste)', signedAt: `${year}-01-10`, startAt: `${year}-01-10`, endAt: `${year + 1}-01-09`, termMonths: 12, monthlyCents: 0, totalCents: 60_000, items, serviceType: 'outro' } }), 201).json();
    let g = ok(await carlos.get(`/contracts/${c.id}/commitment-control`)).json();
    expect(g.lines).toHaveLength(3);
    const r = ok(await carlos.post(`/contracts/${c.id}/products/remove`, { indexes: [0, 2], withLines: true })).json();
    expect(r).toMatchObject({ removed: 2, deletedLines: 2, keptLines: [] });
    const det = ok(await carlos.get(`/contracts/${c.id}`)).json();
    expect(det.current.items.map((x: { description: string }) => x.description)).toEqual(['Produto B (seleção)']);
    g = ok(await carlos.get(`/contracts/${c.id}/commitment-control`)).json();
    expect(g.lines.map((l: { description: string }) => l.description)).toEqual(['Produto B (seleção)']);
    expect(g.unsyncedProducts).toBe(0);
    ok(await carlos.post(`/contracts/${c.id}/lines/bulk-delete`, { ids: [g.lines[0].id] }));
    expect(ok(await carlos.get(`/contracts/${c.id}/commitment-control`)).json().lines).toHaveLength(0);
    // inserir itens: nova versão e item no controle (o que já é produto não duplica)
    ok(await carlos.post(`/contracts/${c.id}/products/add`, { items: [{ description: 'Produto D (seleção)', kind: 'venda', qty: 3, unitCents: 25_000 }] }));
    const det2 = ok(await carlos.get(`/contracts/${c.id}`)).json();
    expect(det2.current.items.map((x: { description: string }) => x.description)).toEqual(['Produto B (seleção)', 'Produto D (seleção)']);
    const g4 = ok(await carlos.get(`/contracts/${c.id}/commitment-control`)).json();
    expect(g4.lines.map((l: { description: string; qty4: number; price4: number }) => [l.description, l.qty4, l.price4]).sort()).toEqual([['Produto B (seleção)', 20_000, 1_000_000], ['Produto D (seleção)', 30_000, 2_500_000]]);
  });
});

describe('relatório mensal de medição por empenho (ADR-092)', () => {
  it('quadro por NE com saldo, Excel, NE original e envio por e-mail', async () => {
    const { setTransportFactory } = await import('../src/services/email');
    const { readXlsx } = await import('../src/services/xlsx');
    const sent: { to: string; subject: string; html?: string; attachments?: { filename: string }[] }[] = [];
    setTransportFactory(() => ({ sendMail: async (m: (typeof sent)[number]) => { sent.push(m); return { messageId: `m${sent.length}` }; } }) as never);
    const acc = ok(await carlos.post('/contacts', { name: `SEED - SECRETARIA RELATÓRIO ${stamp}`, segment: 'governamental' }), 201).json();
    const c = ok(await carlos.post('/contracts', { contactId: acc.id, billingType: 'medicao', kind: 'publico', legalRegime: 'lei_14133', commercialOwnerId: carlos.me.user.id, initialBalanceCents: 10_000_000,
      version: { number: `CT-MED-${stamp}`, object: 'Manutenção (teste)', signedAt: `${year}-01-10`, startAt: `${year}-01-10`, endAt: `${year + 1}-01-09`, termMonths: 12, monthlyCents: 0, totalCents: 10_000_000, items: [], serviceType: 'outro' } }), 201).json();
    const ids = ok(await carlos.post(`/contracts/${c.id}/lines`, { items: [
      { itemNumber: '30', description: 'Manutenção ONU', unit: 'UNIDADE', classification: 'demanda', qty: 100, price: 344.07 },
      { itemNumber: '40', description: 'Switch', unit: 'UNIDADE', classification: 'fornecimento', qty: 10, price: 1000 },
    ] }), 201).json().ids;
    const n = `${year}NE${stamp}84`;
    // NE com 10 e 2; "consumo anterior" (qtd − saldo) cai no mês corrente
    ok(await carlos.post(`/contracts/${c.id}/commitment-control/commitments/import-relation`, { commitments: [{ number: n, issuedOn: `${year}-02-01`, items: [{ lineId: ids[0], qty: 10, code: '460319-2', itemNumber: '30', saldo: 6 }, { lineId: ids[1], qty: 2, code: '460400-1', saldo: 1 }] }] }), 201);
    const comp = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 7);
    const r = ok(await carlos.get(`/contracts/${c.id}/commitment-control/monthly-report?competence=${comp}`)).json();
    expect(r.agency).toBe('SEED');
    expect(r.report.groups).toHaveLength(1);
    expect(r.report.groups[0].rows.map((x: { code: string; qty4: number; saldo4: number; valueCents: number }) => [x.code, x.qty4, x.saldo4, x.valueCents])).toEqual([['460319-2', 40_000, 60_000, 137_628], ['460400-1', 10_000, 10_000, 100_000]]);
    expect(r.report.totals).toMatchObject({ monthCents: 237_628, capex: { monthCents: 100_000 }, opex: { monthCents: 137_628 } });
    const x = await carlos.get(`/contracts/${c.id}/commitment-control/monthly-report/xlsx?competence=${comp}`);
    expect(x.statusCode).toBe(200);
    const sheet = readXlsx(x.rawPayload)[0]!;
    expect(sheet.rows[0]![0]).toBe('RELAÇÃO DE ITENS');
    expect(sheet.rows[1]![2]).toBe('ITEM da SEED');
    expect(sheet.rows[2]!.slice(0, 2)).toEqual([n, '460319-2']);
    // NE original anexada vai no e-mail
    const pdf = `data:application/pdf;base64,${Buffer.from('%PDF-1.4 teste').toString('base64')}`;
    const doc = ok(await carlos.post(`/contracts/${c.id}/documents`, { category: 'NOTA DE EMPENHO', docDate: `${year}-02-01`, summary: n, mime: 'application/pdf', data: pdf }), 201).json();
    const ne = ok(await carlos.get(`/contracts/${c.id}/commitment-control`)).json().commitments[0];
    ok(await carlos.put(`/contracts/${c.id}/commitment-control/commitments/${ne.id}/document`, { documentId: doc.id }));
    ok(await carlos.put('/admin/smtp', { channel: 'sucesso', host: 'smtp.exemplo.test', port: 587, secure: false, username: 'u', password: 'x', fromName: 'Yepnet', fromEmail: 'contratos@yepnet.test', replyTo: null, enabled: true }));
    const s = ok(await carlos.post(`/contracts/${c.id}/commitment-control/monthly-report/send`, { competence: comp, to: ['financeiro@yepnet.test'] })).json();
    expect(s).toMatchObject({ status: 'enviado', attachments: 2, missingNes: [] });
    const m = sent.at(-1)!;
    expect(m.attachments!.map((a) => a.filename)).toEqual([expect.stringMatching(/^Medicao .*\.xlsx$/), `${n}.pdf`]);
    expect(m.html).toContain('VALOR OPEX');
    // corpo editado na tela (sem script) e arquivo anexado
    const g = ok(await carlos.get(`/contracts/${c.id}/commitment-control/monthly-report?competence=${comp}`)).json();
    expect(g.emailHtml).toContain('VALOR OPEX');
    const s2 = ok(await carlos.post(`/contracts/${c.id}/commitment-control/monthly-report/send`, { competence: comp, to: ['financeiro@yepnet.test'], html: `<p>Prezados, segue com ajuste.</p><script>alert(1)</script>${g.emailHtml}`, files: [{ filename: 'planilha-apoio.csv', contentType: 'text/csv', dataBase64: Buffer.from('a;b\n1;2').toString('base64') }] })).json();
    expect(s2.attachments).toBe(3);
    const m2 = sent.at(-1)!;
    expect(m2.html).toContain('segue com ajuste');
    expect(m2.html).not.toContain('<script');
    expect(m2.attachments!.map((a) => a.filename)).toContain('planilha-apoio.csv');
    await carlos.put('/admin/smtp', { channel: 'sucesso', host: 'smtp.exemplo.test', port: 587, secure: false, username: 'u', fromName: 'Yepnet', fromEmail: 'contratos@yepnet.test', replyTo: null, enabled: false });
  });
});

describe('produtos em lote com numeração do órgão (ADR-093)', () => {
  it('600 produtos num pedido só; item/ARP/unidade vão ao controle; falta empenhar por item', async () => {
    const acc = ok(await carlos.post('/contacts', { name: `Órgão Lote ${stamp}`, segment: 'governamental' }), 201).json();
    const c = ok(await carlos.post('/contracts', { contactId: acc.id, billingType: 'medicao', kind: 'publico', legalRegime: 'lei_14133', commercialOwnerId: carlos.me.user.id, initialBalanceCents: 1_000_000_000,
      version: { number: `CT-LOTE-${stamp}`, object: 'Lote (teste)', signedAt: `${year}-01-10`, startAt: `${year}-01-10`, endAt: `${year + 1}-01-09`, termMonths: 12, monthlyCents: 0, totalCents: 1_000_000_000, items: [], serviceType: 'outro' } }), 201).json();
    const items = Array.from({ length: 600 }, (_, i) => ({ description: `Serviço ${i + 1} — especificação longa ${'x'.repeat(300)}`, kind: 'consumo', qty: 10.5, unitCents: 34_407, itemNumber: String(i + 30), arpItemNumber: String(i + 1), unit: 'METRO' }));
    const t0 = Date.now();
    ok(await carlos.post(`/contracts/${c.id}/products/add`, { items }));
    const g = ok(await carlos.get(`/contracts/${c.id}/commitment-control`)).json();
    const ms = Date.now() - t0;
    expect(g.lines).toHaveLength(600);
    const l = g.lines.find((x: { itemNumber: string }) => x.itemNumber === '30');
    expect(l).toMatchObject({ arpItemNumber: '1', unit: 'METRO', qty4: 105_000, price4: 3_440_700 });
    expect(l.balance.toCommit4).toBe(105_000);
    expect(ms).toBeLessThan(8000);
  });
});
