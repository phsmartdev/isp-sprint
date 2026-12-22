import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { Agent, request } from 'undici';

/** Busca de páginas públicas. O endereço é conferido no DNS e a conexão usa exatamente o IP conferido, o que impede troca de DNS no meio do caminho. */
const blocked = new BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(ip, bits, 'ipv4');
for (const [ip, bits] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) blocked.addSubnet(ip, bits, 'ipv6');
export function publicIp(ip: string) {
  const v = isIP(ip); if (!v) return false; if (v === 4) return !blocked.check(ip, 'ipv4');
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip); if (m) return publicIp(m[1]!); return !/^::ffff:/i.test(ip) && !blocked.check(ip, 'ipv6');
}
/** Portais antigos ainda publicam em ISO-8859-1: sem isso, "São" vira lixo e o termo não é achado. */
export function decodeBody(b: Buffer, type: string) { const head = b.subarray(0, 1500).toString('latin1'), cs = (/charset=\s*["']?([\w-]+)/i.exec(type) ?? /<\?xml[^>]*encoding=["']([\w-]+)/i.exec(head) ?? /<meta[^>]*charset=\s*["']?([\w-]+)/i.exec(head))?.[1] ?? 'utf-8'; try { return new TextDecoder(cs).decode(b); } catch { return b.toString('utf8'); } }
export class UnsafeUrl extends Error {}
export type Got = { status: number; headers: Record<string, string>; body: string; ms: number; truncated: boolean };
export type Getter = (url: string, o?: { method?: 'GET' | 'HEAD'; headers?: Record<string, string>; maxBytes?: number; timeoutMs?: number }) => Promise<Got>;
export const CRAWLER = 'BKT-RevOps/1.0 (auditoria de SEO do proprio site; +https://grupobkt.com.br)';

export async function resolvePublic(raw: string) {
  const url = new URL(raw); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || (url.port && !['80', '443'].includes(url.port))) throw new UnsafeUrl('Endereço não permitido.');
  const host = url.hostname.replace(/^\[|\]$/g, ''), list = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true, verbatim: true });
  if (!list.length || list.some((a) => !publicIp(a.address))) throw new UnsafeUrl('O endereço leva a uma rede interna.');
  return { url, ip: list.find((a) => a.family === 4) ?? list[0]! };
}
/** Não segue redirecionamento: quem chama confere cada destino. */
export const safeGet: Getter = async (raw, o = {}) => { const { url, ip } = await resolvePublic(raw); return getPinned(url, ip, o); };
export async function getPinned(url: URL, ip: { address: string; family: number }, o: NonNullable<Parameters<Getter>[1]> = {}): Promise<Got> {
  const started = Date.now(), max = o.maxBytes ?? 2_000_000, timeout = o.timeoutMs ?? 15_000;
  const agent = new Agent({ connect: { timeout: 8000, lookup: (_h: string, opts: { all?: boolean }, cb: (...a: unknown[]) => void) => (opts?.all ? cb(null, [ip]) : cb(null, ip.address, ip.family)) } as never, headersTimeout: timeout, bodyTimeout: timeout });
  try {
    const res = await request(url, { method: o.method ?? 'GET', dispatcher: agent, signal: AbortSignal.timeout(timeout), headers: { 'user-agent': CRAWLER, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5', 'accept-encoding': 'identity', ...o.headers } });
    const ms = Date.now() - started, headers = Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v ?? '')])), chunks: Buffer[] = []; let size = 0, truncated = false;
    for await (const c of res.body) { const b = c as Buffer; if (size + b.length > max) { chunks.push(b.subarray(0, max - size)); truncated = true; break; } size += b.length; chunks.push(b); }
    return { status: res.statusCode, headers, body: decodeBody(Buffer.concat(chunks), headers['content-type'] ?? ''), ms, truncated };
  } finally { void agent.destroy(); }
}
export async function certificateDays(host: string): Promise<number | null> {
  try { const { ip } = await resolvePublic(`https://${host}/`); return await new Promise((ok) => { const s = tlsConnect({ host: ip.address, port: 443, servername: host, rejectUnauthorized: false, timeout: 8000 }, () => { const to = s.getPeerCertificate()?.valid_to; s.destroy(); ok(to ? Math.floor((Date.parse(to) - Date.now()) / 86400000) : null); }); s.on('error', () => ok(null)); s.on('timeout', () => { s.destroy(); ok(null); }); }); } catch { return null; }
}
