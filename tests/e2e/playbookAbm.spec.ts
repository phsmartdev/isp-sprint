import { expect, test, type Page } from '@playwright/test';

/** Playbook ABM BKT: leitura, simulações, apresentação em tela cheia pelo teclado e celular. */
const shots = process.env.E2E_SHOTS, shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/pb-abm-${name}.png`, fullPage: true, animations: 'disabled' }); };
test('Playbook ABM BKT: capítulos, simulações e modo apresentação', async ({ page }) => {
  test.setTimeout(150_000); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login'); await page.getByLabel('E-mail').fill('lucas@yepnet.test'); await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/\/login/);
  await page.request.get('/api/v1/playbooks/setup');
  const list = await (await page.request.get('/api/v1/playbooks?q=Playbook%20ABM%20BKT')).text();
  const id = /"id":"([0-9a-f-]{36})"[^}]*"title":"Playbook ABM BKT"/.exec(list)?.[1] ?? /"title":"Playbook ABM BKT"[^}]*"id":"([0-9a-f-]{36})"/.exec(list)?.[1];
  expect(id, list.slice(0, 400)).toBeTruthy();
  await page.goto(`/playbooks/${id}`);
  await expect(page.getByRole('heading', { name: 'Playbook ABM BKT', level: 1 })).toBeVisible();
  // score: muda um critério e a classe; o score não muda com a classe
  const score = page.getByRole('region', { name: 'Score IPC e classe estratégica (simulador)' }); await score.scrollIntoViewIfNeeded();
  await score.getByRole('radiogroup', { name: 'Potencial de receita adicional' }).getByRole('radio', { name: 'Alto · 30' }).click();
  const total = await score.getByText('/ 110').locator('..').textContent();
  await score.getByRole('radio', { name: 'Expansão' }).click(); await expect(score.getByText('Crescimento em cliente da carteira atual.')).toBeVisible();
  expect(await score.getByText('/ 110').locator('..').textContent()).toBe(total); await score.screenshot({ path: `${shots ?? '/tmp'}/pb-abm-score.png` });
  // pirâmide
  const pyr = page.getByRole('region', { name: 'Pirâmide: contas-alvo do trimestre por Tier' }); await pyr.scrollIntoViewIfNeeded();
  for (const n of ['Prefeitura Alfa', 'Hospital Gama', 'Cooperativa Iota']) await pyr.getByLabel(n).check();
  await pyr.getByRole('button', { name: '2. Montar a pirâmide' }).click(); await expect(pyr.getByText('Prefeitura Alfa · 92')).toBeVisible(); await pyr.screenshot({ path: `${shots ?? '/tmp'}/pb-abm-piramide.png` });
  // canvas: sem evidência validada vira "em avaliação"
  const cv = page.getByRole('region', { name: 'Exercício: canvas da play e avaliação simulada' }); await cv.scrollIntoViewIfNeeded();
  await expect(cv.getByText('Bem-sucedida:')).toBeVisible(); await cv.getByLabel('Evidência validada').uncheck(); await expect(cv.getByText('Em avaliação:')).toBeVisible(); await cv.screenshot({ path: `${shots ?? '/tmp'}/pb-abm-canvas.png` });
  // orçamento: exemplo da especificação = ROI 100%
  const bd = page.getByRole('region', { name: 'Exercício: investimento, retorno e ROI' }); await bd.scrollIntoViewIfNeeded(); await expect(bd.getByText('100%')).toBeVisible(); await bd.screenshot({ path: `${shots ?? '/tmp'}/pb-abm-orcamento.png` });
  const plays = page.getByRole('region', { name: 'Plays B2G e B2B: linha do tempo' }); await plays.scrollIntoViewIfNeeded(); await plays.getByRole('radio', { name: 'B2B · Expansão de infraestrutura' }).click(); await plays.getByRole('button', { name: /Avançar etapa/ }).click(); await plays.getByRole('button', { name: /Avançar etapa/ }).click(); await plays.screenshot({ path: `${shots ?? '/tmp'}/pb-abm-plays.png` });
  // apresentação: teclado e retomada
  await page.getByRole('button', { name: 'Apresentar' }).click();
  const deck = page.getByRole('dialog', { name: /Apresentação: Playbook ABM BKT/ }); await expect(deck).toBeVisible(); await expect(deck.getByText('Capítulo 1 de 10')).toBeVisible();
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await expect(deck.getByText('Capítulo 3 de 10')).toBeVisible();
  await expect(deck.getByRole('heading', { name: '2. A pirâmide de contas-alvo' })).toBeVisible(); await shot(page, 'apresentacao');
  await deck.getByRole('button', { name: 'Índice dos capítulos' }).click(); await deck.getByRole('navigation', { name: 'Capítulos' }).getByRole('button', { name: /3\. Score IPC/ }).click(); await expect(deck.getByText('Capítulo 4 de 10')).toBeVisible(); await shot(page, 'apresentacao-score');
  await page.keyboard.press('Escape'); await expect(deck).toHaveCount(0);
  await page.waitForTimeout(800); await page.reload();
  await page.getByRole('button', { name: 'Apresentar' }).click(); await expect(page.getByRole('dialog').getByText('Capítulo 4 de 10')).toBeVisible(); // retoma de onde parou
  await page.keyboard.press('Escape');
  // celular, com menos movimento
  await page.emulateMedia({ reducedMotion: 'reduce' }); await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Apresentar' }).click(); await shot(page, 'celular-apresentacao'); await page.keyboard.press('Escape');
});
