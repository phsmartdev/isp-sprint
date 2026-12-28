import { expect, test } from '@playwright/test';

/** Avaliação da play: registrar o resultado da conta com evidência, validar e ver o realizado; resultados do trimestre. */
test('resultado por conta e avaliação', async ({ page }) => {
  test.setTimeout(150_000); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login'); await page.getByLabel('E-mail').fill('carlos@yepnet.test'); await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/\/login/);
  const year = 2030 + Math.floor(Math.random() * 60);
  const me = (await (await page.request.get('/api/v1/me')).json()).user.id;
  const plan = await (await page.request.post('/api/v1/abm/plans', { data: { year, quarter: 4, objective: 'Avaliação pela tela' } })).json();
  const base = await (await page.request.get(`/api/v1/abm/plans/${plan.id}/base`)).json();
  const ids = base.items.slice(0, 2).map((x: { contactId: string }) => x.contactId);
  await page.request.post(`/api/v1/abm/plans/${plan.id}/accounts`, { data: { contactIds: ids } });
  const cand = await (await page.request.get(`/api/v1/abm/plans/${plan.id}/plays/candidates`)).json();
  const m = { objective: 'Demandas', kpi: 'Demandas qualificadas', unit: 'contas', source: 'CRM', rule: 'Demanda validada', scope: 'play', baseline: 0, baselineOn: '2026-12-01', target: 2, comparator: 'gte', windowEnd: '2026-12-20', partialRule: '', evidenceRequired: 'CRM', evidenceSources: ['crm'] };
  const qp = await (await page.request.post(`/api/v1/abm/plans/${plan.id}/plays`, { data: { playId: cand.plays[0].id, title: `Avaliação ${year}`, ownerId: me, validatorId: me, startOn: '2026-12-02', deadlineOn: '2026-12-20', contactIds: ids, measurement: m } })).json();
  for (const to of ['revisao', 'aprovado', 'em_execucao']) { const d = await (await page.request.get(`/api/v1/abm/quarter-plays/${qp.id}`)).json(); expect((await page.request.post(`/api/v1/abm/quarter-plays/${qp.id}/status`, { data: { rowVersion: d.play.rowVersion, to } })).status()).toBe(200); }
  await page.goto('/abm?tab=plano');
  await page.getByLabel('Trimestre', { exact: true }).selectOption({ label: `4º trimestre de ${year} · Rascunho` });
  await page.getByRole('region', { name: 'Plays do trimestre' }).getByText(`Avaliação ${year}`).click();
  const det = page.getByRole('dialog', { name: `Avaliação ${year}` });
  const panel = det.getByRole('region', { name: 'Resultado e avaliação' });
  await expect(panel).toContainText('Em avaliação');
  await panel.getByRole('button', { name: 'Registrar' }).first().click();
  const mo = page.getByRole('dialog', { name: /^Resultado · / });
  await mo.getByLabel('Valor realizado').fill('1');
  await mo.getByLabel(/A conta se engajou/).check(); await mo.getByLabel('Como').selectOption('reuniao');
  await mo.getByLabel('Referência').fill('Reunião registrada no CRM');
  await mo.getByRole('button', { name: 'Salvar' }).click();
  await expect(panel.getByText('Informado', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Validar', exact: true }).click();
  await expect(panel.getByText('Validado', { exact: true })).toBeVisible();
  await expect(panel).toContainText('Parcialmente bem-sucedida');
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${process.env.E2E_SHOTS ?? '/tmp'}/abm-avaliacao.png`, animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Resultados do trimestre' })).toBeVisible();
});
