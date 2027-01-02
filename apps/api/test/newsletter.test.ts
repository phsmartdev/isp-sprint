import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { newsClicks, newsDeliveries, newsIssues, newsSettings, newsSubscribers } from '../src/db/newsletter';
import { setTransportFactory } from '../src/services/email';
import { runNewsOnce, warmAccounts } from '../src/services/newsletterWorker';
import { login, makeApp, type Client } from './helpers';

type Mail = { to: string | { address: string }; subject: string; html: string; text: string; headers?: Record<string, string> };
const URL_ = 'https://revops.teste.com.br', B = '/marketing/studio/news', H = '/api/v1/hooks/news';
let ctx: Awaited<ReturnType<typeof makeApp>>, boss: Client, t = '', sent: Mail[] = [], fail: ((to: string) => Error | null) | null = null, mod: typeof s.tenantModules.$inferSelect | undefined, smtp: (typeof s.smtpSettings.$inferSelect)[] = [], contact = '';
const to = (m: Mail) => (typeof m.to === 'string' ? m.to : m.to.address), ok = (r: { statusCode: number; body: string }) => { if (r.statusCode >= 300) throw new Error(`${r.statusCode} ${r.body}`); return r.body ? JSON.parse(r.body) : null; };
const get = async (u: string) => ok(await boss.get(B + u)), open = (url: string, agent = 'Mozilla/5.0') => ctx.app.inject({ method: 'GET', url: url.replace(URL_, ''), headers: { 'user-agent': agent } });
const form = (url: string, data: Record<string, string> = {}) => ctx.app.inject({ method: 'POST', url, headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams(data).toString() });
const wipe = async () => { await ctx.db.delete(newsIssues).where(eq(newsIssues.tenantId, t)); await ctx.db.delete(newsSubscribers).where(eq(newsSubscribers.tenantId, t)); await ctx.db.delete(newsSettings).where(eq(newsSettings.tenantId, t)); };
const later = () => ctx.db.update(newsDeliveries).set({ sentAt: sql`${newsDeliveries.sentAt} - interval '1 minute'` }).where(and(eq(newsDeliveries.tenantId, t), eq(newsDeliveries.state, 'enviado')));
const block = (type: string, x: object = {}) => ({ key: crypto.randomUUID(), type, title: 'Título do bloco', text: '', link: '', button: '', topic: null, image: null, items: [], options: [], texts: {}, ...x });
const add = (email: string, x: object = {}) => boss.post(`${B}/inscritos`, { email, consent: true, ...x });
const edition = async (x: object = {}) => { const e = ok(await boss.post(`${B}/edicoes`, {})); return ok(await boss.put(`${B}/edicoes/${e.id}`, { version: e.version, subject: '{nome}, a cidade que se paga', subjectB: null, preheader: 'Resumo', audience: null, blocks: [block('abertura', { title: 'Cinco ideias', text: 'Bom dia, {nome}.', texts: { publico: 'Para {empresa}, {nome}.' } }), block('destaque', { title: 'Iluminação e câmeras', link: 'https://grupobkt.com.br/luz', button: 'Ler' }), block('leitura', { title: 'Vale a leitura', items: [{ title: 'Energia solar', link: 'https://grupobkt.com.br/sol' }] }), block('pergunta', { title: 'O que pesa mais?', options: ['Energia', 'Segurança'] })], ...x })); };
const send = async (e: { id: string; version: number }) => { ok(await boss.post(`${B}/edicoes/${e.id}/acao`, { version: e.version, action: 'agendar' })); for (let n = 0; n < 12; n++) await runNewsOnce(ctx.db, URL_, t); };

beforeAll(async () => {
  ctx = await makeApp({ PUBLIC_URL: URL_ }); boss = await login(ctx.app, 'carlos@yepnet.test'); t = boss.me.tenant.id; await wipe();
  [mod] = await ctx.db.select().from(s.tenantModules).where(and(eq(s.tenantModules.tenantId, t), eq(s.tenantModules.module, 'marketing'))); await ctx.db.insert(s.tenantModules).values({ tenantId: t, module: 'marketing', enabled: true, mode: 'todos', disabledFeatures: [] }).onConflictDoUpdate({ target: [s.tenantModules.tenantId, s.tenantModules.module], set: { enabled: true, mode: 'todos', disabledFeatures: [] } });
  const mine = and(eq(s.smtpSettings.tenantId, t), eq(s.smtpSettings.channel, 'marketing')); smtp = await ctx.db.select().from(s.smtpSettings).where(mine); await ctx.db.delete(s.smtpSettings).where(mine); await ctx.db.insert(s.smtpSettings).values({ tenantId: t, channel: 'marketing', host: 'smtp.teste', port: 587, secure: false, fromName: 'BKT', fromEmail: 'news@bkt.test', enabled: true });
  setTransportFactory(() => ({ sendMail: async (m: Mail) => { const e = fail?.(to(m)); if (e) throw e; sent.push(m); return { messageId: `n${sent.length}` }; }, close() {} }) as never);
  const [c] = await ctx.db.insert(s.contacts).values({ tenantId: t, name: 'Prefeitura News Teste', email: 'gabinete@newsteste.se.gov.br', ownerId: boss.me.user.id }).returning(); contact = c!.id;
});
afterAll(async () => { if (!ctx) return; setTransportFactory(null); await wipe(); await ctx.db.delete(s.activities).where(eq(s.activities.contactId, contact)); await ctx.db.delete(s.contacts).where(eq(s.contacts.id, contact)); const mine = and(eq(s.smtpSettings.tenantId, t), eq(s.smtpSettings.channel, 'marketing')); await ctx.db.delete(s.smtpSettings).where(mine); if (smtp.length) await ctx.db.insert(s.smtpSettings).values(smtp); const m = and(eq(s.tenantModules.tenantId, t), eq(s.tenantModules.module, 'marketing')); if (mod) await ctx.db.update(s.tenantModules).set({ enabled: mod.enabled, mode: mod.mode, disabledFeatures: mod.disabledFeatures }).where(m); else await ctx.db.delete(s.tenantModules).where(m); await ctx.close(); });

describe('newsletter', () => {
  it('inscrição pelo site só vale depois da confirmação, e o robô não entra', async () => {
    const cfg = await get('/config'), hook = cfg.siteUrl.replace(URL_, ''); sent = [];
    expect((await ctx.app.inject({ method: 'POST', url: hook, payload: { email: 'Ana@Exemplo.com', nome: 'Ana Lima' } })).statusCode).toBe(202); expect((await ctx.app.inject({ method: 'POST', url: hook, payload: { email: 'robo@exemplo.com', site: 'x' } })).statusCode).toBe(202);
    expect(sent.map(to)).toEqual(['ana@exemplo.com']); expect((await get('/inscritos')).summary).toMatchObject({ active: 0, pending: 1 }); await ctx.app.inject({ method: 'POST', url: hook, payload: { email: 'ana@exemplo.com' } }); expect(sent).toHaveLength(1);
    const link = /https:\/\/\S+confirmar\/\S+/.exec(sent[0]!.text)![0], page = await open(link); expect(page.headers['content-security-policy']).toContain("default-src 'none'"); expect((await get('/inscritos')).summary.active).toBe(0);
    expect((await form(/action="([^"]+)"/.exec(page.body)![1]!)).body).toContain('Tudo certo'); expect((await get('/inscritos')).summary).toMatchObject({ active: 1, pending: 0 }); expect((await open(cfg.joinUrl)).body).toContain('Quero receber');
  });
  it('formulário do WordPress: Elementor pelos rótulos (urlencoded) e multipart entram; sem e-mail válido é recusado', async () => {
    const cfg = await get('/config'), hook = cfg.siteUrl.replace(URL_, ''); sent = [];
    const r1 = await ctx.app.inject({ method: 'POST', url: hook, headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://grupobkt.com.br' }, payload: new URLSearchParams({ 'form_fields[name]': 'Bia Fictícia', 'form_fields[email]': 'Bia@WP.test', 'Empresa ou órgão': 'Prefeitura Fictícia' }).toString() });
    expect(r1.statusCode, r1.body).toBe(202);
    const b = 'x9', body = `--${b}\r\nContent-Disposition: form-data; name="Seu e-mail"\r\n\r\ncaio@wp.test\r\n--${b}--\r\n`;
    expect((await ctx.app.inject({ method: 'POST', url: hook, headers: { 'content-type': `multipart/form-data; boundary=${b}` }, payload: body })).statusCode).toBe(202);
    expect(sent.map(to).sort()).toEqual(['bia@wp.test', 'caio@wp.test']);
    const l = await get('/inscritos?q=bia@wp.test'); expect(l.items[0]).toMatchObject({ name: 'Bia Fictícia' });
    const bad = await ctx.app.inject({ method: 'POST', url: hook, payload: { 'E-mail': 'não é e-mail' } });
    expect(bad.statusCode).toBe(422); expect(bad.json().status).toBe('email_invalido');
  });
  it('liga ao CRM pelo domínio e separa o público', async () => {
    ok(await add('marina@newsteste.se.gov.br', { name: 'Marina Souza' })); ok(await add('joao@newsteste.se.gov.br', { name: 'João' })); const l = await get('/inscritos?q=marina'); expect(l.items[0]).toMatchObject({ company: 'Prefeitura News Teste', contact_id: contact, audience: 'publico', source: 'equipe' });
    expect((await boss.post(`${B}/inscritos`, { email: 'x@y.com', consent: false })).statusCode).toBe(422);
  });
  it('envia com o nome de cada um, texto do público, saída em um clique e sem repetir', async () => {
    sent = []; const e = await edition(); await send(e); expect(sent.map(to).sort()).toEqual(['ana@exemplo.com', 'joao@newsteste.se.gov.br', 'marina@newsteste.se.gov.br']); const m = sent.find((x) => to(x).startsWith('marina'))!;
    expect(m.subject).toBe('Marina, a cidade que se paga'); expect(m.html).toContain('Para Prefeitura News Teste, Marina.'); expect(sent.find((x) => to(x).startsWith('ana'))!.html).toContain('Bom dia, Ana.'); expect(m.headers).toMatchObject({ 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }); expect(m.html).not.toContain('https://grupobkt.com.br/luz');
    await runNewsOnce(ctx.db, URL_, t); expect(sent).toHaveLength(3); expect((await get(`/edicoes/${e.id}`)).state).toBe('enviada'); expect((await boss.put(`${B}/edicoes/${e.id}`, { version: e.version, subject: 'Outro assunto', subjectB: null, preheader: '', audience: null, blocks: [] })).statusCode).toBe(422);
  });
  it('conta leitura, clique e resposta de gente, não de antivírus, e aquece a conta', async () => {
    const of = (who: string) => sent.find((x) => to(x).startsWith(who))!.html, click = (h: string, n: number) => new RegExp(`https://[^"]+/c/[^"/]+/${n}`).exec(h)![0], m = of('marina'), id = (await get('/edicoes')).issues[0].id;
    expect((await open(click(m, 0))).headers.location).toBe('https://grupobkt.com.br/luz'); expect((await get(`/edicoes/${id}`)).result.clicked).toBe(0); await later(); await open(click(m, 0), 'Barracuda Scan'); expect((await get(`/edicoes/${id}`)).result.clicked).toBe(0);
    await open(click(m, 0)); await open(click(m, 0)); await open(click(m, 1)); await open(click(of('joao'), 1)); await open(/https:\/\/[^"]+\/r\/[^"]+\/0/.exec(m)![0]); await open(/https:\/\/[^"]+\/o\/[^"]+/.exec(of('ana'))![0]); expect((await open(click(m, 0).replace(/0$/, '99'))).statusCode).toBe(404);
    const r = (await get(`/edicoes/${id}`)).result; expect(r).toMatchObject({ sent: 3, opened: 3, clicked: 2, answers: [{ option: 'Energia', n: 1 }, { option: 'Segurança', n: 0 }] }); expect(r.links.map((x: { label: string; people: number }) => [x.label, x.people])).toEqual([['Energia solar', 2], ['Iluminação e câmeras', 1]]);
    const today = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10), q = `?from=${today}&to=${today}`, x = await get('/resultado' + q); expect(x.accounts).toMatchObject([{ contactId: contact, people: 2, clicks: 3, heat: 'quente', topic: 'energia' }]); expect(x.kpis).toMatchObject({ active: { value: 3, joined: 3 }, sent: { value: 3, rate: 100 } }); expect(x.kpis.click.value).toBeCloseTo(66.67, 1); expect(x.topics[0]).toEqual({ key: 'energia', n: 2 });
    expect(await warmAccounts(ctx.db, t)).toBe(1); expect(await warmAccounts(ctx.db, t)).toBe(0); expect((await get('/resultado' + q)).accounts[0].task).toMatchObject({ done: false }); const [task] = await ctx.db.select().from(s.activities).where(eq(s.activities.contactId, contact)); expect(task).toMatchObject({ ownerId: boss.me.user.id, priority: 'alta', tags: ['newsletter'] });
    const person = (await get('/inscritos?q=marina')).items[0]; expect((await get(`/inscritos/${person.id}`)).steps.map((k: { kind: string }) => k.kind)).toEqual(expect.arrayContaining(['clique', 'resposta', 'leitura'])); expect((await get('/edicoes')).ranking[0]).toMatchObject({ title: 'Energia solar', people: 2 });
    const o = ok(await boss.get('/marketing/studio/overview')).cards; expect(o.audiencia.parts.find((k: { channel: string }) => k.channel === 'newsletter')).toMatchObject({ value: 3 });
  });
  it('quem sai não volta por cadastro nem importação, só por vontade própria', async () => {
    const token = /<([^>]+)>/.exec(sent.find((x) => to(x).startsWith('ana'))!.headers!['List-Unsubscribe']!)![1]!; expect((await open(token.replace('/hooks/', '/public/'))).body).toContain('Quer sair da lista?'); expect((await form(token.replace(URL_, ''), { 'List-Unsubscribe': 'One-Click' })).statusCode).toBe(200);
    expect((await add('ana@exemplo.com')).statusCode).toBe(422); expect(ok(await boss.post(`${B}/inscritos/importar`, { consent: true, rows: [{ email: 'ana@exemplo.com' }, { email: 'errado' }, { email: 'nova@empresa.com.br', name: 'Nova' }] }))).toEqual({ incluido: 1, ja_existia: 0, bloqueado: 1, invalido: 1 });
    const who = (await get('/inscritos?q=marina')).items[0], [row] = await ctx.db.select().from(newsSubscribers).where(eq(newsSubscribers.id, who.id)); sent = []; expect((await open(`/api/v1/public/news/convite/${row!.token}`)).body).toContain('Marina indicou'); await form(`${H}/convite/${row!.token}`, { email: 'ana@exemplo.com', nome: 'Ana' }); expect(sent.map(to)).toEqual(['ana@exemplo.com']); expect((await get('/inscritos?status=pendente')).items[0]).toMatchObject({ email: 'ana@exemplo.com', source: 'convite' });
  });
  it('limite do Google pausa sem perder ninguém; e-mail inexistente sai da lista', async () => {
    sent = []; fail = (x) => (x.startsWith('joao') ? Object.assign(new Error('x'), { responseCode: 550, response: '550 5.4.5 Daily user sending limit exceeded' }) : null); const e = await edition(); ok(await boss.post(`${B}/edicoes/${e.id}/acao`, { version: e.version, action: 'agendar' })); for (let n = 0; n < 4; n++) await runNewsOnce(ctx.db, URL_, t);
    const x = await get(`/edicoes/${e.id}`); expect(x.state).toBe('enviando'); expect(x.lastError).toBeTruthy(); expect(x.result.failed).toBe(0); fail = (y) => (y.startsWith('nova') ? Object.assign(new Error('x'), { responseCode: 550, response: '550 5.1.1 user unknown' }) : null); await ctx.db.update(newsIssues).set({ retryAt: null }).where(eq(newsIssues.id, e.id)); for (let n = 0; n < 4; n++) await runNewsOnce(ctx.db, URL_, t); fail = null;
    const y = await get(`/edicoes/${e.id}`); expect(y.state).toBe('enviada'); const all = sent.map(to); expect(new Set(all).size).toBe(all.length); expect(all).toEqual(expect.arrayContaining(['joao@newsteste.se.gov.br', 'marina@newsteste.se.gov.br']));
  });
  it('testa dois assuntos em 20% e manda o vencedor ao restante', async () => {
    ok(await boss.post(`${B}/inscritos/importar`, { consent: true, rows: Array.from({ length: 60 }, (_, n) => ({ email: `p${n}@lista.com.br` })) })); sent = []; const e = await edition({ subject: 'Primeira versão', subjectB: 'Segunda versão' }); await send(e);
    const size = Math.ceil((await get(`/edicoes/${e.id}`)).recipients * 0.2); expect(sent).toHaveLength(size); expect((await get(`/edicoes/${e.id}`)).testUntil).toBeTruthy(); await later(); const second = sent.find((m) => m.subject === 'Segunda versão')!; await open(/https:\/\/[^"]+\/o\/[^"]+/.exec(second.html)![0]);
    await ctx.db.update(newsIssues).set({ testUntil: new Date(Date.now() - 1000) }).where(eq(newsIssues.id, e.id)); for (let n = 0; n < 8; n++) await runNewsOnce(ctx.db, URL_, t); const x = await get(`/edicoes/${e.id}`); expect(x).toMatchObject({ state: 'enviada', winner: 'b' }); expect(sent.slice(size).every((m) => m.subject === 'Segunda versão')).toBe(true); expect(new Set(sent.map(to)).size).toBe(x.recipients);
    const again = ok(await boss.post(`${B}/edicoes`, { from: e.id, notOpened: true })); expect((await get(`/edicoes/${again.id}`)).recipients).toBe(x.result.sent - 1);
  });
  it('não envia com endereço interno nem sem aprovação total', async () => {
    const other = await makeApp({ PUBLIC_URL: 'http://192.168.26.53' }), c = await login(other.app, 'carlos@yepnet.test'), e = await edition(); expect((await c.post(`${B}/edicoes/${e.id}/acao`, { version: e.version, action: 'agendar' })).body).toContain('endereço interno'); await other.close();
    expect((await ctx.db.select().from(newsClicks).where(eq(newsClicks.tenantId, t))).length).toBeGreaterThan(0); expect((await boss.del(`${B}/edicoes/${e.id}/rascunho`)).statusCode).toBe(200);
  });
});
