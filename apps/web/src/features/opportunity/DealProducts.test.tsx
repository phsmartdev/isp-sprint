import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { emptyEconInput, type EconInput } from '@isp/domain';
import { DealProducts } from './DealProducts';
import { api } from '../../lib/api';
import type { Opportunity } from '../../lib/types';

vi.mock('../../lib/api', async (original) => ({ ...await original<typeof import('../../lib/api')>(), api: vi.fn() }));
vi.mock('../../lib/hooks', () => ({ useLookups: () => ({ data: { plans: [] } }), useDebounced: <T,>(v: T) => v }));
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('../../components/ui/overlay', async (original) => ({ ...await original<typeof import('../../components/ui/overlay')>(), useToast: () => toast }));
vi.mock('./DeliveryAddresses', () => ({ NewDeliveryAddressModal: () => null, addressLine: () => 'Endereço' }));
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((c) => c.clear()); vi.mocked(api).mockReset(); toast.mockReset(); });
const kinds = ['venda', 'servico', 'recorrencia', 'locacao'] as const;
const initial: EconInput = { ...emptyEconInput(), paybackMonths: 6, b2g: { netTargetBp: 3000 }, capex: kinds.map((kind) => ({ description: 'Investimento ' + kind, qtyMilli: 1000, unitCents: 800000, kind, impact: 'material' })), opex: [{ description: 'Operação recorrente', qtyMilli: 1000, unitCents: 10000, kind: 'recorrencia', impact: 'operacional' }] };
function setup(hidden = false, onlyMonthly = false, bid = false, referencePricing?: boolean) {
  const requests: { items: { dealKind: string; priceDefined: boolean; unitCents: number }[]; economics?: EconInput; economicsUpdatedAt?: string | null; rowVersion: number; bidMode?: string; bidGlobalCents?: number }[] = [];
  const selected = onlyMonthly ? kinds.filter((k) => k === 'recorrencia') : kinds;
  const items = selected.map((dealKind, position) => ({ id: String(position), description: 'Produto ' + dealKind, unit: 'un', qtyMilli: 1000, unitCents: 0, priceDefined: false, discountCents: 0, surchargeCents: 0, notes: null, bidUnitCents: null, fiscalDocTypeId: 'doc', dealKind, ...(referencePricing === undefined ? {} : { basketKind: dealKind, referenceUnitCents: referencePricing ? 10000 : null }) }));
  const input = { ...initial, ...(referencePricing === undefined ? {} : { scopedBaskets: { recorrencia: { termMonths: 24 } } }), capex: initial.capex.filter((c) => selected.includes(c.kind as never)) };
  const settings = { marginTargetBp: 0, tmaMonthlyBp: 10, commissionBp: 0, lossPrivateBp: 100, lossPublicBp: 100, badDebtBp: 100, contingencyCapexBp: 200, contingencyOpexBp: 500, overheadBp: 0, incomeTaxBp: 757, paybackMaxPrivate: 6, paybackMaxPublic: 12, blockOutsidePolicy: true, netMarginTargetBp: 2000, netMarginMinBp: 900, netMarginMaxBp: 9900 };
  vi.mocked(api).mockImplementation(async (url, options) => {
    if (url === '/item-units') return { id: 'u1', label: String((options?.body as { label?: string })?.label ?? '') } as never;
    if (options?.method === 'PUT') { requests.push(options.body as never); return { id: 'opp', rowVersion: 2 } as never; }
    if (url.endsWith('/items')) return { items, editable: true, rowVersion: 1, bid } as never;
    if (url.endsWith('/economics')) return { input: hidden ? null : input, editable: !hidden, financeHidden: hidden, settings: hidden ? null : settings, publicSector: false, emitter: { name: 'Filial de teste' }, fiscal: { today: '2026-12-04', branchId: 'branch', envelopes: [], basketDocs: [{ id: 'doc', name: 'NFS-E · Serviço', fiscalKind: 'servico', complete: true, percentBp: 1000, fixedCents: 0 }] } } as never;
    if (url.startsWith('/catalog-search?type=produto')) return { items: [{ id: 'p1', name: 'Link dedicado 100 Mb', unit: 'un', createdAt: '2026-10-01T15:00:00Z', lastPriceCents: 150000, fiscalDocTypeId: 'doc', fiscalDoc: 'NFS-E · Serviço', lastContract: { id: 'c1', label: 'CT-2026/10' } }] } as never;
    if (url.startsWith('/catalog-search?type=custo')) return { items: [{ id: 'k1', name: 'Cabo 01FO', unit: 'm', kind: 'investimento', impact: 'material', createdAt: '2026-09-01T00:00:00Z', lastPriceCents: 150, fiscalDoc: null, lastContract: null }] } as never;
    if (url === '/fiscal-docs') return { items: [{ id: 'doc', branchId: 'branch', fiscalKind: 'servico', code: 'NFS-E', name: 'Serviço', rates: { percentBp: 1000, fixedCents: 0, complete: true } }] } as never;
    return { items: [] } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }); clients.push(client);
  render(<MemoryRouter><QueryClientProvider client={client}><DealProducts opp={{ id: 'opp', branchId: 'branch', saleKind: 'venda_consultiva', referencePricing } as Opportunity} /></QueryClientProvider></MemoryRouter>);
  return requests;
}
describe('produtos e custos por tipo de negócio', () => {
  it('número do item editável e medida própria (UST) cadastrada na hora — ADR-150', async () => {
    const requests = setup(false, true, false, false);
    const recurrence = within(await screen.findByRole('region', { name: 'Negociação Recorrência' }));
    fireEvent.change(recurrence.getByLabelText(/^Número do item /), { target: { value: '7' } });
    const unit = recurrence.getAllByRole('combobox').find((el) => el.getAttribute('aria-label')?.startsWith('Medida '))!;
    fireEvent.change(unit, { target: { value: '__nova' } });
    fireEvent.change(await recurrence.findByLabelText('Nova medida'), { target: { value: 'UST' } });
    fireEvent.click(recurrence.getByRole('button', { name: 'Ok' }));
    await waitFor(() => expect(recurrence.getAllByRole('combobox').find((el) => el.getAttribute('aria-label')?.startsWith('Medida '))).toHaveProperty('value', 'x:UST'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar produtos e custos' })[0]!);
    await waitFor(() => expect(requests[0]?.items).toContainEqual(expect.objectContaining({ itemCode: '7', unit: 'un', unitLabel: 'UST' })));
  });
  it('abre catálogo sem herdar preço, oculta tipo por produto e salva preço referência separado', async () => {
    const requests = setup(false, true, false, true);
    const recurrence = await screen.findByRole('region', { name: 'Negociação Recorrência' });
    expect(within(recurrence).getByText('Filial de teste')).toBeTruthy();
    expect((within(recurrence).getByLabelText('Documento fiscal de Recorrência') as HTMLSelectElement).value).toBe('doc');
    fireEvent.click(within(recurrence).getByRole('button', { name: 'Adicionar produto ou serviço' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Selecionar Link dedicado 100 Mb' }));
    expect(within(recurrence).queryByLabelText('Tipo de negócio de Link dedicado 100 Mb')).toBeNull();
    expect((within(recurrence).getByLabelText('Valor Link dedicado 100 Mb') as HTMLInputElement).value).toBe('');
    fireEvent.change(within(recurrence).getByLabelText('Preço referência Link dedicado 100 Mb'), { target: { value: '0,00' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar produtos e custos' })[0]!);
    await waitFor(() => expect(requests[0]?.items).toContainEqual(expect.objectContaining({ description: 'Link dedicado 100 Mb', basketKind: 'recorrencia', priceDefined: false, referenceUnitCents: 0 })));
  });
  it('envia banda em Gbps normalizada, proteção e os custos mensais da cesta', async () => {
    const requests = setup(false, true, false, false);
    const recurrence = within(await screen.findByRole('region', { name: 'Negociação Recorrência' }));
    fireEvent.change(recurrence.getByLabelText('Unidade de banda de Produto recorrencia'), { target: { value: 'Gbps' } });
    fireEvent.change(recurrence.getByLabelText('Banda de Produto recorrencia'), { target: { value: '1' } });
    fireEvent.click(recurrence.getByLabelText('Proteção Anti-DDoS de Produto recorrencia'));
    fireEvent.click(recurrence.getByRole('button', { name: 'Adicionar postes' }));
    fireEvent.click(recurrence.getByRole('button', { name: 'Adicionar IP público' }));
    expect((await recurrence.findByLabelText('Custos de trânsito dos produtos')).textContent).toContain('1 × 1.000 Mbps');
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar produtos e custos' })[0]!);
    await waitFor(() => expect(requests[0]?.items).toContainEqual(expect.objectContaining({
      linkBandwidthMilliMbps: 1_000_000, linkProtected: true,
    })));
    expect(requests[0]?.economics?.opex).toEqual(expect.arrayContaining([
      expect.objectContaining({ description: 'Aluguel de postes', unitCents: 1000 }),
      expect.objectContaining({ description: 'IPv4 público', unitCents: 3000 }),
    ]));
    expect(requests[0]?.economics?.opex).toHaveLength(3);
  });
  it('mantém as ações de produtos e custos em grupos separados', async () => {
    const requests = setup(false, true);
    const recurrence = await screen.findByRole('region', { name: 'Negociação Recorrência' });
    const productActions = within(recurrence).getByRole('group', { name: 'Ações dos produtos da proposta' });
    const costActions = within(recurrence).getByRole('group', { name: 'Ações de custos da negociação' });
    expect(within(productActions).getByRole('button', { name: 'Colar produtos do Excel' })).toBeTruthy();
    expect(within(productActions).getByLabelText('Importar produtos de Recorrência')).toBeTruthy();
    expect(within(costActions).getByRole('button', { name: 'Adicionar custo' })).toBeTruthy();
    expect(within(recurrence).getByRole('button', { name: 'Colar custos do Excel' })).toBeTruthy();
    const costImport = within(costActions).getByLabelText('Importar custos de Recorrência');
    const file = Object.assign(new File([], 'custos.csv'), { text: async () => 'Descrição;Quantidade;Valor unitário\nCabo importado;2;15,00' });
    fireEvent.change(costImport, { target: { files: [file] } });
    await within(recurrence).findByDisplayValue('Cabo importado');
    fireEvent.click(within(productActions).getByRole('button', { name: 'Adicionar produto ou serviço' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cadastrar item novo' }));
    fireEvent.change(within(recurrence).getByLabelText('Produto ou serviço 1.2'), { target: { value: 'Produto adicionado' } });
    fireEvent.change(within(recurrence).getByLabelText('Valor unitário do custo 1'), { target: { value: '200,00' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar produtos e custos' })[0]!);
    await waitFor(() => expect(requests[0]?.economics?.capex[0]?.unitCents).toBe(20000));
    expect(requests[0]?.economics?.capex).toContainEqual(expect.objectContaining({ description: 'Cabo importado', unitCents: 1500 }));
    expect(requests[0]?.items).toHaveLength(2);
  });
  it('busca no catálogo em pop-up: mostra cadastro, último contrato, documento e último preço; só o preço é editável', async () => {
    const requests = setup(false, true);
    const recurrence = await screen.findByRole('region', { name: 'Negociação Recorrência' });
    fireEvent.click(within(recurrence).getByRole('button', { name: 'Adicionar produto ou serviço' }));
    const results = await screen.findByRole('table', { name: 'Resultados de produto ou serviço' });
    expect(within(results).getByText('CT-2026/10')).toBeTruthy();
    expect(within(results).getByText('NFS-E · Serviço')).toBeTruthy();
    expect(within(results).getByText('01/10/2026')).toBeTruthy();
    fireEvent.click(within(results).getByRole('button', { name: 'Selecionar Link dedicado 100 Mb' }));
    const price = await screen.findByLabelText('Valor unitário nesta negociação') as HTMLInputElement;
    expect(price.value).toBe('1.500,00');
    fireEvent.change(price, { target: { value: '1.400,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Incluir na negociação' }));
    const name = await within(recurrence).findByDisplayValue('Link dedicado 100 Mb') as HTMLInputElement;
    expect(name.readOnly).toBe(true);
    expect((within(recurrence).getByLabelText('Valor Link dedicado 100 Mb') as HTMLInputElement).value).toBe('1.400,00');
    fireEvent.change(within(recurrence).getByLabelText('Valor Produto recorrencia'), { target: { value: '100,00' } });
    // custo do catálogo: descrição e medida travadas, preço sugerido pelo último uso
    fireEvent.click(within(recurrence).getByRole('button', { name: 'Adicionar custo' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Selecionar Cabo 01FO' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Incluir na negociação' }));
    const cost = await within(recurrence).findByDisplayValue('Cabo 01FO') as HTMLInputElement;
    expect(cost.readOnly).toBe(true);
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar produtos e custos' })[0]!);
    await waitFor(() => expect(requests[0]).toBeTruthy());
    expect(requests[0]!.items).toContainEqual(expect.objectContaining({ description: 'Link dedicado 100 Mb', unitCents: 140000, fiscalDocTypeId: 'doc' }));
    expect(requests[0]!.economics?.capex).toContainEqual(expect.objectContaining({ description: 'Cabo 01FO', unitCents: 150, costItemId: 'k1' }));
  });
  it('separa Instalação, Venda, Aluguel e Recorrência; Quando distingue único e mensal', async () => {
    setup();
    const installation = await screen.findByRole('region', { name: 'Negociação Instalação' });
    expect(screen.getAllByRole('radiogroup', { name: /Tipo de negócio/ })).toHaveLength(4);
    expect(within(installation).getByRole('radio', { name: 'Instalação' }).getAttribute('aria-checked')).toBe('true');
    expect((within(installation).getByLabelText('Quando do custo 1') as HTMLSelectElement).disabled).toBe(true);
    const recurrence = screen.getByRole('region', { name: 'Negociação Recorrência' });
    expect((within(recurrence).getByLabelText('Quando do custo 1') as HTMLSelectElement).value).toBe('unico');
    expect((within(recurrence).getByLabelText('Quando do custo 2') as HTMLSelectElement).value).toBe('mensal');
    expect(within(recurrence).getByRole('columnheader', { name: 'Quando' })).toBeTruthy();
    expect(within(recurrence).queryByRole('columnheader', { name: 'Perfil de custo' })).toBeNull();
  });
  it('salva produtos e custos juntos e preserva margem, payback e ausência de valores', async () => {
    const requests = setup();
    const recurrence = await screen.findByRole('region', { name: 'Negociação Recorrência' });
    fireEvent.change(within(recurrence).getByLabelText('Quando do custo 1'), { target: { value: 'mensal' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar produtos e custos' })[0]!);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]!.economics!.capex.map((c) => c.kind)).not.toContain('recorrencia');
    expect(requests[0]!.economics!.opex.filter((c) => c.kind === 'recorrencia')).toHaveLength(2);
    expect(requests[0]!.economics).toMatchObject({ paybackMonths: 6, b2g: { netTargetBp: 3000 } });
    expect(requests[0]!.items.every((i) => !i.priceDefined && i.unitCents === 0)).toBe(true);
    expect(requests[0]!.items.map((i) => i.dealKind)).toEqual(kinds);
  });
  it('envia a versão que deu origem ao formulário após uma atualização em outra tela', async () => {
    const requests = setup(false, true);
    const recurrence = await screen.findByRole('region', { name: 'Negociação Recorrência' });
    fireEvent.change(within(recurrence).getByLabelText('Valor unitário do custo 2'), { target: { value: '540,00' } });
    const client = clients.at(-1)!;
    act(() => {
      client.setQueryData<object>(['opp-items', 'opp'], (data) => ({ ...data, rowVersion: 2 }));
      client.setQueryData<object>(['economics', 'opp'], (data) => ({ ...data, saved: { updatedAt: '2026-12-04T12:00:00.000Z' } }));
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar produtos e custos' })[0]!);
    await waitFor(() => expect(requests[0]).toMatchObject({ rowVersion: 1, economicsUpdatedAt: null, economics: { paybackMonths: 6, opex: [expect.objectContaining({ kind: 'recorrencia', unitCents: 54000 })] } }));
  });
  it('cola custos únicos e mensais na mesma negociação sem reclassificar produtos', async () => {
    const requests = setup();
    const recurrence = await screen.findByRole('region', { name: 'Negociação Recorrência' });
    fireEvent.click(within(recurrence).getByRole('button', { name: 'Colar custos do Excel' }));
    fireEvent.change(screen.getByLabelText('Custos colados'), { target: { value: 'Descrição\tQuantidade\tValor unitário\tFrequência\nCabo colado\t2\t20,00\tÚnico\nLink terceiro\t1\t50,00\tMensal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Incluir custos' }));
    await screen.findByDisplayValue('Link terceiro');
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar produtos e custos' })[0]!);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]!.economics!.capex.find((c) => c.description === 'Cabo colado')).toMatchObject({ kind: 'recorrencia', qtyMilli: 2000, unitCents: 2000 });
    expect(requests[0]!.economics!.opex.find((c) => c.description === 'Link terceiro')).toMatchObject({ kind: 'recorrencia', unitCents: 5000 });
  });
  it('não transforma custo mensal em único ao trocar o tipo sem ajuste explícito', async () => {
    setup(false, true);
    const recurrence = await screen.findByRole('region', { name: 'Negociação Recorrência' });
    fireEvent.click(within(recurrence).getByRole('radio', { name: 'Instalação' }));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ tone: 'error', message: expect.stringContaining('coluna Quando') }));
    expect(screen.queryByRole('region', { name: 'Negociação Instalação' })).toBeNull();
    fireEvent.change(within(recurrence).getByLabelText('Quando do custo 2'), { target: { value: 'unico' } });
    fireEvent.click(within(recurrence).getByRole('radio', { name: 'Instalação' }));
    expect(screen.getByRole('region', { name: 'Negociação Instalação' })).toBeTruthy();
  });
  it('sem permissão financeira mantém produtos sem consultar ou sobrescrever custos', async () => {
    const requests = setup(true);
    const sale = await screen.findByRole('region', { name: 'Negociação Venda' });
    expect(screen.queryByText('Custos da negociação')).toBeNull();
    expect(vi.mocked(api).mock.calls.some(([url]) => url === '/cost-items')).toBe(false);
    fireEvent.change(within(sale).getByDisplayValue('Produto venda'), { target: { value: 'Produto corrigido' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar produtos e custos' })[0]!);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]!.economics).toBeUndefined();
  });
  it('move um produto para outro tipo mantendo os custos em sua cesta de origem', async () => {
    const requests = setup();
    const sale = await screen.findByRole('region', { name: 'Negociação Venda' });
    fireEvent.click(within(sale).getByRole('button', { name: 'Editar valores' }));
    fireEvent.change(screen.getByLabelText('Tipo de negócio de Produto venda'), { target: { value: 'servico' } });
    expect(within(screen.getByRole('region', { name: 'Negociação Instalação' })).getByDisplayValue('Produto venda')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar produtos e custos' })[0]!);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]!.items.filter((i) => i.dealKind === 'servico')).toHaveLength(2);
    expect(requests[0]!.economics!.capex.find((c) => c.description === 'Investimento venda')!.kind).toBe('venda');
  });

  it('mantém lances globais e permite recolher os valores na licitação', async () => {
    const requests = setup(false, false, true);
    const sale = await screen.findByRole('region', { name: 'Negociação Venda' });
    expect(within(sale).getByLabelText('Valor Produto venda')).toBeTruthy();
    fireEvent.click(within(sale).getByRole('button', { name: 'Ocultar valores' }));
    expect(within(sale).queryByLabelText('Valor Produto venda')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Global' }));
    fireEvent.change(screen.getByLabelText('Lance global'), { target: { value: '2000,00' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar produtos e custos' })[0]!);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toMatchObject({ bidMode: 'global', bidGlobalCents: 200000 });
  });

});
