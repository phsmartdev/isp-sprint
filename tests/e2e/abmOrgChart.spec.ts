import { expect, test, type Page } from '@playwright/test';

/** ABM 360: organograma de prefeitura, com os cargos políticos no topo e a estrutura administrativa em blocos. */
const shots = process.env.E2E_SHOTS, shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/organograma-${name}.png`, fullPage: true, animations: 'disabled' }); };
test('organograma público: modelo, blocos com várias secretarias e ocupante do cargo', async ({ page }) => {
  test.setTimeout(150_000); await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/login'); await page.getByLabel('E-mail').fill('carlos@yepnet.test'); await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/\/login/);
  const headers = { origin: new URL(page.url()).origin }, post = async (u: string, data?: object) => { const r = await page.request.post(`/api/v1${u}`, { headers, data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); };
  const id = (await post('/abm/new-account', { name: `Prefeitura de Nossa Senhora do Socorro ${Date.now().toString(36).slice(-3)}`, nature: 'publica', segment: 'governamental', city: 'Nossa Senhora do Socorro', reason: 'Mapear a estrutura da prefeitura' })).id as string;
  await page.goto(`/abm/contas/${id}?t=estrutura`);
  await page.getByRole('button', { name: 'Começar pelo modelo de prefeitura' }).click();
  const chart = page.getByRole('region', { name: 'Estrutura organizacional' }); await expect(chart.getByRole('group', { name: 'Cargos políticos' })).toContainText('Vice-Prefeito');
  const d = (await (await page.request.get(`/api/v1/abm/${id}/360`)).json()) as { units: { id: string; name: string }[] }, by = (n: string) => d.units.find((u) => u.name === n)!.id;
  await post(`/abm/${id}/units/bulk`, { kind: 'orgao', parentId: by('Assessoramento direto ao Prefeito e ao Vice-Prefeito'), names: ['Controladoria Geral do Município (CGM)', 'Procuradoria Geral do Município (PGM)'] });
  await post(`/abm/${id}/units/bulk`, { kind: 'secretaria', parentId: by('Assessoramento direto ao Prefeito e ao Vice-Prefeito'), names: ['Secretaria Municipal de Governo (SEGOV)', 'Secretaria Municipal de Comunicação Social (SECOM)'] });
  await post(`/abm/${id}/units/bulk`, { kind: 'secretaria', parentId: by('Estrutura institucional (atividades-meio)'), names: ['Secretaria Municipal de Planejamento, Orçamento e Inovação Digital (SEMPLAND)', 'Secretaria Municipal de Administração (SEMAD)', 'Secretaria Municipal da Fazenda (SEMFAZ)'] });
  // pelo formulário: várias de uma vez, num bloco novo
  await page.reload(); const form = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Incluir na estrutura' }) });
  await form.getByRole('button', { name: 'Uma' }).click(); await form.getByLabel(/^Nome/).fill('Foco em desenvolvimento humano e social'); await form.getByLabel('Tipo').selectOption('bloco'); await form.getByRole('button', { name: 'Incluir', exact: true }).click(); await expect(chart.getByRole('region', { name: 'Foco em desenvolvimento humano e social' })).toBeVisible();
  await form.getByRole('button', { name: 'Várias' }).click(); await form.getByLabel(/Nomes/).fill('Secretaria Municipal de Educação (SEMED)\nSecretaria Municipal de Saúde (SMS)\nSecretaria Municipal da Família, Inclusão e Assistência Social (SEMFAS)');
  await form.getByLabel('Tipo').selectOption('secretaria'); await form.getByLabel('Fica abaixo de').selectOption({ label: 'Foco em desenvolvimento humano e social' }); await form.getByRole('button', { name: 'Incluir 3' }).click();
  await expect(chart.getByRole('region', { name: 'Foco em desenvolvimento humano e social' })).toContainText('Secretaria Municipal de Saúde (SMS)');
  await chart.scrollIntoViewIfNeeded(); await shot(page, 'prefeitura');
  await chart.getByRole('button', { name: 'Lista' }).click(); await expect(chart.getByText('Cargo político').first()).toBeVisible(); await shot(page, 'lista');
  await page.setViewportSize({ width: 390, height: 844 }); await chart.getByRole('button', { name: 'Organograma' }).click(); await shot(page, 'celular');
});
