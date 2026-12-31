import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';

/** ADR-149 (web): vincular a tarefa a uma oportunidade e ver quanto ela vale para a BK. */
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

test('Tarefa: vincular oportunidade mostra quanto vale para a BK; desvincular limpa', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const code = psql(`select o.code from opportunities o join users u on u.id = o.owner_id where u.email = 'lucas@yepnet.test' and o.deleted_at is null and o.value_cents > 0 and o.stage not in ('ganha','perdida') order by o.code limit 1`);
  await login(page, 'lucas@yepnet.test');
  await page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('button', { name: /^Projetos/ }).click();
  await page.getByRole('link', { name: 'Tarefas' }).first().click();
  await page.getByLabel('Tarefa rápida').fill('Retornar ao cliente sobre a proposta');
  await page.getByLabel('Tarefa rápida').press('Enter');
  await page.getByRole('region', { name: 'Hoje' }).getByRole('button', { name: /Retornar ao cliente sobre a proposta/ }).click();
  const dr = page.getByRole('dialog', { name: 'Tarefa' });
  const box = dr.getByLabel('Valor para a BK');
  await expect(box.getByText('Sem oportunidade vinculada.')).toBeVisible();
  await box.getByRole('button', { name: 'Vincular oportunidade' }).click();
  await box.getByPlaceholder(/Buscar por cliente/).fill(`OP-${code}`);
  await box.getByRole('button', { name: new RegExp(`^OP-${code} `) }).click();
  await expect(box.getByText(/Em jogo/)).toBeVisible();
  await expect(box.getByText(/R\$/).first()).toBeVisible();
  await expect(dr.getByRole('link', { name: `OP-${code}` }).first()).toBeVisible();
  await dr.getByRole('button', { name: 'Desvincular Oportunidade' }).click();
  await expect(box.getByText('Sem oportunidade vinculada.')).toBeVisible();
});
