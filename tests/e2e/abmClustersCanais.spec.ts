import { expect, test, type Page } from '@playwright/test';

/** ABM fase 2: aba Canais (catálogo e matriz), ficha ABM da conta aberta pelo plano (cluster, hipótese, evidência) e celular. */
const shots = process.env.E2E_SHOTS, shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/abm-f2-${name}.png`, fullPage: true, animations: 'disabled' }); };
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
test('Canais, clusters e ficha ABM', async ({ page }) => {
  test.setTimeout(160_000); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login'); await page.getByLabel('E-mail').fill('carlos@yepnet.test'); await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/\/login/);
  // canais
  await page.goto('/abm?tab=canais');
  await expect(page.getByRole('region', { name: 'Matriz de prioridade por Tier' })).toBeVisible();
  const prop = page.getByRole('region', { name: 'Canais Próprios' });
  await prop.getByRole('button', { name: 'Editar Blog' }).click();
  const dr = page.getByRole('dialog', { name: /Canal · Blog/ });
  await dr.getByLabel('Status').selectOption('ativo'); await expect(dr.getByText('Para ativar, defina o responsável.')).toBeVisible();
  await dr.getByLabel('Responsável').selectOption({ index: 1 }); await dr.getByLabel('KPI').fill('Visitas das contas-alvo');
  await dr.getByRole('button', { name: 'Salvar' }).click(); await expect(prop.getByText('Visitas das contas-alvo')).toBeVisible();
  await shot(page, 'canais');
  // plano com uma conta e a ficha
  const year = 2030 + Math.floor(Math.random() * 60);
  const plan = await (await page.request.post('/api/v1/abm/plans', { data: { year, quarter: 2, objective: 'Teste da ficha' } })).json();
  const base = await (await page.request.get(`/api/v1/abm/plans/${plan.id}/base`)).json();
  await page.request.post(`/api/v1/abm/plans/${plan.id}/accounts`, { data: { contactIds: [base.items[0].contactId] } });
  await page.goto('/abm?tab=plano');
  await page.getByLabel('Trimestre', { exact: true }).selectOption({ label: `2º trimestre de ${year} · Rascunho` });
  await page.getByRole('region', { name: 'Contas-alvo do trimestre' }).getByRole('button', { name: base.items[0].name, exact: true }).click();
  const fi = page.getByRole('dialog', { name: /Ficha ABM/ });
  await expect(fi.getByRole('region', { name: 'Resumo do CRM' })).toBeVisible();
  await fi.getByRole('group', { name: 'Clusters da conta' }).getByRole('button', { name: 'Educação' }).click();
  await expect(fi.getByRole('group', { name: 'Clusters da conta' }).getByRole('button', { name: 'Educação' })).toHaveAttribute('aria-pressed', 'true');
  await fi.getByLabel('Hipótese', { exact: true }).fill('Rede escolar precisa de conectividade estável para as provas digitais.');
  await fi.getByLabel('Próxima ação', { exact: true }).fill('Reunião diagnóstica com a Secretaria');
  await fi.getByRole('button', { name: 'Salvar ficha' }).click(); await expect(fi.getByText('Conta sem próximo passo.')).toHaveCount(0);
  await fi.getByRole('button', { name: 'Nova evidência' }).click();
  const ev = page.getByRole('dialog', { name: 'Nova evidência' });
  await ev.getByLabel('Link (opcional)').fill('javascript:alert(1)'); await expect(ev.getByText('Use um link que comece com http:// ou https://')).toBeVisible();
  await ev.getByLabel('Link (opcional)').fill('https://exemplo.gov.br/plano-educacao'); await ev.getByLabel('Observação').fill('Plano municipal de educação prevê conectividade nas escolas.');
  await ev.getByRole('button', { name: 'Registrar' }).click();
  await expect(fi.getByText('Plano municipal de educação prevê conectividade nas escolas.')).toBeVisible();
  await shot(page, 'ficha');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Contas-alvo do trimestre' }).getByText('Educação')).toBeVisible();
  // celular
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/abm?tab=canais'); await expect(page.getByRole('region', { name: 'Canais Próprios' })).toBeVisible(); await noOverflow(page); await shot(page, 'canais-celular');
});
