import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CompetitiveScoreboard } from './CompetitiveScoreboard';

const board = {
  channel: 'instagram', from: '2026-11-22', to: '2026-12-21',
  profiles: [
    { profileId: 'o', scope: 'proprio', brand: 'BKT', name: 'Instagram', handle: 'somosbkt', url: 'https://instagram.com/somosbkt', followers: 8420, followersOn: '2026-12-21', growthPct: 2.4, posts: 14, postsPerWeek: 3.2, likesPerPost: 37, commentsPerPost: 4, interactionsPerPost: 41, engagementPct: 0.49, lastCollectAt: '2026-12-21T09:10:00Z', lastCollectStatus: 'ok', lastCollectMessage: null, postsCollected: true },
    { profileId: 'a', scope: 'concorrente', brand: 'Aloo Telecom', name: 'Instagram', handle: 'aloo', url: 'https://instagram.com/aloo', followers: 9570, followersOn: '2026-12-21', growthPct: 0.6, posts: 2, postsPerWeek: 0.5, likesPerPost: 13.5, commentsPerPost: 0, interactionsPerPost: 13.5, engagementPct: 0.14, lastCollectAt: '2026-12-21T09:12:00Z', lastCollectStatus: 'ok', lastCollectMessage: null, postsCollected: true },
    { profileId: 'b', scope: 'concorrente', brand: 'Rival B', name: 'Instagram', handle: 'rivalb', url: 'https://instagram.com/rivalb', followers: null, followersOn: null, growthPct: null, posts: 0, postsPerWeek: 0, likesPerPost: null, commentsPerPost: null, interactionsPerPost: null, engagementPct: null, lastCollectAt: '2026-12-21T09:13:00Z', lastCollectStatus: 'erro', lastCollectMessage: '@rivalb: o perfil não é profissional.', postsCollected: false },
  ],
  own: [{ profileId: 'o', channel: 'instagram', brand: 'BKT', name: 'Instagram', startOn: '2026-11-21', endOn: '2026-12-20', stats: [{ metric: 'compartilhamentos', value: 34, previous: 36 }, { metric: 'mencoes', value: 7, previous: 5 }] }],
};
vi.mock('../../lib/api', () => ({ api: vi.fn(async () => board) }));

describe('placar de concorrentes', () => {
  it('mostra a vantagem, o @ da conta, nossas redes e a saúde da coleta', async () => {
    render(<QueryClientProvider client={new QueryClient()}><CompetitiveScoreboard channel="instagram" canCollect from="2026-11-22" to="2026-12-21" onPeriod={vi.fn()} /></QueryClientProvider>);
    expect(await screen.findByText('BKT × concorrentes · Instagram')).toBeTruthy();
    expect(screen.getAllByText('@somosbkt').length).toBeGreaterThan(0);
    expect(screen.getByText('Comparativo por perfil')).toBeTruthy();
    expect(screen.getByText('Compartilhamentos')).toBeTruthy();
    expect(screen.getByText('Amostra pequena')).toBeTruthy();
    expect(screen.getByText(/não é profissional/)).toBeTruthy();
    expect(screen.getAllByText('+204%').length).toBeGreaterThan(0);
  });
});
