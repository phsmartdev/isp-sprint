/** Assinatura do e-mail do pacto (ADR-147): a imagem do quadro ou, sem ela, a da assinatura de e-mail de quem envia. */
import { and, eq } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import type { MailAttachment } from './email';
import { signatureOf } from './mailSignature';

export const PACT_SIGNATURE_CID = 'assinatura-pacto@revops';
export type PactSignature = { mime: string; data: Buffer; width: number; source: 'quadro' | 'remetente' };

export async function pactSignature(db: DbOrTx, tenantId: string, board: string, senderId: string): Promise<PactSignature | null> {
  const [b] = await db.select().from(s.sprintPactSignatures).where(and(eq(s.sprintPactSignatures.tenantId, tenantId), eq(s.sprintPactSignatures.boardKey, board))).limit(1);
  if (b) return { mime: b.mime, data: b.data, width: b.width, source: 'quadro' };
  const own = await signatureOf(db, senderId);
  return own.image ? { ...own.image, source: 'remetente' } : null;
}

/** Bloco do rodapé: imagem embutida no envio (cid) ou em data: na prévia. */
export function pactSignatureMail(sig: PactSignature | null, inline: boolean): { html: string; attachments: MailAttachment[] } {
  if (!sig) return { html: '', attachments: [] };
  const src = inline ? `data:${sig.mime};base64,${sig.data.toString('base64')}` : `cid:${PACT_SIGNATURE_CID}`;
  const html = `<div style="margin:20px 0 6px"><img src="${src}" width="${sig.width}" alt="Assinatura" style="display:block;border:0;max-width:100%;width:${sig.width}px;height:auto"></div>`;
  return { html, attachments: inline ? [] : [{ filename: `assinatura.${sig.mime === 'image/png' ? 'png' : 'jpg'}`, content: sig.data, contentType: sig.mime, cid: PACT_SIGNATURE_CID }] };
}
