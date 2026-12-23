import { randomBytes } from 'node:crypto';
import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { FREE_MAIL, mailDomain, newsAudience, newsHeat, NEWS_SOURCES, NEWS_TOPICS, type NewsAudience, type NewsSource, type NewsTopic } from '@isp/domain';
import type { DB, DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { digitalEntities, digitalProfiles } from '../db/marketingRegistry';
import { metaContent } from '../db/marketingSocial';
import { studioEntries } from '../db/marketingStudio';
import { newsDeliveries as d, newsSettings, newsSubscribers as p } from '../db/newsletter';
import { repHits, repMentions } from '../db/reputation';
import { sendEmail } from './email';
import { marketingDigital } from './digitalMarketing';
import { NEWS_PUBLIC } from './newsletterMail';

export const TZ = 'America/Maceio';
export const newToken = () => randomBytes(24).toString('base64url');
export async function newsConfig(db: DbOrTx, tenantId: string) {
  const [row] = await db.select().from(newsSettings).where(eq(newsSettings.tenantId, tenantId)); if (row) return row;
  await db.insert(newsSettings).values({ tenantId, siteToken: newToken() }).onConflictDoNothing(); return (await db.select().from(newsSettings).where(eq(newsSettings.tenantId, tenantId)))[0]!;
}
/** O e-mail sai com links e imagens deste endereço: na rede interna ninguém de fora conseguiria abrir. */
export function publicReady(url: string) { try { const u = new URL(url); return u.protocol === 'https:' && !/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname) && u.hostname.includes('.') && !/^[\d.]+$/.test(u.hostname); } catch { return false; } }

/** Liga a pessoa à conta do CRM: pelo e-mail dela ou, se o domínio for de uma organização só, pelo domínio. */
export async function matchContact(db: DbOrTx, tenantId: string, email: string): Promise<{ id: string; name: string; nature: string | null } | null> {
  const one = async (where: ReturnType<typeof sql>) => { const r = (await db.execute(sql`select distinct c.id, c.name, c.nature from contacts c left join account_stakeholders a on a.contact_id = c.id and a.active left join people pe on pe.id = a.person_id where c.tenant_id = ${tenantId} and c.deleted_at is null and ${where} limit 2`)).rows as { id: string; name: string; nature: string | null }[]; return r.length === 1 ? r[0]! : null; };
  const direct = await one(sql`(lower(c.email) = ${email} or lower(pe.email) = ${email})`); if (direct) return direct;
  const domain = mailDomain(email); return !domain || FREE_MAIL.has(domain) ? null : one(sql`(split_part(lower(c.email), '@', 2) = ${domain} or split_part(lower(pe.email), '@', 2) = ${domain})`);
}

type Join = { email: string; name?: string | null; company?: string | null; role?: string | null; audience?: NewsAudience; source: NewsSource; note: string; invitedBy?: string | null; actorId?: string | null; confirmed: boolean };
/** Inclui ou reativa. Quem saiu da lista só volta por vontade própria, nunca por importação ou cadastro da equipe. */
export async function subscribe(db: DbOrTx, tenantId: string, x: Join) {
  const email = x.email.trim().toLowerCase(), own = x.source === 'site' || x.source === 'bio' || x.source === 'convite', [old] = await db.select().from(p).where(and(eq(p.tenantId, tenantId), eq(p.email, email))).for('update');
  const now = new Date(), clean = (v?: string | null) => v?.trim() || null;
  if (old) {
    const fill = { name: old.name ?? clean(x.name), company: old.company ?? clean(x.company), role: old.role ?? clean(x.role) };
    if (old.status === 'ativo' || (!own && old.status !== 'pendente')) { if (fill.name !== old.name || fill.company !== old.company || fill.role !== old.role) await db.update(p).set(fill).where(eq(p.id, old.id)); return { row: { ...old, ...fill }, result: old.status === 'ativo' ? 'ja_existia' as const : 'bloqueado' as const }; }
    const status = x.confirmed ? 'ativo' as const : 'pendente' as const, [row] = await db.update(p).set({ ...fill, status, source: x.source, consentNote: x.note, leftAt: null, joinedAt: x.confirmed ? now : null, ...(old.status === 'pendente' ? {} : { confirmSentAt: null }) }).where(eq(p.id, old.id)).returning(); return { row: row!, result: 'incluido' as const };
  }
  const contact = await matchContact(db, tenantId, email), [row] = await db.insert(p).values({ tenantId, email, name: clean(x.name), company: clean(x.company) ?? contact?.name ?? null, role: clean(x.role), audience: x.audience ?? newsAudience(email, contact?.nature), source: x.source, status: x.confirmed ? 'ativo' : 'pendente', token: newToken(), invitedBy: x.invitedBy ?? null, contactId: contact?.id ?? null, consentNote: x.note, joinedAt: x.confirmed ? now : null, createdBy: x.actorId ?? null }).onConflictDoNothing().returning();
  return row ? { row, result: 'incluido' as const } : { row: (await db.select().from(p).where(and(eq(p.tenantId, tenantId), eq(p.email, email))))[0]!, result: 'ja_existia' as const };
}
/** Inscrição feita pela própria pessoa. A resposta é sempre a mesma, para ninguém descobrir quem está na lista. */
export async function joinPublic(db: DB, publicUrl: string, tenantId: string, x: Omit<Join, 'confirmed'>) {
  const cfg = await newsConfig(db, tenantId), { row } = await db.transaction((tx) => subscribe(tx, tenantId, { ...x, confirmed: !cfg.confirm }));
  if (row.status !== 'pendente' || (row.confirmSentAt && Date.now() - row.confirmSentAt.getTime() < 12 * 3600_000)) return row;
  await db.update(p).set({ confirmSentAt: new Date() }).where(eq(p.id, row.id));
  const href = publicUrl.replace(/\/$/, '') + `${NEWS_PUBLIC}/confirmar/${row.token}`, r = await sendEmail(db, { tenantId, kind: 'mkt_newsletter', channel: 'marketing', to: row.email, subject: 'Confirme sua inscrição na newsletter da BKT', text: `Falta um passo para receber a newsletter da BKT. Confirme em: ${href}`, brand: { audience: 'externo', module: 'Newsletter', title: 'Falta só confirmar', cta: { label: 'Confirmar inscrição', href }, footer: 'Se não foi você, ignore este e-mail. Sem a confirmação, nada será enviado.' } });
  if (!r.ok) await db.update(p).set({ confirmSentAt: null }).where(eq(p.id, row.id)); return row;
}
export async function leave(db: DB, token: string) {
  // O link do e-mail traz o código do envio; o da confirmação traz o da pessoa.
  const [sent] = await db.select({ id: d.id, person: d.subscriberId }).from(d).where(eq(d.token, token)), [who] = await db.select().from(p).where(sent ? eq(p.id, sent.person) : eq(p.token, token)); if (!who) return null;
  if (who.status !== 'saiu') { await db.update(p).set({ status: 'saiu', leftAt: new Date() }).where(eq(p.id, who.id)); if (sent) await db.update(d).set({ leftAt: new Date() }).where(eq(d.id, sent.id)); } return who;
}

export async function officialProfiles(db: DbOrTx, tenantId: string) {
  const rows = await db.select({ channel: digitalProfiles.channel, link: digitalProfiles.profileUrl }).from(digitalProfiles).innerJoin(digitalEntities, eq(digitalEntities.id, digitalProfiles.entityId)).where(and(eq(digitalProfiles.tenantId, tenantId), eq(digitalProfiles.active, true), eq(digitalEntities.scope, 'proprio'), eq(digitalEntities.active, true))), order = ['instagram', 'linkedin', 'youtube', 'facebook', 'tiktok', 'spotify'];
  return order.flatMap((c) => { const r = rows.find((x) => x.channel === c && x.link.startsWith('https://')); return r ? [r] : []; });
}

/** O que já saiu no site, nas redes e na imprensa, pronto para entrar na edição. */
export async function newsMaterial(db: DB, tenantId: string) {
  const since = new Date(Date.now() - 60 * 86400_000), [site, editorial, meta, press] = await Promise.all([
    marketingDigital(db, tenantId).then((x) => (x.wordpress.status === 'ready' ? [...x.wordpress.posts.map((r) => ({ ...r, from: 'Site' })), ...x.wordpress.cases.map((r) => ({ ...r, from: 'Case' }))] : [])).catch(() => []),
    db.select({ title: studioEntries.title, link: studioEntries.link, on: studioEntries.publishedOn, channel: studioEntries.channel }).from(studioEntries).where(and(eq(studioEntries.tenantId, tenantId), eq(studioEntries.kind, 'editorial'), eq(studioEntries.state, 'publicado'), isNotNull(studioEntries.link))).orderBy(desc(studioEntries.publishedOn)).limit(15),
    db.select({ text: metaContent.text, link: metaContent.permalink, at: metaContent.publishedAt, channel: metaContent.channel }).from(metaContent).where(and(eq(metaContent.tenantId, tenantId), eq(metaContent.kind, 'post'), isNotNull(metaContent.permalink), sql`${metaContent.publishedAt} >= ${since.toISOString()}::timestamptz`)).orderBy(desc(metaContent.publishedAt)).limit(15),
    db.select({ title: repMentions.title, link: repMentions.url, at: repMentions.publishedAt, source: repMentions.sourceName }).from(repHits).innerJoin(repMentions, eq(repMentions.id, repHits.mentionId)).where(and(eq(repHits.tenantId, tenantId), eq(repHits.scope, 'proprio'), eq(repHits.lead, true), eq(repHits.sentiment, 'positivo'), inArray(repMentions.kind, ['imprensa', 'governo', 'setor']), isNotNull(repMentions.url), sql`${repMentions.publishedAt} >= ${since.toISOString()}::timestamptz`)).orderBy(desc(repMentions.publishedAt)).limit(10),
  ]);
  const NAME: Record<string, string> = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', spotify: 'Spotify', wordpress: 'Site' }, seen = new Set<string>(), day = (v: Date | string | null) => (v ? (typeof v === 'string' ? v : v.toISOString()).slice(0, 10) : null);
  return [...site.map((x) => ({ title: x.title, link: x.link, on: x.date, from: x.from })), ...editorial.map((x) => ({ title: x.title, link: x.link!, on: x.on, from: NAME[x.channel] ?? 'Calendário' })), ...meta.map((x) => ({ title: (x.text ?? '').split('\n')[0]!.trim().slice(0, 120) || `Publicação no ${NAME[x.channel]}`, link: x.link!, on: day(x.at), from: NAME[x.channel] ?? x.channel })), ...press.map((x) => ({ title: x.title, link: x.link!, on: day(x.at), from: x.source }))]
    .filter((x) => x.link.startsWith('https://') && !seen.has(x.link) && seen.add(x.link)).sort((a, b) => (b.on ?? '').localeCompare(a.on ?? '')).slice(0, 40);
}

// ------------------------------------------------------------------ números
type Range = { from: string; to: string };
const inside = (col: string, r: Range) => sql`${sql.raw(col)} >= ${r.from}::date::timestamp at time zone ${TZ} and ${sql.raw(col)} < (${r.to}::date + 1)::timestamp at time zone ${TZ}`;
const rowsOf = async <T>(db: DbOrTx, q: ReturnType<typeof sql>) => (await db.execute(q)).rows as T[];
const aud = (a?: string) => (a ? sql`and s.audience = ${a}` : sql``);
export async function newsTotals(db: DbOrTx, tenantId: string, r: Range, audience?: string) {
  const [x] = await rowsOf<{ sent: number; tried: number; opened: number; clicked: number; clicks: number; joined: number; gone: number; issues: number }>(db, sql`select
    (select count(*)::int from mkt_news_deliveries d join mkt_news_subscribers s on s.id = d.subscriber_id where d.tenant_id = ${tenantId} and d.state = 'enviado' and ${inside('d.sent_at', r)} ${aud(audience)}) sent,
    (select count(*)::int from mkt_news_deliveries d join mkt_news_subscribers s on s.id = d.subscriber_id where d.tenant_id = ${tenantId} and d.state in ('enviado','falhou') and ${inside('coalesce(d.sent_at, d.claimed_at)', r)} ${aud(audience)}) tried,
    (select count(*)::int from mkt_news_deliveries d join mkt_news_subscribers s on s.id = d.subscriber_id where d.tenant_id = ${tenantId} and d.state = 'enviado' and ${inside('d.sent_at', r)} and (d.opened_at is not null or d.clicked_at is not null) ${aud(audience)}) opened,
    (select count(*)::int from mkt_news_deliveries d join mkt_news_subscribers s on s.id = d.subscriber_id where d.tenant_id = ${tenantId} and d.state = 'enviado' and ${inside('d.sent_at', r)} and d.clicked_at is not null ${aud(audience)}) clicked,
    (select count(*)::int from mkt_news_clicks c join mkt_news_deliveries d on d.id = c.delivery_id join mkt_news_subscribers s on s.id = d.subscriber_id where c.tenant_id = ${tenantId} and ${inside('c.at', r)} ${aud(audience)}) clicks,
    (select count(*)::int from mkt_news_subscribers s where s.tenant_id = ${tenantId} and ${inside('s.joined_at', r)} ${aud(audience)}) joined,
    (select count(*)::int from mkt_news_subscribers s where s.tenant_id = ${tenantId} and s.joined_at is not null and ${inside('s.left_at', r)} ${aud(audience)}) gone,
    (select count(*)::int from mkt_news_issues i where i.tenant_id = ${tenantId} and i.state = 'enviada' and ${inside('i.sent_at', r)}) issues`);
  return x!;
}
/** Quantos estavam ativos no fim do dia informado. */
export async function newsActive(db: DbOrTx, tenantId: string, on: string, audience?: string) { return (await rowsOf<{ n: number }>(db, sql`select count(*)::int n from mkt_news_subscribers s where s.tenant_id = ${tenantId} and s.joined_at < (${on}::date + 1)::timestamp at time zone ${TZ} and (s.left_at is null or s.left_at >= (${on}::date + 1)::timestamp at time zone ${TZ}) and s.status <> 'pendente' ${aud(audience)}`))[0]!.n; }

export type HotAccount = { contactId: string; name: string; people: number; clicks: number; topic: NewsTopic; heat: 'quente' | 'aquecendo'; abm: boolean; client: boolean; ownerId: string | null; owner: string | null; task: { id: string; done: boolean } | null };
/** Contas cujas pessoas clicaram. Só clique conta: abertura pode ser feita sozinha pelo aplicativo de e-mail. */
export async function hotAccounts(db: DbOrTx, tenantId: string, r: Range, audience?: string): Promise<HotAccount[]> {
  const rows = await rowsOf<{ id: string; name: string; people: number; clicks: number; topic: NewsTopic; abm: boolean; client: boolean; owner_id: string | null; owner: string | null; task_id: string | null; task_done: boolean | null }>(db, sql`
    with k as (select s.contact_id, c.topic, s.id person from mkt_news_clicks c join mkt_news_deliveries d on d.id = c.delivery_id join mkt_news_subscribers s on s.id = d.subscriber_id where c.tenant_id = ${tenantId} and s.contact_id is not null and ${inside('c.at', r)} ${aud(audience)})
    select ct.id, ct.name, count(distinct k.person)::int people, count(*)::int clicks, mode() within group (order by k.topic) topic, a.id is not null abm, exists (select 1 from customers cu where cu.contact_id = ct.id and cu.lifecycle in ('ativo','em_implantacao','reativado','inadimplente','suspenso')) client,
      u.id owner_id, u.name owner, t.id task_id, t.completed_at is not null task_done
    from k join contacts ct on ct.id = k.contact_id and ct.deleted_at is null left join abm_accounts a on a.contact_id = ct.id and a.tenant_id = ${tenantId} and a.status <> 'encerrada' left join users u on u.id = coalesce(a.owner_id, ct.owner_id) and u.active
      left join lateral (select id, completed_at from activities t where t.contact_id = ct.id and t.deleted_at is null and 'newsletter' = any(t.tags) and t.created_at > now() - interval '30 days' order by t.created_at desc limit 1) t on true
    group by ct.id, ct.name, a.id, u.id, u.name, t.id, t.completed_at order by clicks desc, people desc limit 100`);
  return rows.flatMap((x) => { const heat = newsHeat(x.clicks, x.people); return heat ? [{ contactId: x.id, name: x.name, people: x.people, clicks: x.clicks, topic: x.topic, heat, abm: x.abm, client: x.client, ownerId: x.owner_id, owner: x.owner, task: x.task_id ? { id: x.task_id, done: !!x.task_done } : null }] : []; });
}
export async function accountTask(db: DbOrTx, tenantId: string, h: HotAccount, actorId: string | null) {
  if (h.task && !h.task.done) return h.task.id; if (!h.ownerId) return null;
  const [t] = await db.insert(s.activities).values({ tenantId, type: 'tarefa', title: `Falar com ${h.name}: interesse em ${NEWS_TOPICS[h.topic]}`.slice(0, 200), notes: `${h.people === 1 ? 'Uma pessoa desta conta clicou' : `${h.people} pessoas desta conta clicaram`} em conteúdos da newsletter nos últimos 30 dias (${h.clicks} ${h.clicks === 1 ? 'clique' : 'cliques'}). Assunto que mais chamou atenção: ${NEWS_TOPICS[h.topic]}.`, dueAt: new Date(Date.now() + 86400_000), priority: h.heat === 'quente' ? 'alta' : 'media', ownerId: h.ownerId, contactId: h.contactId, tags: ['newsletter'], createdBy: actorId }).returning({ id: s.activities.id }); return t!.id;
}

const plus = (v: string, n: number) => new Date(Date.parse(v + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
export async function newsResults(db: DB, tenantId: string, r: Range, audience?: string) {
  const days = Math.round((Date.parse(r.to) - Date.parse(r.from)) / 86400_000) + 1, before = { from: plus(r.from, -days), to: plus(r.from, -1) }, by = aud(audience);
  const [now, old, active, was, hot, oldHot, growth, sources, topics, hours, abm] = await Promise.all([
    newsTotals(db, tenantId, r, audience), newsTotals(db, tenantId, before, audience), newsActive(db, tenantId, r.to, audience), newsActive(db, tenantId, before.to, audience), hotAccounts(db, tenantId, r, audience), readingAbm(db, tenantId, before, audience),
    rowsOf<{ month: string; n: number }>(db, sql`select to_char(m, 'YYYY-MM-DD') as month, (select count(*)::int from mkt_news_subscribers s where s.tenant_id = ${tenantId} and s.status <> 'pendente' and s.joined_at < (m + interval '1 month') at time zone ${TZ} and (s.left_at is null or s.left_at >= (m + interval '1 month') at time zone ${TZ}) ${by}) n from generate_series(date_trunc('month', ${r.to}::date::timestamp) - interval '11 months', date_trunc('month', ${r.to}::date::timestamp), interval '1 month') m order by m`),
    rowsOf<{ key: keyof typeof NEWS_SOURCES; n: number }>(db, sql`select s.source as key, count(*)::int n from mkt_news_subscribers s where s.tenant_id = ${tenantId} and ${inside('s.joined_at', r)} ${by} group by 1 order by 2 desc`),
    rowsOf<{ key: NewsTopic; n: number }>(db, sql`select c.topic as key, count(*)::int n from mkt_news_clicks c join mkt_news_deliveries d on d.id = c.delivery_id join mkt_news_subscribers s on s.id = d.subscriber_id where c.tenant_id = ${tenantId} and ${inside('c.at', r)} ${by} group by 1 order by 2 desc`),
    rowsOf<{ dow: number; hour: number; n: number }>(db, sql`select extract(isodow from x.at at time zone ${TZ})::int dow, extract(hour from x.at at time zone ${TZ})::int as hour, count(*)::int n from (select coalesce(d.clicked_at, d.opened_at) at, d.subscriber_id from mkt_news_deliveries d where d.tenant_id = ${tenantId} and coalesce(d.clicked_at, d.opened_at) > now() - interval '180 days') x join mkt_news_subscribers s on s.id = x.subscriber_id where true ${by} group by 1, 2`),
    readingAbm(db, tenantId, r, audience),
  ]);
  const best = [...hours].sort((a, b) => b.n - a.n)[0], total = hours.reduce((n, x) => n + x.n, 0), pct = (a: number, b: number) => (b ? (100 * a) / b : null);
  return { from: r.from, to: r.to, kpis: { active: { value: active, joined: now.joined, gone: now.gone, previous: was }, sent: { value: now.sent, rate: pct(now.sent, now.tried) }, open: { value: pct(now.opened, now.sent), previous: pct(old.opened, old.sent) }, click: { value: pct(now.clicked, now.sent), previous: pct(old.clicked, old.sent) }, abm: { value: abm.reading, previous: oldHot.reading, total: abm.total } }, accounts: hot.slice(0, 12), growth, sources, topics, hours, best: best && total >= 30 ? { dow: best.dow, hour: best.hour } : null };
}
async function readingAbm(db: DbOrTx, tenantId: string, r: Range, audience?: string) { return (await rowsOf<{ reading: number; total: number }>(db, sql`select (select count(distinct a.id)::int from abm_accounts a join mkt_news_subscribers s on s.contact_id = a.contact_id join mkt_news_deliveries d on d.subscriber_id = s.id where a.tenant_id = ${tenantId} and a.status <> 'encerrada' and d.state = 'enviado' and ${inside('d.sent_at', r)} and (d.opened_at is not null or d.clicked_at is not null) ${aud(audience)}) reading, (select count(*)::int from abm_accounts a where a.tenant_id = ${tenantId} and a.status <> 'encerrada') total`))[0]!; }

/** Leitura de cada pessoa nas últimas edições enviadas para ela. Clube: interagiu nas 4 últimas. */
export const readingSql = sql`left join lateral (select count(*)::int got, count(*) filter (where x.opened_at is not null or x.clicked_at is not null)::int read, count(*) filter (where x.rn <= 5 and (x.opened_at is not null or x.clicked_at is not null))::int recent, count(*) filter (where x.rn <= 4 and (x.opened_at is not null or x.clicked_at is not null))::int = 4 club, max(x.clicked_at) last_click, max(greatest(x.opened_at, x.clicked_at)) last_read, min(x.sent_at) first_sent from (select dd.*, row_number() over (order by dd.sent_at desc) rn from mkt_news_deliveries dd where dd.subscriber_id = s.id and dd.state = 'enviado') x) k on true`;
/** Sumido: recebe há mais de 90 dias e não abre nem clica nesse tempo. */
export const missingSql = sql`(s.status = 'ativo' and k.first_sent < now() - interval '90 days' and coalesce(k.last_read, 'epoch') < now() - interval '90 days')`;
export async function rematch(db: DB, tenantId: string) { const list = await db.select({ id: p.id, email: p.email }).from(p).where(and(eq(p.tenantId, tenantId), isNull(p.contactId), inArray(p.status, ['ativo', 'pendente']))).limit(2000); for (const x of list) { const c = await matchContact(db, tenantId, x.email); if (c) await db.update(p).set({ contactId: c.id, company: sql`coalesce(${p.company}, ${c.name})` }).where(eq(p.id, x.id)); } }
