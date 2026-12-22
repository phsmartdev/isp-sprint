import { createHash } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { studioEntries as e, studioMedia as media } from '../db/marketingStudio';
import { accessLinks as links, accessVisitors as visitors } from '../db/marketingAccess';
import { portalFiles, renderAccessGate, renderBrandPortal, type PortalItem } from './marketingPortalPage';
import { approvedLink, escapeHtml } from './marketingStudio';

export type AccessLink = typeof links.$inferSelect;
export type Visitor = typeof visitors.$inferSelect;
export const TOKEN = /^[A-Za-z0-9_-]{22}$/;
export const HUB_CSP = "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
export const sessionHash = (v: string) => createHash('sha256').update(v).digest('hex');
export const cookieName = (l: { id: string }) => 'bh_' + l.id.slice(0, 8);
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** A mesma pessoa volta ao mesmo cadastro: pelo e-mail ou, sem ele, por nome + secretaria. */
export const identityOf = (v: { name: string; org: string; email: string | null }) => (v.email ? 'email:' + v.email.toLowerCase() : 'nome:' + plain(v.name) + '|' + plain(v.org));
export const active = (l: Pick<AccessLink, 'revokedAt' | 'expiresAt'>, now = new Date()) => !l.revokedAt && (!l.expiresAt || l.expiresAt > now);

/** Endereço curto sem código = link principal de clientes. Com mais de uma empresa publicada ele não teria dono. */
export async function findLink(db: DbOrTx, token: string | null): Promise<AccessLink | null> {
  const valid = and(isNull(links.revokedAt), or(isNull(links.expiresAt), gt(links.expiresAt, new Date())));
  const rows = await db.select().from(links).where(token ? and(eq(links.token, token), valid) : and(eq(links.isMain, true), eq(links.audience, 'externo'), valid)).limit(2);
  return rows.length === 1 ? rows[0]! : null;
}
export async function findVisitor(db: DbOrTx, link: AccessLink, cookie: string | undefined): Promise<Visitor | null> {
  if (!cookie || cookie.length > 100) return null;
  const hash = sessionHash(cookie), rows = await db.select().from(visitors).where(and(eq(visitors.linkId, link.id), isNull(visitors.revokedAt)));
  return rows.find((v) => v.sessions.includes(hash)) ?? null;
}
const scope = (l: Pick<AccessLink, 'tenantId' | 'audience' | 'entryIds'>) => and(eq(e.tenantId, l.tenantId), eq(e.kind, 'material'), eq(e.audience, l.audience), eq(e.state, 'liberado'), eq(e.approvalStage, 'concluida'), l.entryIds?.length ? inArray(e.id, l.entryIds) : undefined);
export const linkMaterials = (db: DbOrTx, l: Pick<AccessLink, 'tenantId' | 'audience' | 'entryIds'>) => db.select({ id: e.id, title: e.title, revision: e.revision }).from(e).where(scope(l)).orderBy(asc(e.position), asc(e.title));
export const linkMaterial = async (db: DbOrTx, l: AccessLink, id: string) => (await db.select().from(e).where(and(scope(l), eq(e.id, id))))[0] ?? null;

const page = (title: string, base: string, body: string, script = false) => '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>' + escapeHtml(title) + '</title><link rel="stylesheet" href="' + base + 'style.css"></head><body>' + body + (script ? '<script src="' + base + 'acesso.js" defer></script>' : '') + '</body></html>';
export async function hubPage(db: DbOrTx, l: AccessLink, base: string, visitor: Visitor | null) {
  const rows = await db.select({ id: e.id, title: e.title, description: e.description, classification: e.classification, revision: e.revision, link: e.link, fileName: e.fileName, fileMime: e.fileMime, size: e.fileData }).from(e).where(scope(l)).orderBy(asc(e.position), asc(e.title)).limit(200);
  const covers = rows.length ? await db.selectDistinctOn([media.entryId], { entryId: media.entryId, id: media.id }).from(media).where(and(eq(media.tenantId, l.tenantId), inArray(media.entryId, rows.map((r) => r.id)))).orderBy(media.entryId, asc(media.position)) : [];
  const items = rows.flatMap((r): PortalItem[] => {
    if (!r.fileName && !(r.link && approvedLink(r.link))) return [];
    const cover = covers.some((c) => c.entryId === r.id) || !!r.fileMime?.startsWith('image/');
    return [{ title: r.title, description: r.description, category: r.classification?.kind === 'material' ? r.classification.category : 'outros', revision: r.revision, href: base + 'arquivo/' + r.id, type: r.fileName ? r.fileName.split('.').pop()!.toUpperCase() : null, bytes: r.size ? Buffer.byteLength(r.size, 'base64') : null, image: cover ? base + 'capa/' + r.id : null }];
  });
  const body = renderBrandPortal(items, l.audience, false, visitor?.name);
  return page(body.title, base, body.html.replaceAll('src="assets/', 'src="' + base + 'assets/'));
}
export const gatePage = (l: AccessLink, base: string) => page('BKT · Acesso ao Brand Hub', base, renderAccessGate(l.audience, l.emailDomain).replace('ACTION', base + 'entrar').replaceAll('src="assets/', 'src="' + base + 'assets/'), true);
export const closedPage = (base: string) => page('BKT · Link indisponível', base, renderAccessGate(null, null).replaceAll('src="assets/', 'src="' + base + 'assets/'));
export async function coverOf(db: DbOrTx, l: AccessLink, id: string) {
  const row = await linkMaterial(db, l, id); if (!row) return null;
  const [file] = await db.select().from(media).where(and(eq(media.tenantId, l.tenantId), eq(media.entryId, id))).orderBy(asc(media.position), desc(media.createdAt)).limit(1);
  if (file) return { mime: file.fileMime, data: file.fileData };
  return row.fileMime?.startsWith('image/') && row.fileData ? { mime: row.fileMime, data: row.fileData } : null;
}
export const HUB_SCRIPT = `(function(){var f=document.getElementById('acesso');if(!f)return;var m=document.getElementById('erro'),b=f.querySelector('button');f.addEventListener('submit',function(ev){ev.preventDefault();m.textContent='';b.disabled=true;var d={};new FormData(f).forEach(function(v,k){d[k]=String(v)});fetch(f.getAttribute('action'),{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify(d)}).then(function(r){if(r.ok){location.reload();return}return r.json().then(function(p){throw new Error(p.detail||'Não foi possível entrar.')})}).catch(function(e){m.textContent=e.message||'Sem conexão. Tente de novo.';b.disabled=false})})})();`;
export function hubAsset(name: string): { type: string; body: Buffer | string } | null {
  if (name === 'acesso.js') return { type: 'text/javascript; charset=utf-8', body: HUB_SCRIPT };
  const types: Record<string, string> = { 'style.css': 'text/css; charset=utf-8', 'fonts/orbitron.woff2': 'font/woff2', 'assets/999.png': 'image/png', 'assets/998.jpg': 'image/jpeg' }, body = types[name] ? portalFiles('material')[name] : undefined;
  return body ? { type: types[name]!, body } : null;
}
