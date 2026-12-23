import { generateKeyPairSync } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { encryptSecret } from './email';
import type { Getter } from './safeFetch';
import { claimOwnership, ownershipCode } from './siteOwnership';

const row = { config: { serviceAccountEmail: 'a@b.iam.gserviceaccount.com' }, secrets: { privateKey: encryptSecret(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()) } } as never, calls: [string, unknown][] = [];
const google = (reply: (u: string, o?: string) => Response) => { calls.length = 0; vi.stubGlobal('fetch', async (u: string, o?: { body?: string }) => { if (String(u).includes('oauth2')) return new Response('{"access_token":"t"}'); if (String(u).includes('siteVerification')) calls.push([String(u), JSON.parse(o!.body!)]); return reply(String(u), o?.body); }); };
afterEach(() => vi.unstubAllGlobals());
const both = (u: string, o?: string) => (u.endsWith('/token') ? Response.json({ token: o?.includes('FILE') ? 'google12ab34cd56ef.html' : '<meta name="google-site-verification" content="AbC_123-xyz456" />' }) : null), site = (pages: Record<string, string>): Getter => async (url) => ({ status: pages[url] ? 200 : 404, headers: {}, body: pages[url] ?? '', ms: 1, truncated: false });
it('pede os dois códigos e devolve só o conteúdo', async () => {
  google((u, o) => both(u, o)!); expect(await ownershipCode(row, 'x.com.br')).toEqual({ code: 'AbC_123-xyz456', file: 'google12ab34cd56ef.html', both: 'AbC_123-xyz456 google12ab34cd56ef.html', tag: '<meta name="google-site-verification" content="AbC_123-xyz456" />' });
  expect(calls.map((c) => c[1])).toEqual(['META', 'FILE'].map((verificationMethod) => ({ verificationMethod, site: { type: 'SITE', identifier: 'https://x.com.br/' } }))); google(() => Response.json({ token: '<script>alert(1)</script>' })); await expect(ownershipCode(row, 'x.com.br')).rejects.toThrow('formato inesperado');
});
it('confirma pela página ou, se ela falhar, pelo arquivo', async () => {
  const entry = () => Response.json({ siteEntry: [{ siteUrl: 'https://x.com.br/', permissionLevel: 'siteOwner' }] }), fine = () => Response.json({ id: 'x', owners: ['a@b'] }); google((u) => (u.includes('siteVerification') ? fine() : entry())); expect(await claimOwnership(row, 'x.com.br')).toBe('https://x.com.br/'); expect(calls.map((c) => c[0].split('?')[1])).toEqual(['verificationMethod=META']);
  google((u) => (u.includes('=META') ? Response.json({ error: { message: 'no' } }, { status: 400 }) : u.includes('siteVerification') ? fine() : entry())); expect(await claimOwnership(row, 'x.com.br')).toBe('https://x.com.br/'); expect(calls).toHaveLength(2);
});
it('quando o Google recusa, diz o que há no site e a resposta dele', async () => {
  const no = () => google((u, o) => both(u, o) ?? Response.json({ error: { message: 'The necessary verification token could not be found on your site.' } }, { status: 400 })), home = { 'https://x.com.br/': '<meta name="google-site-verification" content="AbC_123-xyz456" />' };
  no(); await expect(claimOwnership(row, 'x.com.br', site({}))).rejects.toThrow(/não aparece na página.*Resposta do Google: The necessary/); await expect(claimOwnership(row, 'x.com.br', site(home))).rejects.toThrow('plugin 1.7'); await expect(claimOwnership(row, 'x.com.br', site({ ...home, 'https://x.com.br/google12ab34cd56ef.html': 'google-site-verification: google12ab34cd56ef.html' }))).rejects.toThrow('firewall');
  google(() => Response.json({ error: { status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED' }] } }, { status: 403 })); await expect(ownershipCode(row, 'x.com.br')).rejects.toThrow('siteverification.googleapis.com');
});
