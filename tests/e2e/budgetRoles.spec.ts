import { expect, test, type Page } from '@playwright/test';

/** Papéis do orçamento: preencher, ver o impacto, ativar, entrar como Liderança e desligar. Dados fictícios. */
const shots = process.env.E2E_SHOTS, shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/orcamento-${name}.png`, fullPage: true, animations: 'disabled' }); };
const login = async (page: Page, email: string) => { await page.goto('/login'); await page.getByLabel('E-mail').fill(email); await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/\/login/); };
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBeTruthy();

test('papéis do orçamento: configurar, ativar, Liderança lança despesa e regra volta a desligar', async ({ page, browser }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1600, height: 1000 }); await login(page, 'carlos@yepnet.test');
  const origin = { origin: new URL(page.url()).origin }, get = async (u: string) => (await page.request.get(`/api/v1${u}`)).json(), send = async (m: 'post' | 'put', u: string, data?: object) => { const r = await page.request[m](`/api/v1${u}`, { headers: origin, data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); };
  await send('post', '/budget/setup');
  const lucas = (await get('/admin/budget-access')).people.find((p: { name: string }) => p.name === 'Lucas Lima'), now = new Date(), day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);
  const st = await get('/budget/structure'), center = (st.allCostCenters as { id: string; code: string; kind: string }[]).find((c) => c.kind !== 'area')!, account = st.accounts.find((a: { leaf: boolean; active: boolean }) => a.leaf && a.active);
  await page.goto('/settings/modulos?modulo=orcamento&secao=config');
  await expect(page.getByText('Regra desligada')).toBeVisible(); await expect(page.getByRole('button', { name: 'Revisar e ativar' })).toBeDisabled();
  await page.getByLabel('Papel de Carlos', { exact: false }).selectOption('diretoria');
  await page.getByLabel('Papel de Lucas Lima').selectOption('lideranca'); await page.getByLabel('Centro de Lucas Lima').selectOption(center.id);
  await page.getByLabel('Papel de Ana', { exact: false }).first().selectOption('gestao'); await page.getByRole('button', { name: /^Centros de Ana/ }).click(); await page.getByRole('dialog').getByRole('checkbox').nth(0).waitFor(); await page.getByRole('dialog').getByRole('checkbox', { name: new RegExp(` ${center.code}$`) }).check(); await shot(page, 'papeis-centros'); await page.getByRole('button', { name: 'Pronto' }).click();
  await shot(page, 'papeis'); await page.setViewportSize({ width: 390, height: 844 }); await fits(page); await shot(page, 'papeis-celular'); await page.setViewportSize({ width: 1600, height: 1000 });
  await page.getByRole('button', { name: 'Revisar e ativar' }).click();
  const dialog = page.getByRole('dialog'); await expect(dialog.getByText(/Muda o acesso de/)).toBeVisible(); await shot(page, 'papeis-impacto');
  await dialog.getByLabel('Motivo').fill('Teste automatizado da tela'); await dialog.getByRole('button', { name: 'Ativar a regra' }).click();
  await expect(page.getByText('Regra ativa', { exact: true })).toBeVisible();
  try {
    // a Gestão planeja e envia; a Diretoria (Carlos) aprova; a Liderança executa
    const year = Number(day.slice(0, 4)), quarter = Math.ceil(Number(day.slice(5, 7)) / 3), gest = await (await browser.newContext()).newPage(); await login(gest, 'ana@yepnet.test');
    const post = async (u: string, data: object) => { const r = await gest.request.post(`/api/v1${u}`, { headers: origin, data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); };
    await post('/budget/plan/lines', { costCenterId: center.id, accountId: account.id, what: 'Impressão de materiais fictícios', month: day.slice(0, 7), amountCents: 250_000, itemType: 'material' });
    await post('/budget/plan/submit', { costCenterId: center.id, year, quarter }); const plan = (await get(`/budget/plan?year=${year}&quarter=${quarter}&costCenterId=${center.id}`)).plan.id;
    await send('post', '/budget/plan/decide', { planId: plan, decision: 'aprovar' }); await gest.context().close();
    const ctx = await browser.newContext(), lider = await ctx.newPage(); await lider.setViewportSize({ width: 1600, height: 1000 }); await login(lider, lucas.email ?? 'lucas@yepnet.test');
    await lider.goto('/orcamento'); await expect(lider.getByRole('tab', { name: 'Limites e despesas' })).toBeVisible(); await expect(lider.getByText('Limite autorizado')).toBeVisible();
    await expect(lider.getByRole('link', { name: 'Demonstrativo da governança' })).toHaveCount(0); await expect(lider.getByRole('link', { name: 'Planejamento orçamentário' })).toHaveCount(0); await shot(lider, 'movimentacoes');
    await lider.getByRole('button', { name: 'Nova despesa' }).click(); const modal = lider.getByRole('dialog'); await modal.getByLabel('Conta').selectOption(account.id); await modal.getByLabel('Descrição').fill('Despesa fictícia sem saldo'); await modal.getByLabel('Valor (R$)').fill('9.000,00'); await modal.locator('#mv-data').fill(day);
    await expect(modal.getByRole('button', { name: 'Lançar despesa' })).toBeDisabled(); await modal.getByLabel(/Conferi com o Financeiro/).check(); await shot(lider, 'despesa'); await modal.getByRole('button', { name: 'Lançar despesa' }).click();
    await expect(lider.getByText(/saldo|disponível|limite/i).last()).toBeVisible(); await expect(modal).toBeVisible(); await modal.getByRole('button', { name: 'Cancelar' }).click();
    await lider.getByRole('button', { name: 'Lançar despesa' }).first().click(); await modal.getByLabel('Valor (R$)').fill('800,00'); await modal.getByLabel(/Conferi com o Financeiro/).check(); await modal.getByRole('button', { name: 'Lançar despesa' }).click(); await expect(modal).toHaveCount(0);
    await expect(lider.getByRole('region', { name: 'Autorizado para executar' }).getByText('R$ 1.700,00')).toBeVisible(); await expect(lider.getByRole('region', { name: 'Despesas lançadas' }).getByText('Impressão de materiais fictícios')).toBeVisible(); await shot(lider, 'movimentacoes-uso');
    await lider.goto('/orcamento/indicadores'); await expect(lider).toHaveURL(/\/orcamento$/); expect((await lider.request.get('/api/v1/budget/plan')).status()).toBe(403);
    for (const [t, name] of [['solicitacoes', 'Minhas solicitações'], ['auditoria', 'Auditoria']] as const) { await lider.goto(`/orcamento?t=${t}`); await expect(lider.getByRole('region', { name })).toBeVisible(); }
    await lider.goto('/orcamento'); await expect(lider.getByText('Limite autorizado')).toBeVisible(); await lider.setViewportSize({ width: 390, height: 844 }); await fits(lider); await shot(lider, 'movimentacoes-celular'); await ctx.close();
  } finally {
    const cur = await get('/admin/budget-access'); await send('put', '/admin/budget-access', { rows: [], enforce: false, version: cur.version, note: 'Limpeza do teste automatizado' });
  }
});
