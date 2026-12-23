import { generateKeyPairSync } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { encryptSecret } from './email';
import { claimOwnership, ownershipCode } from './siteOwnership';

const row = { config: { serviceAccountEmail: 'a@b.iam.gserviceaccount.com' }, secrets: { privateKey: encryptSecret(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()) } } as never, calls: [string, unknown][] = [];
const google = (reply: (u: string) => Response) => { calls.length = 0; vi.stubGlobal('fetch', async (u: string, o?: { body?: string }) => { if (String(u).includes('oauth2')) return new Response('{"access_token":"t"}'); if (String(u).includes('siteVerification')) calls.push([String(u), JSON.parse(o!.body!)]); return reply(String(u)); }); };
afterEach(() => vi.unstubAllGlobals());
it('pede o código do site e devolve só o conteúdo', async () => {
  google(() => Response.json({ method: 'META', token: '<meta name="google-site-verification" content="AbC_123-xyz456" />' })); expect(await ownershipCode(row, 'x.com.br')).toEqual({ code: 'AbC_123-xyz456', tag: '<meta name="google-site-verification" content="AbC_123-xyz456" />' });
  expect(calls[0]).toEqual(['https://www.googleapis.com/siteVerification/v1/token', { verificationMethod: 'META', site: { type: 'SITE', identifier: 'https://x.com.br/' } }]); google(() => Response.json({ token: '<script>alert(1)</script>' })); await expect(ownershipCode(row, 'x.com.br')).rejects.toThrow('formato inesperado');
});
it('confirma a posse e diz o que fazer quando não dá', async () => {
  google((u) => (u.includes('siteVerification') ? Response.json({ id: 'x', owners: ['a@b'] }) : Response.json({ siteEntry: [{ siteUrl: 'https://x.com.br/', permissionLevel: 'siteOwner' }] }))); expect(await claimOwnership(row, 'x.com.br')).toBe('https://x.com.br/'); expect(calls[0]![0]).toContain('/webResource?verificationMethod=META');
  google(() => Response.json({ error: { message: 'The necessary verification token could not be found on your site.' } }, { status: 400 })); await expect(claimOwnership(row, 'x.com.br')).rejects.toThrow('limpe o cache'); google(() => Response.json({ error: { status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED' }] } }, { status: 403 })); await expect(ownershipCode(row, 'x.com.br')).rejects.toThrow('siteverification.googleapis.com');
});
