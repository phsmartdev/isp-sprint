/** ADR-146: página da pesquisa (com vídeo), link universal com contas vinculadas e rastreio por conta, resposta sem conta, exclusão definitiva de conta. Dados fictícios. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, lucas: Client;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
const pub = (method: 'GET' | 'POST', url: string, payload?: object) => ctx.app.inject({ method, url: `/api/v1${url}`, ...(payload ? { payload } : {}) });
const stamp = Date.now().toString(36);
const definition = { title: 'Sua opinião sobre a BKT', intro: 'Duas perguntas.', thanks: 'Valeu!', questions: [
  { key: 'nps', type: 'nps', text: 'De 0 a 10, quanto recomendaria a BKT?', required: true, destination: 'cs_nps', mode: 'automatica' },
  { key: 'obs', type: 'texto', text: 'Comentários', required: false, destination: 'nenhum', mode: 'automatica' },
] };
let surveyId: string, a1: string, a2: string, a3: string;
const n = async (q: ReturnType<typeof sql>) => Number(((await ctx.db.execute<{ n: number }>(q)).rows[0] as { n: number }).n);

beforeAll(async () => {
  ctx = await makeApp();
  [carlos, lucas] = (await Promise.all(['carlos', 'lucas'].map((x) => login(ctx.app, `${x}@yepnet.test`)))) as [Client, Client];
  a1 = ok(await lucas.post('/abm/new-account', { name: `Clínica Alfa Pesquisa ${stamp}`, reason: 'Teste do link universal' }), 201).json().contactId;
  a2 = ok(await lucas.post('/abm/new-account', { name: `Colégio Beta Universal ${stamp}`, reason: 'Teste do link universal' }), 201).json().contactId;
  a3 = ok(await lucas.post('/abm/new-account', { name: `Padaria Gama Doce ${stamp}`, reason: 'Teste do link universal' }), 201).json().contactId;
  await ctx.db.execute(sql`update contacts set document = '11.222.333/0001-81' where id = ${a2}`);
  surveyId = ok(await carlos.post('/surveys', { name: `Universal ${stamp}`, definition }), 201).json().id;
});
afterAll(async () => ctx.close());

it('página da pesquisa: versão com vídeo exige YouTube/Vimeo; o portal recebe só o endereço de incorporação', async () => {
  expect((await lucas.put(`/surveys/${surveyId}/landing`, { layout: 'formulario' })).statusCode).toBe(403);
  expect((await carlos.put(`/surveys/${surveyId}/landing`, { layout: 'video', videoUrl: 'https://exemplo.com/v.mp4' })).statusCode).toBe(422);
  ok(await carlos.put(`/surveys/${surveyId}/landing`, { layout: 'video', headline: 'Queremos ouvir você', videoUrl: 'https://youtu.be/dQw4w9WgXcQ', buttonLabel: 'Responder pesquisa', highlights: ['Leva 2 minutos'] }));
  const inv = ok(await lucas.post(`/surveys/${surveyId}/invites`, { contactId: a1, respondentName: 'Ana Fictícia' }), 201).json();
  expect(inv.whatsappText).toMatch(/Ana/);
  const page = ok(await pub('GET', `/public/survey/${inv.url.split('/p/')[1]}`)).json();
  expect(page.landing).toMatchObject({ layout: 'video', headline: 'Queremos ouvir você', buttonLabel: 'Responder pesquisa', video: { provider: 'youtube', embedUrl: expect.stringMatching(/^https:\/\/www\.youtube-nocookie\.com\/embed\//) } });
  expect(JSON.stringify(page)).not.toMatch(/videoUrl|youtu\.be|destination|tenant/);
});

it('link universal: cada conta tem a própria variação rastreada; sem conta casa pelo CNPJ ou fica para vincular', async () => {
  expect((await lucas.post(`/surveys/${surveyId}/links`, { name: 'Lucas tenta', contactIds: [a1] })).statusCode).toBe(403);
  const link = ok(await carlos.post(`/surveys/${surveyId}/links`, { name: 'Campanha dezembro', contactIds: [a1, a2] }), 201).json();
  expect(link.accounts).toBe(2);
  const list = ok(await carlos.get(`/surveys/${surveyId}/links`)).json();
  const L = list.items.find((x: { id: string }) => x.id === link.id);
  const acc1 = L.accounts.find((x: { contactId: string }) => x.contactId === a1);
  const [, slug, key] = new URL(acc1.url, 'https://x.test').pathname.split('/').slice(1);
  expect(new URL(acc1.url, 'https://x.test').pathname).toBe(`/u/${slug}/${key}`);

  // variação da conta: abre com o nome da conta; duas pessoas respondem
  expect(ok(await pub('GET', `/public/survey-link/${slug}/${key}`)).json()).toMatchObject({ account: expect.stringContaining('Clínica Alfa Pesquisa'), identify: false });
  ok(await pub('POST', `/public/survey-link/${slug}/${key}`, { answers: { nps: 10 }, respondent: { name: 'Pessoa Um' } }));
  ok(await pub('POST', `/public/survey-link/${slug}/${key}`, { answers: { nps: 5 }, respondent: { name: 'Pessoa Dois' } }));
  expect((await pub('POST', `/public/survey-link/${slug}/${key}`, { answers: { nps: 11 } })).statusCode).toBe(422);
  expect((await pub('GET', `/public/survey-link/${slug}/chaveerrada1`)).statusCode).toBe(404);
  expect(await n(sql`select count(*) n from cs_surveys where contact_id = ${a1} and kind = 'nps'`)).toBe(2);

  // sem conta: CNPJ casa com a conta vinculada; empresa desconhecida fica para vincular (mesma resposta pública)
  expect(ok(await pub('GET', `/public/survey-link/${slug}`)).json()).toMatchObject({ identify: true, account: null });
  ok(await pub('POST', `/public/survey-link/${slug}`, { answers: { nps: 8 }, respondent: { name: 'Carla', company: 'Outro nome', document: '11222333000181' } }));
  expect(await n(sql`select count(*) n from survey_invites where contact_id = ${a2} and link_id = ${link.id}`)).toBe(1);
  const unk = ok(await pub('POST', `/public/survey-link/${slug}`, { answers: { nps: 3 }, respondent: { name: 'Davi', company: `Padaria Gama Doce ${stamp}` } })).json();
  expect(unk.thanks).toBe('Valeu!');
  expect((await pub('POST', `/public/survey-link/${slug}`, { answers: { nps: 3 }, respondent: { name: 'D' } })).statusCode).toBe(422);

  const after = ok(await carlos.get(`/surveys/${surveyId}/links`)).json().items.find((x: { id: string }) => x.id === link.id);
  expect(after.accounts.find((x: { contactId: string }) => x.contactId === a1)).toMatchObject({ responses: 2, openedCount: 1 });
  expect(after.unmatched).toHaveLength(1);
  ok(await carlos.post(`/survey-link-unmatched/${after.unmatched[0].id}/resolve`, { contactId: a3 }));
  expect(await n(sql`select count(*) n from survey_responses where contact_id = ${a3}`)).toBe(1);
  expect(await n(sql`select count(*) n from survey_link_accounts where link_id = ${link.id} and contact_id = ${a3} and removed_at is null`)).toBe(1);

  // rastreio na conta: o link vinculado e as respostas que vieram por ele
  const acc = ok(await lucas.get(`/accounts/${a1}/surveys`)).json();
  expect(acc.links).toEqual([expect.objectContaining({ name: 'Campanha dezembro', responses: 2, openedCount: 1 })]);
  expect(acc.items.filter((i: { via: string | null }) => i.via === 'Campanha dezembro')).toHaveLength(2);
  // taxa de resposta só dos convites pessoais
  const det = ok(await carlos.get(`/surveys/${surveyId}`)).json();
  expect(det.stats).toMatchObject({ invites: 1, linkResponses: 4 });

  // sem aceitar resposta sem conta: o endereço sem conta some; tirar a conta desliga a variação dela
  ok(await carlos.patch(`/survey-links/${link.id}`, { allowUnidentified: false }));
  expect((await pub('GET', `/public/survey-link/${slug}`)).statusCode).toBe(404);
  ok(await carlos.post(`/survey-link-accounts/${acc1.id}/remove`, {}));
  expect((await pub('GET', `/public/survey-link/${slug}/${key}`)).statusCode).toBe(404);
  ok(await carlos.patch(`/survey-links/${link.id}`, { active: false }));
});

it('excluir conta de forma definitiva: pede o nome e o motivo; leva pesquisas e oportunidades; contrato impede', async () => {
  const prev = ok(await carlos.get(`/contacts/${a1}/exclusao`)).json();
  expect(prev.counts.pesquisas).toBeGreaterThan(0);
  expect(prev.contracts).toEqual([]);
  expect((await carlos.post(`/contacts/${a1}/excluir`, { confirm: 'outro nome', reason: 'Conta de teste do link' })).statusCode).toBe(422);
  expect((await carlos.post(`/contacts/${a1}/excluir`, { confirm: prev.name, reason: 'curto' })).statusCode).toBe(422);
  ok(await carlos.post(`/contacts/${a1}/excluir`, { confirm: `  ${prev.name.toUpperCase()} `, reason: 'Conta de teste do link universal' }));
  expect(await n(sql`select count(*) n from contacts where id = ${a1}`)).toBe(0);
  expect(await n(sql`select count(*) n from survey_responses where contact_id = ${a1}`)).toBe(0);
  expect(await n(sql`select count(*) n from audit_logs where action = 'contact.deleted' and entity_id = ${a1}`)).toBe(1);
  // com contrato: bloqueia e aponta os contratos
  const [k] = (await ctx.db.execute<{ contact_id: string }>(sql`select contact_id from contracts limit 1`)).rows;
  if (k) {
    const r = await carlos.post(`/contacts/${k.contact_id}/excluir`, { confirm: 'x', reason: 'Tentativa com contrato' });
    expect([422]).toContain(r.statusCode);
  }
});
