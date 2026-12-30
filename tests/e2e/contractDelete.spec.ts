import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';

/** Exclusão definitiva de contrato pela tela: código + motivo, volta para a lista. Dados fictícios (exemplo de medição). */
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

test('excluir contrato de forma definitiva: pede o código e o motivo', async ({ page }) => {
  await login(page, 'carlos@yepnet.test');
  const origin = new URL(page.url()).origin;
  const ex = await (await page.request.post('/api/v1/admin/demo/measurement-example', { headers: { origin }, data: {} })).json();
  const [id, code] = psql(`select id || '|' || code from contracts where contact_id = '${ex.contactId}' order by created_at desc limit 1`).split('|');
  await page.goto(`/contracts/${id}`);
  await page.getByRole('button', { name: 'Excluir contrato' }).click();
  const dlg = page.getByRole('dialog', { name: `Excluir CT-${code} de forma definitiva` });
  const go = dlg.getByRole('button', { name: 'Excluir definitivamente' });
  await expect(go).toBeDisabled();
  await dlg.getByLabel(`Digite CT-${code} para confirmar`).fill(`CT-${code}`);
  await dlg.getByLabel('Motivo').fill('Cadastrado por engano (fictício)');
  await page.screenshot({ path: 'test-results/excluir-contrato.png' });
  await go.click();
  await expect(page).toHaveURL(/\/contracts$/);
  await expect(page.getByText(`CT-${code} excluído`).last()).toBeVisible();
  expect(psql(`select count(*) from contracts where id = '${id}'`)).toBe('0');
});
