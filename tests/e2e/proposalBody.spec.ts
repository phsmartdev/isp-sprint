import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/** Modelo pronto de Proposta Comercial: criar pelo botão, subir capa e timbrado, ver e reordenar os blocos do corpo; dados da filial. */
test('modelo pronto e corpo da proposta em blocos', async ({ page }) => {
  test.setTimeout(150_000); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login'); await page.getByLabel('E-mail').fill('carlos@yepnet.test'); await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/\/login/);
  await page.goto('/settings/modelos?aba=propostas');
  await page.getByRole('button', { name: 'Criar modelo pronto: Proposta Comercial' }).click();
  const dlg = page.getByRole('dialog', { name: /^Proposta: Proposta Comercial/ });
  await expect(dlg).toBeVisible();
  const id = await page.evaluate(async () => { const r = await fetch('/api/v1/admin/proposal-templates?purpose=proposta'); const d = await r.json(); return d.items.filter((x: { name: string }) => x.name.startsWith('Proposta Comercial')).sort((a: { createdAt: string }, b: { createdAt: string }) => (a.createdAt < b.createdAt ? 1 : -1))[0].id; });
  const bg = `data:image/png;base64,${readFileSync('tests/e2e/fixtures/fundo-proposta.png').toString('base64')}`;
  for (let i = 0; i < 2; i++) expect((await page.request.post(`/api/v1/admin/proposal-templates/${id}/pages`, { data: { data: bg } })).status()).toBe(201);
  await page.reload(); await page.getByRole('listitem').filter({ hasText: 'Proposta Comercial' }).last().getByRole('button', { name: 'Editar' }).click();
  const ed = page.getByRole('dialog', { name: /^Proposta: Proposta Comercial/ });
  const list = ed.getByRole('list', { name: 'Blocos do corpo' });
  await list.scrollIntoViewIfNeeded();
  await expect(list.getByText('1. SERVIÇOS PROPOSTOS')).toBeVisible();
  await expect(list.getByText('4. DADOS DA PROPOSTA')).toBeVisible();
  // abre a tabela e confere as colunas
  await list.getByRole('button', { name: /2\. COMPOSIÇÃO DO INVESTIMENTO/ }).click();
  await expect(ed.getByLabel('Título da coluna Unidade')).toHaveValue('UND');
  // sobe a condição para antes da tabela: a numeração acompanha
  const items = list.getByRole('listitem');
  await items.filter({ hasText: 'CONDIÇÃO DA PROPOSTA' }).getByRole('button', { name: 'Subir bloco' }).click();
  await expect(list.getByText('2. CONDIÇÃO DA PROPOSTA')).toBeVisible();
  await page.screenshot({ path: `${process.env.E2E_SHOTS ?? '/tmp'}/corpo-proposta.png`, animations: 'disabled' });
  // um só alinhamento para toda a proposta; os blocos de texto não têm alinhamento próprio
  await ed.getByLabel('Alinhamento de toda a proposta').selectOption('justify');
  await list.getByRole('button', { name: /CONDIÇÃO DA PROPOSTA/ }).click();
  await expect(ed.getByLabel('Alinhamento', { exact: true })).toHaveCount(0);
  // dados da empresa, bancários e assinatura no próprio modelo
  const cd = ed.getByRole('group', { name: 'Dados da empresa e assinatura' });
  await cd.getByLabel('Conta corrente').fill('13006722-5'); await cd.getByLabel('Agência').fill('4505'); await cd.getByLabel('Banco').fill('Banco Santander (033)');
  await cd.getByRole('button', { name: 'Salvar dados' }).click(); await expect(page.getByText('Dados da proposta salvos').first()).toBeVisible();
  await cd.getByLabel('Arquivo da assinatura').setInputFiles('tests/e2e/fixtures/fundo-proposta.png');
  await expect(cd.getByRole('img', { name: 'Assinatura da proposta' })).toBeVisible();
  await ed.getByRole('button', { name: 'Salvar modelo' }).click(); await expect(ed.getByText('Modelo salvo').first()).toBeVisible();
  const saved = (await (await page.request.get('/api/v1/admin/proposal-templates?purpose=proposta')).json()).items.find((x: { id: string }) => x.id === id);
  expect(saved.sections.look.justify).toBe(true);
  expect(saved.companyData).toMatchObject({ bankAccount: '13006722-5', bankAgency: '4505' });
  expect(saved.hasSignature).toBe(true);
  expect(saved.sections.blocks.map((b: { kind: string; title?: string }) => b.title ?? b.kind).slice(2, 5)).toEqual(['SERVIÇOS PROPOSTOS', 'CONDIÇÃO DA PROPOSTA', 'COMPOSIÇÃO DO INVESTIMENTO']);
  // excluir o modelo incorreto
  await page.goto('/settings/modelos?aba=propostas');
  await page.getByRole('button', { name: `Excluir o modelo ${saved.name}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Excluir modelo' }).click();
  await expect(page.getByText('Modelo excluído.')).toBeVisible();
  await expect(page.getByRole('button', { name: `Excluir o modelo ${saved.name}` })).toHaveCount(0);
  // dados da filial
  await page.goto('/settings/filiais');
  const pd = page.getByRole('region', { name: 'Dados na proposta' });
  await pd.getByLabel('Inscrição estadual').fill('27.142614-4'); await pd.getByLabel('Banco', { exact: true }).fill('Banco Santander (033)');
  await pd.getByRole('button', { name: 'Salvar dados da proposta' }).click(); await expect(page.getByText('Dados da proposta salvos.')).toBeVisible();
});
