import { expect, test, type Page } from '@playwright/test';

/** Perfil Relatórios: relatório de módulo não liberado para a sala aparece no cadastro com o motivo e o botão de liberar. */
const shots = process.env.E2E_SHOTS, shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/sala-${name}.png`, fullPage: true, animations: 'disabled' }); };
test('sala: o cadastro avisa o relatório que não aparece na TV e libera o módulo', async ({ page }) => {
  test.setTimeout(120_000); await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/login'); await page.getByLabel('E-mail').fill('carlos@yepnet.test'); await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/\/login/);
  const headers = { origin: new URL(page.url()).origin }, note = 'Teste de ponta a ponta da sala', email = `sala-h-${Date.now().toString(36)}@yepnet.test`;
  const mods = (await (await page.request.get('/api/v1/admin/modules')).json()) as { items?: { key: string; enabled: boolean; mode: string; disabledFeatures: string[] }[] };
  const prev = (mods.items ?? []).find((m) => m.key === 'projetos');
  expect((await page.request.put('/api/v1/admin/modules/projetos', { headers, data: { enabled: true, mode: 'liberados', disabledFeatures: prev?.disabledFeatures ?? [], note } })).ok()).toBeTruthy();
  try {
    const u = await (await page.request.post('/api/v1/admin/users', { headers, data: { name: 'Sala Projetos', email, profile: 'relatorios', room: { screens: ['projetos', 'chamados_requisitados'], alerts: [], message: null, seconds: 45, teamIds: [], showMoney: false } } })).json();
    await page.goto('/settings/users'); await page.getByRole('row').filter({ hasText: 'Sala Projetos' }).getByRole('button', { name: 'Editar' }).click();
    const box = page.getByRole('region', { name: 'Relatórios que não aparecem na TV' }); await expect(box).toContainText('Carteira de projetos'); await expect(box).toContainText('liberado só para algumas pessoas'); await box.scrollIntoViewIfNeeded(); await shot(page, 'cadastro-escondido');
    await box.getByRole('button', { name: /Liberar Projetos para esta sala/ }).click(); await expect(page.getByText(/liberado para esta sala/)).toBeVisible(); await expect(box).toHaveCount(0);
  } finally {
    expect((await page.request.put('/api/v1/admin/modules/projetos', { headers, data: { enabled: prev?.enabled ?? true, mode: prev?.mode ?? 'todos', disabledFeatures: prev?.disabledFeatures ?? [], note } })).ok()).toBeTruthy();
  }
});
