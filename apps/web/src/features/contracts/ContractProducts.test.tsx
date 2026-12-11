import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { setMoneyHidden } from '../../lib/privacy';
import { ContractProducts } from './ContractProducts';
import type { Data } from './commitmentShared';

vi.mock('../../components/ui/overlay', async (original) => ({
  ...await original<typeof import('../../components/ui/overlay')>(),
  useToast: () => vi.fn(),
}));

afterEach(() => {
  cleanup();
  setMoneyHidden(true);
});

it('calcula o empenho pendente pelo valor das NEs e mantém a quantidade mensal do item', () => {
  setMoneyHidden(false);
  const client = new QueryClient();
  client.setQueryData(['commitment-control', 'contract'], {
    today: '2026-12-11',
    canManage: false,
    lines: [{ id: 'line', description: 'Manutenção do link', monthlyQty4: 30_000, unit: 'UN', balance: { toCommit4: 270_000 } }],
    commitments: [
      { id: 'current', number: '2026NE1', fiscalYear: 2026, items: [{ lineId: 'line', qty4: 30_000, adjust4: 0, valueV4: 80_000_000 }] },
      { id: 'expired', number: '2025NE1', fiscalYear: 2025, items: [{ lineId: 'line', qty4: 30_000, adjust4: 0, valueV4: 40_000_000, usedV4: 10_000_000 }] },
      { id: 'cancelled', number: '2026NE2', fiscalYear: 2026, cancelledAt: '2026-12-01', items: [{ lineId: 'line', qty4: 30_000, adjust4: 0, valueV4: 10_000_000 }] },
    ],
  } as Data);
  render(
    <QueryClientProvider client={client}>
      <ContractProducts contractId="contract" items={[{ description: 'Manutenção do link', qty: 3, unitCents: 175_560 }]} termMonths={12} validated withCommitments />
    </QueryClientProvider>,
  );

  const table = screen.getByRole('table');
  expect(within(table).queryByRole('columnheader', { name: 'Quantidade na vigência' })).toBeNull();
  expect(within(table).getByRole('columnheader', { name: 'Valor Global' })).toBeTruthy();
  const cells = within(within(table).getAllByRole('row')[1]!).getAllByRole('cell');
  expect(cells[3]?.textContent).toBe('3');
  expect(cells[7]?.textContent).toMatch(/63\.201,60/);
  expect(cells[8]?.textContent).toMatch(/8\.000,00/);
  expect(cells[9]?.textContent).toMatch(/54\.201,60/);
  expect(within(cells[9]!).getByText('27 UN')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Falta empenhar (1)' }));
  expect(within(table).getByText('Manutenção do link')).toBeTruthy();
});
