import { joinCostCenters } from './budgetAccess';
import { expect, test, type Page } from '@playwright/test';

/** Orçamento, fase 3: a compra aprovada reserva o saldo, a despesa nasce da compra e a última entrega libera o resto. */
const shots = process.env.E2E_SHOTS, shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/compra-${name}.png`, fullPage: true, animations: 'disabled' }); };
const login = async (p: Page, email: string, pass: string) => { await p.goto('/login'); await p.getByLabel('E-mail').fill(email); await p.getByLabel('Senha', { exact: true }).fill(pass); await p.getByRole('button', { name: 'Entrar' }).click(); await expect(p).not.toHaveURL(/\/login/); };

test('compra: reserva, despesa da compra e encerramento', async ({ page, browser }) => {
  test.setTimeout(150_000); await page.setViewportSize({ width: 1440, height: 1000 });
  // diretora fictícia (aprova e liga a regra); Ana (gestora do centro) planeja e pede a compra
  const boss = await (await browser.newContext()).newPage(); await login(boss, 'carlos@yepnet.test', 'Sprint@2026'); const bo = { origin: new URL(boss.url()).origin }; await boss.request.post('/api/v1/budget/setup', { headers: bo });
  const email = `dir-compra-${Date.now().toString(36)}@yepnet.test`, made = await boss.request.post('/api/v1/admin/users', { headers: bo, data: { name: 'Diretora Compras', email, profile: 'diretoria' } }); expect(made.ok(), await made.text()).toBeTruthy(); const pass = (await made.json()).temporaryPassword as string; await boss.context().close();
  await login(page, email, pass); await joinCostCenters(page);
  const origin = { origin: new URL(page.url()).origin }, get = async (u: string) => (await page.request.get(`/api/v1${u}`)).json(), post = async (u: string, data: object) => { const r = await page.request.post(`/api/v1${u}`, { headers: origin, data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); };
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()), year = Number(day.slice(0, 4)), quarter = Math.ceil(Number(day.slice(5, 7)) / 3);
  const st = await get('/budget/structure'), center = (st.allCostCenters as { id: string; kind: string; code: string }[]).find((c) => c.kind !== 'area')!, account = st.accounts.find((a: { leaf: boolean; active: boolean }) => a.leaf && a.active);
  const ana = await (await browser.newContext()).newPage(); await login(ana, 'ana@yepnet.test', 'Sprint@2026'); const anaId = (await (await ana.request.get('/api/v1/me')).json()).user.id;
  expect((await page.request.patch(`/api/v1/budget/cost-centers/${center.id}`, { headers: origin, data: { managerId: anaId, executorIds: [anaId] } })).ok()).toBeTruthy();
  const anaPost = async (u: string, data: object) => { const r = await ana.request.post(`/api/v1${u}`, { headers: origin, data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); };
  await anaPost('/budget/plan/lines', { costCenterId: center.id, accountId: account.id, what: 'Equipamentos fictícios', month: day.slice(0, 7), amountCents: 1_000_000, itemType: 'material' });
  await anaPost('/budget/plan/submit', { costCenterId: center.id, year, quarter }); await post('/budget/plan/decide', { planId: (await get(`/budget/plan?year=${year}&quarter=${quarter}&costCenterId=${center.id}`)).plan.id, decision: 'aprovar' });
  const sup = await post('/budget/suppliers', { name: `Distribuidora Fictícia ${Date.now().toString(36)}` });
  const buy = await anaPost('/budget/purchases', { costCenterId: center.id, title: 'Roteadores fictícios', specification: 'Dez roteadores fictícios para o teste de reserva', kind: 'consumo', estimatedCents: 400_000 });
  await ana.request.patch(`/api/v1/budget/purchases/${buy.id}`, { headers: origin, data: { financeCheck: true, quotes: [{ supplier: 'Distribuidora Fictícia', amountCents: 360_000, deliveryDays: 7, note: null, chosen: true }] } }); await ana.context().close();

  // a diretora liga a regra e aprova pela tela: sem conta, recusa; com conta e fornecedor, reserva
  await page.goto('/orcamento/compras'); const rule = page.getByRole('region', { name: 'Regra da reserva' }); await rule.getByRole('button', { name: 'Ligar' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Ligar' }).click(); await expect(rule.getByText('Ligada', { exact: true })).toBeVisible();
  await page.getByText('Roteadores fictícios').click(); const modal = page.getByRole('dialog', { name: 'Roteadores fictícios' });
  await modal.getByLabel('Situação').selectOption('aprovado'); await modal.getByRole('button', { name: /^Salvar/ }).click(); await expect(page.getByText(/conta do orçamento/).first()).toBeVisible();
  await modal.getByLabel('Conta (subcategoria)').selectOption(account.id); await modal.getByLabel('Fornecedor', { exact: true }).selectOption(sup.id); await modal.getByRole('button', { name: /^Salvar/ }).click(); await expect(modal).toHaveCount(0);
  await expect(page.getByText(/Reservado R\$\s3\.600,00/)).toBeVisible(); await shot(page, 'lista');
  await page.getByText('Roteadores fictícios').click(); const panel = page.getByRole('region', { name: 'Reserva e despesas da compra' }); await expect(panel.getByText(/R\$\s3\.600,00/).first()).toBeVisible(); await expect(modal.getByLabel('Conta (subcategoria)')).toBeDisabled(); await shot(page, 'reserva');

  // primeira entrega: só valor, nota e arquivo
  await panel.getByRole('button', { name: 'Lançar despesa desta compra' }).click(); const ex = page.getByRole('dialog', { name: 'Despesa desta compra' }); await expect(ex.getByLabel('Valor (R$)')).toHaveValue('3600,00');
  await ex.getByLabel('Valor (R$)').fill('2000,00'); await ex.getByLabel('Número da nota').fill('NF 1020'); await shot(page, 'despesa'); await ex.getByRole('button', { name: 'Lançar despesa' }).click(); await expect(page.getByText('Despesa lançada', { exact: true })).toBeVisible();
  await expect(panel.getByText(/R\$\s1\.600,00/)).toBeVisible(); await expect(panel.getByText(/nota NF 1020/)).toBeVisible();
  // a mesma nota escrita de outro jeito é barrada
  await panel.getByRole('button', { name: 'Lançar despesa desta compra' }).click(); await ex.getByLabel('Valor (R$)').fill('100,00'); await ex.getByLabel('Número da nota').fill('nf-1020'); await ex.getByRole('button', { name: 'Lançar despesa' }).click(); await expect(page.getByText(/já foi lançada/)).toBeVisible();
  // última entrega: encerra e libera o resto
  await ex.getByLabel('Valor (R$)').fill('1500,00'); await ex.getByLabel('Número da nota').fill('NF 1021'); await ex.getByLabel(/É a última entrega/).check(); await ex.getByRole('button', { name: 'Lançar despesa' }).click(); await expect(page.getByText('Despesa lançada e compra encerrada')).toBeVisible();
  await expect(panel.getByText('Encerrada', { exact: true })).toBeVisible(); await expect(panel.getByText(/R\$\s100,00/)).toBeVisible(); await expect(panel.getByRole('button', { name: 'Lançar despesa desta compra' })).toHaveCount(0); await shot(page, 'encerrada');
  await page.setViewportSize({ width: 390, height: 844 }); await shot(page, 'celular'); await page.setViewportSize({ width: 1440, height: 1000 });
  await page.keyboard.press('Escape'); await rule.getByRole('button', { name: 'Desligar' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Desligar' }).click(); await expect(rule.getByText('Desligada', { exact: true })).toBeVisible();
});
