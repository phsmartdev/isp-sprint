import { describe, expect, it } from 'vitest';
import { assertZenithUrl, authProblem } from '../src/services/zenith';
describe('Zenith: por que o login falhou', () => {
  it('separa página, duas etapas, IP, senha e token ausente, sem mostrar valores', () => {
    expect(authProblem(200, null)).toMatch(/página, não a API/); expect(authProblem(301, null)).toMatch(/redireciona/); expect(authProblem(200, { requires_2fa: true })).toMatch(/duas etapas/);
    expect(authProblem(403, { detail: 'IP não autorizado' })).toMatch(/IP de saída.*IP não autorizado/); expect(authProblem(401, {})).toMatch(/usuário ou a senha/);
    const m = authProblem(200, { token: 'segredo' }); expect(m).toMatch(/campos recebidos: token/); expect(m).not.toContain('segredo');
  });
  it('aceita o endereço com /api ou /api/docs no fim', () => { for (const x of ['', '/', '/api', '/api/', '/api/docs/']) expect(assertZenithUrl(`https://api.zenith.bktele.com.br${x}`)).toBe('https://api.zenith.bktele.com.br'); });
});
