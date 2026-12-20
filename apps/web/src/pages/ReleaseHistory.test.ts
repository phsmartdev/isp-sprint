import { describe, expect, it } from 'vitest';
import { APP_VERSION, RELEASE_HISTORY, UNKNOWN_BUILD, compareBuilds, releaseChangesBetween } from '@isp/shared';

describe('histórico e comparação de versões', () => {
  it('a versão atual é a mais recente; cada versão é única', () => {
    expect(APP_VERSION).toBe(RELEASE_HISTORY[0]?.version);
    expect(new Set(RELEASE_HISTORY.map(r => r.version)).size).toBe(RELEASE_HISTORY.length);
    expect(RELEASE_HISTORY[0]?.changes.length).toBeGreaterThan(0);
  });
  it('compara intervalos excluindo a versão de origem', () => {
    const history = [
      { version: '1.2.0', title: 'C', recordedOn: null, changes: [] },
      { version: '1.1.0', title: 'B', recordedOn: null, changes: [] },
      { version: '1.0.0', title: 'A', recordedOn: null, changes: [] },
    ];
    expect(releaseChangesBetween('1.0.0', '1.2.0', history).map(r => r.version)).toEqual(['1.2.0','1.1.0']);
    expect(releaseChangesBetween('1.2.0', '1.0.0', history)).toEqual([]);
    expect(releaseChangesBetween('1.0.0', '1.0.0', history)).toEqual([]);
    expect(releaseChangesBetween('x', '1.2.0', history)).toEqual([]);
  });
  it('detecta builds divergentes, desconhecidos e modificados sem confiar apenas no número', () => {
    const a = { commit: 'a'.repeat(40), builtAt: null, modified: false };
    const b = { ...a, commit: 'b'.repeat(40) };
    expect(compareBuilds(APP_VERSION, a, APP_VERSION, a)).toBe('aligned');
    expect(compareBuilds(APP_VERSION, a, APP_VERSION, b)).toBe('different');
    expect(compareBuilds(APP_VERSION, a, '0.0.1', a)).toBe('different');
    expect(compareBuilds(APP_VERSION, UNKNOWN_BUILD, APP_VERSION, a)).toBe('unknown');
    expect(compareBuilds(APP_VERSION, {...a, modified: true}, APP_VERSION, a)).toBe('modified');
  });
});
