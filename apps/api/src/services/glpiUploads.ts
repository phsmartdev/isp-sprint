/**
 * Anexos grandes (documentos de licitação etc.): a tela manda o arquivo em partes de 8 MB (cabem no limite de 10 MB por
 * requisição do proxy), o servidor junta em disco e, depois que o chamado é aberto, envia ao GLPI em segundo plano, do
 * disco direto para o GLPI. O limite por arquivo é configurável na integração (padrão 500 MB); o do servidor do GLPI
 * (PHP upload_max_filesize / post_max_size e o tamanho máximo de documento) também vale.
 */
import { mkdir, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, inArray, isNull, lt } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import type { AuthContext } from '../http/context';
import { notFound, unprocessable } from '../http/errors';
import { integrationRow } from './integrations';

export const GLPI_CHUNK_BYTES = 8 * 1024 * 1024;
export const GLPI_UPLOAD_DEFAULT_MB = 500;
export const GLPI_UPLOAD_MAX_FILES = 20;
const dir = () => process.env.UPLOAD_TMP_DIR || join(tmpdir(), 'revops-glpi-uploads');

export async function maxUploadBytes(db: DbOrTx, tenantId: string) {
  const r = await integrationRow(db, tenantId, 'glpi');
  const mb = Number(r.config.maxAttachmentMb ?? GLPI_UPLOAD_DEFAULT_MB);
  return (Number.isFinite(mb) && mb >= 1 ? Math.min(mb, 4096) : GLPI_UPLOAD_DEFAULT_MB) * 1024 * 1024;
}

export async function createUpload(db: DbOrTx, auth: AuthContext, f: { name: string; mime: string; size: number }) {
  const max = await maxUploadBytes(db, auth.tenantId);
  if (f.size > max) throw unprocessable(`O arquivo “${f.name}” tem ${(f.size / 1024 / 1024).toFixed(0)} MB; o limite é ${max / 1024 / 1024} MB (ajustável na integração do GLPI).`);
  await mkdir(dir(), { recursive: true });
  const [u] = await db.insert(s.glpiUploads).values({ tenantId: auth.tenantId, userId: auth.userId, name: f.name.slice(0, 200), mime: f.mime || 'application/octet-stream', size: f.size, path: '' }).returning();
  const path = join(dir(), u!.id);
  await db.update(s.glpiUploads).set({ path }).where(eq(s.glpiUploads.id, u!.id));
  // arquivo vazio já reservado: as partes são gravadas na posição certa (reenvio da mesma parte não duplica)
  const fh = await open(path, 'w'); await fh.close();
  return { id: u!.id, chunkBytes: GLPI_CHUNK_BYTES, chunks: Math.max(1, Math.ceil(f.size / GLPI_CHUNK_BYTES)) };
}

export async function putChunk(db: DbOrTx, auth: AuthContext, id: string, index: number, chunk: Buffer) {
  const [u] = await db.select().from(s.glpiUploads).where(and(eq(s.glpiUploads.id, id), eq(s.glpiUploads.tenantId, auth.tenantId), eq(s.glpiUploads.userId, auth.userId), isNull(s.glpiUploads.ticketId))).limit(1);
  if (!u) throw notFound('Envio não encontrado.');
  const offset = index * GLPI_CHUNK_BYTES;
  const expected = Math.min(GLPI_CHUNK_BYTES, u.size - offset);
  if (offset >= Math.max(u.size, 1) && !(u.size === 0 && index === 0)) throw unprocessable('Parte fora do arquivo.');
  if (chunk.length !== Math.max(0, expected)) throw unprocessable(`Parte ${index + 1} com tamanho inesperado (${chunk.length} de ${expected} bytes).`);
  const fh = await open(u.path, 'r+');
  try { await fh.write(chunk, 0, chunk.length, offset); } finally { await fh.close(); }
  const size = (await stat(u.path)).size;
  const done = size >= u.size;
  await db.update(s.glpiUploads).set({ received: size, completedAt: done ? new Date() : null }).where(eq(s.glpiUploads.id, u.id));
  return { received: size, done };
}

/** Envios completos do usuário, ainda não usados, para anexar a um chamado. */
export async function takeUploads(db: DbOrTx, auth: AuthContext, ids: string[]) {
  if (!ids.length) return [];
  const rows = await db.select().from(s.glpiUploads).where(and(inArray(s.glpiUploads.id, ids), eq(s.glpiUploads.tenantId, auth.tenantId), eq(s.glpiUploads.userId, auth.userId), isNull(s.glpiUploads.ticketId)));
  if (rows.length !== ids.length) throw unprocessable('Algum anexo não foi encontrado (envie de novo).');
  const incomplete = rows.find((r) => !r.completedAt);
  if (incomplete) throw unprocessable(`O arquivo “${incomplete.name}” ainda não terminou de subir.`);
  return rows;
}

export async function discardUploads(db: DbOrTx, rows: { id: string; path: string }[]) {
  for (const r of rows) await rm(r.path, { force: true }).catch(() => null);
  if (rows.length) await db.delete(s.glpiUploads).where(inArray(s.glpiUploads.id, rows.map((r) => r.id)));
}

/** Rotina: apaga envios abandonados (mais de 24 h sem virar chamado). */
export async function sweepUploads(db: DbOrTx) {
  const old = await db.select({ id: s.glpiUploads.id, path: s.glpiUploads.path }).from(s.glpiUploads).where(and(isNull(s.glpiUploads.ticketId), lt(s.glpiUploads.createdAt, new Date(Date.now() - 86_400_000))));
  await discardUploads(db, old);
  return old.length;
}
