import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/** Modelo de proposta: selecionar um trecho e pôr em negrito, criar lista com marcadores, inserir variável no cursor; prévia e salvamento. */
test('editor de texto do campo do modelo de proposta', async ({ page }) => {
  test.setTimeout(120_000); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login'); await page.getByLabel('E-mail').fill('carlos@yepnet.test'); await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/\/login/);
  const name = `Editor rico ${Date.now().toString(36)}`;
  const bg = `data:image/png;base64,${readFileSync('tests/e2e/fixtures/fundo-proposta.png').toString('base64')}`;
  const t = await (await page.request.post('/api/v1/admin/proposal-templates', { data: { name, segments: [], variables: [], fields: [{ id: 'f1', page: 0, x: 8, y: 20, w: 70, size: 18, color: '#111111', align: 'left', bold: false, text: 'Acreditamos que cada projeto carrega responsabilidade.' }] } })).json();
  expect((await page.request.post(`/api/v1/admin/proposal-templates/${t.id}/pages`, { data: { data: bg } })).status()).toBe(201);
  await page.goto('/settings/modelos?aba=propostas');
  await page.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: 'Editar' }).click();
  await page.getByRole('button', { name: /Acreditamos que cada projeto/ }).first().click();
  const ed = page.getByRole('textbox', { name: 'Texto do campo' });
  await expect(ed).toHaveText('Acreditamos que cada projeto carrega responsabilidade.');
  // seleciona "cada projeto" e aplica negrito
  await ed.evaluate((el) => { const tn = el.querySelector('div')!.firstChild!; const r = document.createRange(); const i = tn.textContent!.indexOf('cada projeto'); r.setStart(tn, i); r.setEnd(tn, i + 'cada projeto'.length); const s = getSelection()!; s.removeAllRanges(); s.addRange(r); });
  await page.getByRole('button', { name: 'Negrito (Ctrl+B)' }).click();
  await expect(ed.locator('b')).toHaveText('cada projeto');
  // nova linha com lista
  await ed.click(); await page.keyboard.press('End'); await page.keyboard.press('Control+End'); await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Lista com marcadores' }).click();
  await page.keyboard.type('Link dedicado'); await page.keyboard.press('Enter'); await page.keyboard.type('Suporte ');
  await page.getByLabel('Inserir variável').selectOption('cliente.nome');
  await expect(ed.locator('li')).toHaveCount(2);
  // prévia na arte mostra o negrito e o marcador
  const field = page.getByRole('button', { name: /^Campo: Acreditamos/ });
  await expect(field.locator('span[style*="font-weight: 700"]').first()).toHaveText('cada projeto');
  await expect(field).toContainText('•');
  await page.screenshot({ path: `${process.env.E2E_SHOTS ?? '/tmp'}/editor-proposta.png`, animations: 'disabled' });
  await page.getByRole('button', { name: 'Salvar modelo' }).click(); await expect(page.getByText('Modelo salvo').first()).toBeVisible(); await page.waitForTimeout(500);
  const saved = (await (await page.request.get('/api/v1/admin/proposal-templates')).json()).items.find((x: { id: string }) => x.id === t.id);
  expect(saved.fields[0].text).toBe('Acreditamos que **cada projeto** carrega responsabilidade.\n- Link dedicado\n- Suporte {{cliente.nome}}');
});
