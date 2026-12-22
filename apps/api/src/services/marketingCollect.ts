import { and, eq, inArray } from 'drizzle-orm';
import type { DB, DbOrTx } from '../db/client';
import { digitalEntities as e, digitalProfiles as p } from '../db/marketingRegistry';
import { socialConnections as c } from '../db/marketingSocial';
import { studioMetrics as m } from '../db/marketingStudio';
import { AppError } from '../http/errors';
import { decryptSecret } from './email';
import { CollectError, collectInstagramPosts } from './marketingCompetitivePosts';
import { collectCompetitor } from './marketingCompetitors';
import { collectSocialReport, type SocialIssue } from './marketingSocial';

export type CollectResult = { profileId: string; name: string; scope: string; status: 'ok' | 'erro'; message: string; posts: number | null };

/** Usuário do Instagram a partir do endereço cadastrado (https://instagram.com/usuario). */
export function instagramHandle(url: string) {
  try {
    const u = new URL(url);
    if (!['instagram.com', 'www.instagram.com'].includes(u.hostname)) return null;
    const [handle, ...rest] = u.pathname.split('/').filter(Boolean);
    return handle && !rest.length && /^(?!.*\.\.)[A-Za-z0-9_.]{1,30}$/.test(handle) ? handle : null;
  } catch { return null; }
}
const text = (err: unknown) => err instanceof CollectError || err instanceof AppError ? err.message : 'A consulta falhou (tempo esgotado ou resposta inválida).';

async function instagramCredential(db: DbOrTx, tenantId: string, allowed: Set<string>, preferProfileId?: string | null) {
  const rows = await db.select().from(c).where(and(eq(c.tenantId, tenantId), eq(c.channel, 'instagram')));
  const usable = rows.filter((r) => r.configuredBy && allowed.has(r.configuredBy));
  const row = usable.find((r) => preferProfileId && r.profileId === preferProfileId) ?? usable[0];
  if (!row) return null;
  const token = decryptSecret(row.encryptedToken);
  return token ? { row, credential: { profileId: row.profileId, apiVersion: row.apiVersion, token } } : null;
}

/** Posts de um perfil do Instagram: a conta conectada lê a própria mídia; os demais vão pela consulta de perfil profissional. */
export async function collectInstagramProfilePosts(db: DbOrTx, tenantId: string, allowed: Set<string>, profile: { id: string; profileUrl: string; profileId: string | null }) {
  const cred = await instagramCredential(db, tenantId, allowed, profile.profileId);
  if (!cred) throw new CollectError('Conecte a conta oficial do Instagram (Meta) em Conexões para liberar a coleta.');
  const handle = instagramHandle(profile.profileUrl);
  const own = profile.profileId && cred.row.profileId === profile.profileId;
  if (!own && !handle) throw new CollectError('Endereço do perfil inválido: use https://instagram.com/usuario.');
  return collectInstagramPosts(db, tenantId, profile.id, cred.credential, own ? undefined : handle!);
}

/** "Atualizar dados" da aba Concorrentes: coleta todos os perfis ativos da rede (nossos e concorrentes) e guarda o resultado de cada um. */
export async function collectChannel(db: DB, tenantId: string, actorId: string, channel: string, allowed: Set<string>): Promise<CollectResult[]> {
  const profiles = await db.select({ id: p.id, name: p.name, profileUrl: p.profileUrl, profileId: p.profileId, scope: e.scope, brand: e.name })
    .from(p).innerJoin(e, and(eq(e.id, p.entityId), eq(e.tenantId, p.tenantId)))
    .where(and(eq(p.tenantId, tenantId), eq(p.channel, channel), eq(p.active, true), eq(e.active, true))).limit(30);
  const results: CollectResult[] = [];
  for (const prof of profiles) {
    const notes: string[] = []; let failed: string | null = null; let posts: number | null = null; let issues: SocialIssue[] = [];
    if (prof.scope === 'concorrente') {
      try { notes.push((await collectCompetitor(db, tenantId, actorId, prof.id, allowed)).message); } catch (err) { failed = text(err); }
    } else if (channel === 'instagram' || channel === 'facebook' || channel === 'linkedin') {
      try {
        const own = await ownMetrics(db, tenantId, actorId, channel, prof.profileId);
        if (!own) issues = [{ metrics: [], reason: 'Este perfil não está ligado a uma conexão oficial: confira o ID da conta em Conexões.' }];
        else { issues = own.issues; notes.push(own.count ? 'Indicadores da conta recebidos.' : 'A conta não retornou indicadores.'); }
      } catch (err) { issues = [{ metrics: [], reason: text(err) }]; }
      // Sem posts para ler, a falha dos indicadores é a falha do perfil.
      if (channel !== 'instagram' && !notes.length) failed = issues[0]?.reason ?? 'A consulta falhou.';
    }
    if (channel === 'instagram' && !failed) {
      try { posts = await collectInstagramProfilePosts(db, tenantId, allowed, prof); notes.push(posts + ' posts recentes lidos.'); } catch (err) { failed = text(err); }
    }
    const status = failed ? 'erro' : 'ok';
    const message = (failed ?? [...notes, ...issues.map((x) => x.reason)].join(' ')).slice(0, 500);
    await db.update(p).set({ lastCollectAt: new Date(), lastCollectStatus: status, lastCollectMessage: message, lastCollectIssues: issues }).where(and(eq(p.tenantId, tenantId), eq(p.id, prof.id)));
    results.push({ profileId: prof.id, name: prof.brand + ' · ' + prof.name, scope: prof.scope, status, message, posts });
  }
  return results;
}

/** Indicadores da conta própria pela conexão oficial (mesma gravação do agendador diário). null = sem conexão para este perfil. */
async function ownMetrics(db: DbOrTx, tenantId: string, actorId: string, channel: 'instagram' | 'facebook' | 'linkedin', profileId: string | null) {
  if (!profileId) return null;
  const [conn] = await db.select({ profileId: c.profileId }).from(c).where(and(eq(c.tenantId, tenantId), eq(c.channel, channel), eq(c.profileId, profileId))).limit(1);
  if (!conn) return null;
  const { rows: data, issues } = await collectSocialReport(db, tenantId, channel, profileId);
  for (const metric of data) await db.insert(m).values({ ...metric, tenantId, actorId, method: 'api' }).onConflictDoUpdate({ target: [m.tenantId, m.channel, m.profile, m.scope, m.startOn, m.endOn, m.metric, m.method, m.basis], set: { value: metric.value, source: metric.source, updatedAt: new Date(), actorId } });
  return { count: data.length, issues };
}

/** Agendador diário: posts dos perfis próprios do Instagram que não casam com a conta conectada (via consulta de perfil). */
export async function collectOwnInstagramPostsDaily(db: DB, tenantId: string, allowed: Set<string>) {
  const own = await db.select({ id: p.id, profileUrl: p.profileUrl, profileId: p.profileId })
    .from(p).innerJoin(e, and(eq(e.id, p.entityId), eq(e.tenantId, p.tenantId)))
    .where(and(eq(p.tenantId, tenantId), eq(p.channel, 'instagram'), eq(p.active, true), eq(e.active, true), inArray(e.scope, ['proprio'])));
  let received = 0;
  for (const prof of own) {
    try {
      received += await collectInstagramProfilePosts(db, tenantId, allowed, prof);
      await db.update(p).set({ lastCollectAt: new Date(), lastCollectStatus: 'ok', lastCollectMessage: 'Coleta automática.' }).where(and(eq(p.tenantId, tenantId), eq(p.id, prof.id)));
    } catch (err) {
      await db.update(p).set({ lastCollectAt: new Date(), lastCollectStatus: 'erro', lastCollectMessage: text(err).slice(0, 500) }).where(and(eq(p.tenantId, tenantId), eq(p.id, prof.id)));
    }
  }
  return received;
}
