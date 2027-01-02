/** Numeração sequencial da proposta por modelo (ADR-151): última informada → próxima; só vale aprovada; reprovada/perdida volta para a fila. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { confirmProposalNumber, releaseProposalNumber } from '../src/services/proposalNumber';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, lucas: Client;
beforeAll(async () => { ctx = await makeApp(); [carlos, lucas] = await Promise.all([login(ctx.app, 'carlos@yepnet.test'), login(ctx.app, 'lucas@yepnet.test')]); });
afterAll(async () => ctx.close());
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADwAAABQCAIAAADKqIEEAAAAY0lEQVR4nO3OUQkAIBBAMb8tYTH75zCG72CwAFv73HHW94F0mLS0dIC0tHSAtLR0gLS0dIC0tHSAtLR0gLS0dIC0tHSAtLR0gLS0dIC0tHSAtLR0gLS0dIC0tHSAtLR0wMj0A7oIvkjy3AeBAAAAAElFTkSuQmCC';

it('gera a próxima a partir da última informada, devolve a reprovada para a fila e confirma a aprovada', async () => {
  const t = (await carlos.post('/admin/proposal-templates', { name: `Sequencial ${Date.now()}`, segments: [], variables: [], fields: [{ id: 'f', page: 0, x: 10, y: 10, w: 60, size: 12, color: '#000000', align: 'left', bold: false, text: '{{cliente.nome}}' }] })).json();
  expect((await carlos.post(`/admin/proposal-templates/${t.id}/pages`, { data: PNG })).statusCode).toBe(201);

  expect((await lucas.put(`/admin/proposal-templates/${t.id}/numeracao`, { enabled: true, last: 41 })).statusCode).toBe(403);
  expect((await carlos.put(`/admin/proposal-templates/${t.id}/numeracao`, { enabled: true, last: null })).statusCode).toBe(422);
  const on = await carlos.put(`/admin/proposal-templates/${t.id}/numeracao`, { enabled: true, last: 41, prefix: 'P-', digits: 4 });
  expect(on.statusCode).toBe(200);
  expect(on.json()).toMatchObject({ enabled: true, last: 41, next: 'P-0042', queue: [], reserved: [] });

  const plan = (await carlos.get('/meta/lookups')).json().plans[0];
  const mk = async (name: string) => (await lucas.post('/opportunities', { newContact: { name, segment: 'empresarial' }, planId: plan.id })).json() as { id: string };
  const gen = async (id: string) => (await lucas.post(`/opportunities/${id}/proposal`, { templateId: t.id, values: {} })).json().filename as string;
  const [a, b, c] = [await mk('Seq Alfa LTDA'), await mk('Seq Beta LTDA'), await mk('Seq Gama LTDA')];
  expect(await gen(a.id)).toMatch(/^P-0042 - /);
  expect(await gen(b.id)).toMatch(/^P-0043 - /);
  expect(await gen(a.id)).toMatch(/^P-0042 - /); // o número fica na oportunidade

  const [row] = await ctx.app.db.select({ tenantId: s.opportunities.tenantId }).from(s.opportunities).where(eq(s.opportunities.id, a.id));
  const tenant = row!.tenantId;
  // reprovada: P-0042 volta para a fila e sai da oportunidade
  expect(await releaseProposalNumber(ctx.app.db, tenant, a.id)).toEqual(['P-0042']);
  expect((await lucas.get(`/opportunities/${a.id}`)).json().proposalNumber ?? null).toBeNull();
  let st = (await carlos.get(`/admin/proposal-templates/${t.id}/numeracao`)).json();
  expect(st.queue).toEqual(['P-0042']);
  expect(st.next).toBe('P-0042');

  // a próxima proposta usa o número devolvido
  expect(await gen(c.id)).toMatch(/^P-0042 - /);
  // aprovada vale: não volta mais para a fila
  await confirmProposalNumber(ctx.app.db, tenant, b.id);
  expect(await releaseProposalNumber(ctx.app.db, tenant, b.id)).toEqual([]);
  st = (await carlos.get(`/admin/proposal-templates/${t.id}/numeracao`)).json();
  expect(st.queue).toEqual([]);
  expect(st.reserved.map((r: { number: string }) => r.number)).toEqual(['P-0042']);
  expect(st.next).toBe('P-0044');

  // desligada, volta ao padrão PC AAMMDD
  expect((await carlos.put(`/admin/proposal-templates/${t.id}/numeracao`, { enabled: false })).json().enabled).toBe(false);
  const d = await mk('Seq Delta LTDA');
  expect(await gen(d.id)).toMatch(/^PC \d{6}(-\d+)? - /);
});

it('perder a negociação devolve o número ainda não aprovado', async () => {
  const t = (await carlos.post('/admin/proposal-templates', { name: `Sequencial perda ${Date.now()}`, segments: [], variables: [], fields: [] })).json();
  await carlos.post(`/admin/proposal-templates/${t.id}/pages`, { data: PNG });
  await carlos.put(`/admin/proposal-templates/${t.id}/numeracao`, { enabled: true, last: 900 });
  const plan = (await carlos.get('/meta/lookups')).json().plans[0];
  const o = (await lucas.post('/opportunities', { newContact: { name: 'Seq Perda LTDA', segment: 'empresarial' }, planId: plan.id })).json();
  expect((await lucas.post(`/opportunities/${o.id}/proposal`, { templateId: t.id, values: {} })).json().filename).toMatch(/^901 - /);
  // a tela de aprovação traz a proposta, o impacto financeiro separado e se pede viabilidade
  const an = (await carlos.get(`/opportunities/${o.id}/approval`)).json();
  expect(an.proposal).toMatchObject({ number: '901', mime: 'application/pdf' });
  expect(an.financialSplit).toMatchObject({ saleCents: expect.any(Number), consumptionCents: 0, recurringMonthlyCents: expect.any(Number) });
  expect(an.showViability).toBe(true);
  const inline = await carlos.get(`/opportunities/${o.id}/approval/attachments/${an.proposal.id}?inline=1`);
  expect(inline.headers['content-disposition']).toMatch(/^inline;/);
  const cur = (await lucas.get(`/opportunities/${o.id}`)).json();
  const reason = (await carlos.get('/meta/lookups')).json().lossReasons[0].key;
  const lost = await lucas.post(`/opportunities/${o.id}/transition`, { toStage: 'perdida', confirm: true, lossReason: reason, rowVersion: cur.rowVersion });
  expect(lost.statusCode, lost.body).toBe(200);
  expect((await carlos.get(`/admin/proposal-templates/${t.id}/numeracao`)).json().queue).toEqual(['901']);
});
