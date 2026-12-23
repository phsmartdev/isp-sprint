import { z } from 'zod';
import type * as s from '../db/schema';
import { getToken, searchProperty } from './digitalMarketing';
import { SourceError } from './seoSources';
import { safeGet, type Getter } from './safeFetch';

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
  const said = /"message":\s*"([^"]{3,300})"/.exec(text)?.[1] ?? ''; if (path.startsWith('/webResource') && res.status === 400) throw new NotProven(said);
  throw new SourceError('fonte', `O Google recusou o pedido (erro ${res.status}).${said && ` Mensagem: ${said}`}`);
}
/** O Google leu (ou tentou ler) o site e não aceitou a prova. */
class NotProven extends Error {}
const site = (host: string) => ({ type: 'SITE', identifier: address(host) }), Token = z.object({ token: z.string().min(10).max(500) }), CODE = /^[A-Za-z0-9_-]{10,120}$/, FILE = /^google[a-z0-9]{8,64}\.html$/;
/** `code` vai na página inicial; `file` é o endereço que o plugin 1.7 responde. O Google aceita qualquer um dos dois. */
export async function ownershipCode(row: Row, host: string) {
  const ask = async (verificationMethod: 'META' | 'FILE') => Token.parse(await call(row, '/token', { verificationMethod, site: site(host) })).token.trim(), token = await ask('META'), code = /content="([^"]+)"/.exec(token)?.[1] ?? token, file = await ask('FILE');
  if (!CODE.test(code) || !FILE.test(file)) throw new SourceError('fonte', 'O Google devolveu um código em formato inesperado.'); return { code, file, both: `${code} ${file}`, tag: `<meta name="google-site-verification" content="${code}" />` };
}
/** Confirma a posse pelos dois caminhos e já coloca o site na lista da conta, de onde a coleta lê. Quando o Google recusa, diz o que o RevOps vê no site e o que o Google respondeu. */
export async function claimOwnership(row: Row, host: string, get: Getter = safeGet) {
  const said: string[] = []; for (const m of ['META', 'FILE'] as const) try { await call(row, `/webResource?verificationMethod=${m}`, { site: site(host) }); return searchProperty(row, await getToken(row), host, address(host)); } catch (e) { if (!(e instanceof NotProven)) throw e; if (e.message && !said.includes(e.message)) said.push(e.message); }
  const { code, file } = await ownershipCode(row, host), read = async (url: string) => { try { const x = await get(url); return x.status === 200 ? x.body : ''; } catch { return ''; } }, [home, doc] = await Promise.all([read(address(host)), read(address(host) + file)]), page = home.includes(`content="${code}"`), arq = doc.includes(file), tail = said.length ? ` Resposta do Google: ${said.join(' ')}` : '';
  throw new SourceError('config', (page && arq ? 'O código e o arquivo estão no site, mas o Google não conseguiu ler. O firewall da hospedagem pode estar barrando os robôs do Google.' : page ? 'O código está na página inicial, mas o Google não aceitou, e o arquivo ainda não responde. Instale o plugin 1.7, copie o código de novo, cole no WordPress e tente outra vez.' : 'O código ainda não aparece na página inicial. Confira se ele foi salvo no WordPress, limpe o cache do site e tente de novo.') + tail);
}
