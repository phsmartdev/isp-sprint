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
  // ocupante, informação mapeada e marcação como stakeholder, direto na caixa
  await chart.getByRole('button', { name: 'Editar Prefeito' }).click();
  const ed = page.getByRole('dialog', { name: /Editar · Prefeito/ }); await ed.getByLabel('Quem ocupa').fill('Padre Inaldo'); await ed.getByLabel('Cargo').fill('Prefeito'); await ed.getByLabel(/O que o marketing mapeou/).fill('Segundo mandato. Prioriza conectividade nas escolas.'); await ed.getByRole('button', { name: 'Salvar' }).click();
  await chart.getByRole('button', { name: 'Editar Secretaria Municipal de Saúde (SMS)' }).click();
  const ed2 = page.getByRole('dialog', { name: /Editar · Secretaria Municipal de Saúde/ }); await ed2.getByLabel('Quem ocupa').fill('Dra. Fictícia'); await ed2.getByLabel('Cargo').fill('Secretária'); await ed2.getByRole('button', { name: 'Salvar' }).click();
  await chart.getByRole('button', { name: 'Informações da unidade Prefeito' }).click();
  await expect(page.getByRole('dialog', { name: /Mapeado pelo marketing · Prefeito/ })).toContainText('Prioriza conectividade'); await shot(page, 'balao'); await page.getByRole('button', { name: 'Fechar' }).last().click();
  await chart.scrollIntoViewIfNeeded(); await shot(page, 'prefeitura');
  await chart.getByRole('group', { name: 'Cargos políticos' }).getByRole('button', { name: 'Marcar como stakeholder' }).click();
  const mk = page.getByRole('dialog', { name: /Marcar como stakeholder · Prefeito/ }); await expect(mk.getByLabel('Nome')).toHaveValue('Padre Inaldo'); await expect(mk.getByLabel('Cargo')).toHaveValue('Prefeito');
  await mk.getByRole('button', { name: 'Decisor' }).click(); await shot(page, 'marcar'); await mk.getByRole('button', { name: 'Marcar e completar o perfil' }).click();
  await expect(page.getByText('Stakeholder criado. Complete o perfil.')).toBeVisible(); await expect(page.getByRole('dialog').filter({ hasText: 'Padre Inaldo' }).first()).toBeVisible(); await shot(page, 'perfil');
  await page.keyboard.press('Escape');
  const pol = chart.getByRole('group', { name: 'Cargos políticos' }); await expect(pol.getByText('Stakeholder', { exact: true })).toBeVisible(); await expect(pol.getByRole('button', { name: 'Marcar como stakeholder' })).toHaveCount(0);
  await expect(pol.getByRole('button', { name: 'Informações mapeadas de Padre Inaldo' })).toBeVisible();
  await shot(page, 'prefeitura-depois');
  await chart.getByRole('button', { name: 'Lista' }).click(); await expect(chart.getByText('Cargo político').first()).toBeVisible(); await shot(page, 'lista');
  await page.setViewportSize({ width: 390, height: 844 }); await chart.getByRole('button', { name: 'Organograma' }).click(); await shot(page, 'celular');
});
