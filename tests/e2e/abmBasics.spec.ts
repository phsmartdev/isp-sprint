import { expect, test } from '@playwright/test';

/** "ABM sem complicação": apresentação didática (tela cheia), navegação por teclado e as interações de cada slide. */
test('apresentação ABM sem complicação', async ({ page }) => {
  test.setTimeout(150_000); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login'); await page.getByLabel('E-mail').fill('lucas@yepnet.test'); await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/login/);
  const shots = process.env.E2E_SHOTS ?? '/tmp';
  const shot = (n: string) => page.screenshot({ path: `${shots}/abm-basico-${n}.png`, animations: 'disabled' });
  await page.goto('/playbooks');
  await page.getByRole('link', { name: /ABM sem complicação/ }).click();
  const deck = page.getByRole('region', { name: 'ABM sem complicação' });
  await expect(deck).toContainText('uma pergunta'); await shot('01');
  await page.keyboard.press('ArrowRight');
  await expect(deck).toContainText('Pescar com rede ou com arpão?'); await shot('02a');
  await deck.getByRole('button', { name: 'Arpão' }).click(); await expect(deck).toContainText('escolhe os 3 peixes grandes'); await page.waitForTimeout(600); await shot('02b');
  await page.keyboard.press('ArrowRight');
  await deck.getByRole('button', { name: /Panfleto no bairro/ }).click(); await deck.getByRole('button', { name: /Convite escrito à mão/ }).click();
  await expect(deck).toContainText('4 de 5'); await shot('03');
  await page.keyboard.press('ArrowRight');
  for (const n of ['Hospital Vida', 'Prefeitura de Rio Claro', 'Padaria do Bairro']) await deck.getByRole('button', { name: new RegExp(n) }).click();
  await deck.getByRole('button', { name: /Ver como eu fui/ }).click(); await expect(deck).toContainText('Você acertou 2 de 3'); await shot('04');
  await page.keyboard.press('ArrowRight');
  await deck.getByRole('button', { name: 'Quem paga' }).click(); await expect(deck).toContainText('Quanto isso custa'); await shot('05');
  await page.keyboard.press('ArrowRight'); await shot('06a');
  await deck.getByRole('button', { name: 'Time', exact: true }).click(); await page.waitForTimeout(600); await shot('06b');
  await page.keyboard.press('ArrowRight');
  for (let k = 0; k < 4; k++) await deck.getByRole('button', { name: /Próximo passo/ }).click();
  await expect(deck).toContainText('Pode mandar a proposta'); await page.waitForTimeout(600); await shot('07');
  await page.keyboard.press('ArrowRight');
  const s = deck.getByRole('button', { name: 'Foi sucesso' }); await s.first().click();
  await expect(deck).toContainText('Isso é tarefa feita'); await shot('08');
  await page.keyboard.press('ArrowRight'); await shot('09');
  await page.keyboard.press('ArrowRight'); await deck.getByRole('button', { name: 'Mostrar todos' }).click(); await shot('10');
  await page.keyboard.press('ArrowRight'); await expect(deck).toContainText('Onde isso acontece no RevOps'); await shot('11');
  await page.getByRole('button', { name: 'Fechar' }).click(); await expect(page).toHaveURL(/\/playbooks$/);
});
