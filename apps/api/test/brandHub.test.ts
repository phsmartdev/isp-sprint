import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import PizZip from 'pizzip';
import * as s from '../src/db/schema';
import { studioEntries as e } from '../src/db/marketingStudio';
import { accessLinks } from '../src/db/marketingAccess';
import { marketingPublications as pub } from '../src/db/marketingPublications';
import { validFile } from '../src/services/marketingStudio';
import { login, makeApp, type Client } from './helpers';

vi.mock('../src/services/marketingStudioSecurity', () => ({ scanStudioFile: async () => {} }));
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
let ctx: Awaited<ReturnType<typeof makeApp>>, boss: Client, other: Client, tenantId: string, old: typeof s.tenantModules.$inferSelect | undefined, inner: string, outer: string, draft: string, bio: string;
const ids: string[] = [];
const ok = (r: { statusCode: number; body: string }) => expect(r.statusCode, r.body).toBe(200);
const get = (url: string, cookie?: string) => ctx.app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });
const enter = (url: string, body: object) => ctx.app.inject({ method: 'POST', url: url + '/entrar', payload: body });
const path = (url: string) => new URL(url).pathname;
const link = async (body: object) => { const r = await boss.post('/marketing/brandhub/links', { label: 'Teste', audience: 'externo', mode: 'direto', ...body }); ok(r); return { id: r.json().id as string, path: path(r.json().url) }; };
beforeAll(async () => {
  ctx = await makeApp(); boss = await login(ctx.app, 'carlos@yepnet.test'); other = await login(ctx.app, 'lucas@yepnet.test'); tenantId = boss.me.tenant.id;
  const key = and(eq(s.tenantModules.tenantId, tenantId), eq(s.tenantModules.module, 'marketing')); [old] = await ctx.db.select().from(s.tenantModules).where(key);
  await ctx.db.insert(s.tenantModules).values({ tenantId, module: 'marketing', enabled: true, mode: 'todos', disabledFeatures: [] }).onConflictDoUpdate({ target: [s.tenantModules.tenantId, s.tenantModules.module], set: { enabled: true, mode: 'todos', disabledFeatures: [] } });
  const add = async (v: object) => { const [r] = await ctx.db.insert(e).values({ tenantId, ownerId: boss.me.user.id, kind: 'material', audience: 'externo', state: 'liberado', approvalStage: 'concluida', title: 'x', channel: 'institucional', fileName: 'arquivo.png', fileMime: 'image/png', fileData: PNG, ...v }).returning(); ids.push(r!.id); return r!.id; };
  inner = await add({ audience: 'colaborador', title: 'Papel timbrado interno', classification: { kind: 'material', category: 'timbrado' } }); outer = await add({ title: 'Catálogo <b>externo</b>', classification: { kind: 'material', category: 'catalogo' } }); draft = await add({ title: 'Rascunho secreto', state: 'rascunho' });
  bio = await add({ kind: 'bio', title: 'Bloco público', link: 'https://www.grupobkt.com.br/', bioDetails: { block: 'links', buttonLabel: 'Ver' }, fileName: null, fileMime: null, fileData: null });
});
afterAll(async () => {
  if (!ctx) return; await ctx.db.delete(accessLinks).where(eq(accessLinks.tenantId, tenantId)); await ctx.db.delete(pub).where(eq(pub.tenantId, tenantId)); await ctx.db.delete(e).where(inArray(e.id, ids));
  const key = and(eq(s.tenantModules.tenantId, tenantId), eq(s.tenantModules.module, 'marketing'));
  if (old) await ctx.db.update(s.tenantModules).set({ enabled: old.enabled, mode: old.mode, disabledFeatures: old.disabledFeatures }).where(key); else await ctx.db.delete(s.tenantModules).where(key);
  await ctx.close();
});
describe('Brand Hub por link', () => {
  it('direto abre sem cadastro, mostra só o liberado daquele público e conta downloads', async () => {
    const l = await link({}); const page = await get(l.path); ok(page);
    expect(page.body).toContain('Catálogo &lt;b&gt;externo'); for (const no of ['Papel timbrado interno', 'Rascunho secreto', 'isp_session']) expect(page.body).not.toContain(no);
    ok(await get(l.path + '/style.css')); ok(await get(l.path + '/capa/' + outer));
    const file = await get(l.path + '/arquivo/' + outer); ok(file); expect(file.headers['content-disposition']).toContain('arquivo.png'); expect(file.rawPayload.equals(Buffer.from(PNG, 'base64'))).toBe(true);
    for (const id of [inner, draft, 'nada']) expect((await get(l.path + '/arquivo/' + id)).statusCode).toBe(404);
    const list = await boss.get('/marketing/brandhub/links'); ok(list); expect(list.json().find((x: { id: string }) => x.id === l.id)).toMatchObject({ downloads: 1, access: 1, people: 0, active: true });
  });
  it('restrito exige identificação, mostra quem baixou o quê e corta a pessoa revogada', async () => {
    const l = await link({ audience: 'colaborador', mode: 'restrito', emailDomain: 'bktele.com.br' });
    const gate = await get(l.path); ok(gate); expect(gate.body).toContain('Setor'); expect(gate.body).not.toContain('Papel timbrado interno'); expect((await get(l.path + '/arquivo/' + inner)).statusCode).toBe(403);
    const who = { name: 'Maria Souza', org: 'Engenharia', email: 'maria@bktele.com.br' };
    expect((await enter(l.path, { ...who, email: 'maria@gmail.com' })).statusCode).toBe(422); expect((await enter(l.path, { ...who, org: '' })).statusCode).toBeGreaterThanOrEqual(400);
    const entered = await enter(l.path, who); ok(entered); const cookie = String(entered.headers['set-cookie']).split(';')[0]!; expect(String(entered.headers['set-cookie'])).toContain('HttpOnly');
    const page = await get(l.path, cookie); expect(page.body).toContain('Papel timbrado interno'); expect(page.body).toContain('Maria Souza');
    let seen = (await boss.get(`/marketing/brandhub/links/${l.id}/access`)).json(); expect(seen.people).toHaveLength(1); expect(seen.materials.map((m: { id: string }) => m.id)).toContain(inner); expect(seen.downloads).toHaveLength(0);
    ok(await get(l.path + '/arquivo/' + inner, cookie)); ok(await enter(l.path, { ...who, email: 'MARIA@bktele.com.br' }));
    seen = (await boss.get(`/marketing/brandhub/links/${l.id}/access`)).json(); expect(seen.people).toHaveLength(1); expect(seen.downloads[0]).toMatchObject({ entryId: inner, visitorId: seen.people[0].id, n: 1 });
    ok(await boss.post(`/marketing/brandhub/visitors/${seen.people[0].id}/revoke`, { revoked: true })); expect((await get(l.path + '/arquivo/' + inner, cookie)).statusCode).toBe(403); expect((await enter(l.path, who)).statusCode).toBe(403);
    ok(await boss.post(`/marketing/brandhub/visitors/${seen.people[0].id}/revoke`, { revoked: false })); ok(await enter(l.path, who));
    ok(await boss.post(`/marketing/brandhub/links/${l.id}/revoke`, { revoked: true })); expect((await get(l.path, cookie)).statusCode).toBe(404);
  });
  it('/brandhub usa o link principal de clientes, sem exigir e-mail, e nunca o interno', async () => {
    expect((await get('/brandhub')).statusCode).toBe(404); expect((await boss.post('/marketing/brandhub/links', { label: 'Interno', audience: 'colaborador', mode: 'direto', isMain: true })).statusCode).toBe(422);
    const l = await link({ mode: 'restrito', isMain: true }); expect(l.path).toBe('/brandhub'); const gate = await get('/brandhub'); ok(gate); expect(gate.body).toContain('Secretaria'); expect(gate.body).toContain('src="/brandhub/acesso.js"'); ok(await get('/brandhub/acesso.js'));
    const entered = await enter('/brandhub', { name: 'João Lima', org: 'Secretaria de Educação' }); ok(entered); const cookie = String(entered.headers['set-cookie']).split(';')[0]!; expect((await get('/brandhub', cookie)).body).toContain('João Lima');
  });
  it('só quem publica gera ou revoga link', async () => { expect((await other.post('/marketing/brandhub/links', { label: 'Não', audience: 'externo', mode: 'direto' })).statusCode).toBe(403); });
  it('/bio só responde depois de publicada e sai do ar na hora', async () => {
    expect((await get('/bio')).statusCode).toBe(404); ok(await boss.post('/marketing/studio/release', { audience: 'externo', surface: 'bio', confirmed: true }));
    const page = await get('/bio'); ok(page); expect(page.body).toContain('Bloco público'); expect(page.body).toContain('href="/bio/style.css"'); ok(await get('/bio/style.css')); ok(await get('/bio/'));
    const go = /href="\/bio\/(go\/[a-f0-9]{16}\.html)"/.exec(page.body)![1]; expect((await get('/bio/' + go)).body).toContain('grupobkt.com.br'); expect((await get('/bio/release.json')).statusCode).toBe(404);
    expect((await boss.get('/marketing/studio/publication-status')).json().urls['bio-public']).toMatch(/\/bio$/);
    await ctx.db.update(e).set({ state: 'revogado' }).where(eq(e.id, bio)); ok(await boss.post('/marketing/studio/unpublish', { target: 'bio-public' })); expect((await get('/bio')).statusCode).toBe(404);
  });
  it('aceita papel timbrado em Word e recusa macro ou arquivo disfarçado', () => {
    const doc = (extra: Record<string, string> = {}) => { const z = new PizZip(); for (const [k, v] of Object.entries({ '[Content_Types].xml': 'x', 'word/document.xml': 'x', ...extra })) z.file(k, v); return z.generate({ type: 'nodebuffer' }).toString('base64'); };
    const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', f = (data: string, name = 'timbrado.docx') => ({ name, mime, data });
    expect(validFile(f(doc()), true)).toBe(true); expect(validFile(f(doc()))).toBe(false); expect(validFile(f(doc({ 'word/vbaProject.bin': 'x' })), true)).toBe(false); expect(validFile(f(PNG), true)).toBe(false); expect(validFile(f(doc(), 'timbrado.exe'), true)).toBe(false);
  });
});
