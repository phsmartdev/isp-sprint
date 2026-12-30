import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../../lib/api';
import { AdminViability } from './Viability';

vi.mock('../../lib/api', async (original) => ({ ...await original<typeof import('../../lib/api')>(), api: vi.fn() }));
vi.mock('../../components/ui/overlay', () => ({ useToast: () => vi.fn() }));
afterEach(cleanup);

it('edita a inferência de serviço e publica despesas fixas em zero, sem exibir o campo antigo', async () => {
  const current = {
    id: 'settings', validFrom: '2026-11-18', marginTargetBp: 0, marginSuggestedBp: 0, marginMaxBp: 9999,
    tmaAnnualBp: 1200, inflationAnnualBp: 0, badDebtBp: 0, commissionBp: 0,
    lossPrivateBp: 0, lossPublicBp: 0, contingencyCapexBp: 200, contingencyOpexBp: 500,
    overheadBp: 3500, incomeTaxBp: 1500, netMarginTargetBp: 2000, netMarginMinBp: 900,
    netMarginMaxBp: 4100, paybackMaxPrivate: 6, paybackMaxPublic: 12, horizonMaxMonths: 24,
  };
  const published: Record<string, unknown>[] = [];
  vi.mocked(api).mockImplementation(async (url, options) => {
    if (url === '/admin/cost-items') return { items: [], today: '2026-11-18' } as never;
    if (options?.method === 'POST') { published.push(options.body as Record<string, unknown>); return {} as never; }
    return { current, versions: [], today: '2026-11-18' } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  try {
    render(<MemoryRouter><QueryClientProvider client={client}><AdminViability /></QueryClientProvider></MemoryRouter>);
    const field = await screen.findByLabelText('Inferência custo de serviço');
    // espera todas as consultas da tela terminarem: uma resposta tardia recarrega o formulário e apagaria a edição
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect((field as HTMLInputElement).value).toBe('35');
    const companyOverhead = screen.getByLabelText('Custo mensal da estrutura compartilhada da empresa') as HTMLInputElement;
    expect(companyOverhead.value).toBe('800');
    fireEvent.change(companyOverhead, { target: { value: '950,50' } });
    fireEvent.blur(companyOverhead);
    expect(screen.queryByLabelText('Despesas fixas rateadas')).toBeNull();
    const privateTarget = screen.getByLabelText('Margem líquida esperada · Privado') as HTMLInputElement;
    expect(privateTarget.value).toBe('20');
    fireEvent.change(privateTarget, { target: { value: '6' } });
    fireEvent.blur(privateTarget);
    const privateMin = screen.getByLabelText('Margem líquida mínima (viável acima de) · Privado');
    const privateMax = screen.getByLabelText('Margem líquida máxima (viável abaixo de) · Privado');
    fireEvent.change(privateMin, { target: { value: '4' } });
    fireEvent.blur(privateMin);
    expect((screen.getByRole('button', { name: 'Publicar parâmetros' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(privateMax, { target: { value: '9' } });
    fireEvent.blur(privateMax);
    fireEvent.change(field, { target: { value: '20,5' } });
    fireEvent.blur(field);
    const protectedRate = screen.getByLabelText('Trânsito IP com Anti-DDoS');
    expect((protectedRate as HTMLInputElement).value).toBe('0,90');
    fireEvent.change(protectedRate, { target: { value: '0,95' } });
    fireEvent.blur(protectedRate);
    const minimum = screen.getByLabelText('Base mínima da faixa 1') as HTMLInputElement;
    expect(minimum.value).toBe('1000');
    fireEvent.change(minimum, { target: { value: '1400' } });
    fireEvent.blur(minimum);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Publicar parâmetros' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Publicar parâmetros' }));
    await waitFor(() => expect(published).toHaveLength(1));
    expect(published[0]?.companyOverheadMonthlyCents).toBe(95_050);
    expect(published[0]).toMatchObject({ linkCosts: { protectedTransitCentsPerMbps: 95, monthlyServiceBp: 2000, serviceBands: [{ maxMbps: 100, minimumBaseCents: 140000 }, { maxMbps: 199, minimumBaseCents: 130000 }, { maxMbps: 400, minimumBaseCents: 150000 }, { maxMbps: 700, minimumBaseCents: 170000 }, { maxMbps: null, minimumBaseCents: 130000 }] }, serviceCostBp: 2050, overheadBp: 0, contingencyCapexBp: 200, netMarginTargetBp: 2000, netMarginTargetPrivateBp: 600, netMarginMinPrivateBp: 400, netMarginMaxPrivateBp: 900 });
  } finally { client.clear(); }
});
