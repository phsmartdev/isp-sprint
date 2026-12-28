import { expect, test } from '@playwright/test';

/** Investimento e retorno da play: estimar custo (previsto) e ver os indicadores; card do trimestre no plano. */
test('investimento e retorno da play', async ({ page }) => {
  test.setTimeout(150_000); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login'); await page.getByLabel('E-mail').fill('carlos@yepnet.test'); await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/\/login/);
  const year = 2030 + Math.floor(Math.random() * 60);
  const me = (await (await page.request.get('/api/v1/me')).json()).user.id;
  const plan = await (await page.request.post('/api/v1/abm/plans', { data: { year, quarter: 4, objective: 'Investimento pela tela' } })).json();
  const base = await (await page.request.get(`/api/v1/abm/plans/${plan.id}/base`)).json();
  const ids = base.items.slice(0, 2).map((x: { contactId: string }) => x.contactId);
  await page.request.post(`/api/v1/abm/plans/${plan.id}/accounts`, { data: { contactIds: ids } });
  const cand = await (await page.request.get(`/api/v1/abm/plans/${plan.id}/plays/candidates`)).json();
  const m = { objective: 'Demandas', kpi: 'Demandas qualificadas', unit: 'contas', source: 'CRM', rule: 'Demanda validada', scope: 'play', baseline: 0, baselineOn: '2026-12-01', target: 2, comparator: 'gte', windowEnd: '2026-12-20', partialRule: '', evidenceRequired: 'CRM', evidenceSources: ['crm'] };
  const qp = await (await page.request.post(`/api/v1/abm/plans/${plan.id}/plays`, { data: { playId: cand.plays[0].id, title: `Investimento ${year}`, ownerId: me, validatorId: me, startOn: '2026-12-02', deadlineOn: '2026-12-20', contactIds: ids, measurement: m } })).json();
  for (const to of ['revisao', 'aprovado', 'em_execucao']) { const d = await (await page.request.get(`/api/v1/abm/quarter-plays/${qp.id}`)).json(); expect((await page.request.post(`/api/v1/abm/quarter-plays/${qp.id}/status`, { data: { rowVersion: d.play.rowVersion, to } })).status()).toBe(200); }
  await page.request.post('/api/v1/budget/setup');
  const cc = await (await page.request.post('/api/v1/budget/cost-centers', { data: { code: `E${String(year).slice(-2)}${Date.now().toString(36).slice(-3)}`, name: `Marketing ABM ${year}`, leaderId: me, executorIds: [me] } })).json();
  await page.goto('/abm?tab=plano');
  await page.getByLabel('Trimestre', { exact: true }).selectOption({ label: `4º trimestre de ${year} · Rascunho` });
  await page.getByRole('region', { name: 'Plays do trimestre' }).getByText(`Investimento ${year}`).click();
  const det = page.getByRole('dialog', { name: `Investimento ${year}` });
  const panel = det.getByRole('region', { name: 'Investimento e retorno' });
  await expect(panel).toContainText('ROI financeiro');
  await expect(panel).toContainText('Em apuração');
  await panel.getByRole('button', { name: 'Estimar custo' }).click();
  const mo = page.getByRole('dialog', { name: 'Estimar custo da ativação' });
  await mo.getByLabel('Ativação ou item').fill('Café da manhã com secretários');
  await mo.getByLabel('Quantidade').fill('2');
  await mo.getByLabel('Custo unitário').fill('1500,00');
  await mo.getByLabel('Centro de custo').selectOption(cc.id);
  await mo.getByLabel('Conta orçamentária').selectOption({ index: 1 });
  await mo.getByRole('button', { name: 'Salvar' }).click();
  await expect(panel).toContainText('2 × R$');
  await expect(panel.getByText('R$ 3.000,00').first()).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${process.env.E2E_SHOTS ?? '/tmp'}/abm-investimento.png`, animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Investimento do trimestre' })).toBeVisible();
  // requisição de compra aberta a partir da play: chega preenchida e ligada à play
  await page.getByRole('region', { name: 'Plays do trimestre' }).getByText(`Investimento ${year}`).click();
  await det.getByRole('region', { name: 'Investimento e retorno' }).getByRole('link', { name: 'Abrir requisição' }).click();
  const pm = page.getByRole('dialog', { name: 'Novo pedido de compra' });
  await expect(pm).toContainText(`Pedido ligado à play ABM “Investimento ${year}”`);
  await expect(pm.getByLabel('O que comprar')).toHaveValue(`Play ABM: Investimento ${year}`);
  await pm.getByLabel('Valor estimado (R$)').fill('800,00');
  await page.screenshot({ path: `${process.env.E2E_SHOTS ?? '/tmp'}/abm-requisicao.png`, animations: 'disabled' });
  await pm.getByRole('button', { name: /Salvar|Enviar|Abrir pedido|Criar/ }).last().click();
  await expect(page.getByRole('region', { name: 'Pedidos de compra' }).getByText(`Play ABM: Investimento ${year}`)).toBeVisible();
});
