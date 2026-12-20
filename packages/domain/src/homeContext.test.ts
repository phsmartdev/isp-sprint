
import { describe, expect, it } from 'vitest';
import { chooseHome } from './access';
describe('Home principal (sem concessão de acesso)', () => {
  it('respects the explicit authorized preference', () => expect(chooseHome(['comercial','marketing','geral'],'marketing',false)).toBe('marketing'));
  it('ignores a revoked preference', () => expect(chooseHome(['marketing','geral'],'sucesso_cliente',false)).toBe('marketing'));
  it('uses CS for a CSM only when authorized', () => {
    expect(chooseHome(['comercial','sucesso_cliente','geral'],null,true)).toBe('sucesso_cliente');
    expect(chooseHome(['geral'],null,true)).toBe('geral');
  });
  it('falls back safely with no available model', () => expect(chooseHome([], 'marketing',false)).toBe('geral'));
});
