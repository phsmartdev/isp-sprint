import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ContractForm, formFrom } from './ContractForm';

vi.mock('../../lib/hooks', () => ({
  useLookups: () => ({ data: { users: [], plans: [] } }),
  useSectors: () => ({ items: [] }),
}));

afterEach(cleanup);

it('mantém o cabeçalho e os campos de edição na mesma tabela rolável', () => {
  const client = new QueryClient();
  client.setQueryData(['contracts', 'commercial-owners'], { userIds: [] });
  const value = formFrom({}, { items: [] });
  value.items = Array.from({ length: 13 }, (_, i) => ({
    planId: '', description: `Produto ${i + 1}`, qty: '1', unit: '100', kind: i === 12 ? 'recorrente' : 'venda',
  }));
  const onChange = vi.fn();
  render(<QueryClientProvider client={client}><ContractForm value={value} onChange={onChange} editing /></QueryClientProvider>);

  const region = screen.getByRole('region', { name: 'Edição de produtos e serviços' });
  const table = within(region).getByRole('table');
  expect(table.querySelector('thead')?.classList.contains('sticky')).toBe(true);
  expect(within(table).getAllByRole('columnheader', { name: 'Quantidade' })).toHaveLength(1);
  const quantity = within(table).getByLabelText('Quantidade mensal (franquia) do item 13');
  fireEvent.change(quantity, { target: { value: '3' } });
  expect(onChange).toHaveBeenCalledWith({ items: [...value.items.slice(0, 12), { ...value.items[12], qty: '3' }] });
});
