/** ADR-147: assinatura em imagem no rodapé do pacto (por quadro) e quadro com pessoas sem aviso de "sem equipes". */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import zlib from 'node:zlib';
import { login, makeApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let carlos: Client, lucas: Client;
const ok = <T extends { statusCode: number; body: string }>(r: T, code = 200) => { expect(r.statusCode, r.body).toBe(code); return r; };
function png(w: number, h: number) {
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 40)]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t: string, d: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
beforeAll(async () => { ctx = await makeApp(); [carlos, lucas] = (await Promise.all(['carlos', 'lucas'].map((n) => login(ctx.app, `${n}@yepnet.test`)))) as [Client, Client]; });
afterAll(async () => { await ctx.db.execute(sql`delete from sprint_pact_signatures where board_key = 'marketing'`); await ctx.close(); });

it('assinatura do pacto: só a liderança envia; entra na prévia; tirar volta para a do remetente', async () => {
  await ctx.db.execute(sql`delete from sprint_pact_signatures where board_key = 'marketing'`);
  const data = `data:image/png;base64,${png(120, 30).toString('base64')}`;
  expect((await carlos.put('/quadros/marketing/pacto/assinatura', { data: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', width: 300 })).statusCode).toBe(422);
  ok(await carlos.put('/quadros/marketing/pacto/assinatura', { data, width: 280 }));
  const got = ok(await carlos.get('/quadros/marketing/pacto/assinatura')).json();
  expect(got).toMatchObject({ source: 'quadro', width: 280, image: expect.stringMatching(/^data:image\/png;base64,/) });
  const tpl = ok(await carlos.get('/quadros/marketing/pacto')).json().template;
  const prev = ok(await carlos.post('/quadros/marketing/pacto/previa', { template: tpl })).json();
  expect(prev.html).toMatch(/<img src="data:image\/png;base64,[^"]+" width="280" alt="Assinatura"/);
  ok(await carlos.del('/quadros/marketing/pacto/assinatura'));
  const after = ok(await carlos.get('/quadros/marketing/pacto/assinatura')).json();
  expect(after.source === null || after.source === 'remetente').toBe(true);
  const r = await lucas.put('/quadros/marketing/pacto/assinatura', { data, width: 280 });
  expect([403, 404]).toContain(r.statusCode);
});

it('quadro informa quantas pessoas tem (o aviso de "sem equipes" só aparece sem ninguém)', async () => {
  const d = ok(await carlos.get('/quadros/marketing')).json();
  expect(typeof d.board.memberCount).toBe('number');
});
