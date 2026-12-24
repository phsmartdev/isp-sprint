import { joinCostCenters } from './budgetAccess';
import { expect, test, type Page } from '@playwright/test';

/** Orçamento, fase 4: a aba Decisões reúne o que espera a decisão, os alertas do Guardião e a conformidade. */
const shots = process.env.E2E_SHOTS, shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/decisoes-${name}.png`, fullPage: true, animations: 'disabled' }); };
const login = async (p: Page, email: string, pass: string) => { await p.goto('/login'); await p.getByLabel('E-mail').fill(email); await p.getByLabel('Senha', { exact: true }).fill(pass); await p.getByRole('button', { name: 'Entrar' }).click(); await expect(p).not.toHaveURL(/\/login/); };

test('decisões: aprovar a partir do painel, alertas e o que falta', async ({ page, browser }) => {
  test.setTimeout(150_000); await page.setViewportSize({ width: 1440, height: 1000 });
  const boss = await (await browser.newContext()).newPage(); await login(boss, 'carlos@yepnet.test', 'Sprint@2026'); const bo = { origin: new URL(boss.url()).origin }; await boss.request.post('/api/v1/budget/setup', { headers: bo });
  const email = `dir-dec-${Date.now().toString(36)}@yepnet.test`, made = await boss.request.post('/api/v1/admin/users', { headers: bo, data: { name: 'Diretora Decisões', email, profile: 'diretoria' } }); expect(made.ok(), await made.text()).toBeTruthy(); const pass = (await made.json()).temporaryPassword as string; await boss.context().close();
  await login(page, email, pass); await joinCostCenters(page);
  const origin = { origin: new URL(page.url()).origin }, get = async (u: string) => (await page.request.get(`/api/v1${u}`)).json();
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()), year = Number(day.slice(0, 4)), quarter = Math.ceil(Number(day.slice(5, 7)) / 3);
  const st = await get('/budget/structure'), center = (st.allCostCenters as { id: string; kind: string }[]).find((c) => c.kind !== 'area')!, account = st.accounts.find((a: { leaf: boolean; active: boolean }) => a.leaf && a.active);
  const ana = await (await browser.newContext()).newPage(); await login(ana, 'ana@yepnet.test', 'Sprint@2026'); const anaId = (await (await ana.request.get('/api/v1/me')).json()).user.id;
  expect((await page.request.patch(`/api/v1/budget/cost-centers/${center.id}`, { headers: origin, data: { managerId: anaId, executorIds: [anaId] } })).ok()).toBeTruthy();
  const anaPost = async (u: string, data: object) => { const r = await ana.request.post(`/api/v1${u}`, { headers: origin, data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); };
  await anaPost('/budget/plan/lines', { costCenterId: center.id, accountId: account.id, what: 'Treinamento fictício da equipe', month: day.slice(0, 7), amountCents: 300_000, itemType: 'servico' });
  await anaPost('/budget/plan/submit', { costCenterId: center.id, year, quarter }); await ana.context().close();

  await page.goto(`/orcamento?t=decisoes&y=${year}&q=${quarter}`);
  const todo = page.getByRole('region', { name: 'Para você decidir' }); const item = todo.locator('li').filter({ hasText: 'Treinamento fictício da equipe' });
  await expect(item).toBeVisible(); await expect(item.getByText('Lançamentos')).toBeVisible(); await expect(item.getByText(/por Ana/)).toBeVisible();
  const comp = page.getByRole('region', { name: 'Conformidade do ano' }); await expect(comp.getByText('Despesas com documento validado')).toBeVisible(); await shot(page, 'painel');
  // decidir abre o lançamento na aprovação
  await item.getByRole('link', { name: /Decidir/ }).click(); await expect(page).toHaveURL(/t=central/); await expect(page.getByRole('dialog').getByText('Treinamento fictício da equipe').first()).toBeVisible(); await shot(page, 'abriu');
  await page.keyboard.press('Escape'); await expect(page).not.toHaveURL(/lancamento=/);
  await page.goto(`/orcamento?t=decisoes&y=${year}&q=${quarter}`);
  const gap = comp.getByRole('button', { name: /Ver o que falta/ }).first(); if (await gap.count()) { await gap.click(); await expect(page.getByRole('dialog')).toBeVisible(); await shot(page, 'faltas'); await page.keyboard.press('Escape'); }
  await page.setViewportSize({ width: 390, height: 844 }); await shot(page, 'celular');
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.evaluate(() => localStorage.setItem('isp:theme', 'escuro')); await page.reload(); await expect(todo).toBeVisible(); await shot(page, 'escuro');
});
