import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AcceptedProposalHistory } from './AcceptedProposalHistory';
import { EconomicsTab } from './Economics';
import { setMoneyHidden } from '../../lib/privacy';

vi.mock('../intel/BusinessHealth', () => ({ BusinessImpact: () => null, useBusinessAccess: () => false }));

afterEach(() => { cleanup(); setMoneyHidden(true); });

it('abre a oportunidade da proposta em outra guia', () => {
  render(<AcceptedProposalHistory history={{
    averageMonthlyCents: 50000, monthlyCount: 1,
    items: [{ id: 'opp-1', title: 'Link dedicado', monthlyCents: 50000, oneTimeCents: 10000, recordedCents: null }],
  }} />);
  const link = screen.getByRole('link', { name: /Link dedicado/ });
  expect(link.getAttribute('href')).toBe('/opportunities/opp-1');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  expect(screen.getByText('Ticket médio mensal')).toBeTruthy();
});

it('leva ao histórico do cliente sem sair da aba de viabilidade', () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['economics', 'opp-2'], {
    acceptedHistory: { averageMonthlyCents: null, monthlyCount: 0, items: [] },
  });
  render(<QueryClientProvider client={client}><EconomicsTab oppId="opp-2" /></QueryClientProvider>);

  const history = screen.getByRole('region', { name: 'Histórico comercial do cliente' });
  history.scrollIntoView = vi.fn();
  const shortcut = screen.getByRole('button', { name: 'Visualizar quanto esse cliente costuma pagar' });
  expect(shortcut.getAttribute('aria-controls')).toBe(history.id);
  fireEvent.click(shortcut);
  expect(document.activeElement).toBe(history);
  expect(history.scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
});

it('exibe o sugerido de uma venda fechada sem confundi-lo com o ticket mensal', () => {
  setMoneyHidden(false);
  render(<AcceptedProposalHistory history={{
    averageMonthlyCents: null, monthlyCount: 0,
    items: [{ id: 'opp-3', title: 'Venda fechada', monthlyCents: null, oneTimeCents: null, recordedCents: null, suggestedMonthlyCents: 191180 }],
  }} />);
  expect(screen.getByText(/Sugerido.*1\.911,80/)).toBeTruthy();
  expect(screen.getByText('Valor aceito não registrado')).toBeTruthy();
  expect(screen.getByText('Sem mensalidade de venda registrada')).toBeTruthy();
});
