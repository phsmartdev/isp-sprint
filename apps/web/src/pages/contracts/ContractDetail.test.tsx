import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../lib/api';
import { setMoneyHidden } from '../../lib/privacy';
import { ContractDetailPage } from './ContractDetail';

vi.mock('../../auth/AuthProvider', () => ({ useAuth: () => ({ can: () => false, feature: () => false }) }));
vi.mock('../../lib/api', async (original) => ({ ...await original<typeof import('../../lib/api')>(), api: vi.fn() }));
vi.mock('../../features/offices/ContractOffices', () => ({ OfficesList: () => null, IssueOfficeModal: () => null }));
vi.mock('../../components/ui/overlay', async (original) => ({
  ...await original<typeof import('../../components/ui/overlay')>(), useToast: () => vi.fn(),
}));

afterEach(() => {
  cleanup();
  setMoneyHidden(true);
  vi.mocked(api).mockReset();
});

it('mostra o valor Executado no cabeçalho do contrato por medição', async () => {
  setMoneyHidden(false);
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['contract', 'ct1'], {
    id: 'ct1', code: 1, kind: 'publico', billingType: 'medicao', stage: 'vigente',
    contactId: 'cliente', contact: { name: 'Cliente de teste' },
    current: { number: '34/2025', totalCents: 1_232_546_462, items: [] },
    processes: [], alerts: [], versions: [], permissions: {}, pendencies: { alerts: 0, steps: 0 }, daysLeft: null,
  });
  vi.mocked(api).mockResolvedValue({
    totals: { executed: 5_000_000_000, pending: 69_239_400 },
    lines: [], commitments: [], today: '2026-12-11',
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/contracts/ct1']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes><Route path="/contracts/:id" element={<ContractDetailPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  const situation = screen.getByRole('region', { name: 'Situação' });
  expect(within(situation).getByText('Saldo contratado')).toBeTruthy();
  expect(await within(situation).findByText(/506\.923,94/)).toBeTruthy();
  expect(within(situation).queryByText(/12\.325\.464,62/)).toBeNull();
  expect(api).toHaveBeenCalledWith('/contracts/ct1/commitment-control');
});
