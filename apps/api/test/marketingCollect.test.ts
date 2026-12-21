import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectInstagramPosts, metaError } from '../src/services/marketingCompetitivePosts';
import { instagramHandle } from '../src/services/marketingCollect';
import { countInstagramMentions } from '../src/services/marketingSocial';

afterEach(() => vi.unstubAllGlobals());
const cred = { profileId: '12345', apiVersion: 'v27.0', token: 'fixture-token-not-real' };

describe('coleta dos perfis do Instagram', () => {
  it('lê o @ do endereço cadastrado', () => {
    expect(instagramHandle('https://www.instagram.com/somosbkt/')).toBe('somosbkt');
    expect(instagramHandle('https://instagram.com/somosbkt/reels')).toBeNull();
    expect(instagramHandle('https://example.com/somosbkt')).toBeNull();
  });
  it('traduz o erro da Meta para a Saúde da coleta', () => {
    expect(metaError({ error: { code: 110, error_subcode: 2207013, message: 'Invalid user id' } }, 'rival')).toMatch(/@rival.*não é profissional/);
    expect(metaError({ error: { code: 190, message: 'Session expired' } })).toMatch(/expirou/);
    expect(metaError({ error: { code: 4 } })).toMatch(/Limite/);
    expect(metaError(null)).toBe('A Meta recusou a consulta.');
  });
  it('falha com mensagem em vez de devolver zero quando a Meta recusa', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 110, message: 'Invalid user id' } }), { status: 400 })));
    await expect(collectInstagramPosts({} as never, 't', 'p', cred, 'rival')).rejects.toThrow(/não é profissional/);
  });
});

describe('menções', () => {
  it('conta as marcações dentro do período e para ao passar do início', async () => {
    const since = Date.parse('2026-12-01T00:00:00Z'), until = Date.parse('2026-12-21T00:00:00Z');
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => {
      calls.push(url.href);
      if (calls.length === 1) return new Response(JSON.stringify({ data: [{ timestamp: '2026-12-22T10:00:00+0000' }, { timestamp: '2026-12-20T10:00:00+0000' }, { timestamp: '2026-12-05T10:00:00+0000' }], paging: { next: 'https://graph.facebook.com/v27.0/12345/tags?after=x' } }));
      return new Response(JSON.stringify({ data: [{ timestamp: '2026-12-02T10:00:00+0000' }, { timestamp: '2026-11-20T10:00:00+0000' }], paging: { next: 'https://graph.facebook.com/v27.0/12345/tags?after=y' } }));
    }));
    expect(await countInstagramMentions(cred, {}, since, until)).toBe(3);
    expect(calls).toHaveLength(2);
  });
  it('sem permissão fica ausente, não zero', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 403 })));
    expect(await countInstagramMentions(cred, {}, 0, 1)).toBeNull();
  });
});
