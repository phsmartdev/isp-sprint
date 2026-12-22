import { describe, expect, it } from 'vitest';
import { advantage, collectHealth, scoreboard, type ScoreProfile } from './marketingScoreboard';

const p = (profileId: string, scope: ScoreProfile['scope'], v: Partial<ScoreProfile>): ScoreProfile => ({
  profileId, scope, followers: null, growthPct: null, postsPerWeek: null, likesPerPost: null, commentsPerPost: null, interactionsPerPost: null, engagementPct: null, ...v,
});

describe('placar de vantagem', () => {
  it('compara contagens em % e taxas em pontos percentuais', () => {
    expect(advantage(150, 100, 'count')).toBe(50);
    expect(advantage(80, 100, 'count')).toBe(-20);
    expect(advantage(0.49, 0.2, 'rate')).toBeCloseTo(0.29);
    expect(advantage(5, 0, 'count')).toBeNull();
    expect(advantage(null, 10, 'count')).toBeNull();
  });
  it('dá média, líder e posição; ausente não vira zero', () => {
    const lines = scoreboard([
      p('nos', 'proprio', { followers: 8420, engagementPct: 0.49, postsPerWeek: 3.2 }),
      p('aloo', 'concorrente', { followers: 9570, engagementPct: 0.14, postsPerWeek: 4.8 }),
      p('b', 'concorrente', { followers: 2610, engagementPct: null, postsPerWeek: 3.2 }),
    ]);
    const f = lines.find((l) => l.key === 'followers')!;
    expect(f.average).toBe(6090);
    expect(f.leader?.profileId).toBe('aloo');
    expect(f.vsAverage).toBeCloseTo(38.26, 1);
    expect(f.vsLeader).toBeCloseTo(-12.02, 1);
    expect([f.rank, f.of]).toEqual([2, 3]);
    const e = lines.find((l) => l.key === 'engagementPct')!;
    expect(e.average).toBe(0.14);
    expect(e.vsAverage).toBeCloseTo(0.35);
    expect([e.rank, e.of]).toEqual([1, 2]);
    const g = lines.find((l) => l.key === 'growthPct')!;
    expect([g.ours, g.vsAverage, g.rank]).toEqual([null, null, null]);
  });
  it('explica a coleta em linguagem simples', () => {
    const base = { postsCollected: true, lastCollectAt: '2026-12-21T09:00:00Z', lastStatus: 'ok', lastMessage: null, channel: 'instagram' };
    expect(collectHealth({ ...base, posts: 14, missing: 1 }).level).toBe('parcial');
    expect(collectHealth({ ...base, posts: 2 }).level).toBe('pequena');
    expect(collectHealth({ ...base, posts: 0 }).level).toBe('sem_dados');
    expect(collectHealth({ ...base, posts: 14 }).level).toBe('ok');
    expect(collectHealth({ ...base, posts: 14, lastStatus: 'erro', lastMessage: 'Perfil não é profissional.' }).text).toBe('Perfil não é profissional.');
    expect(collectHealth({ ...base, posts: 0, postsCollected: false, lastCollectAt: null }).level).toBe('nunca');
  });
});
