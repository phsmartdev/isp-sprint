import { generateKeyPairSync } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { encryptSecret } from './email';
import { searchProperty } from './digitalMarketing';

type Entry = [string, string];
const row = { config: { serviceAccountEmail: 'a@b.iam.gserviceaccount.com' }, secrets: { privateKey: encryptSecret(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()) } } as never, find = (h: string, p?: string) => searchProperty(row, 't', h, p), puts: string[] = [];
const list = (before: Entry[], after = before) => { puts.length = 0; vi.stubGlobal('fetch', async (u: string, o?: { method?: string }) => { if (u.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'w' })); if (o?.method === 'PUT') { puts.push(decodeURIComponent(u.split('/sites/')[1]!)); return new Response(null, { status: 204 }); } return new Response(JSON.stringify({ siteEntry: (puts.length ? after : before).map(([siteUrl, permissionLevel]) => ({ siteUrl, permissionLevel })) })); }); };
afterEach(() => vi.unstubAllGlobals());
it('usa a propriedade autorizada, de Domínio ou de endereço, sem escrever nada', async () => {
  list([['https://x.com.br/', 'siteRestrictedUser'], ['sc-domain:x.com.br', 'siteUnverifiedUser']]); expect(await find('www.x.com.br', 'sc-domain:x.com.br')).toBe('https://x.com.br/');
  list([['https://x.com.br/', 'siteOwner'], ['sc-domain:x.com.br', 'siteOwner']]); expect(await find('x.com.br')).toBe('sc-domain:x.com.br'); expect(await find('x.com.br', 'https://x.com.br/')).toBe('https://x.com.br/'); expect(puts).toEqual([]);
});
it('proprietária que ainda não vê o site o coloca na própria lista; sem autorização, segue com o padrão', async () => {
  list([], [['sc-domain:x.com.br', 'siteUnverifiedUser'], ['https://x.com.br/', 'siteOwner']]); expect(await find('x.com.br')).toBe('https://x.com.br/'); expect(puts).toContain('https://x.com.br/');
  list([['https://outro.com.br/', 'siteOwner']]); expect(await find('x.com.br')).toBe('sc-domain:x.com.br'); vi.stubGlobal('fetch', async () => new Response('', { status: 403 })); expect(await find('x.com.br')).toBe('sc-domain:x.com.br');
});
