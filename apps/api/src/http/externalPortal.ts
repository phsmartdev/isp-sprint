import { timingSafeEqual } from 'node:crypto';
import type { Config } from '../config';

const TOKEN = '[A-Za-z0-9_-]{20,100}';
const UUID = '[0-9a-fA-F-]{36}';
const KEY = '[A-Za-z0-9_-]{10,40}';
/** link universal da pesquisa: /survey-link/<slug> ou /survey-link/<slug>/<conta> (ADR-146) */
const LINK = '^/api/v1/public/survey-link/'+TOKEN+'(?:/'+KEY+')?$';
const get = new RegExp(LINK+'|^/api/v1/public/(?:survey|kickoff|journey|notices|apresentacao|open|mail-open)/'+TOKEN+'$|^/api/v1/public/apresentacao/'+TOKEN+'/selos/'+UUID+'/imagem$|^/api/v1/public/files/[A-Za-z0-9_-]{20,160}\\.[A-Za-z0-9_-]{20,40}$');
const post = new RegExp(LINK+'|^/api/v1/public/(?:survey/'+TOKEN+'|journey/'+TOKEN+'/unlock|notices/'+TOKEN+'/confirm)$');
/**
 * Newsletter e formulário do site (ADR-154): a leitura (pixel, clique, edição no navegador), a confirmação, a saída
 * e as inscrições vêm da internet; o formulário do WordPress posta de outro domínio (urlencoded, multipart ou JSON).
 */
const NEWS = '[A-Za-z0-9_-]{32}';
export const NEWS_GET = new RegExp('^/api/v1/public/news/(?:(?:o|ver|confirmar|sair|inscrever|convite)/'+NEWS+'|(?:c|r)/'+NEWS+'/\\d{1,3}|img/'+UUID+'/'+UUID+')$');
export const NEWS_POST = new RegExp('^/api/v1/hooks/news/(?:confirmar|sair|site|inscrever|convite)/'+NEWS+'$|^/api/v1/hooks/site/[A-Za-z0-9_-]{20,64}$');
export function externalRoute(method: string, url: string) {
  const [path] = url.split('?');
  return method === 'GET' ? get.test(path!) || NEWS_GET.test(path!) : method === 'POST' ? post.test(path!) || NEWS_POST.test(path!) : false;
}
export function externalRouteTemplate(method: string, url: string) {
  return method === 'GET' || method === 'HEAD' ? /^\/api\/v1\/public\/survey-link\/:slug(?:\/:key)?$|^\/api\/v1\/public\/(?:survey|kickoff|journey|notices|apresentacao|open|mail-open|files)\/:token$|^\/api\/v1\/public\/apresentacao\/:token\/selos\/:id\/imagem$|^\/api\/v1\/public\/news\/(?:o|ver|confirmar|sair|inscrever|convite)\/:token$|^\/api\/v1\/public\/news\/(?:c|r)\/:token\/:n$|^\/api\/v1\/public\/news\/img\/:id\/:key$/.test(url) : method === 'POST' ? /^\/api\/v1\/public\/survey-link\/:slug(?:\/:key)?$|^\/api\/v1\/public\/(?:survey\/:token|journey\/:token\/unlock|notices\/:token\/confirm)$|^\/api\/v1\/hooks\/news\/(?:confirmar\/:token|sair\/:token|:via\/:token)$|^\/api\/v1\/hooks\/site\/:token$/.test(url) : false;
}
/** Newsletter e formulário do site: públicos dos dois lados (portal e rede interna); os demais links externos só pelo portal. */
export function bothWaysRoute(url: string) {
  return /^\/api\/v1\/public\/news\/|^\/api\/v1\/hooks\/(?:news|site)\//.test(url);
}
export function portalSecretMatches(config: Config, value: unknown) {
  const expected = config.externalGatewaySecret;
  return typeof value === 'string' && !!expected && /^[a-f0-9]{64}$/.test(value) && value.length === expected.length && timingSafeEqual(Buffer.from(value), Buffer.from(expected));
}
/** Endereço que a internet alcança: o portal externo, quando existe; senão o próprio RevOps. */
export function internetUrl(config: Pick<Config, 'externalPublicUrl' | 'publicUrl'>) {
  return (config.externalPublicUrl ?? config.publicUrl).replace(/\/$/, '');
}
export function customerLink(config: Config, path: string) {
  return config.externalPublicUrl ? config.externalPublicUrl + path : path;
}
