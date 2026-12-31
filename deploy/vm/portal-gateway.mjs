import http from 'node:http';
import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';

const token = '[A-Za-z0-9_-]{20,100}';
const link = '^/api/v1/public/survey-link/'+token+'(?:/[A-Za-z0-9_-]{10,40})?$';
const get = new RegExp(link+'|^/api/v1/public/(?:survey|kickoff|journey|notices|apresentacao|open|mail-open)/'+token+'$|^/api/v1/public/apresentacao/'+token+'/selos/[0-9a-fA-F-]{36}/imagem(?:\\?v=[0-9a-fA-F]{1,64})?$|^/api/v1/public/files/[A-Za-z0-9_-]{20,160}\\.[A-Za-z0-9_-]{20,40}$');
const post = new RegExp(link+'|^/api/v1/public/(?:survey/'+token+'|journey/'+token+'/unlock|notices/'+token+'/confirm)$');
export function allowed(method, raw) {
  return typeof raw === 'string' && raw.length <= 512 && (method === 'GET' ? get.test(raw) : method === 'POST' ? post.test(raw) : false);
}
const LIMIT = 64 * 1024;
export function createGateway({ origin, secret, upstreamPort = 3333 }) {
  if (new URL(origin).origin !== origin || !origin.startsWith('https://') || !/^[a-f0-9]{64}$/.test(secret)) throw Error('Configuração inválida do portal');
  return http.createServer({ requestTimeout: 15000, headersTimeout: 5000, maxHeaderSize: 8192 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; sandbox");
    const fail = (status) => { if (!res.headersSent) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({status,title: status === 404 ? 'Link indisponível' : 'Não foi possível concluir a solicitação'})); } else res.destroy(); };
    if (!allowed(req.method, req.url)) return fail(404);
    if (req.headers.origin && req.headers.origin !== origin) return fail(403);
    if (req.method === 'POST' && (req.headers['sec-fetch-site'] === 'cross-site' || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''))) return fail(403);
    const parts = [];
    let size = 0;
    try {
      for await (const part of req) {
        size += part.length;
        if (size > LIMIT || (req.method === 'GET' && size)) { fail(413); return; }
        parts.push(part);
      }
    } catch { return fail(400); }
    const body = Buffer.concat(parts);
    const ip = req.headers['x-real-ip'];
    const headers = { 'x-revops-external-gateway': secret, 'user-agent': 'BKT-Portal' };
    if (typeof ip === 'string' && isIP(ip)) headers['x-forwarded-for'] = ip;
    if (req.method === 'POST') { headers['content-type'] = 'application/json'; headers['content-length'] = String(body.length); }
    // Destino local fixo. Não encaminha Host, Cookie, Authorization, Origin, Referer nem cabeçalhos arbitrários.
    const upstream = http.request({ hostname: '127.0.0.1', port: upstreamPort, method: req.method, path: req.url, headers, timeout: 20000 }, (reply) => {
      if ((reply.statusCode ?? 500) >= 300 && (reply.statusCode ?? 500) < 400 || (reply.statusCode ?? 500) >= 500) { reply.resume(); return fail(502); }
      for (const key of ['content-type', 'content-disposition', 'content-length', 'retry-after']) {
        const value = reply.headers[key]; if (value !== undefined) res.setHeader(key, value);
      }
      if (req.url.startsWith('/api/v1/public/files/')) {
        const disposition = String(reply.headers['content-disposition'] ?? 'attachment');
        res.setHeader('Content-Disposition', disposition.replace(/^inline\b/i, 'attachment'));
      }
      res.statusCode = reply.statusCode ?? 502;
      reply.on('error', () => res.destroy());
      reply.pipe(res);
    });
    upstream.on('error', () => fail(502));
    upstream.on('timeout', () => upstream.destroy());
    res.on('close', () => upstream.destroy());
    upstream.end(body);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createGateway({origin:process.env.EXTERNAL_PUBLIC_URL, secret:process.env.EXTERNAL_GATEWAY_SECRET});
  server.listen(3334, '127.0.0.1');
}
