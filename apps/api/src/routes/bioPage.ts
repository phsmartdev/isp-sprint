import { createHash } from 'node:crypto';
import { and, asc, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { defineRoute } from '../http/route';
import { AppError, forbidden, notFound, unprocessable } from '../http/errors';
import type { AuthContext } from '../http/context';
import type { DB, DbOrTx } from '../db/client';
import { bioPages, type BioPageBlock } from '../db/bioPage';
import { studioDecisions as d, studioEntries as e, studioVersions as v } from '../db/marketingStudio';
import { audit } from '../services/audit';
import { approvedLink, buildRelease, mediaInput, previewRelease, validFile } from '../services/marketingStudio';
import { bioExtras, enablePublication } from '../services/marketingPublicationWorker';
import { scanStudioFile } from '../services/marketingStudioSecurity';

const M = { tag: 'Marketing Studio', module: 'campanhas' as const }, U = '/marketing/studio/bio/page', SITE = 'https://www.grupobkt.com.br/';
const human = (a: AuthContext) => { if (a.sessionId.startsWith('api:') || a.sessionId.startsWith('mcp:')) throw forbidden('Esta ação exige sessão humana.'); };
const HERO = ['apresentacao', 'destaque'], AUTO = ['ultimas_publicacoes', 'redes_sociais'], isHero = (b: { block: string }) => HERO.includes(b.block);
const Block = z.object({ key: z.string().uuid(), block: z.enum(['apresentacao', 'destaque', 'links', 'ultimas_publicacoes', 'videos', 'podcast', 'redes_sociais', 'newsletter']), title: z.string().max(160), description: z.string().max(3000), link: z.string().trim().max(1500), button: z.string().max(60), hidden: z.boolean(), from: z.string().datetime({ offset: true }).nullable(), until: z.string().datetime({ offset: true }).nullable(), image: z.union([z.literal('manter'), mediaInput]).nullable() });
type Page = { blocks: BioPageBlock[]; version: number; publishedVersion: number | null; publishedAt: Date | null; updatedAt: Date | null };
/** Quem já tinha blocos no modelo antigo começa com eles; nada se perde. */
async function read(db: DbOrTx, tenantId: string, lock = false): Promise<Page> {
  const q = db.select().from(bioPages).where(eq(bioPages.tenantId, tenantId)), [row] = await (lock ? q.for('update') : q); if (row) return row;
  const old = await db.select().from(e).where(and(eq(e.tenantId, tenantId), eq(e.kind, 'bio'), ne(e.state, 'revogado'))).orderBy(asc(e.position), asc(e.title));
  return { blocks: old.map((r) => ({ key: r.id, block: (r.bioDetails?.block ?? 'links') as BioPageBlock['block'], title: r.title, description: r.description, link: r.link ?? '', button: r.bioDetails?.buttonLabel ?? 'Acessar', hidden: r.hidden, from: r.displayFrom?.toISOString() ?? null, until: r.displayUntil?.toISOString() ?? null, image: r.fileName && r.fileMime && r.fileData ? { name: r.fileName, mime: r.fileMime, data: r.fileData } : null })), version: 0, publishedVersion: old.length && old.every((r) => r.state === 'liberado') ? 0 : null, publishedAt: null, updatedAt: null };
}
/** O que impede publicar, dito por bloco. Bloco oculto pode ficar incompleto. */
export function bioProblems(blocks: BioPageBlock[]) {
  return blocks.filter((b) => !b.hidden).flatMap((b) => { const message = b.title.trim().length < 2 ? 'Escreva o título.' : !AUTO.includes(b.block) && !b.link ? 'Informe o destino.' : b.link && !approvedLink(b.link) ? 'Este destino não é aceito. Use https:// e um site da BKT, WhatsApp (wa.me/55…), Instagram, Facebook, LinkedIn, YouTube, TikTok ou Spotify.' : isHero(b) && !b.button.trim() ? 'Escreva o texto do botão.' : b.from && b.until && b.from >= b.until ? 'O fim da exibição precisa ser depois do início.' : null; return message ? [{ key: b.key, message }] : []; });
}
const hash = (data: string) => createHash('sha256').update(data).digest('hex');
const show = (p: Page) => ({ version: p.version, publishedVersion: p.publishedVersion, publishedAt: p.publishedAt, updatedAt: p.updatedAt, problems: bioProblems(p.blocks), blocks: p.blocks.map((b) => ({ ...b, image: b.image ? `/api/v1${U}/image/${b.key}?v=${hash(b.image.data).slice(0, 12)}` : null })) });
const linkOf = (b: BioPageBlock) => b.link || SITE;
const values = (b: BioPageBlock, i: number) => ({ title: b.title.trim(), description: b.description.trim(), link: linkOf(b), bioDetails: { block: b.block, buttonLabel: b.button.trim() || 'Acessar' }, position: i * 10, hidden: b.hidden, displayFrom: b.from ? new Date(b.from) : null, displayUntil: b.until ? new Date(b.until) : null, fileName: isHero(b) ? b.image?.name ?? null : null, fileMime: isHero(b) ? b.image?.mime ?? null : null, fileData: isHero(b) ? b.image?.data ?? null : null });

export const bioPageRoutes = [
  defineRoute({ method: 'GET', url: U, summary: 'Página da Bio em edição', ...M, handler: async ({ app, auth }) => show(await read(app.db, auth.tenantId)) }),
  defineRoute({
    method: 'PUT', url: U, summary: 'Salva o rascunho da página inteira (não muda o que está no ar)', ...M, min: 'equipe', bodyLimit: 14 * 1024 * 1024, body: z.object({ version: z.number().int().min(0), blocks: z.array(Block).max(60) }),
    handler: async ({ app, auth, body }) => {
      human(auth); if (new Set(body.blocks.map((b) => b.key)).size !== body.blocks.length) throw unprocessable('Há blocos repetidos na página.');
      for (const b of body.blocks) if (b.image && b.image !== 'manter') { if (!isHero(b)) throw unprocessable('Só a apresentação e o destaque aceitam imagem.'); if (!validFile(b.image)) throw unprocessable('Use uma imagem PNG, JPG ou WEBP de até 2 MB.'); await scanStudioFile(b.image.data); }
      const saved = await app.db.transaction(async (tx) => {
        const now = await read(tx, auth.tenantId, true); if (now.version !== body.version) throw new AppError(409, 'Conflito', 'Outra pessoa mudou esta página. Recarregue para continuar da versão mais nova.');
        const kept = new Map(now.blocks.map((b) => [b.key, b.image])), blocks = body.blocks.map((b): BioPageBlock => ({ ...b, image: b.image === 'manter' ? kept.get(b.key) ?? null : b.image })), row = { blocks, version: now.version + 1, updatedBy: auth.userId, updatedAt: new Date() };
        const [r] = await tx.insert(bioPages).values({ tenantId: auth.tenantId, ...row, publishedVersion: now.publishedVersion }).onConflictDoUpdate({ target: bioPages.tenantId, set: row, setWhere: eq(bioPages.version, body.version) }).returning(); if (!r) throw new AppError(409, 'Conflito', 'Outra pessoa mudou esta página. Recarregue para continuar da versão mais nova.'); return r;
      }); return show(saved);
    },
  }),
  defineRoute({ method: 'GET', url: U + '/image/:key', summary: 'Imagem de um bloco em edição', ...M, params: z.object({ key: z.string().uuid() }), handler: async ({ app, auth, params, reply }) => { const image = (await read(app.db, auth.tenantId)).blocks.find((b) => b.key === params.key)?.image; if (!image || !validFile(image)) throw notFound('Imagem não encontrada.'); return reply.header('Cache-Control', 'private, max-age=3600').header('X-Content-Type-Options', 'nosniff').type(image.mime).send(Buffer.from(image.data, 'base64')); } }),
  defineRoute({ method: 'GET', url: U + '/preview', summary: 'A página inteira como vai ficar, antes de publicar', ...M, handler: async ({ app, auth }) => ({ html: await preview(app.db, auth.tenantId) }) }),
  defineRoute({
    method: 'POST', url: U + '/publish', summary: 'Publica a página inteira de uma vez', ...M, min: 'total', body: z.object({ version: z.number().int().min(0), confirmed: z.literal(true) }),
    handler: async ({ app, auth, req, body }) => {
      human(auth); return app.db.transaction(async (tx) => {
        const page = await read(tx, auth.tenantId, true); if (page.version !== body.version) throw new AppError(409, 'Conflito', 'Outra pessoa mudou esta página. Recarregue para conferir antes de publicar.');
        const [bad] = bioProblems(page.blocks), first = bad && page.blocks.find((b) => b.key === bad.key); if (first) throw unprocessable(`${first.title.trim() || 'Bloco sem título'}: ${bad.message}`); if (!page.blocks.some((b) => !b.hidden)) throw unprocessable('Deixe pelo menos um bloco visível antes de publicar.');
        const rows = await tx.select().from(e).where(and(eq(e.tenantId, auth.tenantId), eq(e.kind, 'bio'))).for('update'), old = new Map(rows.map((r) => [r.id, r])), complete = page.blocks.map((b, i) => ({ b, i })).filter(({ b }) => !b.hidden || !bioProblems([{ ...b, hidden: false }]).length), keep = new Set(complete.map((x) => x.b.key)), now = new Date(), note = 'Publicação da página inteira, conferida por quem publicou.';
        const decide = (id: string, revision: number, action: string, fromState: string, toState: string) => tx.insert(d).values({ tenantId: auth.tenantId, entryId: id, revision, stage: 'gestor', action, fromState, toState, actorId: auth.userId, actorName: auth.name, note });
        for (const { b, i } of complete) {
          const was = old.get(b.key), next = values(b, i), same = !!was && was.state === 'liberado' && was.approvalStage === 'concluida' && (['title', 'description', 'link', 'fileData', 'fileName'] as const).every((k) => was[k] === next[k]) && was.bioDetails?.block === b.block && was.bioDetails?.buttonLabel === next.bioDetails.buttonLabel && was.displayFrom?.getTime() === next.displayFrom?.getTime() && was.displayUntil?.getTime() === next.displayUntil?.getTime();
          if (same) { if (was.position !== next.position || was.hidden !== next.hidden) await tx.update(e).set({ position: next.position, hidden: next.hidden }).where(eq(e.id, was.id)); continue; }
          const live = { ...next, state: 'liberado', approvalStage: 'concluida', reviewedBy: auth.userId, reviewNote: note, updatedAt: now } as const, revision = (was?.revision ?? 0) + 1;
          const [row] = was ? await tx.update(e).set({ ...live, revision }).where(eq(e.id, was.id)).returning() : await tx.insert(e).values({ ...live, id: b.key, tenantId: auth.tenantId, ownerId: auth.userId, kind: 'bio', audience: 'externo', channel: 'institucional', revision }).returning();
          const { fileData, id: _id, tenantId: _t, createdAt: _c, updatedAt: _u, ...snapshot } = row!; await tx.insert(v).values({ tenantId: auth.tenantId, entryId: row!.id, revision, snapshot: { ...snapshot, fileHash: fileData ? hash(fileData) : null }, actorId: auth.userId }); await decide(row!.id, revision, 'liberar', was?.state ?? 'rascunho', 'liberado');
        }
        for (const r of rows) if (!keep.has(r.id) && r.state !== 'revogado') { await tx.update(e).set({ state: 'revogado', updatedAt: now }).where(eq(e.id, r.id)); await decide(r.id, r.revision, 'revogar', r.state, 'revogado'); }
        const done = { publishedVersion: page.version, publishedAt: now, publishedBy: auth.userId }; const [saved] = await tx.insert(bioPages).values({ tenantId: auth.tenantId, blocks: page.blocks, version: page.version, updatedBy: auth.userId, ...done }).onConflictDoUpdate({ target: bioPages.tenantId, set: done }).returning();
        await enablePublication(tx, auth.tenantId, 'bio-public'); await audit(tx, req, { action: 'marketing.studio.bio_publicar', entityType: 'marketing_studio', metadata: { version: page.version, blocks: complete.map(({ b }) => ({ id: b.key, title: b.title, hidden: b.hidden })) } }); return show(saved!);
      });
    },
  }),
];
async function preview(db: DB, tenantId: string) {
  const { blocks } = await read(db, tenantId);
  // A prévia mostra também o que está agendado; destino ainda vazio não esconde o bloco.
  return previewRelease(buildRelease(blocks.filter((b) => !b.hidden).map((b, i) => ({ ...values(b, i), title: b.title.trim() || 'Sem título', link: approvedLink(b.link) ? b.link : SITE, displayFrom: null, displayUntil: null, kind: 'bio', audience: 'externo', state: 'liberado', channel: 'institucional', revision: 1 })), 'externo', 'bio', await bioExtras(db, tenantId)));
}
