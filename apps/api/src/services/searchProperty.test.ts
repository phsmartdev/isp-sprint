import { afterEach, expect, it, vi } from 'vitest';
import { searchProperty } from './digitalMarketing';

const list = (...l: [string, string][]) => vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ siteEntry: l.map(([siteUrl, permissionLevel]) => ({ siteUrl, permissionLevel })) })));
afterEach(() => vi.unstubAllGlobals());
it('usa a propriedade autorizada, de Domínio ou de endereço', async () => {
  list(['https://x.com.br/', 'siteRestrictedUser'], ['sc-domain:x.com.br', 'siteUnverifiedUser']); expect(await searchProperty('t', 'www.x.com.br', 'sc-domain:x.com.br')).toBe('https://x.com.br/');
  list(['https://x.com.br/', 'siteOwner'], ['sc-domain:x.com.br', 'siteOwner']); expect(await searchProperty('t', 'x.com.br')).toBe('sc-domain:x.com.br'); expect(await searchProperty('t', 'x.com.br', 'https://x.com.br/')).toBe('https://x.com.br/');
  list(['https://outro.com.br/', 'siteOwner']); expect(await searchProperty('t', 'x.com.br')).toBe('sc-domain:x.com.br'); vi.stubGlobal('fetch', async () => new Response('', { status: 403 })); expect(await searchProperty('t', 'x.com.br')).toBe('sc-domain:x.com.br');
});
