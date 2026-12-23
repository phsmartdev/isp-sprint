import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { assertZenithUrl, authProblem, zenithApi } from '../src/services/zenith';
describe('Zenith: por que o login falhou', () => {
  it('separa página, duas etapas, IP, senha e token ausente, sem mostrar valores', () => {
    expect(authProblem(200, null)).toMatch(/página, não a API/); expect(authProblem(301, null)).toMatch(/redireciona/); expect(authProblem(200, { requires_2fa: true })).toMatch(/duas etapas/);
    expect(authProblem(403, { detail: 'IP não autorizado' })).toMatch(/IP de saída.*IP não autorizado/); expect(authProblem(401, {})).toMatch(/usuário ou a senha/);
    const m = authProblem(200, { token: 'segredo' }); expect(m).toMatch(/campos recebidos: token/); expect(m).not.toContain('segredo');
  });
  it('aceita o endereço com /api ou /api/docs no fim', () => { for (const x of ['', '/', '/api', '/api/', '/api/docs/']) expect(assertZenithUrl(`https://api.zenith.bktele.com.br${x}`)).toBe('https://api.zenith.bktele.com.br'); });
  it('chama como servidor: nenhum cabeçalho de navegador, nem no login nem no uso do token', async () => {
    const seen: string[][] = [], srv = createServer((q, r) => { seen.push(Object.keys(q.headers)); r.setHeader('content-type', 'application/json'); if (q.headers['sec-fetch-mode'] || q.headers['accept-language']) { r.statusCode = 403; r.end(JSON.stringify({ detail: 'Contas de serviço não podem realizar login interativo pela interface web.' })); } else r.end(q.url === '/api/auth/token/' ? '{"access":"a.b.c"}' : '[{"id":1,"nome":"Órgão"}]'); });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
    try { const c = { tenantId: 't', baseUrl: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, username: 'u', password: 'çãé' }; expect(await zenithApi.empresas(c)).toEqual([{ id: 1, nome: 'Órgão' }]); expect(seen).toHaveLength(2); expect(seen.flat().filter((h) => h.startsWith('sec-') || h === 'accept-language' || h === 'origin')).toEqual([]); }
    finally { srv.closeAllConnections(); srv.close(); }
    expect(authProblem(400, { detail: 'Contas de serviço não podem realizar login interativo pela interface web.' })).toMatch(/login de navegador/);
  });
});
