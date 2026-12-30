import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';

/** Marketing no mesmo motor: quadro de tarefas do Marketing com Planejar Sprint; a tarefa nova ganha o cartão MKT com orçamento e brindes. Dados fictícios. */
const DB = process.env.TEST_DATABASE_URL ?? 'postgres://isp:isp@localhost:5432/isp_sprint_test';
const psql = (q: string) => execFileSync('psql', [DB, '-Atc', q]).toString().trim();
async function login(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: /^Conta de / })).toBeVisible();
}

test('quadro do Marketing no motor comum: tarefa nova, cartão MKT e Planejar Sprint', async ({ page }) => {
  test.setTimeout(120_000);
  const tid = psql(`select tenant_id from users where email = 'carlos@yepnet.test'`);
  const hadMod = !!psql(`select 1 from tenant_modules where module = 'marketing' and tenant_id = '${tid}'`);
  if (!hadMod) psql(`insert into tenant_modules (tenant_id, module, enabled, mode, disabled_features) values ('${tid}', 'marketing', true, 'todos', '{}')`);
  const st = Date.now().toString(36).slice(-5);
  try {
    await login(page, 'carlos@yepnet.test');
    await page.goto('/quadro/marketing');
    await expect(page.getByRole('heading', { name: 'Quadro do Marketing' })).toBeVisible();
    await page.getByRole('button', { name: 'Nova tarefa', exact: true }).click();
    const nt = page.getByRole('dialog', { name: 'Nova tarefa' });
    await nt.locator('#nt-title').fill(`Post do motor ${st}`);
    await nt.getByRole('button', { name: 'Criar tarefa' }).click();
    // a gaveta da tarefa abre com o vínculo ao cartão do Marketing
    const td = page.getByRole('dialog', { name: 'Tarefa' });
    const link = td.getByRole('link', { name: /Cartão MKT-\d+/ });
    await expect(link).toBeVisible();
    await link.click();
    await expect(page.getByRole('dialog', { name: new RegExp(`MKT-\\d+`) })).toContainText(`Post do motor ${st}`);
    // planejamento da Sprint pelo motor comum: frente principal = lançadas no quadro
    await page.goto('/quadro/marketing');
    await page.getByRole('button', { name: 'Planejar Sprint' }).click();
    const dlg = page.getByRole('dialog', { name: /Planejar Sprint/ });
    await expect(dlg.getByRole('region', { name: 'Frente principal (70%)' })).toContainText('70% · Lançadas no quadro');
    await page.screenshot({ path: 'test-results/marketing-motor.png' });
    // configuração: as pessoas do quadro são escolhidas entre os liberados no módulo
    await page.keyboard.press('Escape');
    await page.goto('/settings/quadros');
    const people = page.getByRole('list', { name: 'Pessoas do quadro Marketing' });
    await expect(people.getByRole('checkbox').first()).toBeVisible();
    await page.getByRole('heading', { name: 'Marketing', exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'test-results/marketing-pessoas.png', fullPage: true });
  } finally {
    psql(`update activities set deleted_at = now() where tenant_id = '${tid}' and title like '%${st}%'`);
    if (!hadMod) psql(`delete from tenant_modules where module = 'marketing' and tenant_id = '${tid}'`);
  }
});
