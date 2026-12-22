import { and, eq } from 'drizzle-orm';
import PizZip from 'pizzip';
import type { DB } from '../db/client';
import { marketingPublications as q } from '../db/marketingPublications';
import { loadRelease } from './marketingPublicationWorker';

/**
 * Página pública servida pelo próprio RevOps (link da Bio). O visitante só alcança
 * os arquivos do pacote de publicação: revisões liberadas, sem script, sem sessão e sem consulta livre ao banco.
 * O Brand Hub tem controle de acesso próprio (services/brandHub.ts).
 */
export const SITES = { bio: 'bio-public' } as const;
export type Site = keyof typeof SITES;
export const SITE_CSP = "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', woff2: 'font/woff2', pdf: 'application/pdf', zip: 'application/zip' };
const FILE = /^(?:index\.html|style\.css|kit-bkt\.zip|fonts\/orbitron\.woff2|assets\/[1-9][0-9]{0,2}\.(?:png|jpe?g|webp|pdf)|go\/[a-f0-9]{16}\.html)$/;
const TTL = 60_000;
const cache = new Map<string, { generation: number; until: number; zip: Promise<PizZip> }>();

export async function siteFile(db: DB, site: Site, path: string): Promise<{ body: Buffer; type: string; download: boolean } | null> {
  const name = path || 'index.html';
  if (!FILE.test(name)) return null;
  // O link é um só por instalação: com mais de uma empresa publicada, o endereço curto não teria dono.
  const rows = await db.select({ tenantId: q.tenantId, generation: q.generation }).from(q).where(and(eq(q.target, SITES[site]), eq(q.enabled, true))).limit(2);
  if (rows.length !== 1) return null;
  const { tenantId, generation } = rows[0]!, key = tenantId + ':' + site;
  // Liberar ou revogar muda a geração e troca a página na hora; o prazo curto cobre os blocos agendados.
  let hit = cache.get(key);
  if (!hit || hit.generation !== generation || hit.until < Date.now()) {
    hit = { generation, until: Date.now() + TTL, zip: loadRelease(db, tenantId, SITES[site]).then((b) => new PizZip(b)) };
    cache.set(key, hit); hit.zip.catch(() => cache.delete(key));
  }
  const file = (await hit.zip).file(name), ext = name.split('.').pop()!;
  return file ? { body: file.asNodeBuffer(), type: TYPES[ext]!, download: ext === 'pdf' || ext === 'zip' } : null;
}
