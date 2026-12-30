/** Exclusão definitiva de contrato (30/12/2026): código + motivo, apaga o que é do contrato (inclusive livros), solta o que é de outras áreas, audita. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client;
const ok = <R extends { statusCode: number; body: string }>(r: R, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
beforeAll(async () => { ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); });
afterAll(async () => { await ctx.close(); });

const n = async (q: ReturnType<typeof sql>) => Number(((await ctx.db.execute<{ n: number }>(q)).rows[0] as { n: number }).n);

it('exclui o contrato e tudo o que pertence a ele; oportunidades e cliente ficam; não dá sem o código e o motivo', async () => {
  const ex = ok(await carlos.post('/admin/demo/measurement-example', {})).json();
  const tid = carlos.me.tenant.id;
  const [c] = (await ctx.db.execute<{ id: string; code: number; opportunity_id: string | null; contact_id: string }>(sql`select id, code, opportunity_id, contact_id from contracts where tenant_id = ${tid} and contact_id = ${ex.contactId} order by created_at desc limit 1`)).rows;
  expect(c).toBeTruthy();
  const id = c!.id;
  const before = { lines: await n(sql`select count(*) n from contract_lines where contract_id = ${id}`), meas: await n(sql`select count(*) n from contract_measurements where contract_id = ${id}`), ev: await n(sql`select count(*) n from contract_events where contract_id = ${id}`), opps: await n(sql`select count(*) n from opportunities where contact_id = ${c!.contact_id}`) };
  expect(before.lines).toBeGreaterThan(0);
  expect(before.ev).toBeGreaterThan(0);
  // e-mail enviado ligado ao contrato (registro imutável): não impede a exclusão e fica intacto
  await ctx.db.execute(sql`insert into email_messages (tenant_id, kind, to_address, subject, status, contract_id, created_by) values (${tid}, 'contrato', 'cliente@ficticio.test', 'Contrato fictício', 'enviado', ${id}, ${carlos.me.user.id})`);
  // uma tarefa só do contrato vai para a lixeira
  await ctx.db.execute(sql`insert into activities (tenant_id, type, title, owner_id, status, contract_id, created_by) values (${tid}, 'tarefa', 'Tarefa só do contrato (fictícia)', ${carlos.me.user.id}, 'a_fazer', ${id}, ${carlos.me.user.id})`);
  expect((await carlos.post(`/contracts/${id}/excluir`, { confirm: 'CT-0', reason: 'Cadastrado por engano (fictício)' })).statusCode).toBe(422);
  expect((await carlos.post(`/contracts/${id}/excluir`, { confirm: `CT-${c!.code}`, reason: 'curto' })).statusCode).toBe(422);
  const r = ok(await carlos.post(`/contracts/${id}/excluir`, { confirm: `ct-${c!.code}`, reason: 'Cadastrado por engano (fictício)' })).json();
  expect(r).toMatchObject({ ok: true, code: `CT-${c!.code}` });
  expect(await n(sql`select count(*) n from contracts where id = ${id}`)).toBe(0);
  expect(await n(sql`select count(*) n from contract_lines where contract_id = ${id}`)).toBe(0);
  expect(await n(sql`select count(*) n from contract_measurements where contract_id = ${id}`)).toBe(0);
  expect(await n(sql`select count(*) n from contract_events where contract_id = ${id}`)).toBe(0);
  expect(await n(sql`select count(*) n from contract_versions where contract_id = ${id}`)).toBe(0);
  // o que é de outras áreas fica
  expect(await n(sql`select count(*) n from email_messages where contract_id = ${id}`)).toBe(1);
  expect(await n(sql`select count(*) n from opportunities where contact_id = ${c!.contact_id}`)).toBe(before.opps);
  expect(await n(sql`select count(*) n from contacts where id = ${c!.contact_id}`)).toBe(1);
  expect(await n(sql`select count(*) n from activities where title = 'Tarefa só do contrato (fictícia)' and deleted_at is not null and contract_id is null`)).toBe(1);
  // a auditoria guarda o retrato
  const [a] = (await ctx.db.execute<{ metadata: { code: string; reason: string; removed: { lines: number } } }>(sql`select metadata from audit_logs where action = 'contract.deleted' and entity_id = ${id}`)).rows;
  expect(a!.metadata).toMatchObject({ code: `CT-${c!.code}`, reason: 'Cadastrado por engano (fictício)', removed: { lines: before.lines } });
  // os livros continuam imutáveis fora da exclusão
  await expect(ctx.db.execute(sql`delete from contract_events where tenant_id = ${tid} and contract_id is not null`)).rejects.toThrow(/append-only/);
  expect((await carlos.post(`/contracts/${id}/excluir`, { confirm: `CT-${c!.code}`, reason: 'De novo (fictício)' })).statusCode).toBe(404);
});
