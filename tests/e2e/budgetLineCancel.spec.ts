import { expect, test, type Page } from '@playwright/test';
import { joinCostCenters } from './budgetAccess';

/** Cancelar lançamento aprovado: a janela mostra o que será desfeito, pede o motivo e devolve o saldo. */
const login = async (p: Page, email: string, pass: string) => { await p.goto('/login'); await p.getByLabel('E-mail').fill(email); await p.getByLabel('Senha', { exact: true }).fill(pass); await p.getByRole('button', { name: 'Entrar' }).click(); await expect(p).not.toHaveURL(/\/login/); };
const shots = process.env.E2E_SHOTS, shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/cancelar-${name}.png`, fullPage: true, animations: 'disabled' }); };
test('cancelar lançamento aprovado: prévia, motivo e saída do orçamento', async ({ page, browser }) => {
  test.setTimeout(150_000); await page.setViewportSize({ width: 1440, height: 1000 });
  const boss = await (await browser.newContext()).newPage(); await login(boss, 'carlos@yepnet.test', 'Sprint@2026'); const bo = { origin: new URL(boss.url()).origin }; await boss.request.post('/api/v1/budget/setup', { headers: bo });
  const email = `dir-cl-${Date.now().toString(36)}@yepnet.test`, made = await boss.request.post('/api/v1/admin/users', { headers: bo, data: { name: 'Diretora Cancelamento', email, profile: 'diretoria' } }); expect(made.ok(), await made.text()).toBeTruthy(); const pass = (await made.json()).temporaryPassword as string; await boss.context().close();
  await login(page, email, pass); await joinCostCenters(page);
  const origin = { origin: new URL(page.url()).origin }, get = async (u: string) => (await page.request.get(`/api/v1${u}`)).json();
  const post = async (p: Page, u: string, data: object) => { const r = await p.request.post(`/api/v1${u}`, { headers: origin, data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); };
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()), year = Number(day.slice(0, 4)), quarter = Math.ceil(Number(day.slice(5, 7)) / 3);
  const st = await get('/budget/structure'), center = (st.allCostCenters as { id: string; kind: string }[]).find((c) => c.kind !== 'area')!, account = st.accounts.find((a: { leaf: boolean; active: boolean }) => a.leaf && a.active);
  const ana = await (await browser.newContext()).newPage(); await login(ana, 'ana@yepnet.test', 'Sprint@2026'); const anaId = (await (await ana.request.get('/api/v1/me')).json()).user.id;
  expect((await page.request.patch(`/api/v1/budget/cost-centers/${center.id}`, { headers: origin, data: { managerId: anaId, executorIds: [anaId] } })).ok()).toBeTruthy();
  const what = `Evento cancelado ${Date.now().toString(36)}`, line = await post(ana, '/budget/plan/lines', { costCenterId: center.id, accountId: account.id, what, month: day.slice(0, 7), amountCents: 200_000, itemType: 'servico' });
  await post(ana, '/budget/plan/submit', { costCenterId: center.id, year, quarter });
  for (let i = 0; i < 2; i++) await post(page, '/budget/decisions', { items: [{ lineId: line.id, decision: 'aprovar' }] });
  await post(ana, '/budget/expenses', { costCenterId: center.id, accountId: account.id, lineId: line.id, occurredOn: day, description: 'Sinal do evento', amountCents: 40_000, financeCheck: true, noDocReason: 'Teste de ponta a ponta sem documento' });
  await ana.context().close();

  await page.goto(`/orcamento?t=central&y=${year}&lancamento=${line.id}`);
  const drawer = page.getByRole('dialog'); await expect(drawer.getByText(what).first()).toBeVisible();
  await drawer.getByRole('button', { name: 'Cancelar lançamento' }).click();
  const modal = page.getByRole('dialog', { name: /Cancelar lançamento/ }); await expect(modal.getByText('Despesas canceladas')).toBeVisible(); await expect(modal.getByText(/400,00/)).toBeVisible();
  const confirm = modal.getByRole('button', { name: 'Cancelar lançamento' }); await expect(confirm).toBeDisabled();
  await modal.getByLabel(/Motivo/).fill('Evento desmarcado pelo cliente'); await expect(confirm).toBeEnabled(); await shot(page, 'janela');
  await confirm.click(); await expect(page.getByText('Lançamento cancelado. O saldo voltou e tudo ficou na auditoria.')).toBeVisible();
  expect((await page.request.get(`/api/v1/budget/lines/${line.id}`)).status()).toBe(404);
  await page.setViewportSize({ width: 390, height: 844 }); await shot(page, 'depois-celular');
});
