import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { classify, competitorGroup, excerptOf, isPending, LEXICON, matchGroup, needsContext, sameStory, STARTER_GROUPS, STARTER_SOURCES, titleKey, tokens, type Lexicon, type Match, type SourceKind, type TermGroup } from '@isp/domain';
import type { DB, DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { digitalEntities } from '../db/marketingRegistry';
import { metaContent, socialConnections } from '../db/marketingSocial';
import { repEvents, repGroups, repHits, repMentions, repSeen, repSettings, repSources, type Dropped } from '../db/reputation';
import { seoSites } from '../db/seo';
import { discoverFeed, FeedError, parseFeed, plainText, reader, type FeedItem } from './feedReader';
import { runAlerts, raiseForHit } from './reputationAlerts';
import { safeGet, UnsafeUrl, type Getter } from './safeFetch';

const HOLD = 30 * 60_000, PER_RUN = 40, SUMMARY = 500, bare = (h: string) => h.toLowerCase().replace(/^(www|m|amp)\./, '');
export const localDate = (d = new Date()) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
export type Settings = typeof repSettings.$inferSelect;
export async function settingsOf(db: DbOrTx, tenantId: string): Promise<Settings> { await db.insert(repSettings).values({ tenantId }).onConflictDoNothing(); return (await db.select().from(repSettings).where(eq(repSettings.tenantId, tenantId)))[0]!; }
export const lexiconOf = (x: Settings): Lexicon => ({ positive: [...LEXICON.positive, ...x.positive], negative: [...LEXICON.negative, ...x.negative], risk: [...LEXICON.risk, ...x.risk] });

/** Primeira vez: cria os grupos e as fontes já aprovados. Nunca mexe no que alguém já cadastrou. */
export async function seedReputation(db: DB, tenantId: string, userId: string | null = null): Promise<boolean> {
  await settingsOf(db, tenantId); return db.transaction(async (tx) => {
    const [first] = await tx.update(repSettings).set({ seededAt: new Date() }).where(and(eq(repSettings.tenantId, tenantId), isNull(repSettings.seededAt))).returning({ t: repSettings.tenantId }); if (!first) return false;
    if (!(await tx.$count(repGroups, eq(repGroups.tenantId, tenantId)))) await tx.insert(repGroups).values(STARTER_GROUPS.map((g) => ({ ...g, tenantId, createdBy: userId }))); if (!(await tx.$count(repSources, eq(repSources.tenantId, tenantId)))) await tx.insert(repSources).values(STARTER_SOURCES.map((x) => ({ tenantId, name: x.name, kind: x.kind, siteUrl: x.site, createdBy: userId }))); return true;
  });
}
export type Group = TermGroup & { priority: 'alta' | 'media' | 'baixa'; category: (typeof repGroups.$inferSelect)['category']; sourceKinds: SourceKind[] };
export const asGroup = (g: typeof repGroups.$inferSelect): Group => ({ id: g.id, name: g.name, brand: g.brand, scope: g.scope, main: g.main, variations: g.variations, context: g.context, excluded: g.excluded, strict: g.strict, priority: g.priority, category: g.category, sourceKinds: g.sourceKinds });
/** Grupos cadastrados mais os concorrentes ativos do cadastro que já existe. Um grupo próprio para o concorrente substitui o automático. */
export async function groupsOf(db: DbOrTx, tenantId: string): Promise<Group[]> {
  const rows = await db.select().from(repGroups).where(eq(repGroups.tenantId, tenantId)).orderBy(asc(repGroups.createdAt)), rivals = await db.select({ id: digitalEntities.id, name: digitalEntities.name }).from(digitalEntities).where(and(eq(digitalEntities.tenantId, tenantId), eq(digitalEntities.scope, 'concorrente'), eq(digitalEntities.active, true))).orderBy(digitalEntities.name), own = new Set(rows.flatMap((g) => (g.entityId ? [g.entityId] : [])));
  return [...rows.filter((g) => g.active).map(asGroup), ...rivals.filter((e) => !own.has(e.id)).map((e): Group => ({ ...competitorGroup(e), priority: 'media', category: null, sourceKinds: [] }))];
}
/** Sites da empresa e dos concorrentes falando de si mesmos não são menção de terceiros. */
async function ignoredHosts(db: DbOrTx, tenantId: string, set: Settings) {
  const own = await db.select({ h: seoSites.host }).from(seoSites).where(eq(seoSites.tenantId, tenantId)), sites = await db.select({ w: digitalEntities.website }).from(digitalEntities).where(eq(digitalEntities.tenantId, tenantId)), hosts = new Set([...own.map((x) => x.h), ...set.ignoredDomains].map(bare));
  for (const { w } of sites) if (w) try { const u = new URL(/^https?:/i.test(w) ? w : 'https://' + w); if (u.pathname === '/') hosts.add(bare(u.hostname)); } catch { /* site malformado no cadastro */ } return hosts;
}
const inHosts = (url: string, hosts: Set<string>) => { try { const h = bare(new URL(url).hostname); return [...hosts].some((x) => h === x || h.endsWith('.' + x)); } catch { return true; } };

type Found = { group: Group; terms: string[]; excerpt: string; title: Match[]; text: Match[] };
/** Procura todos os grupos num texto. Também usado no teste de um grupo antes de salvar. */
export function scan(item: { title: string; text: string }, kind: SourceKind, groups: Group[]): { found: Found[]; dropped: Dropped[]; head: number; ts: ReturnType<typeof tokens> } {
  const full = item.title + '.\n' + item.text, ts = tokens(full), head = tokens(item.title).length, found: Found[] = [], dropped: Dropped[] = [];
  for (const g of groups) { if (g.sourceKinds.length && !g.sourceKinds.includes(kind)) continue; const m = matchGroup(ts, g); if (m.dropped) dropped.push({ group: g.name, groupId: g.id, reason: m.dropped }); if (!m.hit) continue; const title = m.hit.filter((x) => x.index < head), text = m.hit.filter((x) => x.index >= head).map((x) => ({ ...x, index: x.index - head })), off = item.title.length + 2; found.push({ group: g, terms: [...new Set(m.hit.map((x) => x.term))], excerpt: text[0] ? excerptOf(item.text, ts.slice(head).map((k) => ({ ...k, at: k.at - off, end: k.end - off })), text[0]) : (item.text || item.title).slice(0, 280).replace(/\s+/g, ' '), title, text }); }
  return { found, dropped, head, ts };
}
type Item = { key: string; url: string | null; title: string; text: string; publishedAt: Date | null; force?: Group; label?: string };
type From = { id: string | null; name: string; kind: SourceKind };
const rank = ['critico', 'alto', 'medio', 'indeterminado', 'baixo', 'sem_risco'];
/** Grava a menção. A mesma página entra uma vez; a mesma notícia em outro portal entra como cópia e não soma de novo. */
export async function ingest(db: DB, tenantId: string, from: From, item: Item, groups: Group[], lex: Lexicon): Promise<{ hits: number; dropped: Dropped[] }> {
  const { found, dropped, head, ts } = scan(item, from.kind, groups); if (item.force && !found.some((f) => f.group.brand === item.force!.brand)) found.push({ group: item.force, terms: [], excerpt: item.text.slice(0, 280), title: [], text: [] }); if (!found.length) return { hits: 0, dropped };
  const day = localDate(item.publishedAt ?? new Date()), key = item.title === item.label ? [] : titleKey(item.title), whole = from.kind === 'instagram' || from.kind === 'facebook';
  const made = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'rep:' + tenantId}))`); const [old] = await tx.select().from(repMentions).where(and(eq(repMentions.tenantId, tenantId), eq(repMentions.urlKey, item.key))); let mention = old;
    if (!mention) { const id = randomUUID(), close = key.length ? (await tx.select({ clusterId: repMentions.clusterId, titleKey: repMentions.titleKey }).from(repMentions).where(and(eq(repMentions.tenantId, tenantId), sql`${repMentions.day} between ${day}::date - 5 and ${day}::date + 5`))).find((m) => sameStory(m.titleKey, key)) : undefined; [mention] = await tx.insert(repMentions).values({ id, tenantId, sourceId: from.id, sourceName: item.url && from.kind === 'busca' ? bare(new URL(item.url).hostname) : from.name, kind: from.kind, urlKey: item.key, url: item.url, title: item.title, titleKey: key, clusterId: close?.clusterId ?? id, day, publishedAt: item.publishedAt }).returning(); }
    const byBrand = new Map<string, Found>(); for (const f of found) { const b = byBrand.get(f.group.brand); if (b) { b.terms = [...new Set([...b.terms, ...f.terms])]; b.title.push(...f.title); b.text.push(...f.text); } else byBrand.set(f.group.brand, { ...f, title: [...f.title], text: [...f.text] }); }
    const out: { hit: typeof repHits.$inferSelect; isNew: boolean }[] = [];
    for (const f of byBrand.values()) {
      const g = f.group, r = classify({ title: item.title, text: item.text, titleTokens: whole ? [] : ts.slice(0, head), textTokens: ts.slice(head), matches: { title: f.title, text: f.text }, kind: from.kind, scope: g.scope, priority: g.priority, category: g.category, lexicon: lex, whole });
      const twin = (await tx.select({ hit: repHits }).from(repHits).innerJoin(repMentions, eq(repMentions.id, repHits.mentionId)).where(and(eq(repMentions.clusterId, mention!.clusterId), eq(repHits.brand, g.brand), eq(repHits.lead, true))).limit(1))[0]?.hit;
      const [hit] = await tx.insert(repHits).values({ tenantId, mentionId: mention!.id, brand: g.brand, scope: g.scope, groupName: g.name, terms: f.terms, excerpt: f.excerpt, lead: !twin, ...r, state: twin?.state === 'irrelevante' ? 'irrelevante' : isPending(r, g.scope) && !twin ? 'nova' : 'sem_acao' }).onConflictDoNothing().returning(); if (!hit) continue;
      // Cópia mais grave que a original eleva o aviso, em vez de sumir no agrupamento.
      if (twin && !twin.reviewedAt && twin.state !== 'irrelevante' && rank.indexOf(r.risk) < rank.indexOf(twin.risk)) await tx.update(repHits).set({ risk: r.risk, sentiment: r.sentiment, relevance: r.relevance, reasons: r.reasons, ...(twin.state === 'sem_acao' && isPending(r, g.scope) ? { state: 'nova' as const } : {}) }).where(eq(repHits.id, twin.id));
      if (!twin) await tx.insert(repEvents).values({ hitId: hit.id, text: 'Encontrada e classificada pelas regras' }); if (hit.state !== 'irrelevante') out.push({ hit: { ...hit, id: twin?.id ?? hit.id }, isNew: !twin });
    } return { mention: mention!, out };
  });
  // Matéria antiga lida na primeira coleta entra no histórico sem disparar aviso.
  if (made.mention.day >= localDate(new Date(Date.now() - 3 * 86400000))) for (const { hit } of made.out) await raiseForHit(db, hit, made.mention); return { hits: made.out.filter((x) => x.isNew).length, dropped };
}

type Source = typeof repSources.$inferSelect;
export type RepNet = { get: Getter; pauseMs?: number };
/** Lê uma fonte: acha o feed, descarta o que já foi visto, abre só o que é novo e guarda apenas o trecho em volta do termo. */
export async function readSource(db: DB, x: Source, net: RepNet = { get: safeGet }): Promise<{ read: number; hits: number }> {
  const r = reader(net.get, net.pauseMs); let { feedUrl, method } = x; if (!feedUrl) { if (!x.siteUrl) throw new FeedError('config', 'Informe o endereço do site ou do RSS.'); const d = await discoverFeed(r, x.siteUrl); feedUrl = d.url; method = d.method; await db.update(repSources).set({ feedUrl, method, etag: null, lastModified: null }).where(eq(repSources.id, x.id)); }
  const res = await r.open(feedUrl, { ...(x.etag ? { 'if-none-match': x.etag } : {}), ...(x.lastModified ? { 'if-modified-since': x.lastModified } : {}) }); if (res.status === 304) return { read: 0, hits: 0 };
  if (res.status >= 400) { if ((res.status === 404 || res.status === 410) && x.siteUrl) await db.update(repSources).set({ feedUrl: null, method: null, etag: null, lastModified: null }).where(eq(repSources.id, x.id)); throw new FeedError('fonte', res.status === 403 ? 'O site recusou a leitura automática.' : `A fonte respondeu com erro ${res.status}.`); }
  const feed = parseFeed(res.body, res.url); if (!feed.kind) throw new FeedError('config', 'O endereço não é um RSS válido.');
  const set = await settingsOf(db, x.tenantId), groups = await groupsOf(db, x.tenantId), lex = lexiconOf(set), hosts = await ignoredHosts(db, x.tenantId, set), limit = Date.now() - 365 * 86400000, items = feed.items.filter((i) => !inHosts(i.url, hosts) && (!i.publishedAt || i.publishedAt.getTime() > limit));
  const seen = new Set(items.length ? (await db.select({ k: repSeen.urlKey }).from(repSeen).where(and(eq(repSeen.tenantId, x.tenantId), inArray(repSeen.urlKey, items.map((i) => i.key))))).map((k) => k.k) : []), fresh = items.filter((i) => !seen.has(i.key)), now = fresh.slice(0, PER_RUN); let hits = 0;
  for (const i of now) { const text = i.text.length >= 1200 ? i.text : await article(r, i), out = await ingest(db, x.tenantId, x, { ...i, text }, groups, lex); hits += out.hits; await db.insert(repSeen).values({ tenantId: x.tenantId, urlKey: i.key, sourceId: x.id, title: i.title, text: (i.text || text).slice(0, SUMMARY), kind: x.kind, publishedAt: i.publishedAt, dropped: out.dropped }).onConflictDoNothing(); }
  const done = fresh.length <= PER_RUN; await db.update(repSources).set({ method: feed.kind, etag: done ? res.headers.etag ?? null : null, lastModified: done ? res.headers['last-modified'] ?? null : null }).where(eq(repSources.id, x.id)); return { read: now.length, hits };
}
/** Abre a matéria respeitando o robots.txt. Sem acesso, vale o resumo que a própria fonte publicou. */
async function article(r: ReturnType<typeof reader>, i: FeedItem) { try { if (!(await r.allowed(i.url))) return i.text; await r.wait(); const x = await r.open(i.url); if (x.status !== 200 || !/html/i.test(x.headers['content-type'] ?? 'html')) return i.text; const t = plainText(x.body, true); return t.length > i.text.length ? t.slice(0, 60_000) : i.text; } catch { return i.text; } }

/** Reaproveita as menções e comentários que o Instagram e o Facebook já entregam. Nome de quem comentou não é guardado. */
export async function collectSocial(db: DB, tenantId: string): Promise<number> {
  const set = await settingsOf(db, tenantId), groups = await groupsOf(db, tenantId), own = groups.filter((g) => g.scope === 'proprio'); if (!own.length) return 0; const m = metaContent, start = new Date();
  await db.execute(sql`delete from rep_mentions r where r.tenant_id = ${tenantId} and r.url_key like 'meta:%' and exists (select 1 from mkt_social_connections c where c.tenant_id = r.tenant_id and r.url_key like 'meta:' || c.channel || ':' || c.profile_id || ':%') and not exists (select 1 from mkt_meta_content x where x.tenant_id = r.tenant_id and r.url_key = 'meta:' || x.channel || ':' || x.profile_id || ':' || x.external_id)`);
  const rows = await db.select({ c: m, url: socialConnections.profileUrl }).from(m).innerJoin(socialConnections, and(eq(socialConnections.tenantId, m.tenantId), eq(socialConnections.channel, m.channel), eq(socialConnections.profileId, m.profileId))).where(and(eq(m.tenantId, tenantId), inArray(m.kind, ['mention', 'comment', 'reply']), set.socialAt ? gt(m.collectedAt, set.socialAt) : undefined)).orderBy(m.collectedAt).limit(500); let hits = 0;
  for (const { c, url } of rows) { const text = (c.text ?? '').trim(), kind = c.channel as SourceKind; if (kind !== 'instagram' && kind !== 'facebook') continue; const flat = url.toLowerCase().replace(/[^a-z0-9]/g, ''), brand = own.find((g) => [g.brand, g.main, ...g.variations].some((t) => flat.includes(t.toLowerCase().replace(/[^a-z0-9]/g, '')))) ?? own[0]!, net = kind === 'instagram' ? 'Instagram' : 'Facebook', label = c.kind === 'mention' ? `Menção no ${net}` : `Comentário no ${net}`;
    // Comentário na nossa página é sobre nós mesmo sem citar a marca; "👏" ou "top" sozinho não diz nada.
    const force = c.kind === 'mention' || (c.kind === 'comment' && tokens(text).length >= 3) ? brand : undefined; hits += (await ingest(db, tenantId, { id: null, name: net, kind }, { key: `meta:${c.channel}:${c.profileId}:${c.externalId}`, url: c.permalink, title: label, label, text, publishedAt: c.publishedAt, force }, groups, lexiconOf(set))).hits; }
  await db.update(repSettings).set({ socialAt: rows.length === 500 ? rows.at(-1)!.c.collectedAt : start }).where(eq(repSettings.tenantId, tenantId)); return hits;
}
/** Grupo novo ou alterado passa pelo que já foi lido nos últimos sete dias, usando título e resumo. */
export async function reapply(db: DB, tenantId: string, groups: Group[]): Promise<number> { const lex = lexiconOf(await settingsOf(db, tenantId)); let n = 0; for (const x of await recent(db, tenantId)) { const known = (await db.select({ b: repHits.brand }).from(repHits).innerJoin(repMentions, eq(repMentions.id, repHits.mentionId)).where(and(eq(repMentions.tenantId, tenantId), eq(repMentions.urlKey, x.urlKey)))).map((k) => k.b), todo = groups.filter((g) => !known.includes(g.brand)); if (!todo.length || !scan({ title: x.title, text: x.text ?? '' }, x.kind, todo).found.length) continue; const [src] = x.sourceId ? await db.select().from(repSources).where(eq(repSources.id, x.sourceId)) : []; n += (await ingest(db, tenantId, { id: x.sourceId, name: src?.name ?? 'Web', kind: x.kind }, { key: x.urlKey, url: x.urlKey, title: x.title, text: x.text ?? '', publishedAt: x.publishedAt }, todo, lex)).hits; } return n; }
export const recent = (db: DbOrTx, tenantId: string, days = 7) => db.select().from(repSeen).where(and(eq(repSeen.tenantId, tenantId), gte(repSeen.seenAt, new Date(Date.now() - days * 86400000)))).orderBy(sql`${repSeen.seenAt} desc`).limit(3000);
/** Termo curto e solto não pode ser salvo sem contexto. */
export const shortTerms = (g: { main: string; variations: string[]; context: string[] }) => (g.context.length ? [] : [g.main, ...g.variations].filter(needsContext));

async function claim(db: DB, tenantId?: string): Promise<Source | null> {
  const now = new Date(), free = or(isNull(repSources.runningUntil), lt(repSources.runningUntil, now)), [x] = await db.select().from(repSources).where(and(eq(repSources.active, true), lte(repSources.nextAt, now), free, tenantId ? eq(repSources.tenantId, tenantId) : undefined, sql`not exists (select 1 from tenant_modules m where m.tenant_id = ${repSources.tenantId} and m.module = 'marketing' and (not m.enabled or 'marketing.digital' = any(m.disabled_features)))`)).orderBy(asc(repSources.nextAt)).limit(1); if (!x) return null;
  const [ok] = await db.update(repSources).set({ runningUntil: new Date(now.getTime() + HOLD), lastAttemptAt: now }).where(and(eq(repSources.id, x.id), free)).returning(); return ok ?? null;
}
/** Uma fonte por vez. A falha de uma não atrasa as outras, e o que já foi encontrado fica na tela. */
export async function runReputationOnce(db: DB, tenantId?: string, net?: RepNet): Promise<string | null> {
  const x = await claim(db, tenantId); if (!x) return null; const at = eq(repSources.id, x.id), hours = (h: number) => new Date(Date.now() + h * 3600_000);
  try { await readSource(db, x, net); await db.update(repSources).set({ runningUntil: null, lastSuccessAt: new Date(), lastError: null, errorKind: null, failures: 0, nextAt: hours(x.everyHours) }).where(at); }
  catch (e) { const n = x.failures + 1, known = e instanceof FeedError ? e : e instanceof UnsafeUrl ? new FeedError('config', 'O endereço leva a uma rede interna e não será lido.') : null; await db.update(repSources).set({ runningUntil: null, failures: n, lastError: known?.message ?? 'O site não respondeu. Tentamos de novo sozinhos.', errorKind: known?.kind ?? 'fonte', nextAt: hours(known?.kind === 'config' ? 24 : Math.min(24, 2 ** (n - 1))) }).where(at); }
  return x.id;
}
export function startReputationWorker(db: DB, log: { error: (o: object, m: string) => void }, publicUrl: string) {
  let busy = false, turn = 0; const tick = async () => { if (busy) return; busy = true; try {
    for (const t of await db.selectDistinct({ id: s.integrations.tenantId }).from(s.integrations).where(and(eq(s.integrations.enabled, true), inArray(s.integrations.kind, ['ga4', 'wordpress'])))) await seedReputation(db, t.id);
    for (let i = 0; i < 4 && (await runReputationOnce(db)); i++);
    if (turn++ % 10 === 0) for (const t of await db.select({ id: repSettings.tenantId }).from(repSettings).where(sql`${repSettings.seededAt} is not null`)) { try { await collectSocial(db, t.id); await runAlerts(db, t.id, publicUrl); } catch { log.error({ tenantId: t.id }, 'reputation alerts failed'); } }
    if (turn % 2880 === 1) await db.delete(repSeen).where(lt(repSeen.seenAt, new Date(Date.now() - 120 * 86400000)));
  } catch { log.error({}, 'reputation worker failed'); } finally { busy = false; } };
  const timer = setInterval(() => void tick(), 30_000); timer.unref(); void tick(); return () => clearInterval(timer);
}
