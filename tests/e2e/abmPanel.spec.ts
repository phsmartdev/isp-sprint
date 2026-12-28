import { expect, test } from '@playwright/test';

/** Painel ABM: três camadas com base e fonte; indisponível nunca vira zero. */
test('painel ABM do trimestre', async ({ page }) => {
  test.setTimeout(120_000); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login'); await page.getByLabel('E-mail').fill('carlos@yepnet.test'); await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/login/);
  const year = 2030 + Math.floor(Math.random() * 60);
  const plan = await (await page.request.post('/api/v1/abm/plans', { data: { year, quarter: 2, objective: 'Painel pela tela' } })).json();
  const base = await (await page.request.get(`/api/v1/abm/plans/${plan.id}/base`)).json();
  await page.request.post(`/api/v1/abm/plans/${plan.id}/accounts`, { data: { contactIds: base.items.slice(0, 3).map((x: { contactId: string }) => x.contactId) } });
  await page.goto('/abm?tab=painel');
  await page.getByLabel('Trimestre', { exact: true }).selectOption({ label: `2º trimestre de ${year} · Rascunho` });
  const strat = page.getByRole('region', { name: 'Estratégico' });
  await expect(strat).toContainText('Taxa de ganho');
  await expect(strat.getByText('Receita realizada', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Tático' })).toContainText('de 3 contas-alvo');
  await expect(page.getByRole('region', { name: 'Operacional' })).toContainText('Ações das plays: indisponível');
  await page.screenshot({ path: `${process.env.E2E_SHOTS ?? '/tmp'}/abm-painel.png`, fullPage: true, animations: 'disabled' });
});
