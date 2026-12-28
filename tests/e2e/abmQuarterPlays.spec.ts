import { expect, test, type Page } from '@playwright/test';

/** Plano do trimestre → Plays do trimestre: criar pela tela, medir, revisar, aprovar, iniciar e ver o andamento. */
const shots = process.env.E2E_SHOTS, shot = async (page: Page, n: string) => { if (shots) await page.screenshot({ path: `${shots}/abm-qplay-${n}.png`, fullPage: true, animations: 'disabled' }); };
test('play do trimestre de ponta a ponta', async ({ page }) => {
  test.setTimeout(180_000); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login'); await page.getByLabel('E-mail').fill('carlos@yepnet.test'); await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/\/login/);
  const year = 2030 + Math.floor(Math.random() * 60);
  const plan = await (await page.request.post('/api/v1/abm/plans', { data: { year, quarter: 3, objective: 'Teste das plays' } })).json();
  const base = await (await page.request.get(`/api/v1/abm/plans/${plan.id}/base`)).json();
  await page.request.post(`/api/v1/abm/plans/${plan.id}/accounts`, { data: { contactIds: base.items.slice(0, 3).map((x: { contactId: string }) => x.contactId) } });
  await page.goto('/abm?tab=plano');
  await page.getByLabel('Trimestre', { exact: true }).selectOption({ label: `3º trimestre de ${year} · Rascunho` });
  const sec = page.getByRole('region', { name: 'Plays do trimestre' });
  await sec.getByRole('button', { name: 'Nova play' }).first().click();
  const dr = page.getByRole('dialog', { name: 'Nova play do trimestre' });
  await dr.getByLabel('Modelo da biblioteca').selectOption({ index: 1 });
  await dr.getByLabel('Nome da play no trimestre').fill(`Segurança pública ${year}`);
  await dr.getByLabel('Dono do resultado').selectOption({ index: 1 }); await dr.getByLabel('Valida a evidência').selectOption({ index: 1 });
  await dr.locator('#qp-end').fill(`${year}-09-30`);
  await dr.getByRole('button', { name: 'Marcar as filtradas' }).click();
  await dr.getByLabel('Objetivo estratégico').fill('Gerar demandas qualificadas');
  await dr.getByLabel('KPI principal').fill('Demandas qualificadas'); await dr.getByLabel('Fonte de dados').fill('CRM'); await dr.getByLabel('Regra de cálculo').fill('Contas com demanda validada');
  await dr.locator('#qp-target').fill('2'); await dr.getByLabel('Evidência exigida').fill('Registro no CRM');
  await expect(dr.getByRole('region', { name: 'Simulação das tarefas' })).toContainText('tarefa(s)');
  await expect(dr.getByText('Pronta para revisão.')).toBeVisible();
  await shot(page, 'form');
  await dr.getByRole('button', { name: 'Salvar rascunho' }).click();
  const det = page.getByRole('dialog', { name: `Segurança pública ${year}` });
  await det.getByRole('button', { name: 'Enviar para revisão' }).click(); await page.getByRole('dialog', { name: 'Enviar para revisão' }).getByRole('button', { name: 'Confirmar' }).click();
  await det.getByRole('button', { name: 'Aprovar' }).click(); await page.getByRole('dialog', { name: 'Aprovar' }).getByRole('button', { name: 'Confirmar' }).click();
  await det.getByRole('button', { name: 'Iniciar execução' }).click(); await page.getByRole('dialog', { name: 'Iniciar execução' }).getByRole('button', { name: 'Confirmar' }).click();
  await expect(det.getByText('Em execução', { exact: true })).toBeVisible();
  await expect(det.getByRole('region', { name: 'Execução' })).toContainText('0%');
  await shot(page, 'detalhe');
  await page.keyboard.press('Escape');
  await expect(sec.getByText(`Segurança pública ${year}`)).toBeVisible();
});
