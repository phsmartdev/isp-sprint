import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { visualResponses } from './marketing-fixtures';

/** Respostas reais da API sobre o banco fictício de teste, gravadas em modules-fixtures.json. */
const fx = JSON.parse(readFileSync(join(__dirname, 'modules-fixtures.json'), 'utf8')), base = visualResponses as Record<string, any>;
const screens = [
  ['catalogo', '', 'Funcionalidades ligadas'], ['disponibilidade', '?modulo=marketing', 'Quem recebe acesso'], ['funcionalidades', '?modulo=crm&secao=funcionalidades', 'E-mail corporativo'], ['regras-modulo', '?modulo=marketing&secao=regras', 'Ainda em treinamento'],
  ['dependencias', '?modulo=crm&secao=dependencias', 'O que este módulo precisa'], ['historico', '?modulo=marketing&secao=historico', 'Registrou regra de módulo'], ['regras', '?aba=regras', 'Não participa da operação de contratos'], ['acoes', '?aba=acoes', 'Exportar planilhas (CSV)'],
  ['matriz-pessoa', '?aba=matriz', 'Lucas Lima'], ['matriz-perfil', '?aba=matriz&ver=perfil', 'Diretoria'], ['matriz-equipe', '?aba=matriz&ver=equipe', 'Empresarial'], ['previa', `?aba=previa&pessoa=${fx.lucas}&mod=marketing`, 'Acesso bloqueado'],
] as const;

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url()), key = url.pathname.replace('/api/v1', ''), view = url.searchParams.get('view');
    const body = key.endsWith('/impact') ? fx.impact : key === '/meta/lookups' ? { ...base[key], users: fx.users, teams: fx.teams } : key === '/admin/access-matrix' ? fx[`${key}?view=${view}`] : key === '/admin/logs' ? fx['/admin/logs?module=marketing'] : fx[key] ?? base[key] ?? (/notifications|mentions/.test(key) ? { items: [], unread: 0, total: 0 } : null);
    return route.fulfill({ status: body === null ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { title: 'Fixture indisponível', status: 404 }) });
  });
});
for (const [slug, query, text] of screens) test(`módulos: ${slug}`, async ({ page }, info) => {
  await page.setViewportSize({ width: 1600, height: 1000 }); await page.goto(`/settings/modulos${query}`);
  await expect(page.getByText(text, { exact: true }).locator('visible=true').first()).toBeVisible();
  if (slug === 'catalogo') { await page.getByRole('button', { name: /Revisão de acessos/ }).click(); await expect(page.getByText(/1 regra vencida de equipe/)).toBeVisible(); }
  await page.screenshot({ path: info.outputPath('desktop.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: info.outputPath('mobile.png'), fullPage: true, animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBeTruthy();
});
test('módulos: tema escuro e impacto da mudança', async ({ page }, info) => {
  await page.addInitScript(() => { localStorage.setItem('isp:theme', 'escuro'); });
  await page.setViewportSize({ width: 1600, height: 1000 }); await page.goto('/settings/modulos?modulo=crm'); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByLabel(/Ligado na empresa/).uncheck(); await page.screenshot({ path: info.outputPath('escuro.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Revisar e salvar' }).click(); await expect(page.getByText(/Também para em outro módulo/)).toBeVisible(); await expect(page.getByRole('button', { name: 'Salvar CRM' })).toBeDisabled(); await page.screenshot({ path: info.outputPath('impacto.png'), animations: 'disabled' });
});
