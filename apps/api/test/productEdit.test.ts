/**
 * Editar produto do contrato (Resumo → Produtos e serviços): versão nova do cadastro e o item do Controle de Empenhos
 * acompanha; quantidade não fica abaixo do empenhado no exercício; com medição, quantidade e valor só por aditivo.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { login, makeApp, type Client } from './helpers';

const addOne = (iso: string) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const year = new Date().getFullYear();
const stamp = Date.now().toString().slice(-6);
let cid = '';

beforeAll(async () => {
  ctx = await makeApp();
  carlos = await login(ctx.app, 'carlos@yepnet.test');
  const contact = ok(await carlos.post('/contacts', { name: `Órgão Edição ${stamp}`, segment: 'governamental' }), 201).json();
  const c = ok(await carlos.post('/contracts', { contactId: contact.id, billingType: 'medicao', kind: 'publico', commercialOwnerId: carlos.me.user.id, initialBalanceCents: 1_000_000,
    version: { number: `CT-ED-${stamp}`, object: 'Edição de produto (teste)', signedAt: `${year}-01-10`, startAt: `${year}-01-10`, termMonths: 12, monthlyCents: 0, totalCents: 1_000_000, items: [], serviceType: 'outro' } }), 201).json();
  cid = c.id;
  ok(await carlos.post(`/contracts/${cid}/products/add`, { items: [
    { description: 'Fusão óptica (edição)', kind: 'consumo', qty: 100, unitCents: 5_000, itemNumber: '1', unit: 'UN' },
    { description: 'Lançamento de cabo (edição)', kind: 'consumo', qty: 1000, unitCents: 500, itemNumber: '2', unit: 'M' },
  ] }));
});
afterAll(async () => ctx.close());

const lines = async () => ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json().lines as { id: string; itemNumber: string; arpItemNumber: string | null; description: string; unit: string; qty4: number; price4: number }[];

describe('editar produto do contrato', () => {
  it('muda especificação, item, unidade, qtd e valor: versão nova e o Controle de Empenhos acompanha (sem duplicar)', async () => {
    const r = ok(await carlos.patch(`/contracts/${cid}/products/0`, { expected: 'Fusão óptica (edição)', description: 'Fusão de fibra óptica (edição)', qty: 120, unitCents: 5_500, itemNumber: '10', arpItemNumber: '3', unit: 'PONTO' })).json();
    expect(r.lineChanges.length).toBeGreaterThan(0);
    const det = ok(await carlos.get(`/contracts/${cid}`)).json();
    expect(det.current.items[0]).toMatchObject({ description: 'Fusão de fibra óptica (edição)', qty: 120, unitCents: 5_500, itemNumber: '10', arpItemNumber: '3', unit: 'PONTO' });
    const ls = await lines();
    expect(ls).toHaveLength(2);
    expect(ls.find((l) => l.itemNumber === '10')).toMatchObject({ arpItemNumber: '3', description: 'Fusão de fibra óptica (edição)', unit: 'PONTO', qty4: 1_200_000, price4: 550_000 });
  });

  it('recusa quando a tela estava desatualizada ou a especificação repete outro produto', async () => {
    ok(await carlos.patch(`/contracts/${cid}/products/0`, { expected: 'Fusão óptica (edição)', qty: 1 }), 422);
    ok(await carlos.patch(`/contracts/${cid}/products/0`, { expected: 'Fusão de fibra óptica (edição)', description: 'Lançamento de cabo (edição)' }), 422);
  });

  it('a quantidade não fica abaixo do empenhado no exercício', async () => {
    const l = (await lines()).find((x) => x.itemNumber === '2')!;
    ok(await carlos.post(`/contracts/${cid}/commitment-control/commitments`, { number: `${year}NE${stamp}`, issuedOn: `${year}-02-01`, items: [{ lineId: l.id, qty: 600 }] }), 201);
    const res = ok(await carlos.patch(`/contracts/${cid}/products/1`, { expected: 'Lançamento de cabo (edição)', qty: 500 }), 422);
    expect(res.json().message ?? res.body).toMatch(/empenhad/);
    ok(await carlos.patch(`/contracts/${cid}/products/1`, { expected: 'Lançamento de cabo (edição)', qty: 800 }));
    expect((await lines()).find((x) => x.itemNumber === '2')!.qty4).toBe(8_000_000);
  });

  it('correção de lançamento: contrato validado aceita corrigir o preço recorrente gravado errado (com motivo) e as NEs acompanham', async () => {
    ok(await carlos.post(`/contracts/${cid}/products/add`, { items: [{ description: 'Manutenção ONU Furukawa (edição)', kind: 'recorrente', qty: 100, unitCents: 2_758, itemNumber: '59', unit: 'UN' }] }));
    const l = (await lines()).find((x) => x.itemNumber === '59')!;
    expect(l.price4).toBe(275_800);
    ok(await carlos.post(`/contracts/${cid}/commitment-control/commitments`, { number: `${year}NE005959`, issuedOn: `${year}-02-01`, items: [{ lineId: l.id, qty: 49, code: '59-1' }] }), 201);
    await ctx.db.execute(sql`update contracts set validated_at = now() where id = ${cid}`);
    const det = ok(await carlos.get(`/contracts/${cid}`)).json();
    const idx = (det.current.items as { description: string }[]).findIndex((i) => i.description === 'Manutenção ONU Furukawa (edição)');
    const body = { expected: 'Manutenção ONU Furukawa (edição)', unitCents: 33_096 };
    expect(ok(await carlos.patch(`/contracts/${cid}/products/${idx}`, body), 422).json().detail).toMatch(/Correção de lançamento/);
    ok(await carlos.patch(`/contracts/${cid}/products/${idx}`, { ...body, correction: true }), 422); // sem motivo
    const r = ok(await carlos.patch(`/contracts/${cid}/products/${idx}`, { ...body, correction: true, reason: 'Preço gravado dividido por 12; edital: R$ 330,96 por unidade/mês' })).json();
    expect(r.lineChanges.join(' ')).toMatch(/NE/);
    const g = ok(await carlos.get(`/contracts/${cid}/commitment-control`)).json();
    expect(g.lines.find((x: { id: string }) => x.id === l.id).price4).toBe(3_309_600);
    const ne = await ctx.db.execute<{ price4: string }>(sql`select price4 from contract_commitment_items where line_id = ${l.id}`);
    expect(ne.rows.map((x) => Number(x.price4))).toEqual([3_309_600]);
    // valor do mês = 330,96 × 100; na vigência (12 meses) × 12
    const after = ok(await carlos.get(`/contracts/${cid}`)).json().current.items[idx];
    expect(after.unitCents).toBe(33_096);
  });

  it('correção da vigência em contrato validado: prazo muda com motivo e a quantidade dos recorrentes acompanha', async () => {
    const v = { termMonths: 24 };
    expect(ok(await carlos.put(`/contracts/${cid}`, { version: v, reason: 'Prazo do contrato' }), 422).json().detail).toMatch(/aditivo/);
    ok(await carlos.put(`/contracts/${cid}`, { version: v, correction: true }), 422);
    // como a tela manda: o formulário inteiro, com produtos e valores recalculados
    const before = ok(await carlos.get(`/contracts/${cid}`)).json().current;
    const form = { ...v, startAt: before.startAt, items: before.items.map((i: Record<string, unknown>) => ({ ...i, notes: '' })), totalCents: 1, monthlyCents: 1, number: before.number };
    ok(await carlos.put(`/contracts/${cid}`, { version: form, correction: true, reason: 'Prazo gravado como 12 meses; o contrato é de 24' }));
    const det = ok(await carlos.get(`/contracts/${cid}`)).json();
    expect(det.current.termMonths).toBe(24);
    expect(det.current.totalCents).not.toBe(1);
    expect(det.current.items).toEqual(before.items);
    expect(det.current.endAt).toBe(`${year + 2}-01-09`);
    const l = (await lines()).find((x) => x.itemNumber === '59')!;
    expect(l.qty4).toBe(100 * 24 * 10_000);
  });

  it('aditivo de prorrogação/renovação: prazo, valor global e quantidade dos recorrentes acompanham', async () => {
    await ctx.db.execute(sql`update contracts set stage = 'implantacao' where id = ${cid}`);
    const before = ok(await carlos.get(`/contracts/${cid}`)).json().current;
    const l0 = (await lines()).find((x) => x.itemNumber === '59')!;
    const n = before.termMonths as number;
    ok(await carlos.post(`/contracts/${cid}/amendments`, { number: '1/2026', signedOn: `${year}-07-20`, description: 'Renovação pelo mesmo prazo', purposes: { prazo: { months: n } } }), 201);
    const after = ok(await carlos.get(`/contracts/${cid}`)).json();
    // vira o novo período: começa no dia seguinte ao término anterior, com o mesmo prazo
    expect(after.current.termMonths).toBe(n);
    expect(after.current.startAt).toBe(addOne(before.endAt));
    expect(after.current.totalCents).toBe(before.totalCents); // valor global é o do período
    expect(after.renewed).toBe(true);
    const l1 = (await lines()).find((x) => x.itemNumber === '59')!;
    expect(l1.qty4).toBe(100 * n * 10_000); // o contratado do novo período
    void l0;
    // segundo aditivo soma ao término novo, não ao antigo
    // renovação menor que o período anterior é recusada
    expect(ok(await carlos.post(`/contracts/${cid}/amendments`, { number: '2/2026', signedOn: `${year}-08-01`, description: 'Prorrogação curta', purposes: { prazo: { months: 6 } } }), 422).json().detail).toMatch(new RegExp(`no mínimo ${n} meses`));
    ok(await carlos.post(`/contracts/${cid}/amendments`, { number: '2/2026', signedOn: `${year}-08-01`, description: 'Renovação pelo mesmo prazo', purposes: { prazo: { months: n } } }), 201);
    const again = ok(await carlos.get(`/contracts/${cid}`)).json().current;
    expect(again.endAt > after.current.endAt).toBe(true);
    expect(again.termMonths).toBe(n);
    expect(again.totalCents).toBe(before.totalCents);
    // correção de lançamento não desfaz a prorrogação
    const back = { termMonths: before.termMonths, endAt: before.endAt, startAt: before.startAt };
    expect(ok(await carlos.put(`/contracts/${cid}`, { version: back, correction: true, reason: 'Verificando persistência da vigência' }), 422).json().detail).toMatch(/prorrogada por aditivo/);
    // correção do período atual mantém o valor e a quantidade de todos os períodos desde o início
    const l2 = (await lines()).find((x) => x.itemNumber === '59')!;
    ok(await carlos.put(`/contracts/${cid}`, { version: { startAt: again.startAt, termMonths: n, endAt: again.endAt }, correction: true, reason: 'Conferindo o período atual da renovação' }));
    const fixed = ok(await carlos.get(`/contracts/${cid}`)).json().current;
    expect(fixed.totalCents).toBe(again.totalCents);
    expect((await lines()).find((x) => x.itemNumber === '59')!.qty4).toBe(l2.qty4);
  });
});
