import { and, asc, eq, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { fillNews, NEWS_AB_MIN, newsWinner } from '@isp/domain';
import type { DB } from '../db/client';
import { newsDeliveries as d, newsIssues as i, newsSettings, newsSubscribers as p } from '../db/newsletter';
import { openMail, smtpErrorText } from './email';
import { accountTask, hotAccounts, newsConfig, newToken, officialProfiles, publicReady, rematch } from './newsletter';
import { newsHtml, newsText } from './newsletterMail';

type Issue = typeof i.$inferSelect;
const BATCH = 15, TEST_HOURS = 2, hours = (n: number) => new Date(Date.now() + n * 3600_000);
export const newsDate = (v: Date) => v.toLocaleDateString('pt-BR', { timeZone: 'America/Maceio' });

/** Quem recebe: ativos do público escolhido, menos quem já abriu a edição original quando é um reenvio. */
export function recipients(x: Pick<Issue, 'tenantId' | 'audience' | 'notOpenedOf'>) {
  return and(eq(p.tenantId, x.tenantId), eq(p.status, 'ativo'), x.audience === 'abm' ? sql`exists (select 1 from abm_accounts a where a.contact_id = ${p.contactId} and a.tenant_id = ${x.tenantId} and a.status <> 'encerrada')` : x.audience ? eq(p.audience, x.audience) : undefined, x.notOpenedOf ? sql`exists (select 1 from mkt_news_deliveries o where o.issue_id = ${x.notOpenedOf} and o.subscriber_id = ${p.id} and o.state = 'enviado' and o.opened_at is null and o.clicked_at is null)` : undefined);
}
/** Monta a fila uma vez só. Com dois assuntos e lista suficiente, 20% testam e o resto espera o vencedor. */
async function begin(db: DB, x: Issue) {
  await db.transaction(async (tx) => {
    const [mine] = await tx.update(i).set({ state: 'enviando', startedAt: new Date(), lastError: null }).where(and(eq(i.id, x.id), eq(i.state, 'agendada'))).returning(); if (!mine) return;
    const people = await tx.select({ id: p.id }).from(p).where(recipients(x)).orderBy(sql`md5(${p.id}::text || ${x.id})`), test = !!x.subjectB && people.length >= NEWS_AB_MIN, sample = test ? Math.ceil(people.length * 0.2) : 0;
    const rows = people.map((u, n) => ({ tenantId: x.tenantId, issueId: x.id, subscriberId: u.id, token: newToken(), tested: n < sample, variant: (n < sample ? (n % 2 ? 'b' : 'a') : test ? null : 'a') as 'a' | 'b' | null }));
    for (let n = 0; n < rows.length; n += 500) await tx.insert(d).values(rows.slice(n, n + 500)).onConflictDoNothing();
    if (!rows.length) await tx.update(i).set({ state: 'cancelada', lastError: 'Ninguém na lista para este público.' }).where(eq(i.id, x.id));
  });
}
/** Depois de duas horas do último teste enviado, a versão mais aberta segue para o restante. */
async function decide(db: DB, x: Issue): Promise<boolean> {
  const list = await db.select({ variant: d.variant, state: d.state, opened: d.openedAt, clicked: d.clickedAt }).from(d).where(and(eq(d.issueId, x.id), eq(d.tested, true))); if (!list.length || x.winner) return true;
  if (list.some((r) => r.state === 'fila' || r.state === 'enviando')) return true;
  if (!x.testUntil) { await db.update(i).set({ testUntil: hours(TEST_HOURS) }).where(eq(i.id, x.id)); return false; } if (x.testUntil > new Date()) return false;
  const of = (v: 'a' | 'b') => { const l = list.filter((r) => r.variant === v && r.state === 'enviado'); return { sent: l.length, opens: l.filter((r) => r.opened || r.clicked).length, clicks: l.filter((r) => r.clicked).length }; }, winner = newsWinner(of('a'), of('b'));
  await db.transaction(async (tx) => { await tx.update(i).set({ winner }).where(eq(i.id, x.id)); await tx.update(d).set({ variant: winner }).where(and(eq(d.issueId, x.id), isNull(d.variant))); }); return true;
}
const code = (e: unknown) => (e as { responseCode?: number }).responseCode ?? 0, message = (e: unknown) => String((e as { response?: string; message?: string }).response ?? (e as Error).message ?? '');
async function deliver(db: DB, x: Issue, publicUrl: string) {
  const cfg = await newsConfig(db, x.tenantId), [{ n: used } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(d).where(and(eq(d.tenantId, x.tenantId), sql`${d.sentAt} > now() - interval '24 hours'`)), room = Math.min(BATCH, cfg.dailyLimit - used);
  if (room <= 0) { await db.update(i).set({ retryAt: hours(0.5), lastError: `Limite de ${cfg.dailyLimit} e-mails em 24 horas atingido. O envio continua sozinho.` }).where(eq(i.id, x.id)); return; }
  const queue = await db.select({ id: d.id }).from(d).where(and(eq(d.issueId, x.id), eq(d.state, 'fila'), isNotNull(d.variant))).orderBy(asc(d.tested), asc(d.id)).limit(room); if (!queue.length) return;
  const mail = await openMail(db, x.tenantId, 'marketing'); if (!mail.ok) { await db.update(i).set({ retryAt: hours(0.25), lastError: mail.error }).where(eq(i.id, x.id)); return; }
  const profiles = await officialProfiles(db, x.tenantId), base = publicUrl.replace(/\/$/, ''); let trouble = '';
  try {
    for (const q of queue) {
      const [one] = await db.update(d).set({ state: 'enviando', claimedAt: new Date(), attempts: sql`${d.attempts} + 1` }).where(and(eq(d.id, q.id), eq(d.state, 'fila'))).returning(); if (!one) continue;
      const [who] = await db.select().from(p).where(eq(p.id, one.subscriberId)); if (!who || who.status !== 'ativo') { await db.update(d).set({ state: 'ignorado', error: 'Saiu da lista antes do envio.' }).where(eq(d.id, one.id)); continue; }
      const subject = one.variant === 'b' && x.subjectB ? x.subjectB : x.subject, ctx = { origin: base, issueId: x.id, number: x.number, date: newsDate(x.sendAt ?? new Date()), subject, preheader: x.preheader, blocks: x.blocks, reader: { token: one.token, name: who.name, company: who.company, audience: who.audience }, profiles };
      try {
        await mail.transport.sendMail({ from: mail.from, replyTo: mail.replyTo, to: who.name ? { name: who.name, address: who.email } : who.email, subject: fillNews(subject, who).replace(/[\r\n]+/g, ' ').slice(0, 250), html: newsHtml(ctx), text: newsText(ctx), headers: { 'List-Unsubscribe': `<${base}/api/v1/hooks/news/sair/${one.token}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', 'List-Id': `Newsletter BKT <newsletter.${mail.from.address.split('@')[1]}>`, Precedence: 'bulk', 'X-Auto-Response-Suppress': 'All' } });
        await db.update(d).set({ state: 'enviado', sentAt: new Date(), error: null }).where(eq(d.id, one.id));
      } catch (e) {
        const c = code(e), m = message(e), account = c === 0 || c === 421 || c === 454 || (c >= 530 && c <= 538) || /5\.4\.5|4\.7\.|5\.7\.|sending limit|rate limit|too many/i.test(m);
        // Problema da conta ou do servidor: ninguém é marcado como inválido, e o envio espera.
        if (account) { trouble = smtpErrorText(m).slice(0, 300); await db.update(d).set({ state: one.attempts >= 6 ? 'falhou' : 'fila', error: trouble }).where(eq(d.id, one.id)); await db.update(i).set({ retryAt: hours(/5\.4\.5|limit/i.test(m) ? 2 : 0.25), lastError: trouble }).where(eq(i.id, x.id)); break; }
        const gone = c >= 550 && /5\.1\.|user unknown|does not exist|no such user|not found/i.test(m), again = c < 500 && one.attempts < 3;
        await db.update(d).set({ state: again ? 'fila' : 'falhou', error: m.slice(0, 300) }).where(eq(d.id, one.id)); if (gone) await db.update(p).set({ status: 'devolvido', leftAt: new Date() }).where(eq(p.id, who.id));
      }
    }
  } finally { mail.transport.close?.(); }
  if (!trouble && (x.lastError || x.retryAt)) await db.update(i).set({ lastError: null, retryAt: null }).where(eq(i.id, x.id));
}
export async function runNewsOnce(db: DB, publicUrl: string, tenantId?: string) {
  const now = new Date(), mine = tenantId ? eq(i.tenantId, tenantId) : undefined;
  // Processo interrompido no meio de um envio: não dá para saber se saiu, então não repete.
  await db.update(d).set({ state: 'falhou', error: 'Envio interrompido. Não foi repetido para não mandar duas vezes.' }).where(and(eq(d.state, 'enviando'), lt(d.claimedAt, new Date(Date.now() - 10 * 60_000)), tenantId ? eq(d.tenantId, tenantId) : undefined));
  if (!publicReady(publicUrl)) return; for (const x of await db.select().from(i).where(and(mine, eq(i.state, 'agendada'), lte(i.sendAt, now)))) await begin(db, x);
  for (const x of await db.select().from(i).where(and(mine, eq(i.state, 'enviando'), or(isNull(i.retryAt), lte(i.retryAt, now)))).orderBy(asc(i.startedAt))) {
    if (!(await decide(db, x))) continue; await deliver(db, x, publicUrl);
    const [left] = await db.select({ id: d.id }).from(d).where(and(eq(d.issueId, x.id), inArray(d.state, ['fila', 'enviando']))).limit(1); if (!left) await db.update(i).set({ state: 'enviada', sentAt: new Date(), lastError: null, retryAt: null }).where(and(eq(i.id, x.id), eq(i.state, 'enviando')));
  }
}
/** Conta quente vira tarefa do responsável, uma por conta a cada 30 dias. */
export async function warmAccounts(db: DB, tenantId: string) { const day = (n: number) => new Date(Date.now() - n * 86400_000 - 3 * 3600_000).toISOString().slice(0, 10); let n = 0; for (const h of await hotAccounts(db, tenantId, { from: day(30), to: day(0) })) if (h.heat === 'quente' && !h.task && h.ownerId && (await accountTask(db, tenantId, h, null))) n++; return n; }
export function startNewsWorker(db: DB, log: { error: (o: object, m: string) => void }, publicUrl: string) {
  let busy = false, turn = 0; const tick = async () => { if (busy) return; busy = true; try { await runNewsOnce(db, publicUrl); if (turn++ % 30 === 0) for (const t of await db.select().from(newsSettings)) { try { if (turn % 1080 === 1) await rematch(db, t.tenantId); if (t.autoTasks) await warmAccounts(db, t.tenantId); } catch { log.error({ tenantId: t.tenantId }, 'newsletter accounts failed'); } } } catch (e) { log.error({ err: (e as Error).message?.slice(0, 200) }, 'newsletter worker failed'); } finally { busy = false; } };
  const timer = setInterval(() => void tick(), 20_000); timer.unref(); void tick(); return () => clearInterval(timer);
}
