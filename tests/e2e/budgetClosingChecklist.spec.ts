import { expect, test, type Page } from '@playwright/test';

/** Orçamento, fase 5: o fechamento mostra o checklist calculado dos fatos do mês e as versões. */
const shots = process.env.E2E_SHOTS, shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/fechamento-${name}.png`, fullPage: true, animations: 'disabled' }); };
test('fechamento: checklist calculado, sem marcação manual', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/login'); await page.getByLabel('E-mail').fill('carlos@yepnet.test'); await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/\/login/);
  await page.request.post('/api/v1/budget/setup', { headers: { origin: new URL(page.url()).origin } });
  await page.goto('/orcamento?t=fechamento'); const list = page.getByRole('region', { name: 'Checklist do fechamento' });
  await expect(list).toBeVisible(); for (const l of ['Lançamentos do mês decididos', 'Desvios justificados', 'Documentos das despesas validados', 'Pagamentos do mês conciliados', 'Reservas de compra conferidas', 'Possíveis despesas em dobro tratadas']) await expect(list.getByText(l)).toBeVisible();
  await expect(list.getByRole('checkbox')).toHaveCount(0);
  await shot(page, 'checklist'); await page.setViewportSize({ width: 390, height: 844 }); await shot(page, 'celular');
});
