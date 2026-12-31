import { expect, test, type Page } from '@playwright/test';

/** Solicitar brindes e apoios saiu do Comercial e fica no Marketing (30/12/2026). */
async function login(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: /^Conta de / })).toBeVisible();
}

test('Solicitar brindes e apoios aparece no Marketing, não no Comercial', async ({ page }) => {
  await login(page, 'carlos@yepnet.test');
  const nav = page.getByRole('navigation', { name: 'Navegação principal' });
  const group = (name: string) => nav.getByRole('button', { name, exact: true }).locator('xpath=..');
  const com = nav.getByRole('button', { name: 'Comercial', exact: true });
  if ((await com.getAttribute('aria-expanded')) !== 'true') await com.click();
  await expect(group('Comercial').getByRole('link', { name: 'Solicitar brindes e apoios' })).toHaveCount(0);
  const mkt = nav.getByRole('button', { name: 'Marketing', exact: true });
  if ((await mkt.getAttribute('aria-expanded')) !== 'true') await mkt.click();
  await group('Marketing').getByRole('link', { name: 'Solicitar brindes e apoios' }).click();
  await expect(page).toHaveURL(/\/brindes\?t=compliance/);
  await expect(group('Marketing').getByRole('link', { name: 'Solicitar brindes e apoios' })).toHaveAttribute('aria-current', 'page');
  await expect(group('Marketing').getByRole('link', { name: 'Brindes', exact: true })).not.toHaveAttribute('aria-current', 'page');
});
