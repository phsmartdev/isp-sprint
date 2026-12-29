import { expect, test, type Page } from '@playwright/test';

/** Novo painel de Sucesso do Cliente e a entidade do GLPI na conta e no contrato (GLPI 11 simulado, porta 3398). */
const SHOTS = process.env.E2E_SHOTS;
const GLPI = 'http://127.0.0.1:3398';
async function login(page: Page, email: string, password = 'Sprint@2026') {
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: /^Conta de / })).toBeVisible();
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const glpiDate = (d: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(d).replace('T', ' ');

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await login(page, 'carlos@yepnet.test');
  await page.request.put('/api/v1/admin/integrations/glpi', { headers: { origin: new URL(page.url()).origin }, data: { enabled: false, config: {}, secrets: {} } });
  await page.close();
});

test('CS: entidade do GLPI na conta e no contrato, chamados na carteira e o novo painel', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'carlos@yepnet.test');
  const o = { origin: new URL(page.url()).origin };
  expect((await page.request.put('/api/v1/admin/integrations/glpi', { headers: o, data: { enabled: true, config: { baseUrl: GLPI, clientId: 'isp-sprint', username: 'integracao' }, secrets: { clientSecret: 'glpi-secret', password: 'Integra@2026' } } })).ok()).toBe(true);
  const st = Date.now().toString(36).slice(-5);
  // no GLPI, no Hospital São Lucas (entidade 4): um chamado aberto com prazo vencido e um solucionado
  const old = new Date(Date.now() - 2 * 86_400_000);
  await page.request.post(`${GLPI}/__test/seed`, { data: { name: `Link instável ${st}`, entity: 4, date: glpiDate(old), resolution_date: glpiDate(new Date(Date.now() - 86_400_000)), team: [{ type: 'Group', id: 11 }] } });
  await page.request.post(`${GLPI}/__test/seed`, { data: { name: `Troca de roteador ${st}`, entity: 4, status: 5, date: glpiDate(old), date_solve: glpiDate(new Date(Date.now() - 86_400_000)), team: [{ type: 'Group', id: 11 }] } });

  // uma conta com contrato
  const ct = (await (await page.request.get('/api/v1/contracts?pageSize=1')).json()).items[0] as { id: string; contactId: string };

  // na conta: vincular a entidade e ver os chamados
  await page.goto(`/customers/${ct.contactId}?t=atendimentos`);
  const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Entidade no GLPI' }) });
  await panel.getByRole('button', { name: /Vincular entidade|Trocar entidade/ }).click();
  const dlg = page.getByRole('dialog', { name: 'Vincular entidade do GLPI à conta' });
  await dlg.getByLabel('Buscar entidade').fill('hospital');
  await dlg.getByLabel('Entidade', { exact: true }).selectOption({ label: 'Raiz > Clientes > Hospital São Lucas (#4)' });
  await dlg.getByRole('button', { name: 'Vincular' }).click();
  await expect(page.getByText('Entidade vinculada e chamados lidos.')).toBeVisible();
  await expect(panel.getByRole('list', { name: 'Entidades vinculadas' }).getByText('Raiz > Clientes > Hospital São Lucas')).toBeVisible();
  await expect(panel.getByText(`Link instável ${st}`)).toBeVisible();
  const kpis = panel.getByRole('list', { name: 'Resumo dos chamados' });
  await expect(kpis.getByRole('listitem').filter({ has: page.getByText('Com prazo vencido', { exact: true }) })).toContainText('1');
  await expect(kpis.getByRole('listitem').filter({ has: page.getByText('Resolvidos no período', { exact: true }) })).toContainText('1');
  await expect(kpis.getByRole('listitem').filter({ has: page.getByText('Tempo médio de solução', { exact: true }) })).toContainText('1 dia');
  await expect(panel.getByText(`Troca de roteador ${st}`)).toBeHidden();
  await panel.getByLabel('Só os abertos').uncheck();
  await expect(panel.getByText(`Troca de roteador ${st}`)).toBeVisible();
  await shot(page, 'conta-glpi');

  // no contrato: sem entidade própria, valem as da conta
  await page.goto(`/contracts/${ct.id}`);
  await page.getByRole('tab', { name: 'Chamados (GLPI)' }).click();
  const cp = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Entidade no GLPI' }) });
  await expect(cp.getByText('· da conta')).toBeVisible();
  await expect(cp.getByText(`Link instável ${st}`)).toBeVisible();
  await shot(page, 'contrato-glpi');

  // o painel de CS
  await page.goto('/sucesso');
  await expect(page.getByRole('region', { name: 'Resumo da carteira' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'O que fazer agora' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Cobertura do período' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Situação da carteira' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /trabalho (do time )?no período/i })).toBeVisible();
  // as duas caixas do topo com a mesma altura
  const [a, b] = await Promise.all([page.locator('section[aria-labelledby="todo-title"]').boundingBox(), page.locator('section[aria-labelledby="cov-title"]').boundingBox()]);
  expect(Math.abs(a!.height - b!.height)).toBeLessThan(2);
  // a coluna de chamados da conta vinculada
  const table = page.locator('#cs-contas');
  await table.getByLabel('Filtrar contas').selectOption('chamados');
  await expect(table.getByRole('link', { name: /1 aberto\(s\) · 1 vencido\(s\)/ }).first()).toBeVisible();
  await expect(page.getByText('Chamado atrasado').first()).toBeVisible();
  await shot(page, 'painel-cs');
  await page.setViewportSize({ width: 400, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await shot(page, 'painel-cs-celular');
});
