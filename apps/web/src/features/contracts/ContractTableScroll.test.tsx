import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ContractTableScroll } from './ContractTableScroll';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('mede até a 12ª linha e volta ao topo ao trocar o filtro', () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const top = 40;
    const bottom = this.textContent === 'Item 12' ? 520 : top;
    return { top, bottom } as DOMRect;
  });
  const list = (size: number, filter: boolean) => (
    <ContractTableScroll label="Itens do contrato" resetKey={filter}>
      <table>
        <thead><tr><th>Descrição</th></tr></thead>
        <tbody>{Array.from({ length: size }, (_, index) => <tr key={index}><td>Item {index + 1}</td></tr>)}</tbody>
      </table>
    </ContractTableScroll>
  );

  const { rerender } = render(list(16, false));
  const viewport = screen.getByRole('region', { name: 'Itens do contrato' });
  expect(viewport.style.maxHeight).toBe('min(70vh, 480px)');
  expect(within(viewport).getByText('Item 16')).toBeTruthy();
  viewport.scrollTop = 110;
  rerender(list(5, true));
  expect(viewport.scrollTop).toBe(0);
  expect(viewport.style.maxHeight).toBe('');
});
