import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/** RevOps Gestão no celular (ADR-148): casca, abas, larguras de telefone sem rolagem lateral, perfis fora barrados, PWA servida. */
async function login(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).not.toHaveURL(/\/login/);
}
const SHOTS = 'test-results/gestao-mobile';

test('Gestão: abre as cinco abas no celular, sem rolagem lateral em 320–430 px', async ({ page }) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'carlos@yepnet.test');
  await page.goto('/gestao-mobile/');
  const nav = page.getByRole('navigation', { name: 'Seções do RevOps Gestão' });
  await expect(nav).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Hoje', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Exige atenção' })).toBeVisible();
  for (const [tab, path] of [['Hoje', ''], ['Resultados', 'resultados'], ['Setores', 'setores'], ['Chamados', 'chamados'], ['Decisões', 'decisoes']] as const) {
    await nav.getByRole('link', { name: new RegExp(`^${tab}`) }).click();
    await expect(page).toHaveURL(new RegExp(`/gestao-mobile/${path}$`));
    await expect(page.getByRole('heading', { name: tab, exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    for (const w of [320, 375, 390, 430]) {
      await page.setViewportSize({ width: w, height: 844 });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(over, `${tab} em ${w}px`).toBeLessThanOrEqual(0);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${SHOTS}/${path || 'hoje'}-390.png`, fullPage: true });
  }
  // forecast não é inventado
  await nav.getByRole('link', { name: /^Resultados/ }).click();
  await expect(page.getByText(/Não disponível: o RevOps ainda não tem uma previsão consolidada/)).toBeVisible();
  // Chamados: duas visões separadas
  await nav.getByRole('link', { name: /^Chamados/ }).click();
  await expect(page.getByRole('tab', { name: 'Recebidos' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Requisitados' }).click();
  await expect(page).toHaveURL(/visao=requisitados/);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.screenshot({ path: `${SHOTS}/chamados-320.png`, fullPage: true });
});

test('Gestão: manifest e service worker servidos com escopo /gestao-mobile/', async ({ page, request }) => {
  const m = await request.get('/gestao-mobile/manifest.webmanifest');
  expect(m.ok()).toBe(true);
  const j = await m.json();
  expect(j).toMatchObject({ name: 'RevOps Gestão', id: '/gestao-mobile/', start_url: '/gestao-mobile/', scope: '/gestao-mobile/', display: 'standalone', lang: 'pt-BR' });
  expect(JSON.stringify(j)).not.toMatch(/token|session|sid=/i);
  const sw = await request.get('/gestao-mobile/sw.js');
  expect(sw.ok()).toBe(true);
  expect(await sw.text()).toMatch(/\/api\//);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'carlos@yepnet.test');
  await page.goto('/gestao-mobile/');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/gestao-mobile/manifest.webmanifest');
  const scope = await page.evaluate(async () => { const r = await navigator.serviceWorker?.getRegistration('/gestao-mobile/'); return r?.scope ?? null; });
  expect(scope === null || scope.endsWith('/gestao-mobile/')).toBe(true);
});

test('Gestão: Supervisor vê "Acesso restrito" e não tem o botão de instalar; Gestão tem', async ({ page }) => {
  await login(page, 'ana@yepnet.test');
  await page.goto('/gestao-mobile/');
  await expect(page.getByRole('heading', { name: 'Acesso restrito' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Seções do RevOps Gestão' })).toHaveCount(0);
  await page.goto('/');
  await page.getByRole('button', { name: /^Conta de / }).click();
  await expect(page.getByRole('menuitem', { name: 'Instalar RevOps Gestão' })).toHaveCount(0);

  await login(page, 'carlos@yepnet.test');
  await page.goto('/');
  await page.getByRole('button', { name: /^Conta de / }).click();
  await page.getByRole('menuitem', { name: 'Instalar RevOps Gestão' }).click();
  const dlg = page.getByRole('dialog', { name: 'RevOps Gestão no celular' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole('img', { name: /QR Code do endereço .*\/gestao-mobile\/$/ })).toBeVisible();
});
