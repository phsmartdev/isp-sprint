/**
 * Biblioteca de Skills da Béka (ADR-099): importação segura (SKILL.md ou ZIP com uma ou várias Skills),
 * validação por código (sem IA), versões imutáveis com hash, ciclo de vida e pacotes iniciais da BK.
 * Nada aqui depende do GitHub: o arquivo é enviado pelo administrador e fica guardado no banco do RevOps.
 */
import { createHash } from 'node:crypto';
import PizZip from 'pizzip';
import { and, desc, eq, sql } from 'drizzle-orm';
import { validateSkillPackage, parseSkillMd, type SkillValidation, type SkillStatus } from '@isp/domain';
import type { DbOrTx } from '../../db/client';
import * as s from '../../db/schema';
import { unprocessable } from '../../http/errors';
import { BUILTIN_CONFIG, BUILTIN_SKILLS } from './builtinSkills';

export const LIMITS = { uploadBytes: 5_000_000, entries: 400, fileBytes: 2_000_000, totalBytes: 20_000_000, ratio: 100 };
const TEXT_EXT = /\.(md|txt|json|ya?ml|csv|py|sh|js|ts|mjs|html|xml|toml|ini)$/i;

export type PkgFile = { path: string; size: number; buf: Buffer };
export type Pkg = { dir: string; files: PkgFile[] };

const kindOf = (p: string) => (p === 'SKILL.md' ? 'skill' : p.startsWith('references/') ? 'reference' : p.startsWith('scripts/') ? 'script' : p.startsWith('assets/') ? 'asset' : 'other');
export const pkgHash = (files: { path: string; buf: Buffer }[]) => {
  const h = createHash('sha256');
  for (const f of [...files].sort((a, b) => a.path.localeCompare(b.path))) { h.update(f.path); h.update('\0'); h.update(f.buf); h.update('\0'); }
  return h.digest('hex');
};

/** Desempacota com proteção: tamanho, quantidade, ZIP bomb (razão de compressão), path traversal e links simbólicos. */
export function unpack(fileName: string, buf: Buffer): Pkg[] {
  if (buf.length > LIMITS.uploadBytes) throw unprocessable(`Arquivo acima de ${LIMITS.uploadBytes / 1_000_000} MB.`);
  if (/\.md$/i.test(fileName)) {
    if (!buf.toString('utf8').startsWith('---') && !buf.toString('utf8').replace(/^﻿/, '').startsWith('---')) throw unprocessable('O arquivo .md precisa começar com o frontmatter (---).');
    return [{ dir: '', files: [{ path: 'SKILL.md', size: buf.length, buf }] }];
  }
  if (!/\.zip$/i.test(fileName) || buf.readUInt32LE(0) !== 0x04034b50) throw unprocessable('Envie um SKILL.md ou um arquivo .zip.');
  let zip: PizZip;
  try { zip = new PizZip(buf); } catch { throw unprocessable('ZIP corrompido ou inválido.'); }
  const entries = Object.values(zip.files).filter((f) => !f.dir);
  if (entries.length > LIMITS.entries) throw unprocessable(`O pacote tem mais de ${LIMITS.entries} arquivos.`);
  let total = 0;
  const files: PkgFile[] = [];
  for (const e of entries) {
    const name = e.name.replace(/^\.\//, '');
    if (name.startsWith('__MACOSX/') || /(^|\/)\.DS_Store$/.test(name)) continue;
    if (name.includes('\0') || name.includes('\\') || name.startsWith('/') || /^[a-zA-Z]:/.test(name) || name.split('/').some((x) => x === '..')) throw unprocessable(`Caminho inseguro no ZIP: ${name}`);
    const mode = (e.unixPermissions as number | null) ?? 0;
    if ((mode & 0o170000) === 0o120000) throw unprocessable(`Link simbólico não é aceito: ${name}`);
    const meta = (e as unknown as { _data?: { uncompressedSize?: number; compressedSize?: number } })._data;
    const size = meta?.uncompressedSize ?? 0;
    if (size > LIMITS.fileBytes) throw unprocessable(`Arquivo grande demais no pacote: ${name}`);
    if (meta?.compressedSize && size > 1_000_000 && size / meta.compressedSize > LIMITS.ratio) throw unprocessable(`Compressão suspeita (possível ZIP bomb): ${name}`);
    total += size;
    if (total > LIMITS.totalBytes) throw unprocessable('Conteúdo descompactado acima do limite.');
    const content = Buffer.from(e.asUint8Array());
    if (content.length !== size && size) throw unprocessable(`Tamanho inconsistente no ZIP: ${name}`);
    files.push({ path: name, size: content.length, buf: content });
  }
  // cada diretório com SKILL.md é uma Skill; arquivos abaixo dele pertencem a ela (Skill dentro de Skill é ignorada)
  const roots = files.filter((f) => /(^|\/)SKILL\.md$/.test(f.path)).map((f) => f.path.replace(/SKILL\.md$/, '')).sort((a, b) => a.length - b.length);
  const top = roots.filter((r) => !roots.some((o) => o !== r && r.startsWith(o)));
  if (!top.length) throw unprocessable('Nenhum SKILL.md encontrado no ZIP.');
  return top.map((root) => ({
    dir: root.replace(/\/$/, '').split('/').pop() ?? '',
    files: files.filter((f) => f.path.startsWith(root)).map((f) => ({ ...f, path: f.path.slice(root.length) })),
  }));
}

export function inspect(p: Pkg): SkillValidation & { hash: string } {
  const v = validateSkillPackage(p.dir, p.files.map((f) => ({ path: f.path, size: f.size, text: TEXT_EXT.test(f.path) ? f.buf.toString('utf8') : null })));
  return { ...v, hash: pkgHash(p.files) };
}

/** Prévia: o que o pacote contém e o que aconteceria (nova Skill, nova versão ou duplicada). */
export async function previewImport(db: DbOrTx, tenantId: string, fileName: string, buf: Buffer) {
  const pkgs = unpack(fileName, buf);
  const out = [];
  for (const p of pkgs) {
    const v = inspect(p);
    const [existing] = v.name ? await db.select().from(s.aiSkills).where(and(eq(s.aiSkills.tenantId, tenantId), eq(s.aiSkills.name, v.name))).limit(1) : [];
    const [dup] = await db.select({ id: s.aiSkillVersions.id, skillId: s.aiSkillVersions.skillId, version: s.aiSkillVersions.version }).from(s.aiSkillVersions).where(and(eq(s.aiSkillVersions.tenantId, tenantId), eq(s.aiSkillVersions.hash, v.hash))).limit(1);
    out.push({ dir: p.dir, name: v.name, description: v.description, hash: v.hash, files: p.files.map((f) => ({ path: f.path, size: f.size, kind: kindOf(f.path) })), validation: v, action: dup ? 'duplicada' : existing ? 'nova_versao' : 'nova_skill', existingSkillId: existing?.id ?? null });
  }
  return out;
}

async function addEvent(db: DbOrTx, tenantId: string, skillId: string, actorId: string | null, action: string, extra: { versionId?: string | null; fromStatus?: string | null; toStatus?: string | null; note?: string | null } = {}) {
  await db.insert(s.aiSkillEvents).values({ tenantId, skillId, actorId, action, versionId: extra.versionId ?? null, fromStatus: extra.fromStatus ?? null, toStatus: extra.toStatus ?? null, note: extra.note ?? null });
}

/** Grava um pacote: Skill nova (aguardando revisão) ou nova versão imutável de uma existente. Nunca ativa sozinho. */
export async function storePackage(db: DbOrTx, tenantId: string, actorId: string | null, p: Pkg, source: string, opts: { origin?: 'bk' | 'importada'; status?: SkillStatus; config?: Record<string, unknown>; displayName?: string } = {}) {
  const v = inspect(p);
  if (!v.name) throw unprocessable(`Pacote ${p.dir || source} sem nome válido: ${v.errors.join(' ')}`);
  const parsed = parseSkillMd(p.files.find((f) => f.path === 'SKILL.md')!.buf.toString('utf8'));
  const frontmatter = parsed.ok ? parsed.frontmatter : {};
  const body = parsed.ok ? parsed.body : '';
  return db.transaction(async (tx) => {
    const [dup] = await tx.select({ id: s.aiSkillVersions.id }).from(s.aiSkillVersions).where(and(eq(s.aiSkillVersions.tenantId, tenantId), eq(s.aiSkillVersions.hash, v.hash))).limit(1);
    if (dup) return { duplicate: true as const, versionId: dup.id };
    let [skill] = await tx.select().from(s.aiSkills).where(and(eq(s.aiSkills.tenantId, tenantId), eq(s.aiSkills.name, v.name!))).limit(1).for('update');
    const initial: SkillStatus = v.compatibility === 'incompativel' ? 'incompativel' : opts.status ?? 'aguardando_revisao';
    if (!skill) {
      const meta = (frontmatter.metadata ?? {}) as Record<string, string>;
      [skill] = await tx.insert(s.aiSkills).values({ tenantId, name: v.name!, displayName: opts.displayName ?? v.name!, category: meta.categoria ?? 'licitacoes', status: initial, origin: opts.origin ?? 'importada', config: opts.config ?? { activity: meta.atividade ?? 'interpretacao_simples', auto: false } }).returning();
      await addEvent(tx, tenantId, skill!.id, actorId, 'importada', { toStatus: initial, note: source });
    }
    const [{ n }] = (await tx.select({ n: sql<number>`coalesce(max(${s.aiSkillVersions.version}),0)::int` }).from(s.aiSkillVersions).where(eq(s.aiSkillVersions.skillId, skill!.id))) as [{ n: number }];
    const [ver] = await tx.insert(s.aiSkillVersions).values({
      tenantId, skillId: skill!.id, version: n + 1, hash: v.hash, files: p.files.map((f) => ({ path: f.path, size: f.size, kind: kindOf(f.path), b64: f.buf.toString('base64') })),
      frontmatter, body, validation: v, compatibility: v.compatibility, source, importedBy: actorId,
    }).returning();
    if (n === 0) {
      await tx.update(s.aiSkills).set({ currentVersionId: ver!.id, updatedAt: new Date() }).where(eq(s.aiSkills.id, skill!.id));
    } else {
      // versão nova de Skill existente: fica disponível, mas a corrente só muda quando o administrador revisar (nunca atualiza sozinha)
      await addEvent(tx, tenantId, skill!.id, actorId, 'nova_versao', { versionId: ver!.id, note: `v${n + 1} importada (${source}); a versão em uso continua até a revisão.` });
    }
    return { duplicate: false as const, skillId: skill!.id, versionId: ver!.id, version: n + 1, status: skill!.status };
  });
}

/** Cria as Skills iniciais da BK pelo mesmo caminho da importação (idempotente: só cria as que faltam). */
export async function ensureBuiltinSkills(db: DbOrTx, tenantId: string) {
  const existing = new Set((await db.select({ name: s.aiSkills.name }).from(s.aiSkills).where(eq(s.aiSkills.tenantId, tenantId))).map((r) => r.name));
  for (const [name, files] of Object.entries(BUILTIN_SKILLS)) {
    if (existing.has(name)) continue;
    const cfg = BUILTIN_CONFIG[name]!;
    await storePackage(db, tenantId, null, { dir: name, files: Object.entries(files).map(([path, text]) => ({ path, size: Buffer.byteLength(text), buf: Buffer.from(text) })) }, 'Pacote inicial da BK',
      { origin: 'bk', status: 'aprovada', displayName: cfg.displayName, config: { activity: cfg.activity, triggers: [cfg.trigger], auto: cfg.auto, tools: cfg.tools, humanApproval: true, maxTokens: 2000, maxRetries: 1, timeoutMs: 60000, cache: 'documento' } });
  }
}

/** Arquivos de uma versão como ZIP (para baixar e usar de modelo). */
export function versionZip(name: string, files: { path: string; b64: string }[]) {
  const zip = new PizZip();
  for (const f of files) zip.file(`${name}/${f.path}`, Buffer.from(f.b64, 'base64'));
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }) as Buffer;
}

export async function latestVersions(db: DbOrTx, skillId: string) {
  return db.select({ id: s.aiSkillVersions.id, version: s.aiSkillVersions.version, hash: s.aiSkillVersions.hash, compatibility: s.aiSkillVersions.compatibility, source: s.aiSkillVersions.source, importedBy: s.aiSkillVersions.importedBy, createdAt: s.aiSkillVersions.createdAt, validation: s.aiSkillVersions.validation })
    .from(s.aiSkillVersions).where(eq(s.aiSkillVersions.skillId, skillId)).orderBy(desc(s.aiSkillVersions.version));
}
export { addEvent as addSkillEvent };
