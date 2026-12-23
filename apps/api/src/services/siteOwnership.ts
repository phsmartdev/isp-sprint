import { z } from 'zod';
import type * as s from '../db/schema';
import { getToken, searchProperty } from './digitalMarketing';
import { SourceError } from './seoSources';

/**
 * Acesso ao Search Console sem DNS e sem convite: a conta de serviço pede um código, ele vai na página inicial
 * do site e o Google passa a tratá-la como proprietária. O código é público e não substitui o de outros donos.
 */
type Row = typeof s.integrations.$inferSelect;
const API = 'https://www.googleapis.com/siteVerification/v1', address = (host: string) => `https://${host}/`;
const ENABLE = 'https://console.cloud.google.com/apis/library/siteverification.googleapis.com';
async function call(row: Row, path: string, body: object): Promise<unknown> {
  let token: string; try { token = await getToken(row, 'https://www.googleapis.com/auth/siteverification'); } catch { throw new SourceError('credencial', 'O Google recusou a conta de serviço. Confira o e-mail e a chave em Configurações › Integrações.'); }
  let res: Response; try { res = await fetch(API + path, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000), headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw new SourceError('fonte', 'O Google não respondeu. Tente de novo em alguns minutos.'); }
  if (res.ok) return res.json(); const text = await res.text().catch(() => '');
  if (/SERVICE_DISABLED|accessNotConfigured|has not been used|is disabled/i.test(text)) throw new SourceError('credencial', `Falta ligar a Site Verification API no projeto do Google Cloud da conta de serviço. Abra ${ENABLE}, clique em Ativar, espere dois minutos e tente de novo.`);
  if (/token could not be found|verification token/i.test(text)) throw new SourceError('config', 'O Google ainda não encontrou o código na página inicial. Confira se ele foi salvo no WordPress, limpe o cache do site e tente de novo.');
  throw new SourceError('fonte', `O Google recusou o pedido (erro ${res.status}).${(/"message":\s*"([^"]{3,200})"/.exec(text)?.[1] ?? '').replace(/^(.+)$/, ' Mensagem: $1')}`);
}
/** Só o conteúdo do código, para caber em qualquer campo de verificação do site. */
export async function ownershipCode(row: Row, host: string) {
  const { token } = z.object({ token: z.string().min(10).max(500) }).parse(await call(row, '/token', { verificationMethod: 'META', site: { type: 'SITE', identifier: address(host) } })), code = /content="([^"]+)"/.exec(token)?.[1] ?? token;
  if (!/^[A-Za-z0-9_-]{10,120}$/.test(code)) throw new SourceError('fonte', 'O Google devolveu um código em formato inesperado.'); return { code, tag: `<meta name="google-site-verification" content="${code}" />` };
}
/** Confirma a posse e já coloca o site na lista da conta, de onde a coleta lê. */
export async function claimOwnership(row: Row, host: string) { await call(row, '/webResource?verificationMethod=META', { site: { type: 'SITE', identifier: address(host) } }); return searchProperty(row, await getToken(row), host, address(host)); }
