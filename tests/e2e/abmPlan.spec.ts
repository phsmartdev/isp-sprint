import { expect, test, type Page } from '@playwright/test';

/** ABM → Plano do trimestre: criar, escolher contas da base do CRM, aprovar e ver a pirâmide; celular. */
const shots = process.env.E2E_SHOTS, shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/abm-plano-${name}.png`, fullPage: true, animations: 'disabled' }); };
test('Plano do trimestre: seleção, aprovação e pirâmide', async ({ page }) => {
  test.setTimeout(150_000); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login'); await page.getByLabel('E-mail').fill('carlos@yepnet.test'); await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/\/login/);
  const year = 2030 + Math.floor(Math.random() * 60);
  await page.goto('/abm?tab=plano');
  await page.getByRole('button', { name: 'Planejar trimestre' }).first().click();
  const modal = page.getByRole('dialog', { name: 'Planejar trimestre' });
  await modal.getByLabel('Ano').fill(String(year)); await modal.getByLabel('Trimestre', { exact: true }).selectOption('1');
  await modal.getByLabel('Objetivo do trimestre').fill('Gerar demandas qualificadas em segurança pública e expandir a carteira.');
  await modal.getByRole('button', { name: 'Criar rascunho' }).click();
  await expect(page.getByRole('heading', { name: `1º trimestre de ${year}` })).toBeVisible();
  await page.getByRole('button', { name: 'Escolher contas' }).first().click();
  const drawer = page.getByRole('dialog', { name: 'Escolher contas-alvo' });
  const boxes = drawer.getByRole('listitem').getByRole('checkbox');
  await expect(boxes.first()).toBeVisible();
  const n = Math.min(6, await boxes.count()); for (let i = 0; i < n; i++) await boxes.nth(i).check();
  await shot(page, 'escolher');
  await drawer.getByRole('button', { name: 'Incluir no plano' }).click();
  await expect(page.getByRole('region', { name: 'Contas-alvo do trimestre' }).getByText(`(${n})`)).toBeVisible();
  await page.getByRole('button', { name: 'Aprovar plano' }).click();
  await page.getByRole('dialog', { name: 'Aprovar plano' }).getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Aprovado', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Plano aprovado: incluir ou retirar exige motivo.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Pirâmide do trimestre' })).toBeVisible();
  await page.getByText('Histórico do plano').click(); await expect(page.getByText('Plano aprovado', { exact: true })).toBeVisible();
  await shot(page, 'aprovado');
  await page.setViewportSize({ width: 390, height: 844 }); await page.reload(); await expect(page.getByRole('region', { name: 'Pirâmide do trimestre' })).toBeVisible();
  await shot(page, 'celular');
  const off = await page.evaluate(() => { const out: string[] = []; document.querySelectorAll('body *').forEach((e) => { const b = e.getBoundingClientRect(); if (b.right > window.innerWidth + 1 && b.width > 0) { let p = e.parentElement, clipped = false; while (p) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'hidden' || o === 'scroll') { clipped = true; break; } p = p.parentElement; } if (!clipped) out.push(`${e.tagName}.${(e.className || '').toString().slice(0, 90)} r=${Math.round(b.right)} ${(e.textContent || '').slice(0, 50)}`); } }); return out.slice(0, 6); });
  expect(off, off.join('\n')).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});
